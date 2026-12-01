/**
 * Import novels from a website link: fetch chapter pages, extract text, save chapters.
 *
 * In the browser, pages of another site cannot be read directly (CORS), so requests go
 * through a public CORS proxy (configurable). The native app fetches directly.
 */
import { Platform } from 'react-native';
import { chapterUrl, extractChapter, parseChapterUrl, titleFromSlug, type ExtractedChapter } from '../core/web/extract';
import { parseHeading } from '../core/chapters/patterns';
import { newId } from '../storage/db';
import { BooksRepo, ChaptersRepo, SettingsRepo, type ChapterInput } from '../storage/repositories';
import { useJobs, useLibrary } from '../stores';
import { checkCancelled, enqueue } from './processing';

export const DEFAULT_PROXIES = [
  'https://corsproxy.io/?url={url}',
  'https://api.allorigins.win/raw?url={url}',
  'https://api.codetabs.com/v1/proxy?quest={url}',
];

export interface NetSettings {
  /** Custom proxy, e.g. "https://my-worker.workers.dev/?url={url}". Empty = use the public list. */
  customProxy: string;
  lastWorking: string | null;
}

const NET_DEFAULT: NetSettings = { customProxy: '', lastWorking: null };

export async function getNetSettings(): Promise<NetSettings> {
  return SettingsRepo.get<NetSettings>('net', NET_DEFAULT);
}

export async function setNetSettings(patch: Partial<NetSettings>): Promise<void> {
  await SettingsRepo.set('net', { ...(await getNetSettings()), ...patch });
}

export class WebFetchError extends Error {
  constructor(
    message: string,
    public code: 'not-found' | 'network' | 'blocked' | 'empty' | 'cancelled',
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 25_000;

async function fetchText(url: string): Promise<{ status: number; text: string }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller?.signal, headers: Platform.OS === 'web' ? undefined : { 'User-Agent': 'Mozilla/5.0 NovelReader' } });
    return { status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

function fill(proxy: string, url: string): string {
  return proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : proxy + encodeURIComponent(url);
}

let rememberedProxy: string | null = null;

/** Fetches a page's HTML (directly on native, through CORS proxies on the web). */
export async function fetchPage(url: string): Promise<string> {
  if (Platform.OS !== 'web') {
    const r = await fetchText(url).catch(() => {
      throw new WebFetchError('Không kết nối được tới trang truyện. Kiểm tra mạng rồi thử lại.', 'network');
    });
    if (r.status === 404) throw new WebFetchError('Không tìm thấy trang (404).', 'not-found');
    if (r.status >= 400) throw new WebFetchError(`Trang truyện trả lỗi ${r.status}.`, 'blocked');
    return r.text;
  }
  const net = await getNetSettings();
  const order = [net.customProxy.trim(), rememberedProxy, net.lastWorking, ...DEFAULT_PROXIES].filter(
    (p, i, arr): p is string => !!p && arr.indexOf(p) === i,
  );
  let notFound = 0;
  let lastStatus = 0;
  for (const proxy of order) {
    try {
      const r = await fetchText(fill(proxy, url));
      lastStatus = r.status;
      if (r.status === 404) {
        notFound++;
        if (notFound >= 2 || proxy === net.customProxy.trim()) throw new WebFetchError('Không tìm thấy trang (404).', 'not-found');
        continue;
      }
      if (r.status >= 200 && r.status < 300 && r.text.length > 300 && /<html|<body|<div|<p/i.test(r.text)) {
        if (rememberedProxy !== proxy) {
          rememberedProxy = proxy;
          setNetSettings({ lastWorking: proxy }).catch(() => undefined);
        }
        return r.text;
      }
    } catch (e) {
      if (e instanceof WebFetchError) throw e;
      // try the next proxy
    }
  }
  if (notFound > 0) throw new WebFetchError('Không tìm thấy trang (404).', 'not-found');
  throw new WebFetchError(
    lastStatus
      ? `Không tải được trang qua proxy công cộng (lỗi ${lastStatus}). Trang truyện có thể đang chặn, hoặc proxy quá tải — thử lại sau ít phút.`
      : 'Không tải được trang qua proxy công cộng. Kiểm tra mạng, hoặc thử lại sau ít phút.',
    'network',
  );
}

// ---------- preview ----------

export interface WebPreview {
  url: string;
  template: string;
  number: number;
  slug: string | null;
  novelTitle: string;
  author: string | null;
  chapter: ExtractedChapter;
}

export async function previewLink(link: string): Promise<WebPreview> {
  const parsed = parseChapterUrl(link);
  if (!parsed) {
    throw new WebFetchError('Hãy dán link của một chương, ví dụ …/truyen/ten-truyen/chuong-1 (không phải link trang giới thiệu truyện).', 'empty');
  }
  const url = chapterUrl(parsed.template, parsed.number);
  const html = await fetchPage(url);
  const chapter = extractChapter(html, { slug: parsed.slug });
  if (chapter.paragraphs.length === 0) {
    throw new WebFetchError('Đã tải được trang nhưng không tìm thấy nội dung chương (có thể là chương VIP, cần đăng nhập, hoặc trang hiển thị chữ bằng mã).', 'empty');
  }
  return {
    url,
    template: parsed.template,
    number: parsed.number,
    slug: parsed.slug,
    novelTitle: chapter.novelTitle ?? titleFromSlug(parsed.slug),
    author: chapter.author,
    chapter,
  };
}

// ---------- download ----------

const WINDOW = 4;
const PAUSE_MS = 250;

function toInput(n: number, c: ExtractedChapter): ChapterInput {
  const title = c.title ?? `Chương ${n}`;
  const h = parseHeading(title);
  return {
    number: h?.kind === 'chapter' ? h.number : n,
    title,
    name: h?.name ?? null,
    volume: h?.volume ?? null,
    paragraphs: c.paragraphs,
    // For web books the source chapter number is kept here (used to continue downloading).
    startPage: n,
    origin: 'web',
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchChapter(template: string, n: number): Promise<ExtractedChapter> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const c = extractChapter(await fetchPage(chapterUrl(template, n)));
      if (c.paragraphs.length) return c;
      lastError = new WebFetchError(`Chương ${n} không có nội dung (có thể là chương VIP hoặc cần đăng nhập).`, 'empty');
    } catch (e) {
      if (e instanceof WebFetchError && e.code === 'not-found') throw e;
      lastError = e;
    }
    await sleep(800);
  }
  throw lastError instanceof Error ? lastError : new WebFetchError(`Không tải được chương ${n}.`, 'network');
}

/** Downloads chapters [from, to] of a web book, appending them in order. Stops at the last existing chapter. */
async function download(bookId: string, template: string, from: number, to: number): Promise<void> {
  const jobs = useJobs.getState();
  const book = await BooksRepo.get(bookId);
  if (!book) return;
  const total = to - from + 1;
  jobs.upsert(bookId, { title: book.title, stage: 'downloading', done: 0, total, error: null, message: null });
  let saved = 0;
  let ended: string | null = null;
  try {
    for (let n = from; n <= to && !ended; n += WINDOW) {
      checkCancelled(bookId);
      const nums = Array.from({ length: Math.min(WINDOW, to - n + 1) }, (_, i) => n + i);
      const results = await Promise.allSettled(nums.map((k) => fetchChapter(template, k)));
      const batch: ChapterInput[] = [];
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (r.status === 'fulfilled') {
          batch.push(toInput(nums[i], r.value));
          continue;
        }
        const err = r.reason;
        if (err instanceof WebFetchError && err.code === 'not-found') {
          ended = nums[i] === from ? `Không có chương ${nums[i]} trên trang truyện.` : `Đã hết chương mới (dừng ở chương ${nums[i] - 1}).`;
        } else {
          throw err instanceof Error ? err : new Error(String(err));
        }
        break; // keep order: never skip a chapter
      }
      if (batch.length) {
        await ChaptersRepo.append(bookId, batch);
        saved += batch.length;
        if (saved === batch.length) await BooksRepo.update(bookId, { status: 'ready', error: null });
        jobs.upsert(bookId, { done: Math.min(total, saved), message: `Đã lưu ${saved} chương · mới nhất: ${batch[batch.length - 1].title}` });
        await useLibrary.getState().reload();
      }
      await sleep(PAUSE_MS);
    }
    if (saved === 0 && ended) throw new WebFetchError(ended, 'not-found');
    await BooksRepo.update(bookId, { status: 'ready', error: null });
    jobs.upsert(bookId, { stage: 'done', done: saved, total: saved, message: ended ? `${saved} chương · ${ended}` : `${saved} chương` });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const hasChapters = (await BooksRepo.get(bookId))?.chapterCount ?? 0;
    await BooksRepo.update(bookId, hasChapters ? { status: 'ready', error: null } : { status: 'error', error: message });
    jobs.upsert(bookId, {
      stage: 'error',
      error: saved ? `${message} — đã lưu ${saved} chương, bấm “Tải tiếp” để tiếp tục.` : message,
    });
  }
  await useLibrary.getState().reload();
}

export interface StartWebImport {
  template: string;
  from: number;
  to: number;
  title: string;
  author: string | null;
  host: string;
}

export async function startWebImport(opts: StartWebImport): Promise<string> {
  const id = newId();
  await BooksRepo.insert({
    id,
    title: opts.title.trim() || 'Truyện từ web',
    author: opts.author,
    format: 'web',
    fileName: opts.host,
    filePath: '',
    fileSize: 0,
    fileHash: null,
    pageCount: null,
    status: 'extracting',
    sourceUrl: opts.template,
  });
  useJobs.getState().upsert(id, { title: opts.title, stage: 'queued', done: 0, total: opts.to - opts.from + 1 });
  await useLibrary.getState().reload();
  enqueue(() => download(id, opts.template, opts.from, opts.to));
  return id;
}

/** Number of the last downloaded source chapter (to continue after it). */
export async function lastSourceNumber(bookId: string): Promise<number | null> {
  const metas = await ChaptersRepo.listMeta(bookId);
  const last = metas[metas.length - 1];
  return last ? (last.startPage ?? last.number ?? null) : null;
}

/** Downloads the next `count` chapters after the last saved one. */
export async function downloadMore(bookId: string, count: number): Promise<void> {
  const book = await BooksRepo.get(bookId);
  if (!book?.sourceUrl) throw new Error('Sách này không được nhập từ web.');
  const last = await lastSourceNumber(bookId);
  const from = (last ?? 0) + 1;
  useJobs.getState().upsert(bookId, { title: book.title, stage: 'queued', done: 0, total: count, error: null });
  enqueue(() => download(bookId, book.sourceUrl!, from, from + count - 1));
}
