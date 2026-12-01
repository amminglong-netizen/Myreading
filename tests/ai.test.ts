import { AiError, buildUserMessage, chunkParagraphs, parseNumbered, polishParagraphs, SYSTEM_PROMPT } from '../src/services/ai';

jest.mock('expo-sqlite', () => ({}));

function reply(text: string, status = 200, extra: Record<string, unknown> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => (status === 200 ? { content: [{ type: 'thinking', thinking: '…' }, { type: 'text', text }], usage: { input_tokens: 100, output_tokens: 80 }, stop_reason: 'end_turn' } : { error: { message: String(extra.message ?? '') } }),
  };
}

describe('AI editing helpers', () => {
  it('numbers paragraphs and adds the glossary', () => {
    const msg = buildUserMessage([{ n: 1, text: 'A' }, { n: 2, text: 'B' }], 'Diêu Tuấn = Diêu Tuấn');
    expect(msg).toContain('Bảng tên riêng');
    expect(msg).toContain('[1] A\n[2] B');
    expect(SYSTEM_PROMPT).toContain('[12]');
  });
  it('parses numbered output, joining wrapped lines', () => {
    const m = parseNumbered('[1] Một.\n[2] Hai\ntiếp theo.\n\n[3] Ba.');
    expect([...m.entries()]).toEqual([[1, 'Một.'], [2, 'Hai tiếp theo.'], [3, 'Ba.']]);
  });
  it('chunks without splitting paragraphs', () => {
    const paras = Array.from({ length: 10 }, () => 'x'.repeat(1000));
    const chunks = chunkParagraphs(paras, 3000);
    expect(chunks.map((c) => c.length)).toEqual([3, 3, 3, 1]);
    expect(chunks.flat().map((p) => p.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe('polishParagraphs (Claude API mocked)', () => {
  const g = globalThis as any;
  afterEach(() => jest.restoreAllMocks());

  it('calls the Messages API from the browser with the right headers and keeps alignment', async () => {
    const calls: any[] = [];
    g.fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return reply('[1] Sương mù màu xám xuất hiện.\n[3] Người chết sống lại.\n[4] Hết.');
    });
    const r = await polishParagraphs(['Màu xám sương mù xuất hiện.', 'Đoạn hai.', 'Người chết sống lại.', 'Hết rồi.'], { apiKey: 'sk-ant-x', model: 'claude-haiku-5-5', glossary: '' });
    expect(r.paragraphs).toEqual(['Sương mù màu xám xuất hiện.', 'Đoạn hai.', 'Người chết sống lại.', 'Hết.']); // missing [2] keeps the original
    expect(r.inputTokens).toBe(100);
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    const h = calls[0].init.headers;
    expect(h['x-api-key']).toBe('sk-ant-x');
    expect(h['anthropic-version']).toBe('2023-06-01');
    expect(h['anthropic-dangerous-direct-browser-access']).toBe('true');
    const body = JSON.parse(calls[0].init.body);
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.system).toBe(SYSTEM_PROMPT);
  });

  it('refuses to save when most paragraphs are missing', async () => {
    g.fetch = jest.fn(async () => reply('Xin lỗi, tôi không thể.'));
    await expect(polishParagraphs(['a', 'b', 'c'], { apiKey: 'sk-ant-x', model: 'claude-haiku-5-5', glossary: '' })).rejects.toMatchObject({ code: 'bad-output' });
  });

  it('maps API errors to clear messages', async () => {
    g.fetch = jest.fn(async () => reply('', 401));
    await expect(polishParagraphs(['a'], { apiKey: 'sk-ant-bad', model: 'm', glossary: '' })).rejects.toMatchObject({ code: 'auth' });
    g.fetch = jest.fn(async () => reply('', 400, { message: 'Your credit balance is too low' }));
    await expect(polishParagraphs(['a'], { apiKey: 'sk-ant-x', model: 'm', glossary: '' })).rejects.toMatchObject({ code: 'credit' });
    await expect(polishParagraphs(['a'], { apiKey: '', model: 'm', glossary: '' })).rejects.toBeInstanceOf(AiError);
  });

  it('retries when Claude is overloaded', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    let n = 0;
    g.fetch = jest.fn(async () => (++n === 1 ? reply('', 529) : reply('[1] Ổn.')));
    const p = polishParagraphs(['a'], { apiKey: 'sk-ant-x', model: 'm', glossary: '' });
    await jest.advanceTimersByTimeAsync(5000);
    await expect(p).resolves.toMatchObject({ paragraphs: ['Ổn.'] });
    expect(n).toBe(2);
    jest.useRealTimers();
  });
});
