/**
 * Unicode normalisation helpers. Vietnamese text extracted from PDFs frequently
 * arrives in decomposed form (base letter + combining tone mark), sometimes with
 * stray spaces before the combining mark. Everything is normalised to NFC.
 */

const COMBINING = '̀-ͯ᷀-᷿⃐-⃿︠-︯';
const SPACE_BEFORE_COMBINING = new RegExp(`[ \\t\\u00a0]+(?=[${COMBINING}])`, 'g');
// Invisible characters that must never reach the reader.
const INVISIBLE = /[­​‌‍⁠﻿\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

const LIGATURES: Record<string, string> = {
  'ﬀ': 'ff',
  'ﬁ': 'fi',
  'ﬂ': 'fl',
  'ﬃ': 'ffi',
  'ﬄ': 'ffl',
  'ﬅ': 'st',
  'ﬆ': 'st',
};
const LIGATURE_RE = /[ﬀ-ﬆ]/g;

/** Spacing (non-combining) diacritics some PDF fonts emit instead of combining marks. */
const SPACING_TO_COMBINING: Record<string, string> = {
  'ˋ': '̀', // modifier grave  -> combining grave (huyền)
  'ˊ': '́', // modifier acute  -> combining acute (sắc)
  'ˀ': '̉', // glottal stop -> hook above (hỏi) – rare
  '˜': '̃', // small tilde -> combining tilde (ngã)
};

export function normalizeText(input: string): string {
  if (!input) return '';
  let s = input.replace(INVISIBLE, '');
  s = s.replace(LIGATURE_RE, (c) => LIGATURES[c] ?? c);
  // A spacing tone mark directly after a letter is converted to the combining form,
  // which NFC then composes ("a˜" -> "ã").
  s = s.replace(
    /(\p{L})[ ]?([ˋˊ˜])/gu,
    (_m, base: string, mark: string) => base + (SPACING_TO_COMBINING[mark] ?? mark),
  );
  s = s.replace(SPACE_BEFORE_COMBINING, '');
  s = s.replace(/ | | |　/g, ' ');
  s = s.replace(/\r\n?/g, '\n');
  s = s.normalize('NFC');
  return s;
}

/** Collapse runs of horizontal whitespace and trim. */
export function collapseSpaces(s: string): string {
  return s.replace(/[ \t]+/g, ' ').trim();
}

const SENTENCE_END = /[.!?…。！？」』”"'»)\]】）:：;；~]$/;
export function endsSentence(s: string): boolean {
  return SENTENCE_END.test(s.trimEnd());
}

/** Lines starting with dialogue markers always begin a new paragraph. */
const DIALOGUE_START = /^[-–—―•·*“"«「『【(（\[]/;
export function startsDialogue(s: string): boolean {
  return DIALOGUE_START.test(s.trimStart());
}

export function startsLowercase(s: string): boolean {
  const ch = s.trimStart().charAt(0);
  return ch !== '' && ch === ch.toLowerCase() && ch !== ch.toUpperCase();
}

/** Latin-1 supplement / Windows-125x high characters: legacy 8-bit Vietnamese fonts live here. */
const HIGH_LATIN1 = /[\u0080-\u00ff]/g;
/** Characters that only exist in Unicode Vietnamese (never in TCVN3/VNI output). */
const UNICODE_ONLY_VIETNAMESE = /[\u0102\u0103\u0110\u0111\u0128\u0129\u0168\u0169\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]/g;

/**
 * Heuristic: text extracted from a PDF that embeds a legacy Vietnamese font
 * (TCVN3, VNI) comes out as Latin-1 garbage like "Ch­¬ng" instead of "Chương".
 * Real Vietnamese Unicode always contains characters such as ơ, ư, ạ, ế that
 * legacy encodings cannot produce, while legacy text is dense in Latin-1 symbols.
 */
export function looksLikeLegacyVietnameseEncoding(sample: string): boolean {
  if (sample.length < 200) return false;
  const letters = (sample.match(/[\p{L}\u0080-\u00ff]/gu) ?? []).length || 1;
  const high = (sample.match(HIGH_LATIN1) ?? []).length;
  const viet = (sample.match(UNICODE_ONLY_VIETNAMESE) ?? []).length;
  return high / letters > 0.12 && viet / letters < 0.005;
}

/** Fold Vietnamese diacritics for search ("Tiên Lộ" -> "tien lo"). */
export function foldForSearch(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}
