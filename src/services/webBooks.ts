/**
 * Web books (format "web"): shared helpers + importing .novel.json packages made by the
 * Safari "Lấy truyện" bookmarklet. No dependency on the processing queue.
 */
import { parseHeading } from '../core/chapters/patterns';
import type { WebPackage } from '../core/web/package';
import { cleanStoryParagraphs, isSubstantial, storyChars, type ExtractedChapter } from '../core/web/extract';
import { newId } from '../storage/db';
import { BooksRepo, ChaptersRepo, PolishedRepo, SettingsRepo, type ChapterInput } from '../storage/repositories';
import { useLibrary } from '../stores';

export function toInput(n: number, c: ExtractedChapter): ChapterInput {
  const title = c.title ?? `Chương ${n}`;
  const h = parseHeading(title);
  return {
    number: h?.kind === 'chapter' ? h.number : n,
    title,
    name: h?.name ?? null,
    volume: h?.volume ?? null,
    paragraphs: c.paragraphs,
    // For web books the source chapter number is kept here (used to continue downloading).
    startPage: n,
    origin: 'web',
  };
}

/** Number of the last downloaded source chapter (to continue after it). */
export async function lastSourceNumber(bookId: string): Promise<number | null> {
  const metas = await ChaptersRepo.listMeta(bookId);
  const last = metas[metas.length - 1];
  return last ? (last.startPage ?? last.number ?? null) : null;
}


/** Real link of the next chapter to read on the site (saved from the last package), if known. */
export async function getNextLink(bookId: string): Promise<{ n: number; url: string } | null> {
  const v = await SettingsRepo.get<{ n: number; url: string } | { n: null; url: null }>(`webnext:${bookId}`, { n: null, url: null });
  return v.url && v.n != null ? { n: v.n, url: v.url } : null;
}

export interface PackageImportResult {
  bookId: string;
  title: string;
  added: number;
  /** True when chapters were appended to an existing book of the same novel. */
  appended: boolean;
  firstAdded: number | null;
  lastAdded: number | null;
  /** Saved chapters fixed with this package (empty/junk content replaced, site menus removed, title completed). */
  repaired: number[];
  /** Chapters of the package without real story text (not imported). */
  skipped: number[];
  /** Chapters that got a smooth translation from this package ("Dịch truyện" page). */
  translated: number[];
}

/** Same paragraphs in another order (a chapter saved scrambled by an older grabber). */
function reordered(saved: string[], fresh: string[]): boolean {
  if (saved.length !== fresh.length || saved.length < 2) return false;
  if (saved.every((p, i) => p === fresh[i])) return false;
  const a = [...saved].sort();
  const b = [...fresh].sort();
  return a.every((p, i) => p === b[i]);
}

/** The new copy has every saved paragraph plus some the saved one lacks (e.g. a lost first paragraph). */
function completes(saved: string[], fresh: string[]): boolean {
  if (fresh.length <= saved.length || !saved.length) return false;
  const have = new Set(fresh);
  return saved.every((p) => have.has(p));
}

const bareTitle = (t: string) => {
  const h = parseHeading(t);
  return !h || (h.kind === 'chapter' && !h.name);
};

/**
 * Imports a .novel.json package: adds its chapters to the book of the same source (creating it
 * if needed). Chapters are cleaned again (site menus, repeated titles); ones without story text are
 * skipped. Chapters already saved are repaired when they were empty/junk or untitled.
 */
export async function importWebPackage(pkg: WebPackage): Promise<PackageImportResult> {
  const books = await BooksRepo.list();
  const existing = books.find((b) => b.format === 'web' && b.sourceUrl === pkg.source);
  const novelTitle = existing?.title ?? pkg.title;

  const skipped: number[] = [];
  const incoming = new Map<number, ChapterInput>();
  for (const c of pkg.chapters) {
    const paragraphs = cleanStoryParagraphs(c.paragraphs, { title: c.title, novelTitle: pkg.title, number: c.n });
    if (!isSubstantial(paragraphs)) {
      skipped.push(c.n);
      continue;
    }
    if (!incoming.has(c.n)) incoming.set(c.n, toInput(c.n, { title: c.title, number: null, paragraphs, novelTitle: null, author: null, nextUrl: null }));
  }

  let bookId = existing?.id ?? null;
  const repaired: number[] = [];
  const added: number[] = [];

  if (!bookId) {
    bookId = newId();
    await BooksRepo.insert({
      id: bookId,
      title: pkg.title,
      author: pkg.author,
      format: 'web',
      fileName: pkg.host,
      filePath: '',
      fileSize: 0,
      fileHash: null,
      pageCount: null,
      status: 'ready',
      sourceUrl: pkg.source,
    });
    const list = [...incoming.entries()].sort((a, b) => a[0] - b[0]);
    await ChaptersRepo.append(bookId, list.map(([, c]) => c));
    added.push(...list.map(([n]) => n));
  } else {
    const current = await ChaptersRepo.getAllEditable(bookId);
    let changed = false;
    const merged: ChapterInput[] = [];
    const seen = new Set<number>();
    for (const ch of current) {
      const n = ch.startPage;
      let next: ChapterInput = { ...ch, startPage: ch.startPage, origin: ch.origin, readAt: ch.readAt };
      if (n != null) {
        seen.add(n);
        const fresh = incoming.get(n);
        const cleaned = cleanStoryParagraphs(ch.paragraphs, { title: ch.title, novelTitle, number: n });
        // Replace when the saved copy is junk, or the new one is clearly more complete (half chapters).
        if (fresh && (!isSubstantial(cleaned) || storyChars(fresh.paragraphs) > storyChars(cleaned) * 1.1 || reordered(cleaned, fresh.paragraphs) || completes(cleaned, fresh.paragraphs))) {
          next = { ...fresh, id: ch.id, readAt: ch.readAt };
        } else {
          if (cleaned.length !== ch.paragraphs.length && isSubstantial(cleaned)) next = { ...next, paragraphs: cleaned };
          if (fresh && bareTitle(ch.title) && !bareTitle(fresh.title)) {
            next = { ...next, title: fresh.title, name: fresh.name, number: fresh.number, volume: fresh.volume };
          }
        }
        if (next.paragraphs !== ch.paragraphs || next.title !== ch.title) {
          repaired.push(n);
          changed = true;
        }
        // Missing chapters that belong before this one (gaps left by earlier downloads).
        const before = [...incoming.keys()].filter((k) => k < n && !seen.has(k)).sort((a, b) => a - b);
        for (const k of before) {
          merged.push(incoming.get(k)!);
          seen.add(k);
          added.push(k);
          changed = true;
        }
      }
      merged.push(next);
    }
    const tail = [...incoming.keys()].filter((k) => !seen.has(k)).sort((a, b) => a - b);
    if (changed) {
      await ChaptersRepo.replaceAll(bookId, [...merged, ...tail.map((k) => incoming.get(k)!)]);
    } else if (tail.length) {
      await ChaptersRepo.append(bookId, tail.map((k) => incoming.get(k)!));
    }
    added.push(...tail);
  }
  if (added.length || repaired.length) await BooksRepo.update(bookId, { status: 'ready', error: null });
  if (pkg.next) {
    const prev = await getNextLink(bookId);
    if (!prev || pkg.next.n >= prev.n) await SettingsRepo.set(`webnext:${bookId}`, pkg.next);
  }
  const translated = await saveTranslations(bookId, pkg);
  await useLibrary.getState().reload();
  added.sort((a, b) => a - b);
  return {
    bookId,
    title: novelTitle,
    added: added.length,
    appended: !!existing,
    firstAdded: added[0] ?? null,
    lastAdded: added[added.length - 1] ?? null,
    repaired,
    skipped,
    translated,
  };
}

/** Saves the `translated` paragraphs of a package as the chapters' smooth version (✦). */
async function saveTranslations(bookId: string, pkg: WebPackage): Promise<number[]> {
  const withText = pkg.chapters.filter((c) => c.translated?.length);
  if (!withText.length) return [];
  const byNumber = new Map<number, string>();
  for (const m of await ChaptersRepo.listMeta(bookId)) if (m.startPage != null && !byNumber.has(m.startPage)) byNumber.set(m.startPage, m.id);
  const done: number[] = [];
  for (const c of withText) {
    const chapterId = byNumber.get(c.n);
    if (!chapterId) continue;
    await PolishedRepo.put({ chapterId, bookId, paragraphs: c.translated!, model: pkg.model ?? 'claude', createdAt: Date.now() });
    done.push(c.n);
  }
  return done;
}
