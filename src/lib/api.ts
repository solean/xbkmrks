import type { Bookmark, Facets, Insights, Media, QuotedTweet, SyncState } from "../../server/types.ts";

export type { Bookmark, Facets, Insights, Media, QuotedTweet, SyncState };

export type Page = { total: number; offset: number; limit: number; items: Bookmark[] };
export type Status = { sourceDir: string; total: number; builtAt: string | null };

export const PAGE_SIZE = 48;

async function request<T>(path: string, signal?: AbortSignal, method = "GET"): Promise<T> {
  const response = await fetch(path, { method, signal, headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return (await response.json()) as T;
}

export function fetchPage(params: URLSearchParams, offset: number, signal?: AbortSignal): Promise<Page> {
  const search = new URLSearchParams(params);
  search.set("offset", String(offset));
  search.set("limit", String(PAGE_SIZE));
  return request<Page>(`/api/bookmarks?${search}`, signal);
}

export function fetchFacets(params: URLSearchParams, signal?: AbortSignal): Promise<Facets> {
  return request<Facets>(`/api/facets?${params}`, signal);
}

export function fetchInsights(params: URLSearchParams, signal?: AbortSignal): Promise<Insights> {
  return request<Insights>(`/api/insights?${params}`, signal);
}

export function fetchStatus(signal?: AbortSignal): Promise<Status> {
  return request<Status>("/api/status", signal);
}

export function fetchSync(signal?: AbortSignal): Promise<SyncState> {
  return request<SyncState>("/api/sync", signal);
}

/** Starts `ft sync` on the server; a no-op returning the live state when one is already running. */
export function startSync(): Promise<SyncState> {
  return request<SyncState>("/api/sync", undefined, "POST");
}

/** Local file when the sync downloaded it, otherwise the original CDN URL. */
export function mediaSrc(file: string | null, remote: string | null): string {
  if (file) return `/media/${file}`;
  return remote ?? "";
}
