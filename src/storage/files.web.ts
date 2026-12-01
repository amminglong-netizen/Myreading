/** Web build: ebook files and covers are stored in IndexedDB (store "files"). */
import { bytesToBase64 } from '../core/base64';
import type { ByteSource } from '../engines/pdf/PdfEngineClient';
import { coverCache, idb, req } from './idb.web';

interface FileRow {
  path: string;
  data: ArrayBuffer | string;
}

async function put(row: FileRow) {
  const db = await idb();
  await req(db.transaction('files', 'readwrite').objectStore('files').put(row));
}

async function get(path: string): Promise<FileRow | undefined> {
  const db = await idb();
  return req(db.transaction('files', 'readonly').objectStore('files').get(path)) as Promise<FileRow | undefined>;
}

async function del(path: string) {
  const db = await idb();
  await req(db.transaction('files', 'readwrite').objectStore('files').delete(path));
}

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toLowerCase() : '';
}

export async function storeBookFile(sourceUri: string, bookId: string, ext: string): Promise<{ relPath: string; size: number }> {
  let data: ArrayBuffer;
  try {
    data = await (await fetch(sourceUri)).arrayBuffer();
  } catch {
    throw new Error('Không đọc được tệp đã chọn.');
  }
  const relPath = `books/${bookId}.${ext}`;
  try {
    await put({ path: relPath, data });
  } catch (e) {
    const name = e instanceof DOMException ? e.name : '';
    throw new Error(name === 'QuotaExceededError' ? 'Bộ nhớ trình duyệt đã đầy. Hãy xoá bớt sách rồi thử lại.' : 'Không lưu được tệp vào bộ nhớ trình duyệt.');
  }
  return { relPath, size: data.byteLength };
}

export async function fileHash(relPath: string): Promise<string | null> {
  try {
    const row = await get(relPath);
    if (!row || typeof row.data === 'string' || !crypto?.subtle) return null;
    const digest = await crypto.subtle.digest('SHA-256', row.data);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

export async function readBytes(relPath: string): Promise<Uint8Array> {
  const row = await get(relPath);
  if (!row || typeof row.data === 'string') throw new Error('Tệp ebook gốc không còn trong bộ nhớ. Hãy nhập lại.');
  return new Uint8Array(row.data);
}

export function byteSource(relPath: string, chunkSize = 512 * 1024): ByteSource {
  const source: ByteSource = {
    size: 0,
    async *chunks() {
      const bytes = await readBytes(relPath);
      source.size = bytes.length;
      for (let i = 0; i < bytes.length; i += chunkSize) yield bytesToBase64(bytes.subarray(i, i + chunkSize));
    },
  };
  return source;
}

export function saveCover(bookId: string, dataUrl: string): string | null {
  if (!/^data:image\/(jpeg|png);base64,/.test(dataUrl)) return null;
  const path = `covers/${bookId}`;
  coverCache.set(path, dataUrl);
  put({ path, data: dataUrl }).catch(() => undefined);
  return path;
}

export function coverUri(relPath: string | null): string | null {
  return relPath ? coverCache.get(relPath) ?? null : null;
}

export function deleteBookFiles(filePath: string | null, coverPath: string | null) {
  for (const p of [filePath, coverPath]) {
    if (!p) continue;
    coverCache.delete(p);
    del(p).catch(() => undefined);
  }
}

/** Reads a picked (not yet imported) text file. */
export async function readPickedText(uri: string): Promise<string> {
  return (await fetch(uri)).text();
}
