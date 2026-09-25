import { Check, ChevronDown } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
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

/** Marks an image loaded without a re-render; CSS fades `[data-fade]` in on that flag. */
function markLoaded(node: HTMLImageElement | null) {
  if (node?.complete) node.dataset.loaded = "";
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
      ref={markLoaded}
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      data-fade=""
      className={`bg-hover object-cover ${className}`}
      onLoad={(event) => {
        event.currentTarget.dataset.loaded = "";
      }}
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
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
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

/** Icon-only option group whose highlight slides to the chosen option. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string; icon: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const index = Math.max(0, options.findIndex((option) => option.value === value));
  return (
    <div
      role="group"
      aria-label={label}
      className="relative flex shrink-0 items-center gap-0.5 rounded-lg bg-surface p-0.5 shadow-[var(--shadow-border)]"
    >
      <span
        aria-hidden="true"
        className="segmented-pill absolute start-0.5 top-0.5 size-8 rounded-lg bg-selected"
        style={{ "--index": index } as CSSProperties}
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-label={option.label}
          aria-pressed={option.value === value}
          title={option.label}
          onClick={() => onChange(option.value)}
          className={`press relative grid size-8 place-items-center rounded-lg transition-colors duration-150 ease-out ${
            option.value === value ? "text-accent-ink" : "text-ink-muted hover:bg-hover hover:text-ink"
          }`}
        >
          {option.icon}
        </button>
      ))}
    </div>
  );
}

/**
 * Single-choice dropdown following the WAI-ARIA select-only combobox pattern:
 * focus never leaves the trigger; the active option is tracked with `aria-activedescendant`.
 */
export function Select<T extends string>({
  label,
  options,
  value,
  onChange,
  align = "start",
  className = "",
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Which trigger edge the menu lines up with. */
  align?: "start" | "end";
  className?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typeahead = useRef({ text: "", at: 0 });
  // Whether the latest press was a mouse. Mouse presses act on pointerdown/up; `click` still
  // serves touch and assistive tech (which sends `detail: 0`).
  const mouse = useRef(false);
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [active, setActive] = useState(0);
  const selected = Math.max(0, options.findIndex((option) => option.value === value));
  const last = options.length - 1;

  // Keyboard opens skip the entrance: a repeated action should never wait on motion.
  const show = (index: number, viaKeyboard: boolean) => {
    setActive(index);
    setInstant(viaKeyboard);
    setOpen(true);
  };

  const choose = (index: number) => {
    setOpen(false);
    const option = options[index];
    if (option && option.value !== value) onChange(option.value);
  };

  const toggle = () => {
    // Safari does not focus clicked buttons; focus drives keyboard use and blur-to-close.
    trigger.current?.focus();
    if (open) setOpen(false);
    else show(selected, false);
  };

  // Keep the active option visible inside the menu without scrolling the page.
  useEffect(() => {
    const node = list.current;
    const item = node?.children[active] as HTMLElement | undefined;
    if (!node || !item) return;
    if (item.offsetTop < node.scrollTop) node.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > node.scrollTop + node.clientHeight)
      node.scrollTop = item.offsetTop + item.offsetHeight - node.clientHeight;
  }, [open, active]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!open) {
      const start = ({ ArrowDown: selected, ArrowUp: selected, Enter: selected, " ": selected, Home: 0, End: last } as Record<string, number>)[event.key];
      if (start === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      show(start, true);
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    // While open the menu owns the keyboard; app-wide shortcuts must not see these keys.
    event.stopPropagation();
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActive(Math.min(active + 1, last));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActive(Math.max(active - 1, 0));
        break;
      case "Home":
        event.preventDefault();
        setActive(0);
        break;
      case "End":
        event.preventDefault();
        setActive(last);
        break;
      case "Enter":
        event.preventDefault();
        choose(active);
        break;
      case "Escape":
        event.preventDefault();
        setOpen(false);
        break;
      default: {
        if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        const state = typeahead.current;
        const fresh = event.timeStamp - state.at > 500;
        // Space picks the active option unless it continues a query ("most b…").
        if (event.key === " " && fresh) {
          choose(active);
          return;
        }
        state.text = fresh ? event.key.toLowerCase() : state.text + event.key.toLowerCase();
        state.at = event.timeStamp;
        // A repeated letter ("ooo") cycles through matches, like a native select; a longer query refines.
        const cycling = [...state.text].every((char) => char === state.text[0]);
        const needle = cycling ? state.text[0]! : state.text;
        const from = cycling ? active + 1 : active;
        for (let step = 0; step < options.length; step++) {
          const index = (from + step) % options.length;
          if (options[index]!.label.toLowerCase().startsWith(needle)) {
            setActive(index);
            break;
          }
        }
      }
    }
  };

  return (
    <div className={`relative ${className}`}>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        // Mouse opens on press, like a native menu: faster, and press-drag-release picks in one gesture.
        onPointerDown={(event) => {
          mouse.current = event.pointerType === "mouse";
          if (mouse.current && event.button === 0 && !event.ctrlKey) toggle();
        }}
        // Touch and assistive tech. Keys never reach here: keydown cancels Enter's
        // synthetic click and keyup cancels Space's.
        onClick={(event) => {
          if (!(mouse.current && event.detail > 0)) toggle();
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (event.key === " ") event.preventDefault();
        }}
        onBlur={() => setOpen(false)}
        className="press group flex h-9 w-full items-center justify-between gap-2 rounded-lg bg-surface ps-3 pe-2.5 text-label text-ink-muted shadow-[var(--shadow-border)] outline-none transition-[color,box-shadow,scale] duration-150 ease-out hover:text-ink focus-visible:shadow-[0_0_0_2px_var(--accent-solid)] aria-expanded:text-ink"
      >
        {/* Every label shares one grid cell, so the trigger is as wide as the longest option and never jumps. */}
        <span className="grid text-start">
          {options.map((option) => (
            <span
              key={option.value}
              className={`col-start-1 row-start-1 truncate ${option.value === value ? "" : "invisible"}`}
            >
              {option.label}
            </span>
          ))}
        </span>
        <ChevronDown
          className="size-3.5 shrink-0 text-ink-faint transition-colors duration-150 ease-out group-hover:text-ink-muted group-aria-expanded:text-ink-muted"
          strokeWidth={2}
        />
      </button>
      {open && (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          data-instant={instant ? "" : undefined}
          // Keeps focus on the trigger so choosing an option does not blur-close first.
          onPointerDown={(event) => {
            event.preventDefault();
            mouse.current = event.pointerType === "mouse";
          }}
          className={`popover absolute top-full z-40 mt-1 max-h-72 min-w-full overflow-y-auto rounded-xl bg-raised p-1 shadow-[var(--shadow-raised)] ${
            align === "end" ? "end-0 origin-top-right" : "start-0 origin-top-left"
          }`}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            return (
              <li
                key={option.value}
                id={`${id}-${index}`}
                role="option"
                aria-selected={isSelected}
                onPointerMove={() => setActive(index)}
                // Mouse picks on release, which also completes a press-drag from the trigger.
                onPointerUp={(event) => {
                  if (event.pointerType === "mouse" && event.button === 0) choose(index);
                }}
                onClick={(event) => {
                  if (!(mouse.current && event.detail > 0)) choose(index);
                }}
                className={`flex h-8 cursor-default items-center gap-2 rounded-lg ps-2 pe-3 text-label whitespace-nowrap select-none ${
                  index === active ? "bg-hover" : ""
                } ${isSelected ? "text-accent-ink" : "text-ink"}`}
              >
                <Check className={`size-3.5 shrink-0 ${isSelected ? "" : "invisible"}`} strokeWidth={2} />
                {option.label}
              </li>
            );
          })}
        </ul>
      )}
    </div>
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
