/**
 * Storage Layer — SQLite (expo-sqlite) with WAL journaling so progress writes are
 * atomic and survive the app being killed. Schema changes go through numbered migrations.
 */
import * as SQLite from 'expo-sqlite';

export type DB = SQLite.SQLiteDatabase;

const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    author TEXT,
    format TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    file_hash TEXT,
    page_count INTEGER,
    cover_path TEXT,
    status TEXT NOT NULL,
    status_detail TEXT,
    error TEXT,
    warnings TEXT,
    outline TEXT,
    chapter_count INTEGER NOT NULL DEFAULT 0,
    total_chars INTEGER NOT NULL DEFAULT 0,
    favorite INTEGER NOT NULL DEFAULT 0,
    finished INTEGER NOT NULL DEFAULT 0,
    parser_version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_read_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS books_hash ON books(file_hash);

  CREATE TABLE IF NOT EXISTS chapters (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    number INTEGER,
    title TEXT NOT NULL,
    name TEXT,
    volume TEXT,
    content TEXT NOT NULL,
    paragraph_count INTEGER NOT NULL,
    char_count INTEGER NOT NULL,
    char_start INTEGER NOT NULL DEFAULT 0,
    start_page INTEGER,
    origin TEXT,
    read_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS chapters_book_idx ON chapters(book_id, idx);

  CREATE TABLE IF NOT EXISTS raw_pages (
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    page INTEGER NOT NULL,
    source TEXT NOT NULL,
    confidence REAL,
    lines TEXT NOT NULL,
    PRIMARY KEY (book_id, page)
  );

  CREATE TABLE IF NOT EXISTS progress (
    book_id TEXT PRIMARY KEY NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    chapter_id TEXT,
    chapter_idx INTEGER NOT NULL DEFAULT 0,
    paragraph INTEGER NOT NULL DEFAULT -1,
    char_offset INTEGER NOT NULL DEFAULT 0,
    page INTEGER NOT NULL DEFAULT 0,
    page_count INTEGER NOT NULL DEFAULT 1,
    scroll_y INTEGER NOT NULL DEFAULT 0,
    chapter_progress REAL NOT NULL DEFAULT 0,
    percent REAL NOT NULL DEFAULT 0,
    mode TEXT,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    chapter_id TEXT NOT NULL,
    chapter_idx INTEGER NOT NULL,
    paragraph INTEGER NOT NULL,
    char_offset INTEGER NOT NULL,
    end_offset INTEGER,
    excerpt TEXT NOT NULL,
    note TEXT,
    percent REAL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bookmarks_book ON bookmarks(book_id, chapter_idx);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,
  // v2: books imported from websites + AI-edited chapter versions
  `
  ALTER TABLE books ADD COLUMN source_url TEXT;
  CREATE TABLE IF NOT EXISTS polished (
    chapter_id TEXT PRIMARY KEY NOT NULL,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    paragraphs TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS polished_book ON polished(book_id);
  `,
];

let dbPromise: Promise<DB> | null = null;

async function migrate(db: DB) {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  while (version < MIGRATIONS.length) {
    const sql = MIGRATIONS[version];
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.execAsync(sql);
    });
    version += 1;
    await db.execAsync(`PRAGMA user_version = ${version}`);
  }
}

export function getDb(): Promise<DB> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('novel-reader.db');
      await migrate(db);
      return db;
    })().catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
