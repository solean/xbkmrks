import { BookmarkX, Loader2, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Card } from "./components/Card.tsx";
import { Insights } from "./components/Insights.tsx";
import { Reader } from "./components/Reader.tsx";
import { Row } from "./components/Row.tsx";
import { Shortcuts } from "./components/Shortcuts.tsx";
import { SyncToast } from "./components/SyncToast.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { fetchFacets, fetchPage, fetchStatus, PAGE_SIZE, type Bookmark, type Facets, type Status } from "./lib/api.ts";
import { exact } from "./lib/format.ts";
import { EMPTY_LAYOUT, galleryLayout, listLayout, useElementWidth, useVisibleCells } from "./lib/geometry.ts";
import { usePresence } from "./lib/presence.ts";
import { EMPTY_FILTERS, filterParams, filterSignature, hasFilters, useUiState } from "./lib/state.ts";
import { useSync } from "./lib/sync.ts";

export function App() {
  const { state, patch, toggle } = useUiState();
  const [items, setItems] = useState<Bookmark[]>([]);
  const [total, setTotal] = useState(0);
  const [facets, setFacets] = useState<Facets | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [appending, setAppending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [deepLinked, setDeepLinked] = useState<Bookmark | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // -1 until the reader navigates by keyboard, so no card looks preselected.
  const [active, setActive] = useState(-1);

  const scrollRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const activeRef = useRef(active);
  activeRef.current = active;
  // Cells rendered before this timestamp cascade in. Typing a query is exempt:
  // results change on every keystroke and a cascade there would only feel laggy.
  const riseUntil = useRef(0);
  const lastQuery = useRef(state.q);

  const sync = useSync();
  const syncing = sync.running;
  const signature = filterSignature(state);
  const terms = useMemo(() => state.q.split(/\s+/).filter((term) => term.length > 1), [state.q]);

  // Refetched when a sync finishes: it may have rebuilt the index.
  useEffect(() => {
    if (syncing) return;
    const controller = new AbortController();
    fetchStatus(controller.signal).then(setStatus).catch(() => {});
    return () => controller.abort();
  }, [syncing]);

  // A new index build means new results; reload whatever is on screen.
  const builtAt = status?.builtAt ?? null;
  const seenBuild = useRef<string | null>(null);
  useEffect(() => {
    if (!builtAt) return;
    if (seenBuild.current && seenBuild.current !== builtAt) setAttempt((value) => value + 1);
    seenBuild.current = builtAt;
  }, [builtAt]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchPage(filterParams(stateRef.current), 0, controller.signal)
      .then((page) => {
        const typed = stateRef.current.q !== lastQuery.current;
        lastQuery.current = stateRef.current.q;
        riseUntil.current = typed ? 0 : performance.now() + 250;
        setItems(page.items);
        setTotal(page.total);
        setLoading(false);
        setActive(-1);
        scrollRef.current?.scrollTo({ top: 0 });
      })
      .catch((cause: Error) => {
        if (cause.name === "AbortError") return;
        setError(cause.message);
        setLoading(false);
      });
    fetchFacets(filterParams(stateRef.current), controller.signal)
      .then(setFacets)
      .catch(() => {});
    return () => controller.abort();
  }, [signature, attempt]);

  const loadMore = useCallback(() => {
    setAppending((busy) => {
      if (busy) return busy;
      const offset = items.length;
      if (offset === 0 || offset >= total) return busy;
      fetchPage(filterParams(stateRef.current), offset)
        .then((page) => {
          setItems((previous) => (previous.length === page.offset ? [...previous, ...page.items] : previous));
          setAppending(false);
        })
        .catch(() => setAppending(false));
      return true;
    });
  }, [items.length, total]);

  const width = useElementWidth(surfaceRef);
  const layout = useMemo(() => {
    if (width <= 0) return EMPTY_LAYOUT;
    return state.view === "gallery" ? galleryLayout(items, width) : listLayout(items.length, width);
  }, [items, width, state.view]);
  const { cells, lastVisibleIndex } = useVisibleCells(scrollRef, layout, [active]);

  useEffect(() => {
    if (!loading && lastVisibleIndex >= items.length - PAGE_SIZE / 4) loadMore();
  }, [lastVisibleIndex, items.length, loading, loadMore]);

  const openIndex = state.open ? items.findIndex((item) => item.id === state.open) : -1;
  const readerItem = openIndex >= 0 ? items[openIndex]! : deepLinked;

  useEffect(() => {
    if (!state.open || openIndex >= 0) {
      setDeepLinked(null);
      return;
    }
    const controller = new AbortController();
    fetch(`/api/bookmarks/${state.open}`, { signal: controller.signal })
      .then((response) => response.json())
      .then((item: Bookmark & { error?: string }) => setDeepLinked(item.error ? null : item))
      .catch(() => {});
    return () => controller.abort();
  }, [state.open, openIndex]);

  /** Moves the keyboard cursor, keeps it on screen and hands it real DOM focus. */
  const move = useCallback(
    (delta: number) => {
      const next = Math.max(0, Math.min(items.length - 1, activeRef.current + delta));
      const cell = layout.cells[next];
      const scroller = scrollRef.current;
      if (cell && scroller) {
        const top = cell.y;
        const bottom = cell.y + cell.height;
        if (top < scroller.scrollTop) scroller.scrollTop = Math.max(0, top - 16);
        else if (bottom > scroller.scrollTop + scroller.clientHeight) {
          scroller.scrollTop = bottom - scroller.clientHeight + 16;
        }
      }
      setActive(next);
      activeRef.current = next;
      const id = items[next]?.id;
      if (id) {
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>(`[data-cell="${id}"]`)?.focus({ preventScroll: true });
        });
      }
      if (next >= items.length - 8) loadMore();
    },
    [items, layout, loadMore],
  );

  const openReader = useCallback(
    (id: string, index: number, fromKeyboard = false) => {
      const next = fromKeyboard ? index : -1;
      setActive(next);
      activeRef.current = next;
      patch({ open: id }, true);
    },
    [patch],
  );

  const closeReader = useCallback(() => {
    if (history.state === null && history.length > 1) history.back();
    else patch({ open: null });
  }, [patch]);

  const step = useCallback(
    (delta: number) => {
      if (openIndex < 0) return;
      const next = Math.max(0, Math.min(items.length - 1, openIndex + delta));
      if (next === openIndex) return;
      if (next >= items.length - 8) loadMore();
      if (activeRef.current >= 0) {
        setActive(next);
        activeRef.current = next;
      }
      patch({ open: items[next]!.id });
    },
    [openIndex, items, loadMore, patch],
  );

  const overlayOpen = Boolean(readerItem) || shortcutsOpen;
  const reader = usePresence(readerItem, 160);
  const shortcuts = usePresence(shortcutsOpen || null, 160);
  const drawer = usePresence(filtersOpen || null, 200);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      const meta = event.metaKey || event.ctrlKey;

      if (meta && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (typing) {
        if (event.key === "Escape") target!.blur();
        return;
      }
      if (meta || event.altKey || overlayOpen) return;
      if (event.key === "i") {
        patch({ view: state.view === "insights" ? "gallery" : "insights" });
        return;
      }
      if (event.key === "v") {
        patch({ view: state.view === "gallery" ? "list" : "gallery" });
        return;
      }
      // The rest drive the result grid, which insights hides.
      if (state.view === "insights" && event.key !== "Escape" && event.key !== "/" && event.key !== "?") return;

      switch (event.key) {
        case "Escape":
          setFiltersOpen(false);
          setActive(-1);
          activeRef.current = -1;
          if (document.activeElement instanceof HTMLElement && document.activeElement.dataset.cell) {
            document.activeElement.blur();
          }
          break;
        case "/":
          event.preventDefault();
          searchRef.current?.focus();
          break;
        case "?":
          setShortcutsOpen(true);
          break;
        case "j":
          move(1);
          break;
        case "k":
          move(-1);
          break;
        case "ArrowDown":
          event.preventDefault();
          move(state.view === "gallery" ? layout.columns : 1);
          break;
        case "ArrowUp":
          event.preventDefault();
          move(state.view === "gallery" ? -layout.columns : -1);
          break;
        case "ArrowRight":
          if (state.view === "gallery") move(1);
          break;
        case "ArrowLeft":
          if (state.view === "gallery") move(-1);
          break;
        case "Enter": {
          const item = items[activeRef.current];
          if (item) openReader(item.id, activeRef.current, true);
          break;
        }
        case "r":
          patch({ sort: "random", seed: Math.floor(Math.random() * 100_000) });
          break;
        case "Home":
          move(-items.length);
          break;
        case "End":
          move(items.length);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, layout.columns, move, openReader, overlayOpen, patch, state.view]);

  const gallery = state.view === "gallery";
  const insights = state.view === "insights";
  const empty = !loading && !error && items.length === 0;
  const rising = performance.now() < riseUntil.current;

  return (
    <>
      <div className="flex h-dvh flex-col" inert={overlayOpen || undefined}>
        <TopBar
          state={state}
          patch={patch}
          total={total}
          loading={loading}
          searchRef={searchRef}
          syncing={syncing}
          onSync={sync.start}
          onToggleFilters={() => setFiltersOpen((open) => !open)}
          onShowShortcuts={() => setShortcutsOpen(true)}
        />

        <div className="flex min-h-0 flex-1">
          <aside className="hidden w-[272px] shrink-0 overflow-hidden border-e border-line lg:block">
            <Sidebar
              facets={facets}
              state={state}
              patch={patch}
              toggle={toggle}
              sourceDir={status?.sourceDir ?? null}
              builtAt={status?.builtAt ?? null}
            />
          </aside>

          {drawer.shown && (
            <div className="fixed inset-0 z-40 lg:hidden" data-closing={drawer.closing || undefined}>
              <button
                type="button"
                aria-label="Close filters"
                onClick={() => setFiltersOpen(false)}
                className="overlay-backdrop absolute inset-0 cursor-default bg-black/50"
              />
              <div className="overlay-drawer absolute inset-y-0 start-0 w-[300px] bg-base shadow-[var(--shadow-raised)]">
                <Sidebar
                  facets={facets}
                  state={state}
                  patch={patch}
                  toggle={toggle}
                  sourceDir={status?.sourceDir ?? null}
                  builtAt={status?.builtAt ?? null}
                />
              </div>
            </div>
          )}

          <main
            id="results"
            ref={scrollRef}
            tabIndex={-1}
            aria-label="Bookmarks"
            className="relative flex-1 overflow-y-auto overflow-x-hidden focus-visible:outline-none"
            style={{ overscrollBehavior: "contain" }}
          >
            {insights && !empty && !error && (
              <Insights
                key={builtAt ?? undefined}
                state={state}
                patch={patch}
                toggle={toggle}
                onOpen={(id) => patch({ open: id }, true)}
              />
            )}
            {/* Hidden rather than unmounted in insights, so the grid keeps its width observer and scroll state. */}
            <div className={insights ? "hidden" : gallery ? "mx-auto max-w-[1760px] px-4 py-4" : ""}>
              <div ref={surfaceRef} className="relative" style={{ height: layout.height || undefined }}>
                {cells.map((cell) => {
                  const item = items[cell.index];
                  if (!item) return null;
                  return (
                    <div
                      key={item.id}
                      className={rising ? "rise absolute" : "absolute"}
                      style={
                        {
                          transform: `translate3d(${cell.x}px, ${cell.y}px, 0)`,
                          width: cell.width,
                          height: cell.height,
                          "--i": Math.min(cell.index, 14),
                        } as CSSProperties
                      }
                    >
                      {gallery ? (
                        <Card
                          item={item}
                          width={cell.width}
                          terms={terms}
                          active={active === cell.index}
                          onOpen={(fromKeyboard) => openReader(item.id, cell.index, fromKeyboard)}
                        />
                      ) : (
                        <Row
                          item={item}
                          width={cell.width}
                          terms={terms}
                          active={active === cell.index}
                          onOpen={(fromKeyboard) => openReader(item.id, cell.index, fromKeyboard)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {loading && items.length === 0 && (
                <div
                  className="grid gap-4"
                  style={{ gridTemplateColumns: "repeat(auto-fill, minmax(304px, 1fr))" }}
                  aria-hidden="true"
                >
                  {Array.from({ length: 9 }, (_, index) => (
                    <div
                      key={index}
                      className="card animate-pulse rounded-2xl"
                      style={{ height: 220 + ((index * 67) % 180) }}
                    />
                  ))}
                </div>
              )}

              {appending && (
                <p className="flex items-center justify-center gap-2 py-8 text-label text-ink-faint">
                  <Loader2 className="size-4 animate-spin [animation-duration:700ms]" strokeWidth={1.75} />
                  Loading more
                </p>
              )}

              {!appending && !loading && items.length > 0 && items.length >= total && (
                <p className="py-8 text-center text-caption text-ink-faint">
                  End of {exact(total)} bookmark{total === 1 ? "" : "s"}
                </p>
              )}
            </div>
            {empty && (
              <div className="animate-appear mx-auto mt-24 max-w-sm text-center">
                <BookmarkX className="mx-auto size-8 text-ink-faint" strokeWidth={1.25} />
                <h2 className="mt-3 text-title font-semibold text-ink">Nothing matches</h2>
                <p className="mt-1 text-label text-ink-muted" style={{ textWrap: "pretty" }}>
                  {hasFilters(state)
                    ? "Try fewer filters, or a shorter search."
                    : "No bookmarks in the index yet. Sync to fetch them."}
                </p>
                {hasFilters(state) && (
                  <button
                    type="button"
                    onClick={() => patch(EMPTY_FILTERS)}
                    className="press mt-4 inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-label font-medium text-on-accent"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            )}

            {error && (
              <div className="animate-appear mx-auto mt-24 max-w-sm text-center">
                <TriangleAlert className="mx-auto size-8 text-ink-faint" strokeWidth={1.25} />
                <h2 className="mt-3 text-title font-semibold text-ink">Could not load bookmarks</h2>
                <p className="mt-1 text-label text-ink-muted">{error}</p>
                <button
                  type="button"
                  onClick={() => setAttempt((value) => value + 1)}
                  className="press mt-4 inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-label font-medium text-on-accent"
                >
                  Try again
                </button>
              </div>
            )}
          </main>
        </div>
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {loading ? "Loading bookmarks" : `${exact(total)} bookmarks match`}
      </p>

      {reader.shown && (
        <Reader
          item={reader.shown}
          position={openIndex}
          total={total}
          closing={reader.closing}
          onClose={closeReader}
          onStep={step}
          onFilterAuthor={(handle) => {
            patch({ ...EMPTY_FILTERS, authors: [handle], open: null });
          }}
        />
      )}

      {shortcuts.shown && <Shortcuts closing={shortcuts.closing} onClose={() => setShortcutsOpen(false)} />}

      {sync.notice && <SyncToast sync={sync.notice} onDismiss={sync.dismiss} />}
    </>
  );
}
