/**
 * "Gói truyện" file (.novel.json) produced by the Safari bookmarklet ("Lấy truyện") and
 * imported by the app. It carries already-extracted chapters plus the chapter URL template,
 * so later packages of the same novel are appended to the same book.
 */
export const PACKAGE_TYPE = 'novel-reader-web';

export interface PackageChapter {
  /** Chapter number in the source URL (…/chuong-N). */
  n: number;
  title: string;
  paragraphs: string[];
}

export interface WebPackage {
  type: typeof PACKAGE_TYPE;
  version: 1;
  title: string;
  author: string | null;
  /** Chapter URL template with "{n}". */
  source: string;
  host: string;
  createdAt: number;
  chapters: PackageChapter[];
  /** Real link of the chapter after the last one (sites whose links carry the chapter title). */
  next?: { n: number; url: string } | null;
}

export function buildPackage(p: Omit<WebPackage, 'type' | 'version' | 'createdAt'>): WebPackage {
  return { type: PACKAGE_TYPE, version: 1, createdAt: Date.now(), ...p };
}

/** Parses and validates a package; throws a readable error for anything else. */
export function parsePackage(text: string): WebPackage {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Tệp không phải gói truyện hợp lệ (JSON lỗi).');
  }
  const d = data as Partial<WebPackage>;
  if (!d || d.type !== PACKAGE_TYPE) throw new Error('Tệp JSON này không phải gói truyện của Novel Reader.');
  if (typeof d.source !== 'string' || !d.source.includes('{n}')) throw new Error('Gói truyện thiếu link nguồn.');
  if (!Array.isArray(d.chapters)) throw new Error('Gói truyện không có chương nào.');
  const chapters = d.chapters
    .filter((c): c is PackageChapter => !!c && Number.isFinite(c.n) && typeof c.title === 'string' && Array.isArray(c.paragraphs))
    .map((c) => ({ n: c.n, title: c.title.trim() || `Chương ${c.n}`, paragraphs: c.paragraphs.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim()) }))
    .filter((c) => c.paragraphs.length > 0)
    .sort((a, b) => a.n - b.n);
  if (!chapters.length) throw new Error('Gói truyện không có chương nào có nội dung.');
  return {
    type: PACKAGE_TYPE,
    version: 1,
    title: (d.title ?? '').trim() || 'Truyện từ web',
    author: d.author ?? null,
    source: d.source,
    host: d.host ?? '',
    createdAt: d.createdAt ?? Date.now(),
    chapters,
    next: d.next && Number.isFinite(d.next.n) && typeof d.next.url === 'string' && /^https?:\/\//.test(d.next.url) ? { n: d.next.n, url: d.next.url } : null,
  };
}

/** Chapters of `pkg` that come after `lastNumber` (already saved), without duplicates. */
export function newChapters(pkg: WebPackage, lastNumber: number | null): PackageChapter[] {
  const seen = new Set<number>();
  return pkg.chapters.filter((c) => {
    if (lastNumber !== null && c.n <= lastNumber) return false;
    if (seen.has(c.n)) return false;
    seen.add(c.n);
    return true;
  });
}

export function packageFileName(pkg: WebPackage, slug: string | null): string {
  const first = pkg.chapters[0]?.n ?? 0;
  const last = pkg.chapters[pkg.chapters.length - 1]?.n ?? first;
  const base = (slug ?? 'truyen').replace(/[^a-z0-9-]+/gi, '-').slice(0, 60);
  return `${base}-c${first}-${last}.novel.json`;
}
