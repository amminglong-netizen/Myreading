/**
 * Dictionary files: JSON, CSV, TSV and TXT (Vietphrase style) in and out, duplicate and conflict
 * detection for import previews. Formats are documented in docs/DICTIONARY.md.
 */
import { CATEGORIES, DICT_SCHEMA_VERSION, normalizeGenre, type Category, type DictEntry, type EntryContext } from './types';

export type DictFormat = 'json' | 'csv' | 'tsv' | 'txt';

export interface ParsedFile {
  name: string;
  format: DictFormat;
  entries: Omit<DictEntry, 'id'>[];
  /** Lines/rows that could not be read. */
  invalid: number;
  errors: string[];
  /** Name/source/license from a JSON header, when given. */
  meta?: { name?: string; source?: string; license?: string; language?: string };
}

const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));
const CATEGORY_ALIASES: Record<string, Category> = {
  common: 'vietphrase', phrase: 'expression', expressions: 'expression', sentence: 'expression', pattern: 'expression',
  names: 'name', person: 'name', place: 'name', title: 'name', terms: 'term', terminology: 'term', cultivation: 'term',
  idioms: 'idiom', chengyu: 'idiom', 'thành ngữ': 'idiom', 'hán việt': 'hanviet', hv: 'hanviet', vp: 'vietphrase',
  address: 'pronoun', pronouns: 'pronoun', contextual: 'context', 'ngữ cảnh': 'context', 'tên riêng': 'name', 'thuật ngữ': 'term',
};

export function toCategory(v: unknown, fallback: Category = 'vietphrase'): Category {
  const k = String(v ?? '').trim().toLowerCase();
  if (CATEGORY_IDS.has(k as Category)) return k as Category;
  return CATEGORY_ALIASES[k] ?? fallback;
}

const list = (v: unknown): string[] | undefined => {
  if (v == null || v === '') return undefined;
  const arr = Array.isArray(v) ? v : String(v).split(/[,;|]/);
  const out = arr.map((x) => String(x).trim().normalize('NFC')).filter(Boolean);
  return out.length ? out : undefined;
};

const CONTEXT_KEYS: (keyof EntryContext)[] = ['genres', 'books', 'before', 'after', 'notBefore', 'notAfter', 'sentence', 'notSentence'];
const CONTEXT_ALIASES: Record<string, keyof EntryContext> = {
  genres: 'genres', genre: 'genres', 'thể loại': 'genres', books: 'books',
  before: 'before', after: 'after', notbefore: 'notBefore', notafter: 'notAfter',
  sentence: 'sentence', notsentence: 'notSentence', 'not_before': 'notBefore', 'not_after': 'notAfter',
};

function normalizeContext(v: unknown): EntryContext | undefined {
  if (!v) return undefined;
  // The task's JSON example uses an array of genre-like tags.
  if (Array.isArray(v) || typeof v === 'string') {
    const g = list(v) && [...new Set(list(v)!.map(normalizeGenre))];
    return g?.length ? { genres: g } : undefined;
  }
  if (typeof v !== 'object') return undefined;
  const out: EntryContext = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    const key = CONTEXT_ALIASES[k.toLowerCase()] ?? (CONTEXT_KEYS.includes(k as keyof EntryContext) ? (k as keyof EntryContext) : null);
    if (!key) continue;
    const l = list(val);
    if (l) out[key] = key === 'genres' ? [...new Set(l.map(normalizeGenre))] : l;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Builds a clean entry from loose input; null when there is no source. */
export function normalizeEntry(raw: Record<string, unknown>, defaults: { category?: Category; tags?: string[] } = {}): Omit<DictEntry, 'id'> | null {
  const source = String(raw.source ?? raw.from ?? raw.original ?? raw.word ?? raw.key ?? '').trim().normalize('NFC');
  if (!source) return null;
  let target = String(raw.target ?? raw.to ?? raw.translation ?? raw.meaning ?? raw.value ?? '').trim().normalize('NFC');
  let alts = list(raw.alts ?? raw.alternatives ?? raw.alternates);
  if (!alts && target.includes('/') && !/\$\d/.test(target)) {
    // Vietphrase style "nghĩa 1/nghĩa 2": the first one is preferred.
    const parts = target.split('/').map((s) => s.trim()).filter(Boolean);
    target = parts[0] ?? '';
    alts = parts.slice(1);
    if (!alts.length) alts = undefined;
  }
  const entry: Omit<DictEntry, 'id'> = {
    source,
    target,
    category: toCategory(raw.category ?? raw.type, defaults.category),
  };
  if (alts?.length) entry.alts = alts.filter((a) => a !== target);
  const tags = list(raw.tags) ?? defaults.tags;
  if (tags?.length) entry.tags = tags;
  const p = Number(raw.priority);
  if (Number.isFinite(p) && p !== 0) entry.priority = p;
  const ctx = normalizeContext(raw.context ?? pickContext(raw));
  if (ctx) entry.context = ctx;
  if (raw.enabled === false || raw.enabled === 'false' || raw.enabled === '0') entry.enabled = false;
  if (raw.preferred === true || raw.preferred === 'true' || raw.preferred === '1') entry.preferred = true;
  if (raw.note) entry.note = String(raw.note);
  return entry;
}

function pickContext(raw: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (CONTEXT_ALIASES[k.toLowerCase()]) out[k] = v;
  return Object.keys(out).length ? out : undefined;
}

// ---------- TXT ----------

/**
 * TXT: one "convert = Thuần Việt" per line ("=", "→" or "->"; "nghĩa 1/nghĩa 2" for alternatives).
 * Optional "| key=value" fields: category, tags, priority, genres, before, after, notbefore,
 * notafter, sentence, notsentence (lists separated by ","). Lines starting with "#" are comments;
 * "## category: name" and "## tags: a,b" set defaults for the lines below.
 */
export function parseTxt(text: string, name = 'tu-dien.txt'): ParsedFile {
  const entries: Omit<DictEntry, 'id'>[] = [];
  const errors: string[] = [];
  let invalid = 0;
  let category: Category | undefined;
  let tags: string[] | undefined;
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  lines.forEach((rawLine, n) => {
    const line = rawLine.trim();
    if (!line) return;
    const directive = /^##\s*(category|tags|loại|thẻ)\s*:\s*(.*)$/i.exec(line);
    if (directive) {
      const key = directive[1].toLowerCase();
      if (key === 'category' || key === 'loại') category = directive[2].trim() ? toCategory(directive[2]) : undefined;
      else tags = list(directive[2]);
      return;
    }
    if (line.startsWith('#')) return;
    const [main, ...fields] = line.split(/\s+\|\s+/);
    const m = /^(.+?)\s*(?:=|→|->)\s*(.*)$/.exec(main);
    if (!m) {
      invalid++;
      if (errors.length < 5) errors.push(`Dòng ${n + 1}: thiếu dấu "=" (${line.slice(0, 40)})`);
      return;
    }
    const raw: Record<string, unknown> = { source: m[1], target: m[2] };
    const ctx: Record<string, unknown> = {};
    for (const f of fields) {
      const kv = /^([\wÀ-ỹ ]+?)\s*=\s*(.*)$/.exec(f.trim());
      if (!kv) continue;
      const key = kv[1].trim().toLowerCase();
      if (CONTEXT_ALIASES[key]) ctx[key] = kv[2];
      else raw[key] = kv[2];
    }
    if (Object.keys(ctx).length) raw.context = ctx;
    const e = normalizeEntry(raw, { category, tags });
    if (e) entries.push(e);
    else invalid++;
  });
  return { name, format: 'txt', entries, invalid, errors };
}

// ---------- CSV / TSV ----------

/** RFC 4180-ish CSV parsing (quotes, doubled quotes, newlines inside quotes). */
export function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const HEADER_WORDS = new Set(['source', 'target', 'from', 'to', 'gốc', 'nghĩa', 'category', 'original', 'translation']);

export function parseTable(text: string, format: 'csv' | 'tsv', name: string): ParsedFile {
  const rows = parseDelimited(text, format === 'tsv' ? '\t' : ',');
  const entries: Omit<DictEntry, 'id'>[] = [];
  const errors: string[] = [];
  let invalid = 0;
  if (!rows.length) return { name, format, entries, invalid, errors };
  let header: string[] | null = null;
  if (rows[0].some((c) => HEADER_WORDS.has(c.trim().toLowerCase()))) {
    header = rows.shift()!.map((c) => c.trim().toLowerCase().replace('gốc', 'source').replace('nghĩa', 'target'));
  }
  rows.forEach((r, n) => {
    const raw: Record<string, unknown> = {};
    if (header) header.forEach((h, i) => (raw[h] = r[i]));
    else {
      raw.source = r[0];
      raw.target = r[1];
      if (r[2]) raw.category = r[2];
    }
    const e = normalizeEntry(raw);
    if (e) entries.push(e);
    else {
      invalid++;
      if (errors.length < 5) errors.push(`Hàng ${n + (header ? 2 : 1)}: thiếu từ gốc`);
    }
  });
  return { name, format, entries, invalid, errors };
}

// ---------- JSON ----------

export function parseJson(text: string, name: string): ParsedFile {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    return { name, format: 'json', entries: [], invalid: 1, errors: ['Không đọc được JSON: ' + (e instanceof Error ? e.message : String(e))] };
  }
  let items: unknown[] = [];
  let meta: ParsedFile['meta'];
  if (Array.isArray(data)) items = data;
  else if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    const arr = d.dictionary ?? d.entries ?? d.items;
    if (Array.isArray(arr)) items = arr;
    else if (!('kind' in d)) {
      // { "convert": "thuần việt", ... }
      items = Object.entries(d).filter(([, v]) => typeof v === 'string').map(([source, target]) => ({ source, target }));
    }
    meta = { name: str(d.name), source: str(d.source), license: str(d.license), language: str(d.language) };
  }
  const entries: Omit<DictEntry, 'id'>[] = [];
  let invalid = 0;
  for (const it of items) {
    const e = it && typeof it === 'object' ? normalizeEntry(it as Record<string, unknown>) : null;
    if (e) entries.push(e);
    else invalid++;
  }
  const errors = invalid ? [`${invalid} mục không có từ gốc`] : [];
  if (!items.length) errors.push('Tệp JSON không có danh sách "dictionary"');
  return { name, format: 'json', entries, invalid, errors, meta };
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export function detectFormat(name: string, text: string): DictFormat {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'json') return 'json';
  if (ext === 'csv') return 'csv';
  if (ext === 'tsv') return 'tsv';
  if (ext === 'txt') return 'txt';
  const t = text.trimStart();
  if (t.startsWith('{') || t.startsWith('[')) return 'json';
  const first = t.split(/\r?\n/, 1)[0] ?? '';
  if (first.includes('\t') && !first.includes('=')) return 'tsv';
  if (first.includes(',') && !first.includes('=')) return 'csv';
  return 'txt';
}

export function parseDictFile(name: string, text: string): ParsedFile {
  const format = detectFormat(name, text);
  if (format === 'json') return parseJson(text, name);
  if (format === 'csv' || format === 'tsv') return parseTable(text, format, name);
  return parseTxt(text, name);
}

// ---------- export ----------

export function toJson(entries: DictEntry[], meta: { name: string; source?: string; license?: string }): string {
  return JSON.stringify(
    {
      version: DICT_SCHEMA_VERSION,
      language: 'vi-convert→vi',
      name: meta.name,
      ...(meta.source ? { source: meta.source } : {}),
      ...(meta.license ? { license: meta.license } : {}),
      exportedAt: new Date().toISOString(),
      dictionary: entries.map(({ id: _id, updatedAt: _u, ...e }) => e),
    },
    null,
    1,
  );
}

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function toCsv(entries: DictEntry[], delim = ','): string {
  const head = ['source', 'target', 'alts', 'category', 'tags', 'priority', 'enabled', 'genres', 'before', 'after', 'notBefore', 'notAfter', 'sentence', 'notSentence'];
  const cell = delim === ',' ? csvCell : (v: string) => v.replace(/[\t\r\n]+/g, ' ');
  const rows = entries.map((e) =>
    [
      e.source, e.target, (e.alts ?? []).join(';'), e.category, (e.tags ?? []).join(';'), String(e.priority ?? 0), e.enabled === false ? 'false' : 'true',
      ...(['genres', 'before', 'after', 'notBefore', 'notAfter', 'sentence', 'notSentence'] as const).map((k) => (e.context?.[k] ?? []).join(';')),
    ].map(cell).join(delim),
  );
  return [head.join(delim), ...rows].join('\n');
}

export function toTxt(entries: DictEntry[]): string {
  const lines = ['# Từ điển Thuần Việt — Myreading', '# Mỗi dòng: từ convert = từ thuần Việt (nghĩa phụ cách nhau bằng "/")', ''];
  for (const e of entries) {
    const fields: string[] = [`category=${e.category}`];
    if (e.tags?.length) fields.push(`tags=${e.tags.join(',')}`);
    if (e.priority) fields.push(`priority=${e.priority}`);
    for (const k of ['genres', 'before', 'after', 'notBefore', 'notAfter', 'sentence', 'notSentence'] as const) {
      if (e.context?.[k]?.length) fields.push(`${k.toLowerCase()}=${e.context[k]!.join(',')}`);
    }
    if (e.enabled === false) fields.push('enabled=false');
    lines.push(`${e.source}=${[e.target, ...(e.alts ?? [])].join('/')} | ${fields.join(' | ')}`);
  }
  return lines.join('\n');
}

// ---------- duplicates & conflicts ----------

/** Same phrase + same conditions = the same slot (a conflict if the translations differ). */
export function slotKey(e: Pick<DictEntry, 'source' | 'context'>): string {
  const c = e.context;
  const ctx = c
    ? CONTEXT_KEYS.filter((k) => c[k]?.length).map((k) => `${k}:${[...c[k]!].map((x) => x.toLowerCase()).sort().join(',')}`).join(';')
    : '';
  return `${e.source.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()}|${ctx}`;
}

export interface ImportConflict {
  source: string;
  existing: { id: string; target: string; layer: string; packName: string };
  incoming: Omit<DictEntry, 'id'>;
}

export interface ImportPlan {
  fresh: Omit<DictEntry, 'id'>[];
  duplicates: number;
  conflicts: ImportConflict[];
  /** Repeated inside the files themselves (the last one is kept). */
  internalDuplicates: number;
}

/** Splits incoming entries into new / already there / different translation for the same slot. */
export function planImport(
  incoming: Omit<DictEntry, 'id'>[],
  existing: { id: string; source: string; target: string; context?: EntryContext; layer: string; packName: string }[],
): ImportPlan {
  const have = new Map<string, (typeof existing)[number]>();
  for (const e of existing) {
    const k = slotKey(e);
    const prev = have.get(k);
    // Compare against the strongest existing layer for the slot.
    const rank = (l: string) => (l === 'user' ? 3 : l === 'import' ? 2 : 1);
    if (!prev || rank(e.layer) >= rank(prev.layer)) have.set(k, e);
  }
  const seen = new Map<string, Omit<DictEntry, 'id'>>();
  let internalDuplicates = 0;
  for (const e of incoming) {
    const k = slotKey(e);
    if (seen.has(k)) internalDuplicates++;
    seen.set(k, e);
  }
  const fresh: Omit<DictEntry, 'id'>[] = [];
  const conflicts: ImportConflict[] = [];
  let duplicates = 0;
  for (const [k, e] of seen) {
    const old = have.get(k);
    if (!old) fresh.push(e);
    else if (old.target.toLowerCase() === e.target.toLowerCase()) duplicates++;
    else conflicts.push({ source: e.source, existing: { id: old.id, target: old.target, layer: old.layer, packName: old.packName }, incoming: e });
  }
  return { fresh, duplicates, conflicts, internalDuplicates };
}
