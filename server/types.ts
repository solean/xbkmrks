export type MediaKind = "photo" | "video" | "gif";

export type Media = {
  type: MediaKind;
  /** Intrinsic pixel size of the still image; drives aspect-ratio reservation. */
  w: number;
  h: number;
  /** Local still/poster file under /media, when the sync downloaded it. */
  file: string | null;
  /** Remote still/poster URL, used as fallback when the file is missing. */
  url: string;
  /** Local mp4 under /media, for video and gif entries. */
  video: string | null;
  videoUrl: string | null;
  /** Longest edge of the local mp4, in bytes, for range-request hints. */
  bytes: number;
};

export type QuotedTweet = {
  id: string;
  url: string;
  text: string;
  authorHandle: string | null;
  authorName: string | null;
  authorAvatar: string | null;
  authorAvatarUrl: string | null;
  postedAt: number | null;
  media: Media[];
};

export type Bookmark = {
  id: string;
  url: string;
  text: string;
  authorHandle: string | null;
  authorName: string | null;
  authorAvatar: string | null;
  authorAvatarUrl: string | null;
  authorVerified: boolean;
  authorBio: string | null;
  authorFollowers: number | null;
  postedAt: number | null;
  /** First time `ft sync` saw this bookmark — the closest available proxy for when it was saved. */
  syncedAt: number | null;
  lang: string | null;
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
  bookmarks: number;
  kind: "photo" | "video" | "link" | "text";
  isReply: boolean;
  category: string | null;
  domain: string | null;
  media: Media[];
  links: string[];
  quoted: QuotedTweet | null;
};

export type Facets = {
  total: number;
  authors: { handle: string; name: string; avatar: string | null; avatarUrl: string | null; count: number }[];
  kinds: Record<string, number>;
  categories: { value: string; count: number }[];
  domains: { value: string; count: number }[];
  languages: { value: string; count: number }[];
  months: { month: string; count: number }[];
};

export type BookmarkKind = Bookmark["kind"];

/** Follower-count bands for "who do you bookmark"; order is fixed, smallest first. */
export const AUDIENCE_BANDS = ["Under 1K", "1K–10K", "10K–100K", "100K–1M", "1M+"] as const;

export type Insights = {
  total: number;
  authors: number;
  /** Authors who appear exactly once in the matching set. */
  oneOffAuthors: number;
  /** Posted-month histogram split by kind. Ignores the date filter so the brush keeps its context. */
  months: ({ month: string } & Record<BookmarkKind, number>)[];
  /** One tuple per matching bookmark: id, likes, saves, kind, postedAt, author handle. */
  points: [string, number, number, BookmarkKind, number | null, string | null][];
  topAuthors: { handle: string; name: string; avatar: string | null; avatarUrl: string | null; count: number }[];
  /** Bookmark counts per `AUDIENCE_BANDS` entry, same order. */
  audience: number[];
  /** Posts saved most often relative to their likes — reference material rather than applause. */
  keepers: Bookmark[];
};

/** Progress of the server-side `ft sync` run, polled by the UI. */
export type SyncState = {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** null until the first run finishes. */
  ok: boolean | null;
  /** Latest line of `ft sync` output while running; the outcome once finished. */
  message: string | null;
  /** Bookmarks the index gained from the last successful run. */
  added: number | null;
};
