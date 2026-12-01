/** Web build: storage lives in IndexedDB (see repositories.web.ts). */
import { idb, preloadCovers } from './idb.web';

export type DB = IDBDatabase;

let ready: Promise<IDBDatabase> | null = null;

export function getDb(): Promise<IDBDatabase> {
  if (!ready) {
    ready = (async () => {
      const db = await idb();
      await preloadCovers();
      // Ask the browser not to evict the library (honoured for home-screen web apps).
      try {
        await navigator.storage?.persist?.();
      } catch {
        // optional
      }
      return db;
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
