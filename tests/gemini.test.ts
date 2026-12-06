import { GeminiError, buildUserMessage, parseNumbered, pickModel, smoothParagraphs } from '../src/services/gemini';

jest.mock('expo-sqlite', () => ({}));

const ok = (text: string) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }) });
const err = (status: number, body: unknown) => ({ ok: false, status, headers: { get: () => null }, json: async () => body });

afterEach(() => {
  (global as any).fetch = undefined;
});

describe('Gemini dịch mượt', () => {
  it('picks the newest Flash (or Flash-Lite) text model', () => {
    const names = ['models/gemini-3.6-flash', 'models/gemini-3.8-flash', 'models/gemini-3.8-flash-lite', 'models/gemini-3.8-flash-image', 'models/gemini-4-argon', 'models/embedding-001', 'models/gemini-3.9-flash-preview'];
    expect(pickModel(names, false)).toBe('gemini-3.9-flash-preview');
    expect(pickModel(names.filter((n) => !/preview/.test(n)), false)).toBe('gemini-3.8-flash');
    expect(pickModel(names, true)).toBe('gemini-3.8-flash-lite');
    expect(pickModel(['models/gemini-4-argon'], false)).toBeNull();
  });
  it('numbers paragraphs and reads the answer back line by line', () => {
    expect(buildUserMessage([{ n: 1, text: 'a' }, { n: 2, text: 'b' }], 'Lâm Phàm = Lâm Phạm')).toContain('Lâm Phàm = Lâm Phạm\n\nDịch mượt các đoạn sau:\n\n[1] a\n[2] b');
    expect([...parseNumbered('[1] Một\n[2] Hai\ntiếp hai\n[3] Ba')]).toEqual([
      [1, 'Một'],
      [2, 'Hai tiếp hai'],
      [3, 'Ba'],
    ]);
  });
  it('sends the key in a header and keeps paragraph order', async () => {
    const calls: any[] = [];
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return ok('[1] Thanh kiếm của hắn rơi xuống đất.\n[2] Cánh cửa bật tung.');
    });
    const out = await smoothParagraphs(['Hắn đích kiếm rơi xuống đất.', 'Cái kia đạo cửa bị đá văng.'], { apiKey: 'AIza-test', model: 'gemini-3.8-flash', glossary: '' });
    expect(out).toEqual(['Thanh kiếm của hắn rơi xuống đất.', 'Cánh cửa bật tung.']);
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
    expect(calls[0].init.headers['x-goog-api-key']).toBe('AIza-test');
    expect(calls[0].url).not.toContain('AIza');
    const body = JSON.parse(calls[0].init.body);
    expect(body.systemInstruction.parts[0].text).toContain('Cánh cửa bật tung sau một cú đá của hắn.');
  });
  it('explains a finished daily quota, a content block and missing paragraphs', async () => {
    (global as any).fetch = jest.fn(async () => err(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, GenerateRequestsPerDayPerProjectPerModel' } }));
    await expect(smoothParagraphs(['x'], { apiKey: 'k', model: 'm', glossary: '' })).rejects.toMatchObject({ code: 'quota-day' });
    (global as any).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }) }));
    await expect(smoothParagraphs(['x'], { apiKey: 'k', model: 'm', glossary: '' })).rejects.toMatchObject({ code: 'blocked' });
    (global as any).fetch = jest.fn(async () => ok('[1] chỉ một đoạn'));
    await expect(smoothParagraphs(['a', 'b', 'c'], { apiKey: 'k', model: 'm', glossary: '' })).rejects.toBeInstanceOf(GeminiError);
    (global as any).fetch = jest.fn(async () => err(403, { error: { message: 'Permission denied' } }));
    await expect(smoothParagraphs(['x'], { apiKey: 'k', model: 'm', glossary: '' })).rejects.toMatchObject({ code: 'auth' });
  });
});
