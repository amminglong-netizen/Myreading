/**
 * "Dịch mượt" with Google Gemini (the reader's own free API key): rewrites convert text into
 * natural Vietnamese, chapter by chapter. Results are stored on the device (read offline).
 * Paragraphs are numbered "[n]" so the result lines up with the original paragraph by paragraph.
 */
import { create } from 'zustand';
import type { Chapter } from '../storage/models';
import { ChaptersRepo, PolishedRepo, SettingsRepo } from '../storage/repositories';
import { getBookDict } from './thuanViet';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export interface GeminiSettings {
  apiKey: string;
  /** Model id without the "models/" prefix; empty = pick automatically. */
  model: string;
  /** Prefer the lighter model (more free requests per day). */
  lite: boolean;
  chapters: number;
}

const DEFAULTS: GeminiSettings = { apiKey: '', model: '', lite: false, chapters: 0 };

export async function getGeminiSettings(): Promise<GeminiSettings> {
  return SettingsRepo.get<GeminiSettings>('gemini', DEFAULTS);
}

export async function setGeminiSettings(patch: Partial<GeminiSettings>): Promise<GeminiSettings> {
  const next = { ...(await getGeminiSettings()), ...patch };
  await SettingsRepo.set('gemini', next);
  return next;
}

export type GeminiErrorCode = 'no-key' | 'auth' | 'quota-day' | 'rate' | 'blocked' | 'network' | 'bad-output' | 'model';

export class GeminiError extends Error {
  constructor(
    message: string,
    public code: GeminiErrorCode,
  ) {
    super(message);
  }
}

// ---------- prompt ----------

export const SYSTEM_PROMPT = `Bạn là dịch giả - biên tập viên truyện mạng tiếng Việt.
Văn bản người dùng gửi là bản "convert": máy dịch từ tiếng Trung, còn giữ trật tự từ và cách nói Hán Việt nên câu cứng, khó đọc.

Nhiệm vụ: viết lại TỪNG ĐOẠN thành tiếng Việt tự nhiên, mượt mà như bản dịch truyện chất lượng.
- Đảo trật tự định ngữ, trạng ngữ theo thói quen tiếng Việt; lược từ thừa ("đích", "liền", "cái" vô nghĩa).
- Thay "cái" và lượng từ Trung bằng lượng từ tiếng Việt phù hợp (thanh kiếm, cánh cửa, tòa lầu, ngọn núi...).
- Câu bị động "bị" kiểu Trung nên chuyển thành câu chủ động hoặc cách nói tự nhiên.
- Giảm lặp đại từ; chọn từ thuần Việt hợp ngữ cảnh, giữ từ Hán Việt khi đó là thuật ngữ (cảnh giới, công pháp, chiêu thức) hoặc hợp không khí cổ trang.
- Giữ nguyên toàn bộ nội dung, tình tiết, con số, lời thoại và giọng văn. Không tóm tắt, không bỏ ý, không thêm tình tiết, không bình luận.
- Xưng hô phù hợp quan hệ nhân vật và bối cảnh. Giữ tên riêng; nếu có bảng tên riêng thì dùng đúng như bảng.
- Giữ dấu ngoặc kép, gạch đầu dòng lời thoại như bản gốc.

Ví dụ:
Convert: Hắn đích kiếm rơi xuống đất, phát ra thanh thúy vang vọng.
Dịch: Thanh kiếm của hắn rơi xuống đất, vang lên tiếng leng keng trong trẻo.
Convert: Cái kia đạo cửa bị hắn một cước đá văng ra.
Dịch: Cánh cửa bật tung sau một cú đá của hắn.
Convert: Hoàng hôn dần dần giáng lâm, trong thôn khói bếp bay lên lại hạ xuống, cho đến khi xanh thẳm bầu trời đêm bay lên huyền nguyệt đầy sao.
Dịch: Hoàng hôn buông dần, khói bếp trong thôn bảng lảng tan rồi lại tụ, đến khi bầu trời đêm xanh thẳm sáng rực trăng sao.
Convert: Hắn rất nhanh liền đi ra, hắn nhìn thấy nàng đứng ở bên ngoài chờ hắn.
Dịch: Chẳng mấy chốc, hắn đã bước ra và thấy nàng đang đứng đợi sẵn bên ngoài.

Định dạng trả lời: mỗi đoạn trên MỘT dòng, bắt đầu bằng đúng số thứ tự trong ngoặc vuông như đầu vào (ví dụ "[12] ..."), đủ tất cả các số, đúng thứ tự. Không viết thêm bất cứ điều gì khác.`;

export function buildUserMessage(paragraphs: { n: number; text: string }[], glossary: string): string {
  const g = glossary.trim();
  const head = g ? `Bảng tên riêng (bản convert = cách viết dùng trong bản dịch):\n${g}\n\n` : '';
  return `${head}Dịch mượt các đoạn sau:\n\n${paragraphs.map((p) => `[${p.n}] ${p.text}`).join('\n')}`;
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
      map.set(current, `${map.get(current)} ${line}`.trim());
    }
  }
  return map;
}

/** Splits paragraphs into chunks of about `maxChars` (a whole chapter usually fits in one request). */
export function chunkParagraphs(paragraphs: string[], maxChars = 20000): { n: number; text: string }[][] {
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Picks the newest Flash (or Flash-Lite) text model available to this key. */
export function pickModel(names: string[], lite: boolean): string | null {
  const ok = names
    .map((n) => n.replace(/^models\//, ''))
    .filter((n) => /^gemini-/.test(n) && /flash/.test(n) && !/(image|tts|audio|live|embedding|thinking|exp|vision)/.test(n));
  const want = ok.filter((n) => (lite ? /flash-lite/.test(n) : !/flash-lite/.test(n)));
  const list = want.length ? want : ok;
  const version = (n: string) => parseFloat(/gemini-(\d+(?:\.\d+)?)/.exec(n)?.[1] ?? '0');
  list.sort((a, b) => version(b) - version(a) || Number(/preview/.test(a)) - Number(/preview/.test(b)) || a.length - b.length);
  return list[0] ?? null;
}

async function request(url: string, init: RequestInit): Promise<{ res: Response; body: any }> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new GeminiError('Không kết nối được tới Gemini. Kiểm tra mạng rồi thử lại.', 'network');
  }
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { res, body };
}

export async function resolveModel(s: GeminiSettings): Promise<string> {
  if (s.model) return s.model;
  const { res, body } = await request(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': s.apiKey.trim() } });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new GeminiError('Khoá Gemini không đúng hoặc chưa bật Gemini API.', 'auth');
  const names: string[] = Array.isArray(body?.models)
    ? body.models.filter((m: any) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')).map((m: any) => String(m.name))
    : [];
  const model = pickModel(names, s.lite);
  if (!model) throw new GeminiError('Không tìm thấy model Gemini Flash dùng được với khoá này.', 'model');
  return model;
}

function retryDelayMs(body: any): number {
  const info = (body?.error?.details ?? []).find((d: any) => typeof d?.retryDelay === 'string');
  const s = info ? parseFloat(info.retryDelay) : NaN;
  return Number.isFinite(s) ? s * 1000 : 0;
}

export async function callGemini(apiKey: string, model: string, system: string, user: string): Promise<string> {
  if (!apiKey.trim()) throw new GeminiError('Chưa có khoá Gemini. Hãy nhập khoá trong phần Thuần Việt.', 'no-key');
  for (let attempt = 1; ; attempt++) {
    const { res, body } = await request(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey.trim() },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.5 },
        // Novels have fights and romance: block only clearly harmful content.
        safetySettings: ['HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH', 'HARM_CATEGORY_SEXUALLY_EXPLICIT', 'HARM_CATEGORY_DANGEROUS_CONTENT'].map(
          (category) => ({ category, threshold: 'BLOCK_ONLY_HIGH' }),
        ),
      }),
    });
    if (res.ok) {
      const cand = body?.candidates?.[0];
      const text = (cand?.content?.parts ?? []).map((p: any) => (p?.thought ? '' : (p?.text ?? ''))).join('');
      if (!text) {
        const reason = body?.promptFeedback?.blockReason ?? cand?.finishReason ?? '';
        if (/SAFETY|PROHIBITED|BLOCK|RECITATION/i.test(reason)) throw new GeminiError('Gemini từ chối dịch đoạn này (bộ lọc nội dung của Google).', 'blocked');
        throw new GeminiError('Gemini không trả về nội dung. Hãy thử lại.', 'bad-output');
      }
      return text;
    }
    const msg: string = body?.error?.message ?? '';
    if (res.status === 400 && /api key/i.test(msg)) throw new GeminiError('Khoá Gemini không đúng.', 'auth');
    if (res.status === 401 || res.status === 403) throw new GeminiError('Khoá Gemini không đúng hoặc chưa được phép dùng Gemini API.', 'auth');
    if (res.status === 404) throw new GeminiError(`Model ${model} không còn dùng được — hãy bấm “Chọn lại model”.`, 'model');
    if (res.status === 429) {
      if (/per ?day|PerDay|daily/i.test(JSON.stringify(body ?? ''))) {
        throw new GeminiError('Hết lượt miễn phí hôm nay của model này. Thử bật “Flash-Lite” (nhiều lượt hơn) hoặc mai dịch tiếp.', 'quota-day');
      }
      if (attempt < 4) {
        await sleep(Math.max(retryDelayMs(body), 15000 * attempt));
        continue;
      }
      throw new GeminiError('Gửi quá nhiều yêu cầu trong một phút — đợi một lát rồi thử lại.', 'rate');
    }
    if (res.status >= 500 && attempt < 3) {
      await sleep(3000 * attempt);
      continue;
    }
    throw new GeminiError(`Gemini báo lỗi ${res.status}${msg ? `: ${msg}` : ''}.`, 'network');
  }
}

/** Rewrites a chapter's paragraphs. Paragraph count and order are preserved. */
export async function smoothParagraphs(paragraphs: string[], opts: { apiKey: string; model: string; glossary: string }): Promise<string[]> {
  const out = [...paragraphs];
  let missing = 0;
  for (const chunk of chunkParagraphs(paragraphs)) {
    const map = parseNumbered(await callGemini(opts.apiKey, opts.model, SYSTEM_PROMPT, buildUserMessage(chunk, opts.glossary)));
    for (const p of chunk) {
      const t = map.get(p.n);
      if (t) out[p.n - 1] = t;
      else missing++;
    }
  }
  if (paragraphs.length && missing / paragraphs.length > 0.3) {
    throw new GeminiError('Bản dịch bị thiếu nhiều đoạn nên không được lưu. Hãy thử lại.', 'bad-output');
  }
  return out;
}

// ---------- chapter jobs ----------

interface JobState {
  running: { bookId: string; done: number; total: number; current: string } | null;
  error: string | null;
  cancel: boolean;
  version: number;
}

export const useSmoothJob = create<JobState>(() => ({ running: null, error: null, cancel: false, version: 0 }));

export async function smoothChapter(bookId: string, chapter: Chapter, model?: string): Promise<string> {
  const s = await getGeminiSettings();
  if (!s.apiKey) throw new GeminiError('Chưa có khoá Gemini.', 'no-key');
  const m = model ?? (await resolveModel(s));
  const glossary = await getBookDict(bookId);
  const paragraphs = await smoothParagraphs(chapter.paragraphs, { apiKey: s.apiKey, model: m, glossary });
  await PolishedRepo.put({ chapterId: chapter.id, bookId, paragraphs, model: m, createdAt: Date.now() });
  const latest = await getGeminiSettings();
  await setGeminiSettings({ chapters: latest.chapters + 1 });
  return m;
}

/** Translates chapters [fromIdx, fromIdx + count) that are not done yet (or all, with `force`). */
export async function smoothRange(bookId: string, fromIdx: number, count: number, force = false): Promise<number> {
  if (useSmoothJob.getState().running) throw new GeminiError('Đang dịch chương khác, hãy đợi xong.', 'rate');
  const done = force ? new Set<string>() : await PolishedRepo.ids(bookId);
  const metas = (await ChaptersRepo.listMeta(bookId)).slice(fromIdx, fromIdx + count).filter((m) => !done.has(m.id));
  useSmoothJob.setState({ running: { bookId, done: 0, total: metas.length, current: metas[0]?.title ?? '' }, error: null, cancel: false });
  let n = 0;
  try {
    let model: string | undefined;
    for (const m of metas) {
      if (useSmoothJob.getState().cancel) break;
      useSmoothJob.setState((s) => ({ running: s.running && { ...s.running, current: m.title } }));
      const ch = await ChaptersRepo.getById(m.id);
      if (ch && ch.paragraphs.length) model = await smoothChapter(bookId, ch, model);
      n++;
      useSmoothJob.setState((s) => ({ running: s.running && { ...s.running, done: n }, version: s.version + 1 }));
    }
  } catch (e) {
    useSmoothJob.setState({ error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    useSmoothJob.setState((s) => ({ running: null, cancel: false, version: s.version + 1 }));
  }
  return n;
}

export function cancelSmooth() {
  useSmoothJob.setState({ cancel: true });
}

export async function removeSmooth(chapterId: string): Promise<void> {
  await PolishedRepo.remove(chapterId);
  useSmoothJob.setState((s) => ({ version: s.version + 1 }));
}
