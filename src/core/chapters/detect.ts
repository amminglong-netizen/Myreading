/**
 * Chapter Detection Engine.
 *
 * Priority of boundary sources:
 *  1. Document outline (PDF bookmarks / EPUB navigation) when it maps to ≥2 distinct positions.
 *  2. Heading patterns ("Chương 1", "Chapter 1", "第1章", "Quyển 1 – Chương 1", "Hồi 1", ...).
 *  3. Explicit source headings (EPUB <h1-3>, DOCX Heading styles).
 *  4. Bare increasing numbers on their own line ("1", "2", "3"...).
 *  5. Automatic split into ~even parts at paragraph boundaries (flagged so the user can edit).
 *
 * Content is never dropped: text before the first chapter becomes a front-matter chapter,
 * and table-of-contents runs are kept inside that front matter rather than becoming chapters.
 */
import type { DetectedChapter, DetectionResult, DetectionWarning, OutlineEntry, Paragraph } from '../types';
import { parseBareNumberHeading, parseHeading, type ParsedHeading } from './patterns';
import { endsSentence, startsDialogue, foldForSearch } from '../text/unicode';

export interface DetectOptions {
  outline?: OutlineEntry[];
  /** Target size of auto-split parts (characters). */
  autoSplitChars?: number;
  /** Label used for automatic parts. */
  partLabel?: string;
  frontMatterLabel?: string;
}

interface Boundary {
  index: number; // paragraph index of the heading
  heading: ParsedHeading | null;
  title: string;
  /** Number of paragraphs consumed by the heading (1, or 2 when a name line is merged). */
  consumed: number;
  origin: DetectedChapter['origin'];
  volume: string | null;
}

const DEFAULT_SPLIT = 8000;

function charsBetween(paragraphs: Paragraph[], from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) n += paragraphs[i].text.length;
  return n;
}

function looksLikeTitleLine(p: Paragraph | undefined): boolean {
  if (!p) return false;
  const t = p.text.trim();
  if (t.length === 0 || t.length > 60) return false;
  if (!p.standalone) return false;
  if (startsDialogue(t)) return false;
  if (endsSentence(t) && !/[!?]$/.test(t)) return false;
  if (parseHeading(t)) return false;
  return true;
}

function headingTitle(h: ParsedHeading, mergedName: string | null): string {
  if (mergedName) return `${h.label.replace(/[\s:：.\-–—]+$/, '')}: ${mergedName}`;
  return h.label;
}

function fromPatterns(paragraphs: Paragraph[], warnings: DetectionWarning[]): Boundary[] {
  type Cand = { index: number; h: ParsedHeading };
  const cands: Cand[] = [];
  paragraphs.forEach((p, index) => {
    const t = p.text;
    if (t.length > 150) return;
    // Require the heading to stand on its own line(s); explicit headings always qualify.
    if (!p.standalone && !p.heading && t.length > 40) return;
    const h = parseHeading(t);
    if (h) cands.push({ index, h });
  });
  if (cands.filter((c) => c.h.kind !== 'volume').length < 2) return [];

  // Remove table-of-contents runs: ≥3 consecutive headings with (almost) no text between them.
  const keep = new Array(cands.length).fill(true);
  let runStart = 0;
  for (let i = 1; i <= cands.length; i++) {
    const tight = i < cands.length && charsBetween(paragraphs, cands[i - 1].index + 1, cands[i].index) < 60;
    if (!tight) {
      const runLen = i - runStart;
      if (runLen >= 3) {
        // The last heading of a run owns the text after it: it is a real chapter unless the same
        // chapter appears again later (then it was just the last line of the table of contents).
        const lastIdx = i - 1;
        const followingChars = charsBetween(
          paragraphs,
          cands[lastIdx].index + 1,
          i < cands.length ? cands[i].index : paragraphs.length,
        );
        const sameChapter = (a: ParsedHeading, b: ParsedHeading) =>
          a.kind === b.kind &&
          (a.number !== null && b.number !== null ? a.number === b.number : a.label.toLowerCase() === b.label.toLowerCase());
        const lastIsReal =
          followingChars > 200 && !cands.slice(i).some((c) => sameChapter(c.h, cands[lastIdx].h));
        let dropped = 0;
        for (let k = runStart; k <= lastIdx; k++) {
          if (k === lastIdx && lastIsReal) continue;
          keep[k] = false;
          dropped++;
        }
        if (dropped) warnings.push({ code: 'toc-skipped', message: `Bỏ qua ${dropped} dòng mục lục có sẵn trong tệp (giữ trong phần mở đầu).` });
      }
      runStart = i;
    }
  }
  let filtered = cands.filter((_c, i) => keep[i]);

  // Drop immediate duplicates (running header repeated right after the real heading).
  filtered = filtered.filter((c, i) => {
    const prev = filtered[i - 1];
    if (!prev) return true;
    return !(
      prev.h.label.toLowerCase() === c.h.label.toLowerCase() &&
      charsBetween(paragraphs, prev.index + 1, c.index) < 30
    );
  });

  const boundaries: Boundary[] = [];
  let volume: string | null = null;
  for (let i = 0; i < filtered.length; i++) {
    const { index, h } = filtered[i];
    if (h.kind === 'volume') {
      volume = h.label;
      const nextIndex = filtered[i + 1]?.index ?? paragraphs.length;
      // A volume heading followed directly by a chapter just labels the following chapters.
      if (charsBetween(paragraphs, index + 1, nextIndex) < 200) {
        // consumed = -1 marks "label the next chapter" instead of starting a chapter.
        boundaries.push({ index, heading: h, title: h.label, consumed: -1, origin: 'heading', volume });
        continue;
      }
      boundaries.push({ index, heading: h, title: h.label, consumed: 1, origin: 'heading', volume });
      continue;
    }
    let consumed = 1;
    let mergedName: string | null = null;
    if (!h.name && looksLikeTitleLine(paragraphs[index + 1]) && filtered[i + 1]?.index !== index + 1) {
      mergedName = paragraphs[index + 1].text.trim();
      consumed = 2;
    }
    boundaries.push({
      index,
      heading: mergedName ? { ...h, name: mergedName } : h,
      title: headingTitle(h, mergedName),
      consumed,
      origin: 'heading',
      volume: h.volume ?? volume,
    });
  }
  return boundaries;
}

function fromExplicitHeadings(paragraphs: Paragraph[]): Boundary[] {
  const b: Boundary[] = [];
  paragraphs.forEach((p, index) => {
    if (p.heading && p.text.length <= 200) {
      b.push({ index, heading: parseHeading(p.text), title: p.text, consumed: 1, origin: 'heading', volume: null });
    }
  });
  return b.length >= 2 ? b : [];
}

function fromBareNumbers(paragraphs: Paragraph[]): Boundary[] {
  const cands: { index: number; n: number }[] = [];
  paragraphs.forEach((p, index) => {
    if (!p.standalone) return;
    const n = parseBareNumberHeading(p.text);
    if (n !== null) cands.push({ index, n });
  });
  // Longest chain of consecutive numbers starting at 0/1.
  const chain: { index: number; n: number }[] = [];
  for (const c of cands) {
    const last = chain[chain.length - 1];
    if (!last) {
      if (c.n <= 1) chain.push(c);
    } else if (c.n === last.n + 1) chain.push(c);
  }
  if (chain.length < 3) return [];
  return chain.map((c) => ({
    index: c.index,
    heading: { kind: 'chapter', number: c.n, name: null, volume: null, label: String(c.n) },
    title: `Chương ${c.n}`,
    consumed: 1,
    origin: 'numeric' as const,
    volume: null,
  }));
}

function normalizeTitleForMatch(s: string): string {
  return foldForSearch(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function fromOutline(paragraphs: Paragraph[], outline: OutlineEntry[]): Boundary[] {
  if (outline.length < 2) return [];
  // Prefer the outline level that has the most entries (usually chapters, not parts).
  const byDepth = new Map<number, OutlineEntry[]>();
  for (const e of outline) {
    if (!byDepth.has(e.depth)) byDepth.set(e.depth, []);
    byDepth.get(e.depth)!.push(e);
  }
  let entries = outline;
  if (byDepth.size > 1) {
    const best = [...byDepth.values()].sort((a, b) => b.length - a.length)[0];
    if (best.length >= 2) entries = best;
  }
  const seen = new Set<number>();
  const result: Boundary[] = [];
  for (const e of entries) {
    let idx = e.paragraphIndex ?? -1;
    if (idx < 0 && e.page !== undefined) {
      const first = paragraphs.findIndex((p) => (p.page ?? 0) >= e.page!);
      if (first < 0) continue;
      idx = first;
      const target = normalizeTitleForMatch(e.title);
      for (let k = first; k < Math.min(paragraphs.length, first + 12); k++) {
        if ((paragraphs[k].page ?? 0) > e.page! + 1) break;
        const t = normalizeTitleForMatch(paragraphs[k].text);
        if (t && target && (t === target || (t.length < 150 && (t.startsWith(target) || target.startsWith(t))))) {
          idx = k;
          break;
        }
      }
    }
    if (idx < 0 || idx >= paragraphs.length || seen.has(idx)) continue;
    seen.add(idx);
    const matches =
      normalizeTitleForMatch(paragraphs[idx].text) === normalizeTitleForMatch(e.title) ||
      (paragraphs[idx].text.length < 150 && normalizeTitleForMatch(paragraphs[idx].text).startsWith(normalizeTitleForMatch(e.title)));
    result.push({
      index: idx,
      heading: parseHeading(e.title),
      title: e.title.trim(),
      consumed: matches ? 1 : 0,
      origin: 'outline',
      volume: null,
    });
  }
  result.sort((a, b) => a.index - b.index);
  return result.length >= 2 ? result : [];
}

function autoSplit(paragraphs: Paragraph[], target: number, label: string): DetectedChapter[] {
  const chapters: DetectedChapter[] = [];
  let buf: string[] = [];
  let size = 0;
  let startPage: number | null = null;
  const push = () => {
    if (!buf.length) return;
    const n = chapters.length + 1;
    chapters.push({ number: n, title: `${label} ${n}`, name: null, volume: null, paragraphs: buf, startPage, origin: 'auto-split' });
    buf = [];
    size = 0;
    startPage = null;
  };
  for (const p of paragraphs) {
    if (startPage === null) startPage = p.page ?? null;
    buf.push(p.text);
    size += p.text.length;
    if (size >= target) push();
  }
  push();
  return chapters;
}

function numberWarnings(chapters: DetectedChapter[], warnings: DetectionWarning[]) {
  let prev: DetectedChapter | null = null;
  chapters.forEach((c, i) => {
    if (c.paragraphs.length === 0) {
      warnings.push({ code: 'empty-chapter', message: `"${c.title}" không có nội dung.`, chapterIndex: i });
    }
    if (c.number === null || c.origin === 'front-matter') return;
    if (prev && prev.number !== null && prev.volume === c.volume) {
      if (c.number === prev.number) {
        warnings.push({ code: 'number-duplicate', message: `Số chương ${c.number} xuất hiện hai lần liền nhau.`, chapterIndex: i });
      } else if (c.number !== prev.number + 1 && c.number > 1) {
        warnings.push({ code: 'number-gap', message: `Có thể thiếu chương giữa "${prev.title}" và "${c.title}".`, chapterIndex: i });
      }
    }
    prev = c;
  });
}

export function detectChapters(paragraphs: Paragraph[], options: DetectOptions = {}): DetectionResult {
  const warnings: DetectionWarning[] = [];
  const partLabel = options.partLabel ?? 'Phần';
  const frontLabel = options.frontMatterLabel ?? 'Mở đầu';
  if (paragraphs.length === 0) return { chapters: [], warnings };

  let boundaries = options.outline ? fromOutline(paragraphs, options.outline) : [];
  if (boundaries.length === 0) boundaries = fromPatterns(paragraphs, warnings);
  if (boundaries.length === 0) boundaries = fromExplicitHeadings(paragraphs);
  if (boundaries.length === 0) boundaries = fromBareNumbers(paragraphs);

  if (boundaries.length === 0) {
    const total = charsBetween(paragraphs, 0, paragraphs.length);
    const target = options.autoSplitChars ?? DEFAULT_SPLIT;
    if (total <= target * 1.5) {
      return {
        chapters: [{ number: null, title: frontLabel === 'Mở đầu' ? 'Toàn văn' : frontLabel, name: null, volume: null, paragraphs: paragraphs.map((p) => p.text), startPage: paragraphs[0].page ?? null, origin: 'single' }],
        warnings: [{ code: 'no-headings', message: 'Không tìm thấy tiêu đề chương — toàn bộ nội dung được xếp vào một chương.' }],
      };
    }
    warnings.push({ code: 'no-headings', message: 'Không tìm thấy tiêu đề chương rõ ràng.' });
    warnings.push({ code: 'auto-split', message: `Nội dung được tự động chia thành các "${partLabel}" khoảng ${target.toLocaleString('vi-VN')} ký tự. Bạn có thể chỉnh lại trong mục Chỉnh sửa chương.` });
    return { chapters: autoSplit(paragraphs, target, partLabel), warnings };
  }

  const chapters: DetectedChapter[] = [];
  const first = boundaries[0].index;
  if (first > 0) {
    chapters.push({
      number: null,
      title: frontLabel,
      name: null,
      volume: null,
      paragraphs: paragraphs.slice(0, first).map((p) => p.text),
      startPage: paragraphs[0].page ?? null,
      origin: 'front-matter',
    });
  }

  let pendingVolume: string | null = null;
  let pendingParas: string[] = [];
  for (let i = 0; i < boundaries.length; i++) {
    const b = boundaries[i];
    const end = boundaries[i + 1]?.index ?? paragraphs.length;
    if (b.consumed === -1) {
      // Volume label merged into the next chapter; keep any text between them.
      pendingVolume = b.title;
      // Short text between the volume heading and the first chapter (e.g. a subtitle) is kept
      // at the start of that chapter.
      pendingParas = paragraphs.slice(b.index + 1, end).map((p) => p.text);
      continue;
    }
    const bodyStart = Math.min(end, b.index + Math.max(0, b.consumed));
    const volume = b.volume ?? pendingVolume;
    const title = pendingVolume && b.heading?.kind === 'chapter' && !b.heading.volume ? `${pendingVolume} – ${b.title}` : b.title;
    chapters.push({
      number: b.heading?.number ?? null,
      title,
      name: b.heading?.name ?? null,
      volume,
      paragraphs: [...pendingParas, ...paragraphs.slice(bodyStart, end).map((p) => p.text)],
      startPage: paragraphs[b.index].page ?? null,
      origin: b.origin,
    });
    pendingVolume = null;
    pendingParas = [];
  }
  if (pendingVolume !== null) {
    // Trailing volume heading with no chapter after it: keep it (and its text) as its own chapter.
    chapters.push({ number: null, title: pendingVolume, name: null, volume: pendingVolume, paragraphs: pendingParas, startPage: null, origin: 'heading' });
  }
  numberWarnings(chapters, warnings);
  return { chapters, warnings };
}
