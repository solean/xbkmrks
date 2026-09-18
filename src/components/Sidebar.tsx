import { FileText, Images, Link2, Play, RotateCcw, Search, Sparkles } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { Facets } from "../lib/api.ts";
import { exact, languageLabel } from "../lib/format.ts";
import { EMPTY_FILTERS, hasFilters, SORT_LABELS, type UiState } from "../lib/state.ts";
import { Avatar, Chip } from "./primitives.tsx";

const KINDS: { value: string; label: string; icon: ReactNode }[] = [
  { value: "photo", label: "Photos", icon: <Images className="size-3.5" strokeWidth={1.5} /> },
  { value: "video", label: "Videos", icon: <Play className="size-3 fill-current" strokeWidth={0} /> },
  { value: "link", label: "Links", icon: <Link2 className="size-3.5" strokeWidth={1.5} /> },
  { value: "text", label: "Text", icon: <FileText className="size-3.5" strokeWidth={1.5} /> },
];

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="border-t border-line px-4 py-4 first:border-t-0">
      <div className="mb-2.5 flex items-center justify-between">
        <h2 className="text-caption font-semibold tracking-[0.06em] text-ink-faint uppercase">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const VISIBLE_CHIPS = 12;

/** Keeps long facet lists scannable while leaving every value one click away. */
function ChipFacet({
  title,
  values,
  selected,
  onToggle,
}: {
  title: string;
  values: { value: string; count: number }[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (values.length === 0) return null;
  const shown = expanded ? values : values.slice(0, VISIBLE_CHIPS);
  const hidden = values.length - shown.length;
  return (
    <Section title={title}>
      <div className="flex flex-wrap gap-1.5">
        {shown.map((entry) => (
          <Chip
            key={entry.value}
            label={entry.value}
            count={entry.count}
            active={selected.includes(entry.value)}
            onClick={() => onToggle(entry.value)}
          />
        ))}
        {hidden > 0 && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="press inline-flex min-h-7 items-center rounded-full px-2.5 py-1 text-label text-accent-ink hover:bg-hover"
          >
            +{hidden} more
          </button>
        )}
        {expanded && values.length > VISIBLE_CHIPS && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="press inline-flex min-h-7 items-center rounded-full px-2.5 py-1 text-label text-ink-faint hover:bg-hover hover:text-ink"
          >
            Show less
          </button>
        )}
      </div>
    </Section>
  );
}

export function Sidebar({
  facets,
  state,
  patch,
  toggle,
  sourceDir,
  builtAt,
}: {
  facets: Facets | null;
  state: UiState;
  patch: (next: Partial<UiState>) => void;
  toggle: (field: "authors" | "kinds" | "categories" | "domains" | "languages", value: string) => void;
  sourceDir: string | null;
  builtAt: string | null;
}) {
  const [authorQuery, setAuthorQuery] = useState("");
  const [showAllAuthors, setShowAllAuthors] = useState(false);

  const authors = useMemo(() => {
    const needle = authorQuery.trim().toLowerCase();
    const all = facets?.authors ?? [];
    const matched = needle
      ? all.filter(
          (author) =>
            author.handle.toLowerCase().includes(needle) || (author.name ?? "").toLowerCase().includes(needle),
        )
      : all;
    // Selected authors stay visible even when they fall outside the top slice.
    const selected = all.filter((author) => state.authors.includes(author.handle));
    const merged = [...selected, ...matched.filter((author) => !state.authors.includes(author.handle))];
    return showAllAuthors || needle ? merged.slice(0, 200) : merged.slice(0, 12);
  }, [facets, authorQuery, showAllAuthors, state.authors]);

  const years = useMemo(() => {
    const totals = new Map<string, number>();
    for (const { month, count } of facets?.months ?? []) {
      const year = month.slice(0, 4);
      totals.set(year, (totals.get(year) ?? 0) + count);
    }
    return [...totals.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [facets]);
  const activeYear = state.from.slice(0, 4) === state.to.slice(0, 4) ? state.from.slice(0, 4) : "";
  const filtered = hasFilters(state);

  return (
    <div className="flex h-full flex-col overflow-y-auto pb-4">
      {/* The header keeps the sort control on wider screens. */}
      <div className="sm:hidden">
        <Section title="Sort">
          <label>
            <span className="sr-only">Sort bookmarks</span>
            <select
              value={state.sort}
              onChange={(event) =>
                patch({
                  sort: event.target.value as UiState["sort"],
                  seed: event.target.value === "random" ? Math.floor(Math.random() * 100_000) : state.seed,
                })
              }
              className="h-9 w-full rounded-lg bg-surface px-2 text-label text-ink shadow-[var(--shadow-border)] outline-none"
            >
              {Object.entries(SORT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </Section>
      </div>

      <Section
        title="Type"
        action={
          filtered ? (
            <button
              type="button"
              onClick={() => patch(EMPTY_FILTERS)}
              className="press inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-caption text-ink-faint hover:bg-hover hover:text-ink"
            >
              <RotateCcw className="size-3" strokeWidth={1.75} />
              Reset
            </button>
          ) : null
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {KINDS.map((kind) => (
            <Chip
              key={kind.value}
              label={kind.label}
              icon={kind.icon}
              count={facets?.kinds[kind.value]}
              active={state.kinds.includes(kind.value)}
              onClick={() => toggle("kinds", kind.value)}
            />
          ))}
        </div>
      </Section>

      <Section title="Authors">
        <div className="relative mb-2 flex items-center">
          <Search className="pointer-events-none absolute start-2.5 size-3.5 text-ink-faint" strokeWidth={1.75} />
          <input
            type="search"
            value={authorQuery}
            onChange={(event) => setAuthorQuery(event.target.value)}
            placeholder="Find an author"
            aria-label="Find an author"
            className="h-8 w-full rounded-lg bg-surface ps-8 pe-2 text-label text-ink shadow-[var(--shadow-border)] outline-none placeholder:text-ink-faint focus-visible:shadow-[0_0_0_2px_var(--accent-solid)]"
          />
        </div>
        <ul className="-mx-1.5 space-y-px">
          {authors.map((author) => {
            const active = state.authors.includes(author.handle);
            return (
              <li key={author.handle}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggle("authors", author.handle)}
                  className={`flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-start transition-colors duration-150 ease-out ${
                    active ? "bg-selected" : "hover:bg-hover"
                  }`}
                >
                  <Avatar
                    file={author.avatar}
                    url={author.avatarUrl}
                    name={author.name}
                    handle={author.handle}
                    size={22}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-label ${active ? "text-accent-ink" : "text-ink"}`}>
                      {author.name || author.handle}
                    </span>
                  </span>
                  <span className="tabular text-caption text-ink-faint">{author.count}</span>
                </button>
              </li>
            );
          })}
          {authors.length === 0 && <li className="px-1.5 text-label text-ink-faint">No authors match.</li>}
        </ul>
        {!authorQuery && (facets?.authors.length ?? 0) > 12 && (
          <button
            type="button"
            onClick={() => setShowAllAuthors((previous) => !previous)}
            className="mt-2 text-caption text-accent-ink hover:underline"
          >
            {showAllAuthors ? "Show fewer" : `Show all ${facets?.authors.length} authors`}
          </button>
        )}
      </Section>

      <ChipFacet
        title="Topics"
        values={facets?.categories ?? []}
        selected={state.categories}
        onToggle={(value) => toggle("categories", value)}
      />

      <ChipFacet
        title="Domains"
        values={facets?.domains ?? []}
        selected={state.domains}
        onToggle={(value) => toggle("domains", value)}
      />

      {years.length > 1 && (
        <Section title="Posted">
          <div className="flex flex-wrap gap-1.5">
            {years.map(([year, count]) => (
              <Chip
                key={year}
                label={year}
                count={count}
                active={activeYear === year}
                onClick={() =>
                  patch(activeYear === year ? { from: "", to: "" } : { from: `${year}-01`, to: `${year}-12` })
                }
              />
            ))}
          </div>
        </Section>
      )}

      {(facets?.languages.length ?? 0) > 1 && (
        <Section title="Language">
          <div className="flex flex-wrap gap-1.5">
            {facets!.languages.map((language) => (
              <Chip
                key={language.value}
                label={languageLabel(language.value)}
                count={language.count}
                active={state.languages.includes(language.value)}
                onClick={() => toggle("languages", language.value)}
              />
            ))}
          </div>
        </Section>
      )}

      <footer className="mt-auto px-4 pt-6 text-caption text-ink-faint">
        <p className="flex items-center gap-1.5">
          <Sparkles className="size-3" strokeWidth={1.5} />
          {facets ? `${exact(facets.total)} of your bookmarks match` : "Loading library…"}
        </p>
        {sourceDir && <p className="mt-1 truncate font-mono text-[11px]">{sourceDir}</p>}
        {builtAt && <p className="mt-0.5">Indexed {new Date(builtAt).toLocaleString()}</p>}
      </footer>
    </div>
  );
}
