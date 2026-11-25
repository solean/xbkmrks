/**
 * Uploads downloaded media from `~/.ft-bookmarks/media` to S3-compatible object
 * storage, verifies each upload with a HEAD size check, and tracks verified
 * objects in `data/remote-media.db`.
 *
 * Safe by default: local files are only removed when `--evict` is passed.
 */
import { existsSync, statSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { SOURCE } from "./paths.ts";
import { MediaStorage, RemoteMediaRegistry } from "./storage.ts";

const MEDIA_FILE = /^[A-Za-z0-9._-]+$/;

type ManifestEntry = {
  localPath?: string;
  status?: string;
};

type LocalMedia = {
  name: string;
  path: string;
  bytes: number;
};

type Options = {
  evict: boolean;
  recheck: boolean;
  dryRun: boolean;
  limit: number | null;
  concurrency: number;
  help: boolean;
};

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

function parseArgs(argv: string[]): Options {
  const opts: Options = {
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

function formatBytes(bytes: number): string {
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

async function collectLocalMedia(): Promise<{ items: LocalMedia[]; missingOnDisk: number }> {
  if (!existsSync(SOURCE.manifest)) {
    throw new Error(`No media manifest found at ${SOURCE.manifest}`);
  }
  const manifest = (await Bun.file(SOURCE.manifest).json()) as { entries?: ManifestEntry[] };
  const seen = new Set<string>();
  const items: LocalMedia[] = [];
  let missingOnDisk = 0;

  for (const entry of manifest.entries ?? []) {
    if (entry.status !== "downloaded" || !entry.localPath) continue;
    const name = basename(entry.localPath);
    if (!MEDIA_FILE.test(name) || seen.has(name)) continue;
    seen.add(name);

    const path = join(SOURCE.media, name);
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size === 0) {
        missingOnDisk++;
        continue;
      }
      items.push({ name, path, bytes: stat.size });
    } catch {
      missingOnDisk++;
    }
  }

  return { items, missingOnDisk };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const maybeStorage = MediaStorage.fromEnv();
  if (!maybeStorage) {
    console.error("Object storage is not configured.");
    console.error("Set S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY in .env.");
    process.exit(1);
  }
  const storage = maybeStorage;

  console.log(`bucket        ${storage.config.bucket} (${storage.config.endpoint})`);
  console.log(`source        ${SOURCE.media}`);

  const { items: localItems, missingOnDisk } = await collectLocalMedia();
  const registry = new RemoteMediaRegistry();
  const known = registry.loadAll();

  const work: Array<{ item: LocalMedia; needsUpload: boolean }> = [];
  let skipped = 0;

  for (const item of localItems) {
    const alreadyUploaded = !opts.recheck && known.get(item.name) === item.bytes;
    if (alreadyUploaded && !opts.evict) {
      skipped++;
      continue;
    }
    work.push({ item, needsUpload: !alreadyUploaded });
    if (opts.limit !== null && work.length >= opts.limit) break;
  }

  const toUpload = work.filter((w) => w.needsUpload);
  const uploadBytes = toUpload.reduce((sum, w) => sum + w.item.bytes, 0);
  const evictBytes = opts.evict ? work.reduce((sum, w) => sum + w.item.bytes, 0) : 0;

  console.log(
    `found         ${localItems.length} local files (${missingOnDisk} manifest entries not on disk, ${skipped} already uploaded)`,
  );
  console.log(
    `plan          upload ${toUpload.length} (${formatBytes(uploadBytes)})${opts.evict ? `, evict ${work.length} (${formatBytes(evictBytes)})` : ""}`,
  );

  if (work.length === 0) {
    console.log("Nothing to do.");
    registry.close();
    return;
  }

  if (opts.dryRun) {
    if (work.length <= 20) {
      for (const { item, needsUpload } of work) {
        const action = needsUpload ? (opts.evict ? "upload+evict" : "upload") : "evict";
        console.log(`  [dry-run] ${action}  ${item.name} (${formatBytes(item.bytes)})`);
      }
    }
    registry.close();
    return;
  }

  let stopping = false;
  const onSigint = () => {
    if (stopping) process.exit(130);
    stopping = true;
    process.stdout.write("\nStopping after in-flight transfers finish…\n");
  };
  process.on("SIGINT", onSigint);

  const startedAt = Date.now();
  let nextIndex = 0;
  let processed = 0;
  let uploadedCount = 0;
  let verifiedExistingCount = 0;
  let evictedCount = 0;
  let bytesUploaded = 0;
  let bytesEvicted = 0;
  const failures: Array<{ name: string; error: string }> = [];
  const isTTY = Boolean(process.stdout.isTTY);
  let lastReport = 0;

  const renderProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastReport < 250) return;
    lastReport = now;
    const elapsedSec = Math.max(0.001, (now - startedAt) / 1000);
    const rate = bytesUploaded > 0 ? ` · ${formatBytes(bytesUploaded / elapsedSec)}/s` : "";
    const line = `progress      ${processed}/${work.length} · uploaded ${uploadedCount} (${formatBytes(bytesUploaded)})${
      opts.evict ? ` · evicted ${evictedCount} (${formatBytes(bytesEvicted)})` : ""
    }${failures.length ? ` · failed ${failures.length}` : ""}${rate}`;
    if (isTTY) {
      process.stdout.write(`\r\x1b[K${line}`);
    } else if (force || processed % 100 === 0) {
      console.log(line);
    }
  };

  async function worker(): Promise<void> {
    while (!stopping) {
      const idx = nextIndex++;
      if (idx >= work.length) return;
      const task = work[idx]!;
      const { item, needsUpload } = task;

      try {
        if (needsUpload) {
          let remoteSize: number | null = null;
          if (opts.recheck) {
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

        if (opts.evict) {
          unlinkSync(item.path);
          evictedCount++;
          bytesEvicted += item.bytes;
          if (work.length <= 5) {
            if (isTTY) process.stdout.write("\r\x1b[K");
            console.log(`evicted       ${item.name} (${formatBytes(item.bytes)})`);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push({ name: item.name, error: message });
      } finally {
        processed++;
        renderProgress();
      }
    }
  }

  try {
    const workerCount = Math.min(opts.concurrency, work.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    renderProgress(true);
    if (isTTY) process.stdout.write("\n");
  } finally {
    process.off("SIGINT", onSigint);
    registry.close();
  }

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(
    `done          ${elapsedSec}s · uploaded ${uploadedCount} (${formatBytes(bytesUploaded)})${
      verifiedExistingCount ? ` · verified existing ${verifiedExistingCount}` : ""
    }${opts.evict ? ` · evicted ${evictedCount} (${formatBytes(bytesEvicted)})` : ""}${
      failures.length ? ` · failed ${failures.length}` : ""
    }`,
  );

  if (failures.length > 0) {
    console.error("\nFailed files:");
    for (const f of failures.slice(0, 20)) {
      console.error(`  ${f.name}: ${f.error}`);
    }
    if (failures.length > 20) {
      console.error(`  … and ${failures.length - 20} more`);
    }
    process.exit(1);
  }
}

await main();
