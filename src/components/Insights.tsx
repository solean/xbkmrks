import { Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { AUDIENCE_BANDS } from "../../server/types.ts";
import { fetchInsights, type Bookmark, type Insights as Data } from "../lib/api.ts";
import { compact, exact } from "../lib/format.ts";
import { useElementWidth } from "../lib/geometry.ts";
import { filterParams, type UiState } from "../lib/state.ts";
import { Avatar } from "./primitives.tsx";

type Kind = Bookmark["kind"];
type Point = Data["points"][number];

/** Stacking order, bottom to top, and legend order. */
const KINDS: { value: Kind; label: string; color: string }[] = [
  { value: "photo", label: "Photos", color: "var(--chart-photo)" },
  { value: "video", label: "Videos", color: "var(--chart-video)" },
  { value: "link", label: "Links", color: "var(--chart-link)" },
  { value: "text", label: "Text", color: "var(--chart-text)" },
];
const KIND_LABEL = Object.fromEntries(KINDS.map((kind) => [kind.value, kind.label])) as Record<Kind, string>;

const monthFormat = new Intl.DateTimeFormat("en", { month: "short", year: "numeric", timeZone: "UTC" });
const shortMonthFormat = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
const hourFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
const weekdayFormat = new Intl.DateTimeFormat("en", { weekday: "short" });
const weekdayLongFormat = new Intl.DateTimeFormat("en", { weekday: "long" });

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** Month index since year 0, so month ranges are plain integer ranges. */
const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
const monthKey = (index: number) => `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
const monthDate = (index: number) => new Date(Date.UTC(Math.floor(index / 12), index % 12, 1));

/** Hours on a clock face for a given weekday row, Monday first, in the viewer's local time. */
const hourLabel = (hour: number) => hourFormat.format(new Date(2024, 0, 1, hour));
const weekdayLabel = (day: number, long = false) =>
  (long ? weekdayLongFormat : weekdayFormat).format(new Date(2024, 0, 1 + day)); // 2024-01-01 is a Monday

/** Smallest 1/2/2.5/5 × 10ⁿ at or above `value`, for readable axis maxima. */
function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (step * power >= value) return step * power;
  return 10 * power;
}

export function Insights({
  state,
  patch,
  toggle,
  onOpen,
}: {
  state: UiState;
  patch: (next: Partial<UiState>) => void;
  toggle: (field: "authors", value: string) => void;
  onOpen: (id: string) => void;
}) {
  // Sort and shuffle seed never change an aggregate, so they stay out of the fetch key.
  const params = filterParams(state);
  params.delete("sort");
  params.delete("seed");
  const key = params.toString();

  const [data, setData] = useState<Data | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    fetchInsights(new URLSearchParams(key), controller.signal)
      .then((next) => {
        setData(next);
        setLoadedKey(key);
      })
      .catch((cause: Error) => {
        if (cause.name !== "AbortError") setError(cause.message);
      });
    return () => controller.abort();
  }, [key, attempt]);

  if (error && !data) {
    return (
      <div className="animate-appear mx-auto mt-24 max-w-sm text-center">
        <TriangleAlert className="mx-auto size-8 text-ink-faint" strokeWidth={1.25} />
        <h2 className="mt-3 text-title font-semibold text-ink">Could not load insights</h2>
        <p className="mt-1 text-label text-ink-muted">{error}</p>
        <button
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
          className="press mt-4 inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-label font-medium text-on-accent"
        >
          Try again
        </button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-5" aria-hidden="true">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="card h-[92px] animate-pulse rounded-2xl" />
          ))}
        </div>
        <div className="card h-[260px] animate-pulse rounded-2xl" />
        <div className="card h-[380px] animate-pulse rounded-2xl" />
      </div>
    );
  }

  const stale = loadedKey !== key;

  return (
    <div
      className="mx-auto max-w-[1200px] space-y-4 px-4 py-5 transition-opacity duration-200 ease-out"
      style={{ opacity: stale ? 0.6 : 1 }}
      aria-busy={stale}
    >
      <Stats data={data} />

      <Timeline months={data.months} from={state.from} to={state.to} onRange={(from, to) => patch({ from, to })} />

      <div className="grid gap-4 lg:grid-cols-5">
        <EngagementMap points={data.points} onOpen={onOpen} className="lg:col-span-3" />
        <Keepers keepers={data.keepers} onOpen={onOpen} className="lg:col-span-2" />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Rhythm points={data.points} className="lg:col-span-3" />
        <Audience audience={data.audience} className="lg:col-span-2" />
      </div>

      <TopAuthors
        authors={data.topAuthors}
        total={data.total}
        selected={state.authors}
        onToggle={(handle) => toggle("authors", handle)}
      />

      {stale && (
        <p className="flex items-center justify-center gap-2 text-caption text-ink-faint">
          <Loader2 className="size-3.5 animate-spin [animation-duration:700ms]" strokeWidth={1.75} />
          Updating
        </p>
      )}
    </div>
  );
}

function Panel({
  title,
  note,
  action,
  className = "",
  children,
}: {
  title: string;
  note?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`card min-w-0 rounded-2xl p-4 ${className}`}>
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-label font-semibold text-ink">{title}</h2>
          {note && (
            <p className="mt-0.5 text-caption text-ink-faint" style={{ textWrap: "pretty" }}>
              {note}
            </p>
          )}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** Floating label anchored above a point; flips its anchor near the edges instead of overflowing. */
function Tip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const shift = x < width * 0.2 ? "0%" : x > width * 0.8 ? "-100%" : "-50%";
  return (
    <div
      role="presentation"
      className="pointer-events-none absolute z-10 rounded-lg bg-raised px-2.5 py-1.5 text-caption whitespace-nowrap text-ink shadow-[var(--shadow-raised)]"
      style={{ left: x, top: y, transform: `translate(${shift}, calc(-100% - 10px))` }}
    >
      {children}
    </div>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {KINDS.map((kind) => (
        <li key={kind.value} className="flex items-center gap-1.5 text-caption text-ink-muted">
          <span className="size-2 rounded-full" style={{ background: kind.color }} aria-hidden="true" />
          {kind.label}
        </li>
      ))}
    </ul>
  );
}

function Stats({ data }: { data: Data }) {
  const { medianLikes, keepers, first, last } = useMemo(() => {
    const likes = data.points.map((point) => point[1]).sort((a, b) => a - b);
    let keepers = 0;
    let first = Infinity;
    let last = -Infinity;
    for (const [, like, saves, , posted] of data.points) {
      if (saves > like) keepers += 1;
      if (posted !== null) {
        first = Math.min(first, posted);
        last = Math.max(last, posted);
      }
    }
    return { medianLikes: likes[Math.floor(likes.length / 2)] ?? 0, keepers, first, last };
  }, [data.points]);

  const firstYear = Number.isFinite(first) ? new Date(first).getUTCFullYear() : null;
  const lastYear = Number.isFinite(last) ? new Date(last).getUTCFullYear() : null;
  const span = firstYear === null ? "" : firstYear === lastYear ? `${firstYear}` : `${firstYear}–${lastYear}`;
  const tiles: { label: string; value: string; note: string }[] = [
    { label: "Bookmarks", value: exact(data.total), note: span ? `Posted ${span}` : "" },
    {
      label: "Authors",
      value: exact(data.authors),
      note: `${percent(data.oneOffAuthors, data.authors)}% appear only once`,
    },
    { label: "Median likes", value: compact(medianLikes), note: "On a post you saved" },
    {
      label: "Saved more than liked",
      value: exact(keepers),
      note: `${percent(keepers, data.total)}% of posts, by X's counts`,
    },
  ];

  return (
    <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
      {tiles.map((tile) => (
        <div key={tile.label} className="card rounded-2xl px-4 py-3.5">
          <dt className="text-caption text-ink-faint">{tile.label}</dt>
          <dd className="tabular mt-1 text-display font-semibold tracking-tight text-ink">{tile.value}</dd>
          <dd className="mt-0.5 truncate text-caption text-ink-faint">{tile.note}</dd>
        </div>
      ))}
    </dl>
  );
}

type Bar = { key: string; label: string; counts: Record<Kind, number>; total: number };

const TIMELINE = { left: 34, top: 8, plot: 150, axis: 22 };

function Timeline({
  months,
  from,
  to,
  onRange,
}: {
  months: Data["months"];
  from: string;
  to: string;
  onRange: (from: string, to: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useElementWidth(ref);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);

  const { bars, start, peak } = useMemo(() => {
    const totalOf = (row: Data["months"][number]) => row.photo + row.video + row.link + row.text;
    const sum = months.reduce((n, row) => n + totalOf(row), 0);
    // A handful of decade-old posts would squash the real timeline; fold the first 1% into one bar.
    let cut = 0;
    let dropped = 0;
    while (cut < months.length - 1 && dropped + totalOf(months[cut]!) <= sum * 0.01) {
      dropped += totalOf(months[cut]!);
      cut += 1;
    }
    const bars: Bar[] = [];
    if (months.length === 0) return { bars, start: 0, peak: null };
    const start = monthIndex(months[cut]!.month);
    const end = monthIndex(months.at(-1)!.month);
    if (cut > 0) {
      const counts = { photo: 0, video: 0, link: 0, text: 0 };
      for (const row of months.slice(0, cut)) for (const kind of KINDS) counts[kind.value] += row[kind.value];
      bars.push({ key: "earlier", label: `Before ${monthFormat.format(monthDate(start))}`, counts, total: dropped });
    }
    const byMonth = new Map(months.map((row) => [row.month, row]));
    for (let index = start; index <= end; index += 1) {
      const key = monthKey(index);
      const row = byMonth.get(key);
      const counts = { photo: row?.photo ?? 0, video: row?.video ?? 0, link: row?.link ?? 0, text: row?.text ?? 0 };
      bars.push({ key, label: monthFormat.format(monthDate(index)), counts, total: row ? totalOf(row) : 0 });
    }
    const peak = bars.reduce<Bar | null>((best, bar) => (bar.key !== "earlier" && bar.total > (best?.total ?? 0) ? bar : best), null);
    return { bars, start, peak };
  }, [months]);

  const plotWidth = Math.max(0, width - TIMELINE.left);
  const band = bars.length ? plotWidth / bars.length : 0;
  const gap = band > 8 ? 2 : band > 3 ? 1 : 0;
  const max = niceCeil(Math.max(1, ...bars.map((bar) => bar.total)));
  const y = (value: number) => TIMELINE.top + TIMELINE.plot - (value / max) * TIMELINE.plot;
  const height = TIMELINE.top + TIMELINE.plot + TIMELINE.axis;

  // Normalise year-only bounds so plain string comparison works against `YYYY-MM` keys.
  const lower = from.length === 4 ? `${from}-01` : from;
  const upper = to.length === 4 ? `${to}-12` : to;
  const filtered = Boolean(from || to);
  const inRange = (bar: Bar) =>
    bar.key === "earlier" ? !lower : (!lower || bar.key >= lower) && (!upper || bar.key <= upper);

  const indexAt = (event: PointerEvent<SVGSVGElement>) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left - TIMELINE.left;
    return Math.min(bars.length - 1, Math.max(0, Math.floor(x / (band || 1))));
  };

  const commit = (a: number, b: number) => {
    const low = bars[Math.min(a, b)]!;
    const high = bars[Math.max(a, b)]!;
    const nextFrom = low.key === "earlier" ? "" : low.key;
    const nextTo = high.key === "earlier" ? monthKey(start - 1) : high.key;
    // Re-selecting exactly the active range clears it, like toggling a chip.
    if (nextFrom === from && nextTo === to) onRange("", "");
    else onRange(nextFrom, nextTo);
  };

  const yearTicks = bars.flatMap((bar, index) => {
    if (bar.key === "earlier") return [];
    const month = bar.key.slice(5);
    if (month === "01") return [{ index, label: bar.key.slice(0, 4) }];
    // Short ranges get quarter labels so the axis is never blank.
    if (bars.length <= 24 && (month === "04" || month === "07" || month === "10")) {
      return [{ index, label: shortMonthFormat.format(monthDate(monthIndex(bar.key))) }];
    }
    return [];
  });

  const hovered = hover !== null && !drag ? bars[hover] : undefined;
  const brush = drag ? { low: Math.min(drag.a, drag.b), high: Math.max(drag.a, drag.b) } : null;

  return (
    <Panel
      title="When the posts were written"
      note={
        peak
          ? `Busiest month: ${peak.label}, ${exact(peak.total)} bookmarks. Drag across months to filter by post date.`
          : "No dated posts match."
      }
      action={
        <div className="flex shrink-0 items-center gap-3">
          <div className="hidden sm:block">
            <Legend />
          </div>
          {filtered && (
            <button
              type="button"
              onClick={() => onRange("", "")}
              className="press rounded-md px-1.5 py-0.5 text-caption text-accent-ink hover:bg-hover"
            >
              Clear dates
            </button>
          )}
        </div>
      }
    >
      <div ref={ref} className="relative">
        {width > 0 && bars.length > 0 && (
          <svg
            width={width}
            height={height}
            className="block touch-none select-none"
            style={{ cursor: "crosshair" }}
            role="img"
            aria-label={`Bookmarks per month of posting, ${bars[0]!.label} to ${bars.at(-1)!.label}`}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const index = indexAt(event);
              setDrag({ a: index, b: index });
            }}
            onPointerMove={(event) => {
              const index = indexAt(event);
              setHover(index);
              if (drag) setDrag({ a: drag.a, b: index });
            }}
            onPointerUp={() => {
              if (drag) commit(drag.a, drag.b);
              setDrag(null);
            }}
            onPointerCancel={() => setDrag(null)}
            onPointerLeave={() => setHover(null)}
          >
            {[0, max / 2, max].filter(Number.isInteger).map((tick) => (
              <g key={tick}>
                <line
                  x1={TIMELINE.left}
                  x2={width}
                  y1={y(tick)}
                  y2={y(tick)}
                  className="stroke-line"
                  strokeDasharray={tick === 0 ? undefined : "2 3"}
                />
                <text
                  x={TIMELINE.left - 8}
                  y={y(tick)}
                  dy="0.32em"
                  textAnchor="end"
                  className="tabular fill-ink-faint text-[11px]"
                >
                  {compact(tick)}
                </text>
              </g>
            ))}

            {hover !== null && !drag && (
              <rect
                x={TIMELINE.left + hover * band}
                y={TIMELINE.top}
                width={band}
                height={TIMELINE.plot}
                rx={3}
                className="fill-hover"
              />
            )}

            {brush && (
              <rect
                x={TIMELINE.left + brush.low * band}
                y={TIMELINE.top}
                width={(brush.high - brush.low + 1) * band}
                height={TIMELINE.plot}
                rx={4}
                className="fill-accent-wash"
              />
            )}

            {bars.map((bar, index) => {
              const x = TIMELINE.left + index * band + gap / 2;
              const barWidth = Math.max(1, band - gap);
              const dim = filtered && !inRange(bar);
              let base = 0;
              return (
                <g key={bar.key} opacity={dim ? 0.35 : 1} style={{ transition: "opacity 150ms var(--ease-out)" }}>
                  {KINDS.map((kind) => {
                    const count = bar.counts[kind.value];
                    if (!count) return null;
                    const top = y(base + count);
                    const bottom = y(base);
                    base += count;
                    return (
                      <rect
                        key={kind.value}
                        x={x}
                        y={top}
                        width={barWidth}
                        height={Math.max(0, bottom - top)}
                        style={{ fill: kind.color }}
                      />
                    );
                  })}
                  {bar.key === "earlier" && (
                    <line
                      x1={x + barWidth + gap / 2}
                      x2={x + barWidth + gap / 2}
                      y1={TIMELINE.top}
                      y2={TIMELINE.top + TIMELINE.plot}
                      className="stroke-line-strong"
                      strokeDasharray="2 2"
                    />
                  )}
                </g>
              );
            })}

            {yearTicks.map((tick) => (
              <text
                key={tick.index}
                x={TIMELINE.left + tick.index * band}
                y={TIMELINE.top + TIMELINE.plot + 15}
                className="tabular fill-ink-faint text-[11px]"
              >
                {tick.label}
              </text>
            ))}
          </svg>
        )}

        {hovered && hover !== null && (
          <Tip x={TIMELINE.left + (hover + 0.5) * band} y={y(hovered.total)} width={width}>
            <p className="font-medium">
              {hovered.label} · {exact(hovered.total)}
            </p>
            {hovered.total > 0 && (
              <p className="tabular text-ink-muted">
                {KINDS.filter((kind) => hovered.counts[kind.value])
                  .map((kind) => `${exact(hovered.counts[kind.value])} ${kind.label.toLowerCase()}`)
                  .join(" · ")}
              </p>
            )}
          </Tip>
        )}
      </div>
      <div className="mt-2 sm:hidden">
        <Legend />
      </div>
    </Panel>
  );
}

const MAP = { left: 40, right: 12, top: 10, bottom: 26, height: 340, radius: 2.25 };
const log = (value: number) => Math.log10(1 + value);

/** Likes against saves, log–log. Posts above the diagonal were saved more often than liked. */
function EngagementMap({
  points,
  onOpen,
  className,
}: {
  points: Point[];
  onOpen: (id: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useElementWidth(ref);
  const [hover, setHover] = useState<number | null>(null);

  const scale = useMemo(() => {
    let maxLikes = 0;
    let maxSaves = 0;
    for (const [, likes, saves] of points) {
      if (likes > maxLikes) maxLikes = likes;
      if (saves > maxSaves) maxSaves = saves;
    }
    const xMax = Math.max(1, Math.ceil(log(maxLikes)));
    const yMax = Math.max(1, Math.ceil(log(maxSaves)));
    const plotWidth = Math.max(0, width - MAP.left - MAP.right);
    const plotHeight = MAP.height - MAP.top - MAP.bottom;
    return {
      xMax,
      yMax,
      x: (likes: number) => MAP.left + (log(likes) / xMax) * plotWidth,
      y: (saves: number) => MAP.top + plotHeight - (log(saves) / yMax) * plotHeight,
    };
  }, [points, width]);

  // One path per kind: 8k SVG nodes would make every hover re-render crawl.
  const layer = useMemo(() => {
    const xs = new Float32Array(points.length);
    const ys = new Float32Array(points.length);
    const paths: Record<Kind, string[]> = { photo: [], video: [], link: [], text: [] };
    const r = MAP.radius;
    points.forEach(([, likes, saves, kind], index) => {
      const x = scale.x(likes);
      const y = scale.y(saves);
      xs[index] = x;
      ys[index] = y;
      paths[kind].push(`M${(x - r).toFixed(1)} ${y.toFixed(1)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`);
    });
    return { xs, ys, paths: KINDS.map((kind) => ({ ...kind, d: paths[kind.value].join("") })) };
  }, [points, scale]);

  /** Iso-ratio curve (straight only at 1:1, since log1p bends near zero) and a label anchor along it. */
  const guide = (ratio: number) => {
    const steps: [number, number][] = [];
    for (let step = 0; step <= 60; step += 1) {
      const likes = 10 ** ((step / 60) * scale.xMax) - 1;
      const saves = likes * ratio;
      if (log(saves) > scale.yMax) break;
      steps.push([scale.x(likes), scale.y(saves)]);
    }
    const at = Math.max(1, Math.floor(steps.length * 0.86));
    const [x0, y0] = steps[at - 1] ?? [0, 0];
    const [x1, y1] = steps[at] ?? [x0, y0];
    return {
      points: steps.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "),
      label: { x: x0, y: y0, angle: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI },
    };
  };

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    let best = -1;
    let bestDistance = 14 * 14;
    for (let index = 0; index < layer.xs.length; index += 1) {
      const dx = layer.xs[index]! - px;
      const dy = layer.ys[index]! - py;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    }
    setHover(best >= 0 ? best : null);
  };

  const hovered = hover !== null ? points[hover] : undefined;
  const xTicks = Array.from({ length: scale.xMax + 1 }, (_, power) => power);
  const yTicks = Array.from({ length: scale.yMax + 1 }, (_, power) => power);
  const even = guide(1);
  const tenth = guide(0.1);

  return (
    <Panel
      title="Liked versus saved"
      note="Every bookmark by its likes and saves on X, log scale. Above the solid line, people saved it more than they liked it. Click a dot to read it."
      className={className}
    >
      <div ref={ref} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={MAP.height}
            className="block touch-none select-none"
            style={{ cursor: hovered ? "pointer" : "default" }}
            role="img"
            aria-label={`Scatter plot of ${exact(points.length)} bookmarks by likes and saves`}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
            onClick={() => {
              if (hovered) onOpen(hovered[0]);
            }}
          >
            {xTicks.map((power) => {
              const x = scale.x(power === 0 ? 0 : 10 ** power);
              return (
                <g key={`x${power}`}>
                  <line x1={x} x2={x} y1={MAP.top} y2={MAP.height - MAP.bottom} className="stroke-line" />
                  <text
                    x={x}
                    y={MAP.height - MAP.bottom + 16}
                    textAnchor={power === 0 ? "start" : "middle"}
                    className="tabular fill-ink-faint text-[11px]"
                  >
                    {power === 0 ? "0" : compact(10 ** power)}
                  </text>
                </g>
              );
            })}
            {yTicks.map((power) => {
              const y = scale.y(power === 0 ? 0 : 10 ** power);
              return (
                <g key={`y${power}`}>
                  <line x1={MAP.left} x2={width - MAP.right} y1={y} y2={y} className="stroke-line" />
                  <text x={MAP.left - 8} y={y} dy="0.32em" textAnchor="end" className="tabular fill-ink-faint text-[11px]">
                    {power === 0 ? "0" : compact(10 ** power)}
                  </text>
                </g>
              );
            })}
            <text
              x={width - MAP.right}
              y={MAP.height - MAP.bottom - 6}
              textAnchor="end"
              className="fill-ink-faint text-[11px]"
            >
              likes →
            </text>
            <text x={MAP.left + 6} y={MAP.top + 10} className="fill-ink-faint text-[11px]">
              ↑ saves
            </text>

            {layer.paths.map((path) => (
              <path key={path.value} d={path.d} style={{ fill: path.color }} fillOpacity={0.55} />
            ))}

            <polyline points={even.points} fill="none" className="stroke-ink-muted" strokeWidth={1.25} />
            <text
              x={even.label.x}
              y={even.label.y}
              dy={-5}
              textAnchor="middle"
              transform={`rotate(${even.label.angle} ${even.label.x} ${even.label.y})`}
              className="fill-ink-muted stroke-surface text-[11px] font-medium"
              strokeWidth={3}
              paintOrder="stroke"
            >
              1 save per like
            </text>
            <polyline points={tenth.points} fill="none" className="stroke-ink-faint" strokeDasharray="3 3" />
            <text
              x={tenth.label.x}
              y={tenth.label.y}
              dy={-5}
              textAnchor="middle"
              transform={`rotate(${tenth.label.angle} ${tenth.label.x} ${tenth.label.y})`}
              className="fill-ink-faint stroke-surface text-[11px]"
              strokeWidth={3}
              paintOrder="stroke"
            >
              1 save per 10 likes
            </text>

            {hovered && (
              <circle
                cx={layer.xs[hover!]}
                cy={layer.ys[hover!]}
                r={5}
                style={{ fill: `var(--chart-${hovered[3]})` }}
                className="stroke-surface"
                strokeWidth={2}
              />
            )}
          </svg>
        )}

        {hovered && (
          <Tip x={layer.xs[hover!]!} y={layer.ys[hover!]!} width={width}>
            <p className="font-medium">{hovered[5] ? `@${hovered[5]}` : "Unknown author"}</p>
            <p className="tabular text-ink-muted">
              {compact(hovered[1])} likes · {compact(hovered[2])} saves · {KIND_LABEL[hovered[3]]}
            </p>
          </Tip>
        )}
      </div>
      <div className="mt-2">
        <Legend />
      </div>
    </Panel>
  );
}

function Keepers({
  keepers,
  onOpen,
  className,
}: {
  keepers: Bookmark[];
  onOpen: (id: string) => void;
  className?: string;
}) {
  return (
    <Panel title="Reference material" note="Saved most often relative to likes, among posts with 50+ likes." className={className}>
      {keepers.length === 0 ? (
        <p className="text-label text-ink-faint">No post here has 50 likes yet.</p>
      ) : (
        <ol className="-mx-2 space-y-px">
          {keepers.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onOpen(item.id)}
                className="flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-start transition-colors duration-150 ease-out hover:bg-hover"
              >
                <Avatar
                  file={item.authorAvatar}
                  url={item.authorAvatarUrl}
                  name={item.authorName}
                  handle={item.authorHandle}
                  size={28}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-label font-medium text-ink">
                    {item.authorName || item.authorHandle}
                  </span>
                  <span className="line-clamp-2 text-label text-ink-muted">
                    {item.text || (item.quoted ? item.quoted.text : KIND_LABEL[item.kind])}
                  </span>
                  <span className="tabular mt-0.5 block text-caption text-ink-faint">
                    {compact(item.likes)} likes · {compact(item.bookmarks)} saves
                  </span>
                </span>
                <span className="shrink-0 text-end">
                  <span className="tabular block text-label font-semibold text-ink">
                    {(item.bookmarks / item.likes).toFixed(1)}×
                  </span>
                  <span className="block text-caption text-ink-faint">saves/like</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

const HEAT = { label: 36, gap: 2, axis: 18, maxCell: 26 };

function Rhythm({ points, className }: { points: Point[]; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useElementWidth(ref);
  const [hover, setHover] = useState<{ day: number; hour: number } | null>(null);

  const { grid, max, dated, busiestDay, busiestHour } = useMemo(() => {
    const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
    const days = new Array<number>(7).fill(0);
    const hours = new Array<number>(24).fill(0);
    let dated = 0;
    for (const point of points) {
      if (point[4] === null) continue;
      const date = new Date(point[4]);
      const day = (date.getDay() + 6) % 7;
      const hour = date.getHours();
      grid[day]![hour]! += 1;
      days[day]! += 1;
      hours[hour]! += 1;
      dated += 1;
    }
    const argmax = (values: number[]) => values.indexOf(Math.max(...values));
    return { grid, max: Math.max(1, ...grid.flat()), dated, busiestDay: argmax(days), busiestHour: argmax(hours) };
  }, [points]);

  const cellWidth = width > 0 ? (width - HEAT.label) / 24 : 0;
  const cellHeight = Math.min(HEAT.maxCell, Math.max(12, cellWidth));
  const height = cellHeight * 7 + HEAT.axis;
  const hovered = hover ? grid[hover.day]![hover.hour]! : 0;

  return (
    <Panel
      title="The week in posts"
      note={
        dated
          ? `Most saved posts went out on ${weekdayLabel(busiestDay, true)}s, around ${hourLabel(busiestHour)}. Your local time.`
          : "No dated posts match."
      }
      className={className}
    >
      <div ref={ref} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={height}
            className="block"
            role="img"
            aria-label={`Posting times by weekday and hour, busiest ${weekdayLabel(busiestDay, true)} at ${hourLabel(busiestHour)}`}
            onPointerLeave={() => setHover(null)}
          >
            {grid.map((row, day) => (
              <g key={day}>
                <text
                  x={0}
                  y={day * cellHeight + cellHeight / 2}
                  dy="0.32em"
                  className="fill-ink-faint text-[11px]"
                >
                  {weekdayLabel(day)}
                </text>
                {row.map((count, hour) => (
                  <rect
                    key={hour}
                    x={HEAT.label + hour * cellWidth + HEAT.gap / 2}
                    y={day * cellHeight + HEAT.gap / 2}
                    width={Math.max(1, cellWidth - HEAT.gap)}
                    height={cellHeight - HEAT.gap}
                    rx={3}
                    style={{
                      fill: count
                        ? `color-mix(in oklab, var(--chart-heat) ${Math.round(12 + 88 * (count / max))}%, transparent)`
                        : "var(--bg-hover)",
                    }}
                    stroke={hover?.day === day && hover.hour === hour ? "var(--text-primary)" : "none"}
                    strokeWidth={1.5}
                    onPointerEnter={() => setHover({ day, hour })}
                  />
                ))}
              </g>
            ))}
            {[0, 6, 12, 18].map((hour) => (
              <text
                key={hour}
                x={HEAT.label + hour * cellWidth + HEAT.gap / 2}
                y={cellHeight * 7 + 13}
                className="tabular fill-ink-faint text-[11px]"
              >
                {hourLabel(hour)}
              </text>
            ))}
          </svg>
        )}
        {hover && (
          <Tip x={HEAT.label + (hover.hour + 0.5) * cellWidth} y={hover.day * cellHeight} width={width}>
            <p className="font-medium">
              {weekdayLabel(hover.day, true)}, {hourLabel(hover.hour)}
            </p>
            <p className="tabular text-ink-muted">
              {exact(hovered)} post{hovered === 1 ? "" : "s"}
            </p>
          </Tip>
        )}
      </div>
    </Panel>
  );
}

function Audience({ audience, className }: { audience: number[]; className?: string }) {
  const total = audience.reduce((n, count) => n + count, 0);
  const max = Math.max(1, ...audience);
  const small = audience[0]! + audience[1]!;
  const huge = audience[4]!;
  return (
    <Panel
      title="Account size"
      note={
        total
          ? `${percent(small, total)}% from accounts under 10K followers, ${percent(huge, total)}% from accounts over 1M.`
          : "No follower counts for these authors."
      }
      className={className}
    >
      <ul className="space-y-2">
        {AUDIENCE_BANDS.map((band, index) => {
          const count = audience[index] ?? 0;
          return (
            <li key={band} className="grid grid-cols-[76px_1fr_96px] items-center gap-2.5">
              <span className="text-caption text-ink-muted">{band}</span>
              <span className="h-5 overflow-hidden rounded-md bg-hover">
                <span
                  className="block h-full rounded-md transition-[width] duration-300 ease-out"
                  style={{ width: `${(count / max) * 100}%`, background: "var(--chart-mark)" }}
                />
              </span>
              <span className="tabular text-end text-caption whitespace-nowrap text-ink-faint">
                <span className="text-ink-muted">{exact(count)}</span> · {percent(count, total)}%
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-caption text-ink-faint">Followers of the author when the post was synced.</p>
    </Panel>
  );
}

function TopAuthors({
  authors,
  total,
  selected,
  onToggle,
}: {
  authors: Data["topAuthors"];
  total: number;
  selected: string[];
  onToggle: (handle: string) => void;
}) {
  if (authors.length === 0) return null;
  const max = authors[0]!.count;
  const share = authors.reduce((n, author) => n + author.count, 0);
  return (
    <Panel
      title="Most bookmarked authors"
      note={`The top ${authors.length} account for ${percent(share, total)}% of these bookmarks. Click one to filter.`}
    >
      <ol className="-mx-1.5 grid gap-x-6 gap-y-px sm:grid-cols-2">
        {authors.map((author, index) => {
          const active = selected.includes(author.handle);
          return (
            <li key={author.handle}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onToggle(author.handle)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-start transition-colors duration-150 ease-out ${
                  active ? "bg-selected" : "hover:bg-hover"
                }`}
              >
                <span className="tabular w-4 shrink-0 text-end text-caption text-ink-faint">{index + 1}</span>
                <Avatar file={author.avatar} url={author.avatarUrl} name={author.name} handle={author.handle} size={24} />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-label ${active ? "text-accent-ink" : "text-ink"}`}>
                    {author.name || author.handle}
                  </span>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-hover">
                    <span
                      className={`block h-full rounded-full transition-[width] duration-300 ease-out ${active ? "bg-accent" : ""}`}
                      style={{
                        width: `${(author.count / max) * 100}%`,
                        background: active ? undefined : "var(--chart-mark)",
                      }}
                    />
                  </span>
                </span>
                <span className="tabular w-10 shrink-0 text-end text-caption text-ink-muted">{exact(author.count)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
