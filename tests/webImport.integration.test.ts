/** Web import end-to-end with a fake website (fetch is mocked; proxies are exercised). */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.mock('expo-sqlite', () => require('./mocks/expo-sqlite'));
jest.mock('expo-file-system', () => require('./mocks/expo-file-system'));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('../src/engines/webview/EngineHost', () => ({ withPdfEngine: () => Promise.reject(new Error('no engine')) }));

const g = globalThis as any;
const tmp = mkdtempSync(join(tmpdir(), 'novel-web-'));
g.__SQLITE_DIR__ = tmp;
g.__FS_ROOT__ = tmp;

const LAST = 12;
const requested: string[] = [];
let failFirstProxy = true;

function chapterHtml(n: number) {
  const paras = Array.from({ length: 8 }, (_, i) => `<p>Chương ${n} đoạn ${i + 1}: Phương Bình cùng Diêu Tuấn tụ hợp ở phía Đông khu căn cứ.</p>`).join('');
  return `<html><head><title>Chương ${n}: Tên ${n} - Thần Bí Khôi Phục - Mê Truyện Chữ</title>
  <meta property="og:title" content="Chương ${n}: Tên ${n} - Thần Bí Khôi Phục"></head>
  <body><h1>Chương ${n}: Tên ${n}</h1><div>Mục lục</div><div id="chapter-content">${paras}</div><a>Chương sau</a></body></html>`;
}

g.fetch = jest.fn(async (input: string) => {
  const proxied = /[?&](?:url|quest)=([^&]+)/.exec(input);
  const target = proxied ? decodeURIComponent(proxied[1]) : input;
  requested.push(input);
  if (input.startsWith('https://corsproxy.io') && failFirstProxy) return { status: 503, text: async () => 'busy' };
  const m = /chuong-(\d+)$/.exec(target);
  const n = m ? parseInt(m[1], 10) : -1;
  if (n < 1 || n > LAST) return { status: 404, text: async () => '<html>Not found</html>' };
  return { status: 200, text: async () => chapterHtml(n) };
});

let web: typeof import('../src/services/webImport');
let repos: typeof import('../src/storage/repositories');

beforeAll(() => {
  web = require('../src/services/webImport');
  repos = require('../src/storage/repositories');
});

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeout = 30000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() - t0 > timeout) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const LINK = 'https://metruyenchu.co/truyen/than-bi-khoi-phuc-ta-khong-lam-nguoi/chuong-3';

it('previews a chapter link through a working proxy (skipping a failing one)', async () => {
  const p = await web.previewLink(LINK);
  expect(p.number).toBe(3);
  expect(p.novelTitle).toBe('Thần Bí Khôi Phục');
  expect(p.chapter.title).toBe('Chương 3: Tên 3');
  expect(p.chapter.paragraphs).toHaveLength(8);
  expect(requested.some((u) => u.startsWith('https://api.allorigins.win'))).toBe(true);
});

it('downloads a range in order, stops at the last chapter, and continues later', async () => {
  const id = await web.startWebImport({ template: (await web.previewLink(LINK)).template, from: 3, to: 7, title: 'Thần Bí Khôi Phục', author: null, host: 'metruyenchu.co' });
  await waitFor(async () => {
    const b = await repos.BooksRepo.get(id);
    return b?.status === 'ready' && b.chapterCount === 5;
  });
  let metas = await repos.ChaptersRepo.listMeta(id);
  expect(metas.map((m) => m.title)).toEqual(['Chương 3: Tên 3', 'Chương 4: Tên 4', 'Chương 5: Tên 5', 'Chương 6: Tên 6', 'Chương 7: Tên 7']);
  expect(metas.map((m) => m.number)).toEqual([3, 4, 5, 6, 7]);
  const ch = await repos.ChaptersRepo.getByIndex(id, 0);
  expect(ch!.paragraphs[0]).toBe('Chương 3 đoạn 1: Phương Bình cùng Diêu Tuấn tụ hợp ở phía Đông khu căn cứ.');
  expect(ch!.paragraphs).not.toContain('Mục lục');

  // The proxy that worked is remembered.
  expect((await web.getNetSettings()).lastWorking).toContain('allorigins');

  // "Tải thêm chương": asks for 20 more, the site only has up to 12.
  await web.downloadMore(id, 20);
  await waitFor(async () => (await repos.BooksRepo.get(id))?.chapterCount === LAST - 2);
  metas = await repos.ChaptersRepo.listMeta(id);
  expect(metas[metas.length - 1].title).toBe(`Chương ${LAST}: Tên ${LAST}`);
  expect(metas.map((m) => m.idx)).toEqual(metas.map((_m, i) => i));
  for (let i = 1; i < metas.length; i++) expect(metas[i].charStart).toBe(metas[i - 1].charStart + metas[i - 1].charCount);
  const book = await repos.BooksRepo.get(id);
  expect(book!.format).toBe('web');
  expect(book!.sourceUrl).toContain('{n}');
});

it('reports a clear error for a link that is not a chapter', async () => {
  await expect(web.previewLink('https://metruyenchu.co/truyen/abc')).rejects.toMatchObject({ code: 'empty' });
  await expect(web.previewLink('https://metruyenchu.co/truyen/abc/chuong-999')).rejects.toMatchObject({ code: 'not-found' });
});

it('uses a custom proxy first when configured', async () => {
  failFirstProxy = false;
  await web.setNetSettings({ customProxy: 'https://my.proxy.dev/?url={url}' });
  requested.length = 0;
  await web.previewLink(LINK);
  expect(requested[0].startsWith('https://my.proxy.dev/?url=https%3A%2F%2Fmetruyenchu.co')).toBe(true);
});

it('keeps AI-edited chapters only while the original text is unchanged', async () => {
  const edits = require('../src/services/chapterEdit');
  const books = await repos.BooksRepo.list();
  const id = books.find((b) => b.format === 'web')!.id;
  const metas = await repos.ChaptersRepo.listMeta(id);
  const ch0 = (await repos.ChaptersRepo.getById(metas[0].id))!;
  await repos.PolishedRepo.put({ chapterId: ch0.id, bookId: id, paragraphs: ch0.paragraphs.map((p) => p + ' (biên tập)'), model: 'claude-haiku-5-5', createdAt: 1 });
  await repos.PolishedRepo.put({ chapterId: metas[2].id, bookId: id, paragraphs: ['x'], model: 'm', createdAt: 1 });
  expect((await repos.PolishedRepo.ids(id)).size).toBe(2);
  await edits.renameChapter(id, ch0.id, 'Chương 3: Tên mới'); // text unchanged
  expect((await repos.PolishedRepo.get(ch0.id))?.paragraphs[0]).toContain('(biên tập)');
  await edits.mergeWithNext(id, 2); // chapter 3 text changes
  expect(await repos.PolishedRepo.get(metas[2].id)).toBeNull();
  expect(await repos.PolishedRepo.get(ch0.id)).not.toBeNull();
});

describe('.novel.json packages from the Safari bookmarklet', () => {
  const { writeFileSync } = require('node:fs');
  const story = (n: number) =>
    Array.from({ length: 6 }, (_, i) => `Nội dung chương ${n}, đoạn ${i + 1}: Phương Bình cùng Diêu Tuấn tụ hợp ở phía Đông khu căn cứ, trời đã tối.`);
  const junk = ['Trang chủ › Huyền Huyễn › Ma Vật Tế Đàn', 'Màu nền Font chữ Chiều cao dòng', 'MA VẬT TẾ ĐÀN', '‹Chương trước', 'Chương tiếp ›'];
  const pkgFile = (name: string, from: number, to: number, opts: { junkAt?: number[]; skip?: number[]; slug?: string; translate?: number[] } = {}) => {
    const { buildPackage } = require('../src/core/web/package');
    const pkg = buildPackage({
      title: 'Ma Vật Tế Đàn',
      author: null,
      source: `https://metruyenchu.co/truyen/${opts.slug ?? 'ma-vat-te-dan'}/chuong-{n}`,
      host: 'metruyenchu.co',
      chapters: Array.from({ length: to - from + 1 }, (_, i) => from + i)
        .filter((n) => !opts.skip?.includes(n))
        .map((n) => ({
          n,
          title: `Chương ${n}: Tên ${n}`,
          paragraphs: opts.junkAt?.includes(n) ? junk : [...junk.slice(0, 3), `Chương ${n}: Tên ${n}`, ...story(n), ...junk.slice(3)],
          ...(opts.translate?.includes(n) ? { translated: [`Bản dịch mượt chương ${n}.`, '  ', 'Đoạn hai.'] } : {}),
        })),
      ...(opts.translate ? { model: 'claude-haiku-5-5' } : {}),
    });
    const path = join(tmp, name);
    writeFileSync(path, JSON.stringify(pkg));
    return { uri: 'file://' + path, name, size: null, format: 'web' as const };
  };

  it('creates a book from a package, then appends only new chapters from the next one', async () => {
    const svc = require('../src/services/processing');
    const r1 = await svc.importFiles([pkgFile('a.novel.json', 63, 70)]);
    expect(r1.packages[0]).toMatchObject({ added: 8, appended: false, firstAdded: 63, lastAdded: 70 });
    const id = r1.packages[0].bookId;
    const r2 = await svc.importFiles([pkgFile('b.novel.json', 68, 75)]);
    expect(r2.packages[0]).toMatchObject({ bookId: id, added: 5, appended: true, firstAdded: 71, lastAdded: 75 });
    const metas = await repos.ChaptersRepo.listMeta(id);
    expect(metas.map((m) => m.number)).toEqual([63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75]);
    const r3 = await svc.importFiles([pkgFile('c.novel.json', 70, 72)]);
    expect(r3.packages[0].added).toBe(0);
    // Site menus and the repeated title were removed on import.
    const ch = (await repos.ChaptersRepo.getById(metas[0].id))!;
    expect(ch.paragraphs).toEqual(story(63));
  });

  it('skips empty chapters, fills the gap later and repairs junk chapters saved by older versions', async () => {
    const svc = require('../src/services/processing');
    const r1 = await svc.importFiles([pkgFile('d.novel.json', 1, 5, { junkAt: [3], slug: 'truyen-b' })]);
    expect(r1.packages[0].skipped).toEqual([3]);
    const id = r1.packages[0].bookId;
    let metas = await repos.ChaptersRepo.listMeta(id);
    expect(metas.map((m) => m.startPage)).toEqual([1, 2, 4, 5]);
    // A junk chapter saved by an older version of the bookmarklet:
    const all = await repos.ChaptersRepo.getAllEditable(id);
    const ch2 = all.find((c) => c.startPage === 2)!;
    await repos.ChaptersRepo.replaceAll(id, all.map((c) => (c.id === ch2.id ? { ...c, title: 'Chương 2', paragraphs: junk } : c)));
    const r2 = await svc.importFiles([pkgFile('e.novel.json', 2, 3, { slug: 'truyen-b' })]);
    expect(r2.packages[0]).toMatchObject({ bookId: id, added: 1, firstAdded: 3, repaired: [2], skipped: [] });
    metas = await repos.ChaptersRepo.listMeta(id);
    expect(metas.map((m) => m.startPage)).toEqual([1, 2, 3, 4, 5]);
    const fixed = (await repos.ChaptersRepo.getById(ch2.id))!;
    expect(fixed.title).toBe('Chương 2: Tên 2');
    expect(fixed.paragraphs).toEqual(story(2));
  });

  it('replaces a half chapter saved earlier with the complete one', async () => {
    const svc = require('../src/services/processing');
    const r1 = await svc.importFiles([pkgFile('f.novel.json', 1, 3, { slug: 'truyen-c' })]);
    const id = r1.packages[0].bookId;
    const all = await repos.ChaptersRepo.getAllEditable(id);
    const ch2 = all.find((c) => c.startPage === 2)!;
    const half = [...story(2).slice(0, 4), 'Đang tải bình luận...', '⚙️ CÀI ĐẶT TRÌNH ĐỌC TTS', '1.0x'];
    await repos.ChaptersRepo.replaceAll(id, all.map((c) => (c.id === ch2.id ? { ...c, paragraphs: half } : c)));
    const r2 = await svc.importFiles([pkgFile('g.novel.json', 2, 2, { slug: 'truyen-c' })]);
    expect(r2.packages[0]).toMatchObject({ added: 0, repaired: [2] });
    expect((await repos.ChaptersRepo.getById(ch2.id))!.paragraphs).toEqual(story(2));
  });

  it('replaces a chapter saved with its paragraphs out of order', async () => {
    const svc = require('../src/services/processing');
    const r1 = await svc.importFiles([pkgFile('h.novel.json', 1, 2, { slug: 'truyen-d' })]);
    const id = r1.packages[0].bookId;
    const all = await repos.ChaptersRepo.getAllEditable(id);
    const ch1 = all.find((c) => c.startPage === 1)!;
    const mixed = [...story(1)].reverse();
    await repos.ChaptersRepo.replaceAll(id, all.map((c) => (c.id === ch1.id ? { ...c, paragraphs: mixed } : c)));
    const r2 = await svc.importFiles([pkgFile('i.novel.json', 1, 2, { slug: 'truyen-d' })]);
    expect(r2.packages[0]).toMatchObject({ added: 0, repaired: [1] });
    expect((await repos.ChaptersRepo.getById(ch1.id))!.paragraphs).toEqual(story(1));
  });

  it('restores a lost first paragraph on re-import', async () => {
    const svc = require('../src/services/processing');
    const r1 = await svc.importFiles([pkgFile('j.novel.json', 1, 1, { slug: 'truyen-e' })]);
    const id = r1.packages[0].bookId;
    const all = await repos.ChaptersRepo.getAllEditable(id);
    await repos.ChaptersRepo.replaceAll(id, all.map((c) => ({ ...c, paragraphs: story(1).slice(1) })));
    const r2 = await svc.importFiles([pkgFile('k.novel.json', 1, 1, { slug: 'truyen-e' })]);
    expect(r2.packages[0]).toMatchObject({ added: 0, repaired: [1] });
    expect((await repos.ChaptersRepo.getById(all[0].id))!.paragraphs).toEqual(story(1));
  });

  it('saves translated chapters from the "Dịch truyện" page as the smooth version', async () => {
    const svc = require('../src/services/processing');
    const r1 = await svc.importFiles([pkgFile('t1.novel.json', 1, 3, { slug: 'truyen-dich' })]);
    const id = r1.packages[0].bookId;
    const r2 = await svc.importFiles([pkgFile('t2.novel.json', 1, 4, { slug: 'truyen-dich', translate: [2, 3, 4] })]);
    expect(r2.packages[0]).toMatchObject({ bookId: id, added: 1, translated: [2, 3, 4] });
    const metas = await repos.ChaptersRepo.listMeta(id);
    const ch2 = metas.find((m) => m.startPage === 2)!;
    const p = await repos.PolishedRepo.get(ch2.id);
    expect(p).toMatchObject({ bookId: id, paragraphs: ['Bản dịch mượt chương 2.', 'Đoạn hai.'], model: 'claude-haiku-5-5' });
    expect((await repos.PolishedRepo.ids(id)).size).toBe(3);
    // The original text stays untouched.
    expect((await repos.ChaptersRepo.getById(ch2.id))!.paragraphs).toEqual(story(2));
  });

  it('rejects JSON that is not a package', async () => {
    const svc = require('../src/services/processing');
    const path = join(tmp, 'x.json');
    writeFileSync(path, '{"hello": 1}');
    const r = await svc.importFiles([{ uri: 'file://' + path, name: 'x.json', size: null, format: 'web' }]);
    expect(r.rejected[0].reason).toMatch(/gói truyện/);
  });
});
