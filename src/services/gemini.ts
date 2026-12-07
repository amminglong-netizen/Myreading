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
  /** Former switch (kept for old saved settings): true = Flash-Lite. */
  lite?: boolean;
  /** Model family: Gemma (open model, many free requests/day), Flash (best), Flash-Lite. */
  family?: ModelFamily;
  chapters: number;
}

export type ModelFamily = 'gemma' | 'flash' | 'lite';

const DEFAULTS: GeminiSettings = { apiKey: '', model: '', chapters: 0 };

/** Chosen family; Gemma by default (far more free requests per day than Flash). */
export function familyOf(s: GeminiSettings): ModelFamily {
  return s.family ?? (s.lite ? 'lite' : 'gemma');
}

export const isGemma = (model: string) => /^gemma-/.test(model);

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
- Giảm lặp đại từ (bỏ bớt chỗ lặp, không thay bằng đại từ khác); chọn từ thuần Việt hợp ngữ cảnh, giữ từ Hán Việt khi đó là thuật ngữ (cảnh giới, công pháp, chiêu thức) hoặc hợp không khí cổ trang.
- Giữ nguyên toàn bộ nội dung, tình tiết, con số, lời thoại và giọng văn. Không tóm tắt, không bỏ ý, không thêm tình tiết, không bình luận.
- GIỮ NGUYÊN cách xưng hô của bản convert: ta, ngươi, hắn, nàng, y, lão, các ngươi, chúng ta, bọn họ, tại hạ, bổn tọa, huynh, đệ, tỷ, muội, sư phụ, sư tôn... Tuyệt đối KHÔNG đổi sang tôi, bạn, anh, em, cậu, tớ, mày, tao, ông, bà, cô ấy, anh ấy.
- Giữ tên riêng; nếu có bảng tên riêng thì dùng đúng như bảng.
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

Văn bản có thể gồm vài chương; dòng bắt đầu bằng "###" chỉ là tên chương để bạn hiểu mạch truyện, KHÔNG cần trả lời dòng đó.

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

/** Groups consecutive chapters so one request carries 2–3 of them (≤ maxChars of text). */
export function planBatches(lengths: number[], maxChars = 24000, maxCount = 3): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  let size = 0;
  lengths.forEach((len, i) => {
    if (cur.length && (cur.length >= maxCount || size + len > maxChars)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(i);
    size += len;
  });
  if (cur.length) out.push(cur);
  return out;
}

export function buildBatchMessage(chapters: { title: string; paragraphs: string[] }[], glossary: string): { text: string; owner: [number, number][] } {
  const g = glossary.trim();
  const lines: string[] = [];
  const owner: [number, number][] = [[-1, -1]]; // owner[n] = [chapter, paragraph] of line "[n]"
  chapters.forEach((ch, c) => {
    lines.push(`### ${ch.title}`);
    ch.paragraphs.forEach((text, i) => {
      owner.push([c, i]);
      lines.push(`[${owner.length - 1}] ${text}`);
    });
  });
  const head = g ? `Bảng tên riêng (bản convert = cách viết dùng trong bản dịch):\n${g}\n\n` : '';
  return { text: `${head}Dịch mượt các đoạn sau:\n\n${lines.join('\n')}`, owner };
}

// ---------- API ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Picks the newest model of the family available to this key (Gemma: the largest instruct model). */
export function pickModel(names: string[], family: ModelFamily | boolean): string | null {
  if (family === 'gemma') {
    const gemma = names
      .map((n) => n.replace(/^models\//, ''))
      .filter((n) => /^gemma-\d/.test(n) && /-it\b/.test(n) && !/(embedding|vision|\de\d+b|-3n-)/.test(n));
    const version = (n: string) => parseFloat(/gemma-(\d+(?:\.\d+)?)/.exec(n)?.[1] ?? '0');
    const size = (n: string) => Math.max(0, ...[...n.matchAll(/(\d+)b/g)].map((m) => parseInt(m[1], 10)));
    gemma.sort((a, b) => version(b) - version(a) || size(b) - size(a));
    return gemma[0] ?? null;
  }
  const lite = family === true || family === 'lite';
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
  const family = familyOf(s);
  const model = pickModel(names, family);
  if (!model) {
    throw new GeminiError(
      family === 'gemma' ? 'Khoá này chưa dùng được Gemma — hãy chọn Flash.' : 'Không tìm thấy model Gemini Flash dùng được với khoá này.',
      'model',
    );
  }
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
        // Gemma models take no separate system instruction: it goes first in the message.
        ...(isGemma(model) ? {} : { systemInstruction: { parts: [{ text: system }] } }),
        contents: [{ role: 'user', parts: [{ text: isGemma(model) ? `${system}\n\n---\n\n${user}` : user }] }],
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
        throw new GeminiError('Hết lượt miễn phí hôm nay của model này. Hãy chọn model “Gemma” (nhiều lượt nhất) hoặc mai dịch tiếp.', 'quota-day');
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

/**
 * Translates several chapters in ONE request (saves free requests). Returns each chapter's
 * paragraphs, or null for a chapter whose answer came back incomplete.
 */
export async function smoothChapters(
  chapters: { title: string; paragraphs: string[] }[],
  opts: { apiKey: string; model: string; glossary: string },
): Promise<(string[] | null)[]> {
  if (chapters.length === 1) return [await smoothParagraphs(chapters[0].paragraphs, opts)];
  const { text, owner } = buildBatchMessage(chapters, opts.glossary);
  const map = parseNumbered(await callGemini(opts.apiKey, opts.model, SYSTEM_PROMPT, text));
  const out = chapters.map((ch) => [...ch.paragraphs]);
  const missing = chapters.map(() => 0);
  for (let n = 1; n < owner.length; n++) {
    const [c, i] = owner[n];
    const t = map.get(n);
    if (t) out[c][i] = t;
    else missing[c]++;
  }
  return out.map((ps, c) => (chapters[c].paragraphs.length && missing[c] / chapters[c].paragraphs.length > 0.3 ? null : ps));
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
    const s = await getGeminiSettings();
    if (!s.apiKey) throw new GeminiError('Chưa có khoá Gemini.', 'no-key');
    const model = await resolveModel(s);
    const glossary = await getBookDict(bookId);
    // 2–3 chapters per request, by length.
    // Gemma has a lower tokens-per-minute limit: smaller groups.
    for (const group of planBatches(metas.map((m) => m.charCount), isGemma(model) ? 14000 : 24000)) {
      if (useSmoothJob.getState().cancel) break;
      const chs = (await Promise.all(group.map((i) => ChaptersRepo.getById(metas[i].id)))).filter((c): c is Chapter => !!c && c.paragraphs.length > 0);
      useSmoothJob.setState((st) => ({ running: st.running && { ...st.running, current: chs.map((c) => c.title).join(' · ') } }));
      const results = await smoothChapters(chs, { apiKey: s.apiKey, model, glossary });
      for (let k = 0; k < chs.length; k++) {
        // An incomplete chapter in a shared answer: translate it alone.
        const paragraphs = results[k] ?? (await smoothParagraphs(chs[k].paragraphs, { apiKey: s.apiKey, model, glossary }));
        await PolishedRepo.put({ chapterId: chs[k].id, bookId, paragraphs, model, createdAt: Date.now() });
      }
      n += group.length;
      const latest = await getGeminiSettings();
      await setGeminiSettings({ chapters: latest.chapters + chs.length });
      useSmoothJob.setState((st) => ({ running: st.running && { ...st.running, done: n }, version: st.version + 1 }));
    }
  } catch (e) {
    useSmoothJob.setState({ error: e instanceof Error ? e.message : String(e) });
    throw e;
  } finally {
    useSmoothJob.setState((st) => ({ running: null, cancel: false, version: st.version + 1 }));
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
