/**
 * Helpers for "copy several chapters": resolving chapter numbers typed by the user,
 * clamping to the copy limit and producing labels such as "Chương 20–30".
 */
export interface RangeMeta {
  idx: number;
  number: number | null;
  title: string;
  charCount: number;
}

export const COPY_LIMIT_CHARS = 500_000;

/** The number a reader sees for a chapter: its own heading number, else its position. */
export function displayNumber(m: RangeMeta): number {
  return m.number ?? m.idx + 1;
}

/**
 * Finds the chapter the user means by "chương n". Heading numbers win (the one closest to
 * `near`, since volumes can restart numbering); otherwise n is the position in the TOC.
 */
export function resolveChapter(metas: RangeMeta[], n: number, near = 0): number | null {
  if (!Number.isFinite(n) || n < 0) return null;
  let best: number | null = null;
  for (const m of metas) {
    if (m.number === n && (best === null || Math.abs(m.idx - near) < Math.abs(best - near))) best = m.idx;
  }
  if (best !== null) return best;
  return n >= 1 && n <= metas.length ? n - 1 : null;
}

export interface RangePlan {
  from: number;
  to: number;
  count: number;
  chars: number;
  /** True when the copy limit cut the requested range short. */
  truncated: boolean;
  requestedTo: number;
}

export function planRange(metas: RangeMeta[], fromIdx: number, toIdx: number, limit = COPY_LIMIT_CHARS): RangePlan | null {
  if (!metas.length) return null;
  let from = Math.max(0, Math.min(fromIdx, toIdx));
  let to = Math.min(metas.length - 1, Math.max(fromIdx, toIdx));
  from = Math.min(from, metas.length - 1);
  let chars = 0;
  let end = from;
  for (let i = from; i <= to; i++) {
    const c = metas[i].charCount;
    if (i > from && chars + c > limit) break;
    chars += c;
    end = i;
  }
  const truncated = end < to;
  to = end;
  return { from, to, count: to - from + 1, chars, truncated, requestedTo: Math.max(fromIdx, toIdx) };
}

/** "Chương 20–30", or the two titles when chapters have no numbers. */
export function rangeLabel(metas: RangeMeta[], from: number, to: number): string {
  const a = metas[from];
  const b = metas[to];
  if (!a || !b) return '';
  if (from === to) return a.title;
  if (a.number !== null && b.number !== null) return `Chương ${a.number}–${b.number}`;
  return `${a.title} → ${b.title}`;
}
