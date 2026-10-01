/**
 * Builds `data/index.db` from the read-only `ft sync` output.
 *
 * Why a derived index: the synced SQLite db has no media columns and stores
 * `posted_at` in Twitter's non-sortable date format, while `bookmarks.jsonl`
 * carries media objects, dimensions, author profiles and quoted tweets but no
 * indexes. This merges both plus the media manifest into one query-ready shape.
 */
import { Database } from "bun:sqlite";
import { mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename } from "node:path";
import { DATA_DIR, INDEX_DB, SOURCE } from "./paths.ts";
import type { Media, MediaKind, QuotedTweet } from "./types.ts";

const SCHEMA_VERSION = 3;

type ManifestEntry = {
  sourceUrl: string;
  localPath?: string;
  bytes?: number;
  status: string;
};

type RawMediaObject = {
  type?: string;
  url?: string;
  width?: number;
  height?: number;
  videoVariants?: { bitrate?: number; url?: string }[];
};

type RawBookmark = {
  id: string;
  url: string;
  text?: string;
  authorHandle?: string;
  authorName?: string;
  authorProfileImageUrl?: string;
  author?: {
    handle?: string;
    name?: string;
    profileImageUrl?: string;
    bio?: string;
    followerCount?: number;
    isVerified?: boolean;
  };
  postedAt?: string;
  syncedAt?: string;
  language?: string;
  inReplyToStatusId?: string;
  quotedStatusId?: string;
  quotedTweet?: {
    id?: string;
    url?: string;
    text?: string;
    authorHandle?: string;
    authorName?: string;
    authorProfileImageUrl?: string;
    postedAt?: string;
    media?: string[];
    mediaObjects?: RawMediaObject[];
  };
  engagement?: {
    likeCount?: number;
    repostCount?: number;
    replyCount?: number;
    quoteCount?: number;
    bookmarkCount?: number;
  };
  media?: string[];
  mediaObjects?: RawMediaObject[];
  links?: string[];
};

const AVATAR_SIZE_RE = /_(normal|bigger|mini|reasonably_small|\d+x\d+)(?=\.[a-z]{3,4}$)/i;

/** sourceUrl -> local file, plus a size-agnostic key so `_normal` matches `_400x400`. */
class MediaMap {
  private exact = new Map<string, { file: string; bytes: number }>();
  private loose = new Map<string, { file: string; bytes: number }>();

  add(url: string, file: string, bytes: number) {
    const value = { file, bytes };
    this.exact.set(url, value);
    const loose = url.replace(AVATAR_SIZE_RE, "");
    if (loose !== url && !this.loose.has(loose)) this.loose.set(loose, value);
  }

  get(url: string | undefined | null) {
    if (!url) return null;
    return this.exact.get(url) ?? this.loose.get(url.replace(AVATAR_SIZE_RE, "")) ?? null;
  }
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
  "&nbsp;": " ",
};

/**
 * Decodes the entities X escapes, drops the trailing t.co shorteners that duplicate the
 * media/quote/link cards rendered as real elements, and swaps the remaining inline
 * shorteners for their expanded targets — X lists link entities in the order they appear.
 */
function cleanText(raw: string | undefined, links: string[] = []): string {
  let text = (raw ?? "").replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENTITIES[m] ?? m);
  text = text.replace(/(?:\s*https:\/\/t\.co\/[A-Za-z0-9]+)+\s*$/, "");
  let next = 0;
  // Keep a shortener we cannot expand: t.co still resolves, a dangling sentence does not.
  text = text.replace(/https:\/\/t\.co\/[A-Za-z0-9]+/g, (match) => links[next++] ?? match);
  return text.replace(/[ \t]{2,}/g, " ").trim();
}

function parsePosted(value: string | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function buildMedia(raw: RawBookmark["mediaObjects"], urls: string[] | undefined, files: MediaMap): Media[] {
  const objects: RawMediaObject[] = raw?.length ? raw : (urls ?? []).map((url) => ({ type: "photo", url }));
  const out: Media[] = [];
  for (const object of objects) {
    const url = object.url;
    if (!url) continue;
    const still = files.get(url);
    const variants = (object.videoVariants ?? [])
      .filter((v) => v.url)
      .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
    const localVariant = variants.find((v) => files.get(v.url!));
    const video = localVariant ? files.get(localVariant.url!) : null;
    out.push({
      type: (object.type === "video" ? "video" : object.type === "animated_gif" ? "gif" : "photo") as MediaKind,
      w: object.width ?? 0,
      h: object.height ?? 0,
      file: still?.file ?? null,
      url,
      video: video?.file ?? null,
      videoUrl: variants[0]?.url ?? null,
      bytes: video?.bytes ?? 0,
    });
  }
  return out;
}

function buildQuoted(raw: RawBookmark["quotedTweet"], files: MediaMap): QuotedTweet | null {
  if (!raw?.id) return null;
  const avatar = files.get(raw.authorProfileImageUrl);
  return {
    id: raw.id,
    url: raw.url ?? `https://x.com/i/status/${raw.id}`,
    text: cleanText(raw.text),
    authorHandle: raw.authorHandle ?? null,
    authorName: raw.authorName ?? null,
    authorAvatar: avatar?.file ?? null,
    authorAvatarUrl: raw.authorProfileImageUrl ?? null,
    postedAt: parsePosted(raw.postedAt),
    media: buildMedia(raw.mediaObjects, raw.media, files),
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export type SourceSignature = { schema: number; jsonl: string; manifest: string; db: string };

function fingerprint(path: string): string {
  try {
    const stat = statSync(path);
    return `${stat.size}:${Math.round(stat.mtimeMs)}`;
  } catch {
    return "missing";
  }
}

export function sourceSignature(): SourceSignature {
  return {
    schema: SCHEMA_VERSION,
    jsonl: fingerprint(SOURCE.jsonl),
    manifest: fingerprint(SOURCE.manifest),
    db: fingerprint(SOURCE.db),
  };
}

export function indexIsCurrent(): boolean {
  try {
    statSync(INDEX_DB);
  } catch {
    return false;
  }
  const db = new Database(INDEX_DB, { readonly: true });
  try {
    const row = db.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'signature'").get();
    return row?.value === JSON.stringify(sourceSignature());
  } catch {
    return false;
  } finally {
    db.close();
  }
}

const SCHEMA = `
CREATE TABLE bookmarks (
  rowid             INTEGER PRIMARY KEY,
  id                TEXT NOT NULL UNIQUE,
  url               TEXT NOT NULL,
  text              TEXT NOT NULL,
  author_handle     TEXT,
  author_name       TEXT,
  author_avatar     TEXT,
  author_avatar_url TEXT,
  author_verified   INTEGER NOT NULL DEFAULT 0,
  author_bio        TEXT,
  author_followers  INTEGER,
  posted_at         INTEGER,
  synced_at         INTEGER,
  saved_rank        INTEGER NOT NULL,
  lang              TEXT,
  likes             INTEGER NOT NULL DEFAULT 0,
  reposts           INTEGER NOT NULL DEFAULT 0,
  replies           INTEGER NOT NULL DEFAULT 0,
  quotes            INTEGER NOT NULL DEFAULT 0,
  bookmarks         INTEGER NOT NULL DEFAULT 0,
  kind              TEXT NOT NULL,
  is_reply          INTEGER NOT NULL DEFAULT 0,
  media_count       INTEGER NOT NULL DEFAULT 0,
  category          TEXT,
  domain            TEXT,
  media_json        TEXT,
  links_json        TEXT,
  quoted_json       TEXT,
  search_blob       TEXT
);
CREATE INDEX idx_saved   ON bookmarks(saved_rank DESC);
CREATE INDEX idx_posted  ON bookmarks(posted_at DESC);
CREATE INDEX idx_likes   ON bookmarks(likes DESC);
CREATE INDEX idx_saves   ON bookmarks(bookmarks DESC);
CREATE INDEX idx_author  ON bookmarks(author_handle);
CREATE INDEX idx_kind    ON bookmarks(kind);
CREATE INDEX idx_cat     ON bookmarks(category);
CREATE INDEX idx_domain  ON bookmarks(domain);
CREATE INDEX idx_lang    ON bookmarks(lang);
CREATE VIRTUAL TABLE fts USING fts5(
  text, author_handle, author_name, search_blob,
  content = 'bookmarks',
  content_rowid = 'rowid',
  tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export async function buildIndex({ quiet = false } = {}): Promise<{ rows: number; ms: number }> {
  const started = Bun.nanoseconds();
  const log = (message: string) => {
    if (!quiet) console.log(message);
  };

  const files = new MediaMap();
  const manifest = (await Bun.file(SOURCE.manifest).json()) as { entries?: ManifestEntry[] };
  for (const entry of manifest.entries ?? []) {
    if (entry.status !== "downloaded" || !entry.localPath) continue;
    files.add(entry.sourceUrl, basename(entry.localPath), entry.bytes ?? 0);
  }
  log(`  media manifest: ${(manifest.entries ?? []).length} entries`);

  // Enrichment (category/domain) only exists in the synced SQLite db.
  const enrichment = new Map<string, { category: string | null; domain: string | null }>();
  try {
    const source = new Database(SOURCE.db, { readonly: true });
    const rows = source
      .query<{ id: string; primary_category: string | null; primary_domain: string | null }, []>(
        "SELECT id, primary_category, primary_domain FROM bookmarks",
      )
      .all();
    for (const row of rows) {
      const category = row.primary_category && row.primary_category !== "unclassified" ? row.primary_category : null;
      if (category || row.primary_domain) enrichment.set(row.id, { category, domain: row.primary_domain ?? null });
    }
    source.close();
    log(`  enrichment: ${enrichment.size} classified bookmarks`);
  } catch (error) {
    log(`  enrichment: skipped (${(error as Error).message})`);
  }

  mkdirSync(DATA_DIR, { recursive: true });
  // Built beside the live index and renamed over it, so readers keep the old file until they reopen.
  const building = `${INDEX_DB}.building`;
  removeDatabase(building);
  const db = new Database(building, { create: true });
  // No journal: a failed build is simply rebuilt, and a rollback-mode file leaves readers no -wal/-shm.
  db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
  db.exec(SCHEMA);

  const insert = db.prepare(`
    INSERT INTO bookmarks (
      id, url, text, author_handle, author_name, author_avatar, author_avatar_url,
      author_verified, author_bio, author_followers, posted_at, synced_at, saved_rank,
      lang, likes, reposts, replies, quotes, bookmarks, kind, is_reply, media_count,
      category, domain, media_json, links_json, quoted_json, search_blob
    ) VALUES (
      $id, $url, $text, $author_handle, $author_name, $author_avatar, $author_avatar_url,
      $author_verified, $author_bio, $author_followers, $posted_at, $synced_at, $saved_rank,
      $lang, $likes, $reposts, $replies, $quotes, $bookmarks, $kind, $is_reply, $media_count,
      $category, $domain, $media_json, $links_json, $quoted_json, $search_blob
    )
  `);

  const text = await Bun.file(SOURCE.jsonl).text();
  const lines = text.split("\n");
  const total = lines.reduce((n, line) => n + (line.trim() ? 1 : 0), 0);

  let rows = 0;
  const seen = new Set<string>();
  const run = db.transaction(() => {
    let position = 0;
    for (const line of lines) {
      if (!line.trim()) continue;
      position += 1;
      const raw = JSON.parse(line) as RawBookmark;
      if (seen.has(raw.id)) continue;
      seen.add(raw.id);

      const media = buildMedia(raw.mediaObjects, raw.media, files);
      const quoted = buildQuoted(raw.quotedTweet, files);
      const links = (raw.links ?? []).filter((link) => !link.startsWith("https://t.co/"));
      const avatarUrl = raw.authorProfileImageUrl ?? raw.author?.profileImageUrl ?? null;
      const avatar = files.get(avatarUrl);
      const body = cleanText(raw.text, links);
      const enriched = enrichment.get(raw.id);
      const hasVideo = media.some((m) => m.type === "video" || m.type === "gif");
      const kind = hasVideo ? "video" : media.length ? "photo" : links.length ? "link" : "text";

      insert.run({
        $id: raw.id,
        $url: raw.url,
        $text: body,
        $author_handle: raw.authorHandle ?? raw.author?.handle ?? null,
        $author_name: raw.authorName ?? raw.author?.name ?? null,
        $author_avatar: avatar?.file ?? null,
        $author_avatar_url: avatarUrl,
        $author_verified: raw.author?.isVerified ? 1 : 0,
        $author_bio: raw.author?.bio ? cleanText(raw.author.bio) : null,
        $author_followers: raw.author?.followerCount ?? null,
        $posted_at: parsePosted(raw.postedAt),
        $synced_at: parsePosted(raw.syncedAt),
        // The file is ordered by X's descending bookmark cursor, so line order is save order.
        $saved_rank: total - position,
        $lang: raw.language ?? null,
        $likes: raw.engagement?.likeCount ?? 0,
        $reposts: raw.engagement?.repostCount ?? 0,
        $replies: raw.engagement?.replyCount ?? 0,
        $quotes: raw.engagement?.quoteCount ?? 0,
        $bookmarks: raw.engagement?.bookmarkCount ?? 0,
        $kind: kind,
        $is_reply: raw.inReplyToStatusId ? 1 : 0,
        $media_count: media.length,
        $category: enriched?.category ?? null,
        $domain: enriched?.domain ?? null,
        $media_json: media.length ? JSON.stringify(media) : null,
        $links_json: links.length ? JSON.stringify(links) : null,
        $quoted_json: quoted ? JSON.stringify(quoted) : null,
        $search_blob: [quoted?.text ?? "", quoted?.authorHandle ?? "", ...links.map(hostOf), links.join(" ")]
          .filter(Boolean)
          .join(" "),
      });
      rows += 1;
    }
  });
  run();

  db.exec("INSERT INTO fts(fts) VALUES('rebuild')");
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("signature", JSON.stringify(sourceSignature()));
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("built_at", new Date().toISOString());
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("rows", String(rows));
  db.exec("PRAGMA optimize; VACUUM;");
  db.close();
  // A WAL-mode index from before left these beside it; the new file must not inherit them.
  renameSync(building, INDEX_DB);
  rmSync(`${INDEX_DB}-wal`, { force: true });
  rmSync(`${INDEX_DB}-shm`, { force: true });

  const ms = Math.round((Bun.nanoseconds() - started) / 1e6);
  log(`  indexed ${rows} bookmarks in ${ms}ms -> ${INDEX_DB}`);
  return { rows, ms };
}

function removeDatabase(path: string) {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(path + suffix, { force: true });
}

if (import.meta.main) {
  console.log(`Indexing ${SOURCE.jsonl}`);
  await buildIndex();
}
