/**
 * Local file storage. Imported ebooks are copied into the app's document directory so
 * they stay readable offline even if the original file is moved or deleted.
 * Paths are stored relative to the document directory (the absolute container path can
 * change between app updates on iOS).
 */
import { Directory, File, Paths } from 'expo-file-system';
import { base64ToBytes, bytesToBase64 } from '../core/base64';
import type { ByteSource } from '../engines/pdf/PdfEngineClient';

const BOOKS = 'books';
const COVERS = 'covers';

function dir(name: string): Directory {
  const d = new Directory(Paths.document, name);
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

export function absolute(relPath: string): File {
  return new File(Paths.document, relPath);
}

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toLowerCase() : '';
}

/** Copies a picked file into app storage. Returns the relative path and size. */
export async function storeBookFile(sourceUri: string, bookId: string, ext: string): Promise<{ relPath: string; size: number }> {
  const source = new File(sourceUri);
  if (!source.exists) throw new Error('Không tìm thấy tệp đã chọn.');
  const target = new File(dir(BOOKS), `${bookId}.${ext}`);
  if (target.exists) target.delete();
  await source.copy(target);
  return { relPath: `${BOOKS}/${bookId}.${ext}`, size: target.size ?? source.size ?? 0 };
}

export async function fileHash(relPath: string): Promise<string | null> {
  try {
    return await absolute(relPath).digest('MD5');
  } catch {
    return null;
  }
}

export async function readBytes(relPath: string): Promise<Uint8Array> {
  const f = absolute(relPath);
  if (!f.exists) throw new Error('Tệp ebook gốc không còn trong bộ nhớ ứng dụng. Hãy nhập lại.');
  return f.bytes();
}

/** Streams a stored file as base64 chunks (keeps memory bounded for very large PDFs). */
export function byteSource(relPath: string, chunkSize = 512 * 1024): ByteSource {
  const f = absolute(relPath);
  if (!f.exists) throw new Error('Tệp ebook gốc không còn trong bộ nhớ ứng dụng. Hãy nhập lại.');
  const size = f.size ?? 0;
  return {
    size,
    async *chunks() {
      const handle = f.open();
      try {
        let read = 0;
        while (read < size) {
          const bytes = await handle.readBytes(Math.min(chunkSize, size - read));
          if (!bytes.length) break;
          read += bytes.length;
          yield bytesToBase64(bytes);
        }
      } finally {
        handle.close();
      }
    },
  };
}

/** Saves a data URL (JPEG) as the book cover. Returns the relative path. */
export function saveCover(bookId: string, dataUrl: string): string | null {
  const m = /^data:image\/(jpeg|png);base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  const ext = m[1] === 'png' ? 'png' : 'jpg';
  const f = new File(dir(COVERS), `${bookId}.${ext}`);
  if (f.exists) f.delete();
  f.create();
  f.write(base64ToBytes(m[2]));
  return `${COVERS}/${bookId}.${ext}`;
}

export function coverUri(relPath: string | null): string | null {
  if (!relPath) return null;
  const f = absolute(relPath);
  return f.exists ? f.uri : null;
}

export function deleteBookFiles(filePath: string | null, coverPath: string | null) {
  for (const p of [filePath, coverPath]) {
    if (!p) continue;
    try {
      const f = absolute(p);
      if (f.exists) f.delete();
    } catch {
      // ignore: file already gone
    }
  }
}

/** Reads a picked (not yet imported) text file. */
export async function readPickedText(uri: string): Promise<string> {
  return new File(uri).text();
}
