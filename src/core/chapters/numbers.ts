/** Number parsing for chapter headings: Arabic, full-width, Roman, Chinese and Vietnamese words. */

const FULLWIDTH_DIGITS = /[０-９]/g;

export function toAsciiDigits(s: string): string {
  return s.replace(FULLWIDTH_DIGITS, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
}

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

export function parseRoman(input: string): number | null {
  const s = input.toLowerCase();
  if (!/^[ivxlcdm]+$/.test(s)) return null;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i]];
    const next = ROMAN[s[i + 1]] ?? 0;
    total += v < next ? -v : v;
  }
  // Reject non-canonical forms such as "iiii" or "vx" by round-tripping.
  return toRoman(total) === s ? total : null;
}

function toRoman(n: number): string {
  const table: [number, string][] = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let out = '';
  for (const [v, sym] of table) while (n >= v) { out += sym; n -= v; }
  return out;
}

const CN_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CN_UNIT: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };

export function parseChineseNumber(input: string): number | null {
  const s = toAsciiDigits(input.trim());
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (!/^[零〇一二两兩三四五六七八九十拾百佰千仟万萬]+$/.test(s)) return null;
  let total = 0;
  let section = 0;
  let digit = 0;
  for (const ch of s) {
    if (ch in CN_DIGIT) {
      digit = CN_DIGIT[ch];
    } else if (ch in CN_UNIT) {
      section += (digit || 1) * CN_UNIT[ch];
      digit = 0;
    } else if (ch === '万' || ch === '萬') {
      total += (section + digit) * 10000;
      section = 0;
      digit = 0;
    }
  }
  return total + section + digit;
}

const VI_UNITS: Record<string, number> = {
  không: 0, nhất: 1, nhì: 2, một: 1, mốt: 1, hai: 2, ba: 3, bốn: 4, tư: 4, năm: 5, lăm: 5, sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9,
};

/** Parses simple Vietnamese number words: "một", "mười hai", "hai mươi mốt", "một trăm lẻ năm". */
export function parseVietnameseNumber(input: string): number | null {
  const words = input.toLowerCase().trim().split(/\s+/);
  if (words.length === 0 || words.length > 6) return null;
  let total = 0;
  let current = 0;
  let seen = false;
  for (const w of words) {
    if (w in VI_UNITS) {
      current += VI_UNITS[w];
      seen = true;
    } else if (w === 'mười') {
      current += 10;
      seen = true;
    } else if (w === 'mươi') {
      current = (current || 1) * 10;
      seen = true;
    } else if (w === 'trăm') {
      total += (current || 1) * 100;
      current = 0;
      seen = true;
    } else if (w === 'lẻ' || w === 'linh' || w === 'thứ') {
      continue;
    } else return null;
  }
  return seen ? total + current : null;
}

const EN_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};

export function parseEnglishNumber(input: string): number | null {
  const parts = input.toLowerCase().split(/[\s-]+/);
  let n = 0;
  for (const p of parts) {
    if (!(p in EN_WORDS)) return null;
    n += EN_WORDS[p];
  }
  return parts.length ? n : null;
}

/** Parses any supported number token. */
export function parseNumberToken(token: string): number | null {
  const t = toAsciiDigits(token.trim());
  if (/^\d{1,6}$/.test(t)) return parseInt(t, 10);
  return parseRoman(t) ?? parseChineseNumber(t) ?? parseVietnameseNumber(t) ?? parseEnglishNumber(t);
}
