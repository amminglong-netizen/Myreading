/**
 * Layout reconstruction: turns positioned text runs from pdf.js into ordered
 * text lines. Handles:
 *  - runs split per glyph/word (gap-based space insertion)
 *  - two-column pages (gutter detection) incl. full-width titles above columns
 *  - reading order top→bottom, left column before right column
 */
import type { TextLine } from '../types';
import { normalizeText } from '../text/unicode';

/** Compact run as sent over the WebView bridge: [text, x, y(top-origin baseline), width, fontHeight, hasEOL]. */
export type RawRun = [string, number, number, number, number, 0 | 1];

export interface RawPage {
  page: number;
  width: number;
  height: number;
  runs: RawRun[];
}

interface Run {
  s: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Detect a vertical gutter splitting the page into two text columns. Returns gutter x or null. */
export function detectGutter(runs: Run[], pageWidth: number): number | null {
  const textRuns = runs.filter((r) => r.s.trim().length > 0 && r.w > 0);
  if (textRuns.length < 20 || pageWidth <= 0) return null;
  const BINS = 100;
  const coverage = new Array<number>(BINS).fill(0);
  for (const r of textRuns) {
    const a = Math.max(0, Math.floor((r.x / pageWidth) * BINS));
    const b = Math.min(BINS - 1, Math.floor(((r.x + r.w) / pageWidth) * BINS));
    for (let i = a; i <= b; i++) coverage[i] += 1;
  }
  const total = textRuns.length;
  // Full-width titles may cross the gutter, so allow a few runs there.
  const limit = Math.max(2, total * 0.06);
  // Candidate gutters: (almost) empty bands in the middle 30–70% of the page (only titles,
  // headers or page numbers may cross them). The real gutter has text right next to it on
  // BOTH sides; this keeps a sparse right column (a chapter's last page) from being
  // mistaken for the gap.
  let best: { start: number; end: number; score: number } | null = null;
  let i = 30;
  while (i <= 70) {
    if (coverage[i] <= limit) {
      let j = i;
      while (j + 1 <= 70 && coverage[j + 1] <= limit) j++;
      const score = Math.min(coverage[i - 1] ?? 0, coverage[j + 1] ?? 0);
      if (!best || score > best.score || (score === best.score && j - i > best.end - best.start)) best = { start: i, end: j, score };
      i = j + 1;
    } else i++;
  }
  if (!best) return null;
  const gutterX = (((best.start + best.end + 1) / 2) * pageWidth) / BINS;
  // Both sides must carry real body text on many distinct baselines.
  const leftLines = new Set<number>();
  const rightLines = new Set<number>();
  for (const r of textRuns) {
    if (r.x + r.w <= gutterX) leftLines.add(Math.round(r.y));
    else if (r.x >= gutterX) rightLines.add(Math.round(r.y));
  }
  // The last page of a chapter may have only a few lines in the right column.
  if (Math.max(leftLines.size, rightLines.size) < 5 || Math.min(leftLines.size, rightLines.size) < 2) return null;
  // Baselines must be shared (side-by-side text), otherwise it is just an indented block.
  let shared = 0;
  for (const y of leftLines) if (rightLines.has(y)) shared++;
  if (shared < Math.max(2, Math.min(leftLines.size, rightLines.size) * 0.5)) return null;
  return gutterX;
}

/** Group runs into lines by baseline proximity, then join with gap-aware spacing. */
function groupLines(runs: Run[], column: number, blockLeft: number, blockRight: number): TextLine[] {
  const sorted = [...runs].sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: Run[][] = [];
  for (const r of sorted) {
    const g = groups[groups.length - 1];
    if (g) {
      const ref = g[0];
      const tol = Math.max(1.5, Math.min(ref.h, r.h) * 0.45);
      if (Math.abs(r.y - ref.y) <= tol) {
        g.push(r);
        continue;
      }
    }
    groups.push([r]);
  }
  const lines: TextLine[] = [];
  for (const g of groups) {
    g.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEnd = -Infinity;
    let prev: Run | null = null;
    for (const r of g) {
      if (prev) {
        const gap = r.x - prevEnd;
        const needSpace = gap > Math.max(prev.h, r.h) * 0.2;
        const hasSpace = /\s$/.test(text) || /^\s/.test(r.s);
        if (needSpace && !hasSpace) text += ' ';
      }
      text += r.s;
      prevEnd = Math.max(prevEnd, r.x + r.w);
      prev = r;
    }
    const clean = normalizeText(text).replace(/[ \t]+/g, ' ').trim();
    if (!clean) continue;
    const xs = g.filter((r) => r.s.trim()).map((r) => r.x);
    lines.push({
      text: clean,
      x: Math.min(...(xs.length ? xs : g.map((r) => r.x))),
      xEnd: prevEnd,
      y: median(g.map((r) => r.y)),
      fontSize: median(g.filter((r) => r.s.trim()).map((r) => r.h)) || g[0].h,
      column,
      blockLeft,
      blockRight,
    });
  }
  return lines;
}

/** Reconstruct ordered lines for one PDF page. */
export function buildPageLines(page: RawPage): TextLine[] {
  const runs: Run[] = page.runs
    .filter((r) => typeof r[0] === 'string' && r[0].length > 0)
    .map(([s, x, y, w, h]) => ({ s, x, y, w: Math.max(0, w), h: Math.max(0.1, Math.abs(h)) }));
  if (runs.length === 0) return [];

  const gutter = detectGutter(runs, page.width);
  if (gutter === null) {
    const left = Math.min(...runs.map((r) => r.x));
    const right = Math.max(...runs.map((r) => r.x + r.w));
    return groupLines(runs, 0, left, right);
  }

  const leftRuns: Run[] = [];
  const rightRuns: Run[] = [];
  const spanRuns: Run[] = [];
  for (const r of runs) {
    if (r.x + r.w <= gutter + 1) leftRuns.push(r);
    else if (r.x >= gutter - 1) rightRuns.push(r);
    else spanRuns.push(r);
  }
  const lb = leftRuns.length ? Math.min(...leftRuns.map((r) => r.x)) : 0;
  const rb = rightRuns.length ? Math.max(...rightRuns.map((r) => r.x + r.w)) : page.width;
  // Real column edges (not the gutter centre), so line-end measurements stay accurate.
  const leftEnd = leftRuns.length ? Math.max(...leftRuns.map((r) => r.x + r.w)) : gutter;
  const rightStart = rightRuns.length ? Math.min(...rightRuns.map((r) => r.x)) : gutter;
  const spanLines = groupLines(spanRuns, 0, lb, rb);
  const leftLines = groupLines(leftRuns, 0, lb, leftEnd);
  const rightLines = groupLines(rightRuns, 1, rightStart, rb);

  // A spanning line (title across both columns) splits the page into bands; inside each band
  // the left column is read before the right column.
  const out: TextLine[] = [];
  const bands = [...spanLines].sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
  let cursorY = -Infinity;
  const take = (arr: TextLine[], upTo: number) =>
    arr.filter((l) => (l.y ?? 0) > cursorY && (l.y ?? 0) <= upTo);
  for (const span of bands) {
    out.push(...take(leftLines, span.y ?? 0), ...take(rightLines, span.y ?? 0), span);
    cursorY = span.y ?? 0;
  }
  out.push(...take(leftLines, Infinity), ...take(rightLines, Infinity));
  return out;
}
