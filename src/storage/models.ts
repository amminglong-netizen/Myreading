import type { DetectionWarning, SourceFormat } from '../core/types';

export type BookStatus =
  | 'queued'
  | 'extracting'
  | 'needs_ocr'
  | 'ocr'
  | 'ocr_review'
  | 'detecting'
  | 'ready'
  | 'error';

export interface Book {
  id: string;
  title: string;
  author: string | null;
  format: SourceFormat;
  fileName: string;
  filePath: string;
  fileSize: number;
  fileHash: string | null;
  pageCount: number | null;
  coverPath: string | null;
  status: BookStatus;
  statusDetail: string | null;
  error: string | null;
  warnings: DetectionWarning[];
  chapterCount: number;
  totalChars: number;
  favorite: boolean;
  finished: boolean;
  createdAt: number;
  updatedAt: number;
  lastReadAt: number | null;
  /** Joined from progress. */
  percent: number;
}

export interface ChapterMeta {
  id: string;
  bookId: string;
  idx: number;
  number: number | null;
  title: string;
  name: string | null;
  volume: string | null;
  paragraphCount: number;
  charCount: number;
  charStart: number;
  startPage: number | null;
  origin: string | null;
  readAt: number | null;
}

export interface Chapter extends ChapterMeta {
  paragraphs: string[];
}

export interface Progress {
  bookId: string;
  chapterId: string | null;
  chapterIdx: number;
  paragraph: number;
  charOffset: number;
  page: number;
  pageCount: number;
  scrollY: number;
  chapterProgress: number;
  percent: number;
  mode: string | null;
  updatedAt: number;
}

export type BookmarkKind = 'bookmark' | 'highlight';

export interface Bookmark {
  id: string;
  bookId: string;
  kind: BookmarkKind;
  chapterId: string;
  chapterIdx: number;
  paragraph: number;
  charOffset: number;
  endOffset: number | null;
  excerpt: string;
  note: string | null;
  percent: number | null;
  createdAt: number;
}
