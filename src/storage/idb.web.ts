/** Minimal promise wrapper around IndexedDB (web build storage). */

const DB_NAME = 'novel-reader';
const VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

export function idb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('Trình duyệt không hỗ trợ IndexedDB nên không lưu được thư viện.'));
        return;
      }
      const r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = (ev) => {
        const db = r.result;
        const from = ev.oldVersion;
        if (from < 1) {
          const books = db.createObjectStore('books', { keyPath: 'id' });
          books.createIndex('hash', 'fileHash');
          const chapters = db.createObjectStore('chapters', { keyPath: 'id' });
          chapters.createIndex('book', 'bookId');
          chapters.createIndex('bookIdx', ['bookId', 'idx']);
          const contents = db.createObjectStore('contents', { keyPath: 'id' });
          contents.createIndex('book', 'bookId');
          const pages = db.createObjectStore('raw_pages', { keyPath: ['bookId', 'page'] });
          pages.createIndex('book', 'bookId');
          db.createObjectStore('progress', { keyPath: 'bookId' });
          const bms = db.createObjectStore('bookmarks', { keyPath: 'id' });
          bms.createIndex('book', 'bookId');
          bms.createIndex('chapter', 'chapterId');
          db.createObjectStore('settings', { keyPath: 'key' });
          db.createObjectStore('files', { keyPath: 'path' });
        }
        if (from < 2) {
          // AI-edited chapter versions
          const polished = db.createObjectStore('polished', { keyPath: 'chapterId' });
          polished.createIndex('book', 'bookId');
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('Không mở được IndexedDB'));
      r.onblocked = () => reject(new Error('Cơ sở dữ liệu đang bị khoá bởi một tab khác. Hãy đóng tab đó rồi thử lại.'));
    }).catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export type Mode = 'readonly' | 'readwrite';

/**
 * Runs `fn` inside one transaction. Only await IndexedDB requests of `t` inside `fn`
 * (awaiting anything else lets the transaction auto-commit early).
 */
export async function tx<T>(stores: string[], mode: Mode, fn: (t: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await idb();
  const t = db.transaction(stores, mode);
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error ?? new Error('Lỗi lưu dữ liệu'));
    t.onabort = () => reject(t.error ?? new Error('Giao dịch bị huỷ'));
  });
  let result: T;
  try {
    result = await fn(t);
  } catch (e) {
    try {
      t.abort();
    } catch {
      // already finished
    }
    await done.catch(() => undefined);
    throw e;
  }
  await done;
  return result;
}

/** Keys of `index` matching `value` (used for bulk deletes). */
export function keysByIndex(store: IDBObjectStore, index: string, value: IDBValidKey | IDBKeyRange): Promise<IDBValidKey[]> {
  return req(store.index(index).getAllKeys(value));
}

/** In-memory cache of cover images (data URLs) so `coverUri()` can stay synchronous. */
export const coverCache = new Map<string, string>();

export async function preloadCovers(): Promise<void> {
  const db = await idb();
  const all = await req(db.transaction('files', 'readonly').objectStore('files').getAll(IDBKeyRange.bound('covers/', 'covers/￿')));
  for (const f of all as { path: string; data: string }[]) coverCache.set(f.path, f.data);
}
