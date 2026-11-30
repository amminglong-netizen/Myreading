/**
 * Heading recognisers for Vietnamese, English and Chinese novels.
 *
 * Examples recognised:
 *   "Chương 1", "Chương 001: Khởi đầu", "CHƯƠNG 12 - TIÊN LỘ", "Chapter 1", "Chapter IV: Dawn",
 *   "第001章", "第一百二十章 风起", "Quyển 1 – Chương 1", "Hồi 1", "Hồi thứ nhất", "Phần 2",
 *   "Lời mở đầu", "Ngoại truyện 3", "Prologue", "楔子"
 */
import { parseNumberToken } from './numbers';

export type HeadingKind = 'chapter' | 'volume' | 'special';

export interface ParsedHeading {
  kind: HeadingKind;
  /** Chapter (or volume) number when present. */
  number: number | null;
  /** Title part after the number, if any. */
  name: string | null;
  /** Volume label, e.g. "Quyển 1", when the heading combines volume + chapter. */
  volume: string | null;
  /** Normalised full heading text. */
  label: string;
}

const VI_NUM_WORD = '(?:thứ\\s+)?(?:một|hai|ba|bốn|tư|năm|sáu|bảy|bẩy|tám|chín|mười|mươi|mốt|lăm|trăm|lẻ|linh|nhất|nhì)(?:\\s+(?:một|hai|ba|bốn|tư|năm|sáu|bảy|bẩy|tám|chín|mười|mươi|mốt|lăm|trăm|lẻ|linh))*';
const EN_NUM_WORD = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?';
const DIGITS = '[0-9０-９]{1,5}';
const ROMAN = '[IVXLCDMivxlcdm]{1,8}';
const CN_NUM = '[0-9０-９零〇一二两兩三四五六七八九十拾百佰千仟万萬]+';

const CHAPTER_KW = '(?:chương|chuong|chương thứ|hồi|tiết|chapter|chap\\.?|ch\\.)';
const VOLUME_KW = '(?:quyển|quyen|tập|tap|phần|phan|volume|vol\\.?|book|part|cuốn)';
const SEP = '(?:\\s*[:：.\\-–—|,、]\\s*|\\s+)';

// "<chapter kw> <number> [sep name]"
const CHAPTER_RE = new RegExp(
  `^${CHAPTER_KW}\\s*(?:(${DIGITS}|${ROMAN})(?=$|[\\s:：.\\-–—|,、])|(${VI_NUM_WORD}|${EN_NUM_WORD})(?=$|\\s*[:：.\\-–—|,、]))(?:${SEP}(.*))?$`,
  'iu',
);
// "<volume kw> <n> <sep> <chapter kw> <n> [sep name]"
const VOLUME_CHAPTER_RE = new RegExp(
  `^(${VOLUME_KW}\\s*(?:${DIGITS}|${ROMAN}|${VI_NUM_WORD}))\\s*(?:[:：.\\-–—|,、]\\s*)?${CHAPTER_KW}\\s*(${DIGITS}|${ROMAN}|${VI_NUM_WORD})(?:${SEP}(.*))?$`,
  'iu',
);
// "<volume kw> <number> [sep name]" (volume only)
const VOLUME_RE = new RegExp(
  `^${VOLUME_KW}\\s*(${DIGITS}|${ROMAN}|${VI_NUM_WORD})(?=$|[\\s:：.\\-–—|,、])(?:${SEP}(.*))?$`,
  'iu',
);
// Chinese: 第N章 / 第N回 / 第N节, optionally preceded by 第N卷
const CN_CHAPTER_RE = new RegExp(
  `^(?:(第\\s*${CN_NUM}\\s*[卷部集])\\s*)?第\\s*(${CN_NUM})\\s*([章回节節话話])(?:\\s*[:：、.\\-–—]?\\s*(.*))?$`,
  'u',
);
const CN_VOLUME_RE = new RegExp(`^第\\s*(${CN_NUM})\\s*[卷部集](?:\\s*[:：、.\\-–—]?\\s*(.*))?$`, 'u');

const SPECIAL_RE = new RegExp(
  '^(lời mở đầu|mở đầu|lời tựa|lời nói đầu|tiết tử|văn án|phần mở đầu|dẫn nhập|phiên ngoại|ngoại truyện|vĩ thanh|lời kết|hậu ký|hậu kí|lời bạt|đại kết cục|prologue|epilogue|preface|foreword|afterword|introduction|interlude|楔子|序章|序言|尾声|尾聲|后记|後記|番外)' +
    `(?:\\s*(${DIGITS}))?(?:${SEP}(.*))?$`,
  'iu',
);

const MAX_HEADING_LEN = 150;
const MAX_NAME_LEN = 100;

function cleanName(name: string | undefined | null): string | null {
  if (!name) return null;
  const n = name.replace(/\s+/g, ' ').replace(/^[\s:：.\-–—|,、]+/, '').trim();
  return n.length ? n : null;
}

/** A name that reads like running prose (long, ends with comma, many words) disqualifies a heading. */
function nameLooksLikeProse(name: string | null): boolean {
  if (!name) return false;
  if (name.length > MAX_NAME_LEN) return true;
  if (/[,，;；]$/.test(name)) return true;
  const words = name.split(/\s+/).length;
  return words > 20;
}

export function parseHeading(raw: string): ParsedHeading | null {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text || text.length > MAX_HEADING_LEN) return null;

  let m = VOLUME_CHAPTER_RE.exec(text);
  if (m) {
    const name = cleanName(m[3]);
    if (nameLooksLikeProse(name)) return null;
    return { kind: 'chapter', number: parseNumberToken(m[2]), name, volume: m[1].trim(), label: text };
  }

  m = CN_CHAPTER_RE.exec(text);
  if (m) {
    const name = cleanName(m[4]);
    if (nameLooksLikeProse(name)) return null;
    return { kind: 'chapter', number: parseNumberToken(m[2]), name, volume: m[1]?.trim() ?? null, label: text };
  }

  m = CHAPTER_RE.exec(text);
  if (m) {
    const token = m[1] ?? m[2];
    const name = cleanName(m[3]);
    if (nameLooksLikeProse(name)) return null;
    const number = parseNumberToken(token);
    if (number === null) return null;
    return { kind: 'chapter', number, name, volume: null, label: text };
  }

  m = CN_VOLUME_RE.exec(text);
  if (m) {
    return { kind: 'volume', number: parseNumberToken(m[1]), name: cleanName(m[2]), volume: text, label: text };
  }

  m = VOLUME_RE.exec(text);
  if (m) {
    const name = cleanName(m[2]);
    if (nameLooksLikeProse(name)) return null;
    const number = parseNumberToken(m[1]);
    if (number === null) return null;
    return { kind: 'volume', number, name, volume: text, label: text };
  }

  m = SPECIAL_RE.exec(text);
  if (m && text.length <= 80) {
    const name = cleanName(m[3]);
    if (nameLooksLikeProse(name)) return null;
    return { kind: 'special', number: m[2] ? parseNumberToken(m[2]) : null, name, volume: null, label: text };
  }
  return null;
}

/** Fast check used by cleanup (header/footer + paragraph assembly) without allocating a result. */
export function isHeadingLike(text: string): boolean {
  return parseHeading(text) !== null;
}

/** A bare numeric line like "12", "- 12 -", "12." used as chapter marker in some PDFs. */
export function parseBareNumberHeading(text: string): number | null {
  const m = /^[-–—\s]*([0-9]{1,4})[.)]?[-–—\s]*$/.exec(text.trim());
  return m ? parseInt(m[1], 10) : null;
}
