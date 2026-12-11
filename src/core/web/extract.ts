/**
 * Extracts a chapter (title + paragraphs) from a novel website page, and understands
 * chapter URLs such as https://site/truyen/<slug>/chuong-402 so following chapters can be
 * fetched by number. Pure TypeScript (no DOM), so it runs in React Native, the browser and tests.
 */
import type { Paragraph } from '../types';
import { decodeEntities, htmlToParagraphs } from '../formats/html';
import { collapseSpaces, normalizeText } from '../text/unicode';
import { parseHeading } from '../chapters/patterns';

export interface ChapterUrl {
  /** URL with the chapter number replaced by "{n}". */
  template: string;
  number: number;
  /** Novel page (URL before the chapter segment), when recognisable. */
  novelUrl: string | null;
  slug: string | null;
  /**
   * The chapter's own title is part of the link (…/chuong-2-ten-chuong). Then links of other
   * chapters cannot be guessed: follow each page's "next chapter" link instead. The template
   * drops the title part (stable key for the novel).
   */
  titled: boolean;
}

const CHAPTER_SEGMENT = /([/_-])(chuong|chapter|chap|ch|c)([-_]?)(\d{1,6})(?=[/._?#-]|$)/i;

/** Last path segment is only the chapter number, after a slug that has letters and a dash. */
const BARE_NUMBER = /^(\/(?:[^/]+\/)*[^/]*[a-z][^/]*-[^/]*\/)(\d{1,6})(\/?)$/i;

export function normalizeUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withProto);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function parseChapterUrl(input: string): ChapterUrl | null {
  const url = normalizeUrl(input);
  if (!url) return null;
  const u = new URL(url);
  const m = CHAPTER_SEGMENT.exec(u.pathname);
  if (!m || m.index === undefined) {
    // Bare number after the novel's slug: …/truyen/ten-truyen/12 (metruyenyy and similar).
    const bare = BARE_NUMBER.exec(u.pathname);
    if (!bare) return null;
    const slug = /\/([^/]+)\/$/.exec(bare[1])![1];
    return {
      template: `${u.origin}${bare[1]}{n}${bare[3]}${u.search}`,
      number: parseInt(bare[2], 10),
      novelUrl: `${u.origin}${bare[1].replace(/\/$/, '')}`,
      slug,
      titled: false,
    };
  }
  const number = parseInt(m[4], 10);
  const before = u.pathname.slice(0, m.index);
  let after = u.pathname.slice(m.index + m[0].length);
  const titled = /^-[\p{L}]/u.test(after) || /^-\d*[\p{L}]/u.test(after);
  if (titled) after = after.replace(/^-[^/?#.]*/, '');
  const template = `${u.origin}${before}${m[1]}${m[2]}${m[3]}{n}${after}${u.search}`;
  const slugMatch = /\/([^/]+)\/?$/.exec(before);
  return {
    template,
    number,
    novelUrl: before.length > 1 ? `${u.origin}${before}` : null,
    slug: slugMatch ? slugMatch[1] : null,
    titled,
  };
}

export function chapterUrl(template: string, n: number): string {
  return template.replace('{n}', String(n));
}

// ---------- HTML helpers ----------

/** Class/id tokens of page widgets that are never story text (comments, TTS player, settings…). */
const WIDGET_TOKEN =
  /^(?:.*[-_])?(?:comments?|binh-?luan|disqus|tts|audio|player|speech|voice|settings?|config|toolbar|modal|popup|dialog|share|sharing|rating|ads?|adsbygoogle|advert\w*|banner|sidebar|footer|breadcrumbs?|related|recommend\w*|navbar|pagination|chapter-?list|list-?chapters?)(?:[-_].*)?$/i;

/** Removes whole elements whose class or id marks them as page widgets (balanced, nested-safe). */
function removeWidgets(html: string): string {
  const re = /<([a-zA-Z][\w-]*)\b[^>]*\b(?:class|id)\s*=\s*["']([^"']*)["'][^>]*>/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tag = m[1].toLowerCase();
    if (tag === 'body' || tag === 'html' || tag === 'main' || tag === 'article') continue;
    if (!m[2].split(/\s+/).some((t) => t && WIDGET_TOKEN.test(t))) continue;
    const inner = innerHtmlAt(html, m.index);
    if (inner === null) continue;
    const innerStart = m.index + m[0].length;
    const close = html.indexOf('>', innerStart + inner.length);
    const end = close < 0 ? html.length : close + 1;
    out += html.slice(last, m.index);
    last = end;
    re.lastIndex = end;
  }
  return out + html.slice(last);
}

function stripNoise(html: string): string {
  return removeWidgets(
    html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|noscript|svg|iframe|template|form|select|button|audio|video|dialog)\b[\s\S]*?<\/\1>/gi, ''),
  );
}

function textOf(fragment: string): string {
  return collapseSpaces(normalizeText(decodeEntities(fragment.replace(/<[^>]+>/g, ' '))));
}

function metaContent(html: string, prop: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${prop}["'][^>]*>`, 'i');
  const tag = re.exec(html)?.[0];
  if (!tag) return null;
  const c = /content\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
  return c ? textOf(c[2] ?? c[3] ?? '') : null;
}

/** Returns the inner HTML of the element starting at `start` (index of its "<tag"), balancing nested tags. */
export function innerHtmlAt(html: string, start: number): string | null {
  const open = /^<([a-zA-Z][\w-]*)\b[^>]*>/.exec(html.slice(start));
  if (!open) return null;
  const tag = open[1].toLowerCase();
  const re = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'gi');
  re.lastIndex = start + open[0].length;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[1] === '/') depth--;
    else if (m[2] !== '/') depth++;
    if (depth === 0) return html.slice(start + open[0].length, m.index);
  }
  return html.slice(start + open[0].length);
}

const CONTENT_HINT =
  /\b(?:id|class)\s*=\s*["'][^"']*(chapter[-_]?c(?:ontent)?|chapter-body|chapter_content|chapterContent|box-chap|reading-content|reading|chuong-content|content-chapter|article-content|entry-content|txt|content)\b[^"']*["']/gi;

// ---------- what is (not) story text ----------

/** Comparison key: lowercase, punctuation and spacing ignored ("TA DỰA VÀO … [C]" = "Ta dựa vào … (C)"). */
function key(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
}

/** Reader-toolbar / navigation vocabulary of novel sites. A line made only of these is UI, not story. */
const UI_PHRASES = [
  'màu nền', 'màu chữ', 'font chữ', 'phông chữ', 'cỡ chữ', 'kích thước chữ', 'kích cỡ chữ', 'chiều cao dòng',
  'giãn dòng', 'khoảng cách dòng', 'chiều rộng', 'độ rộng', 'kiểu chữ', 'căn lề', 'chế độ đọc', 'chế độ tối',
  'chế độ ban đêm', 'cài đặt', 'cấu hình', 'tùy chỉnh', 'tuỳ chỉnh', 'mục lục', 'danh sách chương', 'chọn chương',
  'chương trước', 'chương sau', 'chương tiếp theo', 'chương tiếp', 'chương kế', 'báo lỗi', 'báo cáo', 'bình luận',
  'đánh dấu', 'tải app', 'trang chủ', 'đăng nhập', 'đăng ký', 'theo dõi', 'đề cử', 'tặng quà', 'nghe truyện',
  'tự động cuộn', 'lên đầu trang', 'ẩn quảng cáo', 'quay lại', 'chia sẻ', 'yêu thích', 'đọc tiếp', 'đóng', 'mặc định',
  'previous chapter', 'next chapter', 'previous', 'next', 'table of contents', 'chapter list', 'settings',
  'background', 'font size', 'font', 'line height', 'prev', 'tốc độ đọc', 'hẹn giờ tắt', 'hẹn giờ', 'tự chuyển chương',
  'chọn giọng đọc', 'giọng đọc', 'cài đặt trình đọc', 'trình đọc', 'tts', 'phát', 'tạm dừng', 'dừng đọc',
];
/** Placeholders shown while a page widget loads ("Đang tải bình luận…", "⏳ Đang khởi tạo trình đọc…"). */
const LOADING_LINE = /(^|\s)đang (tải|khởi tạo|xử lý|chuẩn bị|kết nối)\b[^.!?]*(\.\.\.|…)\s*$|⏳|^loading\b/i;
const EMOJI_START = /^\p{Extended_Pictographic}/u;

/** Lines that are part of a page widget: UI words, loading placeholders, emoji-led labels. */
function isWidgetLine(s: string): boolean {
  if (LOADING_LINE.test(s)) return true;
  if (EMOJI_START.test(s) && s.length < 160) return true;
  return false;
}

/** Short leftovers of a widget block at the end of the content ("1.0x", "AI", "Bật"). */
function isTailJunk(s: string): boolean {
  return isUiLine(s) || isWidgetLine(s) || (s.length < 20 && !/[.!?…”"」』)]$/.test(s));
}
const UI_RE = new RegExp(UI_PHRASES.map((p) => p.replace(/\s+/g, '\\s+')).join('|'), 'giu');
const META_LINE = /^(tác giả|thể loại|nguồn|trạng thái|lượt xem|lượt đọc|người mua|cập nhật|đăng lúc|số chữ|converter|dịch giả|editor|nhóm dịch)\s*[:：]/i;

function isUiLine(s: string): boolean {
  if (s.length > 160) return false;
  if (META_LINE.test(s)) return true;
  // Breadcrumbs: "Trang chủ › Huyền Huyễn › Tên truyện › Chương 6".
  if (/[‹›]/.test(s) || /^trang chủ(?=[\s»>›/:|]|$)/i.test(s)) return true;
  if ((s.match(/\s[»>/|]\s/g) ?? []).length >= 2) return true;
  const rest = s.replace(UI_RE, ' ').replace(/[\s\p{P}\p{S}\d]+/gu, '');
  return rest.length === 0;
}

export interface CleanContext {
  title?: string | null;
  novelTitle?: string | null;
  /** Expected chapter number (from the URL). */
  number?: number | null;
}

/**
 * Removes non-story lines: site toolbars, breadcrumbs, navigation, meta lines, and the chapter /
 * novel title repeated inside the content.
 */
export function cleanStoryParagraphs(paragraphs: string[], ctx: CleanContext = {}): string[] {
  const titleKey = ctx.title ? key(ctx.title) : null;
  const novelKey = ctx.novelTitle ? key(ctx.novelTitle) : null;
  const out: string[] = [];
  for (const raw of paragraphs) {
    const s = raw.trim();
    if (!s || isUiLine(s) || isWidgetLine(s)) continue;
    if (s.length < 250) {
      const k = key(s);
      if (!k) continue;
      if (titleKey && (k === titleKey || (k.length > 6 && titleKey.endsWith(k) && /^(chương|chapter)/i.test(s)))) continue;
      if (novelKey && k === novelKey) continue;
      if (novelKey && titleKey && k === `${novelKey} ${titleKey}`) continue;
      // A heading for this same chapter near the top ("Chương 6", "Chương 6: …").
      if (s.length < 150 && !/[.!?…”"]$/.test(s)) {
        const h = parseHeading(s);
        if (h?.kind === 'chapter' && (ctx.number == null || h.number === ctx.number) && (out.length < 4 || !h.name)) continue;
      }
    }
    out.push(s);
  }
  // Leftovers of widget blocks after the story.
  while (out.length && isTailJunk(out[out.length - 1])) out.pop();
  return out;
}

/** Amount of story-like text (long lines). */
export function storyChars(paragraphs: string[]): number {
  let n = 0;
  for (const p of paragraphs) if (p.length >= 30) n += p.length;
  return n;
}

/** True when the paragraphs look like a real chapter, not just a page shell (title, menus…). */
export function isSubstantial(paragraphs: string[]): boolean {
  return storyChars(paragraphs) >= 400 && paragraphs.filter((p) => p.length >= 30).length >= 3;
}

function score(paragraphs: string[]): number {
  return storyChars(paragraphs.filter((p) => p.length >= 25));
}

export interface ExtractedChapter {
  title: string | null;
  number: number | null;
  paragraphs: string[];
  novelTitle: string | null;
  author: string | null;
  /** Link of the next chapter found on the page (needs `url` in the options). */
  nextUrl: string | null;
}

const NEXT_TEXT = /^(?:chương\s*(?:sau|tiếp(?:\s*theo)?|kế(?:\s*tiếp)?)|tiếp(?:\s*theo)?|next(?:\s*chapter)?|sau)\s*[›»>→]*$|^[›»→]$/i;

/** Finds the "next chapter" link: a link to chapter n+1 of the same novel, else a "Chương sau" link. */
export function findNextUrl(rawHtml: string, pageUrl: string, current: number | null): string | null {
  const page = parseChapterUrl(pageUrl);
  if (!page) return null;
  const want = (current ?? page.number) + 1;
  let byText: string | null = null;
  for (const m of rawHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1]);
    const raw = href ? decodeEntities(href[2] ?? href[3] ?? href[4] ?? '') : '';
    if (!raw || /^(javascript:|#|mailto:)/i.test(raw)) continue;
    let abs: string;
    try {
      abs = new URL(raw, pageUrl).toString();
    } catch {
      continue;
    }
    const target = parseChapterUrl(abs);
    if (!target || target.novelUrl !== page.novelUrl) continue;
    if (target.number === want) return abs;
    if (!byText && target.number > (current ?? page.number)) {
      const text = textOf(m[2]);
      if (NEXT_TEXT.test(text) || /\brel\s*=\s*["']?next/i.test(m[1]) || /\b(?:class|id)\s*=\s*["'][^"']*\bnext/i.test(m[1])) byText = abs;
    }
  }
  return byText;
}

function guessNovelTitle(html: string, chapterTitle: string | null, slug: string | null): string | null {
  const og = metaContent(html, 'og:title');
  const docTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const candidates = [og, docTitle ? textOf(docTitle) : null].filter((x): x is string => !!x);
  for (const c of candidates) {
    const parts = c
      .split(/\s+[-–—|]\s+|\s*[|]\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    const filtered = parts.filter(
      (p) =>
        !(chapterTitle && p.toLowerCase() === chapterTitle.toLowerCase()) &&
        !/^(chương|chapter|chap)\s*\d+/i.test(p) &&
        !parseHeading(p) &&
        !/(truyện|truyen|novel|đọc|doc truyen|\.com|\.net|\.co\b|\.vn|\.org)/i.test(p),
    );
    if (filtered.length) return filtered[0];
  }
  // Breadcrumb: second-to-last crumb is usually the novel.
  if (slug) {
    const link = new RegExp(`<a[^>]+href=["'][^"']*/${slug}/?["'][^>]*>([\\s\\S]*?)</a>`, 'i').exec(html);
    if (link) {
      const t = textOf(link[1]);
      if (t && t.length < 200) return t;
    }
  }
  return null;
}

const TITLE_HINT =
  /\b(?:id|class)\s*=\s*["'][^"']*\b((?:chapter|chap|chuong)[-_]?(?:title|name|tit|heading)|title[-_]?(?:chapter|chap|chuong)|chapter-c-title)\b[^"']*["']/gi;

/** Picks the chapter title: a heading-like text (prefer the expected number and a named title). */
function chooseTitle(html: string, expected: number | null): string | null {
  const candidates: { text: string; from: 'heading' | 'hint' | 'doc' | 'body' }[] = [];
  for (const m of html.matchAll(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) candidates.push({ text: textOf(m[2]), from: 'heading' });
  TITLE_HINT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TITLE_HINT.exec(html))) {
    const tagStart = html.lastIndexOf('<', m.index);
    const inner = tagStart >= 0 ? innerHtmlAt(html, tagStart) : null;
    if (inner) candidates.push({ text: textOf(inner), from: 'hint' });
  }
  const docTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  for (const t of [metaContent(html, 'og:title'), docTitle ? textOf(docTitle) : null]) {
    if (!t) continue;
    for (const part of t.split(/\s+[-–—|]\s+|\s*\|\s*/)) candidates.push({ text: part.trim(), from: 'doc' });
  }
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? '';
  for (const p of htmlToParagraphs(body).paragraphs.slice(0, 40)) if (p.text.length < 160) candidates.push({ text: p.text, from: 'body' });

  let best: { text: string; rank: number } | null = null;
  for (const c of candidates) {
    const text = c.text.replace(/\s+/g, ' ').trim();
    if (!text || text.length > 200 || isUiLine(text)) continue;
    const h = parseHeading(text);
    if (h?.kind !== 'chapter') continue;
    if (expected != null && h.number !== expected) continue;
    // Named titles beat bare "Chương 6"; real headings beat the document title.
    const rank = (h.name ? 4 : 0) + (c.from === 'heading' || c.from === 'hint' ? 2 : c.from === 'body' ? 1 : 0);
    if (!best || rank > best.rank) best = { text, rank };
  }
  if (best) return best.text;
  if (expected != null) return null;
  const h1 = candidates.find((c) => c.from === 'heading' && c.text && c.text.length <= 200);
  return h1?.text ?? null;
}

export function extractChapter(rawHtml: string, opts: { slug?: string | null; expected?: number | null; url?: string | null } = {}): ExtractedChapter {
  const html = stripNoise(rawHtml);
  const expected = opts.expected ?? null;
  const title = chooseTitle(html, expected);
  const novelTitle = guessNovelTitle(html, title, opts.slug ?? null);
  const heading = title ? parseHeading(title) : null;
  const number = heading?.kind === 'chapter' ? heading.number : expected;
  const ctx: CleanContext = { title, novelTitle, number };

  // Content: best scoring hinted container, else the longest run of story-like text in the body.
  let best: string[] = [];
  let m: RegExpExecArray | null;
  CONTENT_HINT.lastIndex = 0;
  while ((m = CONTENT_HINT.exec(html))) {
    const tagStart = html.lastIndexOf('<', m.index);
    if (tagStart < 0) continue;
    const inner = innerHtmlAt(html, tagStart);
    if (!inner) continue;
    const paras = cleanStoryParagraphs(htmlToParagraphs(inner).paragraphs.map((p) => p.text), ctx);
    if (score(paras) > score(best)) best = paras;
  }
  if (score(best) < 200) {
    const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
    const all = cleanStoryParagraphs(htmlToParagraphs(body).paragraphs.map((p) => p.text), ctx);
    let runStart = 0;
    let bestRun: string[] = [];
    for (let i = 0; i <= all.length; i++) {
      const storyLike = i < all.length && (all[i].length >= 25 || /[.!?…”"]$/.test(all[i]));
      if (!storyLike) {
        const run = all.slice(runStart, i);
        if (score(run) > score(bestRun)) bestRun = run;
        runStart = i + 1;
      }
    }
    if (score(bestRun) > score(best)) best = bestRun;
  }

  const author = metaContent(html, 'book:author') ?? metaContent(html, 'author');
  return {
    title,
    number,
    paragraphs: best,
    novelTitle,
    author: author && author.length < 100 ? author : null,
    nextUrl: opts.url ? findNextUrl(rawHtml, opts.url, number) : null,
  };
}

/** Title-cases a URL slug as a last-resort book name ("ta-khong-lam-nguoi" → "Ta Khong Lam Nguoi"). */
/** Chapter title (matching the expected number), novel title and author of a page. */
export function titlesOf(rawHtml: string, expected: number | null, slug: string | null): { title: string | null; novelTitle: string | null; author: string | null } {
  const html = stripNoise(rawHtml);
  const title = chooseTitle(html, expected);
  const author = metaContent(html, 'book:author') ?? metaContent(html, 'author');
  return { title, novelTitle: guessNovelTitle(html, title, slug), author: author && author.length < 100 ? author : null };
}

export function titleFromSlug(slug: string | null): string {
  if (!slug) return 'Truyện từ web';
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
