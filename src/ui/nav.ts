import { router } from 'expo-router';
import type { Book } from '../storage/models';

/** Ready books open straight in the reader; others show their detail/status screen. */
export function openBook(b: Book) {
  if (b.status === 'ready') router.push({ pathname: '/reader/[id]', params: { id: b.id } });
  else router.push({ pathname: '/book/[id]', params: { id: b.id } });
}
