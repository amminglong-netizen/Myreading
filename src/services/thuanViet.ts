/**
 * Thuần Việt dictionaries (stored on the device) and the converter for a book:
 * built-in list < the reader's global list < the book's own list.
 */
import { create } from 'zustand';
import { BUILTIN_DICT, buildConverter, parseDict, type Converter } from '../core/text/thuanViet';
import { SettingsRepo } from '../storage/repositories';

const GLOBAL_KEY = 'thuanviet:global';
// Same key as the former AI name list, so names typed there are kept.
const bookKey = (bookId: string) => `glossary:${bookId}`;

export async function getGlobalDict(): Promise<string> {
  return (await SettingsRepo.get<{ text: string }>(GLOBAL_KEY, { text: '' })).text;
}

export async function getBookDict(bookId: string): Promise<string> {
  return (await SettingsRepo.get<{ text: string }>(bookKey(bookId), { text: '' })).text;
}

/** Bumped whenever a list changes, so open readers rebuild their converter. */
export const useDictVersion = create<{ version: number; bump: () => void }>((set) => ({
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 })),
}));

export async function setGlobalDict(text: string): Promise<void> {
  await SettingsRepo.set(GLOBAL_KEY, { text });
  useDictVersion.getState().bump();
}

export async function setBookDict(bookId: string, text: string): Promise<void> {
  await SettingsRepo.set(bookKey(bookId), { text });
  useDictVersion.getState().bump();
}

export async function converterForBook(bookId: string): Promise<Converter> {
  const [global, book] = await Promise.all([getGlobalDict(), getBookDict(bookId)]);
  return buildConverter(BUILTIN_DICT, parseDict(global), parseDict(book));
}

export { BUILTIN_DICT };
