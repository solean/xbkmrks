import { ExternalLink, Heart, Link2, MessageCircle, Play, Repeat2 } from "lucide-react";
import { memo, type ReactNode } from "react";
import type { Bookmark, Media } from "../lib/api.ts";
import { compact, prettyUrl, timestamp } from "../lib/format.ts";
import { CARD, cardMetrics } from "../lib/geometry.ts";
import { Avatar, Thumb, VerifiedBadge } from "./primitives.tsx";

const ESCAPE = /[.*+?^${}()|[\]\\]/g;

/** Highlights the active search terms; cards are for scanning, the reader is for reading. */
export function Marked({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return text;
  const pattern = new RegExp(`(${terms.map((term) => term.replace(ESCAPE, "\\$&")).join("|")})`, "gi");
  return (
    <>
      {text.split(pattern).map((part, index) =>
        index % 2 === 1 ? (
          <mark key={index} className="rounded-sm bg-accent-wash px-0.5 text-ink">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function MediaGrid({ media, height, alt }: { media: Media[]; height: number; alt: string }) {
  const tiles = media.slice(0, 4);
  return (
    <div
      className="relative grid gap-0.5 overflow-hidden bg-hover"
      style={{
        height,
        gridTemplateColumns: tiles.length === 1 ? "1fr" : "1fr 1fr",
        gridTemplateRows: tiles.length > 2 ? "1fr 1fr" : "1fr",
      }}
    >
      {tiles.map((item, index) => (
        <div
          key={`${item.url}-${index}`}
          className="relative overflow-hidden"
          style={tiles.length === 3 && index === 0 ? { gridRow: "span 2" } : undefined}
        >
          <Thumb file={item.file} url={item.url} alt={index === 0 ? alt : ""} className="zoom size-full" />
          {(item.type === "video" || item.type === "gif") && (
            <span className="pointer-events-none absolute inset-0 grid place-items-center">
              <span className="grid size-11 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm">
                <Play className="size-5 translate-x-px fill-current" strokeWidth={0} />
              </span>
            </span>
          )}
        </div>
      ))}
      {media.length > 4 && (
        <span className="pointer-events-none absolute right-2 bottom-2 rounded-md bg-black/60 px-1.5 py-0.5 text-caption text-white tabular">
          +{media.length - 4}
        </span>
      )}
    </div>
  );
}

function Stat({ icon, value }: { icon: ReactNode; value: number }) {
  if (!value) return null;
  return (
    <span className="inline-flex items-center gap-1 text-ink-faint">
      {icon}
      <span className="tabular">{compact(value)}</span>
    </span>
  );
}

export const Card = memo(function Card({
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
  const { lines, media, height } = cardMetrics(item, width);
  const firstLink = item.links[0];

  return (
    <article
      className={`card group relative flex flex-col overflow-hidden rounded-2xl p-3.5 ${
        active ? "ring-2 ring-accent" : ""
      }`}
      style={{ height }}
    >
      <header className="flex items-center gap-2.5" style={{ height: CARD.header }}>
        <Avatar file={item.authorAvatar} url={item.authorAvatarUrl} name={item.authorName} handle={item.authorHandle} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-label font-semibold text-ink">{item.authorName ?? "Unknown"}</span>
            {item.authorVerified && <VerifiedBadge />}
          </div>
          <span className="block truncate text-caption text-ink-faint">@{item.authorHandle}</span>
        </div>
        <time
          className="shrink-0 text-caption text-ink-faint tabular"
          dateTime={item.postedAt ? new Date(item.postedAt).toISOString() : undefined}
        >
          {timestamp(item.postedAt)}
        </time>
      </header>

      {lines > 0 && (
        <p
          className="overflow-hidden text-body text-ink"
          style={{
            height: lines * CARD.line,
            marginTop: CARD.headerGap,
            lineHeight: `${CARD.line}px`,
            display: "-webkit-box",
            WebkitBoxOrient: "vertical",
            WebkitLineClamp: lines,
            overflowWrap: "break-word",
          }}
        >
          <Marked text={item.text} terms={terms} />
        </p>
      )}

      {media > 0 && (
        <div className="-mx-3.5" style={{ marginTop: CARD.textGap }}>
          <MediaGrid media={item.media} height={media} alt={`Media from @${item.authorHandle}`} />
        </div>
      )}

      {item.quoted && (
        <div
          className="flex items-center gap-2 overflow-hidden rounded-lg border border-line px-2.5"
          style={{ marginTop: CARD.textGap, height: CARD.quote }}
        >
          <Avatar
            file={item.quoted.authorAvatar}
            url={item.quoted.authorAvatarUrl}
            name={item.quoted.authorName}
            handle={item.quoted.authorHandle}
            size={22}
          />
          <div className="min-w-0">
            <span className="block truncate text-caption font-medium text-ink-muted">@{item.quoted.authorHandle}</span>
            <span className="block truncate text-caption text-ink-faint">{item.quoted.text}</span>
          </div>
        </div>
      )}

      {firstLink && (
        <div
          className="flex items-center gap-1.5 overflow-hidden rounded-lg bg-hover px-2 text-caption text-ink-muted"
          style={{ marginTop: CARD.textGap, height: CARD.links }}
        >
          <Link2 className="size-3.5 shrink-0" strokeWidth={1.5} />
          <span className="truncate">{prettyUrl(firstLink).host}</span>
          {item.links.length > 1 && <span className="text-ink-faint tabular">+{item.links.length - 1}</span>}
        </div>
      )}

      <footer
        className="flex items-center gap-3 text-caption"
        style={{ marginTop: CARD.footerGap, height: CARD.footer }}
      >
        <Stat icon={<Heart className="size-3.5" strokeWidth={1.5} />} value={item.likes} />
        <Stat icon={<Repeat2 className="size-3.5" strokeWidth={1.5} />} value={item.reposts} />
        <Stat icon={<MessageCircle className="size-3.5" strokeWidth={1.5} />} value={item.replies} />
        <span className="flex-1" />
        {item.category && <span className="truncate text-ink-faint">{item.category}</span>}
        <a
          href={item.url}
          target="_blank"
          rel="noreferrer"
          className="relative z-10 -my-1 grid size-6 place-items-center rounded-md text-ink-faint opacity-0 transition-opacity duration-150 ease-out hover:bg-hover hover:text-ink focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={`Open on x.com: post by @${item.authorHandle}`}
        >
          <ExternalLink className="size-3.5" strokeWidth={1.5} />
        </a>
      </footer>

      <button
        type="button"
        onClick={(event) => onOpen(event.detail === 0)}
        data-cell={item.id}
        className="absolute inset-0 rounded-2xl focus-visible:-outline-offset-2"
        aria-label={`Read bookmark from @${item.authorHandle}: ${item.text.slice(0, 80) || "media post"}`}
      />
    </article>
  );
});
