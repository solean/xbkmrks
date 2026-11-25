import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Root of the `ft sync` data directory. Overridable for testing or custom installs. */
export const SOURCE_DIR = resolve(
  process.env.FT_BOOKMARKS_DIR ?? join(homedir(), ".ft-bookmarks"),
);

export const SOURCE = {
  jsonl: join(SOURCE_DIR, "bookmarks.jsonl"),
  manifest: join(SOURCE_DIR, "media-manifest.json"),
  db: join(SOURCE_DIR, "bookmarks.db"),
  meta: join(SOURCE_DIR, "bookmarks-meta.json"),
  media: join(SOURCE_DIR, "media"),
} as const;

export const DATA_DIR = resolve(import.meta.dir, "..", "data");
export const INDEX_DB = join(DATA_DIR, "index.db");
export const REMOTE_MEDIA_DB = join(DATA_DIR, "remote-media.db");
export const DIST_DIR = resolve(import.meta.dir, "..", "dist");
