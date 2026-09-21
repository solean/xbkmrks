import { LayoutGrid, Moon, Rows3, Search, SlidersHorizontal, Sun, X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { exact } from "../lib/format.ts";
import { SORT_LABELS, type Sort, type UiState, type View } from "../lib/state.ts";
import { IconButton, Segmented } from "./primitives.tsx";

const VIEWS: { value: View; label: string; icon: ReactNode }[] = [
  { value: "gallery", label: "Gallery view", icon: <LayoutGrid className="size-4" strokeWidth={1.75} /> },
  { value: "list", label: "List view", icon: <Rows3 className="size-4" strokeWidth={1.75} /> },
];

function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    const root = document.documentElement;
    const next = !root.classList.contains("dark");
    const apply = () => {
      // A theme flip re-colors nearly every element; transitions would smear the swap.
      root.classList.add("theme-swapping");
      root.classList.toggle("dark", next);
      localStorage.setItem("xbkmrks:theme", next ? "dark" : "light");
      setDark(next);
    };
    const settle = () => {
      void root.offsetHeight;
      requestAnimationFrame(() => root.classList.remove("theme-swapping"));
    };

    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || typeof document.startViewTransition !== "function") {
      apply();
      settle();
      return;
    }

    // The new palette grows out of the button that asked for it.
    const box = event.currentTarget.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const transition = document.startViewTransition(() => flushSync(apply));
    transition.ready.then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 480, easing: "cubic-bezier(0.2, 0, 0, 1)", pseudoElement: "::view-transition-new(root)" },
      );
    });
    transition.finished.finally(settle);
  };

  return { dark, toggle };
}

export function TopBar({
  state,
  patch,
  total,
  loading,
  searchRef,
  onToggleFilters,
  onShowShortcuts,
}: {
  state: UiState;
  patch: (next: Partial<UiState>) => void;
  total: number;
  loading: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
  onToggleFilters: () => void;
  onShowShortcuts: () => void;
}) {
  const [draft, setDraft] = useState(state.q);
  const debounce = useRef(0);
  const { dark, toggle } = useTheme();

  useEffect(() => {
    setDraft(state.q);
  }, [state.q]);

  const commit = (value: string) => {
    setDraft(value);
    clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => patch({ q: value }), 160);
  };

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-base/85 px-3 backdrop-blur-xl">
      <a href="#results" className="skip-link">
        Skip to bookmarks
      </a>
      <button
        type="button"
        onClick={onToggleFilters}
        className="press grid size-8 place-items-center rounded-lg text-ink-muted hover:bg-hover hover:text-ink lg:hidden"
        aria-label="Toggle filters"
      >
        <SlidersHorizontal className="size-4" strokeWidth={1.75} />
      </button>

      <h1 className="hidden shrink-0 pe-2 ps-1 text-title font-semibold tracking-tight text-ink sm:block">xbkmrks</h1>

      <div className="relative flex min-w-0 flex-1 items-center sm:max-w-xl">
        <Search className="pointer-events-none absolute start-3 size-4 text-ink-faint" strokeWidth={1.75} />
        <input
          ref={searchRef}
          type="search"
          value={draft}
          onChange={(event) => commit(event.target.value)}
          placeholder="Search bookmarks"
          aria-label="Search bookmarks"
          autoComplete="off"
          spellCheck={false}
          className="h-9 w-full rounded-lg bg-surface ps-9 pe-20 text-label text-ink shadow-[var(--shadow-border)] outline-none transition-shadow duration-150 ease-out placeholder:text-ink-faint focus-visible:shadow-[0_0_0_2px_var(--accent-solid)]"
        />
        {draft ? (
          <button
            type="button"
            onClick={() => {
              commit("");
              searchRef.current?.focus();
            }}
            aria-label="Clear search"
            className="press absolute end-2 grid size-6 place-items-center rounded-md text-ink-faint hover:bg-hover hover:text-ink"
          >
            <X className="size-3.5" strokeWidth={2} />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute end-2.5 rounded-md border border-line px-1.5 py-0.5 text-caption text-ink-faint">
            /
          </kbd>
        )}
      </div>

      {/* Refetches finish in milliseconds; the previous count reads better than a flash of "Loading…". */}
      <p className="tabular hidden w-24 shrink-0 text-caption text-ink-faint md:block">
        {loading && total === 0 ? "Loading…" : `${exact(total)} result${total === 1 ? "" : "s"}`}
      </p>

      <label className="relative hidden shrink-0 items-center sm:flex">
        <span className="sr-only">Sort bookmarks</span>
        <select
          value={state.sort}
          onChange={(event) =>
            patch({
              sort: event.target.value as Sort,
              seed: event.target.value === "random" ? Math.floor(Math.random() * 100_000) : state.seed,
            })
          }
          className="h-9 appearance-none rounded-lg bg-surface ps-3 pe-7 text-label text-ink-muted shadow-[var(--shadow-border)] outline-none hover:text-ink"
        >
          {Object.entries(SORT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <svg viewBox="0 0 10 6" aria-hidden="true" className="pointer-events-none absolute end-2.5 h-1.5 w-2.5 fill-none stroke-current stroke-[1.5] text-ink-faint">
          <path d="M1 1l4 4 4-4" />
        </svg>
      </label>

      <Segmented label="Layout" options={VIEWS} value={state.view} onChange={(view) => patch({ view })} />

      <IconButton label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={toggle}>
        <span key={String(dark)} className="animate-pop grid place-items-center">
          {dark ? <Sun className="size-4" strokeWidth={1.75} /> : <Moon className="size-4" strokeWidth={1.75} />}
        </span>
      </IconButton>

      <button
        type="button"
        onClick={onShowShortcuts}
        aria-label="Keyboard shortcuts"
        className="press hidden size-8 place-items-center rounded-lg text-ink-faint hover:bg-hover hover:text-ink md:grid"
      >
        <span className="text-label font-medium">?</span>
      </button>
    </header>
  );
}
