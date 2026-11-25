/**
 * S3-compatible media storage (Backblaze B2, Cloudflare R2, etc.) using Bun's
 * built-in S3Client, plus a separate SQLite registry (`data/remote-media.db`)
 * that survives `data/index.db` rebuilds.
 */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { DATA_DIR, REMOTE_MEDIA_DB } from "./paths.ts";

export const MEDIA_PREFIX = "media/";

const PRESIGN_TTL_SECONDS = 24 * 60 * 60;
const PRESIGN_REFRESH_BUFFER_SECONDS = 60 * 60;
const MAX_PRESIGN_CACHE_ENTRIES = 20_000;

export type StorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

type CachedPresign = {
  url: string;
  expiresAt: number;
};

function normalizeEndpoint(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * Reads S3 config from env vars. Returns `null` if none are set (local-only mode),
 * and throws if only a subset are set so partial `.env` files fail loudly.
 */
export function loadStorageConfig(env: Record<string, string | undefined> = process.env): StorageConfig | null {
  const raw = {
    S3_ENDPOINT: env.S3_ENDPOINT?.trim() ?? "",
    S3_REGION: env.S3_REGION?.trim() ?? "",
    S3_BUCKET: env.S3_BUCKET?.trim() ?? "",
    S3_ACCESS_KEY_ID: env.S3_ACCESS_KEY_ID?.trim() ?? "",
    S3_SECRET_ACCESS_KEY: env.S3_SECRET_ACCESS_KEY?.trim() ?? "",
  };

  const entries = Object.entries(raw);
  const present = entries.filter(([, value]) => value.length > 0);
  if (present.length === 0) return null;

  const missing = entries.filter(([, value]) => value.length === 0).map(([key]) => key);
  if (missing.length > 0) {
    throw new Error(`Incomplete S3 configuration in .env — missing: ${missing.join(", ")}`);
  }

  return {
    endpoint: normalizeEndpoint(raw.S3_ENDPOINT),
    region: raw.S3_REGION,
    bucket: raw.S3_BUCKET,
    accessKeyId: raw.S3_ACCESS_KEY_ID,
    secretAccessKey: raw.S3_SECRET_ACCESS_KEY,
  };
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: string; statusCode?: number; status?: number; message?: string };
  if (err.statusCode === 404 || err.status === 404) return true;
  if (err.code === "NoSuchKey" || err.code === "NotFound" || err.code === "ERR_S3_MISSING_KEY") return true;
  if (typeof err.message === "string" && /\b404\b|NoSuchKey|NotFound/i.test(err.message)) return true;
  return false;
}

export class MediaStorage {
  readonly config: StorageConfig;
  private readonly client: Bun.S3Client;
  private readonly presignCache = new Map<string, CachedPresign>();

  constructor(config: StorageConfig) {
    this.config = config;
    this.client = new Bun.S3Client({
      endpoint: config.endpoint,
      region: config.region,
      bucket: config.bucket,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      retry: 3,
    });
  }

  static fromEnv(env: Record<string, string | undefined> = process.env): MediaStorage | null {
    const config = loadStorageConfig(env);
    return config ? new MediaStorage(config) : null;
  }

  keyFor(name: string): string {
    return `${MEDIA_PREFIX}${name}`;
  }

  /**
   * Returns a cached presigned GET URL and safe `max-age` for the 302 redirect.
   * Reusing the same signed URL until near expiry preserves browser caching
   * (SigV4 embeds `X-Amz-Date`, so re-signing per request would bust the cache).
   */
  presign(name: string): { url: string; maxAge: number } {
    const now = Date.now();
    const minValidMs = PRESIGN_REFRESH_BUFFER_SECONDS * 1000;
    const cached = this.presignCache.get(name);
    if (cached && cached.expiresAt - now > minValidMs) {
      const maxAge = Math.max(60, Math.floor((cached.expiresAt - now - minValidMs) / 1000));
      return { url: cached.url, maxAge };
    }

    const url = this.client.presign(this.keyFor(name), {
      method: "GET",
      expiresIn: PRESIGN_TTL_SECONDS,
    });
    const expiresAt = now + PRESIGN_TTL_SECONDS * 1000;

    if (this.presignCache.size >= MAX_PRESIGN_CACHE_ENTRIES) {
      const oldest = this.presignCache.keys().next().value;
      if (oldest !== undefined) this.presignCache.delete(oldest);
    }
    this.presignCache.set(name, { url, expiresAt });

    return {
      url,
      maxAge: PRESIGN_TTL_SECONDS - PRESIGN_REFRESH_BUFFER_SECONDS,
    };
  }

  /** Uploads a local file to `media/<name>` and returns remote size via HEAD. */
  async uploadAndVerify(name: string, localPath: string): Promise<number> {
    const key = this.keyFor(name);
    const file = Bun.file(localPath);
    const type = file.type || "application/octet-stream";
    await this.client.write(key, file, { type });
    const stat = await this.client.stat(key);
    return stat.size;
  }

  /** Returns remote size in bytes via HEAD, or `null` if the object does not exist. */
  async stat(name: string): Promise<number | null> {
    try {
      const result = await this.client.stat(this.keyFor(name));
      return result.size;
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
  }
}

/**
 * Tracks verified remote uploads in `data/remote-media.db`. Kept separate from
 * `data/index.db` because the indexer recreates `index.db` from scratch on sync.
 */
export class RemoteMediaRegistry {
  private readonly db: Database;
  private readonly upsertStmt;

  constructor(path: string = REMOTE_MEDIA_DB) {
    mkdirSync(DATA_DIR, { recursive: true });
    this.db = new Database(path, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS remote_media (
        name        TEXT PRIMARY KEY,
        bytes       INTEGER NOT NULL,
        uploaded_at TEXT NOT NULL
      );
    `);
    this.upsertStmt = this.db.prepare(
      "INSERT OR REPLACE INTO remote_media (name, bytes, uploaded_at) VALUES (?1, ?2, ?3)",
    );
  }

  loadAll(): Map<string, number> {
    const rows = this.db.query<{ name: string; bytes: number }, []>("SELECT name, bytes FROM remote_media").all();
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.name, row.bytes);
    return map;
  }

  record(name: string, bytes: number): void {
    this.upsertStmt.run(name, bytes, new Date().toISOString());
  }

  close(): void {
    this.db.close();
  }
}
