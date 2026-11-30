/**
 * Processing pipeline shared by every format:
 *   pages/lines → header/footer removal → paragraph assembly → chapter detection.
 */
import type { DetectionResult, DetectionWarning, OutlineEntry, PageText, Paragraph } from './types';
import { assembleParagraphs, stripHeadersFooters } from './text/cleanup';
import { detectChapters, type DetectOptions } from './chapters/detect';
import { looksLikeLegacyVietnameseEncoding } from './text/unicode';

export interface PdfTextStats {
  totalPages: number;
  textPages: number;
  emptyPages: number;
  /** Pages without a text layer (candidates for OCR). */
  emptyPageNumbers: number[];
}

export function pdfTextStats(pages: PageText[]): PdfTextStats {
  const empty = pages.filter((p) => p.lines.every((l) => l.text.trim().length === 0));
  return {
    totalPages: pages.length,
    textPages: pages.length - empty.length,
    emptyPages: empty.length,
    emptyPageNumbers: empty.map((p) => p.page),
  };
}

/**
 * Decides whether a PDF is a scanned (image) document. A few empty pages (cover, blank
 * separators) are normal; a document is "scanned" when most pages have no text layer.
 */
export function isScannedPdf(stats: PdfTextStats): boolean {
  if (stats.totalPages === 0) return false;
  return stats.textPages === 0 || stats.emptyPages / stats.totalPages > 0.5;
}

export function pagesToParagraphs(pages: PageText[]): Paragraph[] {
  const ordered = [...pages].sort((a, b) => a.page - b.page);
  return assembleParagraphs(stripHeadersFooters(ordered));
}

export function processParagraphs(
  paragraphs: Paragraph[],
  options: DetectOptions & { outline?: OutlineEntry[] } = {},
): DetectionResult {
  const result = detectChapters(paragraphs, options);
  const sample = paragraphs
    .slice(0, 200)
    .map((p) => p.text)
    .join(' ');
  if (looksLikeLegacyVietnameseEncoding(sample)) {
    const w: DetectionWarning = {
      code: 'legacy-encoding',
      message:
        'Văn bản có vẻ dùng bảng mã tiếng Việt cũ (TCVN3/VNI) nên dấu bị sai. Hãy chuyển tệp sang Unicode hoặc dùng OCR.',
    };
    result.warnings.unshift(w);
  }
  return result;
}

export function processPdfPages(pages: PageText[], outline?: OutlineEntry[]): DetectionResult {
  return processParagraphs(pagesToParagraphs(pages), { outline });
}
