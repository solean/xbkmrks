import {
  ArrowUpRight,
  Bookmark as BookmarkIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Heart,
  Link2,
  MessageCircle,
  Quote,
  Repeat2,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { mediaSrc, type Bookmark, type Media } from "../lib/api.ts";
import { compact, exact, fullTimestamp, languageLabel, prettyUrl, segment, timestamp } from "../lib/format.ts";
import { Avatar, IconButton, Thumb, VerifiedBadge } from "./primitives.tsx";

const FOCUSABLE = 'a[href], button:not([disabled]), video, [tabindex]:not([tabindex="-1"])';

function Body({ text, className = "" }: { text: string; className?: string }) {
  return (
    <p className={`whitespace-pre-wrap text-ink ${className}`} style={{ overflowWrap: "break-word" }}>
      {segment(text).map((part, index) =>
        part.href ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noreferrer"
            className="text-accent-ink underline decoration-from-font underline-offset-2 hover:decoration-2"
          >
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}

function Frame({ item, alt }: { item: Media; alt: string }) {
  const source = item.video ? mediaSrc(item.video, null) : item.videoUrl;
  const ratio = item.w > 0 && item.h > 0 ? `${item.w} / ${item.h}` : "16 / 9";

  if (item.type === "photo") {
    return (
      <Thumb
        file={item.file}
        url={item.url}
        alt={alt}
        eager
        width={item.w || undefined}
        height={item.h || undefined}
        className="max-h-[70dvh] w-full rounded-xl object-contain"
      />
    );
  }

  if (!source) {
    return (
      <div className="relative">
        <Thumb file={item.file} url={item.url} alt={alt} className="w-full rounded-xl object-cover" />
        <p className="mt-1.5 text-caption text-ink-faint">Video was not downloaded — open on x.com to watch it.</p>
      </div>
    );
  }

  return (
    <video
      controls
      playsInline
      preload="metadata"
      loop={item.type === "gif"}
      poster={item.file ? mediaSrc(item.file, null) : (item.url ?? undefined)}
      src={source}
      className="max-h-[70dvh] w-full rounded-xl bg-black"
      style={{ aspectRatio: ratio }}
    />
  );
}

function Stat({ icon, value, label }: { icon: ReactNode; value: number; label: string }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 text-caption text-ink-faint" title={`${exact(value)} ${label}`}>
      <span className="self-center text-ink-faint">{icon}</span>
      <span className="tabular text-label font-medium text-ink-muted">{compact(value)}</span>
      <span className="hidden sm:inline">{label}</span>
    </span>
  );
}

export function Reader({
  item,
  position,
  total,
  closing,
  onClose,
  onStep,
  onFilterAuthor,
}: {
  item: Bookmark;
  position: number;
  total: number;
  closing: boolean;
  onClose: () => void;
  onStep: (delta: number) => void;
  onFilterAuthor: (handle: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Only restore focus when opened via keyboard; otherwise closing with Escape
    // would programmatically focus the clicked card and stick a focus ring on it.
    const restore = previous?.matches(":focus-visible") ? previous : null;
    panel.current?.focus();
    return () => restore?.focus?.();
  }, []);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    setCopied(false);
  }, [item.id]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (closing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowRight" || event.key === "j") {
        onStep(1);
      } else if (event.key === "ArrowLeft" || event.key === "k") {
        onStep(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closing, onClose, onStep]);

  const trapTab = (event: React.KeyboardEvent) => {
    if (event.key !== "Tab" || !panel.current) return;
    const nodes = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (node) => node.offsetParent !== null,
    );
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const quoted = item.quoted;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-hidden p-0 sm:items-center sm:p-6"
      data-closing={closing || undefined}
    >
      <button
        type="button"
        aria-label="Close reader"
        tabIndex={-1}
        onClick={onClose}
        className="overlay-backdrop absolute inset-0 cursor-default bg-black/55 backdrop-blur-[2px]"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reader-author"
        tabIndex={-1}
        onKeyDown={trapTab}
        className="overlay-panel relative flex max-h-dvh w-full flex-col overflow-hidden bg-raised shadow-[var(--shadow-raised)] sm:max-h-[90dvh] sm:max-w-[42rem] sm:rounded-2xl"
        style={{ overscrollBehavior: "contain" }}
      >
        <header className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Avatar
            file={item.authorAvatar}
            url={item.authorAvatarUrl}
            name={item.authorName}
            handle={item.authorHandle}
            size={40}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <h2 id="reader-author" className="truncate text-title font-semibold text-ink">
                {item.authorName ?? "Unknown"}
              </h2>
              {item.authorVerified && <VerifiedBadge />}
            </div>
            <div className="flex items-center gap-2 text-caption text-ink-faint">
              <a
                href={`https://x.com/${item.authorHandle}`}
                target="_blank"
                rel="noreferrer"
                className="truncate hover:text-accent-ink hover:underline"
              >
                @{item.authorHandle}
              </a>
              {item.authorFollowers !== null && (
                <span className="inline-flex items-center gap-1">
                  <Users className="size-3" strokeWidth={1.5} />
                  <span className="tabular">{compact(item.authorFollowers)}</span>
                </span>
              )}
            </div>
          </div>
          {position >= 0 && (
            <>
              <span className="tabular hidden text-caption text-ink-faint sm:block">
                {position + 1} / {total}
              </span>
              <IconButton label="Previous bookmark" onClick={() => onStep(-1)}>
                <ChevronLeft className="size-4" strokeWidth={1.75} />
              </IconButton>
              <IconButton label="Next bookmark" onClick={() => onStep(1)}>
                <ChevronRight className="size-4" strokeWidth={1.75} />
              </IconButton>
            </>
          )}
          <IconButton label="Close reader" onClick={onClose}>
            <X className="size-4" strokeWidth={1.75} />
          </IconButton>
        </header>

        <div ref={scroller} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {item.text && <Body text={item.text} className="text-body leading-relaxed" />}

          {item.media.map((media, index) => (
            <Frame key={`${media.url}-${index}`} item={media} alt={`Media from @${item.authorHandle}`} />
          ))}

          {quoted && (
            <a
              href={quoted.url}
              target="_blank"
              rel="noreferrer"
              className="block rounded-xl border border-line p-3 transition-colors duration-150 ease-out hover:bg-hover"
            >
              <div className="flex items-center gap-2">
                <Avatar
                  file={quoted.authorAvatar}
                  url={quoted.authorAvatarUrl}
                  name={quoted.authorName}
                  handle={quoted.authorHandle}
                  size={24}
                />
                <span className="truncate text-label font-medium text-ink">{quoted.authorName}</span>
                <span className="truncate text-caption text-ink-faint">@{quoted.authorHandle}</span>
                <span className="text-ink-faint">·</span>
                <span className="text-caption text-ink-faint">{timestamp(quoted.postedAt)}</span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-label text-ink-muted">{quoted.text}</p>
              {quoted.media[0] && (
                <Thumb
                  file={quoted.media[0].file}
                  url={quoted.media[0].url}
                  alt=""
                  className="mt-2 max-h-72 w-full rounded-lg object-cover"
                />
              )}
            </a>
          )}

          {item.links.length > 0 && (
            <ul className="space-y-1.5">
              {item.links.map((link) => {
                const { host, rest } = prettyUrl(link);
                return (
                  <li key={link}>
                    <a
                      href={link}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2 rounded-lg bg-hover px-3 py-2 text-label transition-colors duration-150 ease-out hover:bg-selected"
                    >
                      <Link2 className="size-4 shrink-0 text-ink-faint" strokeWidth={1.5} />
                      <span className="font-medium text-ink">{host}</span>
                      <span className="truncate text-ink-faint">{rest}</span>
                      <ArrowUpRight className="ml-auto size-4 shrink-0 text-ink-faint" strokeWidth={1.5} />
                    </a>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
            <Stat icon={<Heart className="size-3.5" strokeWidth={1.5} />} value={item.likes} label="likes" />
            <Stat icon={<Repeat2 className="size-3.5" strokeWidth={1.5} />} value={item.reposts} label="reposts" />
            <Stat
              icon={<MessageCircle className="size-3.5" strokeWidth={1.5} />}
              value={item.replies}
              label="replies"
            />
            <Stat icon={<Quote className="size-3.5" strokeWidth={1.5} />} value={item.quotes} label="quotes" />
            <Stat
              icon={<BookmarkIcon className="size-3.5" strokeWidth={1.5} />}
              value={item.bookmarks}
              label="bookmarks"
            />
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-caption">
            <dt className="text-ink-faint">Posted</dt>
            <dd className="text-ink-muted">{fullTimestamp(item.postedAt)}</dd>
            <dt className="text-ink-faint">Synced</dt>
            <dd className="text-ink-muted">{fullTimestamp(item.syncedAt)}</dd>
            {item.lang && (
              <>
                <dt className="text-ink-faint">Language</dt>
                <dd className="text-ink-muted">{languageLabel(item.lang)}</dd>
              </>
            )}
            {(item.category || item.domain) && (
              <>
                <dt className="text-ink-faint">Tagged</dt>
                <dd className="text-ink-muted">{[item.category, item.domain].filter(Boolean).join(" · ")}</dd>
              </>
            )}
          </dl>
        </div>

        <footer className="flex items-center gap-2 border-t border-line px-4 py-3">
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            className="press inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent ps-3.5 pe-3 text-label font-medium text-on-accent"
          >
            Open on x.com
            <ArrowUpRight className="size-4" strokeWidth={2} />
          </a>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(item.url);
              setCopied(true);
            }}
            className={`press inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-label transition-colors duration-150 ease-out hover:bg-hover ${
              copied ? "text-accent-ink" : "text-ink-muted hover:text-ink"
            }`}
          >
            <span key={String(copied)} className="animate-pop grid place-items-center">
              {copied ? <Check className="size-4" strokeWidth={2} /> : <Copy className="size-4" strokeWidth={1.5} />}
            </span>
            {copied ? "Copied" : "Copy link"}
          </button>
          <span className="flex-1" />
          {item.authorHandle && (
            <button
              type="button"
              onClick={() => onFilterAuthor(item.authorHandle!)}
              className="press inline-flex h-9 items-center rounded-lg px-3 text-label text-ink-muted transition-colors duration-150 ease-out hover:bg-hover hover:text-ink"
            >
              More from @{item.authorHandle}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
