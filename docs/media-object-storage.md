# Design: moving media to object storage

Status: implemented

## Problem

`~/.ft-bookmarks` is about 24 GB and growing. Almost all of it is `media/`:

| Path | Size |
| --- | --- |
| `media/` | 24 GB |
| `bookmarks.jsonl` | 14 MB |
| `bookmarks.db` | 9.9 MB |
| `media-manifest.json` | 7.7 MB |

The metadata is small and should stay local: the indexer calls `statSync` on the source files, and SQLite should not run from a synced folder. Only `media/` needs to move.

## What exists today

- The indexer (`server/indexer.ts`, manifest loop) builds the index only from `media-manifest.json`, using `basename(localPath)`. It never checks whether media files exist on disk, so moving them does not affect indexing.
- Media filenames are content hashes (e.g. `1b8d0e5351b5c33b.jpg`), so they can be used as object keys that never change.
- The frontend builds every media URL in one function, `mediaSrc(file, remote)` in `src/lib/api.ts`. It returns `/media/<file>`, or the original twimg URL when there is no local file.
- `serveMedia` in `server/index.ts` is the only code that reads media from disk. It already supports HTTP `Range` requests.

## Design

```mermaid
flowchart LR
  ft[ft sync] -->|writes| local[~/.ft-bookmarks/media]
  local --> push[pushLocalMedia / media:push]
  push -->|PUT + HEAD verify| b2[(Backblaze B2\nmedia/&lt;hash&gt;.ext)]
  push -->|verified → evict| local
  browser -->|/media/x.jpg| server[Bun server]
  server -->|local hit| local
  server -->|miss: 302 presigned URL| browser
  browser -->|GET + Range| b2
```

### 1. Storage

- Use a private Backblaze B2 bucket (via its S3-compatible API). Keys are `media/<name>`, using the same filenames as today.
- Objects are uploaded with `Content-Type` inferred from the file (`Bun.S3Client.write()` does not expose a `Cache-Control` upload option; caching is handled via stable in-memory presigned URLs + `Cache-Control: private, max-age=...` on the `302` redirect).
- B2 fits best for a mostly archival library: the first 10 GB are free, then ~$6.95/TB/month (~$0.10/month for 24 GB, ~$0.63/month for 100 GB), with free downloads up to 3× stored volume per month and built-in daily dollar spend caps. Cloudflare R2 also works with the same S3 config if unlimited egress or edge caching ever matters more. Avoid AWS S3 here: downloads cost about $0.09/GB beyond the free tier.

### 2. Upload & automatic eviction: `server/push-media.ts`

`pushLocalMedia()` powers both the CLI (`bun run media:push`) and automatic server-side pushes:

1. Check `readdirSync(mediaDir)` first so the common post-eviction case (empty dir) finishes in < 1 ms without parsing `media-manifest.json`.
2. Intersect files on disk with manifest entries marked `status === "downloaded"`.
3. Skip anything already recorded in `remote_media(name, bytes, uploaded_at)` inside a separate `data/remote-media.db` rather than `data/index.db` — `indexer.ts` rebuilds `index.db` from scratch whenever source files change, which would wipe upload state stored inside it.
4. Upload with bounded parallelism (default 8, configurable via `--concurrency`), verify each upload with a `HEAD` request that compares sizes, and record it in `data/remote-media.db`.
5. Delete the local copy only when `evict` / `--evict` is enabled and the size check passed. Without `--evict`, the CLI only backs up (`--limit`, `--dry-run`, and `--recheck` are also supported).

It is safe to interrupt and rerun: an interrupted run continues where it stopped.

Automatic triggers when S3 is configured (disable with `S3_AUTO_PUSH=0`):
- **UI Sync button (`server/index.ts`):** After `ft sync` finishes and `data/index.db` rebuilds, `afterSync` uploads, verifies, and evicts newly synced media while streaming progress to the UI.
- **Server startup (`server/index.ts`):** Runs a non-blocking background push+evict for any leftover files from a terminal `ft sync`. Startup and UI pushes share a single serialized queue (`enqueueMediaPush`) so they never race on the same files.
- **Terminal one-liner (`bun run sync`):** Runs `ft sync` via `server/sync.ts` and then `media:push --evict`. `fieldtheory` (`ft`) is bundled in `package.json` and resolved automatically (`FT_BIN` → `node_modules/.bin/ft` → `$PATH` → `~/.nvm`).

### 3. Serving: local first, then the bucket

```ts
const file = Bun.file(join(SOURCE.media, name));
if (file.size) return streamLocal(file, request); // today's code, unchanged
const { url, maxAge } = storage.presign(name);
return new Response(null, {
  status: 302,
  headers: { location: url, "cache-control": `private, max-age=${maxAge}` },
});
```

- The browser fetches from B2 directly. B2 handles `Range` itself, so video scrubbing only downloads what's needed, and the server never passes media bytes through.
- Presigned SigV4 URLs embed the signing timestamp (`X-Amz-Date`), so regenerating a URL on every request produces a different URL and defeats browser caching. `MediaStorage.presign()` caches signed URLs in memory per filename (24h TTL, refreshed 1h before expiry) and returns a matching `Cache-Control: private, max-age=...` on the `302` so the browser reuses the same URL and its cached asset.
- The frontend didn't need changes: `/media/...` URLs keep working, and `Avatar`/`Thumb` in `src/components/primitives.tsx` already fall back to the remote twimg URL on error.

#### Serving options considered

| Approach | Pros | Cons |
| --- | --- | --- |
| **302 to presigned URL** (chosen) | Bucket stays private, no bytes through the server, `Range` works | One extra round trip per file on first load |
| Server proxies the object | Browser only ever talks to localhost | Every byte goes through Bun, and `Range` forwarding has to be handled by hand |
| Public bucket on a custom domain | Simplest; `mediaSrc` just adds a base URL | Anyone with a URL can fetch it. Keys are hard to guess but not secret |

### 4. Config

Provider-agnostic S3 variables in `.env` (gitignored; only the server reads them):

```dotenv
S3_ENDPOINT=https://s3.us-west-004.backblazeb2.com
S3_REGION=us-west-004
S3_BUCKET=
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
# Optional overrides:
# S3_AUTO_PUSH=0          # disable auto-push on UI sync & server startup
# FT_BIN=/path/to/ft      # override the bundled fieldtheory binary
```

Bun's built-in S3 client (`Bun.S3Client`, including `presign()`) works directly with Backblaze B2's S3-compatible endpoint (as well as R2 or any other S3-compatible store), so no S3 SDK dependency is needed. If the `S3_*` variables are unset, the server behaves identically to local-only mode.

## Risks & status

1. **Verified: `ft sync` does not re-download evicted files.** Tested by evicting one file (`bun run media:push --evict --limit 1`), running `ft sync`, and confirming it stayed absent on disk while streaming cleanly from B2.
2. **Offline, uploaded-only media won't load.** `Avatar` and `Thumb` already fall back to the remote twimg URL on error (which also requires network); offline browsing of evicted media isn't supported.
3. **No local cache for evicted files.** Media viewed recently relies on browser cache or the network. A size-capped local disk cache filled on redirect misses can be added later if the extra round trip ever becomes noticeable.

## Changes

| File | Change |
| --- | --- |
| `.gitignore` | Ignored `.env` and `.env.local` |
| `server/paths.ts` | Exported `REMOTE_MEDIA_DB` (`data/remote-media.db`) |
| `server/storage.ts` (new) | `MediaStorage` (`Bun.S3Client`, config normalization, in-memory presigned URL cache, `uploadAndVerify`, `stat`) and `RemoteMediaRegistry` |
| `server/push-media.ts` (new) | Reusable `pushLocalMedia()` + CLI (`--evict`, `--limit`, `--concurrency`, `--recheck`, `--dry-run`) |
| `server/index.ts` | Local-first `serveMedia()` with `302` presigned fallback; serialized auto-push on UI Sync and server startup |
| `server/sync.ts` | `resolveFtBin()` preferring bundled `node_modules/.bin/ft` (with `FT_BIN`, `$PATH`, and `~/.nvm` fallbacks) + CLI mode for `bun run sync` |
| `package.json` | Added `fieldtheory` dependency and `media:push` / `sync` scripts |
| `README.md` | Documented S3/B2 setup, `media:push`, `sync`, auto-push, and bundled `ft` |

## Rollout (completed)

1. Created a private Backblaze B2 bucket with a bucket-scoped Read & Write Application Key, daily dollar caps under Caps & Alerts, and `.env` credentials.
2. Ran `bun run media:push` without `--evict` to back up all existing media (15,521 files, ~34.6 GB).
3. Tested `bun run media:push --evict --limit 1` — verified B2 streaming and confirmed `ft sync` did not re-download the evicted file.
4. Ran `bun run media:push --evict` to reclaim local disk space; future syncs push and evict automatically.
