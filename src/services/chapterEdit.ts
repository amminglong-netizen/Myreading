/**
 * Manual chapter editing (rename, merge, split, add, delete). All operations rewrite the
 * book's chapters in one transaction and move bookmarks / reading progress with the text.
 */
import { mergeChapters, splitChapter, type EditableChapter, type Remap } from '../core/chapters/operations';
import { parseHeading } from '../core/chapters/patterns';
import { newId } from '../storage/db';
import { BookmarksRepo, ChaptersRepo, type ChapterInput } from '../storage/repositories';
import { useLibrary } from '../stores';

type Full = EditableChapter & { readAt: number | null; startPage: number | null; origin: string | null };

function toInput(c: Full): ChapterInput {
  return {
    id: c.id, number: c.number, title: c.title, name: c.name, volume: c.volume, paragraphs: c.paragraphs,
    startPage: c.startPage, origin: c.origin, readAt: c.readAt,
  };
}

async function save(bookId: string, chapters: Full[], remaps: Remap[] = []) {
  await ChaptersRepo.replaceAll(bookId, chapters.map(toInput), remaps);
  await useLibrary.getState().reload();
}

function withParsedTitle(c: Full, title: string): Full {
  const h = parseHeading(title);
  return { ...c, title: title.trim(), number: h?.number ?? null, name: h?.name ?? null };
}

export async function renameChapter(bookId: string, chapterId: string, title: string) {
  const t = title.trim();
  if (!t) throw new Error('Tên chương không được để trống.');
  const all = await ChaptersRepo.getAllEditable(bookId);
  await save(bookId, all.map((c) => (c.id === chapterId ? withParsedTitle(c, t) : c)));
}

/** Merges chapter `idx` with the next one. */
export async function mergeWithNext(bookId: string, idx: number) {
  const all = await ChaptersRepo.getAllEditable(bookId);
  if (idx < 0 || idx >= all.length - 1) throw new Error('Không có chương sau để gộp.');
  const { merged, remap } = mergeChapters(all[idx], all[idx + 1]);
  const next: Full[] = [...all.slice(0, idx), { ...all[idx], ...merged }, ...all.slice(idx + 2)];
  await save(bookId, next, [remap]);
}

/** Removes a wrongly detected boundary: the chapter's content is folded into the previous chapter. */
export async function removeBoundary(bookId: string, idx: number) {
  if (idx === 0) {
    const all = await ChaptersRepo.getAllEditable(bookId);
    if (all.length < 2) throw new Error('Sách chỉ có một chương.');
    return mergeWithNext(bookId, 0);
  }
  return mergeWithNext(bookId, idx - 1);
}

/** Deletes a chapter together with its text (explicit user action, confirmed in the UI). */
export async function deleteChapterWithContent(bookId: string, idx: number) {
  const all = await ChaptersRepo.getAllEditable(bookId);
  if (all.length <= 1) throw new Error('Không thể xoá chương duy nhất của sách.');
  await BookmarksRepo.removeForChapter(all[idx].id);
  await save(bookId, all.filter((_c, i) => i !== idx));
}

/** Splits a chapter before paragraph `at`. Without a title, a short paragraph at `at` becomes the title. */
export async function splitAt(bookId: string, chapterId: string, at: number, title?: string) {
  const all = await ChaptersRepo.getAllEditable(bookId);
  const i = all.findIndex((c) => c.id === chapterId);
  if (i < 0) throw new Error('Không tìm thấy chương.');
  const { first, second, remap } = splitChapter(all[i], at, newId(), title);
  const secondFull = withParsedTitle({ ...second, readAt: null, startPage: null, origin: 'manual' }, second.title);
  await save(bookId, [...all.slice(0, i), { ...all[i], ...first }, secondFull, ...all.slice(i + 1)], [remap]);
}

/** Adds a chapter with user-provided text after chapter `afterIdx` (-1 = at the beginning). */
export async function addChapter(bookId: string, afterIdx: number, title: string, text: string) {
  const t = title.trim();
  if (!t) throw new Error('Hãy nhập tên chương.');
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const all = await ChaptersRepo.getAllEditable(bookId);
  const c = withParsedTitle(
    { id: newId(), title: t, number: null, name: null, volume: null, paragraphs, readAt: null, startPage: null, origin: 'manual' },
    t,
  );
  await save(bookId, [...all.slice(0, afterIdx + 1), c, ...all.slice(afterIdx + 1)]);
}
