import { useState, type ReactNode } from "react";
import { mediaSrc } from "../lib/api.ts";

type ImageSource = { file: string | null; url: string | null };

/** Local file first, CDN URL second, initials last — the sync misses some avatars. */
export function Avatar({ file, url, name, handle, size = 34 }: ImageSource & { name: string | null; handle: string | null; size?: number }) {
  const [failed, setFailed] = useState<"none" | "local" | "all">("none");
  const local = file && failed === "none" ? mediaSrc(file, null) : null;
  const remote = failed !== "all" ? url : null;
  const src = local ?? remote;
  const label = name ?? handle ?? "Unknown";

  if (!src) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-full bg-hover text-ink-muted"
        style={{ width: size, height: size, fontSize: size * 0.42 }}
        aria-hidden="true"
      >
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      className="shrink-0 rounded-full bg-hover object-cover"
      style={{ width: size, height: size }}
      onError={() => setFailed(local ? "local" : "all")}
    />
  );
}

export function Thumb({
  file,
  url,
  alt,
  className = "",
  width,
  height,
  eager = false,
}: ImageSource & { alt: string; className?: string; width?: number; height?: number; eager?: boolean }) {
  const [failed, setFailed] = useState<"none" | "local" | "all">("none");
  const local = file && failed === "none" ? mediaSrc(file, null) : null;
  const remote = failed !== "all" ? url : null;
  const src = local ?? remote;

  if (!src) return <div className={`bg-hover ${className}`} aria-hidden="true" />;

  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className={`bg-hover object-cover ${className}`}
      onError={() => setFailed(local ? "local" : "all")}
    />
  );
}

export function IconButton({
  label,
  onClick,
  children,
  active = false,
  className = "",
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      className={`press grid size-8 place-items-center rounded-lg text-ink-muted transition-colors duration-150 ease-out hover:bg-hover hover:text-ink ${
        active ? "bg-selected text-accent-ink" : ""
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function Chip({
  label,
  count,
  active,
  onClick,
  icon,
}: {
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`press inline-flex min-h-7 items-center gap-1.5 rounded-full px-2.5 py-1 text-label whitespace-nowrap transition-colors duration-150 ease-out ${
        active
          ? "bg-accent text-on-accent"
          : "bg-surface text-ink-muted shadow-[var(--shadow-border)] hover:bg-hover hover:text-ink"
      }`}
    >
      {icon}
      <span>{label}</span>
      {count !== undefined && (
        <span className={`tabular text-caption ${active ? "text-on-accent/75" : "text-ink-faint"}`}>{count}</span>
      )}
    </button>
  );
}

export function VerifiedBadge() {
  return (
    <svg viewBox="0 0 24 24" aria-label="Verified" role="img" className="size-3.5 shrink-0 fill-accent">
      <path d="M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81C14.67 2.63 13.43 1.75 12 1.75s-2.67.88-3.34 2.19c-1.39-.46-2.9-.2-3.91.81s-1.27 2.52-.81 3.91C2.63 9.33 1.75 10.57 1.75 12s.88 2.67 2.19 3.34c-.46 1.39-.2 2.9.81 3.91s2.52 1.27 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.67-.88 3.34-2.19c1.39.46 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34m-11.71 4.4L6.8 12.66l1.41-1.41 2.26 2.26 4.8-5.23 1.47 1.36z" />
    </svg>
  );
}
