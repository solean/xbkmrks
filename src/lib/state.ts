import { useCallback, useEffect, useRef, useState } from "react";

export type Sort = "saved" | "saved-asc" | "posted" | "posted-asc" | "likes" | "bookmarks" | "random";
export type View = "gallery" | "list" | "insights";

export type UiState = {
  q: string;
  authors: string[];
  kinds: string[];
  categories: string[];
  domains: string[];
  languages: string[];
  from: string;
  to: string;
  sort: Sort;
  seed: number;
  view: View;
  /** Bookmark id shown in the reader, mirrored in the URL so Back closes it. */
  open: string | null;
};

export const SORT_LABELS: Record<Sort, string> = {
  saved: "Recently saved",
  "saved-asc": "Oldest saved",
  posted: "Newest post",
  "posted-asc": "Oldest post",
  likes: "Most liked",
  bookmarks: "Most bookmarked",
  random: "Shuffle",
};

export const SORT_OPTIONS = (Object.keys(SORT_LABELS) as Sort[]).map((value) => ({ value, label: SORT_LABELS[value] }));

const LIST_KEYS: Record<string, keyof UiState> = {
  author: "authors",
  kind: "kinds",
  category: "categories",
  domain: "domains",
  lang: "languages",
};

const VIEW_STORAGE = "xbkmrks:view";

export function parseState(search: string): UiState {
  const params = new URLSearchParams(search);
  const list = (key: string) =>
    (params.get(key) ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  const sort = (params.get("sort") ?? "saved") as Sort;
  const view = params.get("view") ?? localStorage.getItem(VIEW_STORAGE) ?? "gallery";
  return {
    q: params.get("q") ?? "",
    authors: list("author"),
    kinds: list("kind"),
    categories: list("category"),
    domains: list("domain"),
    languages: list("lang"),
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    sort: sort in SORT_LABELS ? sort : "saved",
    seed: Number(params.get("seed")) || 1,
    view: view === "list" || view === "insights" ? view : "gallery",
    open: params.get("open"),
  };
}

function serializeState(state: UiState): string {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  for (const [key, field] of Object.entries(LIST_KEYS)) {
    const values = state[field] as string[];
    if (values.length) params.set(key, values.join(","));
  }
  if (state.from) params.set("from", state.from);
  if (state.to) params.set("to", state.to);
  if (state.sort !== "saved") params.set("sort", state.sort);
  if (state.sort === "random") params.set("seed", String(state.seed));
  if (state.view !== "gallery") params.set("view", state.view);
  if (state.open) params.set("open", state.open);
  return params.toString();
}

/** Server-visible filters only: view and reader state stay client-side. */
export function filterParams(state: UiState): URLSearchParams {
  const params = new URLSearchParams(serializeState({ ...state, open: null, view: "gallery" }));
  params.delete("view");
  return params;
}

export const filterSignature = (state: UiState) => filterParams(state).toString();

export function hasFilters(state: UiState): boolean {
  return Boolean(
    state.q ||
      state.authors.length ||
      state.kinds.length ||
      state.categories.length ||
      state.domains.length ||
      state.languages.length ||
      state.from ||
      state.to,
  );
}

export const EMPTY_FILTERS = {
  q: "",
  authors: [],
  kinds: [],
  categories: [],
  domains: [],
  languages: [],
  from: "",
  to: "",
} satisfies Partial<UiState>;

export function useUiState() {
  const [state, setState] = useState(() => parseState(location.search));
  const current = useRef(state);
  current.current = state;

  useEffect(() => {
    const onPop = () => {
      const next = parseState(location.search);
      current.current = next;
      setState(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const patch = useCallback((next: Partial<UiState>, push = false) => {
    const merged = { ...current.current, ...next };
    current.current = merged;
    if (next.view) localStorage.setItem(VIEW_STORAGE, next.view);
    const search = serializeState(merged);
    const url = search ? `?${search}` : location.pathname;
    if (push) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
    setState(merged);
  }, []);

  /** Adds or removes one value from a multi-select filter. */
  const toggle = useCallback(
    (field: "authors" | "kinds" | "categories" | "domains" | "languages", value: string) => {
      const values = current.current[field];
      patch({ [field]: values.includes(value) ? values.filter((v) => v !== value) : [...values, value] });
    },
    [patch],
  );

  return { state, patch, toggle };
}
