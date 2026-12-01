/**
 * Repositories: the only place that knows SQL. Everything above works with typed models.
 */
import type { DetectionWarning, PageText, OutlineEntry } from '../core/types';
import type { EditableChapter, Remap } from '../core/chapters/operations';
import { applyRemap } from '../core/chapters/operations';
import { getDb, newId, type DB } from './db';
import type { Book, Bookmark, BookmarkKind, Chapter, ChapterMeta, PolishedChapter, Progress } from './models';

// ---------- helpers ----------

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const PARA_SEP = '\n';

function encodeParagraphs(paragraphs: string[]): string {
  return paragraphs.map((p) => p.replace(/[\r\n]+/g, ' ')).join(PARA_SEP);
}

function decodeParagraphs(content: string): string[] {
  return content.length ? content.split(PARA_SEP) : [];
}

// ---------- books ----------

interface BookRow {
  id: string;
  title: string;
  author: string | null;
  format: Book['format'];
  file_name: string;
  file_path: string;
  file_size: number;
  file_hash: string | null;
  source_url: string | null;
  page_count: number | null;
  cover_path: string | null;
  status: Book['status'];
  status_detail: string | null;
  error: string | null;
  warnings: string | null;
  chapter_count: number;
  total_chars: number;
  favorite: number;
  finished: number;
  created_at: number;
  updated_at: number;
  last_read_at: number | null;
  percent: number | null;
}

function toBook(r: BookRow): Book {
  return {
    id: r.id,
    title: r.title,
    author: r.author,
    format: r.format,
    fileName: r.file_name,
    filePath: r.file_path,
    fileSize: r.file_size,
    fileHash: r.file_hash,
    sourceUrl: r.source_url ?? null,
    pageCount: r.page_count,
    coverPath: r.cover_path,
    status: r.status,
    statusDetail: r.status_detail,
    error: r.error,
    warnings: parseJson<DetectionWarning[]>(r.warnings, []),
    chapterCount: r.chapter_count,
    totalChars: r.total_chars,
    favorite: !!r.favorite,
    finished: !!r.finished,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastReadAt: r.last_read_at,
    percent: r.percent ?? 0,
  };
}

const BOOK_SELECT = `SELECT b.*, p.percent AS percent FROM books b LEFT JOIN progress p ON p.book_id = b.id`;

export const BooksRepo = {
  async list(): Promise<Book[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<BookRow>(`${BOOK_SELECT} ORDER BY b.created_at DESC`);
    return rows.map(toBook);
  },
  async get(id: string): Promise<Book | null> {
    const db = await getDb();
    const r = await db.getFirstAsync<BookRow>(`${BOOK_SELECT} WHERE b.id = ?`, id);
    return r ? toBook(r) : null;
  },
  async findByHash(hash: string): Promise<Book | null> {
    const db = await getDb();
    const r = await db.getFirstAsync<BookRow>(`${BOOK_SELECT} WHERE b.file_hash = ?`, hash);
    return r ? toBook(r) : null;
  },
  async insert(b: Omit<Book, 'percent' | 'warnings' | 'chapterCount' | 'totalChars' | 'favorite' | 'finished' | 'lastReadAt' | 'createdAt' | 'updatedAt' | 'error' | 'statusDetail' | 'coverPath'> & { coverPath?: string | null }): Promise<void> {
    const db = await getDb();
    const now = Date.now();
    await db.runAsync(
      `INSERT INTO books (id, title, author, format, file_name, file_path, file_size, file_hash, page_count, cover_path, status, source_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      b.id, b.title, b.author, b.format, b.fileName, b.filePath, b.fileSize, b.fileHash, b.pageCount, b.coverPath ?? null, b.status, b.sourceUrl ?? null, now, now,
    );
  },
  async update(id: string, patch: Partial<{
    title: string; author: string | null; pageCount: number | null; coverPath: string | null; status: Book['status'];
    statusDetail: string | null; error: string | null; warnings: DetectionWarning[]; favorite: boolean; finished: boolean;
    lastReadAt: number | null; outline: OutlineEntry[] | null; fileHash: string | null; sourceUrl: string | null;
  }>): Promise<void> {
    const map: Record<string, string> = {
      title: 'title', author: 'author', pageCount: 'page_count', coverPath: 'cover_path', status: 'status',
      statusDetail: 'status_detail', error: 'error', warnings: 'warnings', favorite: 'favorite', finished: 'finished',
      lastReadAt: 'last_read_at', outline: 'outline', fileHash: 'file_hash', sourceUrl: 'source_url',
    };
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    for (const [k, v] of Object.entries(patch)) {
      const col = map[k];
      if (!col) continue;
      sets.push(`${col} = ?`);
      if (k === 'warnings' || k === 'outline') values.push(v === null ? null : JSON.stringify(v));
      else if (typeof v === 'boolean') values.push(v ? 1 : 0);
      else values.push(v as string | number | null);
    }
    if (!sets.length) return;
    sets.push('updated_at = ?');
    values.push(Date.now());
    const db = await getDb();
    await db.runAsync(`UPDATE books SET ${sets.join(', ')} WHERE id = ?`, ...values, id);
  },
  async getOutline(id: string): Promise<OutlineEntry[]> {
    const db = await getDb();
    const r = await db.getFirstAsync<{ outline: string | null }>('SELECT outline FROM books WHERE id = ?', id);
    return parseJson<OutlineEntry[]>(r?.outline, []);
  },
  async remove(id: string): Promise<void> {
    const db = await getDb();
    await db.withExclusiveTransactionAsync(async (txn) => {
      // Explicit deletes (do not rely only on ON DELETE CASCADE).
      await txn.runAsync('DELETE FROM bookmarks WHERE book_id = ?', id);
      await txn.runAsync('DELETE FROM progress WHERE book_id = ?', id);
      await txn.runAsync('DELETE FROM chapters WHERE book_id = ?', id);
      await txn.runAsync('DELETE FROM raw_pages WHERE book_id = ?', id);
      await txn.runAsync('DELETE FROM polished WHERE book_id = ?', id);
      await txn.runAsync('DELETE FROM books WHERE id = ?', id);
    });
  },
  /** Books whose processing was interrupted (app closed while importing). */
  async listInterrupted(): Promise<Book[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<BookRow>(
      `${BOOK_SELECT} WHERE b.status IN ('queued', 'extracting', 'ocr', 'detecting')`,
    );
    return rows.map(toBook);
  },
};

// ---------- chapters ----------

interface ChapterRow {
  id: string;
  book_id: string;
  idx: number;
  number: number | null;
  title: string;
  name: string | null;
  volume: string | null;
  content?: string;
  paragraph_count: number;
  char_count: number;
  char_start: number;
  start_page: number | null;
  origin: string | null;
  read_at: number | null;
}

function toMeta(r: ChapterRow): ChapterMeta {
  return {
    id: r.id,
    bookId: r.book_id,
    idx: r.idx,
    number: r.number,
    title: r.title,
    name: r.name,
    volume: r.volume,
    paragraphCount: r.paragraph_count,
    charCount: r.char_count,
    charStart: r.char_start,
    startPage: r.start_page,
    origin: r.origin,
    readAt: r.read_at,
  };
}

const META_COLS =
  'id, book_id, idx, number, title, name, volume, paragraph_count, char_count, char_start, start_page, origin, read_at';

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

async function writeChapters(db: DB, bookId: string, chapters: ChapterInput[]): Promise<string[]> {
  await db.runAsync('DELETE FROM chapters WHERE book_id = ?', bookId);
  const stmt = await db.prepareAsync(
    `INSERT INTO chapters (id, book_id, idx, number, title, name, volume, content, paragraph_count, char_count, char_start, start_page, origin, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const ids: string[] = [];
  let charStart = 0;
  try {
    for (let i = 0; i < chapters.length; i++) {
      const c = chapters[i];
      const id = c.id ?? newId() + i.toString(36);
      ids.push(id);
      const chars = c.paragraphs.reduce((n, p) => n + p.length, 0) + c.title.length;
      await stmt.executeAsync(
        id, bookId, i, c.number, c.title, c.name, c.volume, encodeParagraphs(c.paragraphs), c.paragraphs.length,
        chars, charStart, c.startPage ?? null, c.origin ?? null, c.readAt ?? null,
      );
      charStart += chars;
    }
  } finally {
    await stmt.finalizeAsync();
  }
  await db.runAsync(
    'UPDATE books SET chapter_count = ?, total_chars = ?, updated_at = ? WHERE id = ?',
    chapters.length, charStart, Date.now(), bookId,
  );
  return ids;
}

export const ChaptersRepo = {
  async listMeta(bookId: string): Promise<ChapterMeta[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<ChapterRow>(`SELECT ${META_COLS} FROM chapters WHERE book_id = ? ORDER BY idx`, bookId);
    return rows.map(toMeta);
  },
  async getByIndex(bookId: string, idx: number): Promise<Chapter | null> {
    const db = await getDb();
    const r = await db.getFirstAsync<ChapterRow>(`SELECT * FROM chapters WHERE book_id = ? AND idx = ?`, bookId, idx);
    return r ? { ...toMeta(r), paragraphs: decodeParagraphs(r.content ?? '') } : null;
  },
  async getById(id: string): Promise<Chapter | null> {
    const db = await getDb();
    const r = await db.getFirstAsync<ChapterRow>(`SELECT * FROM chapters WHERE id = ?`, id);
    return r ? { ...toMeta(r), paragraphs: decodeParagraphs(r.content ?? '') } : null;
  },
  async getRange(bookId: string, fromIdx: number, toIdx: number): Promise<Chapter[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<ChapterRow>(
      `SELECT * FROM chapters WHERE book_id = ? AND idx BETWEEN ? AND ? ORDER BY idx`, bookId, fromIdx, toIdx,
    );
    return rows.map((r) => ({ ...toMeta(r), paragraphs: decodeParagraphs(r.content ?? '') }));
  },
  async getAllEditable(bookId: string): Promise<(EditableChapter & { readAt: number | null; startPage: number | null; origin: string | null })[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<ChapterRow>(`SELECT * FROM chapters WHERE book_id = ? ORDER BY idx`, bookId);
    return rows.map((r) => ({
      id: r.id, title: r.title, number: r.number, name: r.name, volume: r.volume,
      paragraphs: decodeParagraphs(r.content ?? ''), readAt: r.read_at, startPage: r.start_page, origin: r.origin,
    }));
  },
  /** Replaces all chapters of a book atomically (after detection or editing). */
  async replaceAll(bookId: string, chapters: ChapterInput[], remaps: Remap[] = []): Promise<string[]> {
    const db = await getDb();
    let ids: string[] = [];
    await db.withExclusiveTransactionAsync(async (txn) => {
      // AI-edited versions stay valid only for chapters whose text is unchanged.
      const before = await txn.getAllAsync<{ id: string; content: string }>('SELECT id, content FROM chapters WHERE book_id = ?', bookId);
      const oldContent = new Map(before.map((r) => [r.id, r.content]));
      for (const c of chapters) {
        if (c.id && oldContent.get(c.id) === encodeParagraphs(c.paragraphs)) oldContent.delete(c.id);
      }
      for (const staleId of oldContent.keys()) await txn.runAsync('DELETE FROM polished WHERE chapter_id = ?', staleId);
      ids = await writeChapters(txn as unknown as DB, bookId, chapters);
      if (remaps.length) await remapPositions(txn as unknown as DB, bookId, remaps);
      await fixChapterIndices(txn as unknown as DB, bookId);
    });
    return ids;
  },
  /** Appends chapters at the end of a book without rewriting existing ones (web downloads). */
  async append(bookId: string, chapters: ChapterInput[]): Promise<void> {
    if (!chapters.length) return;
    const db = await getDb();
    await db.withExclusiveTransactionAsync(async (txn) => {
      const last = await txn.getFirstAsync<{ n: number; chars: number }>(
        'SELECT COUNT(*) AS n, COALESCE(SUM(char_count), 0) AS chars FROM chapters WHERE book_id = ?', bookId,
      );
      let idx = last?.n ?? 0;
      let charStart = last?.chars ?? 0;
      const stmt = await txn.prepareAsync(
        `INSERT INTO chapters (id, book_id, idx, number, title, name, volume, content, paragraph_count, char_count, char_start, start_page, origin, read_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      try {
        for (const c of chapters) {
          const chars = c.paragraphs.reduce((n, p) => n + p.length, 0) + c.title.length;
          await stmt.executeAsync(
            c.id ?? newId() + idx.toString(36), bookId, idx, c.number, c.title, c.name, c.volume, encodeParagraphs(c.paragraphs),
            c.paragraphs.length, chars, charStart, c.startPage ?? null, c.origin ?? null, c.readAt ?? null,
          );
          idx++;
          charStart += chars;
        }
      } finally {
        await stmt.finalizeAsync();
      }
      await txn.runAsync('UPDATE books SET chapter_count = ?, total_chars = ?, updated_at = ? WHERE id = ?', idx, charStart, Date.now(), bookId);
    });
  },
  async rename(chapterId: string, title: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('UPDATE chapters SET title = ? WHERE id = ?', title.trim(), chapterId);
  },
  async markRead(chapterId: string, read = true): Promise<void> {
    const db = await getDb();
    await db.runAsync('UPDATE chapters SET read_at = ? WHERE id = ?', read ? Date.now() : null, chapterId);
  },
  async markReadUpTo(bookId: string, idx: number): Promise<void> {
    const db = await getDb();
    await db.runAsync('UPDATE chapters SET read_at = COALESCE(read_at, ?) WHERE book_id = ? AND idx < ?', Date.now(), bookId, idx);
  },
};

/** Moves progress and bookmarks along with edited text. */
async function remapPositions(db: DB, bookId: string, remaps: Remap[]) {
  const prog = await db.getFirstAsync<{ chapter_id: string | null; paragraph: number; char_offset: number }>(
    'SELECT chapter_id, paragraph, char_offset FROM progress WHERE book_id = ?', bookId,
  );
  if (prog?.chapter_id) {
    let pos = { chapterId: prog.chapter_id, paragraph: prog.paragraph, offset: prog.char_offset };
    for (const r of remaps) pos = applyRemap(pos, r);
    await db.runAsync(
      'UPDATE progress SET chapter_id = ?, paragraph = ?, char_offset = ? WHERE book_id = ?',
      pos.chapterId, pos.paragraph, pos.offset, bookId,
    );
  }
  const bms = await db.getAllAsync<{ id: string; chapter_id: string; paragraph: number; char_offset: number; end_offset: number | null }>(
    'SELECT id, chapter_id, paragraph, char_offset, end_offset FROM bookmarks WHERE book_id = ?', bookId,
  );
  for (const b of bms) {
    let pos = { chapterId: b.chapter_id, paragraph: b.paragraph, offset: b.char_offset };
    for (const r of remaps) pos = applyRemap(pos, r);
    if (pos.chapterId !== b.chapter_id || pos.paragraph !== b.paragraph) {
      await db.runAsync(
        'UPDATE bookmarks SET chapter_id = ?, paragraph = ?, char_offset = ? WHERE id = ?',
        pos.chapterId, pos.paragraph, pos.offset, b.id,
      );
    }
  }
}

/** Keeps chapter_idx columns (progress/bookmarks) in sync with chapter ids after edits. */
async function fixChapterIndices(db: DB, bookId: string) {
  await db.runAsync(
    `UPDATE progress SET chapter_idx = COALESCE((SELECT idx FROM chapters c WHERE c.id = progress.chapter_id), 0) WHERE book_id = ?`,
    bookId,
  );
  await db.runAsync(
    `UPDATE bookmarks SET chapter_idx = (SELECT idx FROM chapters c WHERE c.id = bookmarks.chapter_id)
     WHERE book_id = ? AND EXISTS (SELECT 1 FROM chapters c WHERE c.id = bookmarks.chapter_id)`,
    bookId,
  );
  // Positions pointing to chapters that no longer exist fall back to the first chapter.
  await db.runAsync(
    `UPDATE progress SET chapter_id = (SELECT id FROM chapters WHERE book_id = ? ORDER BY idx LIMIT 1), chapter_idx = 0, paragraph = -1, char_offset = 0
     WHERE book_id = ? AND chapter_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chapters c WHERE c.id = progress.chapter_id)`,
    bookId, bookId,
  );
}

// ---------- raw pages ----------

export const RawPagesRepo = {
  async saveMany(bookId: string, pages: PageText[]): Promise<void> {
    if (!pages.length) return;
    const db = await getDb();
    await db.withExclusiveTransactionAsync(async (txn) => {
      const stmt = await txn.prepareAsync(
        'INSERT OR REPLACE INTO raw_pages (book_id, page, source, confidence, lines) VALUES (?, ?, ?, ?, ?)',
      );
      try {
        for (const p of pages) {
          await stmt.executeAsync(bookId, p.page, p.source, p.confidence ?? null, JSON.stringify(p.lines));
        }
      } finally {
        await stmt.finalizeAsync();
      }
    });
  },
  async maxPage(bookId: string): Promise<number> {
    const db = await getDb();
    const r = await db.getFirstAsync<{ m: number | null }>('SELECT MAX(page) AS m FROM raw_pages WHERE book_id = ?', bookId);
    return r?.m ?? 0;
  },
  async loadAll(bookId: string): Promise<PageText[]> {
    const db = await getDb();
    const out: PageText[] = [];
    for await (const r of db.getEachAsync<{ page: number; source: PageText['source']; confidence: number | null; lines: string }>(
      'SELECT page, source, confidence, lines FROM raw_pages WHERE book_id = ? ORDER BY page', bookId,
    )) {
      out.push({ page: r.page, source: r.source, confidence: r.confidence ?? undefined, lines: parseJson(r.lines, []) });
    }
    return out;
  },
  async loadSome(bookId: string, pages: number[]): Promise<PageText[]> {
    if (!pages.length) return [];
    const db = await getDb();
    const rows = await db.getAllAsync<{ page: number; source: PageText['source']; confidence: number | null; lines: string }>(
      `SELECT page, source, confidence, lines FROM raw_pages WHERE book_id = ? AND page IN (${pages.map(() => '?').join(',')}) ORDER BY page`,
      bookId, ...pages,
    );
    return rows.map((r) => ({ page: r.page, source: r.source, confidence: r.confidence ?? undefined, lines: parseJson(r.lines, []) }));
  },
  async emptyPages(bookId: string): Promise<number[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ page: number }>(
      `SELECT page FROM raw_pages WHERE book_id = ? AND source = 'none' ORDER BY page`, bookId,
    );
    return rows.map((r) => r.page);
  },
  async ocrPages(bookId: string): Promise<{ page: number; text: string; confidence: number }[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ page: number; confidence: number | null; lines: string }>(
      `SELECT page, confidence, lines FROM raw_pages WHERE book_id = ? AND source = 'ocr' ORDER BY page`, bookId,
    );
    return rows.map((r) => ({
      page: r.page,
      confidence: r.confidence ?? 0,
      text: parseJson<{ text: string }[]>(r.lines, []).map((l) => l.text).join('\n'),
    }));
  },
  async clear(bookId: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM raw_pages WHERE book_id = ?', bookId);
  },
};

// ---------- progress ----------

interface ProgressRow {
  book_id: string;
  chapter_id: string | null;
  chapter_idx: number;
  paragraph: number;
  char_offset: number;
  page: number;
  page_count: number;
  scroll_y: number;
  chapter_progress: number;
  percent: number;
  mode: string | null;
  updated_at: number;
}

export const ProgressRepo = {
  async get(bookId: string): Promise<Progress | null> {
    const db = await getDb();
    const r = await db.getFirstAsync<ProgressRow>('SELECT * FROM progress WHERE book_id = ?', bookId);
    if (!r) return null;
    return {
      bookId: r.book_id, chapterId: r.chapter_id, chapterIdx: r.chapter_idx, paragraph: r.paragraph,
      charOffset: r.char_offset, page: r.page, pageCount: r.page_count, scrollY: r.scroll_y,
      chapterProgress: r.chapter_progress, percent: r.percent, mode: r.mode, updatedAt: r.updated_at,
    };
  },
  async save(p: Omit<Progress, 'updatedAt'>): Promise<void> {
    const db = await getDb();
    const now = Date.now();
    // Single-statement upserts are atomic; no explicit transaction so reading never
    // contends with a background import transaction.
    await db.runAsync(
      `INSERT INTO progress (book_id, chapter_id, chapter_idx, paragraph, char_offset, page, page_count, scroll_y, chapter_progress, percent, mode, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(book_id) DO UPDATE SET chapter_id = excluded.chapter_id, chapter_idx = excluded.chapter_idx,
         paragraph = excluded.paragraph, char_offset = excluded.char_offset, page = excluded.page,
         page_count = excluded.page_count, scroll_y = excluded.scroll_y, chapter_progress = excluded.chapter_progress,
         percent = excluded.percent, mode = excluded.mode, updated_at = excluded.updated_at`,
      p.bookId, p.chapterId, p.chapterIdx, p.paragraph, p.charOffset, p.page, p.pageCount, p.scrollY,
      p.chapterProgress, p.percent, p.mode, now,
    );
    await db.runAsync(
      'UPDATE books SET last_read_at = ?, finished = CASE WHEN ? >= 0.999 THEN 1 ELSE finished END WHERE id = ?',
      now, p.percent, p.bookId,
    );
  },
  async reset(bookId: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM progress WHERE book_id = ?', bookId);
    await db.runAsync('UPDATE chapters SET read_at = NULL WHERE book_id = ?', bookId);
    await db.runAsync('UPDATE books SET finished = 0 WHERE id = ?', bookId);
  },
};

// ---------- bookmarks ----------

interface BookmarkRow {
  id: string;
  book_id: string;
  kind: BookmarkKind;
  chapter_id: string;
  chapter_idx: number;
  paragraph: number;
  char_offset: number;
  end_offset: number | null;
  excerpt: string;
  note: string | null;
  percent: number | null;
  created_at: number;
}

function toBookmark(r: BookmarkRow): Bookmark {
  return {
    id: r.id, bookId: r.book_id, kind: r.kind, chapterId: r.chapter_id, chapterIdx: r.chapter_idx,
    paragraph: r.paragraph, charOffset: r.char_offset, endOffset: r.end_offset, excerpt: r.excerpt,
    note: r.note, percent: r.percent, createdAt: r.created_at,
  };
}

export const BookmarksRepo = {
  async list(bookId: string): Promise<Bookmark[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<BookmarkRow>(
      'SELECT * FROM bookmarks WHERE book_id = ? ORDER BY chapter_idx, paragraph, char_offset', bookId,
    );
    return rows.map(toBookmark);
  },
  async listForChapter(chapterId: string): Promise<Bookmark[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<BookmarkRow>('SELECT * FROM bookmarks WHERE chapter_id = ? ORDER BY paragraph', chapterId);
    return rows.map(toBookmark);
  },
  async add(b: Omit<Bookmark, 'id' | 'createdAt'>): Promise<Bookmark> {
    const db = await getDb();
    const full: Bookmark = { ...b, id: newId(), createdAt: Date.now() };
    await db.runAsync(
      `INSERT INTO bookmarks (id, book_id, kind, chapter_id, chapter_idx, paragraph, char_offset, end_offset, excerpt, note, percent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      full.id, full.bookId, full.kind, full.chapterId, full.chapterIdx, full.paragraph, full.charOffset,
      full.endOffset, full.excerpt, full.note, full.percent, full.createdAt,
    );
    return full;
  },
  async updateNote(id: string, note: string | null): Promise<void> {
    const db = await getDb();
    await db.runAsync('UPDATE bookmarks SET note = ? WHERE id = ?', note, id);
  },
  async remove(id: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM bookmarks WHERE id = ?', id);
  },
  async removeForChapter(chapterId: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM bookmarks WHERE chapter_id = ?', chapterId);
  },
  async move(id: string, pos: { chapterId: string; chapterIdx: number; paragraph: number; charOffset: number }): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      'UPDATE bookmarks SET chapter_id = ?, chapter_idx = ?, paragraph = ?, char_offset = ? WHERE id = ?',
      pos.chapterId, pos.chapterIdx, pos.paragraph, pos.charOffset, id,
    );
  },
};

// ---------- settings ----------

export const SettingsRepo = {
  async get<T>(key: string, fallback: T): Promise<T> {
    const db = await getDb();
    const r = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
    return r ? { ...fallback, ...parseJson<T>(r.value, fallback) } : fallback;
  },
  async set<T>(key: string, value: T): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key, JSON.stringify(value),
    );
  },
};

// ---------- AI-edited chapters ----------

export const PolishedRepo = {
  async get(chapterId: string): Promise<PolishedChapter | null> {
    const db = await getDb();
    const r = await db.getFirstAsync<{ chapter_id: string; book_id: string; paragraphs: string; model: string; created_at: number }>(
      'SELECT * FROM polished WHERE chapter_id = ?', chapterId,
    );
    return r ? { chapterId: r.chapter_id, bookId: r.book_id, paragraphs: parseJson<string[]>(r.paragraphs, []), model: r.model, createdAt: r.created_at } : null;
  },
  async ids(bookId: string): Promise<Set<string>> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ chapter_id: string }>('SELECT chapter_id FROM polished WHERE book_id = ?', bookId);
    return new Set(rows.map((r) => r.chapter_id));
  },
  async put(p: PolishedChapter): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO polished (chapter_id, book_id, paragraphs, model, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(chapter_id) DO UPDATE SET paragraphs = excluded.paragraphs, model = excluded.model, created_at = excluded.created_at`,
      p.chapterId, p.bookId, JSON.stringify(p.paragraphs), p.model, p.createdAt,
    );
  },
  async remove(chapterId: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM polished WHERE chapter_id = ?', chapterId);
  },
};
