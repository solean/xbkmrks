import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { buildIndex, indexIsCurrent } from "./indexer.ts";
import { DIST_DIR, INDEX_DB, SOURCE, SOURCE_DIR } from "./paths.ts";
import { formatBytes, pushLocalMedia, type PushResult } from "./push-media.ts";
import { BookmarkStore, parseFilters } from "./query.ts";
import { MediaStorage } from "./storage.ts";
import { SyncJob } from "./sync.ts";

const DEV = process.argv.includes("--dev");
const PORT = Number(process.env.PORT ?? 8787);
const MEDIA_FILE = /^[A-Za-z0-9._-]+$/;
const IMMUTABLE = "public, max-age=31536000, immutable";

if (!existsSync(SOURCE.jsonl)) {
  console.error(`No bookmarks found at ${SOURCE.jsonl}`);
  console.error("Run `ft sync` first, or point FT_BOOKMARKS_DIR at your data directory.");
  process.exit(1);
}

if (!indexIsCurrent()) {
  console.log("Source data changed — rebuilding index…");
  await buildIndex();
}

let store = new BookmarkStore(INDEX_DB);
const storage = MediaStorage.fromEnv();
const AUTO_PUSH = Boolean(storage) && process.env.S3_AUTO_PUSH !== "0";

let pushTail: Promise<void> = Promise.resolve();
let pushActive = false;

/**
 * Serializes automatic push+evict runs so a startup background push and the
 * UI Sync button never upload or unlink the same files concurrently.
 */
function enqueueMediaPush(label: "startup" | "sync", report?: (message: string) => void): Promise<PushResult | null> {
  if (!storage) return Promise.resolve(null);
  const client = storage;
  if (pushActive) report?.("Waiting for background media push…");

  const run = async (): Promise<PushResult> => {
    pushActive = true;
    try {
      const result = await pushLocalMedia({
        storage: client,
        evict: true,
        onPlan: ({ work, uploadCount, uploadBytes }) => {
          if (work.length === 0) return;
          const summary =
            uploadCount > 0
              ? `Uploading ${uploadCount} media file${uploadCount === 1 ? "" : "s"} (${formatBytes(uploadBytes)})…`
              : `Evicting ${work.length} backed-up media file${work.length === 1 ? "" : "s"}…`;
          console.log(`media push    [${label}] ${summary}`);
          report?.(summary);
        },
        onProgress: (p) => {
          report?.(`Uploading media ${p.processed}/${p.total}…`);
        },
      });
      if (result.total > 0) {
        console.log(
          `media push    [${label}] done: uploaded ${result.uploadedCount} (${formatBytes(result.bytesUploaded)}), evicted ${result.evictedCount}${
            result.failedCount ? `, failed ${result.failedCount}` : ""
          }`,
        );
      }
      return result;
    } finally {
      pushActive = false;
    }
  };

  const task = pushTail.then(run, run);
  pushTail = task.then(
    () => {},
    () => {},
  );
  return task;
}

const sync = new SyncJob(async (report) => {
  let added = 0;
  if (!indexIsCurrent()) {
    report("Rebuilding index…");
    const before = Number(store.meta.rows ?? 0);
    // The rebuild renames a fresh file into place; this reader serves the old one until swapped.
    await buildIndex({ quiet: true });
    store.close();
    store = new BookmarkStore(INDEX_DB);
    added = Number(store.meta.rows ?? 0) - before;
  }

  if (AUTO_PUSH) {
    const pushed = await enqueueMediaPush("sync", report);
    if (pushed && pushed.failures.length > 0) {
      const first = pushed.failures[0]!;
      throw new Error(
        `Media push failed for ${pushed.failures.length} file${pushed.failures.length === 1 ? "" : "s"} (${first.name}: ${first.error})`,
      );
    }
  }

  return added;
});

function json(data: unknown, cache = "no-store", status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache },
  });
}

/** Streams local media (honouring Range), falling back to a presigned S3 redirect when evicted. */
async function serveMedia(name: string, request: Request): Promise<Response> {
  if (!MEDIA_FILE.test(name)) return new Response("Bad media name", { status: 400 });
  const file = Bun.file(join(SOURCE.media, name));
  const size = file.size;
  if (!size) {
    if (!storage) return new Response("Not found", { status: 404 });
    const { url, maxAge } = storage.presign(name);
    return new Response(null, {
      status: 302,
      headers: {
        location: url,
        "cache-control": `private, max-age=${maxAge}`,
      },
    });
  }

  const type = file.type || "application/octet-stream";
  const range = request.headers.get("range");
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (match) {
    const [, rawStart, rawEnd] = match;
    const start = rawStart ? Number(rawStart) : Math.max(0, size - Number(rawEnd || 0));
    const end = rawStart ? (rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1) : size - 1;
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    }
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: {
        "content-type": type,
        "content-length": String(end - start + 1),
        "content-range": `bytes ${start}-${end}/${size}`,
        "accept-ranges": "bytes",
        "cache-control": IMMUTABLE,
      },
    });
  }

  return new Response(file, {
    headers: {
      "content-type": type,
      "content-length": String(size),
      "accept-ranges": "bytes",
      "cache-control": IMMUTABLE,
    },
  });
}

function serveStatic(pathname: string): Response {
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  const candidate = join(DIST_DIR, relative);
  const file = candidate.startsWith(DIST_DIR) && extname(relative) ? Bun.file(candidate) : null;
  if (file?.size) {
    return new Response(file, {
      headers: { "cache-control": relative.startsWith("assets/") ? IMMUTABLE : "no-cache" },
    });
  }
  const shell = Bun.file(join(DIST_DIR, "index.html"));
  if (!shell.size) {
    return new Response("Frontend is not built yet. Run `bun run build`.", { status: 503 });
  }
  return new Response(shell, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
}

const server = Bun.serve({
  port: PORT,
  idleTimeout: 60,
  development: false,
  async fetch(request) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname.startsWith("/media/")) {
      return serveMedia(decodeURIComponent(pathname.slice("/media/".length)), request);
    }

    if (pathname === "/api/bookmarks") {
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 48) || 48, 200);
      const offset = Math.max(Number(url.searchParams.get("offset") ?? 0) || 0, 0);
      const { total, items } = store.page(parseFilters(url), limit, offset);
      return json({ total, offset, limit, items });
    }

    if (pathname.startsWith("/api/bookmarks/")) {
      const bookmark = store.byId(pathname.slice("/api/bookmarks/".length));
      return bookmark ? json(bookmark) : json({ error: "not found" }, "no-store", 404);
    }

    if (pathname === "/api/facets") return json(store.facets(parseFilters(url)));
    if (pathname === "/api/insights") return json(store.insights(parseFilters(url)));

    if (pathname === "/api/sync") {
      if (request.method === "POST") sync.start();
      return json(sync.state);
    }

    if (pathname === "/api/status") {
      const meta = store.meta;
      return json({ sourceDir: SOURCE_DIR, total: Number(meta.rows ?? 0), builtAt: meta.built_at ?? null });
    }

    if (pathname.startsWith("/api/")) return json({ error: "unknown endpoint" }, "no-store", 404);

    return serveStatic(pathname);
  },
});

console.log(`xbkmrks api   http://localhost:${server.port}`);
console.log(`data          ${SOURCE_DIR}`);
if (storage) {
  console.log(`media bucket  ${storage.config.bucket} (${storage.config.endpoint})${AUTO_PUSH ? " · auto-push on" : ""}`);
}

if (AUTO_PUSH) {
  void enqueueMediaPush("startup").catch((error) => {
    console.error(`media push    [startup] failed: ${error instanceof Error ? error.message : String(error)}`);
  });
}

if (DEV) {
  const vite = Bun.spawn(["bunx", "vite", "--host", "127.0.0.1"], {
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, XBKMRKS_API: String(server.port) },
  });
  process.on("SIGINT", () => {
    vite.kill();
    process.exit(0);
  });
  await vite.exited;
}
