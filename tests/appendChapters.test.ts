/** "Nhập thêm chương": planning, merging, and adding chapters from a real file to a stored book. */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatRanges, mergeAppend, planAppend, type AppendChapter } from '../src/core/chapters/append';

jest.mock('expo-sqlite', () => require('./mocks/expo-sqlite'));
jest.mock('expo-file-system', () => require('./mocks/expo-file-system'));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

const g = globalThis as any;
const tmp = mkdtempSync(join(tmpdir(), 'novel-append-'));
g.__SQLITE_DIR__ = tmp;
g.__FS_ROOT__ = tmp;

const ch = (number: number | null, title: string, id?: string, text = `Nội dung ${title}`): AppendChapter => ({ id, number, volume: null, title, name: null, paragraphs: [text] });

describe('planAppend / mergeAppend', () => {
  it('adds the next chapters and skips ones already there', () => {
    const existing = [ch(1, 'Chương 1', 'a'), ch(2, 'Chương 2', 'b'), ch(3, 'Chương 3', 'c')];
    const plan = planAppend(existing, [ch(3, 'Chương 3'), ch(4, 'Chương 4'), ch(5, 'Chương 5')]);
    expect(plan.fresh.map((c) => c.number)).toEqual([4, 5]);
    expect(plan.duplicates.map((d) => d.existing.id)).toEqual(['c']);
    expect(plan.placement).toBe('number');
    expect(mergeAppend(existing, plan, 'skip').map((c) => c.title)).toEqual(['Chương 1', 'Chương 2', 'Chương 3', 'Chương 4', 'Chương 5']);
  });

  it('puts missing chapters in their place and reports gaps', () => {
    const existing = [ch(1, 'Chương 1', 'a'), ch(2, 'Chương 2', 'b'), ch(5, 'Chương 5', 'e')];
    const plan = planAppend(existing, [ch(3, 'Chương 3'), ch(8, 'Chương 8')]);
    expect(plan.gaps).toEqual([4, 6, 7]);
    expect(formatRanges(plan.gaps)).toBe('4, 6–7');
    expect(mergeAppend(existing, plan, 'skip').map((c) => c.number)).toEqual([1, 2, 3, 5, 8]);
  });

  it('replace keeps the existing id (reading position stays) with the new text', () => {
    const existing = [ch(1, 'Chương 1', 'a', 'cũ')];
    const plan = planAppend(existing, [ch(1, 'Chương 1: Mở đầu', undefined, 'mới')]);
    const merged = mergeAppend(existing, plan, 'replace');
    expect(merged).toEqual([expect.objectContaining({ id: 'a', title: 'Chương 1: Mở đầu', paragraphs: ['mới'] })]);
  });

  it('without chapter numbers: matches by title and appends at the end', () => {
    const existing = [ch(null, 'Mở đầu', 'a'), ch(1, 'Chương 1', 'b')];
    const plan = planAppend(existing, [ch(null, 'mở  đầu'), ch(null, 'Ngoại truyện'), ch(null, 'Ngoại truyện')]);
    expect(plan.placement).toBe('end');
    expect(plan.duplicates).toHaveLength(1);
    expect(mergeAppend(existing, plan, 'skip').map((c) => c.title)).toEqual(['Mở đầu', 'Chương 1', 'Ngoại truyện']);
  });

  it('ignores empty chapters', () => {
    expect(planAppend([], [{ ...ch(1, 'Chương 1'), paragraphs: [] }]).fresh).toEqual([]);
  });
});

describe('adding chapters from a file to a stored book', () => {
  it('reads a TXT with chương 3–5 and adds 4–5 to a book with 1–3, keeping progress and ids', async () => {
    const repos = require('../src/storage/repositories');
    const svc = require('../src/services/appendChapters');
    const bookId = 'book-append-1';
    await repos.BooksRepo.insert({ id: bookId, title: 'Tóc Bạc', author: null, format: 'docx', fileName: 'a.docx', filePath: '', fileSize: 0, fileHash: '', pageCount: 0, status: 'ready' });
    const ids = await repos.ChaptersRepo.replaceAll(
      bookId,
      [1, 2, 3].map((n) => ({ number: n, title: `Chương ${n}: Tên ${n}`, name: `Tên ${n}`, volume: null, paragraphs: [`Đoạn của chương ${n}, đủ dài để là nội dung thật của truyện.`] })),
    );
    await repos.ProgressRepo.save({ bookId, chapterId: ids[2], chapterIdx: 2, paragraph: 0, charOffset: 5, page: 0, pageCount: 1, scrollY: 0, chapterProgress: 0.5, percent: 0.9, mode: null, updatedAt: Date.now() });

    const body = [3, 4, 5]
      .map((n) => `Chương ${n}: Tên ${n}\n\n${Array.from({ length: 6 }, (_, i) => `Câu ${i + 1} của chương ${n}, viết cho đủ dài để được nhận là đoạn văn của truyện.`).join('\n\n')}`)
      .join('\n\n');
    const path = join(tmp, 'tiep.txt');
    writeFileSync(path, body, 'utf8');

    const read = await svc.readChapterFile({ uri: 'file://' + path, name: 'Toc-Bac-Chuong-3-5.txt' });
    expect(read.chapters.map((c: AppendChapter) => c.number)).toEqual([3, 4, 5]);
    const preview = await svc.previewAppend(bookId, read);
    expect(preview.plan.fresh.map((c: AppendChapter) => c.number)).toEqual([4, 5]);
    expect(preview.plan.duplicates).toHaveLength(1);

    const r = await svc.applyAppend(bookId, preview, 'skip');
    expect(r).toEqual({ added: 2, replaced: 0, total: 5 });
    const metas = await repos.ChaptersRepo.listMeta(bookId);
    expect(metas.map((m: { title: string }) => m.title)).toEqual(['Chương 1: Tên 1', 'Chương 2: Tên 2', 'Chương 3: Tên 3', 'Chương 4: Tên 4', 'Chương 5: Tên 5']);
    expect(metas.slice(0, 3).map((m: { id: string }) => m.id)).toEqual(ids);
    expect((await repos.ChaptersRepo.getByIndex(bookId, 2)).paragraphs[0]).toMatch(/^Đoạn của chương 3/);
    expect((await repos.ChaptersRepo.getByIndex(bookId, 4)).paragraphs[0]).toMatch(/^Câu 1 của chương 5/);
    const p = await repos.ProgressRepo.get(bookId);
    expect(p).toMatchObject({ chapterId: ids[2], chapterIdx: 2, paragraph: 0, charOffset: 5 });
    expect((await repos.BooksRepo.get(bookId)).chapterCount).toBe(5);

    // Again with "replace": chương 3 gets the file's text, same id.
    const again = await svc.applyAppend(bookId, await svc.previewAppend(bookId, read), 'replace');
    expect(again).toEqual({ added: 0, replaced: 3, total: 5 });
    const c3 = await repos.ChaptersRepo.getByIndex(bookId, 2);
    expect(c3.id).toBe(ids[2]);
    expect(c3.paragraphs[0]).toMatch(/^Câu 1 của chương 3/);
  });

  it('rejects files it cannot read', async () => {
    const svc = require('../src/services/appendChapters');
    await expect(svc.readChapterFile({ uri: 'file:///x.mobi', name: 'x.mobi' })).rejects.toThrow('Định dạng chưa hỗ trợ');
  });
});
