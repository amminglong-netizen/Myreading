/**
 * Text cleanup: removes running headers/footers and page numbers, then joins
 * hard-wrapped lines (including across page breaks) into real paragraphs.
 */
import type { PageText, Paragraph, TextLine } from '../types';
import { isHeadingLike } from '../chapters/patterns';
import { collapseSpaces, endsSentence, startsDialogue, startsLowercase } from './unicode';

const PAGE_NUMBER_RE =
  /^(?:[-–—~·•\s]*)(?:trang|page|p\.|tr\.)?\s*(?:\d{1,5}|[ivxlcdm]{1,7})(?:\s*(?:\/|of|trên|-)\s*\d{1,5})?(?:[-–—~·•\s]*)$/i;

export function isPageNumberLine(text: string): boolean {
  return PAGE_NUMBER_RE.test(text.trim());
}

function headerKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/[\s\-–—_.·•|]+/g, ' ')
    .trim();
}

const EDGE_LINES = 2;

/**
 * Removes running headers/footers. A line in the top/bottom two lines of a page is a header/footer when:
 *  - it is a page number, or
 *  - its digit-masked form repeats on many pages (global running header, e.g. book title), or
 *  - its exact form repeats on most pages of a contiguous span (running chapter header).
 * Chapter-heading-looking lines are compared by exact text and their first occurrence is kept.
 */
export function stripHeadersFooters(pages: PageText[]): PageText[] {
  const textPages = pages.filter((p) => p.lines.length > 0);
  const n = textPages.length;

  type Cand = { pageIdx: number; lineIdx: number; key: string; exact: string; heading: boolean };
  const cands: Cand[] = [];
  textPages.forEach((p, pageIdx) => {
    const len = p.lines.length;
    const idxs = new Set<number>();
    for (let i = 0; i < Math.min(EDGE_LINES, len); i++) idxs.add(i);
    for (let i = Math.max(0, len - EDGE_LINES); i < len; i++) idxs.add(i);
    for (const lineIdx of idxs) {
      const text = p.lines[lineIdx].text;
      const heading = isHeadingLike(text);
      cands.push({ pageIdx, lineIdx, key: headerKey(text), exact: collapseSpaces(text).toLowerCase(), heading, });
    }
  });

  const remove = new Set<string>(); // `${pageIdx}:${lineIdx}`
  const mark = (c: Cand) => remove.add(`${c.pageIdx}:${c.lineIdx}`);

  // 1. Page numbers at the edges.
  for (const c of cands) if (isPageNumberLine(textPages[c.pageIdx].lines[c.lineIdx].text)) mark(c);

  // 2. Global repetition (digit-masked) for non-heading lines.
  if (n >= 3) {
    const pagesByKey = new Map<string, Set<number>>();
    for (const c of cands) {
      if (c.heading || c.key.length === 0) continue;
      if (!pagesByKey.has(c.key)) pagesByKey.set(c.key, new Set());
      pagesByKey.get(c.key)!.add(c.pageIdx);
    }
    const threshold = Math.max(3, Math.ceil(n * 0.2));
    for (const c of cands) {
      if (c.heading) continue;
      const set = pagesByKey.get(c.key);
      if (set && set.size >= threshold) mark(c);
    }
  }

  // 3. Local repetition (exact text) — running chapter headers. Keep the first occurrence of headings.
  const occurrences = new Map<string, Cand[]>();
  for (const c of cands) {
    if (c.exact.length === 0) continue;
    if (!occurrences.has(c.exact)) occurrences.set(c.exact, []);
    occurrences.get(c.exact)!.push(c);
  }
  for (const [exact, list] of occurrences) {
    if (exact.length < 4) continue;
    const pagesSet = new Set(list.map((c) => c.pageIdx));
    if (pagesSet.size < 3) continue;
    const first = Math.min(...pagesSet);
    const last = Math.max(...pagesSet);
    const span = last - first + 1;
    if (pagesSet.size / span < 0.6) continue;
    const sorted = [...list].sort((a, b) => a.pageIdx - b.pageIdx || a.lineIdx - b.lineIdx);
    sorted.forEach((c, i) => {
      if (c.heading && i === 0) return; // the real heading
      mark(c);
    });
  }

  return pages.map((p) => {
    const pageIdx = textPages.indexOf(p);
    if (pageIdx < 0) return p;
    return { ...p, lines: p.lines.filter((_l, lineIdx) => !remove.has(`${pageIdx}:${lineIdx}`)) };
  });
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
}

const CJK = /[぀-ヿ㐀-鿿豈-﫿＀-￯]/;

/** Joins two fragments of the same paragraph, repairing hyphenation. */
export function joinFragments(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  // English soft hyphenation "exam-" + "ple" -> "example". Keep real dashes ("—", " - ").
  if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
  if (CJK.test(a.slice(-1)) && CJK.test(b.charAt(0))) return a + b;
  return a + ' ' + b;
}

interface Stats {
  hasGeometry: boolean;
  lineGap: number;
  fontSize: number;
  maxLen: number;
  /** Typical text block bounds per column, used for sparse pages (e.g. a chapter's last page). */
  blocks: Map<number, { left: number; right: number }>;
}

function computeStats(pages: PageText[]): Stats {
  const gaps: number[] = [];
  const sizes: number[] = [];
  const lens: number[] = [];
  const lefts = new Map<number, number[]>();
  const rights = new Map<number, number[]>();
  let geo = 0;
  let total = 0;
  for (const p of pages) {
    for (let i = 0; i < p.lines.length; i++) {
      const l = p.lines[i];
      total++;
      lens.push(l.text.length);
      if (l.y !== undefined && l.fontSize) {
        geo++;
        sizes.push(l.fontSize);
        const prev = p.lines[i - 1];
        if (prev && prev.y !== undefined && prev.column === l.column) {
          const g = l.y - prev.y;
          if (g > 0 && g < l.fontSize * 3) gaps.push(g);
        }
      }
    }
    if (p.lines.length >= 6) {
      for (const l of p.lines) {
        if (l.blockLeft === undefined || l.blockRight === undefined) continue;
        const c = l.column ?? 0;
        if (!lefts.has(c)) {
          lefts.set(c, []);
          rights.set(c, []);
        }
        lefts.get(c)!.push(l.blockLeft);
        rights.get(c)!.push(l.blockRight);
      }
    }
  }
  const blocks = new Map<number, { left: number; right: number }>();
  for (const [c, ls] of lefts) blocks.set(c, { left: median(ls), right: median(rights.get(c)!) });
  return {
    hasGeometry: total > 0 && geo / total > 0.8,
    lineGap: median(gaps) || 14,
    fontSize: median(sizes) || 12,
    maxLen: quantile(lens, 0.9) || 80,
    blocks,
  };
}

/** Uses typical block bounds when a page is too sparse to know its own margins. */
function normalizeBlocks(pages: PageText[], st: Stats): PageText[] {
  if (!st.hasGeometry || st.blocks.size === 0) return pages;
  return pages.map((p) => {
    if (p.lines.length >= 6) return p;
    return {
      ...p,
      lines: p.lines.map((l) => {
        const b = st.blocks.get(l.column ?? 0);
        if (!b || l.blockRight === undefined) return l;
        return { ...l, blockLeft: Math.min(l.blockLeft ?? b.left, b.left), blockRight: Math.max(l.blockRight, b.right) };
      }),
    };
  });
}

function isShortLine(l: TextLine, st: Stats): boolean {
  if (st.hasGeometry && l.xEnd !== undefined && l.blockRight !== undefined && l.blockLeft !== undefined) {
    const width = l.blockRight - l.blockLeft;
    const fs = l.fontSize ?? st.fontSize;
    return l.blockRight - l.xEnd > Math.max(fs * 3, width * 0.12);
  }
  return l.text.length < st.maxLen * 0.72;
}

/**
 * True when `prev` stops early enough that the first word of `next` would have fit on it —
 * i.e. the line break is a real paragraph end, not a wrap. Robust for ragged-right text.
 */
function endedEarly(prev: TextLine, next: TextLine, st: Stats): boolean {
  if (prev.xEnd === undefined || prev.x === undefined || prev.blockRight === undefined) return false;
  const remaining = prev.blockRight - prev.xEnd;
  const fs = prev.fontSize ?? st.fontSize;
  const spaceW = fs * 0.28;
  // Average glyph width measured on letters only (spaces are narrow and would bias it down).
  const spaces = (prev.text.match(/\s/g) ?? []).length;
  const letters = Math.max(1, prev.text.length - spaces);
  const letterW = Math.max(fs * 0.35, (prev.xEnd - prev.x - spaces * spaceW) / letters);
  const firstWord = CJK.test(next.text.charAt(0)) ? next.text.charAt(0) : next.text.trimStart().split(/\s+/)[0] ?? '';
  const wide = (firstWord.match(/[…—–mwMW]/g) ?? []).length; // glyphs wider than average
  const needed = (firstWord.length + wide * 0.6) * letterW + spaceW;
  // Conservative margin: a wrap is only treated as a paragraph end when the next word
  // clearly would have fitted. Indentation / spacing catch the remaining paragraph ends.
  return remaining > needed * 1.2 + fs * 0.4;
}

function isIndented(l: TextLine, st: Stats): boolean {
  if (!st.hasGeometry || l.x === undefined || l.blockLeft === undefined) return false;
  const fs = l.fontSize ?? st.fontSize;
  return l.x - l.blockLeft > fs * 0.9;
}

function isCentered(l: TextLine): boolean {
  if (l.x === undefined || l.xEnd === undefined || l.blockLeft === undefined || l.blockRight === undefined) return false;
  const left = l.x - l.blockLeft;
  const right = l.blockRight - l.xEnd;
  const width = l.blockRight - l.blockLeft;
  return left > width * 0.1 && right > width * 0.1 && Math.abs(left - right) < width * 0.08;
}

interface FlatLine extends TextLine {
  page: number;
  /** true when this line is the first line on its page. */
  pageStart: boolean;
}

/**
 * Converts cleaned page lines into paragraphs. Works with geometry (PDF text layer)
 * or without it (TXT, OCR), falling back to line-length heuristics.
 */
export function assembleParagraphs(pages: PageText[]): Paragraph[] {
  const st = computeStats(pages);
  const flat: FlatLine[] = [];
  for (const p of normalizeBlocks(pages, st)) {
    p.lines.forEach((l, i) => flat.push({ ...l, page: p.page, pageStart: i === 0 }));
  }

  const paragraphs: Paragraph[] = [];
  let current: { text: string; page: number; lines: number; lastShort: boolean; alone: boolean; explicit: boolean } | null = null;

  const flush = () => {
    if (!current) return;
    const text = collapseSpaces(current.text);
    if (text) {
      paragraphs.push({
        text,
        page: current.page,
        heading: current.explicit || undefined,
        standalone: current.lines === 1 && (current.lastShort || current.alone) ? true : undefined,
      });
    }
    current = null;
  };

  for (let i = 0; i < flat.length; i++) {
    const line = flat[i];
    const text = line.text.trim();
    if (!text) {
      flush(); // explicit blank line (TXT) = paragraph break
      continue;
    }
    const prev = i > 0 ? flat[i - 1] : null;
    const short = isShortLine(line, st);
    const headingLike = line.heading === true || ((short || !st.hasGeometry) && text.length <= 120 && isHeadingLike(text));
    const biggerFont =
      st.hasGeometry && line.fontSize !== undefined && line.fontSize > st.fontSize * 1.2;

    let breakBefore = current === null;
    if (!breakBefore && current && prev) {
      const prevText = prev.text.trim();
      if (current.alone || headingLike || line.heading || prev.heading) breakBefore = true;
      else if (startsDialogue(text)) breakBefore = true;
      else if (st.hasGeometry && prev.fontSize && line.fontSize && Math.abs(prev.fontSize - line.fontSize) > st.fontSize * 0.18)
        breakBefore = true;
      else if (line.page !== prev.page || line.column !== prev.column) {
        // Continuation across a page or column break.
        if (st.hasGeometry) {
          breakBefore = current.alone || endedEarly(prev, line, st) || isIndented(line, st);
        } else {
          breakBefore = current.lastShort && !(startsLowercase(text) && !endsSentence(prevText));
        }
      } else if (st.hasGeometry && prev.y !== undefined && line.y !== undefined) {
        const gap = line.y - prev.y;
        if (gap > st.lineGap * 1.5) breakBefore = true;
        else if (endedEarly(prev, line, st)) breakBefore = true;
        else if (isIndented(line, st)) breakBefore = true;
        else if (isCentered(line) && short) breakBefore = true;
      } else {
        // No geometry: rely on the previous line ending early.
        breakBefore = current.lastShort;
      }
    }

    if (breakBefore) {
      flush();
      current = {
        text,
        page: line.page,
        lines: 1,
        lastShort: short,
        alone: headingLike || (biggerFont && short),
        explicit: line.heading === true,
      };
    } else if (current) {
      current.text = joinFragments(current.text, text);
      current.lines += 1;
      current.lastShort = short;
    }
    // Headings always stand alone.
    if (current && current.alone) {
      current.lastShort = true;
    }
  }
  flush();
  return paragraphs;
}

/** Splits plain text (TXT, OCR output) into geometry-less lines for the paragraph assembler. */
export function textToLines(text: string): TextLine[] {
  return text.split('\n').map((t) => ({ text: t.replace(/[ \t]+$/g, '') }));
}
