/**
 * Shared domain types for Novel Reader.
 * Everything in src/core is pure TypeScript (no React Native imports) so it can
 * be unit-tested in Node and reused by every engine.
 */

export type SourceFormat = 'pdf' | 'epub' | 'txt' | 'docx' | 'web';

/** A single text line reconstructed from a document page. Geometry is optional (TXT/OCR have none). */
export interface TextLine {
  text: string;
  /** Left x of the line in page units. */
  x?: number;
  /** Right edge x of the line. */
  xEnd?: number;
  /** Baseline y measured from the TOP of the page (grows downward). */
  y?: number;
  /** Dominant font size of the line. */
  fontSize?: number;
  /** Column index (0 = full width / left, 1 = right column). */
  column?: number;
  /** Width of the column/text block this line belongs to. */
  blockLeft?: number;
  blockRight?: number;
  /** True when the source explicitly marks this line as a heading (EPUB <h1>, DOCX Heading style). */
  heading?: boolean;
}

export interface PageText {
  /** 1-based page number in the source document. */
  page: number;
  lines: TextLine[];
  /** Where the text came from. */
  source: 'text' | 'ocr' | 'none';
  /** OCR mean confidence 0–100 (OCR pages only). */
  confidence?: number;
}

/** A paragraph after cleanup — the atomic unit of the reader. */
export interface Paragraph {
  text: string;
  /** Source page where the paragraph starts (PDF), if known. */
  page?: number;
  /** Explicit heading hint from the source format. */
  heading?: boolean;
  /** The paragraph is a standalone short line (break before and after) – helps heading detection. */
  standalone?: boolean;
  /** Anchor ids that point at this paragraph (EPUB fragments). */
  anchors?: string[];
}

export interface DetectedChapter {
  /** Parsed chapter number when the heading contains one. */
  number: number | null;
  /** Full display title, e.g. "Chương 1: Tiên Lộ". */
  title: string;
  /** Chapter name without the "Chương N" prefix, e.g. "Tiên Lộ". */
  name: string | null;
  /** Volume label, e.g. "Quyển 1". */
  volume: string | null;
  paragraphs: string[];
  startPage: number | null;
  /** How this chapter boundary was found. */
  origin: 'heading' | 'outline' | 'toc' | 'numeric' | 'auto-split' | 'front-matter' | 'single';
}

export interface DetectionWarning {
  code:
    | 'no-headings'
    | 'auto-split'
    | 'number-gap'
    | 'number-duplicate'
    | 'toc-skipped'
    | 'legacy-encoding'
    | 'empty-chapter';
  message: string;
  chapterIndex?: number;
}

export interface DetectionResult {
  chapters: DetectedChapter[];
  warnings: DetectionWarning[];
}

/** Outline (PDF bookmarks / EPUB nav) entry mapped onto paragraphs. */
export interface OutlineEntry {
  title: string;
  /** 1-based page for PDF outlines. */
  page?: number;
  /** Paragraph index (for EPUB/DOCX where we know exact position). */
  paragraphIndex?: number;
  depth: number;
}

/** Position inside a book — independent from the display mode. */
export interface ReadingAnchor {
  chapterId: string;
  chapterIndex: number;
  /** Paragraph index inside the chapter (-1 = chapter title block, 0.. = body paragraphs). */
  paragraph: number;
  /** Character offset inside the paragraph. */
  offset: number;
}
