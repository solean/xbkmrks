/**
 * Uploads downloaded media from `~/.ft-bookmarks/media` to S3-compatible object
 * storage, verifies each upload with a HEAD size check, and tracks verified
 * objects in `data/remote-media.db`.
 *
 * Safe by default when run via CLI: local files are only removed when `--evict` is passed.
 */
import { existsSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { REMOTE_MEDIA_DB, SOURCE } from "./paths.ts";
import { MediaStorage, RemoteMediaRegistry } from "./storage.ts";

const MEDIA_FILE = /^[A-Za-z0-9._-]+$/;

type ManifestEntry = {
  localPath?: string;
  status?: string;
};

export type LocalMedia = {
  name: string;
  path: string;
  bytes: number;
};

export type MediaUploader = Pick<MediaStorage, "stat" | "uploadAndVerify">;

export type PushProgress = {
  processed: number;
  total: number;
  uploadedCount: number;
  verifiedExistingCount: number;
  evictedCount: number;
  bytesUploaded: number;
  bytesEvicted: number;
  failedCount: number;
};

export type PushFailure = {
  name: string;
  error: string;
};

export type PushResult = PushProgress & {
  localCount: number;
  skippedCount: number;
  plannedUploads: number;
  plannedUploadBytes: number;
  plannedEvictBytes: number;
  evictedNames: string[];
  failures: PushFailure[];
  elapsedMs: number;
};

export type PushMediaOptions = {
  storage: MediaUploader;
  evict?: boolean;
  recheck?: boolean;
  dryRun?: boolean;
  limit?: number | null;
  concurrency?: number;
  manifestPath?: string;
  mediaDir?: string;
  registryPath?: string;
  shouldStop?: () => boolean;
  onPlan?: (plan: {
    localCount: number;
    skippedCount: number;
    work: Array<{ item: LocalMedia; needsUpload: boolean }>;
    uploadCount: number;
    uploadBytes: number;
    evictBytes: number;
  }) => void;
  onProgress?: (progress: PushProgress) => void;
  onEvict?: (item: LocalMedia, totalWork: number) => void;
};

type CliOptions = {
  evict: boolean;
  recheck: boolean;
  dryRun: boolean;
  limit: number | null;
  concurrency: number;
  help: boolean;
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unit]}`;
}

/**
 * Finds files that are both present on disk in `mediaDir` and marked
 * `status === "downloaded"` in `media-manifest.json`. Checking `readdirSync`
 * first keeps the common post-eviction case (empty dir) sub-millisecond.
 */
export async function collectLocalMedia(
  manifestPath: string = SOURCE.manifest,
  mediaDir: string = SOURCE.media,
): Promise<LocalMedia[]> {
  if (!existsSync(mediaDir)) return [];
  const onDisk = new Set(readdirSync(mediaDir));
  if (onDisk.size === 0) return [];

  if (!existsSync(manifestPath)) {
    throw new Error(`No media manifest found at ${manifestPath}`);
  }
  const manifest = (await Bun.file(manifestPath).json()) as { entries?: ManifestEntry[] };
  const seen = new Set<string>();
  const items: LocalMedia[] = [];

  for (const entry of manifest.entries ?? []) {
    if (entry.status !== "downloaded" || !entry.localPath) continue;
    const name = basename(entry.localPath);
    if (!MEDIA_FILE.test(name) || seen.has(name) || !onDisk.has(name)) continue;
    seen.add(name);

    const path = join(mediaDir, name);
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size === 0) continue;
      items.push({ name, path, bytes: stat.size });
    } catch {
      // File disappeared between readdir and stat; skip safely.
    }
  }

  return items;
}

/** Uploads verified local media to object storage and optionally evicts local copies. */
export async function pushLocalMedia(options: PushMediaOptions): Promise<PushResult> {
  const {
    storage,
    evict = false,
    recheck = false,
    dryRun = false,
    limit = null,
    concurrency = 8,
    manifestPath = SOURCE.manifest,
    mediaDir = SOURCE.media,
    registryPath = REMOTE_MEDIA_DB,
    shouldStop,
    onPlan,
    onProgress,
    onEvict,
  } = options;

  const startedAt = Date.now();
  const localItems = await collectLocalMedia(manifestPath, mediaDir);
  if (localItems.length === 0) {
    onPlan?.({ localCount: 0, skippedCount: 0, work: [], uploadCount: 0, uploadBytes: 0, evictBytes: 0 });
    return {
      localCount: 0,
      skippedCount: 0,
      plannedUploads: 0,
      plannedUploadBytes: 0,
      plannedEvictBytes: 0,
      processed: 0,
      total: 0,
      uploadedCount: 0,
      verifiedExistingCount: 0,
      evictedCount: 0,
      bytesUploaded: 0,
      bytesEvicted: 0,
      failedCount: 0,
      evictedNames: [],
      failures: [],
      elapsedMs: Date.now() - startedAt,
    };
  }

  const registry = new RemoteMediaRegistry(registryPath);
  try {
    const known = registry.loadAll();
    const work: Array<{ item: LocalMedia; needsUpload: boolean }> = [];
    let skippedCount = 0;

    for (const item of localItems) {
      const alreadyUploaded = !recheck && known.get(item.name) === item.bytes;
      if (alreadyUploaded && !evict) {
        skippedCount++;
        continue;
      }
      work.push({ item, needsUpload: !alreadyUploaded });
      if (limit !== null && work.length >= limit) break;
    }

    const toUpload = work.filter((w) => w.needsUpload);
    const plannedUploadBytes = toUpload.reduce((sum, w) => sum + w.item.bytes, 0);
    const plannedEvictBytes = evict ? work.reduce((sum, w) => sum + w.item.bytes, 0) : 0;

    onPlan?.({
      localCount: localItems.length,
      skippedCount,
      work,
      uploadCount: toUpload.length,
      uploadBytes: plannedUploadBytes,
      evictBytes: plannedEvictBytes,
    });

    if (work.length === 0 || dryRun) {
      return {
        localCount: localItems.length,
        skippedCount,
        plannedUploads: toUpload.length,
        plannedUploadBytes,
        plannedEvictBytes,
        processed: 0,
        total: work.length,
        uploadedCount: 0,
        verifiedExistingCount: 0,
        evictedCount: 0,
        bytesUploaded: 0,
        bytesEvicted: 0,
        failedCount: 0,
        evictedNames: [],
        failures: [],
        elapsedMs: Date.now() - startedAt,
      };
    }

    let nextIndex = 0;
    let processed = 0;
    let uploadedCount = 0;
    let verifiedExistingCount = 0;
    let evictedCount = 0;
    let bytesUploaded = 0;
    let bytesEvicted = 0;
    const evictedNames: string[] = [];
    const failures: PushFailure[] = [];

    const snapshot = (): PushProgress => ({
      processed,
      total: work.length,
      uploadedCount,
      verifiedExistingCount,
      evictedCount,
      bytesUploaded,
      bytesEvicted,
      failedCount: failures.length,
    });

    const worker = async (): Promise<void> => {
      while (!shouldStop?.()) {
        const idx = nextIndex++;
        if (idx >= work.length) return;
        const { item, needsUpload } = work[idx]!;

        try {
          if (needsUpload) {
            let remoteSize: number | null = null;
            if (recheck) {
              remoteSize = await storage.stat(item.name);
            }

            if (remoteSize === item.bytes) {
              verifiedExistingCount++;
            } else {
              const verifiedSize = await storage.uploadAndVerify(item.name, item.path);
              if (verifiedSize !== item.bytes) {
                throw new Error(`Size mismatch after upload: local=${item.bytes}, remote=${verifiedSize}`);
              }
              uploadedCount++;
              bytesUploaded += item.bytes;
            }

            registry.record(item.name, item.bytes);
          }

          if (evict) {
            unlinkSync(item.path);
            evictedCount++;
            bytesEvicted += item.bytes;
            evictedNames.push(item.name);
            onEvict?.(item, work.length);
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          failures.push({ name: item.name, error: message });
        } finally {
          processed++;
          onProgress?.(snapshot());
        }
      }
    };

    const workerCount = Math.min(Math.max(1, Math.min(32, concurrency)), work.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return {
      localCount: localItems.length,
      skippedCount,
      plannedUploads: toUpload.length,
      plannedUploadBytes,
      plannedEvictBytes,
      ...snapshot(),
      evictedNames,
      failures,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    registry.close();
  }
}

function printHelp(): void {
  console.log(`Usage: bun run media:push [options]

Uploads downloaded media from ${SOURCE.media} to S3-compatible storage.
Backup-only by default — local files are never deleted unless --evict is passed.

Options:
  --evict            Delete local files after confirming they are uploaded
  --limit <n>        Process at most <n> files (e.g. --evict --limit 1 to test)
  --concurrency <n>  Parallel uploads (default: 8, range: 1-32)
  --recheck          Ignore local upload cache and HEAD-check the bucket
  --dry-run          Show what would be uploaded/evicted without changing anything
  -h, --help         Show this help message`);
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    evict: false,
    recheck: false,
    dryRun: false,
    limit: null,
    concurrency: 8,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--evict") {
      opts.evict = true;
    } else if (arg === "--recheck") {
      opts.recheck = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--limit" || arg?.startsWith("--limit=")) {
      const raw = arg.includes("=") ? arg.slice("--limit=".length) : argv[++i];
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1) throw new Error(`Invalid --limit value: ${raw ?? "(missing)"}`);
      opts.limit = n;
    } else if (arg === "--concurrency" || arg?.startsWith("--concurrency=")) {
      const raw = arg.includes("=") ? arg.slice("--concurrency=".length) : argv[++i];
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 32) {
        throw new Error(`Invalid --concurrency value (expected 1-32): ${raw ?? "(missing)"}`);
      }
      opts.concurrency = n;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const storage = MediaStorage.fromEnv();
  if (!storage) {
    console.error("Object storage is not configured.");
    console.error("Set S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY in .env.");
    process.exit(1);
  }

  console.log(`bucket        ${storage.config.bucket} (${storage.config.endpoint})`);
  console.log(`source        ${SOURCE.media}`);

  let stopping = false;
  const onSigint = () => {
    if (stopping) process.exit(130);
    stopping = true;
    process.stdout.write("\nStopping after in-flight transfers finish…\n");
  };
  process.on("SIGINT", onSigint);

  const isTTY = Boolean(process.stdout.isTTY);
  const startedAt = Date.now();
  let lastReport = 0;

  const renderProgress = (p: PushProgress, force = false) => {
    const now = Date.now();
    if (!force && now - lastReport < 250) return;
    lastReport = now;
    const elapsedSec = Math.max(0.001, (now - startedAt) / 1000);
    const rate = p.bytesUploaded > 0 ? ` · ${formatBytes(p.bytesUploaded / elapsedSec)}/s` : "";
    const line = `progress      ${p.processed}/${p.total} · uploaded ${p.uploadedCount} (${formatBytes(p.bytesUploaded)})${
      opts.evict ? ` · evicted ${p.evictedCount} (${formatBytes(p.bytesEvicted)})` : ""
    }${p.failedCount ? ` · failed ${p.failedCount}` : ""}${rate}`;
    if (isTTY) {
      process.stdout.write(`\r\x1b[K${line}`);
    } else if (force || p.processed % 100 === 0) {
      console.log(line);
    }
  };

  let result: PushResult;
  try {
    result = await pushLocalMedia({
      storage,
      evict: opts.evict,
      recheck: opts.recheck,
      dryRun: opts.dryRun,
      limit: opts.limit,
      concurrency: opts.concurrency,
      shouldStop: () => stopping,
      onPlan: ({ localCount, skippedCount, work, uploadCount, uploadBytes, evictBytes }) => {
        console.log(`found         ${localCount} local files (${skippedCount} already uploaded)`);
        console.log(
          `plan          upload ${uploadCount} (${formatBytes(uploadBytes)})${opts.evict ? `, evict ${work.length} (${formatBytes(evictBytes)})` : ""}`,
        );
        if (opts.dryRun && work.length > 0 && work.length <= 20) {
          for (const { item, needsUpload } of work) {
            const action = needsUpload ? (opts.evict ? "upload+evict" : "upload") : "evict";
            console.log(`  [dry-run] ${action}  ${item.name} (${formatBytes(item.bytes)})`);
          }
        }
      },
      onProgress: (p) => renderProgress(p),
      onEvict: (item, totalWork) => {
        if (totalWork <= 5) {
          if (isTTY) process.stdout.write("\r\x1b[K");
          console.log(`evicted       ${item.name} (${formatBytes(item.bytes)})`);
        }
      },
    });
  } finally {
    process.off("SIGINT", onSigint);
  }

  if (result.total === 0) {
    console.log("Nothing to do.");
    return;
  }
  if (opts.dryRun) return;

  renderProgress(result, true);
  if (isTTY) process.stdout.write("\n");

  const elapsedSec = (result.elapsedMs / 1000).toFixed(1);
  console.log(
    `done          ${elapsedSec}s · uploaded ${result.uploadedCount} (${formatBytes(result.bytesUploaded)})${
      result.verifiedExistingCount ? ` · verified existing ${result.verifiedExistingCount}` : ""
    }${opts.evict ? ` · evicted ${result.evictedCount} (${formatBytes(result.bytesEvicted)})` : ""}${
      result.failedCount ? ` · failed ${result.failedCount}` : ""
    }`,
  );

  if (result.failures.length > 0) {
    console.error("\nFailed files:");
    for (const f of result.failures.slice(0, 20)) {
      console.error(`  ${f.name}: ${f.error}`);
    }
    if (result.failures.length > 20) {
      console.error(`  … and ${result.failures.length - 20} more`);
    }
    process.exit(1);
  }
}

if (import.meta.main) {
  await main();
}
