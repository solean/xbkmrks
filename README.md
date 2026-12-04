# xbkmrks

A local, fast browser for the x.com bookmarks that `ft sync` downloads to `~/.ft-bookmarks`.
Everything — text, images, video, avatars — is served from disk. No network calls to x.com are
needed to read your library, and xbkmrks itself never writes to `~/.ft-bookmarks` (only `ft sync` does).

## Run it

```sh
bun install
bun start          # builds the frontend, then serves http://localhost:8787
```

The first start builds `data/index.db` from the synced data (~0.4 s for 8k bookmarks). The sync
button in the top bar runs `ft sync` on the server (using the bundled `fieldtheory` dependency from
`bun install`, or `FT_BIN` if set), shows its progress, then rebuilds the index and reloads the
results in place. After an `ft sync` run from a terminal, the server notices the changed source
files on its next start and rebuilds the index.

```sh
bun run index      # rebuild the index by hand
bun run dev        # Bun API on :8787 + Vite dev server on :5173 (HMR)
PORT=9000 bun serve  # serve an existing build on another port
FT_BOOKMARKS_DIR=/path/to/data bun start
```

## What you get

- **Gallery and list views** over every bookmark, virtualized: the DOM holds ~20 cards no matter how
  far you scroll, and card heights are computed from the stored media dimensions so nothing reflows
  as images load.
- **Full-text search** (SQLite FTS5, porter-stemmed) across post text, author name/handle, quoted
  posts and link targets, with matches highlighted in the results.
- **Faceted filters** — type, author, topic, domain, year, language — where every count reflects the
  other active filters, so no combination leads to an empty screen by surprise.
- **Insights view** (`i`, or the chart button) over whatever the filters match: a posted-month timeline
  stacked by type where dragging across months sets the date filter, a log–log likes-versus-saves map
  (click a dot to read it) with the posts saved most relative to their likes, a weekday × hour heatmap
  in local time, the follower-count spread of the authors, and the most bookmarked authors.
- **Reader** with the untruncated post, full-resolution media, local video playback with range
  requests, the quoted post, outgoing links, engagement counts and one click to x.com.
- **Keyboard first**: `/` or `⌘K` search, `j`/`k` and arrows to move, `Enter` to read, `←`/`→` to
  step through results, `v` to switch gallery and list, `i` for insights, `r` to reshuffle, `?` for
  the full list.
- Light and dark themes, deep-linkable state (every filter, sort and open post lives in the URL).

## How it is put together

```
server/indexer.ts     bookmarks.jsonl + media-manifest.json + bookmarks.db -> data/index.db
server/query.ts       filters, FTS ranking, facet counts, insights aggregates
server/storage.ts     optional S3-compatible client (Backblaze B2 / R2) + presigned URL cache
server/push-media.ts  uploads media to object storage, verifies via HEAD, optional local eviction
server/index.ts       JSON API, byte-range media streaming (local-first, S3 fallback), static hosting
server/sync.ts        runs `ft sync` for the sync button and reports its progress
src/lib/geometry.ts   masonry/list layout + band-based virtualization
```

### Offloading media to object storage (optional)

To keep `~/.ft-bookmarks/media` off your local disk while leaving search and metadata local, add S3-compatible credentials (e.g. Backblaze B2 or Cloudflare R2) to `.env`:

```dotenv
S3_ENDPOINT=https://s3.us-west-004.backblazeb2.com
S3_REGION=us-west-004
S3_BUCKET=your-bucket-name
S3_ACCESS_KEY_ID=your-key-id
S3_SECRET_ACCESS_KEY=your-secret-key
```

Then back up and optionally evict local media files:

```sh
bun run media:push                    # upload & verify (keeps local files; safe to resume)
bun run media:push --evict --limit 1  # test evicting 1 file before wiping the rest
bun run media:push --evict            # remove verified local copies to reclaim disk space
bun run sync                          # run `ft sync` then upload & evict new media
```

When configured, `/media/<file>` serves local files first and redirects misses (`302`) to a cached presigned URL so the browser streams images and video byte ranges directly from the bucket. Clicking the **Sync** button in the app automatically uploads, verifies, and evicts newly synced media after rebuilding the index, and server startup does the same in the background for any local media left over from a terminal `ft sync` (set `S3_AUTO_PUSH=0` to disable automatic pushing). If the `S3_*` env vars are unset, everything runs local-only as before.

The derived index exists because the synced `bookmarks.db` has no media columns and stores
`posted_at` in Twitter's unsortable date format, while `bookmarks.jsonl` has the media objects and
dimensions but no indexes. The indexer merges both with the media manifest, resolves every remote
URL to its downloaded file, and adds the indexes and FTS table the UI queries.

### Source data notes

- `sortIndex` in the JSONL is X's bookmark cursor, so file order is save order — that is what
  "Recently saved" sorts by. There is no per-bookmark saved timestamp in the export; the reader
  shows the first sync time instead.
- ~1,000 avatars and ~70 videos failed to download during sync; the UI falls back to the remote URL,
  then to initials, and labels videos that are not available locally.
- `primary_category`/`primary_domain` are only present for the ~860 bookmarks that `ft` has
  enriched, so Topics and Domains cover a subset of the library.
