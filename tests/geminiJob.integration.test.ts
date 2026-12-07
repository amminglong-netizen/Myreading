/** "Dịch mượt" job against a mocked Gemini API: overloaded servers, model fallback. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.mock('expo-sqlite', () => require('./mocks/expo-sqlite'));
jest.mock('expo-file-system', () => require('./mocks/expo-file-system'));

const g = globalThis as any;
const tmp = mkdtempSync(join(tmpdir(), 'novel-gemini-'));
g.__SQLITE_DIR__ = tmp;
g.__FS_ROOT__ = tmp;

const calls: string[] = [];
let overloaded = new Set<string>();
g.fetch = jest.fn(async (url: string, init?: any) => {
  if (url.includes('/models?')) {
    const models = ['gemma-4-26b-a4b-it', 'gemma-4-31b-it', 'gemini-3.8-flash-lite'].map((m) => ({ name: `models/${m}`, supportedGenerationMethods: ['generateContent'] }));
    return { ok: true, status: 200, json: async () => ({ models }) };
  }
  const model = /models\/([^:]+):/.exec(url)![1];
  calls.push(model);
  if (overloaded.has(model)) return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({ error: { code: 503, message: 'The model is overloaded. Please try again later.', status: 'UNAVAILABLE' } }) };
  const user = JSON.parse(init.body).contents[0].parts[0].text as string;
  const lines = [...user.matchAll(/^\[(\d+)\] (.*)$/gm)].map((m) => `[${m[1]}] ✎ ${m[2]}`);
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: lines.join('\n') }] }, finishReason: 'STOP' }] }) };
});

describe('Dịch mượt job', () => {
  let bookId = '';
  beforeAll(async () => {
    const gem = require('../src/services/gemini');
    gem.retryTiming.overloaded = [1, 1];
    gem.retryTiming.minuteBase = 1;
    const { importWebPackage } = require('../src/services/webBooks');
    const { buildPackage } = require('../src/core/web/package');
    const story = (n: number) => Array.from({ length: 6 }, (_, i) => `Chương ${n} đoạn ${i + 1}: Phương Bình cùng Diêu Tuấn tụ hợp ở phía Đông khu căn cứ, trời đã tối dần.`);
    const pkg = buildPackage({
      title: 'Thử Gemini',
      author: null,
      source: 'https://metruyenchu.co/truyen/thu-gemini/chuong-{n}',
      host: 'metruyenchu.co',
      chapters: [1, 2, 3].map((n) => ({ n, title: `Chương ${n}: Tên ${n}`, paragraphs: story(n) })),
    });
    bookId = (await importWebPackage(pkg)).bookId;
    await gem.setGeminiSettings({ apiKey: 'AIza-test-key-0123456789' });
  });

  it('retries an overloaded model, then switches to the next one and finishes', async () => {
    const gem = require('../src/services/gemini');
    const repos = require('../src/storage/repositories');
    overloaded = new Set(['gemma-4-26b-a4b-it']);
    calls.length = 0;
    const n = await gem.smoothRange(bookId, 0, 2);
    expect(n).toBe(2);
    // 1 try + 2 retries on the overloaded model, then the other Gemma for both chapters.
    expect(calls).toEqual(['gemma-4-26b-a4b-it', 'gemma-4-26b-a4b-it', 'gemma-4-26b-a4b-it', 'gemma-4-31b-it', 'gemma-4-31b-it']);
    const metas = await repos.ChaptersRepo.listMeta(bookId);
    const p = await repos.PolishedRepo.get(metas[0].id);
    expect(p.model).toBe('gemma-4-31b-it');
    expect(p.paragraphs[0]).toMatch(/^✎ Chương 1 đoạn 1/);
  });

  it('when every model is overloaded, says so clearly', async () => {
    const gem = require('../src/services/gemini');
    overloaded = new Set(['gemma-4-26b-a4b-it', 'gemma-4-31b-it', 'gemini-3.8-flash-lite']);
    await expect(gem.smoothRange(bookId, 2, 1)).rejects.toThrow(/quá tải.*Đã thử 3 model/);
    expect(gem.useSmoothJob.getState().error).toMatch(/quá tải/);
  });
});
