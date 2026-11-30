/**
 * App-level integration tests: import → process → SQLite → edit → restart → delete,
 * using the real services and repositories. Native modules are replaced by Node-backed
 * doubles (node:sqlite, fs) and the PDF engine runs in Node (same runtime as the WebView).
 */
import { mkdtempSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeEngine, fixture } from './helpers/nodeEngine';

jest.mock('expo-sqlite', () => require('./mocks/expo-sqlite'));
jest.mock('expo-file-system', () => require('./mocks/expo-file-system'));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('../src/engines/webview/EngineHost', () => ({
  withPdfEngine: (fn: (c: unknown) => Promise<unknown>) => fn((globalThis as any).__engine),
}));

const g = globalThis as any;
const tmp = mkdtempSync(join(tmpdir(), 'novel-reader-'));
g.__SQLITE_DIR__ = tmp;
g.__FS_ROOT__ = tmp;
g.__engine = createNodeEngine();

type Services = typeof import('../src/services/processing');
type Repos = typeof import('../src/storage/repositories');
type Edits = typeof import('../src/services/chapterEdit');

let svc: Services;
let repos: Repos;
let edits: Edits;

function load() {
  svc = require('../src/services/processing');
  repos = require('../src/storage/repositories');
  edits = require('../src/services/chapterEdit');
}

/** Simulates the app being killed and started again: fresh modules, same database file. */
function restartApp() {
  jest.resetModules();
  load();
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeout = 60000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() - t0 > timeout) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const picked = (file: string, name = file) => ({ uri: 'file://' + fixture(file), name, size: null, format: name.endsWith('.txt') ? ('txt' as const) : ('pdf' as const) });
const waitStatus = (id: string, status: string) =>
  waitFor(async () => {
    const b = await repos.BooksRepo.get(id);
    return b && (b.status === status || b.status === 'error') ? b : null;
  });

beforeAll(load);
afterAll(() => g.__engine.dispose());

describe('import and processing', () => {
  let bookId: string;

  it('imports a PDF, copies it into app storage and detects chapters', async () => {
    const res = await svc.importFiles([picked('vi_text.pdf')]);
    expect(res.imported).toHaveLength(1);
    bookId = res.imported[0];
    const book = await waitStatus(bookId, 'ready');
    expect(book.error).toBeNull();
    expect(book.status).toBe('ready');
    expect(book.pageCount).toBe(18);
    expect(book.chapterCount).toBe(9);
    expect(book.fileSize).toBeGreaterThan(1000);
    expect(existsSync(join(tmp, 'documents', book.filePath))).toBe(true);
    const metas = await repos.ChaptersRepo.listMeta(bookId);
    expect(metas[1].title).toBe('Chương 1: Tiên Lộ');
    expect(metas.every((m, i) => m.idx === i)).toBe(true);
    // cumulative character offsets are consistent
    for (let i = 1; i < metas.length; i++) expect(metas[i].charStart).toBe(metas[i - 1].charStart + metas[i - 1].charCount);
    const ch = await repos.ChaptersRepo.getByIndex(bookId, 1);
    expect(ch!.paragraphs.join('\n')).toContain('(c1p1)');
  });

  it('caches the parse: opening the book reads chapters from SQLite, not the PDF', async () => {
    const raw = await repos.RawPagesRepo.loadAll(bookId);
    expect(raw).toHaveLength(18);
    const before = await repos.ChaptersRepo.listMeta(bookId);
    const again = await repos.ChaptersRepo.listMeta(bookId);
    expect(again.map((m) => m.id)).toEqual(before.map((m) => m.id));
  });

  it('detects duplicates and can import a second copy on request', async () => {
    const dup = await svc.importFiles([picked('vi_text.pdf')]);
    expect(dup.imported).toHaveLength(0);
    expect(dup.duplicates[0].existing.id).toBe(bookId);
    const forced = await svc.importFiles([picked('vi_text.pdf')], { allowDuplicates: true });
    expect(forced.imported).toHaveLength(1);
    await waitStatus(forced.imported[0], 'ready');
    await svc.deleteBook(forced.imported[0]);
  });

  it('rejects unsupported formats with a reason', async () => {
    const res = await svc.importFiles([{ uri: 'file:///x.mobi', name: 'x.mobi', size: 1, format: null }]);
    expect(res.rejected[0].reason).toMatch(/Định dạng/);
  });

  it('saves reading progress and restores it after the app is killed', async () => {
    const metas = await repos.ChaptersRepo.listMeta(bookId);
    await repos.ProgressRepo.save({
      bookId, chapterId: metas[3].id, chapterIdx: 3, paragraph: 4, charOffset: 17, page: 2, pageCount: 7,
      scrollY: 0, chapterProgress: 0.33, percent: 0.4, mode: 'paginated',
    });
    restartApp();
    const p = await repos.ProgressRepo.get(bookId);
    expect(p).toMatchObject({ chapterId: metas[3].id, paragraph: 4, charOffset: 17, page: 2, percent: 0.4 });
    const book = await repos.BooksRepo.get(bookId);
    expect(book!.lastReadAt).not.toBeNull();
    expect(book!.percent).toBeCloseTo(0.4);
  });

  it('moves bookmarks and progress with the text when chapters are merged and split', async () => {
    const metas = await repos.ChaptersRepo.listMeta(bookId);
    const ch2 = await repos.ChaptersRepo.getByIndex(bookId, 2);
    const bm = await repos.BookmarksRepo.add({
      bookId, kind: 'highlight', chapterId: ch2!.id, chapterIdx: 2, paragraph: 3, charOffset: 5, endOffset: 20,
      excerpt: ch2!.paragraphs[3].slice(5, 20), note: null, percent: 0.2,
    });
    // Merge chapter 1 + 2.
    const ch1 = await repos.ChaptersRepo.getByIndex(bookId, 1);
    await edits.mergeWithNext(bookId, 1);
    let list = await repos.BookmarksRepo.list(bookId);
    let moved = list.find((b) => b.id === bm.id)!;
    expect(moved.chapterId).toBe(ch1!.id);
    const merged = await repos.ChaptersRepo.getById(ch1!.id);
    expect(merged!.paragraphs[moved.paragraph].slice(5, 20)).toBe(bm.excerpt);
    expect(merged!.paragraphs).toContain(ch2!.title); // the old heading is kept as text
    expect((await repos.ChaptersRepo.listMeta(bookId)).length).toBe(metas.length - 1);
    // Split it back at the old heading: the heading becomes the title again.
    const at = merged!.paragraphs.indexOf(ch2!.title);
    await edits.splitAt(bookId, ch1!.id, at);
    const after = await repos.ChaptersRepo.listMeta(bookId);
    expect(after.length).toBe(metas.length);
    expect(after[2].title).toBe(ch2!.title);
    list = await repos.BookmarksRepo.list(bookId);
    moved = list.find((b) => b.id === bm.id)!;
    expect(moved.chapterIdx).toBe(2);
    expect(moved.paragraph).toBe(3);
    const split = await repos.ChaptersRepo.getByIndex(bookId, 2);
    expect(split!.paragraphs).toEqual(ch2!.paragraphs);
  });

  it('renames, adds and removes chapters without losing text', async () => {
    const before = await repos.ChaptersRepo.listMeta(bookId);
    const total = before.reduce((n, m) => n + m.charCount - m.title.length, 0);
    await edits.renameChapter(bookId, before[1].id, 'Chương 1: Đường Tiên');
    expect((await repos.ChaptersRepo.listMeta(bookId))[1].title).toBe('Chương 1: Đường Tiên');
    await edits.addChapter(bookId, 1, 'Phụ chương', 'Đoạn một.\nĐoạn hai.');
    let metas = await repos.ChaptersRepo.listMeta(bookId);
    expect(metas[2].title).toBe('Phụ chương');
    expect(metas[2].paragraphCount).toBe(2);
    await edits.deleteChapterWithContent(bookId, 2);
    // Remove a "wrong" boundary: chapter 3's text joins chapter 2.
    await edits.removeBoundary(bookId, 3);
    metas = await repos.ChaptersRepo.listMeta(bookId);
    expect(metas.length).toBe(before.length - 1);
    const now = metas.reduce((n, m) => n + m.charCount - m.title.length, 0);
    expect(now).toBe(total + before[3].title.length); // heading kept inside the text
  });

  it('re-detects chapters from cached text and relocates bookmarks by their text', async () => {
    const bmsBefore = await repos.BookmarksRepo.list(bookId);
    await svc.redetectChapters(bookId);
    const metas = await repos.ChaptersRepo.listMeta(bookId);
    expect(metas).toHaveLength(9);
    const bms = await repos.BookmarksRepo.list(bookId);
    expect(bms).toHaveLength(bmsBefore.length);
    for (const b of bms) {
      const ch = await repos.ChaptersRepo.getById(b.chapterId);
      expect(ch).not.toBeNull();
      expect(ch!.paragraphs[b.paragraph]).toContain(b.excerpt.slice(0, 15));
    }
    const p = await repos.ProgressRepo.get(bookId);
    expect(metas.some((m) => m.id === p!.chapterId)).toBe(true);
  });

  it('deletes a book with its files, then imports it again cleanly', async () => {
    const book = await repos.BooksRepo.get(bookId);
    await svc.deleteBook(bookId);
    expect(await repos.BooksRepo.get(bookId)).toBeNull();
    expect(await repos.ChaptersRepo.listMeta(bookId)).toHaveLength(0);
    expect(await repos.BookmarksRepo.list(bookId)).toHaveLength(0);
    expect(await repos.ProgressRepo.get(bookId)).toBeNull();
    expect(existsSync(join(tmp, 'documents', book!.filePath))).toBe(false);
    const res = await svc.importFiles([picked('vi_text.pdf')]);
    expect(res.duplicates).toHaveLength(0);
    const again = await waitStatus(res.imported[0], 'ready');
    expect(again.chapterCount).toBe(9);
  });
});

describe('robustness', () => {
  it('resumes an import that was interrupted by closing the app', async () => {
    const res = await svc.importFiles([picked('hundreds.pdf')]);
    const id = res.imported[0];
    // Let some batches finish, then "kill" the app mid-extraction.
    await waitFor(async () => (await repos.RawPagesRepo.maxPage(id)) >= 40);
    svc.cancelProcessing(id);
    await waitStatus(id, 'error');
    await repos.BooksRepo.update(id, { status: 'extracting', error: null });
    restartApp();
    const savedPages = await repos.RawPagesRepo.maxPage(id);
    expect(savedPages).toBeGreaterThanOrEqual(40);
    await svc.resumeInterrupted();
    const book = await waitStatus(id, 'ready');
    expect(book.status).toBe('ready');
    expect(book.chapterCount).toBe(60);
    const all = (await repos.ChaptersRepo.getAllEditable(id)).flatMap((c) => c.paragraphs).join('\n');
    const markers = all.match(/\(c\d+p\d+\)/g) ?? [];
    expect(markers).toHaveLength(60 * 30);
    expect(new Set(markers).size).toBe(60 * 30);
  });

  it('flags a scanned PDF for OCR, reports OCR failure clearly, and accepts reviewed OCR text', async () => {
    const res = await svc.importFiles([picked('scanned.pdf')]);
    const id = res.imported[0];
    const book = await waitStatus(id, 'needs_ocr');
    expect(book.status).toBe('needs_ocr');
    expect(await repos.ChaptersRepo.listMeta(id)).toHaveLength(0);
    // In Node there is no canvas/Tesseract: OCR must fail with a clear message, not produce text.
    await svc.runOcr(id, { langs: ['vie', 'eng'] });
    const failed = await repos.BooksRepo.get(id);
    expect(failed!.status).toBe('needs_ocr');
    expect(failed!.error).toBeTruthy();
    expect(await repos.ChaptersRepo.listMeta(id)).toHaveLength(0);
    // Nothing kept → refuse to create content.
    await expect(
      svc.commitOcr(id, [{ page: 1, text: '', include: false, confidence: 10 }]),
    ).rejects.toMatchObject({ code: 'ocr-empty' });
    // Reviewed OCR text is saved in page order and split into chapters.
    await svc.commitOcr(id, [
      { page: 1, text: 'Chương 1: Trang quét\nNội dung trang một có dấu tiếng Việt.', include: true, confidence: 91 },
      { page: 2, text: 'Chương 2: Trang quét\nNội dung trang hai.', include: true, confidence: 88 },
      { page: 3, text: '@@##', include: false, confidence: 12 },
    ]);
    const ready = await repos.BooksRepo.get(id);
    expect(ready!.status).toBe('ready');
    const metas = await repos.ChaptersRepo.listMeta(id);
    expect(metas.map((m) => m.title)).toEqual(['Chương 1: Trang quét', 'Chương 2: Trang quét']);
    expect(ready!.warnings.some((w) => w.message.includes('OCR'))).toBe(true);
  });

  it('imports TXT files', async () => {
    const { writeFileSync } = require('node:fs');
    const path = join(tmp, 'truyen.txt');
    writeFileSync(path, '﻿Chương 1: Mở đầu\n' + 'Một đoạn văn dài. '.repeat(20) + '\nChương 2: Kết\n' + 'Đoạn cuối. '.repeat(20));
    const res = await svc.importFiles([{ uri: 'file://' + path, name: 'truyen.txt', size: null, format: 'txt' }]);
    const book = await waitStatus(res.imported[0], 'ready');
    expect(book.title).toBe('truyen');
    expect(book.chapterCount).toBe(2);
  });

  it('keeps settings across restarts', async () => {
    await repos.SettingsRepo.set('reader', { fontSize: 23, theme: 'dark' });
    restartApp();
    const s = await repos.SettingsRepo.get('reader', { fontSize: 19, theme: 'sepia', mode: 'paginated' });
    expect(s).toEqual({ fontSize: 23, theme: 'dark', mode: 'paginated' });
    expect(readdirSync(tmp)).toContain('novel-reader.db');
  });
});
