const compactFormat = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const exactFormat = new Intl.NumberFormat("en");
const shortDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const longDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });
const fullDate = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export const compact = (value: number) => compactFormat.format(value);
export const exact = (value: number) => exactFormat.format(value);

/** Tweet-style stamp: relative inside a week, then a date, with the year once it differs. */
export function timestamp(ms: number | null): string {
  if (!ms) return "";
  const date = new Date(ms);
  const elapsed = Date.now() - ms;
  if (elapsed < 60_000) return "now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`;
  if (elapsed < 7 * 86_400_000) return `${Math.floor(elapsed / 86_400_000)}d`;
  return date.getFullYear() === new Date().getFullYear() ? shortDate.format(date) : longDate.format(date);
}

export const fullTimestamp = (ms: number | null) => (ms ? fullDate.format(new Date(ms)) : "");

export type Segment = { text: string; href?: string };

const ENTITY = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]])|(^|\s)(@\w{1,15})|(^|\s)(#[\p{L}\p{N}_]+)/gu;

/** Splits tweet text into plain and linked runs: URLs, @mentions and #hashtags. */
export function segment(text: string): Segment[] {
  const out: Segment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(ENTITY)) {
    const index = match.index ?? 0;
    const [raw, url, mentionLead, mention, tagLead, tag] = match;
    const lead = mentionLead ?? tagLead ?? "";
    const start = index + lead.length;
    if (start > cursor) out.push({ text: text.slice(cursor, start) });
    if (url) out.push({ text: url, href: url });
    else if (mention) out.push({ text: mention, href: `https://x.com/${mention.slice(1)}` });
    else if (tag) out.push({ text: tag, href: `https://x.com/hashtag/${tag.slice(1)}` });
    cursor = index + raw.length;
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor) });
  return out;
}

export function prettyUrl(url: string): { host: string; rest: string } {
  try {
    const parsed = new URL(url);
    const rest = `${parsed.pathname}${parsed.search}`.replace(/\/$/, "");
    return { host: parsed.hostname.replace(/^www\./, ""), rest: rest === "/" ? "" : rest };
  } catch {
    return { host: url, rest: "" };
  }
}

export const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  es: "Spanish",
  ja: "Japanese",
  pt: "Portuguese",
  fr: "French",
  de: "German",
  in: "Indonesian",
  tl: "Tagalog",
  it: "Italian",
  nl: "Dutch",
  tr: "Turkish",
  ko: "Korean",
  zh: "Chinese",
  ru: "Russian",
  ar: "Arabic",
  hi: "Hindi",
  th: "Thai",
  pl: "Polish",
  sv: "Swedish",
  da: "Danish",
  fi: "Finnish",
  et: "Estonian",
  ca: "Catalan",
  cs: "Czech",
  vi: "Vietnamese",
  uk: "Ukrainian",
  fa: "Persian",
  he: "Hebrew",
  ur: "Urdu",
  zxx: "No language",
  qme: "Media only",
  und: "Unknown",
  qht: "Hashtags only",
  qam: "Mentions only",
  art: "Art",
};

export const languageLabel = (code: string) => LANGUAGE_NAMES[code] ?? code.toUpperCase();
