import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Bookmark, Media } from "./api.ts";

export type Cell = { index: number; x: number; y: number; width: number; height: number };
export type Layout = {
  cells: Cell[];
  height: number;
  columns: number;
  columnWidth: number;
  /** Cell indices bucketed into horizontal bands, so scrolling only re-renders per band. */
  bands: number[][];
  bandSize: number;
};

export const GAP = 16;
const MIN_COLUMN = 304;
const MAX_COLUMNS = 6;
const BAND = 720;

/** Card geometry. These constants are mirrored by the card's own CSS heights,
 *  which is what lets the grid virtualize without measuring the DOM. */
export const CARD = {
  padding: 14,
  header: 34,
  headerGap: 10,
  line: 21,
  textGap: 12,
  quote: 52,
  links: 30,
  footerGap: 12,
  footer: 20,
} as const;

/** Row chrome. Narrow viewports get a third text line instead of a clipped two. */
export const ROW = { padding: 14, name: 20, meta: 18, line: 21, compactBelow: 520 } as const;

export const rowLines = (width: number) => (width < ROW.compactBelow ? 3 : 2);

export const rowHeight = (width: number) =>
  ROW.padding * 2 + ROW.name + ROW.meta + rowLines(width) * ROW.line;

export const EMPTY_LAYOUT: Layout = {
  cells: [],
  height: 0,
  columns: 1,
  columnWidth: 0,
  bands: [],
  bandSize: BAND,
};

/** Character-count estimate: exact enough because the card clamps to this line count. */
function textLines(text: string, width: number, max: number): number {
  if (!text) return 0;
  const perLine = Math.max(16, Math.floor((width - CARD.padding * 2) / 7.15));
  let lines = 0;
  for (const paragraph of text.split("\n")) {
    lines += paragraph.length === 0 ? 1 : Math.ceil(paragraph.length / perLine);
    if (lines >= max) return max;
  }
  return Math.max(1, lines);
}

export function mediaHeight(media: Media[], width: number): number {
  if (media.length === 0) return 0;
  if (media.length === 1) {
    const only = media[0]!;
    const ratio = only.w > 0 && only.h > 0 ? only.h / only.w : 0.66;
    return Math.round(width * Math.min(1.45, Math.max(0.5, ratio)));
  }
  return Math.round(width * (media.length === 2 ? 0.52 : 0.68));
}

export type CardMetrics = { lines: number; media: number; height: number };

/** Single source of truth for card geometry: the layout reserves it, the card renders it. */
export function cardMetrics(item: Bookmark, width: number): CardMetrics {
  const lines = textLines(item.text, width, item.media.length > 0 ? 4 : 10);
  const media = mediaHeight(item.media, width);
  let height = CARD.padding * 2 + CARD.header + CARD.headerGap;
  if (lines > 0) height += lines * CARD.line;
  if (media > 0) height += CARD.textGap + media;
  if (item.quoted) height += CARD.textGap + CARD.quote;
  if (item.links.length > 0) height += CARD.textGap + CARD.links;
  return { lines, media, height: height + CARD.footerGap + CARD.footer };
}

export function galleryLayout(items: Bookmark[], width: number): Layout {
  if (width <= 0) return EMPTY_LAYOUT;
  const columns = Math.max(1, Math.min(MAX_COLUMNS, Math.floor((width + GAP) / (MIN_COLUMN + GAP))));
  const columnWidth = Math.floor((width - GAP * (columns - 1)) / columns);
  const offsets = new Array<number>(columns).fill(0);
  const cells: Cell[] = [];

  for (let index = 0; index < items.length; index += 1) {
    let shortest = 0;
    for (let column = 1; column < columns; column += 1) {
      if (offsets[column]! < offsets[shortest]!) shortest = column;
    }
    const height = cardMetrics(items[index]!, columnWidth).height;
    cells.push({
      index,
      x: shortest * (columnWidth + GAP),
      y: offsets[shortest]!,
      width: columnWidth,
      height,
    });
    offsets[shortest] = offsets[shortest]! + height + GAP;
  }

  const height = Math.max(0, Math.max(...offsets, 0) - GAP);
  return { cells, height, columns, columnWidth, bands: bandsFor(cells, height), bandSize: BAND };
}

export function listLayout(count: number, width: number): Layout {
  const height = rowHeight(width);
  const cells: Cell[] = [];
  for (let index = 0; index < count; index += 1) {
    cells.push({ index, x: 0, y: index * height, width, height });
  }
  const total = count * height;
  return { cells, height: total, columns: 1, columnWidth: width, bands: bandsFor(cells, total), bandSize: BAND };
}

function bandsFor(cells: Cell[], height: number): number[][] {
  const bands: number[][] = Array.from({ length: Math.max(1, Math.ceil(height / BAND)) }, () => []);
  for (const cell of cells) {
    const first = Math.max(0, Math.floor(cell.y / BAND));
    const last = Math.min(bands.length - 1, Math.floor((cell.y + cell.height) / BAND));
    for (let band = first; band <= last; band += 1) bands[band]!.push(cell.index);
  }
  return bands;
}

export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.target as HTMLElement | undefined;
      if (next) setWidth(next.clientWidth);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * Tracks which bands of the layout are on screen. State only changes when the
 * band window changes, so a full scroll of 8k cards costs a handful of renders.
 */
export function useVisibleCells(
  scrollRef: RefObject<HTMLElement | null>,
  layout: Layout,
  pinned: number[] = [],
): { cells: Cell[]; lastVisibleIndex: number } {
  const [window, setWindow] = useState({ start: 0, end: 1 });
  const frame = useRef(0);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    const measure = () => {
      const start = Math.max(0, Math.floor(element.scrollTop / layout.bandSize) - 1);
      const end = Math.max(start, Math.ceil((element.scrollTop + element.clientHeight) / layout.bandSize));
      setWindow((previous) => (previous.start === start && previous.end === end ? previous : { start, end }));
    };

    const onScroll = () => {
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        measure();
      });
    };

    measure();
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [scrollRef, layout.bandSize, layout.height]);

  const indices = new Set<number>(pinned);
  for (let band = window.start; band <= window.end; band += 1) {
    for (const index of layout.bands[band] ?? []) indices.add(index);
  }
  const cells: Cell[] = [];
  let lastVisibleIndex = 0;
  for (const index of indices) {
    const cell = layout.cells[index];
    if (!cell) continue;
    cells.push(cell);
    if (index > lastVisibleIndex) lastVisibleIndex = index;
  }
  cells.sort((a, b) => a.index - b.index);
  return { cells, lastVisibleIndex };
}
