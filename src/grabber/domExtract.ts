/**
 * Chapter text from a page, using the browser's own HTML parser (DOMParser) — like a
 * "reader mode": drop page furniture (ads, comments, menus, breadcrumbs, related links…),
 * pick the block with the most story text and the fewest links, and read its paragraphs in
 * source order. Runs in the bookmarklet (Safari) only.
 */
import { cleanStoryParagraphs, findNextUrl, isSubstantial, titlesOf, type ExtractedChapter } from '../core/web/extract';
import { parseHeading } from '../core/chapters/patterns';

/** Elements that never hold story text. */
const NOISE_TAGS =
  'script,style,noscript,iframe,frame,object,embed,form,button,select,input,textarea,nav,header,footer,aside,svg,canvas,video,audio,ins,template,dialog,link,meta';

/** class/id words of page furniture (whole words: "chapter-content" is kept, "ads-box" is removed). */
const NOISE_WORD =
  /^(ads?|adv|advert\w*|adsbygoogle|banner|sponsor\w*|promo\w*|quang|cao|quangcao|comments?|comment\w*|binh|luan|binhluan|disqus|fb|facebook|share|sharing|social|rating|ratings|vote|related|recommend\w*|suggest\w*|sidebar|widget\w*|breadcrumbs?|menu|navbar|nav|pagination|pager|toolbar|settings?|config|modal|popup|dialog|footer|header|cookie|download|app|tts|audio|player|hidden|hide|sr|only|invisible|side|aside|intro|description|desc|summary|synopsis|gioi|thieu)$/i;

const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'BLOCKQUOTE', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'TABLE', 'TBODY', 'TR', 'TD', 'DL', 'DT', 'DD', 'FIGURE', 'CENTER']);

/** Watermarks / ads written as text inside the chapter ("Đọc truyện tại abc.com", "Quảng cáo"…). */
const AD_LINE =
  /quảng cáo|tải app|cài app|tải ứng dụng|đọc (truyện )?(full|miễn phí|nhanh nhất|sớm nhất)|truyện (được )?(đăng|cập nhật) (tại|ở)|nguồn\s*:|bấm vào|nhấn vào|click|theo dõi (fanpage|page)|ủng hộ (tác giả|nhóm|converter|team)|donate|momo|https?:\/\/|www\.|\b[a-z0-9-]{3,}\.(com|net|org|vn|co|info|me|xyz|app|us|io|tv|club|top|site)\b/i;

function isNoise(el: Element): boolean {
  const words = `${typeof el.className === 'string' ? el.className : ''} ${el.id}`.toLowerCase().split(/[\s_-]+/).filter(Boolean);
  if (words.some((w) => NOISE_WORD.test(w)) && !words.some((w) => /^(chapter|chuong|content|reading|story|truyen|text|entry|post)$/.test(w))) return true;
  const style = (el.getAttribute('style') ?? '').replace(/\s+/g, '').toLowerCase();
  if (/display:none|visibility:hidden|font-size:0(px)?(;|$)/.test(style)) return true;
  return el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true';
}

/** Paragraphs of an element in source order (<p>, blocks, and text split by <br>). */
export function paragraphsOf(root: Element): string[] {
  const out: string[] = [];
  let buf = '';
  const flush = () => {
    const t = buf.replace(/[\s ]+/g, ' ').trim();
    if (t) out.push(t);
    buf = '';
  };
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) buf += child.textContent ?? '';
      else if (child.nodeType === 1) {
        const tag = (child as Element).tagName;
        if (tag === 'BR' || tag === 'HR') flush();
        else if (BLOCK.has(tag)) {
          flush();
          walk(child);
          flush();
        } else walk(child);
      }
    }
  };
  walk(root);
  flush();
  return out;
}

const textLen = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim().length;

function linkLen(el: Element): number {
  let n = 0;
  el.querySelectorAll('a').forEach((a) => (n += textLen(a)));
  return n;
}

/** Story score: text in paragraph-sized pieces, minus links. */
function score(el: Element): number {
  let story = 0;
  for (const p of paragraphsOf(el)) if (p.length >= 25) story += p.length;
  const total = textLen(el) || 1;
  const linkDensity = linkLen(el) / total;
  return story * Math.max(0, 1 - linkDensity * 2);
}

/** The element that holds the chapter: best-scoring block, widened to its parent when the text is split. */
function contentRoot(doc: Document): Element | null {
  const candidates = new Set<Element>();
  doc.body?.querySelectorAll('p').forEach((p) => p.parentElement && candidates.add(p.parentElement));
  doc.body?.querySelectorAll('br').forEach((br) => br.parentElement && candidates.add(br.parentElement));
  let best: Element | null = null;
  let bestScore = 0;
  for (const el of candidates) {
    const s = score(el);
    if (s > bestScore) {
      best = el;
      bestScore = s;
    }
  }
  if (!best) return doc.body;
  // Text split into sibling blocks (e.g. an ad in between): take the common parent.
  let root: Element = best;
  for (let i = 0; i < 4; i++) {
    const parent: Element | null = root.parentElement;
    if (!parent || parent === doc.body || parent.tagName === 'HTML') break;
    // Only when another sibling block also holds a good part of the story (not a sidebar blurb).
    const siblings = Array.from(parent.children).filter((c) => c !== root);
    if (!siblings.some((c) => score(c) >= bestScore * 0.3)) break;
    const s = score(parent);
    if (s > bestScore * 1.15) {
      root = parent;
      bestScore = s;
    } else break;
  }
  return root;
}

/** Extracts a chapter from page HTML (the page source as the server sent it). */
export function extractFromHtml(html: string, url: string, expected: number | null, slug: string | null): ExtractedChapter {
  const { title, novelTitle, author } = titlesOf(html, expected, slug);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // A removed block still separates the text around it (ads between <br> paragraphs).
  const drop = (e: Element) => e.replaceWith(doc.createElement('br'));
  doc.querySelectorAll(NOISE_TAGS).forEach(drop);
  // Remove furniture (outermost first is fine: removed subtrees are skipped).
  for (const e of Array.from(doc.body?.querySelectorAll('*') ?? [])) if (e.isConnected && isNoise(e)) drop(e);
  // Links-only blocks (chapter lists, "related novels") inside the content.
  doc.body?.querySelectorAll('ul,ol,div,p').forEach((e) => {
    const t = textLen(e);
    if (e.isConnected && t > 0 && linkLen(e) / t > 0.6) drop(e);
  });
  const root = contentRoot(doc);
  const raw = root ? paragraphsOf(root) : [];
  const heading = title ? parseHeading(title) : null;
  const number = heading?.kind === 'chapter' ? heading.number : expected;
  const paragraphs = cleanStoryParagraphs(
    raw.filter((p) => !(p.length < 200 && AD_LINE.test(p))),
    { title, novelTitle, number },
  );
  return { title, number, paragraphs, novelTitle, author, nextUrl: findNextUrl(html, url, number) };
}

export const substantial = (c: ExtractedChapter) => isSubstantial(c.paragraphs);
