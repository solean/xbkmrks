import { Database } from "bun:sqlite";
import { AUDIENCE_BANDS, type Bookmark, type BookmarkKind, type Facets, type Insights, type Media, type QuotedTweet } from "./types.ts";

export type Sort = "saved" | "saved-asc" | "posted" | "posted-asc" | "likes" | "bookmarks" | "random";

export type Filters = {
  q: string;
  authors: string[];
  kinds: string[];
  categories: string[];
  domains: string[];
  languages: string[];
  /** Inclusive `YYYY-MM` bounds on the post date. */
  from: string;
  to: string;
  sort: Sort;
  seed: number;
};

/** Dimension excluded when counting a facet, so multi-select stays additive. */
type Dimension = "q" | "authors" | "kinds" | "categories" | "domains" | "languages" | "dates";

type Row = {
  id: string;
  url: string;
  text: string;
  author_handle: string | null;
  author_name: string | null;
  author_avatar: string | null;
  author_avatar_url: string | null;
  author_verified: number;
  author_bio: string | null;
  author_followers: number | null;
  posted_at: number | null;
  synced_at: number | null;
  lang: string | null;
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
  bookmarks: number;
  kind: Bookmark["kind"];
  is_reply: number;
  category: string | null;
  domain: string | null;
  media_json: string | null;
  links_json: string | null;
  quoted_json: string | null;
};

type Params = Record<string, string | number>;

const SELECT_COLUMNS = `b.id, b.url, b.text, b.author_handle, b.author_name, b.author_avatar,
  b.author_avatar_url, b.author_verified, b.author_bio, b.author_followers, b.posted_at,
  b.synced_at, b.lang, b.likes, b.reposts, b.replies, b.quotes, b.bookmarks, b.kind,
  b.is_reply, b.category, b.domain, b.media_json, b.links_json, b.quoted_json`;

const ORDER_BY: Record<Sort, string> = {
  saved: "b.saved_rank DESC",
  "saved-asc": "b.saved_rank ASC",
  posted: "b.posted_at DESC",
  "posted-asc": "b.posted_at ASC",
  likes: "b.likes DESC, b.saved_rank DESC",
  bookmarks: "b.bookmarks DESC, b.saved_rank DESC",
  random: "",
};

/** FTS5 has its own query grammar, so user input becomes quoted terms with a prefix-matched tail. */
export function ftsQuery(input: string): string {
  const terms = input
    .toLowerCase()
    .split(/[^\p{L}\p{N}_@#]+/u)
    .map((term) => term.replace(/^[@#]/, ""))
    .filter((term) => term.length > 0);
  if (terms.length === 0) return "";
  return terms.map((term, index) => `"${term}"${index === terms.length - 1 ? "*" : ""}`).join(" AND ");
}

type Query = { from: string; where: string; params: Params; ranked: boolean };

function compose(filters: Filters, skip?: Dimension, extra: string[] = []): Query {
  const sql: string[] = [];
  const params: Params = {};

  const inList = (field: string, values: string[], key: string) => {
    const keys = values.map((value, index) => {
      params[`$${key}${index}`] = value;
      return `$${key}${index}`;
    });
    sql.push(`${field} IN (${keys.join(", ")})`);
  };

  const match = skip === "q" ? "" : ftsQuery(filters.q);
  let from = "FROM bookmarks b";
  if (match) {
    from += " JOIN fts ON fts.rowid = b.rowid";
    sql.push("fts MATCH $match");
    params.$match = match;
  }
  if (filters.authors.length && skip !== "authors") inList("b.author_handle", filters.authors, "author");
  if (filters.kinds.length && skip !== "kinds") inList("b.kind", filters.kinds, "kind");
  if (filters.categories.length && skip !== "categories") inList("b.category", filters.categories, "cat");
  if (filters.domains.length && skip !== "domains") inList("b.domain", filters.domains, "dom");
  if (filters.languages.length && skip !== "languages") inList("b.lang", filters.languages, "lang");
  if (skip !== "dates") {
    if (filters.from) {
      params.$from = Date.parse(`${filters.from}-01T00:00:00Z`);
      sql.push("b.posted_at >= $from");
    }
    if (filters.to) {
      const [rawYear, rawMonth] = filters.to.split("-");
      const year = Number(rawYear);
      const month = Number(rawMonth ?? 12);
      if (Number.isFinite(year)) {
        // Exclusive upper bound at the first instant after the selected month.
        params.$to = Date.UTC(month >= 12 ? year + 1 : year, month >= 12 ? 0 : month, 1);
        sql.push("b.posted_at < $to");
      }
    }
  }
  sql.push(...extra);
  return { from, where: sql.length ? ` WHERE ${sql.join(" AND ")}` : "", params, ranked: Boolean(match) };
}

function hydrate(row: Row): Bookmark {
  return {
    id: row.id,
    url: row.url,
    text: row.text,
    authorHandle: row.author_handle,
    authorName: row.author_name,
    authorAvatar: row.author_avatar,
    authorAvatarUrl: row.author_avatar_url,
    authorVerified: row.author_verified === 1,
    authorBio: row.author_bio,
    authorFollowers: row.author_followers,
    postedAt: row.posted_at,
    syncedAt: row.synced_at,
    lang: row.lang,
    likes: row.likes,
    reposts: row.reposts,
    replies: row.replies,
    quotes: row.quotes,
    bookmarks: row.bookmarks,
    kind: row.kind,
    isReply: row.is_reply === 1,
    category: row.category,
    domain: row.domain,
    media: row.media_json ? (JSON.parse(row.media_json) as Media[]) : [],
    links: row.links_json ? (JSON.parse(row.links_json) as string[]) : [],
    quoted: row.quoted_json ? (JSON.parse(row.quoted_json) as QuotedTweet) : null,
  };
}

export class BookmarkStore {
  private db: Database;

  constructor(path: string) {
    this.db = new Database(path, { readonly: true });
    this.db.exec("PRAGMA temp_store = MEMORY; PRAGMA mmap_size = 268435456;");
  }

  close() {
    this.db.close();
  }

  get meta(): Record<string, string> {
    const rows = this.db.query<{ key: string; value: string }, []>("SELECT key, value FROM meta").all();
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }

  page(filters: Filters, limit: number, offset: number): { total: number; items: Bookmark[] } {
    const { from, where, params, ranked } = compose(filters);
    const total = this.db.query<{ n: number }, Params>(`SELECT count(*) AS n ${from}${where}`).get(params)!.n;

    // Relevance wins while a query is active, unless the reader picked an explicit order.
    const order = ranked && filters.sort === "saved" ? "bm25(fts, 8.0, 4.0, 2.0, 1.0)" : ORDER_BY[filters.sort];
    // Seed scales the multiplier rather than offsetting it: an offset only rotates the order.
    const shuffle = "ORDER BY (b.rowid * (2654435761 + $seed * 7919)) % 1000003";
    const orderBy = order ? `ORDER BY ${order}` : shuffle;
    if (!order) params.$seed = filters.seed;

    const rows = this.db
      .query<Row, Params>(
        `SELECT ${SELECT_COLUMNS} ${from}${where} ${orderBy} LIMIT ${limit} OFFSET ${offset}`,
      )
      .all(params);
    return { total, items: rows.map(hydrate) };
  }

  byId(id: string): Bookmark | null {
    const row = this.db
      .query<Row, { $id: string }>(`SELECT ${SELECT_COLUMNS} FROM bookmarks b WHERE b.id = $id`)
      .get({ $id: id });
    return row ? hydrate(row) : null;
  }

  facets(filters: Filters): Facets {
    const tally = (field: string, skip: Dimension, limit: number) => {
      const { from, where, params } = compose(filters, skip, [`${field} IS NOT NULL`, `${field} != ''`]);
      return this.db
        .query<{ value: string; count: number }, Params>(
          `SELECT ${field} AS value, count(*) AS count ${from}${where}
           GROUP BY value ORDER BY count DESC, value ASC LIMIT ${limit}`,
        )
        .all(params);
    };

    const authorQuery = compose(filters, "authors", ["b.author_handle IS NOT NULL"]);
    const authors = this.db
      .query<
        { handle: string; name: string; avatar: string | null; avatarUrl: string | null; count: number },
        Params
      >(
        `SELECT b.author_handle AS handle, max(b.author_name) AS name, max(b.author_avatar) AS avatar,
                max(b.author_avatar_url) AS avatarUrl, count(*) AS count
         ${authorQuery.from}${authorQuery.where}
         GROUP BY b.author_handle ORDER BY count DESC, handle ASC LIMIT 500`,
      )
      .all(authorQuery.params);

    const kindQuery = compose(filters, "kinds");
    const kinds = this.db
      .query<{ value: string; count: number }, Params>(
        `SELECT b.kind AS value, count(*) AS count ${kindQuery.from}${kindQuery.where} GROUP BY b.kind`,
      )
      .all(kindQuery.params);

    const monthQuery = compose(filters, "dates", ["b.posted_at IS NOT NULL"]);
    const months = this.db
      .query<{ month: string; count: number }, Params>(
        `SELECT strftime('%Y-%m', b.posted_at / 1000, 'unixepoch') AS month, count(*) AS count
         ${monthQuery.from}${monthQuery.where} GROUP BY month ORDER BY month ASC`,
      )
      .all(monthQuery.params);

    const totalQuery = compose(filters);
    const total = this.db
      .query<{ n: number }, Params>(`SELECT count(*) AS n ${totalQuery.from}${totalQuery.where}`)
      .get(totalQuery.params)!.n;

    return {
      total,
      authors,
      kinds: Object.fromEntries(kinds.map((row) => [row.value, row.count])),
      categories: tally("b.category", "categories", 40),
      domains: tally("b.domain", "domains", 40),
      languages: tally("b.lang", "languages", 24),
      months,
    };
  }

  insights(filters: Filters): Insights {
    const base = compose(filters);
    const summary = this.db
      .query<{ total: number; authors: number }, Params>(
        `SELECT count(*) AS total, count(DISTINCT b.author_handle) AS authors ${base.from}${base.where}`,
      )
      .get(base.params)!;

    const authorQuery = compose(filters, undefined, ["b.author_handle IS NOT NULL"]);
    const oneOffAuthors = this.db
      .query<{ n: number }, Params>(
        `SELECT count(*) AS n FROM (SELECT 1 ${authorQuery.from}${authorQuery.where}
         GROUP BY b.author_handle HAVING count(*) = 1)`,
      )
      .get(authorQuery.params)!.n;

    const points = this.db
      .query<Insights["points"][number], Params>(
        `SELECT b.id, b.likes, b.bookmarks, b.kind, b.posted_at, b.author_handle ${base.from}${base.where}`,
      )
      .values(base.params) as Insights["points"];

    const monthQuery = compose(filters, "dates", ["b.posted_at IS NOT NULL"]);
    const monthRows = this.db
      .query<{ month: string; kind: BookmarkKind; count: number }, Params>(
        `SELECT strftime('%Y-%m', b.posted_at / 1000, 'unixepoch') AS month, b.kind AS kind, count(*) AS count
         ${monthQuery.from}${monthQuery.where} GROUP BY month, kind ORDER BY month ASC`,
      )
      .all(monthQuery.params);
    const months: Insights["months"] = [];
    for (const row of monthRows) {
      let last = months.at(-1);
      if (last?.month !== row.month) {
        last = { month: row.month, photo: 0, video: 0, link: 0, text: 0 };
        months.push(last);
      }
      last[row.kind] = row.count;
    }

    const topAuthors = this.db
      .query<Insights["topAuthors"][number], Params>(
        `SELECT b.author_handle AS handle, max(b.author_name) AS name, max(b.author_avatar) AS avatar,
                max(b.author_avatar_url) AS avatarUrl, count(*) AS count
         ${authorQuery.from}${authorQuery.where}
         GROUP BY b.author_handle ORDER BY count DESC, handle ASC LIMIT 10`,
      )
      .all(authorQuery.params);

    // Band edges are powers of ten; CASE avoids depending on SQLite's optional math functions.
    const audienceQuery = compose(filters, undefined, ["b.author_followers IS NOT NULL"]);
    const audienceRows = this.db
      .query<{ band: number; count: number }, Params>(
        `SELECT CASE WHEN b.author_followers < 1000 THEN 0 WHEN b.author_followers < 10000 THEN 1
                     WHEN b.author_followers < 100000 THEN 2 WHEN b.author_followers < 1000000 THEN 3
                     ELSE 4 END AS band, count(*) AS count
         ${audienceQuery.from}${audienceQuery.where} GROUP BY band`,
      )
      .all(audienceQuery.params);
    const audience = AUDIENCE_BANDS.map(() => 0);
    for (const row of audienceRows) audience[row.band] = row.count;

    // A like floor keeps a 3-like, 9-save post from outranking genuinely widely-saved ones.
    const keeperQuery = compose(filters, undefined, ["b.likes >= 50"]);
    const keepers = this.db
      .query<Row, Params>(
        `SELECT ${SELECT_COLUMNS} ${keeperQuery.from}${keeperQuery.where}
         ORDER BY CAST(b.bookmarks AS REAL) / b.likes DESC LIMIT 5`,
      )
      .all(keeperQuery.params)
      .map(hydrate);

    return { ...summary, oneOffAuthors, months, points, topAuthors, audience, keepers };
  }
}

export function parseFilters(url: URL): Filters {
  const list = (key: string) =>
    (url.searchParams.get(key) ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  const sort = (url.searchParams.get("sort") ?? "saved") as Sort;
  return {
    q: url.searchParams.get("q") ?? "",
    authors: list("author"),
    kinds: list("kind"),
    categories: list("category"),
    domains: list("domain"),
    languages: list("lang"),
    from: url.searchParams.get("from") ?? "",
    to: url.searchParams.get("to") ?? "",
    sort: sort in ORDER_BY ? sort : "saved",
    seed: Number(url.searchParams.get("seed") ?? 1) || 1,
  };
}
