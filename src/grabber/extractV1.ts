/**
 * First version of the chapter extraction, kept for the "Lấy truyện" bookmarklet (restored at the
 * user's request). The app's own imports use core/web/extract.ts.
 *
 * Extracts a chapter (title + paragraphs) from a novel website page, and understands
 * chapter URLs such as https://site/truyen/<slug>/chuong-402 so following chapters can be
 * fetched by number. Pure TypeScript (no DOM), so it runs in React Native, the browser and tests.
 */
import type { Paragraph } from '../core/types';
import { decodeEntities, htmlToParagraphs } from '../core/formats/html';
import { collapseSpaces, normalizeText } from '../core/text/unicode';
import { parseHeading } from '../core/chapters/patterns';

export interface ChapterUrl {
  /** URL with the chapter number replaced by "{n}". */
  template: string;
  number: number;
  /** Novel page (URL before the chapter segment), when recognisable. */
  novelUrl: string | null;
  slug: string | null;
}

const CHAPTER_SEGMENT = /([/_-])(chuong|chapter|chap|ch|c)([-_]?)(\d{1,6})(?=[/._?#-]|$)/i;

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
  if (!m || m.index === undefined) return null;
  const number = parseInt(m[4], 10);
  const before = u.pathname.slice(0, m.index);
  const after = u.pathname.slice(m.index + m[0].length);
  const template = `${u.origin}${before}${m[1]}${m[2]}${m[3]}{n}${after}${u.search}`;
  const slugMatch = /\/([^/]+)\/?$/.exec(before);
  return {
    template,
    number,
    novelUrl: before.length > 1 ? `${u.origin}${before}` : null,
    slug: slugMatch ? slugMatch[1] : null,
  };
}

export function chapterUrl(template: string, n: number): string {
  return template.replace('{n}', String(n));
}

// ---------- HTML helpers ----------

function stripNoise(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|iframe|template|form|select|button)\b[\s\S]*?<\/\1>/gi, '');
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

/** UI labels / navigation lines that are never story text. */
const JUNK_LINE =
  /^(?:cấu hình|mục lục|chương trước|chương sau|chương tiếp|báo lỗi|bình luận|đánh dấu|tải app|cài đặt|danh sách chương|chọn chương|trang chủ|đăng nhập|đăng ký|lên đầu trang|ẩn quảng cáo|theo dõi|đề cử|tặng quà|previous chapter|next chapter|table of contents|«|»|‹|›|<|>|\d+\s*\/\s*\d+)$/i;

function cleanParagraphs(paras: Paragraph[], title: string | null): string[] {
  const out: string[] = [];
  const t = title ? title.toLowerCase() : null;
  for (const p of paras) {
    const s = p.text.trim();
    if (!s) continue;
    if (JUNK_LINE.test(s)) continue;
    if (t && s.toLowerCase() === t && out.length === 0) continue; // title repeated inside the content
    out.push(s);
  }
  return out;
}

function score(paragraphs: string[]): number {
  // Story text: many reasonably long paragraphs.
  let s = 0;
  for (const p of paragraphs) if (p.length >= 25) s += p.length;
  return s;
}

export interface ExtractedChapter {
  title: string | null;
  number: number | null;
  paragraphs: string[];
  novelTitle: string | null;
  author: string | null;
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

export function extractChapter(rawHtml: string, opts: { slug?: string | null } = {}): ExtractedChapter {
  const html = stripNoise(rawHtml);

  // Chapter title: <h1>/<h2> that looks like a chapter heading, else the first <h1>.
  let title: string | null = null;
  const heads = [...html.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => textOf(m[2])).filter(Boolean);
  title = heads.find((h) => parseHeading(h)?.kind === 'chapter') ?? heads[0] ?? null;
  if (title && title.length > 200) title = null;

  // Content: best scoring hinted container, else the body after the title.
  let best: string[] = [];
  let m: RegExpExecArray | null;
  CONTENT_HINT.lastIndex = 0;
  while ((m = CONTENT_HINT.exec(html))) {
    const tagStart = html.lastIndexOf('<', m.index);
    if (tagStart < 0) continue;
    const inner = innerHtmlAt(html, tagStart);
    if (!inner) continue;
    const paras = cleanParagraphs(htmlToParagraphs(inner).paragraphs, title);
    if (score(paras) > score(best)) best = paras;
  }
  if (score(best) < 200) {
    const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
    const all = cleanParagraphs(htmlToParagraphs(body).paragraphs, null);
    // Longest run of story-like paragraphs (navigation and footers are short lines).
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
    if (score(bestRun) > score(best)) best = bestRun.filter((p) => !(title && p === title));
  }

  const heading = title ? parseHeading(title) : null;
  const author = metaContent(html, 'book:author') ?? metaContent(html, 'author');
  return {
    title,
    number: heading?.kind === 'chapter' ? heading.number : null,
    paragraphs: best,
    novelTitle: guessNovelTitle(html, title, opts.slug ?? null),
    author: author && author.length < 100 ? author : null,
  };
}

/** Title-cases a URL slug as a last-resort book name ("ta-khong-lam-nguoi" → "Ta Khong Lam Nguoi"). */
export function titleFromSlug(slug: string | null): string {
  if (!slug) return 'Truyện từ web';
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
