/**
 * AI editing ("biên tập") of convert text with the Claude API, using the user's own key.
 * Calls go straight from the device to api.anthropic.com (browser calls use the
 * `anthropic-dangerous-direct-browser-access` header; the key never leaves the device otherwise).
 * Paragraphs are numbered so the edited text stays aligned with the original.
 */
import { create } from 'zustand';
import { ChaptersRepo, PolishedRepo, SettingsRepo } from '../storage/repositories';
import type { Chapter } from '../storage/models';

export interface AiModel {
  id: string;
  label: string;
  /** USD per million tokens. */
  input: number;
  output: number;
}

export const AI_MODELS: AiModel[] = [
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5 · nhanh, rẻ', input: 0.1, output: 0.5 },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5 · văn hay hơn', input: 2, output: 10 },
];

export interface AiSettings {
  apiKey: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const AI_DEFAULT: AiSettings = { apiKey: '', model: AI_MODELS[0].id, inputTokens: 0, outputTokens: 0, costUsd: 0 };

export async function getAiSettings(): Promise<AiSettings> {
  return SettingsRepo.get<AiSettings>('ai', AI_DEFAULT);
}

export async function setAiSettings(patch: Partial<AiSettings>): Promise<AiSettings> {
  const next = { ...(await getAiSettings()), ...patch };
  await SettingsRepo.set('ai', next);
  return next;
}

export async function getGlossary(bookId: string): Promise<string> {
  return (await SettingsRepo.get<{ text: string }>(`glossary:${bookId}`, { text: '' })).text;
}

export async function setGlossary(bookId: string, text: string): Promise<void> {
  await SettingsRepo.set(`glossary:${bookId}`, { text });
}

export type AiErrorCode = 'no-key' | 'auth' | 'credit' | 'rate' | 'overloaded' | 'network' | 'bad-output' | 'cancelled';

export class AiError extends Error {
  constructor(
    message: string,
    public code: AiErrorCode,
  ) {
    super(message);
  }
}

// ---------- prompt ----------

export const SYSTEM_PROMPT = `Bạn là biên tập viên truyện mạng tiếng Việt.
Văn bản người dùng gửi là bản "convert": máy dịch từ tiếng Trung sang tiếng Việt, còn giữ trật tự từ và cách nói Hán Việt nên câu cứng, khó đọc.

Nhiệm vụ: viết lại TỪNG ĐOẠN thành tiếng Việt tự nhiên, mượt mà, đúng ngữ pháp, như bản dịch truyện chất lượng.
- Giữ nguyên toàn bộ nội dung, tình tiết, chi tiết, con số, lời thoại và giọng văn. Không tóm tắt, không bỏ ý, không thêm tình tiết, không bình luận.
- Sắp xếp lại trật tự từ cho đúng tiếng Việt (ví dụ "màu xám sương mù" → "sương mù màu xám").
- Xưng hô phù hợp quan hệ nhân vật và bối cảnh (hiện đại hay cổ trang). Giữ tên riêng, chiêu thức, cảnh giới; nếu có bảng tên riêng thì dùng đúng như bảng.
- Giữ dấu ngoặc kép, gạch đầu dòng lời thoại như bản gốc.

Định dạng trả lời: mỗi đoạn trên MỘT dòng, bắt đầu bằng đúng số thứ tự trong ngoặc vuông như đầu vào (ví dụ "[12] ..."), đủ tất cả các số, đúng thứ tự. Không viết thêm bất cứ điều gì khác.`;

export function buildUserMessage(paragraphs: { n: number; text: string }[], glossary: string): string {
  const g = glossary.trim();
  const head = g ? `Bảng tên riêng (bản gốc = cách viết dùng trong bản biên tập):\n${g}\n\n` : '';
  return `${head}Biên tập các đoạn sau:\n\n${paragraphs.map((p) => `[${p.n}] ${p.text}`).join('\n')}`;
}

/** Parses "[n] text" lines. Returns a map n → text. */
export function parseNumbered(output: string): Map<number, string> {
  const map = new Map<number, string>();
  let current: number | null = null;
  for (const raw of output.split('\n')) {
    const line = raw.trim();
    const m = /^\[(\d+)\]\s?(.*)$/.exec(line);
    if (m) {
      current = parseInt(m[1], 10);
      map.set(current, m[2].trim());
    } else if (line && current !== null) {
      // A paragraph that the model wrapped onto several lines.
      map.set(current, `${map.get(current)} ${line}`.trim());
    }
  }
  return map;
}

/** Splits paragraphs into chunks of about `maxChars` (never splitting a paragraph). */
export function chunkParagraphs(paragraphs: string[], maxChars = 4500): { n: number; text: string }[][] {
  const chunks: { n: number; text: string }[][] = [];
  let cur: { n: number; text: string }[] = [];
  let size = 0;
  paragraphs.forEach((text, i) => {
    if (cur.length && size + text.length > maxChars) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push({ n: i + 1, text });
    size += text.length;
  });
  if (cur.length) chunks.push(cur);
  return chunks;
}

// ---------- API ----------

const API = 'https://api.anthropic.com/v1/messages';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ClaudeResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  stopReason: string | null;
}

export async function callClaude(apiKey: string, model: string, system: string, user: string, maxTokens = 16000): Promise<ClaudeResult> {
  if (!apiKey.trim()) throw new AiError('Chưa có khoá Claude API. Hãy nhập khoá trong phần Biên tập.', 'no-key');
  let attempt = 0;
  for (;;) {
    attempt++;
    let res: Response;
    try {
      res = await fetch(API, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey.trim(),
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
      });
    } catch {
      if (attempt < 3) {
        await sleep(1500 * attempt);
        continue;
      }
      throw new AiError('Không kết nối được tới Claude API. Kiểm tra mạng rồi thử lại.', 'network');
    }
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (res.ok) {
      const text = Array.isArray(body?.content) ? body.content.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('') : '';
      return {
        text,
        inputTokens: body?.usage?.input_tokens ?? 0,
        outputTokens: body?.usage?.output_tokens ?? 0,
        stopReason: body?.stop_reason ?? null,
      };
    }
    const msg: string = body?.error?.message ?? '';
    if (res.status === 401 || res.status === 403) throw new AiError('Khoá Claude API không đúng hoặc đã bị thu hồi.', 'auth');
    if (res.status === 400 && /credit|balance|billing/i.test(msg)) {
      throw new AiError('Tài khoản Claude API đã hết số dư. Nạp thêm tại platform.claude.com → Billing.', 'credit');
    }
    if ((res.status === 429 || res.status === 529 || res.status >= 500) && attempt < 4) {
      const retryAfter = Number(res.headers.get('retry-after')) || 0;
      await sleep(Math.max(retryAfter * 1000, 2000 * attempt));
      continue;
    }
    if (res.status === 429) throw new AiError('Gửi quá nhiều yêu cầu — đợi một lát rồi thử lại.', 'rate');
    if (res.status === 529 || res.status >= 500) throw new AiError('Claude đang quá tải, hãy thử lại sau.', 'overloaded');
    throw new AiError(`Claude API báo lỗi ${res.status}${msg ? `: ${msg}` : ''}.`, 'network');
  }
}

function cost(model: string, input: number, output: number): number {
  const m = AI_MODELS.find((x) => x.id === model) ?? AI_MODELS[0];
  return (input * m.input + output * m.output) / 1_000_000;
}

/** Edits a chapter's paragraphs. Paragraph count and order are preserved. */
export async function polishParagraphs(
  paragraphs: string[],
  opts: { apiKey: string; model: string; glossary: string; onChunk?: (done: number, total: number) => void },
): Promise<{ paragraphs: string[]; inputTokens: number; outputTokens: number }> {
  const chunks = chunkParagraphs(paragraphs);
  const out = [...paragraphs];
  let inputTokens = 0;
  let outputTokens = 0;
  let missing = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const r = await callClaude(opts.apiKey, opts.model, SYSTEM_PROMPT, buildUserMessage(chunk, opts.glossary));
    inputTokens += r.inputTokens;
    outputTokens += r.outputTokens;
    const map = parseNumbered(r.text);
    for (const p of chunk) {
      const t = map.get(p.n);
      if (t && t.length > 0) out[p.n - 1] = t;
      else missing++;
    }
    opts.onChunk?.(i + 1, chunks.length);
  }
  if (paragraphs.length > 0 && missing / paragraphs.length > 0.3) {
    throw new AiError('Kết quả biên tập bị thiếu nhiều đoạn nên không được lưu. Hãy thử lại hoặc đổi model.', 'bad-output');
  }
  return { paragraphs: out, inputTokens, outputTokens };
}

// ---------- chapter jobs ----------

interface AiJobState {
  running: { bookId: string; done: number; total: number; current: string } | null;
  error: string | null;
  cancel: boolean;
  version: number;
}

export const useAiJob = create<AiJobState>(() => ({ running: null, error: null, cancel: false, version: 0 }));

export async function polishChapter(bookId: string, chapter: Chapter): Promise<void> {
  const ai = await getAiSettings();
  if (!ai.apiKey) throw new AiError('Chưa có khoá Claude API.', 'no-key');
  const glossary = await getGlossary(bookId);
  const r = await polishParagraphs(chapter.paragraphs, { apiKey: ai.apiKey, model: ai.model, glossary });
  await PolishedRepo.put({ chapterId: chapter.id, bookId, paragraphs: r.paragraphs, model: ai.model, createdAt: Date.now() });
  const latest = await getAiSettings();
  await setAiSettings({
    inputTokens: latest.inputTokens + r.inputTokens,
    outputTokens: latest.outputTokens + r.outputTokens,
    costUsd: latest.costUsd + cost(ai.model, r.inputTokens, r.outputTokens),
  });
}

/** Edits chapters [fromIdx, fromIdx + count) that are not edited yet (or all, with `force`). */
export async function polishRange(bookId: string, fromIdx: number, count: number, force = false): Promise<number> {
  if (useAiJob.getState().running) throw new AiError('Đang biên tập chương khác, hãy đợi xong.', 'rate');
  const done = force ? new Set<string>() : await PolishedRepo.ids(bookId);
  const metas = (await ChaptersRepo.listMeta(bookId)).slice(fromIdx, fromIdx + count).filter((m) => !done.has(m.id));
  useAiJob.setState({ running: { bookId, done: 0, total: metas.length, current: metas[0]?.title ?? '' }, error: null, cancel: false });
  let n = 0;
  try {
    for (const m of metas) {
      if (useAiJob.getState().cancel) break;
      useAiJob.setState((s) => ({ running: s.running && { ...s.running, current: m.title } }));
      const ch = await ChaptersRepo.getById(m.id);
      if (ch && ch.paragraphs.length) await polishChapter(bookId, ch);
      n++;
      useAiJob.setState((s) => ({ running: s.running && { ...s.running, done: n }, version: s.version + 1 }));
    }
  } catch (e) {
    useAiJob.setState({ error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    useAiJob.setState({ running: null, cancel: false });
  }
  return n;
}

export function cancelPolish() {
  useAiJob.setState({ cancel: true });
}

export function estimateCostPerChapter(model: string, chars = 6000): number {
  // Vietnamese ≈ 1 token per 2.2 characters; input ≈ output.
  const tokens = chars / 2.2;
  return cost(model, tokens + 700, tokens);
}
