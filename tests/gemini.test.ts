import { GeminiError, buildUserMessage, modelPlan, parseNumbered, pickModel, planBatches, smoothChapters, smoothParagraphs } from '../src/services/gemini';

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
    const gemma = ['models/gemma-3-27b-it', 'models/gemma-4-26b-a4b-it', 'models/gemma-4-31b-it', 'models/gemma-3n-e4b-it', 'models/gemini-3.8-flash', 'models/embeddinggemma-300m'];
    expect(pickModel(gemma, 'gemma')).toBe('gemma-4-26b-a4b-it'); // fastest of the newest
    expect(pickModel(['models/gemma-3-4b-it', 'models/gemma-3-27b-it', 'models/gemma-3-12b-it'], 'gemma')).toBe('gemma-3-27b-it');
    expect(pickModel(['models/gemini-3.8-flash'], 'gemma')).toBeNull();
    // Fallbacks for overloaded servers: other Gemma versions, then Flash-Lite.
    expect(modelPlan([...gemma, 'models/gemini-3.8-flash-lite'], 'gemma')).toEqual(['gemma-4-26b-a4b-it', 'gemma-4-31b-it', 'gemma-3-27b-it', 'gemini-3.8-flash-lite']);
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
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse');
    expect(calls[0].init.headers['x-goog-api-key']).toBe('AIza-test');
    expect(calls[0].url).not.toContain('AIza');
    const body = JSON.parse(calls[0].init.body);
    expect(body.systemInstruction.parts[0].text).toContain('Cánh cửa bật tung sau một cú đá của hắn.');
    // Keeps the convert's forms of address (ta/ngươi…), never tôi/bạn.
    expect(body.systemInstruction.parts[0].text).toMatch(/GIỮ NGUYÊN cách xưng hô của bản convert: ta, ngươi, hắn, nàng/);
    expect(body.systemInstruction.parts[0].text).toMatch(/KHÔNG đổi sang tôi, bạn/);
  });
  it('Gemma: the instructions go into the message (no separate system instruction)', async () => {
    let body: any = null;
    (global as any).fetch = jest.fn(async (_url: string, init: any) => {
      body = JSON.parse(init.body);
      return ok('[1] Thanh kiếm của hắn rơi xuống đất.');
    });
    await smoothParagraphs(['Hắn đích kiếm rơi xuống đất.'], { apiKey: 'k', model: 'gemma-4-31b-it', glossary: '' });
    expect(body.systemInstruction).toBeUndefined();
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' }); // think less = answer sooner
    expect(body.contents[0].parts[0].text).toMatch(/^Bạn là dịch giả[\s\S]*GIỮ NGUYÊN cách xưng hô[\s\S]*---\n\nDịch mượt các đoạn sau:\n\n\[1\] Hắn đích kiếm/);
  });
  it('Gemma: if "think less" is refused, retries without it', async () => {
    const bodies: any[] = [];
    (global as any).fetch = jest.fn(async (_url: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1 ? err(400, { error: { message: 'Thinking level is not supported for this model.' } }) : ok('[1] xong');
    });
    expect(await smoothParagraphs(['a'], { apiKey: 'k', model: 'gemma-4-26b-a4b-it', glossary: '' })).toEqual(['xong']);
    expect(bodies[0].generationConfig.thinkingConfig).toBeDefined();
    expect(bodies[1].generationConfig.thinkingConfig).toBeUndefined();
  });
  it('reads a streamed answer, skipping the model\'s thoughts, with live progress', async () => {
    const events = [
      { candidates: [{ content: { parts: [{ text: 'suy nghĩ…', thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: '[1] Thanh kiếm ' }] } }] },
      { candidates: [{ content: { parts: [{ text: 'của hắn.\n[2] Cánh cửa bật tung.' }] }, finishReason: 'STOP' }] },
    ];
    const enc = new TextEncoder();
    (global as any).fetch = jest.fn(async () => {
      const stream = new ReadableStream({
        start(c) {
          for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\r\n\r\n`));
          c.close();
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    const seen: { chars: number; thinking: boolean }[] = [];
    const out = await smoothParagraphs(['a', 'b'], { apiKey: 'k', model: 'gemini-3.8-flash', glossary: '', onProgress: (p) => seen.push(p) });
    expect(out).toEqual(['Thanh kiếm của hắn.', 'Cánh cửa bật tung.']);
    expect(seen[0]).toEqual({ chars: 0, thinking: true });
    expect(seen[seen.length - 1].chars).toBeGreaterThan(seen[1].chars);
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

describe('2–3 chapters per request', () => {
  it('groups chapters by count and length', () => {
    expect(planBatches([5000, 6000, 7000, 8000, 30000, 4000])).toEqual([[0, 1, 2], [3], [4], [5]]);
    expect(planBatches([9000, 9000, 9000, 9000])).toEqual([[0, 1], [2, 3]]);
  });
  it('translates three chapters with ONE request and splits the answer back', async () => {
    const calls: string[] = [];
    (global as any).fetch = jest.fn(async (_url: string, init: any) => {
      const user = JSON.parse(init.body).contents[0].parts[0].text as string;
      calls.push(user);
      const lines = [...user.matchAll(/^\[(\d+)\] (.*)$/gm)].map((m) => `[${m[1]}] ✎ ${m[2]}`);
      return ok(lines.join('\n'));
    });
    const chapters = [1, 2, 3].map((c) => ({ title: `Chương ${c}`, paragraphs: [`c${c} đoạn một`, `c${c} đoạn hai`] }));
    const out = await smoothChapters(chapters, { apiKey: 'k', model: 'm', glossary: '' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('### Chương 2\n[3] c2 đoạn một\n[4] c2 đoạn hai');
    expect(out).toEqual(chapters.map((c) => c.paragraphs.map((p) => `✎ ${p}`)));
  });
  it('marks an incomplete chapter so it can be redone alone', async () => {
    (global as any).fetch = jest.fn(async () => ok('[1] ✎ a1\n[2] ✎ a2\n[3] ✎ b1'));
    const out = await smoothChapters(
      [
        { title: 'A', paragraphs: ['a1', 'a2'] },
        { title: 'B', paragraphs: ['b1', 'b2', 'b3', 'b4'] },
      ],
      { apiKey: 'k', model: 'm', glossary: '' },
    );
    expect(out).toEqual([['✎ a1', '✎ a2'], null]);
  });
});
