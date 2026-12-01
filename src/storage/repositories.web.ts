/**
 * Web build repositories — same API as repositories.ts (SQLite) but backed by IndexedDB.
 * Chapter metadata and chapter text live in separate stores so listing thousands of
 * chapters never loads their content.
 */
import type { DetectionWarning, OutlineEntry, PageText } from '../core/types';
import { applyRemap, type EditableChapter, type Remap } from '../core/chapters/operations';
import { newId } from './db.web';
import { keysByIndex, req, tx } from './idb.web';
import type { Book, Bookmark, Chapter, ChapterMeta, PolishedChapter, Progress } from './models';

type BookRow = Omit<Book, 'percent'> & { outline: OutlineEntry[] | null };
type ChapterRow = ChapterMeta;
interface ContentRow {
  id: string;
  bookId: string;
  paragraphs: string[];
}
type RawRow = PageText & { bookId: string };

const ALL = ['books', 'chapters', 'contents', 'raw_pages', 'progress', 'bookmarks', 'settings', 'polished'];
const range = (bookId: string) => IDBKeyRange.bound([bookId, -Infinity], [bookId, Infinity]);

function toBook(r: BookRow, percent: number | undefined): Book {
  const { outline: _outline, ...rest } = r;
  void _outline;
  return { ...rest, warnings: rest.warnings ?? [], percent: percent ?? 0 };
}

// ---------- books ----------

export const BooksRepo = {
  async list(): Promise<Book[]> {
    return tx(['books', 'progress'], 'readonly', async (t) => {
      const [rows, progress] = await Promise.all([
        req(t.objectStore('books').getAll()) as Promise<BookRow[]>,
        req(t.objectStore('progress').getAll()) as Promise<Progress[]>,
      ]);
      const pct = new Map(progress.map((p) => [p.bookId, p.percent]));
      return rows.map((r) => toBook(r, pct.get(r.id))).sort((a, b) => b.createdAt - a.createdAt);
    });
  },
  async get(id: string): Promise<Book | null> {
    return tx(['books', 'progress'], 'readonly', async (t) => {
      const r = (await req(t.objectStore('books').get(id))) as BookRow | undefined;
      if (!r) return null;
      const p = (await req(t.objectStore('progress').get(id))) as Progress | undefined;
      return toBook(r, p?.percent);
    });
  },
  async findByHash(hash: string): Promise<Book | null> {
    const id = await tx(['books'], 'readonly', async (t) => {
      const r = (await req(t.objectStore('books').index('hash').get(hash))) as BookRow | undefined;
      return r?.id ?? null;
    });
    return id ? BooksRepo.get(id) : null;
  },
  async insert(
    b: Omit<Book, 'percent' | 'warnings' | 'chapterCount' | 'totalChars' | 'favorite' | 'finished' | 'lastReadAt' | 'createdAt' | 'updatedAt' | 'error' | 'statusDetail' | 'coverPath'> & { coverPath?: string | null },
  ): Promise<void> {
    const now = Date.now();
    const row: BookRow = {
      ...b,
      coverPath: b.coverPath ?? null,
      statusDetail: null,
      error: null,
      warnings: [],
      chapterCount: 0,
      totalChars: 0,
      favorite: false,
      finished: false,
      createdAt: now,
      updatedAt: now,
      lastReadAt: null,
      outline: null,
    };
    await tx(['books'], 'readwrite', async (t) => {
      await req(t.objectStore('books').add(row));
    });
  },
  async update(
    id: string,
    patch: Partial<{
      title: string; author: string | null; pageCount: number | null; coverPath: string | null; status: Book['status'];
      statusDetail: string | null; error: string | null; warnings: DetectionWarning[]; favorite: boolean; finished: boolean;
      lastReadAt: number | null; outline: OutlineEntry[] | null; fileHash: string | null; sourceUrl: string | null;
    }>,
  ): Promise<void> {
    await tx(['books'], 'readwrite', async (t) => {
      const store = t.objectStore('books');
      const r = (await req(store.get(id))) as BookRow | undefined;
      if (!r) return;
      await req(store.put({ ...r, ...patch, updatedAt: Date.now() }));
    });
  },
  async getOutline(id: string): Promise<OutlineEntry[]> {
    return tx(['books'], 'readonly', async (t) => {
      const r = (await req(t.objectStore('books').get(id))) as BookRow | undefined;
      return r?.outline ?? [];
    });
  },
  async remove(id: string): Promise<void> {
    await tx(ALL, 'readwrite', async (t) => {
      for (const store of ['chapters', 'contents', 'raw_pages', 'bookmarks', 'polished']) {
        const s = t.objectStore(store);
        for (const k of await keysByIndex(s, 'book', id)) await req(s.delete(k));
      }
      await req(t.objectStore('progress').delete(id));
      await req(t.objectStore('books').delete(id));
    });
  },
  async listInterrupted(): Promise<Book[]> {
    const all = await BooksRepo.list();
    return all.filter((b) => ['queued', 'extracting', 'ocr', 'detecting'].includes(b.status));
  },
};

// ---------- chapters ----------

export interface ChapterInput {
  id?: string;
  number: number | null;
  title: string;
  name: string | null;
  volume: string | null;
  paragraphs: string[];
  startPage?: number | null;
  origin?: string | null;
  readAt?: number | null;
}

async function metasOf(t: IDBTransaction, bookId: string): Promise<ChapterRow[]> {
  return (await req(t.objectStore('chapters').index('bookIdx').getAll(range(bookId)))) as ChapterRow[];
}

export const ChaptersRepo = {
  async listMeta(bookId: string): Promise<ChapterMeta[]> {
    return tx(['chapters'], 'readonly', (t) => metasOf(t, bookId));
  },
  async getByIndex(bookId: string, idx: number): Promise<Chapter | null> {
    return tx(['chapters', 'contents'], 'readonly', async (t) => {
      const m = (await req(t.objectStore('chapters').index('bookIdx').get([bookId, idx]))) as ChapterRow | undefined;
      if (!m) return null;
      const c = (await req(t.objectStore('contents').get(m.id))) as ContentRow | undefined;
      return { ...m, paragraphs: c?.paragraphs ?? [] };
    });
  },
  async getById(id: string): Promise<Chapter | null> {
    return tx(['chapters', 'contents'], 'readonly', async (t) => {
      const m = (await req(t.objectStore('chapters').get(id))) as ChapterRow | undefined;
      if (!m) return null;
      const c = (await req(t.objectStore('contents').get(id))) as ContentRow | undefined;
      return { ...m, paragraphs: c?.paragraphs ?? [] };
    });
  },
  async getRange(bookId: string, fromIdx: number, toIdx: number): Promise<Chapter[]> {
    return tx(['chapters', 'contents'], 'readonly', async (t) => {
      const metas = (await req(t.objectStore('chapters').index('bookIdx').getAll(IDBKeyRange.bound([bookId, fromIdx], [bookId, toIdx])))) as ChapterRow[];
      const out: Chapter[] = [];
      for (const m of metas) {
        const c = (await req(t.objectStore('contents').get(m.id))) as ContentRow | undefined;
        out.push({ ...m, paragraphs: c?.paragraphs ?? [] });
      }
      return out;
    });
  },
  async getAllEditable(bookId: string): Promise<(EditableChapter & { readAt: number | null; startPage: number | null; origin: string | null })[]> {
    return tx(['chapters', 'contents'], 'readonly', async (t) => {
      const metas = await metasOf(t, bookId);
      const contents = (await req(t.objectStore('contents').index('book').getAll(bookId))) as ContentRow[];
      const byId = new Map(contents.map((c) => [c.id, c.paragraphs]));
      return metas.map((m) => ({
        id: m.id, title: m.title, number: m.number, name: m.name, volume: m.volume, paragraphs: byId.get(m.id) ?? [],
        readAt: m.readAt, startPage: m.startPage, origin: m.origin,
      }));
    });
  },
  async replaceAll(bookId: string, chapters: ChapterInput[], remaps: Remap[] = []): Promise<string[]> {
    return tx(['books', 'chapters', 'contents', 'progress', 'bookmarks', 'polished'], 'readwrite', async (t) => {
      const cs = t.objectStore('chapters');
      const ct = t.objectStore('contents');
      // AI-edited versions stay valid only for chapters whose text is unchanged.
      const oldContents = (await req(ct.index('book').getAll(bookId))) as ContentRow[];
      const unchanged = new Set(
        chapters
          .filter((c) => c.id && JSON.stringify(oldContents.find((o) => o.id === c.id)?.paragraphs) === JSON.stringify(c.paragraphs.map((p) => p.replace(/[\r\n]+/g, ' '))))
          .map((c) => c.id as string),
      );
      const pol = t.objectStore('polished');
      for (const o of oldContents) if (!unchanged.has(o.id)) await req(pol.delete(o.id));
      for (const k of await keysByIndex(cs, 'book', bookId)) await req(cs.delete(k));
      for (const k of await keysByIndex(ct, 'book', bookId)) await req(ct.delete(k));
      const ids: string[] = [];
      const idxById = new Map<string, number>();
      let charStart = 0;
      for (let i = 0; i < chapters.length; i++) {
        const c = chapters[i];
        const id = c.id ?? newId() + i.toString(36);
        ids.push(id);
        idxById.set(id, i);
        const paragraphs = c.paragraphs.map((p) => p.replace(/[\r\n]+/g, ' '));
        const chars = paragraphs.reduce((n, p) => n + p.length, 0) + c.title.length;
        const meta: ChapterRow = {
          id, bookId, idx: i, number: c.number, title: c.title, name: c.name, volume: c.volume,
          paragraphCount: paragraphs.length, charCount: chars, charStart, startPage: c.startPage ?? null,
          origin: c.origin ?? null, readAt: c.readAt ?? null,
        };
        await req(cs.put(meta));
        await req(ct.put({ id, bookId, paragraphs } satisfies ContentRow));
        charStart += chars;
      }
      const books = t.objectStore('books');
      const b = (await req(books.get(bookId))) as BookRow | undefined;
      if (b) await req(books.put({ ...b, chapterCount: chapters.length, totalChars: charStart, updatedAt: Date.now() }));

      // Move progress & bookmarks with the text, then fix chapter indices.
      const ps = t.objectStore('progress');
      const prog = (await req(ps.get(bookId))) as Progress | undefined;
      if (prog?.chapterId) {
        let pos = { chapterId: prog.chapterId, paragraph: prog.paragraph, offset: prog.charOffset };
        for (const r of remaps) pos = applyRemap(pos, r);
        const idx = idxById.get(pos.chapterId);
        const next =
          idx === undefined
            ? { ...prog, chapterId: ids[0] ?? null, chapterIdx: 0, paragraph: -1, charOffset: 0 }
            : { ...prog, chapterId: pos.chapterId, chapterIdx: idx, paragraph: pos.paragraph, charOffset: pos.offset };
        await req(ps.put(next));
      }
      const bs = t.objectStore('bookmarks');
      const bms = (await req(bs.index('book').getAll(bookId))) as Bookmark[];
      for (const bm of bms) {
        let pos = { chapterId: bm.chapterId, paragraph: bm.paragraph, offset: bm.charOffset };
        for (const r of remaps) pos = applyRemap(pos, r);
        const idx = idxById.get(pos.chapterId);
        if (idx === undefined) continue; // relocated later by text (re-detection)
        await req(bs.put({ ...bm, chapterId: pos.chapterId, chapterIdx: idx, paragraph: pos.paragraph, charOffset: pos.offset }));
      }
      return ids;
    });
  },
  /** Appends chapters at the end of a book without rewriting existing ones (web downloads). */
  async append(bookId: string, chapters: ChapterInput[]): Promise<void> {
    if (!chapters.length) return;
    await tx(['books', 'chapters', 'contents'], 'readwrite', async (t) => {
      const metas = await metasOf(t, bookId);
      let idx = metas.length;
      let charStart = metas.reduce((n, m) => n + m.charCount, 0);
      for (const c of chapters) {
        const id = c.id ?? newId() + idx.toString(36);
        const paragraphs = c.paragraphs.map((p) => p.replace(/[\r\n]+/g, ' '));
        const chars = paragraphs.reduce((n, p) => n + p.length, 0) + c.title.length;
        const meta: ChapterRow = {
          id, bookId, idx, number: c.number, title: c.title, name: c.name, volume: c.volume,
          paragraphCount: paragraphs.length, charCount: chars, charStart, startPage: c.startPage ?? null,
          origin: c.origin ?? null, readAt: c.readAt ?? null,
        };
        await req(t.objectStore('chapters').put(meta));
        await req(t.objectStore('contents').put({ id, bookId, paragraphs } satisfies ContentRow));
        idx++;
        charStart += chars;
      }
      const books = t.objectStore('books');
      const b = (await req(books.get(bookId))) as BookRow | undefined;
      if (b) await req(books.put({ ...b, chapterCount: idx, totalChars: charStart, updatedAt: Date.now() }));
    });
  },
  async rename(chapterId: string, title: string): Promise<void> {
    await patchChapter(chapterId, { title: title.trim() });
  },
  async markRead(chapterId: string, read = true): Promise<void> {
    await patchChapter(chapterId, { readAt: read ? Date.now() : null });
  },
  async markReadUpTo(bookId: string, idx: number): Promise<void> {
    await tx(['chapters'], 'readwrite', async (t) => {
      const now = Date.now();
      for (const m of await metasOf(t, bookId)) if (m.idx < idx && !m.readAt) await req(t.objectStore('chapters').put({ ...m, readAt: now }));
    });
  },
};

async function patchChapter(id: string, patch: Partial<ChapterRow>) {
  await tx(['chapters'], 'readwrite', async (t) => {
    const s = t.objectStore('chapters');
    const m = (await req(s.get(id))) as ChapterRow | undefined;
    if (m) await req(s.put({ ...m, ...patch }));
  });
}

// ---------- raw pages ----------

function strip(r: RawRow): PageText {
  return { page: r.page, source: r.source, confidence: r.confidence, lines: r.lines };
}

export const RawPagesRepo = {
  async saveMany(bookId: string, pages: PageText[]): Promise<void> {
    if (!pages.length) return;
    await tx(['raw_pages'], 'readwrite', async (t) => {
      const s = t.objectStore('raw_pages');
      for (const p of pages) await req(s.put({ ...p, bookId } satisfies RawRow));
    });
  },
  async maxPage(bookId: string): Promise<number> {
    return tx(['raw_pages'], 'readonly', async (t) => {
      const keys = (await req(t.objectStore('raw_pages').getAllKeys(range(bookId)))) as [string, number][];
      return keys.reduce((m, k) => Math.max(m, k[1]), 0);
    });
  },
  async loadAll(bookId: string): Promise<PageText[]> {
    return tx(['raw_pages'], 'readonly', async (t) => ((await req(t.objectStore('raw_pages').getAll(range(bookId)))) as RawRow[]).map(strip));
  },
  async loadSome(bookId: string, pages: number[]): Promise<PageText[]> {
    const want = new Set(pages);
    return (await RawPagesRepo.loadAll(bookId)).filter((p) => want.has(p.page));
  },
  async emptyPages(bookId: string): Promise<number[]> {
    return (await RawPagesRepo.loadAll(bookId)).filter((p) => p.source === 'none').map((p) => p.page);
  },
  async ocrPages(bookId: string): Promise<{ page: number; text: string; confidence: number }[]> {
    return (await RawPagesRepo.loadAll(bookId))
      .filter((p) => p.source === 'ocr')
      .map((p) => ({ page: p.page, confidence: p.confidence ?? 0, text: p.lines.map((l) => l.text).join('\n') }));
  },
  async clear(bookId: string): Promise<void> {
    await tx(['raw_pages'], 'readwrite', async (t) => {
      const s = t.objectStore('raw_pages');
      for (const k of await keysByIndex(s, 'book', bookId)) await req(s.delete(k));
    });
  },
};

// ---------- progress ----------

export const ProgressRepo = {
  async get(bookId: string): Promise<Progress | null> {
    return tx(['progress'], 'readonly', async (t) => ((await req(t.objectStore('progress').get(bookId))) as Progress | undefined) ?? null);
  },
  async save(p: Omit<Progress, 'updatedAt'>): Promise<void> {
    const now = Date.now();
    await tx(['progress', 'books'], 'readwrite', async (t) => {
      await req(t.objectStore('progress').put({ ...p, updatedAt: now } satisfies Progress));
      const books = t.objectStore('books');
      const b = (await req(books.get(p.bookId))) as BookRow | undefined;
      if (b) await req(books.put({ ...b, lastReadAt: now, finished: b.finished || p.percent >= 0.999 }));
    });
  },
  async reset(bookId: string): Promise<void> {
    await tx(['progress', 'chapters', 'books'], 'readwrite', async (t) => {
      await req(t.objectStore('progress').delete(bookId));
      for (const m of await metasOf(t, bookId)) if (m.readAt) await req(t.objectStore('chapters').put({ ...m, readAt: null }));
      const b = (await req(t.objectStore('books').get(bookId))) as BookRow | undefined;
      if (b) await req(t.objectStore('books').put({ ...b, finished: false }));
    });
  },
};

// ---------- bookmarks ----------

function sortBookmarks(list: Bookmark[]) {
  return list.sort((a, b) => a.chapterIdx - b.chapterIdx || a.paragraph - b.paragraph || a.charOffset - b.charOffset);
}

async function patchBookmark(id: string, patch: Partial<Bookmark>) {
  await tx(['bookmarks'], 'readwrite', async (t) => {
    const s = t.objectStore('bookmarks');
    const b = (await req(s.get(id))) as Bookmark | undefined;
    if (b) await req(s.put({ ...b, ...patch }));
  });
}

export const BookmarksRepo = {
  async list(bookId: string): Promise<Bookmark[]> {
    return tx(['bookmarks'], 'readonly', async (t) => sortBookmarks((await req(t.objectStore('bookmarks').index('book').getAll(bookId))) as Bookmark[]));
  },
  async listForChapter(chapterId: string): Promise<Bookmark[]> {
    return tx(['bookmarks'], 'readonly', async (t) => sortBookmarks((await req(t.objectStore('bookmarks').index('chapter').getAll(chapterId))) as Bookmark[]));
  },
  async add(b: Omit<Bookmark, 'id' | 'createdAt'>): Promise<Bookmark> {
    const full: Bookmark = { ...b, id: newId(), createdAt: Date.now() };
    await tx(['bookmarks'], 'readwrite', async (t) => {
      await req(t.objectStore('bookmarks').add(full));
    });
    return full;
  },
  async updateNote(id: string, note: string | null): Promise<void> {
    await patchBookmark(id, { note });
  },
  async remove(id: string): Promise<void> {
    await tx(['bookmarks'], 'readwrite', async (t) => {
      await req(t.objectStore('bookmarks').delete(id));
    });
  },
  async removeForChapter(chapterId: string): Promise<void> {
    await tx(['bookmarks'], 'readwrite', async (t) => {
      const s = t.objectStore('bookmarks');
      for (const k of await keysByIndex(s, 'chapter', chapterId)) await req(s.delete(k));
    });
  },
  async move(id: string, pos: { chapterId: string; chapterIdx: number; paragraph: number; charOffset: number }): Promise<void> {
    await patchBookmark(id, pos);
  },
};

// ---------- settings ----------

export const SettingsRepo = {
  async get<T>(key: string, fallback: T): Promise<T> {
    return tx(['settings'], 'readonly', async (t) => {
      const r = (await req(t.objectStore('settings').get(key))) as { key: string; value: T } | undefined;
      return r ? { ...fallback, ...r.value } : fallback;
    });
  },
  async set<T>(key: string, value: T): Promise<void> {
    await tx(['settings'], 'readwrite', async (t) => {
      await req(t.objectStore('settings').put({ key, value }));
    });
  },
};

// ---------- AI-edited chapters ----------

export const PolishedRepo = {
  async get(chapterId: string): Promise<PolishedChapter | null> {
    return tx(['polished'], 'readonly', async (t) => ((await req(t.objectStore('polished').get(chapterId))) as PolishedChapter | undefined) ?? null);
  },
  async ids(bookId: string): Promise<Set<string>> {
    return tx(['polished'], 'readonly', async (t) => new Set(((await req(t.objectStore('polished').index('book').getAllKeys(bookId))) as string[])));
  },
  async put(p: PolishedChapter): Promise<void> {
    await tx(['polished'], 'readwrite', async (t) => {
      await req(t.objectStore('polished').put(p));
    });
  },
  async remove(chapterId: string): Promise<void> {
    await tx(['polished'], 'readwrite', async (t) => {
      await req(t.objectStore('polished').delete(chapterId));
    });
  },
};
