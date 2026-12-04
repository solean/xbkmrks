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
  local --> push[bun run media:push]
  push -->|PUT, immutable| b2[(Backblaze B2\nmedia/&lt;hash&gt;.ext)]
  push -->|verified → evict| local
  browser -->|/media/x.jpg| server[Bun server]
  server -->|local hit| local
  server -->|miss: 302 presigned URL| browser
  browser -->|GET + Range| b2
```

### 1. Storage

- Use a private Backblaze B2 bucket (via its S3-compatible API). Keys are `media/<name>`, using the same filenames as today.
- Upload each object with `Content-Type` and `Cache-Control: public, max-age=31536000, immutable`.
- B2 fits best for a mostly archival library: the first 10 GB are free, then ~$6.95/TB/month (~$0.10/month for 24 GB, ~$0.63/month for 100 GB), with free downloads up to 3× stored volume per month and built-in hard spend caps. Cloudflare R2 also works with the same S3 config if unlimited egress or edge caching ever matters more. Avoid AWS S3 here: downloads cost about $0.09/GB beyond the free tier.

### 2. Upload: `server/push-media.ts` (`bun run media:push`)

Run it after `ft sync`.

1. Read the manifest and take entries with `status === "downloaded"` whose local file exists.
2. Skip anything already uploaded. Track uploads in a `remote_media(name, bytes, uploaded_at)` table in a separate `data/remote-media.db` rather than `data/index.db` — `indexer.ts` rebuilds `index.db` from scratch whenever source files change, which would wipe upload state stored inside it.
3. Upload with limited parallelism (about 8 at a time), then check each upload with a `HEAD` request that compares sizes.
4. Delete the local copy only when `--evict` is passed and the check passed. Without the flag, the script only backs up.

It is safe to rerun: an interrupted run continues where it stopped.

### 3. Serving: local first, then the bucket

```ts
const file = Bun.file(join(SOURCE.media, name));
if (file.size) return streamLocal(file, request);   // today's code, unchanged
return Response.redirect(await presign(name), 302); // browser goes straight to B2
```

- The browser fetches from B2 directly. B2 handles `Range` itself, so video scrubbing only downloads what's needed, and the server never passes media bytes through.
- Presigned SigV4 URLs embed the signing timestamp (`X-Amz-Date`), so regenerating a URL on every request produces a different URL and defeats browser caching. Cache generated presigned URLs in memory per filename (e.g., 12–24h TTL, refreshed shortly before expiry) and return a matching `Cache-Control: private, max-age=...` on the `302` so the browser reuses the same URL and its cached asset.
- The frontend doesn't change: `/media/...` URLs keep working. Whether a file is local or remote is decided when it's requested, not stored in the index.

#### Serving options considered

| Approach | Pros | Cons |
| --- | --- | --- |
| **302 to presigned URL** (chosen) | Bucket stays private, no bytes through the server, `Range` works | One extra round trip per file on first load |
| Server proxies the object | Browser only ever talks to localhost | Every byte goes through Bun, and `Range` forwarding has to be handled by hand |
| Public bucket on a custom domain | Simplest; `mediaSrc` just adds a base URL | Anyone with a URL can fetch it. Keys are hard to guess but not secret |

### 4. Config

Add provider-agnostic S3 variables to `.env` (only the server reads them):

```
S3_ENDPOINT=https://s3.us-west-004.backblazeb2.com
S3_REGION=us-west-004
S3_BUCKET=
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
```

Bun's built-in S3 client (`Bun.S3Client`, including `presign()`) works directly with Backblaze B2's S3-compatible endpoint (as well as R2 or any other S3-compatible store), so no new dependency is needed. If these variables are unset, the server behaves exactly as it does now: local only.

## Risks

1. **Unverified: `ft sync` might re-download evicted files.** If `ft` decides what to fetch by checking whether a file exists on disk rather than the manifest's `status`, `--evict` would make every sync download the full library again. Before evicting everything, test with one file: delete it, run `ft sync`, and see whether it comes back. If it does, either `ft` needs an option to skip it, or the bucket is used only as a backup and local files are kept.
2. **Offline, uploaded-only media won't load.** Mitigation: an `onError` handler on media elements that falls back to the `remote` twimg URL, which `mediaSrc` already receives.
3. **No local cache for evicted files.** Media viewed recently still needs the network. A size-capped local cache filled on redirect misses would fix this. Skip it until the extra round trip actually becomes a problem.

## Changes

| File | Change |
| --- | --- |
| `server/push-media.ts` (new) | Upload, verify, track in `data/remote-media.db`, and optional eviction |
| `package.json` | `media:push` script |
| `server/storage.ts` (new) | S3 client (`Bun.S3Client`), config, `presign()` with in-memory URL caching |
| `server/index.ts` | `serveMedia` redirects to the bucket when the local file is missing |
| `src/components/*` | Optional `onError` fallback to the twimg URL |
| `README.md` | Backblaze B2 / S3 setup and `media:push` usage |

## Rollout

1. Create a private Backblaze B2 bucket, create a bucket-scoped Application Key (Read & Write), optionally set a monthly spend cap under Caps & Alerts, and fill in `.env`.
2. Run `media:push` without `--evict` to back everything up.
3. Test `ft sync` with one evicted file (risk 1).
4. If `ft sync` doesn't re-download it, run `media:push --evict`.
