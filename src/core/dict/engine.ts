/**
 * The Thuần Việt conversion engine.
 *
 * Pipeline: built-in sentence patterns → dictionary pass → text.
 * Dictionary pass: text is split into words (Vietnamese syllables, single CJK characters) and
 * separators. At each word the trie is walked as far as possible; the LONGEST phrase whose entry
 * fits its context wins, else shorter ones are tried. Phrases only span words separated by spaces,
 * never punctuation, and never start or end inside a word. Separators, punctuation and paragraph
 * text outside matches are copied unchanged. Among entries for the same phrase: user > import >
 * built-in, then entries whose context conditions matched, then "preferred", then priority.
 */
import { applyPatterns, WORD } from './patterns';
import {
  isEnabled,
  LAYER_WEIGHT,
  STYLE_CATEGORIES,
  GENRES,
  type ConvertStyle,
  type EntryContext,
  type LayeredEntry,
} from './types';

// ---------- tokens ----------

const WORD_RE = new RegExp(`[${WORD}]+|[\\u3400-\\u9fff\\uf900-\\ufaff]`, 'g');
const CJK_RE = /^[㐀-鿿豈-﫿]$/;
const SPACE_GAP = /^[ \t ]+$/;
const SENTENCE_END = /[.!?…。！？\n]/;

export interface Token {
  /** Lower-case NFC form used for matching. */
  k: string;
  start: number;
  end: number;
  /** Sentence number (for "sentence contains" conditions). */
  s: number;
}

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let sentence = 0;
  let last = 0;
  WORD_RE.lastIndex = 0;
  for (let m = WORD_RE.exec(text); m; m = WORD_RE.exec(text)) {
    if (SENTENCE_END.test(text.slice(last, m.index))) sentence++;
    out.push({ k: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length, s: sentence });
    last = m.index + m[0].length;
  }
  return out;
}

/** May a phrase continue from token a to the next token b? Only across plain spaces (or CJK). */
function joins(text: string, a: Token, b: Token): boolean {
  if (a.end === b.start) return CJK_RE.test(text.charAt(a.start)) || CJK_RE.test(text.charAt(b.start));
  return SPACE_GAP.test(text.slice(a.end, b.start));
}

const NUMBER_WORDS = new Set(
  'một hai ba bốn năm sáu bảy tám chín mười mươi trăm nghìn ngàn vạn ức triệu tỷ mấy vài nửa linh lẻ mốt tư rưỡi'.split(' '),
);
const isNumber = (k: string) => /^[0-9]+$/.test(k) || NUMBER_WORDS.has(k);

/** Splits an entry source into match keys; "*" (any word) and "#" (number) are wildcards. */
export function sourceKeys(source: string): string[] {
  const s = source.normalize('NFC').toLowerCase().replace(/\{(?:số|so|n)\}/g, ' # ');
  const keys: string[] = [];
  const re = new RegExp(`[${WORD}]+|[\\u3400-\\u9fff\\uf900-\\ufaff]|[*#]`, 'g');
  for (let m = re.exec(s); m; m = re.exec(s)) keys.push(m[0]);
  return keys;
}

// ---------- trie ----------

interface Node {
  next: Map<string, Node>;
  entries?: LayeredEntry[];
}
const newNode = (): Node => ({ next: new Map() });

export interface EngineOptions {
  style: ConvertStyle;
  /** Genres of the book being read. */
  genres?: string[];
  bookId?: string;
}

export interface Segment {
  /** Span in the pattern-processed text (what entries are matched against). */
  pStart: number;
  pEnd: number;
  /** Span in the output. */
  oStart: number;
  oEnd: number;
  entryId: string;
  source: string;
  target: string;
}

export interface Converted {
  text: string;
  /** Text after built-in patterns, before the dictionary (offsets of segments point here). */
  pre: string;
  segments: Segment[];
}

export interface Engine {
  (text: string): string;
  convertWithSegments(text: string): Converted;
  /** Entries in use (after style / book filters). */
  size: number;
  style: ConvertStyle;
}

function contextScore(c: EntryContext | undefined): number {
  if (!c) return 0;
  return (c.before?.length ? 1 : 0) + (c.after?.length ? 1 : 0) + (c.notBefore?.length ? 1 : 0) + (c.notAfter?.length ? 1 : 0) +
    (c.sentence?.length ? 1 : 0) + (c.notSentence?.length ? 1 : 0) + (c.genres?.length ? 1 : 0) + (c.books?.length ? 2 : 0);
}

function score(e: LayeredEntry): number {
  return LAYER_WEIGHT[e.layer] * 1000 + (e.packOrder ?? 0) * 10 + contextScore(e.context) * 5 + (e.preferred ? 3 : 0) + Math.max(-2, Math.min(2, (e.priority ?? 0) / 50));
}

const phraseKeys = (list: string[] | undefined) => (list ?? []).map(sourceKeys).filter((k) => k.length);

interface Compiled {
  entry: LayeredEntry;
  before: string[][];
  after: string[][];
  notBefore: string[][];
  notAfter: string[][];
  sentence: string[][];
  notSentence: string[][];
}

const MODERN = new Set(GENRES.filter((g) => g.modern).map((g) => g.id));

/** Whether an entry is used at all for this book and style (static filters). */
export function entryApplies(e: LayeredEntry, opts: EngineOptions): boolean {
  if (!isEnabled(e)) return false;
  const style = opts.style;
  // The reader's own entries are always used; others follow the style.
  if (e.layer !== 'user' && !STYLE_CATEGORIES[style].has(e.category)) return false;
  if (style === 'literal' && e.layer === 'user' && !['name', 'pronoun', 'grammar', 'term'].includes(e.category) && !e.context?.books?.length) {
    // "Sát nghĩa": the reader's names/terms and book lists still apply; general rewording does not.
    return false;
  }
  const c = e.context;
  if (c?.books?.length && (!opts.bookId || !c.books.includes(opts.bookId))) return false;
  const genres = opts.genres ?? [];
  // Genre-bound wording is used only for books tagged with one of those genres.
  if (c?.genres?.length && !c.genres.some((g) => genres.includes(g))) return false;
  if (style === 'flex' && e.layer !== 'user' && (e.category === 'hanviet' || e.category === 'idiom')) {
    // Plain-Vietnamese replacements of Hán Việt suit modern settings; ancient settings keep them.
    if (!genres.length || !genres.some((g) => MODERN.has(g))) return false;
  }
  return true;
}

export function buildEngine(entries: readonly LayeredEntry[], opts: EngineOptions): Engine {
  const root = newNode();
  const compiled = new Map<LayeredEntry, Compiled>();
  let size = 0;
  for (const e of entries) {
    if (!entryApplies(e, opts)) continue;
    const keys = sourceKeys(e.source);
    if (!keys.length || keys.every((k) => k === '*' || k === '#')) continue;
    let node = root;
    for (const k of keys) {
      let n = node.next.get(k);
      if (!n) node.next.set(k, (n = newNode()));
      node = n;
    }
    (node.entries ??= []).push(e);
    compiled.set(e, {
      entry: e,
      before: phraseKeys(e.context?.before),
      after: phraseKeys(e.context?.after),
      notBefore: phraseKeys(e.context?.notBefore),
      notAfter: phraseKeys(e.context?.notAfter),
      sentence: phraseKeys(e.context?.sentence),
      notSentence: phraseKeys(e.context?.notSentence),
    });
    size++;
  }
  // Best candidates first.
  const sortNode = (n: Node) => {
    n.entries?.sort((a, b) => score(b) - score(a));
    n.next.forEach(sortNode);
  };
  sortNode(root);

  // --- context checks on the token stream ---
  const endsBefore = (text: string, toks: Token[], i: number, phrase: string[]) => {
    // phrase must occupy tokens [i - len, i) joined by spaces, right before token i
    const n = phrase.length;
    if (i - n < 0) return false;
    for (let j = 0; j < n; j++) if (toks[i - n + j].k !== phrase[j]) return false;
    for (let j = i - n; j < i; j++) if (!joins(text, toks[j], toks[j + 1])) return false;
    return true;
  };
  const startsAt = (text: string, toks: Token[], i: number, phrase: string[]) => {
    const n = phrase.length;
    if (i + n > toks.length || i === 0) return false;
    if (!joins(text, toks[i - 1], toks[i])) return false;
    for (let j = 0; j < n; j++) {
      if (toks[i + j].k !== phrase[j]) return false;
      if (j > 0 && !joins(text, toks[i + j - 1], toks[i + j])) return false;
    }
    return true;
  };
  const inSentence = (toks: Token[], from: number, to: number, sid: number, phrase: string[]) => {
    let a = from;
    while (a > 0 && toks[a - 1].s === sid) a--;
    let b = to;
    while (b < toks.length && toks[b].s === sid) b++;
    outer: for (let i = a; i + phrase.length <= b; i++) {
      if (i < to && i + phrase.length > from) continue; // not the match itself
      for (let j = 0; j < phrase.length; j++) if (toks[i + j].k !== phrase[j]) continue outer;
      return true;
    }
    return false;
  };
  const fits = (c: Compiled, text: string, toks: Token[], i: number, end: number) => {
    if (c.before.length && !c.before.some((p) => endsBefore(text, toks, i, p))) return false;
    if (c.notBefore.some((p) => endsBefore(text, toks, i, p))) return false;
    if (c.after.length && !c.after.some((p) => startsAt(text, toks, end, p))) return false;
    if (c.notAfter.some((p) => startsAt(text, toks, end, p))) return false;
    const sid = toks[i].s;
    if (c.sentence.length && !c.sentence.some((p) => inSentence(toks, i, end, sid, p))) return false;
    if (c.notSentence.some((p) => inSentence(toks, i, end, sid, p))) return false;
    return true;
  };

  interface Hit {
    end: number;
    entry: LayeredEntry;
    caps: [number, number][];
  }

  /** All trie paths from token i; returns the longest hit whose entry fits. */
  const match = (text: string, toks: Token[], i: number): Hit | null => {
    let best = null as Hit | null;
    const walk = (node: Node, j: number, caps: [number, number][]) => {
      // node has consumed tokens [i, j)
      if (node.entries && j > i && (!best || j > best.end)) {
        for (const e of node.entries) {
          const c = compiled.get(e)!;
          if (fits(c, text, toks, i, j)) {
            best = { end: j, entry: e, caps };
            break;
          }
        }
      }
      if (j >= toks.length) return;
      if (j > i && !joins(text, toks[j - 1], toks[j])) return;
      const t = toks[j];
      const exact = node.next.get(t.k);
      if (exact) walk(exact, j + 1, caps);
      const star = node.next.get('*');
      if (star) walk(star, j + 1, [...caps, [t.start, t.end]]);
      if (isNumber(t.k)) {
        const num = node.next.get('#');
        if (num) walk(num, j + 1, [...caps, [t.start, t.end]]);
      }
    };
    walk(root, i, []);
    return best;
  };

  const keepCase = (span: string, out: string) => {
    if (!out) return out;
    const letters = span.replace(new RegExp(`[^${WORD}]`, 'g'), '');
    if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return out.toUpperCase();
    const first = span.charAt(0);
    if (first !== first.toLowerCase() && out.charAt(0) === out.charAt(0).toLowerCase()) return out.charAt(0).toUpperCase() + out.slice(1);
    return out;
  };

  const render = (text: string, toks: Token[], i: number, hit: Hit) => {
    const span = text.slice(toks[i].start, toks[hit.end - 1].end);
    const target = hit.entry.target;
    if (!target) return span; // "keep as is"
    let out = target.normalize('NFC');
    if (hit.caps.length) out = out.replace(/\$(\d)/g, (_m, d) => {
      const c = hit.caps[Number(d) - 1];
      return c ? text.slice(c[0], c[1]) : '';
    });
    return keepCase(span, out);
  };

  const withStyle = opts.style !== 'literal';

  const convertWithSegments = (input: string): Converted => {
    if (!input) return { text: input, pre: input, segments: [] };
    const pre = applyPatterns(input.normalize('NFC'), withStyle);
    if (!size) return { text: pre, pre, segments: [] };
    const toks = tokenize(pre);
    const segments: Segment[] = [];
    let out = '';
    let pos = 0;
    for (let i = 0; i < toks.length; ) {
      const hit = match(pre, toks, i);
      if (!hit) {
        i++;
        continue;
      }
      const pStart = toks[i].start;
      const pEnd = toks[hit.end - 1].end;
      out += pre.slice(pos, pStart);
      const rep = render(pre, toks, i, hit);
      segments.push({ pStart, pEnd, oStart: out.length, oEnd: out.length + rep.length, entryId: hit.entry.id, source: pre.slice(pStart, pEnd), target: rep });
      out += rep;
      pos = pEnd;
      i = hit.end;
    }
    out += pre.slice(pos);
    return { text: out, pre, segments };
  };

  const engine = ((text: string) => convertWithSegments(text).text) as Engine;
  engine.convertWithSegments = convertWithSegments;
  engine.size = size;
  engine.style = opts.style;
  return engine;
}

/**
 * Maps a selection in converted text back to the convert wording: selection edges that fall
 * inside a replaced phrase snap to the whole phrase.
 */
export function locate(conv: Converted, oStart: number, oEnd: number): { source: string; shown: string; segments: Segment[] } {
  const toPre = (o: number, edge: 'start' | 'end') => {
    let delta = 0;
    for (const s of conv.segments) {
      if (o < s.oStart) break;
      if (o < s.oEnd || (edge === 'end' && o === s.oEnd)) return edge === 'start' ? { p: s.pStart, o: s.oStart } : { p: s.pEnd, o: s.oEnd };
      delta = s.pEnd - s.oEnd;
    }
    return { p: o + delta, o };
  };
  const a = toPre(oStart, 'start');
  const b = toPre(Math.max(oStart, oEnd), 'end');
  const segments = conv.segments.filter((s) => s.oStart < b.o && s.oEnd > a.o);
  return { source: conv.pre.slice(a.p, b.p).trim(), shown: conv.text.slice(a.o, b.o).trim(), segments };
}

/** Converts a chapter without blocking the UI: yields to the event loop every few paragraphs. */
export async function convertChapterAsync(
  engine: Engine,
  ch: { title: string; paragraphs: string[] },
  opts: { every?: number; signal?: { aborted: boolean } } = {},
): Promise<{ title: string; paragraphs: string[] }> {
  const every = opts.every ?? 40;
  const paragraphs: string[] = new Array(ch.paragraphs.length);
  let chars = 0;
  for (let i = 0; i < ch.paragraphs.length; i++) {
    paragraphs[i] = engine(ch.paragraphs[i]);
    chars += ch.paragraphs[i].length;
    if ((i + 1) % every === 0 || chars > 20000) {
      chars = 0;
      await new Promise((r) => setTimeout(r, 0));
      if (opts.signal?.aborted) throw new Error('cancelled');
    }
  }
  return { title: engine(ch.title), paragraphs };
}
