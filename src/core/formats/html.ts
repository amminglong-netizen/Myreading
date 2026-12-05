/** Minimal, dependency-free HTML/XHTML → paragraphs converter (React Native has no DOMParser). */
import type { Paragraph } from '../types';
import { normalizeText, collapseSpaces } from '../text/unicode';

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', copy: '©', reg: '®',
  trade: '™', middot: '·', bull: '•', shy: '', zwnj: '', zwj: '', thinsp: ' ', ensp: ' ', emsp: ' ',
  deg: '°', times: '×', divide: '÷', euro: '€', pound: '£', yen: '¥', sect: '§', para: '¶',
  lsaquo: '‹', rsaquo: '›', sbquo: '‚', bdquo: '„', prime: '′', dagger: '†', larr: '←', rarr: '→',
  uarr: '↑', darr: '↓', harr: '↔', iexcl: '¡', iquest: '¿', cent: '¢', curren: '¤',
  brvbar: '¦', uml: '¨', ordf: 'ª', ordm: 'º', not: '¬', macr: '¯', plusmn: '±', sup1: '¹', sup2: '²',
  sup3: '³', acute: '´', micro: 'µ', cedil: '¸', frac14: '¼', frac12: '½', frac34: '¾', minus: '−',
  hearts: '♥', star: '☆', starf: '★', check: '✓', infin: '∞', asymp: '≈', ne: '≠', le: '≤', ge: '≥',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', egrave: 'è', eacute: 'é', ecirc: 'ê', igrave: 'ì',
  iacute: 'í', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ugrave: 'ù', uacute: 'ú', yacute: 'ý',
};
/** Entities whose case matters (uppercase letters). */
const NAMED_CASE: Record<string, string> = {
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Igrave: 'Ì',
  Iacute: 'Í', Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ugrave: 'Ù', Uacute: 'Ú', Yacute: 'Ý',
  Prime: '″', Dagger: '‡',
};

export function decodeEntities(s: string): string {
  // Double-encoded entities ("&amp;rsaquo;") are common on novel sites.
  return s.replace(/&amp;(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, '&$1;').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, body: string) => {
    if (body[0] === '#') {
      const cp = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return '';
      return String.fromCodePoint(cp);
    }
    const v = NAMED_CASE[body] ?? NAMED[body.toLowerCase()];
    return v ?? m;
  });
}

const BLOCK = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'section', 'article', 'br', 'tr',
  'hr', 'pre', 'dt', 'dd', 'figcaption', 'header', 'footer', 'aside', 'main', 'nav', 'ul', 'ol', 'table',
  'body', 'center',
]);
const SKIP = new Set(['head', 'script', 'style', 'svg', 'math', 'title', 'noscript']);
const HEADINGS = new Set(['h1', 'h2', 'h3']);

export interface HtmlParseResult {
  paragraphs: Paragraph[];
  /** Anchor id → paragraph index (only ids that were requested). */
  anchors: Map<string, number>;
  title: string | null;
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return m ? (m[2] ?? m[3] ?? m[4] ?? null) : null;
}

export function htmlToParagraphs(html: string, wantedAnchors: Set<string> = new Set()): HtmlParseResult {
  const paragraphs: Paragraph[] = [];
  const anchors = new Map<string, number>();
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  let title: string | null = titleMatch ? collapseSpaces(decodeEntities(titleMatch[1])) || null : null;
  let buf = '';
  let headingDepth = 0;
  let skipDepth = 0;
  let skipTag = '';
  let inTitle = false;
  let titleBuf = '';
  let pendingAnchors: string[] = [];
  let preDepth = 0;

  const flush = () => {
    const text = collapseSpaces(normalizeText(decodeEntities(buf)));
    buf = '';
    if (!text) return;
    const idx = paragraphs.length;
    paragraphs.push({ text, heading: headingDepth > 0 || undefined, standalone: true });
    for (const a of pendingAnchors) anchors.set(a, idx);
    pendingAnchors = [];
  };

  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([a-zA-Z][\w:.-]*)([^>]*?)(\/?)>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[6] !== undefined || m[1] !== undefined) {
      const text = m[6] ?? m[1];
      if (skipDepth > 0) {
        if (inTitle) titleBuf += text;
        continue;
      }
      if (preDepth > 0) {
        const lines = text.split('\n');
        lines.forEach((l, i) => {
          if (i > 0) flush();
          buf += l;
        });
      } else buf += text.replace(/\s+/g, ' ');
      continue;
    }
    const closing = m[2] === '/';
    const tag = (m[3] ?? '').toLowerCase().replace(/^.*:/, '');
    const attrs = m[4] ?? '';
    const selfClosing = m[5] === '/';
    if (skipDepth > 0) {
      if (tag === skipTag) {
        if (closing) skipDepth--;
        else if (!selfClosing) skipDepth++;
        if (skipDepth === 0 && inTitle) {
          title = collapseSpaces(decodeEntities(titleBuf)) || null;
          inTitle = false;
        }
      }
      continue;
    }
    if (!closing && SKIP.has(tag) && !selfClosing) {
      skipDepth = 1;
      skipTag = tag;
      if (tag === 'title') {
        inTitle = true;
        titleBuf = '';
      }
      continue;
    }
    if (!closing) {
      const id = attr(attrs, 'id') ?? attr(attrs, 'name');
      if (id && wantedAnchors.has(id)) {
        if (buf.trim()) flush();
        pendingAnchors.push(id);
      }
    }
    if (BLOCK.has(tag)) {
      flush();
      if (HEADINGS.has(tag)) headingDepth += closing ? -1 : selfClosing ? 0 : 1;
      if (tag === 'pre') preDepth += closing ? -1 : selfClosing ? 0 : 1;
      headingDepth = Math.max(0, headingDepth);
      preDepth = Math.max(0, preDepth);
    } else if (tag === 'img' && !closing) {
      const alt = attr(attrs, 'alt');
      if (alt && alt.trim().length > 1) buf += ` ${alt} `;
    }
  }
  flush();
  // Anchors pointing past the last paragraph map to the end.
  for (const a of pendingAnchors) anchors.set(a, paragraphs.length);
  return { paragraphs, anchors, title };
}

/** Very small XML helpers for OPF/NCX/DOCX parts. */
export function xmlAttr(tagSource: string, name: string): string | null {
  return attr(tagSource, name);
}

export function xmlTags(xml: string, tagName: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${tagName}\\b[^>]*?(?:/>|>[\\s\\S]*?</(?:[\\w-]+:)?${tagName}>)`, 'gi');
  return xml.match(re) ?? [];
}

export function xmlText(fragment: string): string {
  return collapseSpaces(normalizeText(decodeEntities(fragment.replace(/<[^>]+>/g, ' '))));
}
