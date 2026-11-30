import type { PageText, Paragraph } from '../types';
import { decodeText } from './decode';
import { normalizeText, collapseSpaces } from '../text/unicode';
import { assembleParagraphs, textToLines } from '../text/cleanup';
import type { ExtractedDocument } from './epub';

/**
 * Plain-text novels come in three shapes:
 *  - one paragraph per line (long lines)            → each non-empty line is a paragraph
 *  - paragraphs separated by blank lines, hard-wrapped → join lines inside blocks
 *  - hard-wrapped without blank lines                → geometry-less paragraph heuristics
 */
export function txtToParagraphs(text: string): Paragraph[] {
  const normalized = normalizeText(text);
  const lines = normalized.split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return [];
  const lens = nonEmpty.map((l) => l.trim().length).sort((a, b) => a - b);
  const medianLen = lens[lens.length >> 1];
  const blankRatio = (lines.length - nonEmpty.length) / Math.max(1, lines.length);

  if (medianLen > 120 || blankRatio > 0.3) {
    // Blank-line separated blocks, or one paragraph per (long) line.
    const paragraphs: Paragraph[] = [];
    let block: string[] = [];
    const flush = () => {
      if (!block.length) return;
      const page: PageText = { page: 1, lines: block.map((t) => ({ text: t })), source: 'text' };
      const joined = medianLen > 120 ? block.map((t) => ({ text: collapseSpaces(t), standalone: block.length === 1 })) : null;
      if (joined) paragraphs.push(...joined.filter((p) => p.text));
      else paragraphs.push(...assembleParagraphs([page]).map((p) => ({ ...p, page: undefined })));
      block = [];
    };
    for (const l of lines) {
      if (l.trim()) block.push(l.trim());
      else flush();
    }
    flush();
    // Short single lines are standalone (headings) in this layout.
    return paragraphs.map((p) => ({ ...p, standalone: p.standalone || p.text.length < 80 || undefined }));
  }
  return assembleParagraphs([{ page: 1, lines: textToLines(normalized), source: 'text' }]).map((p) => ({
    ...p,
    page: undefined,
  }));
}

export function extractTxt(data: Uint8Array, fileName: string): ExtractedDocument {
  const { text, encoding, lossy } = decodeText(data);
  const warnings: string[] = [];
  if (lossy) {
    warnings.push(
      `Tệp không phải UTF-8 (đã đọc theo ${encoding}). Nếu thấy lỗi dấu tiếng Việt, hãy lưu lại tệp dưới dạng UTF-8 rồi nhập lại.`,
    );
  }
  return {
    title: fileName.replace(/\.[^.]+$/, ''),
    author: null,
    paragraphs: txtToParagraphs(text),
    outline: [],
    pageCount: null,
    warnings,
  };
}
