import { ExternalLink, Heart, Images, Link2, Play, Repeat2 } from "lucide-react";
import { memo } from "react";
import type { Bookmark } from "../lib/api.ts";
import { compact, prettyUrl, timestamp } from "../lib/format.ts";
import { ROW, rowLines } from "../lib/geometry.ts";
import { Marked } from "./Card.tsx";
import { Avatar, Thumb, VerifiedBadge } from "./primitives.tsx";

export const Row = memo(function Row({
  item,
  width,
  terms,
  active,
  onOpen,
}: {
  item: Bookmark;
  width: number;
  terms: string[];
  active: boolean;
  onOpen: (fromKeyboard: boolean) => void;
}) {
  const lines = rowLines(width);
  const compactRow = width < ROW.compactBelow;
  const thumb = compactRow ? 56 : 76;
  const first = item.media[0];
  const link = item.links[0];

  return (
    <article
      className={`group relative flex h-full items-start gap-3 border-b border-line py-3.5 transition-colors duration-150 ease-out hover:bg-hover ${
        compactRow ? "px-3" : "px-4"
      } ${active ? "bg-selected" : ""}`}
    >
      <Avatar
        file={item.authorAvatar}
        url={item.authorAvatarUrl}
        name={item.authorName}
        handle={item.authorHandle}
        size={36}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-1.5" style={{ height: ROW.name }}>
          <span className="truncate text-label font-semibold text-ink">{item.authorName ?? "Unknown"}</span>
          {item.authorVerified && <VerifiedBadge />}
          {!compactRow && <span className="truncate text-label text-ink-faint">@{item.authorHandle}</span>}
          <span className="text-ink-faint">·</span>
          <time
            className="shrink-0 text-caption text-ink-faint tabular"
            dateTime={item.postedAt ? new Date(item.postedAt).toISOString() : undefined}
          >
            {timestamp(item.postedAt)}
          </time>
          <span className="flex-1" />
          <span className={`items-center gap-3 text-caption text-ink-faint ${compactRow ? "hidden" : "flex"}`}>
            {item.likes > 0 && (
              <span className="inline-flex items-center gap-1">
                <Heart className="size-3.5" strokeWidth={1.5} />
                <span className="tabular">{compact(item.likes)}</span>
              </span>
            )}
            {item.reposts > 0 && (
              <span className="inline-flex items-center gap-1">
                <Repeat2 className="size-3.5" strokeWidth={1.5} />
                <span className="tabular">{compact(item.reposts)}</span>
              </span>
            )}
          </span>
        </div>
        <p
          className="overflow-hidden text-body text-ink"
          style={{
            height: lines * ROW.line,
            lineHeight: `${ROW.line}px`,
            display: "-webkit-box",
            WebkitBoxOrient: "vertical",
            WebkitLineClamp: lines,
            overflowWrap: "break-word",
          }}
        >
          <Marked text={item.text || "—"} terms={terms} />
        </p>
        <div className="flex items-center gap-2.5 text-caption text-ink-faint" style={{ height: ROW.meta }}>
          {item.kind === "video" && (
            <span className="inline-flex items-center gap-1">
              <Play className="size-3 fill-current" strokeWidth={0} />
              Video
            </span>
          )}
          {item.kind === "photo" && (
            <span className="inline-flex items-center gap-1">
              <Images className="size-3.5" strokeWidth={1.5} />
              {item.media.length > 1 ? `${item.media.length} photos` : "Photo"}
            </span>
          )}
          {link && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <Link2 className="size-3.5 shrink-0" strokeWidth={1.5} />
              <span className="truncate">{prettyUrl(link).host}</span>
            </span>
          )}
          {item.category && <span>{item.category}</span>}
          {item.quoted && <span>quoting @{item.quoted.authorHandle}</span>}
        </div>
      </div>

      {first && (
        <Thumb
          file={first.file}
          url={first.url}
          alt=""
          className="shrink-0 rounded-lg"
          width={thumb}
          height={thumb}
        />
      )}

      <a
        href={item.url}
        target="_blank"
        rel="noreferrer"
        className={`relative z-10 grid size-8 shrink-0 place-items-center rounded-lg text-ink-faint transition-opacity duration-150 ease-out hover:bg-surface hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 ${compactRow ? "hidden" : "opacity-0"}`}
        aria-label={`Open on x.com: post by @${item.authorHandle}`}
      >
        <ExternalLink className="size-4" strokeWidth={1.5} />
      </a>

      <button
        type="button"
        onClick={(event) => onOpen(event.detail === 0)}
        data-cell={item.id}
        className="absolute inset-0 focus-visible:-outline-offset-2"
        aria-label={`Read bookmark from @${item.authorHandle}: ${item.text.slice(0, 80) || "media post"}`}
      />
    </article>
  );
});
