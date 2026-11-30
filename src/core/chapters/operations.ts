/**
 * Pure chapter-editing operations. They never lose text: merging keeps the
 * second chapter's heading as a paragraph, and "remove boundary" folds content
 * into the previous chapter. Each op returns a paragraph remap so bookmarks and
 * reading progress can follow the text they point at.
 */

export interface EditableChapter {
  id: string;
  title: string;
  number: number | null;
  name: string | null;
  volume: string | null;
  paragraphs: string[];
}

/** Maps an old (chapterId, paragraph) to the new location. */
export interface Remap {
  fromChapterId: string;
  toChapterId: string;
  /** Added to paragraph indices (paragraph >= fromParagraph). */
  shift: number;
  /** Only paragraphs >= this index are moved (split). */
  fromParagraph: number;
  /** Title (-1) maps to this paragraph in the target. */
  titleTo: number;
}

export function mergeChapters(a: EditableChapter, b: EditableChapter): { merged: EditableChapter; remap: Remap } {
  const shift = a.paragraphs.length + 1;
  return {
    merged: { ...a, paragraphs: [...a.paragraphs, b.title, ...b.paragraphs] },
    remap: { fromChapterId: b.id, toChapterId: a.id, shift, fromParagraph: 0, titleTo: a.paragraphs.length },
  };
}

export interface SplitResult {
  first: EditableChapter;
  second: EditableChapter;
  remap: Remap;
}

/**
 * Splits `c` before paragraph `at`. If `title` is empty and paragraph `at` is short,
 * that paragraph becomes the new chapter's title (it is the heading the detector missed).
 */
export function splitChapter(c: EditableChapter, at: number, newId: string, title?: string): SplitResult {
  if (at <= 0 || at >= c.paragraphs.length) {
    throw new Error('Vị trí tách phải nằm giữa chương.');
  }
  let bodyStart = at;
  let secondTitle = (title ?? '').trim();
  if (!secondTitle) {
    const candidate = c.paragraphs[at].trim();
    if (candidate.length > 0 && candidate.length <= 100) {
      secondTitle = candidate;
      bodyStart = at + 1;
    } else {
      secondTitle = `${c.title} (tiếp)`;
    }
  }
  const first: EditableChapter = { ...c, paragraphs: c.paragraphs.slice(0, at) };
  const second: EditableChapter = {
    id: newId,
    title: secondTitle,
    number: null,
    name: null,
    volume: c.volume,
    paragraphs: c.paragraphs.slice(bodyStart),
  };
  return {
    first,
    second,
    remap: { fromChapterId: c.id, toChapterId: newId, shift: -bodyStart, fromParagraph: at, titleTo: -1 },
  };
}

export function applyRemap(
  pos: { chapterId: string; paragraph: number; offset: number },
  remap: Remap,
): { chapterId: string; paragraph: number; offset: number } {
  if (pos.chapterId !== remap.fromChapterId) return pos;
  if (pos.paragraph === -1 && remap.fromParagraph === 0) {
    return { chapterId: remap.toChapterId, paragraph: remap.titleTo, offset: 0 };
  }
  if (pos.paragraph < remap.fromParagraph) return pos;
  const p = Math.max(-1, pos.paragraph + remap.shift);
  return { chapterId: remap.toChapterId, paragraph: p, offset: p === -1 ? 0 : pos.offset };
}
