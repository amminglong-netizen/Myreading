/** Dictionary files and the on-device dictionary service (SQLite mock): persistence, import, cache. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isFresh, recordChange } from '../src/core/dict/cache';
import { detectFormat, parseDelimited, parseDictFile, planImport, toCsv, toJson, toTxt } from '../src/core/dict/format';

jest.mock('expo-sqlite', () => require('./mocks/expo-sqlite'));
jest.mock('expo-file-system', () => require('./mocks/expo-file-system'));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

const g = globalThis as any;
const tmp = mkdtempSync(join(tmpdir(), 'novel-dict-'));
g.__SQLITE_DIR__ = tmp;
g.__FS_ROOT__ = tmp;

describe('dictionary files', () => {
  it('reads the JSON schema from the brief (array context = genres) and loose JSON', () => {
    const f = parseDictFile(
      'vi.json',
      JSON.stringify({
        version: 1,
        language: 'zh-VI',
        name: 'Thử',
        license: 'MIT',
        dictionary: [
          { source: '无奈', target: 'bất đắc dĩ', category: 'common', priority: 10, context: [], enabled: true },
          { source: '修为', target: 'tu vi', category: 'cultivation', priority: 10, context: ['cultivation', 'xianxia'], enabled: true },
          { target: 'thiếu nguồn' },
        ],
      }),
    );
    expect(f.format).toBe('json');
    expect(f.meta).toMatchObject({ name: 'Thử', license: 'MIT' });
    expect(f.invalid).toBe(1);
    expect(f.entries[0]).toEqual({ source: '无奈', target: 'bất đắc dĩ', category: 'vietphrase', priority: 10 });
    expect(f.entries[1]).toMatchObject({ category: 'term', context: { genres: ['tu-tien'] } });
    expect(parseDictFile('x.json', '{"thủ cơ":"điện thoại"}').entries).toEqual([{ source: 'thủ cơ', target: 'điện thoại', category: 'vietphrase' }]);
    expect(parseDictFile('x.json', '{oops').errors[0]).toMatch(/JSON/);
  });

  it('reads TXT with Vietphrase alternatives, fields and directives', () => {
    const f = parseDictFile(
      'vp.txt',
      ['# ghi chú', '## category: name', 'Lâm Phàm=Lâm Phạm', '## category:', '大家=mọi người/đại gia', 'khủng bố=đáng sợ | notafter=phần tử,tấn công | priority=5', 'sai dòng'].join('\n'),
    );
    expect(f.entries).toEqual([
      { source: 'Lâm Phàm', target: 'Lâm Phạm', category: 'name' },
      { source: '大家', target: 'mọi người', alts: ['đại gia'], category: 'vietphrase' },
      { source: 'khủng bố', target: 'đáng sợ', category: 'vietphrase', priority: 5, context: { notAfter: ['phần tử', 'tấn công'] } },
    ]);
    expect(f.invalid).toBe(1);
  });

  it('reads CSV (quotes, header) and TSV; detects formats', () => {
    expect(parseDelimited('a,"b, c","d ""e"""\n1,2,3', ',')).toEqual([['a', 'b, c', 'd "e"'], ['1', '2', '3']]);
    const csv = parseDictFile('d.csv', 'source,target,category,after\nthủ cơ,điện thoại,vietphrase,\nmột cảnh giới,mức,expression,cực kỳ;vô cùng');
    expect(csv.entries[1]).toMatchObject({ source: 'một cảnh giới', target: 'mức', category: 'expression', context: { after: ['cực kỳ', 'vô cùng'] } });
    const tsv = parseDictFile('d.tsv', 'phụ thân\tcha\nmẫu thân\tmẹ');
    expect(tsv.entries.map((e) => e.target)).toEqual(['cha', 'mẹ']);
    expect(detectFormat('x', '[{"source":"a"}]')).toBe('json');
    expect(detectFormat('x', 'a=b')).toBe('txt');
  });

  it('round-trips through JSON, CSV, TSV and TXT', () => {
    const entries = [
      { id: '1', source: 'khủng bố', target: 'đáng sợ', alts: ['kinh khủng'], category: 'context' as const, tags: ['x'], priority: 3, context: { notAfter: ['phần tử'], genres: ['do-thi'] } },
      { id: '2', source: 'a, "b"', target: 'c', category: 'name' as const, enabled: false },
    ];
    for (const [name, text] of [['r.json', toJson(entries, { name: 'r' })], ['r.csv', toCsv(entries)], ['r.tsv', toCsv(entries, '\t')], ['r.txt', toTxt(entries)]] as const) {
      const back = parseDictFile(name, text).entries;
      expect(back[0]).toMatchObject({ source: 'khủng bố', target: 'đáng sợ', alts: ['kinh khủng'], category: 'context', priority: 3, context: { notAfter: ['phần tử'], genres: ['do-thi'] } });
      expect(back[1]).toMatchObject({ target: 'c', category: 'name', enabled: false });
    }
  });

  it('splits an import into new, duplicate and conflicting entries', () => {
    const existing = [
      { id: 'b1', source: 'thủ cơ', target: 'điện thoại', layer: 'builtin', packName: 'Có sẵn' },
      { id: 'u1', source: 'Lâm Phàm', target: 'Lâm Phạm', layer: 'user', packName: 'Của tôi' },
    ];
    const plan = planImport(
      [
        { source: 'Thủ cơ', target: 'Điện thoại', category: 'vietphrase' },
        { source: 'Lâm Phàm', target: 'Lâm Phàm', category: 'name' },
        { source: 'mới', target: 'new', category: 'vietphrase' },
        { source: 'mới', target: 'newer', category: 'vietphrase' },
      ],
      existing,
    );
    expect(plan.duplicates).toBe(1);
    expect(plan.conflicts).toEqual([expect.objectContaining({ source: 'Lâm Phàm', existing: expect.objectContaining({ id: 'u1', layer: 'user' }) })]);
    expect(plan.fresh).toEqual([{ source: 'mới', target: 'newer', category: 'vietphrase' }]);
    expect(plan.internalDuplicates).toBe(1);
  });
});

describe('cache invalidation', () => {
  it('a cached chapter goes stale only when a change touches a phrase in it', () => {
    let log = { rev: 0, changes: [], oldestRev: 0 } as ReturnType<typeof recordChange>;
    const text = 'phụ thân nói với lâm phàm';
    log = recordChange(log, ['Lâm Phàm']);
    expect(isFresh(log, 0, text)).toBe(false);
    expect(isFresh(log, 1, text)).toBe(true);
    log = recordChange(log, ['thủ cơ']);
    expect(isFresh(log, 1, text)).toBe(true);
    log = recordChange(log, ['một bên * một bên']);
    expect(isFresh(log, 1, text)).toBe(true);
    log = recordChange(log, '*');
    expect(isFresh(log, 3, text)).toBe(false);
    expect(isFresh(log, 4, text)).toBe(true);
  });
  it('a cache older than the kept log is stale', () => {
    let log = { rev: 0, changes: [], oldestRev: 0 } as ReturnType<typeof recordChange>;
    for (let i = 0; i < 350; i++) log = recordChange(log, [`x${i}`]);
    expect(isFresh(log, 5, 'nothing relevant')).toBe(false);
    expect(isFresh(log, 340, 'nothing relevant')).toBe(true);
  });
});

describe('dictionary service (stored on the device)', () => {
  let svc: typeof import('../src/services/dictionary');
  let repos: typeof import('../src/storage/repositories');
  let bookId = '';

  beforeAll(async () => {
    repos = require('../src/storage/repositories');
    // Lists from the earlier version, to be migrated.
    await repos.SettingsRepo.set('thuanviet:global', { text: 'linh thạch = đá linh khí\n# ghi chú\nthủ hạ: cấp dưới' });
    bookId = 'book-dict-1';
    await repos.BooksRepo.insert({ id: bookId, title: 'Truyện thử', author: null, format: 'web', fileName: 'thu.novel.json', filePath: '', fileSize: 0, fileHash: '', pageCount: 0, status: 'ready', sourceUrl: 'https://x/truyen/thu' } as never);
    await repos.ChaptersRepo.replaceAll(bookId, [
      { number: 1, title: 'Chương 1: Phụ thân', name: null, volume: null, paragraphs: ['Lâm Phàm nhìn thoáng qua linh thạch.', 'Phụ thân hắn cười.'], startPage: 1 },
      { number: 2, title: 'Chương 2', name: null, volume: null, paragraphs: ['Thủ cơ vang lên.'], startPage: 2 },
    ]);
    await repos.SettingsRepo.set(`glossary:${bookId}`, { text: 'Lâm Phàm = Lâm Phạm' });
    svc = require('../src/services/dictionary');
  });

  it('migrates the old global and book lists', async () => {
    const { entries } = await svc.listEntries();
    expect(entries.filter((e) => e.layer === 'user').map((e) => `${e.source}=${e.target}`)).toEqual(['linh thạch=đá linh khí', 'thủ hạ=cấp dưới']);
    await svc.getBookDictInfo(bookId);
    const after = await svc.listEntries();
    expect(after.entries.find((e) => e.source === 'Lâm Phàm')).toMatchObject({ target: 'Lâm Phạm', category: 'name', context: { books: [bookId] } });
    expect(await svc.getBookGlossary(bookId)).toContain('Lâm Phàm = Lâm Phạm');
  });

  it('converts a chapter, saves it and reuses it until a relevant change', async () => {
    const ch = (await repos.ChaptersRepo.getByIndex(bookId, 0))!;
    const a = await svc.convertedChapter(bookId, ch, 'natural');
    expect(a).toMatchObject({ cached: false, title: 'Chương 1: Cha', paragraphs: ['Lâm Phạm liếc nhìn đá linh khí.', 'Cha hắn cười.'] });
    expect((await svc.convertedChapter(bookId, ch, 'natural')).cached).toBe(true);
    // An unrelated change keeps the saved copy…
    await svc.saveEntry({ source: 'thủ cơ', target: 'dế yêu', category: 'vietphrase' });
    expect((await svc.convertedChapter(bookId, ch, 'natural')).cached).toBe(true);
    // …a change to a phrase in this chapter does not.
    await svc.quickSave({ source: 'nhìn thoáng qua', target: 'liếc mắt nhìn', bookId });
    const c = await svc.convertedChapter(bookId, ch, 'natural');
    expect(c).toMatchObject({ cached: false, paragraphs: ['Lâm Phạm liếc mắt nhìn đá linh khí.', 'Cha hắn cười.'] });
    // Another style is converted separately; the stored chapter is untouched.
    expect((await svc.convertedChapter(bookId, ch, 'keep')).paragraphs[1]).toBe('Phụ thân hắn cười.');
    expect((await repos.ChaptersRepo.getByIndex(bookId, 0))!.paragraphs[0]).toBe('Lâm Phàm nhìn thoáng qua linh thạch.');
  });

  it('custom entries override built-in ones; built-in entries are switched off, not deleted', async () => {
    const e1 = await svc.engineFor(bookId, 'natural');
    expect(e1('thủ cơ')).toBe('dế yêu');
    const { entries } = await svc.listEntries();
    const builtin = entries.find((e) => e.layer === 'builtin' && e.source === 'phụ thân')!;
    await svc.deleteEntry(builtin);
    expect((await svc.engineFor(bookId, 'natural'))('phụ thân')).toBe('phụ thân');
    expect((await svc.listEntries()).entries.find((e) => e.id === builtin.id)?.disabled).toBe(true);
    await svc.setEntryEnabled(builtin, true);
    expect((await svc.engineFor(bookId, 'natural'))('phụ thân')).toBe('cha');
    // Editing a built-in entry stores the reader's own version.
    await svc.saveEntry({ ...svc.stripListed(builtin), target: 'bố' }, builtin);
    expect((await svc.engineFor(bookId, 'natural'))('phụ thân')).toBe('bố');
  });

  it('imports with a preview, resolves conflicts, exports and enables/disables packs', async () => {
    const preview = await svc.previewImport([
      { name: 'goi.txt', text: 'ngoạn gia=game thủ\nhoàn toàn mới=brand new\nthủ cơ=điện thoại di động' },
    ]);
    expect(preview.plan.fresh.map((e) => e.source)).toEqual(['hoàn toàn mới']);
    expect(preview.plan.conflicts.map((c) => c.source).sort()).toEqual(['ngoạn gia', 'thủ cơ']);
    const r = await svc.applyImport(preview, { into: 'pack', name: 'Gói thử', conflicts: 'alt' });
    expect(r.added).toBe(1);
    const listed = (await svc.listEntries()).entries;
    expect(listed.find((e) => e.source === 'thủ cơ' && e.layer === 'user')?.alts).toEqual(['điện thoại di động']);
    expect(listed.find((e) => e.source === 'ngoạn gia' && e.layer === 'user')).toMatchObject({ target: 'người chơi', alts: ['game thủ'] });
    const e = await svc.engineFor(null, 'natural');
    expect(e('hoàn toàn mới')).toBe('brand new');
    const pack = (await svc.listEntries()).packs.find((p) => p.name === 'Gói thử')!;
    await svc.setPackEnabled(pack.id, false);
    expect((await svc.engineFor(null, 'natural'))('hoàn toàn mới')).toBe('hoàn toàn mới');

    const userOnly = await svc.exportDict('user', 'json');
    expect(userOnly.filename).toBe('tu-dien-cua-toi.json');
    expect(JSON.parse(userOnly.text).dictionary.some((x: { source: string }) => x.source === 'Lâm Phàm')).toBe(true);
    const all = await svc.exportDict('all', 'csv');
    expect(all.count).toBeGreaterThan(700);
  });

  it('persists after a restart, and backup/restore brings everything back', async () => {
    const before = (await svc.listEntries()).entries.filter((e) => e.layer !== 'builtin').length;
    svc.resetDictForTests();
    const again = (await svc.listEntries()).entries.filter((e) => e.layer !== 'builtin').length;
    expect(again).toBe(before);

    await svc.setBookGenres(bookId, ['urban', 'tu-tien']);
    expect((await svc.getBookDictInfo(bookId)).genres).toEqual(['do-thi', 'tu-tien']);
    const backup = await svc.backupDict([bookId]);
    expect(svc.isBackup(backup.text)).toBe(true);
    await svc.deletePack((await svc.listEntries()).packs.find((p) => p.kind === 'import')!.id);
    await svc.saveEntry({ source: 'sẽ mất', target: 'x', category: 'vietphrase' });
    const r = await svc.restoreDict(backup.text);
    expect(r.packs).toBe(2);
    const restored = (await svc.listEntries()).entries;
    expect(restored.some((e) => e.source === 'sẽ mất')).toBe(false);
    expect(restored.some((e) => e.source === 'hoàn toàn mới')).toBe(true);
    await expect(svc.restoreDict('{"kind":"other"}')).rejects.toThrow('Không phải');
  });

  it('converts a chapter range ahead of reading', async () => {
    const progress: number[] = [];
    const r = await svc.convertRange(bookId, 0, 1, 'natural', (d) => progress.push(d));
    expect(r.converted + r.reused).toBe(2);
    expect(progress).toEqual([1, 2]);
    const again = await svc.convertRange(bookId, 0, 1, 'natural');
    expect(again).toEqual({ converted: 0, reused: 2 });
  });
});
