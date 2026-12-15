/**
 * The offline Thuần Việt dictionary on the device.
 *
 * Storage (SettingsRepo: SQLite on the phone, IndexedDB on the web):
 *   dict:index            — schema version, revision log, packs, disabled built-in entries
 *   dict:pack:<id>        — entries of the reader's own pack ("user") and of each imported pack
 *   dict:book:<bookId>    — the book's genres (used by genre-bound entries and the "flex" style)
 *   conv:<chapterId>      — a converted chapter (revision, style, text) so it isn't redone
 * The built-in pack ships with the app (data/dictionaries/builtin-vi.json) and is never written;
 * the reader can only switch its entries off or override them with their own.
 */
import { create } from 'zustand';
import builtinFile from '../../data/dictionaries/builtin-vi.json';
import { buildEngine, convertChapterAsync, type Engine } from '../core/dict/engine';
import { applyPatterns } from '../core/dict/patterns';
import { isFresh, recordChange, type ChangeLog } from '../core/dict/cache';
import {
  parseDictFile,
  planImport,
  slotKey,
  toCsv,
  toJson,
  toTxt,
  type DictFormat,
  type ImportPlan,
  type ParsedFile,
} from '../core/dict/format';
import {
  DICT_SCHEMA_VERSION,
  isEnabled,
  normalizeGenre,
  type Category,
  type ConvertStyle,
  type DictEntry,
  type Layer,
  type LayeredEntry,
} from '../core/dict/types';
import { ChaptersRepo, SettingsRepo } from '../storage/repositories';

// ---------- state ----------

export interface PackMeta {
  id: string;
  name: string;
  kind: 'user' | 'import';
  enabled: boolean;
  count: number;
  createdAt: number;
  source?: string;
  license?: string;
}

interface DictIndex extends ChangeLog {
  schema: number;
  packs: PackMeta[];
  builtinDisabled: string[];
}

interface State {
  index: DictIndex;
  builtin: DictEntry[];
  packs: Map<string, DictEntry[]>;
}

const INDEX_KEY = 'dict:index';
const packKey = (id: string) => `dict:pack:${id}`;
const bookKey = (id: string) => `dict:book:${id}`;
const convKey = (chapterId: string) => `conv:${chapterId}`;
const USER = 'user';

export const BUILTIN_INFO = {
  name: String((builtinFile as { name?: string }).name ?? 'Từ điển có sẵn'),
  license: String((builtinFile as { license?: string }).license ?? 'CC0-1.0'),
  source: String((builtinFile as { source?: string }).source ?? 'Myreading'),
};
const BUILTIN: DictEntry[] = ((builtinFile as { dictionary: DictEntry[] }).dictionary ?? []).map((e) => ({ ...e }));

/** Bumped on every change, so open screens and readers refresh. */
export const useDictVersion = create<{ version: number; bump: () => void }>((set) => ({
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 })),
}));

let state: State | null = null;
let loading: Promise<State> | null = null;
let engineCache = new Map<string, Engine>();

const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Loads the dictionary (once), migrating the old plain-text lists on first run. */
export function loadDict(): Promise<State> {
  if (state) return Promise.resolve(state);
  loading ??= (async () => {
    let index = await SettingsRepo.get<DictIndex | null>(INDEX_KEY, null as never);
    const packs = new Map<string, DictEntry[]>();
    if (!index || !index.schema) {
      index = { schema: DICT_SCHEMA_VERSION, rev: 0, changes: [], oldestRev: 0, packs: [], builtinDisabled: [] };
      // Migration from the earlier "global list" text (one "a = b" per line).
      const old = await SettingsRepo.get<{ text: string }>('thuanviet:global', { text: '' });
      const migrated = parseLegacy(old.text).map((e) => ({ ...e, id: newId('u'), tags: ['danh sách cũ'] }));
      index.packs.push({ id: USER, name: 'Từ điển của tôi', kind: 'user', enabled: true, count: migrated.length, createdAt: Date.now() });
      await SettingsRepo.set(packKey(USER), { entries: migrated });
      await SettingsRepo.set(INDEX_KEY, index);
    }
    for (const p of index.packs) {
      const { entries } = await SettingsRepo.get<{ entries: DictEntry[] }>(packKey(p.id), { entries: [] });
      packs.set(p.id, entries);
    }
    if (!packs.has(USER)) packs.set(USER, []);
    state = { index, builtin: BUILTIN, packs };
    return state;
  })();
  return loading;
}

/** Old list format: "từ = nghĩa" per line ("=", "→", "->" or ":"), "#" comments. */
export function parseLegacy(text: string): Omit<DictEntry, 'id'>[] {
  const out: Omit<DictEntry, 'id'>[] = [];
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(.+?)\s*(?:=|→|->|:)\s*(.*)$/.exec(line);
    if (!m || !m[1].trim()) continue;
    out.push({ source: m[1].trim().normalize('NFC'), target: m[2].trim().normalize('NFC'), category: 'vietphrase' });
  }
  return out;
}

async function persist(s: State, changed: string[] | '*', packIds: string[]) {
  const log = recordChange(s.index, changed);
  s.index = { ...s.index, ...log };
  for (const p of s.index.packs) p.count = s.packs.get(p.id)?.length ?? 0;
  for (const id of packIds) await SettingsRepo.set(packKey(id), { entries: s.packs.get(id) ?? [] });
  await SettingsRepo.set(INDEX_KEY, s.index);
  engineCache = new Map();
  useDictVersion.getState().bump();
}

// ---------- reading entries ----------

export interface ListedEntry extends LayeredEntry {
  packName: string;
  /** Switched off (built-in entries are switched off, not deleted). */
  disabled: boolean;
}

export function layered(s: State, opts: { includeDisabled?: boolean } = {}): ListedEntry[] {
  const out: ListedEntry[] = [];
  const off = new Set(s.index.builtinDisabled);
  for (const e of s.builtin) {
    const disabled = off.has(e.id) || !isEnabled(e);
    if (disabled && !opts.includeDisabled) continue;
    out.push({ ...e, layer: 'builtin', pack: 'builtin', packName: 'Có sẵn', disabled, enabled: !disabled });
  }
  s.index.packs.forEach((p, order) => {
    if (!p.enabled && !opts.includeDisabled) return;
    for (const e of s.packs.get(p.id) ?? []) {
      const disabled = !isEnabled(e) || !p.enabled;
      if (disabled && !opts.includeDisabled) continue;
      out.push({ ...e, layer: p.kind === 'user' ? 'user' : 'import', pack: p.id, packOrder: order, packName: p.name, disabled });
    }
  });
  return out;
}

export async function listEntries(): Promise<{ entries: ListedEntry[]; packs: PackMeta[]; builtinCount: number }> {
  const s = await loadDict();
  return { entries: layered(s, { includeDisabled: true }), packs: s.index.packs, builtinCount: s.builtin.length };
}

// ---------- editing ----------

export type EntryInput = Omit<DictEntry, 'id' | 'updatedAt'>;

function cleanInput(e: EntryInput): EntryInput {
  const out: EntryInput = { ...e, source: e.source.trim().normalize('NFC'), target: e.target.trim().normalize('NFC') };
  out.alts = (e.alts ?? []).map((a) => a.trim().normalize('NFC')).filter((a) => a && a !== out.target);
  if (!out.alts.length) delete out.alts;
  if (out.context) {
    const c: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(out.context)) {
      const l = (v ?? []).map((x: string) => x.trim()).filter(Boolean);
      if (l.length) c[k] = k === 'genres' ? l.map(normalizeGenre) : l;
    }
    out.context = Object.keys(c).length ? c : undefined;
    if (!out.context) delete out.context;
  }
  if (!out.tags?.length) delete out.tags;
  if (!out.priority) delete out.priority;
  return out;
}

/**
 * Saves an entry. New entries and edits of built-in entries go to the reader's own pack (a
 * built-in entry is then overridden, not changed). Edits of imported/own entries change them.
 */
export async function saveEntry(input: EntryInput, existing?: { id: string; pack: string; source: string }): Promise<DictEntry> {
  const s = await loadDict();
  const e = cleanInput(input);
  if (!e.source) throw new Error('Thiếu từ gốc');
  const now = Date.now();
  const changed = [e.source, ...(existing ? [existing.source] : [])];
  if (existing && existing.pack !== 'builtin' && s.packs.has(existing.pack)) {
    const list = s.packs.get(existing.pack)!;
    const i = list.findIndex((x) => x.id === existing.id);
    const saved: DictEntry = { ...e, id: existing.id, updatedAt: now };
    if (i >= 0) list[i] = saved;
    else list.push(saved);
    await persist(s, changed, [existing.pack]);
    return saved;
  }
  const user = s.packs.get(USER)!;
  // Same phrase + same conditions already in the reader's pack: update it.
  const k = slotKey(e);
  const i = user.findIndex((x) => slotKey(x) === k);
  const saved: DictEntry = { ...e, id: i >= 0 ? user[i].id : newId('u'), updatedAt: now };
  if (i >= 0) user[i] = saved;
  else user.push(saved);
  await persist(s, changed, [USER]);
  return saved;
}

export async function deleteEntry(item: { id: string; pack: string; source: string }): Promise<void> {
  const s = await loadDict();
  if (item.pack === 'builtin') {
    if (!s.index.builtinDisabled.includes(item.id)) s.index.builtinDisabled.push(item.id);
    await persist(s, [item.source], []);
    return;
  }
  const list = s.packs.get(item.pack);
  if (!list) return;
  s.packs.set(item.pack, list.filter((x) => x.id !== item.id));
  await persist(s, [item.source], [item.pack]);
}

export async function setEntryEnabled(item: { id: string; pack: string; source: string }, enabled: boolean): Promise<void> {
  const s = await loadDict();
  if (item.pack === 'builtin') {
    s.index.builtinDisabled = s.index.builtinDisabled.filter((x) => x !== item.id);
    if (!enabled) s.index.builtinDisabled.push(item.id);
    await persist(s, [item.source], []);
    return;
  }
  const list = s.packs.get(item.pack);
  const e = list?.find((x) => x.id === item.id);
  if (!e) return;
  if (enabled) delete e.enabled;
  else e.enabled = false;
  await persist(s, [item.source], [item.pack]);
}

/** Makes `target` the preferred translation (the old one becomes an alternative). */
export async function preferTranslation(item: ListedEntry, target: string): Promise<void> {
  const alts = [item.target, ...(item.alts ?? [])].filter((a) => a && a !== target);
  await saveEntry({ ...stripListed(item), target, alts, preferred: true }, item);
}

export function stripListed(e: ListedEntry): EntryInput {
  const { id: _i, layer: _l, pack: _p, packOrder: _o, packName: _n, disabled: _d, updatedAt: _u, ...rest } = e;
  return rest;
}

export async function setPackEnabled(id: string, enabled: boolean): Promise<void> {
  const s = await loadDict();
  const p = s.index.packs.find((x) => x.id === id);
  if (!p) return;
  p.enabled = enabled;
  await persist(s, '*', []);
}

export async function deletePack(id: string): Promise<void> {
  if (id === USER) return;
  const s = await loadDict();
  s.index.packs = s.index.packs.filter((p) => p.id !== id);
  s.packs.delete(id);
  await SettingsRepo.set(packKey(id), { entries: [] });
  await persist(s, '*', []);
}

// ---------- quick edit while reading ----------

/** Saves a correction made on the reading screen. `bookId` limits it to that book. */
export async function quickSave(opts: { source: string; target: string; category?: Category; bookId?: string | null }): Promise<DictEntry> {
  return saveEntry({
    source: opts.source,
    target: opts.target,
    category: opts.category ?? 'vietphrase',
    context: opts.bookId ? { books: [opts.bookId] } : undefined,
    tags: ['sửa khi đọc'],
  });
}

// ---------- import / export ----------

export interface ImportPreview {
  files: ParsedFile[];
  plan: ImportPlan;
  total: number;
}

export async function previewImport(files: { name: string; text: string }[]): Promise<ImportPreview> {
  const s = await loadDict();
  const parsed = files.map((f) => parseDictFile(f.name, f.text));
  const incoming = parsed.flatMap((p) => p.entries);
  const existing = layered(s).map((e) => ({ id: e.id, source: e.source, target: e.target, context: e.context, layer: e.layer, packName: e.packName }));
  return { files: parsed, plan: planImport(incoming, existing), total: incoming.length };
}

export type ConflictChoice = 'keep' | 'replace' | 'alt';

/**
 * Applies a previewed import. Entries go to a new pack (or the reader's own pack when `into` is
 * "user"). Conflicts: keep the current translation, use the imported one, or add the imported
 * one as an alternative of the current entry.
 */
export async function applyImport(preview: ImportPreview, opts: { into: 'pack' | 'user'; name: string; conflicts: ConflictChoice }): Promise<{ added: number; packId: string }> {
  const s = await loadDict();
  const now = Date.now();
  const toAdd: DictEntry[] = preview.plan.fresh.map((e) => ({ ...e, id: newId('i'), updatedAt: now }));
  const touched = new Set<string>();
  const changed: string[] = toAdd.map((e) => e.source);
  for (const c of preview.plan.conflicts) {
    if (opts.conflicts === 'keep') continue;
    if (opts.conflicts === 'replace') {
      toAdd.push({ ...c.incoming, id: newId('i'), updatedAt: now });
      changed.push(c.source);
      continue;
    }
    // "alt": add the imported translation to the current entry (built-in ones get an override).
    const cur = layered(s).find((e) => e.id === c.existing.id);
    if (!cur) continue;
    const alts = [...new Set([...(cur.alts ?? []), c.incoming.target, ...(c.incoming.alts ?? [])])].filter((a) => a && a !== cur.target);
    if (cur.pack === 'builtin') {
      const user = s.packs.get(USER)!;
      user.push({ ...stripListed(cur), alts, id: newId('u'), updatedAt: now });
      touched.add(USER);
    } else {
      const list = s.packs.get(cur.pack)!;
      const e = list.find((x) => x.id === cur.id);
      if (e) e.alts = alts;
      touched.add(cur.pack);
    }
    changed.push(c.source);
  }
  let packId = USER;
  if (opts.into === 'user') {
    s.packs.get(USER)!.push(...toAdd.map((e) => ({ ...e, id: newId('u') })));
    touched.add(USER);
  } else if (toAdd.length) {
    packId = newId('p');
    const meta = preview.files.find((f) => f.meta)?.meta;
    s.index.packs.push({ id: packId, name: opts.name || meta?.name || 'Từ điển nhập', kind: 'import', enabled: true, count: toAdd.length, createdAt: now, source: meta?.source ?? preview.files.map((f) => f.name).join(', '), license: meta?.license });
    s.packs.set(packId, toAdd);
    touched.add(packId);
  }
  await persist(s, changed.length > 2000 ? '*' : changed, [...touched]);
  return { added: toAdd.length, packId };
}

export type ExportScope = 'all' | 'user' | 'builtin' | string;

/** Exports entries (enabled and disabled) of a scope: all, the reader's own, built-in or a pack id. */
export async function exportDict(scope: ExportScope, format: DictFormat): Promise<{ filename: string; text: string; count: number }> {
  const s = await loadDict();
  const all = layered(s, { includeDisabled: true });
  const pick = scope === 'all' ? all : scope === 'builtin' ? all.filter((e) => e.layer === 'builtin') : all.filter((e) => e.pack === (scope === 'user' ? USER : scope));
  const entries: DictEntry[] = pick.map((e) => ({ ...stripListed(e), id: e.id, ...(e.disabled ? { enabled: false } : {}) }));
  const name = scope === 'user' ? 'tu-dien-cua-toi' : scope === 'all' ? 'tu-dien-day-du' : scope === 'builtin' ? 'tu-dien-co-san' : `tu-dien-${scope}`;
  const text = format === 'json' ? toJson(entries, { name: 'Myreading — ' + name.replace(/-/g, ' ') }) : format === 'csv' ? toCsv(entries) : format === 'tsv' ? toCsv(entries, '\t') : toTxt(entries);
  return { filename: `${name}.${format}`, text, count: entries.length };
}

/** Full backup: packs, switched-off built-in entries and book genres. */
export async function backupDict(bookIds: string[] = []): Promise<{ filename: string; text: string }> {
  const s = await loadDict();
  const books: Record<string, { genres: string[] }> = {};
  for (const id of bookIds) {
    const b = await getBookDictInfo(id);
    if (b.genres.length) books[id] = b;
  }
  const packs: Record<string, DictEntry[]> = {};
  for (const p of s.index.packs) packs[p.id] = s.packs.get(p.id) ?? [];
  const text = JSON.stringify({ kind: 'myreading-dict-backup', version: DICT_SCHEMA_VERSION, savedAt: new Date().toISOString(), packs: s.index.packs, builtinDisabled: s.index.builtinDisabled, entries: packs, books });
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return { filename: `myreading-tu-dien-${stamp}.json`, text };
}

export function isBackup(text: string): boolean {
  return /^\s*\{\s*"kind"\s*:\s*"myreading-dict-backup"/.test(text);
}

/** Restores a backup, replacing the reader's packs (the built-in pack is unaffected). */
export async function restoreDict(text: string): Promise<{ packs: number; entries: number }> {
  const data = JSON.parse(text) as { kind?: string; version?: number; packs?: PackMeta[]; builtinDisabled?: string[]; entries?: Record<string, DictEntry[]>; books?: Record<string, { genres: string[] }> };
  if (data.kind !== 'myreading-dict-backup' || !Array.isArray(data.packs)) throw new Error('Không phải tệp sao lưu từ điển Myreading');
  if ((data.version ?? 1) > DICT_SCHEMA_VERSION) throw new Error('Tệp sao lưu từ phiên bản mới hơn của app — hãy cập nhật app');
  const s = await loadDict();
  for (const p of s.index.packs) await SettingsRepo.set(packKey(p.id), { entries: [] });
  const packs = data.packs.map((p) => ({ ...p, count: data.entries?.[p.id]?.length ?? 0 }));
  if (!packs.some((p) => p.id === USER)) packs.unshift({ id: USER, name: 'Từ điển của tôi', kind: 'user', enabled: true, count: 0, createdAt: Date.now() });
  s.index.packs = packs;
  s.index.builtinDisabled = data.builtinDisabled ?? [];
  s.packs = new Map(packs.map((p) => [p.id, data.entries?.[p.id] ?? []]));
  for (const [id, b] of Object.entries(data.books ?? {})) await setBookGenres(id, b.genres ?? []);
  await persist(s, '*', packs.map((p) => p.id));
  return { packs: packs.length, entries: packs.reduce((n, p) => n + p.count, 0) };
}

// ---------- books ----------

export interface BookDictInfo {
  genres: string[];
  /** The old per-book text list was moved into the dictionary. */
  migrated?: boolean;
}

export async function getBookDictInfo(bookId: string): Promise<BookDictInfo> {
  const info = await SettingsRepo.get<BookDictInfo>(bookKey(bookId), { genres: [] });
  if (!info.migrated) {
    // Migration: the old "từ điển riêng của truyện" text becomes book-scoped entries.
    const old = await SettingsRepo.get<{ text: string }>(`glossary:${bookId}`, { text: '' });
    const entries = parseLegacy(old.text);
    const next = { ...info, migrated: true };
    await SettingsRepo.set(bookKey(bookId), next);
    if (entries.length) {
      const s = await loadDict();
      const user = s.packs.get(USER)!;
      for (const e of entries) user.push({ ...e, category: 'name', context: { books: [bookId] }, id: newId('u'), tags: ['danh sách cũ'] });
      await persist(s, entries.map((e) => e.source), [USER]);
    }
    return next;
  }
  return info;
}

export async function setBookGenres(bookId: string, genres: string[]): Promise<void> {
  const info = await SettingsRepo.get<BookDictInfo>(bookKey(bookId), { genres: [] });
  await SettingsRepo.set(bookKey(bookId), { ...info, genres: [...new Set(genres.map(normalizeGenre))] });
  engineCache = new Map();
  useDictVersion.getState().bump();
}

/** Names and terms for one book as "convert = cách viết" lines (sent to Gemini as the name list). */
export async function getBookGlossary(bookId: string): Promise<string> {
  await getBookDictInfo(bookId);
  const s = await loadDict();
  return (s.packs.get(USER) ?? [])
    .filter((e) => isEnabled(e) && e.target && (e.context?.books?.includes(bookId) || (!e.context?.books && (e.category === 'name' || e.category === 'term'))))
    .map((e) => `${e.source} = ${e.target}`)
    .join('\n');
}

// ---------- conversion ----------

export async function engineFor(bookId: string | null, style: ConvertStyle): Promise<Engine> {
  const info = bookId ? await getBookDictInfo(bookId) : { genres: [] };
  const s = await loadDict();
  const key = `${s.index.rev}|${style}|${bookId ?? ''}|${info.genres.join(',')}`;
  const hit = engineCache.get(key);
  if (hit) return hit;
  const engine = buildEngine(layered(s), { style, genres: info.genres, bookId: bookId ?? undefined });
  engineCache.set(key, engine);
  return engine;
}

export interface ConvertedChapter {
  rev: number;
  style: ConvertStyle;
  /** Genres the chapter was converted with. */
  key: string;
  title: string;
  paragraphs: string[];
}

const lowerOf = (ch: { title: string; paragraphs: string[] }, withStyle: boolean) => {
  const text = [ch.title, ...ch.paragraphs].join('\n').normalize('NFC');
  return (text + '\n' + applyPatterns(text, withStyle)).toLowerCase();
};

/**
 * The converted text of a chapter: from the saved copy when it is still up to date, else
 * converted now (in small steps, so the screen stays responsive) and saved.
 */
export async function convertedChapter(
  bookId: string,
  ch: { id: string; title: string; paragraphs: string[] },
  style: ConvertStyle,
  opts: { save?: boolean; signal?: { aborted: boolean } } = {},
): Promise<{ title: string; paragraphs: string[]; cached: boolean }> {
  const s = await loadDict();
  const info = await getBookDictInfo(bookId);
  const key = info.genres.join(',');
  const saved = await SettingsRepo.get<ConvertedChapter>(convKey(ch.id), { rev: -1, style, key: '', title: '', paragraphs: [] });
  if (saved.rev >= 0 && saved.style === style && saved.key === key && saved.paragraphs.length === ch.paragraphs.length && isFresh(s.index, saved.rev, lowerOf(ch, style !== 'literal'))) {
    return { title: saved.title, paragraphs: saved.paragraphs, cached: true };
  }
  const engine = await engineFor(bookId, style);
  const rev = s.index.rev;
  const out = await convertChapterAsync(engine, ch, { signal: opts.signal });
  if (opts.save !== false) await SettingsRepo.set(convKey(ch.id), { rev, style, key, title: out.title, paragraphs: out.paragraphs } satisfies ConvertedChapter);
  return { ...out, cached: false };
}

/** Converts (and saves) chapters [fromIdx, toIdx] ahead of reading. */
export async function convertRange(
  bookId: string,
  fromIdx: number,
  toIdx: number,
  style: ConvertStyle,
  onProgress?: (done: number, total: number) => void,
  signal?: { aborted: boolean },
): Promise<{ converted: number; reused: number }> {
  let converted = 0;
  let reused = 0;
  const total = toIdx - fromIdx + 1;
  for (let i = fromIdx; i <= toIdx; i++) {
    if (signal?.aborted) break;
    const ch = await ChaptersRepo.getByIndex(bookId, i);
    if (ch) {
      const r = await convertedChapter(bookId, ch, style, { signal });
      if (r.cached) reused++;
      else converted++;
    }
    onProgress?.(i - fromIdx + 1, total);
  }
  return { converted, reused };
}

export async function dictStats(): Promise<{ total: number; enabled: number; user: number; imported: number; builtin: number; packs: number; rev: number }> {
  const s = await loadDict();
  const all = layered(s, { includeDisabled: true });
  return {
    total: all.length,
    enabled: all.filter((e) => !e.disabled).length,
    user: all.filter((e) => e.layer === 'user').length,
    imported: all.filter((e) => e.layer === 'import').length,
    builtin: s.builtin.length,
    packs: s.index.packs.filter((p) => p.kind === 'import').length,
    rev: s.index.rev,
  };
}

/** For tests: forget the loaded state. */
export function resetDictForTests() {
  state = null;
  loading = null;
  engineCache = new Map();
}

export type { Layer };
