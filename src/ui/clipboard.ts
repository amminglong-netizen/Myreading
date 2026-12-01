import * as Clipboard from 'expo-clipboard';

/** Copies text (or the text a promise resolves to). Resolves to the copied text. */
export async function copyText(text: string | Promise<string>): Promise<string> {
  const t = await text;
  if (t) await Clipboard.setStringAsync(t);
  return t;
}
