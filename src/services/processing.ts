/**
 * Book processing service: import → extract → (OCR) → clean → detect chapters → save.
 * Jobs run one at a time; results are cached in SQLite so a book is never parsed again
 * when it is opened. Interrupted jobs (app killed) resume from the last saved page.
 */
import * as DocumentPicker from 'expo-document-picker';
import { buildPageLines } from '../core/pdf/layout';
import { isScannedPdf, pdfTextStats, processParagraphs, processPdfPages } from '../core/pipeline';
import { textToLines } from '../core/text/cleanup';
import { extractEpub } from '../core/formats/epub';
import { extractDocx } from '../core/formats/docx';
import { extractTxt } from '../core/formats/txt';
import type { DetectionResult, DetectionWarning, PageText, SourceFormat } from '../core/types';
import { withPdfEngine } from '../engines/webview/EngineHost';
import { EngineError } from '../engines/pdf/PdfEngineClient';
import { newId } from '../storage/db';
import { byteSource, deleteBookFiles, extensionOf, fileHash, readBytes, readPickedText, saveCover, storeBookFile } from '../storage/files';
import { parsePackage } from '../core/web/package';
import { importWebPackage } from './webBooks';
import { BookmarksRepo, BooksRepo, ChaptersRepo, ProgressRepo, RawPagesRepo } from '../storage/repositories';
import type { Book } from '../storage/models';
import { useJobs, useLibrary } from '../stores';

const BATCH = 20;
export const OCR_MIN_CONFIDENCE = 30;

const FORMAT_BY_EXT: Record<string, SourceFormat> = { pdf: 'pdf', epub: 'epub', txt: 'txt', docx: 'docx', json: 'web' };

export const PICKER_TYPES = [
  'application/pdf',
  'application/epub+zip',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/json',
  // Some Android file providers report generic types; we validate the extension ourselves.
  'application/octet-stream',
];

export interface PickedFile {
  uri: string;
  name: string;
  size: number | null;
  format: SourceFormat | null;
}

export async function pickFiles(): Promise<PickedFile[]> {
  const res = await DocumentPicker.getDocumentAsync({ type: PICKER_TYPES, multiple: true, copyToCacheDirectory: true });
  if (res.canceled) return [];
  return res.assets.map((a) => ({
    uri: a.uri,
    name: a.name,
    size: a.size ?? null,
    format: FORMAT_BY_EXT[extensionOf(a.name)] ?? null,
  }));
}

function titleFromFileName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Không tên';
}

function goodMetaTitle(t: string | null): t is string {
  if (!t) return false;
  const s = t.trim();
  return s.length > 1 && s.length < 200 && !/^(untitled|microsoft word|document\d*|\d+)$/i.test(s) && !/\.(docx?|pdf)$/i.test(s);
}

function goodMetaAuthor(a: string | null): a is string {
  return !!a && a.trim().length > 1 && !/^(anonymous|unknown|admin|user|owner|author|\(anonymous\))$/i.test(a.trim());
}

const jobs = () => useJobs.getState();
const refresh = () => useLibrary.getState().reload();

// ---------- queue ----------

type Task = () => Promise<void>;
const queue: Task[] = [];
let running = false;
const cancelled = new Set<string>();

export function enqueue(task: Task) {
  queue.push(task);
  void pump();
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const t = queue.shift()!;
      try {
        await t();
      } catch {
        // each task records its own error
      }
    }
  } finally {
    running = false;
  }
}

export function cancelProcessing(bookId: string) {
  cancelled.add(bookId);
}

export function checkCancelled(bookId: string) {
  if (cancelled.has(bookId)) {
    cancelled.delete(bookId);
    throw new EngineError('Đã huỷ xử lý.', 'cancelled');
  }
}

// ---------- import ----------

export interface ImportOutcome {
  imported: string[];
  /** .novel.json packages from the "Lấy truyện" bookmarklet. */
  packages: { bookId: string; title: string; added: number; appended: boolean; firstAdded: number | null; lastAdded: number | null }[];
  duplicates: { file: PickedFile; existing: Book }[];
  rejected: { file: PickedFile; reason: string }[];
}

/** Copies picked files into app storage and queues processing. Duplicates are reported, not imported. */
export async function importFiles(files: PickedFile[], opts: { allowDuplicates?: boolean } = {}): Promise<ImportOutcome> {
  const out: ImportOutcome = { imported: [], packages: [], duplicates: [], rejected: [] };
  for (const file of files) {
    if (file.format === 'web') {
      try {
        const pkg = parsePackage(await readPickedText(file.uri));
        out.packages.push(await importWebPackage(pkg));
      } catch (e) {
        out.rejected.push({ file, reason: e instanceof Error ? e.message : String(e) });
      }
      continue;
    }
    if (!file.format) {
      out.rejected.push({ file, reason: 'Định dạng chưa hỗ trợ (chỉ PDF, EPUB, TXT, DOCX).' });
      continue;
    }
    const id = newId();
    jobs().upsert(id, { title: titleFromFileName(file.name), stage: 'copying' });
    try {
      const { relPath, size } = await storeBookFile(file.uri, id, extensionOf(file.name));
      if (size === 0) throw new Error('Tệp rỗng (0 byte).');
      const hash = await fileHash(relPath);
      if (hash && !opts.allowDuplicates) {
        const existing = await BooksRepo.findByHash(hash);
        if (existing) {
          deleteBookFiles(relPath, null);
          jobs().remove(id);
          out.duplicates.push({ file, existing });
          continue;
        }
      }
      await BooksRepo.insert({
        id, title: titleFromFileName(file.name), author: null, format: file.format, fileName: file.name,
        filePath: relPath, fileSize: size, fileHash: hash, pageCount: null, status: 'queued',
      });
      jobs().upsert(id, { stage: 'queued' });
      out.imported.push(id);
      enqueue(() => processBook(id));
    } catch (e) {
      jobs().upsert(id, { stage: 'error', error: e instanceof Error ? e.message : String(e) });
      out.rejected.push({ file, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  await refresh();
  return out;
}

// ---------- processing ----------

async function fail(bookId: string, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  const code = e instanceof EngineError ? e.code : 'unknown';
  await BooksRepo.update(bookId, { status: 'error', error: message, statusDetail: code });
  jobs().upsert(bookId, { stage: 'error', error: message });
  await refresh();
}

async function saveDetection(bookId: string, result: DetectionResult, extraWarnings: DetectionWarning[] = []) {
  if (result.chapters.length === 0 || result.chapters.every((c) => c.paragraphs.length === 0)) {
    throw new EngineError('Không tìm thấy nội dung văn bản nào trong tệp.', 'empty');
  }
  const prevProgress = await ProgressRepo.get(bookId);
  await ChaptersRepo.replaceAll(
    bookId,
    result.chapters.map((c) => ({
      number: c.number, title: c.title, name: c.name, volume: c.volume, paragraphs: c.paragraphs,
      startPage: c.startPage, origin: c.origin,
    })),
  );
  // Re-detection creates new chapter ids: keep the reader near the same place in the text.
  if (prevProgress && prevProgress.percent > 0) {
    const metas = await ChaptersRepo.listMeta(bookId);
    const total = metas.reduce((n, m) => n + m.charCount, 0);
    const target = prevProgress.percent * total;
    const ch = [...metas].reverse().find((m) => m.charStart <= target) ?? metas[0];
    await ProgressRepo.save({
      ...prevProgress, chapterId: ch.id, chapterIdx: ch.idx, paragraph: -1, charOffset: 0, page: 0, scrollY: 0,
      chapterProgress: 0, percent: total ? ch.charStart / total : 0,
    });
  }
  await relocateBookmarks(bookId);
  await BooksRepo.update(bookId, {
    status: 'ready', error: null, statusDetail: null, warnings: [...extraWarnings, ...result.warnings],
  });
}

/** After re-detection chapter ids change: find each bookmark's text again in the new chapters. */
async function relocateBookmarks(bookId: string) {
  const bookmarks = await BookmarksRepo.list(bookId);
  if (!bookmarks.length) return;
  const chapters = await ChaptersRepo.getAllEditable(bookId);
  const ids = new Set(chapters.map((c) => c.id));
  for (const b of bookmarks) {
    if (ids.has(b.chapterId)) continue;
    const needle = b.excerpt.slice(0, 40);
    let found: { chapterId: string; chapterIdx: number; paragraph: number; charOffset: number } | null = null;
    for (let ci = 0; ci < chapters.length && !found && needle.length >= 4; ci++) {
      const pi = chapters[ci].paragraphs.findIndex((p) => p.includes(needle));
      if (pi >= 0) found = { chapterId: chapters[ci].id, chapterIdx: ci, paragraph: pi, charOffset: Math.max(0, chapters[ci].paragraphs[pi].indexOf(needle)) };
    }
    if (!found) {
      const ci = Math.min(chapters.length - 1, Math.max(0, b.chapterIdx));
      found = { chapterId: chapters[ci].id, chapterIdx: ci, paragraph: -1, charOffset: 0 };
    }
    await BookmarksRepo.move(b.id, found);
  }
}

async function processPdf(book: Book) {
  await withPdfEngine(async (engine) => {
    jobs().upsert(book.id, { stage: 'opening', done: 0, total: 0 });
    const opened = await engine.open(byteSource(book.filePath), (received, total) =>
      jobs().upsert(book.id, { stage: 'opening', done: received, total }),
    );
    try {
      await BooksRepo.update(book.id, {
        pageCount: opened.numPages,
        outline: opened.outline,
        ...(goodMetaTitle(opened.title) && book.title === titleFromFileName(book.fileName) ? { title: opened.title.trim() } : {}),
        ...(goodMetaAuthor(opened.author) && !book.author ? { author: opened.author.trim() } : {}),
      });
      if (!book.coverPath && opened.numPages > 0) {
        jobs().upsert(book.id, { stage: 'rendering' });
        try {
          const { dataUrl } = await engine.render(opened.docId, 1, 360, 0.78);
          const cover = saveCover(book.id, dataUrl);
          if (cover) await BooksRepo.update(book.id, { coverPath: cover });
        } catch {
          // A cover is optional; generated covers are used instead.
        }
      }
      await refresh();

      const start = (await RawPagesRepo.maxPage(book.id)) + 1;
      for (let from = start; from <= opened.numPages; from += BATCH) {
        checkCancelled(book.id);
        const to = Math.min(opened.numPages, from + BATCH - 1);
        const batch: PageText[] = [];
        await engine.extract(opened.docId, from, to, (raw) => {
          const lines = buildPageLines(raw);
          batch.push({ page: raw.page, lines, source: lines.length ? 'text' : 'none' });
        });
        await RawPagesRepo.saveMany(book.id, batch);
        jobs().upsert(book.id, { stage: 'extracting', done: to, total: opened.numPages });
        await BooksRepo.update(book.id, { statusDetail: `${to}/${opened.numPages}` });
      }
    } finally {
      await engine.close(opened.docId);
    }
  });

  jobs().upsert(book.id, { stage: 'detecting' });
  await BooksRepo.update(book.id, { status: 'detecting' });
  const pages = await RawPagesRepo.loadAll(book.id);
  const stats = pdfTextStats(pages);
  if (isScannedPdf(stats)) {
    await BooksRepo.update(book.id, {
      status: 'needs_ocr',
      statusDetail: `${stats.emptyPages}/${stats.totalPages}`,
      error: null,
    });
    jobs().upsert(book.id, {
      stage: 'needs_ocr',
      message: `PDF dạng ảnh: ${stats.emptyPages}/${stats.totalPages} trang không có lớp chữ. Cần OCR để đọc.`,
    });
    return;
  }
  const outline = await BooksRepo.getOutline(book.id);
  const result = processPdfPages(pages, outline);
  const extra: DetectionWarning[] = [];
  if (stats.emptyPages > 0) {
    extra.push({
      code: 'no-headings',
      message: `${stats.emptyPages} trang không có lớp chữ (có thể là ảnh/bìa). Có thể chạy OCR cho các trang này trong Chi tiết sách.`,
    });
  }
  await saveDetection(book.id, result, extra);
}

async function processArchive(book: Book) {
  jobs().upsert(book.id, { stage: 'extracting', done: 0, total: 1 });
  const data = await readBytes(book.filePath);
  const doc =
    book.format === 'epub' ? await extractEpub(data) : book.format === 'docx' ? await extractDocx(data) : extractTxt(data, book.fileName);
  await BooksRepo.update(book.id, {
    ...(goodMetaTitle(doc.title) && book.title === titleFromFileName(book.fileName) ? { title: doc.title } : {}),
    ...(goodMetaAuthor(doc.author) && !book.author ? { author: doc.author } : {}),
  });
  jobs().upsert(book.id, { stage: 'detecting', done: 1, total: 1 });
  const result = processParagraphs(doc.paragraphs, { outline: doc.outline });
  await saveDetection(
    book.id,
    result,
    doc.warnings.map((message) => ({ code: 'legacy-encoding' as const, message })),
  );
}

export async function processBook(bookId: string): Promise<void> {
  const book = await BooksRepo.get(bookId);
  if (!book || book.format === 'web') return;
  jobs().upsert(bookId, { title: book.title, stage: 'extracting', error: null });
  await BooksRepo.update(bookId, { status: 'extracting', error: null });
  await refresh();
  try {
    if (book.format === 'pdf') await processPdf(book);
    else await processArchive(book);
    const after = await BooksRepo.get(bookId);
    if (after?.status === 'ready') jobs().upsert(bookId, { stage: 'done', message: `${after.chapterCount} chương` });
    await refresh();
  } catch (e) {
    await fail(bookId, e);
  }
}

/** Retries a failed/cancelled book, resuming from the pages already extracted. */
export function retryBook(bookId: string) {
  cancelled.delete(bookId);
  jobs().upsert(bookId, { stage: 'queued', error: null });
  enqueue(() => processBook(bookId));
}

/** Re-runs chapter detection from cached text (no PDF re-extraction). */
export function redetectChapters(bookId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    enqueue(async () => {
      try {
        const book = await BooksRepo.get(bookId);
        if (!book) return resolve();
        jobs().upsert(bookId, { title: book.title, stage: 'detecting', error: null });
        if (book.format === 'pdf') {
          const pages = await RawPagesRepo.loadAll(bookId);
          if (!pages.length) throw new Error('Chưa có dữ liệu trích xuất. Hãy nhập lại sách.');
          await saveDetection(bookId, processPdfPages(pages, await BooksRepo.getOutline(bookId)));
        } else {
          await processArchive(book);
        }
        jobs().upsert(bookId, { stage: 'done' });
        await refresh();
        resolve();
      } catch (e) {
        await fail(bookId, e);
        reject(e);
      }
    });
  });
}

/** Full re-import from the stored copy of the file (re-extracts everything). */
export async function reprocessBook(bookId: string): Promise<void> {
  await RawPagesRepo.clear(bookId);
  enqueue(() => processBook(bookId));
}

/** Resumes books whose processing was interrupted (e.g. the app was closed). */
export async function resumeInterrupted(): Promise<void> {
  const list = await BooksRepo.listInterrupted();
  for (const b of list) {
    if (b.format === 'web') {
      // Downloads keep what was saved; the user can continue with "Tải thêm chương".
      await BooksRepo.update(b.id, b.chapterCount > 0 ? { status: 'ready' } : { status: 'error', error: 'Việc tải truyện bị gián đoạn. Hãy thử lại.' });
      continue;
    }
    if (b.status === 'ocr') {
      await BooksRepo.update(b.id, { status: 'needs_ocr', error: 'OCR bị gián đoạn. Hãy chạy lại OCR.' });
      continue;
    }
    jobs().upsert(b.id, { title: b.title, stage: 'queued' });
    enqueue(() => processBook(b.id));
  }
  if (list.length) await refresh();
}

// ---------- OCR ----------

export interface OcrOptions {
  langs: string[];
  /** Pages to OCR; default: every page without a text layer. */
  pages?: number[];
}

export function runOcr(bookId: string, opts: OcrOptions): Promise<void> {
  return new Promise((resolve) => {
    enqueue(async () => {
      const book = await BooksRepo.get(bookId);
      if (!book) return resolve();
      const pages = opts.pages ?? (await RawPagesRepo.emptyPages(bookId));
      if (!pages.length) {
        jobs().upsert(bookId, { stage: 'error', error: 'Không có trang nào cần OCR.' });
        return resolve();
      }
      await BooksRepo.update(bookId, { status: 'ocr', error: null });
      jobs().upsert(bookId, { title: book.title, stage: 'ocr', done: 0, total: pages.length, error: null, message: null });
      await refresh();
      try {
        await withPdfEngine(async (engine) => {
          const opened = await engine.open(byteSource(book.filePath));
          try {
            let done = 0;
            for (const page of pages) {
              checkCancelled(bookId);
              const r = await engine.ocr(opened.docId, page, opts.langs, (status, progress) =>
                jobs().upsert(bookId, { message: `Đang tải dữ liệu OCR: ${status} ${Math.round(progress * 100)}%` }),
              );
              const lines = textToLines(r.text.trim());
              await RawPagesRepo.saveMany(bookId, [
                { page, source: 'ocr', confidence: r.confidence, lines },
              ]);
              done++;
              jobs().upsert(bookId, { stage: 'ocr', done, total: pages.length, message: `Trang ${page}: độ tin cậy ${Math.round(r.confidence)}%` });
            }
          } finally {
            await engine.close(opened.docId);
          }
        });
        await BooksRepo.update(bookId, { status: 'ocr_review', error: null });
        jobs().upsert(bookId, { stage: 'ocr_review', message: 'Hãy kiểm tra kết quả OCR trước khi lưu.' });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        // Keep the book usable: go back to "needs OCR" with a clear reason instead of saving partial garbage.
        await BooksRepo.update(bookId, { status: 'needs_ocr', error: message });
        jobs().upsert(bookId, { stage: 'error', error: message });
      }
      await refresh();
      resolve();
    });
  });
}

/** Saves reviewed OCR text (edits applied), drops rejected pages, then detects chapters. */
export async function commitOcr(
  bookId: string,
  reviewed: { page: number; text: string; include: boolean; confidence: number }[],
): Promise<void> {
  const keep = reviewed.filter((r) => r.include && r.text.trim().length > 0);
  if (keep.length === 0) {
    throw new EngineError('Không có trang OCR nào được giữ lại, nên không thể tạo nội dung. Hãy thử OCR với ngôn ngữ khác hoặc dùng tệp có chất lượng tốt hơn.', 'ocr-empty');
  }
  await RawPagesRepo.saveMany(
    bookId,
    reviewed.map((r) => ({
      page: r.page,
      source: r.include && r.text.trim() ? 'ocr' : 'none',
      confidence: r.confidence,
      lines: r.include ? textToLines(r.text) : [],
    })),
  );
  const pages = await RawPagesRepo.loadAll(bookId);
  const result = processPdfPages(pages, await BooksRepo.getOutline(bookId));
  const dropped = reviewed.length - keep.length;
  const extra: DetectionWarning[] = [
    { code: 'no-headings', message: `Nội dung được tạo bằng OCR (${keep.length} trang). Có thể còn lỗi nhận dạng.` },
  ];
  if (dropped) extra.push({ code: 'empty-chapter', message: `${dropped} trang OCR bị loại vì không nhận dạng được.` });
  await saveDetection(bookId, result, extra);
  jobs().upsert(bookId, { stage: 'done' });
  await refresh();
}

// ---------- delete ----------

export async function deleteBook(bookId: string): Promise<void> {
  const book = await BooksRepo.get(bookId);
  cancelProcessing(bookId);
  await BooksRepo.remove(bookId);
  if (book) deleteBookFiles(book.filePath, book.coverPath);
  jobs().remove(bookId);
  await refresh();
}
