/**
 * Web books (format "web"): shared helpers + importing .novel.json packages made by the
 * Safari "Lấy truyện" bookmarklet. No dependency on the processing queue.
 */
import type { ExtractedChapter } from '../core/web/extract';
import { parseHeading } from '../core/chapters/patterns';
import { newChapters, type WebPackage } from '../core/web/package';
import { newId } from '../storage/db';
import { BooksRepo, ChaptersRepo, type ChapterInput } from '../storage/repositories';
import { useLibrary } from '../stores';

export function toInput(n: number, c: ExtractedChapter): ChapterInput {
  const title = c.title ?? `Chương ${n}`;
  const h = parseHeading(title);
  return {
    number: h?.kind === 'chapter' ? h.number : n,
    title,
    name: h?.name ?? null,
    volume: h?.volume ?? null,
    paragraphs: c.paragraphs,
    // For web books the source chapter number is kept here (used to continue downloading).
    startPage: n,
    origin: 'web',
  };
}

/** Number of the last downloaded source chapter (to continue after it). */
export async function lastSourceNumber(bookId: string): Promise<number | null> {
  const metas = await ChaptersRepo.listMeta(bookId);
  const last = metas[metas.length - 1];
  return last ? (last.startPage ?? last.number ?? null) : null;
}


export interface PackageImportResult {
  bookId: string;
  title: string;
  added: number;
  /** True when chapters were appended to an existing book of the same novel. */
  appended: boolean;
  firstAdded: number | null;
  lastAdded: number | null;
}

/** Imports a .novel.json package: appends to the book of the same source, or creates a new one. */
export async function importWebPackage(pkg: WebPackage): Promise<PackageImportResult> {
  const books = await BooksRepo.list();
  const existing = books.find((b) => b.format === 'web' && b.sourceUrl === pkg.source);
  let bookId = existing?.id ?? null;
  const last = bookId ? await lastSourceNumber(bookId) : null;
  const chapters = newChapters(pkg, last);
  if (!bookId) {
    bookId = newId();
    await BooksRepo.insert({
      id: bookId,
      title: pkg.title,
      author: pkg.author,
      format: 'web',
      fileName: pkg.host,
      filePath: '',
      fileSize: 0,
      fileHash: null,
      pageCount: null,
      status: 'ready',
      sourceUrl: pkg.source,
    });
  }
  if (chapters.length) {
    await ChaptersRepo.append(bookId, chapters.map((c) => toInput(c.n, { title: c.title, number: null, paragraphs: c.paragraphs, novelTitle: null, author: null })));
    await BooksRepo.update(bookId, { status: 'ready', error: null });
  }
  await useLibrary.getState().reload();
  return {
    bookId,
    title: existing?.title ?? pkg.title,
    added: chapters.length,
    appended: !!existing,
    firstAdded: chapters[0]?.n ?? null,
    lastAdded: chapters[chapters.length - 1]?.n ?? null,
  };
}
