/**
 * Offline "Thuần Việt" dictionary — data model (schema version 1).
 *
 * An entry maps a phrase as it appears in convert text (Vietphrase / Hán Việt machine output,
 * or Chinese) to natural Vietnamese. Documented in docs/DICTIONARY.md.
 */

export const DICT_SCHEMA_VERSION = 1;

/** What kind of wording an entry fixes. Styles (below) pick which kinds are used. */
export type Category =
  | 'grammar' // convert word order / function words ("nhịn không được" → "không nhịn được")
  | 'vietphrase' // common convert words with a clear modern meaning ("thủ cơ" → "điện thoại")
  | 'hanviet' // Hán Việt words with a plainer Vietnamese word ("phụ thân" → "cha")
  | 'expression' // longer set phrases and sentence patterns
  | 'idiom' // four-character idioms ("tâm hoa nộ phóng" → "mừng như mở cờ trong bụng")
  | 'term' // genre terminology (cultivation, system, apocalypse…)
  | 'name' // names of people, places, sects, items
  | 'pronoun' // forms of address
  | 'context'; // words whose meaning depends on the words around them

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'vietphrase', label: 'Vietphrase' },
  { id: 'hanviet', label: 'Hán Việt' },
  { id: 'grammar', label: 'Ngữ pháp convert' },
  { id: 'expression', label: 'Cụm từ / mẫu câu' },
  { id: 'idiom', label: 'Thành ngữ' },
  { id: 'term', label: 'Thuật ngữ' },
  { id: 'name', label: 'Tên riêng' },
  { id: 'pronoun', label: 'Xưng hô' },
  { id: 'context', label: 'Theo ngữ cảnh' },
];

/** Conditions on where an entry applies. Every listed condition must hold. */
export interface EntryContext {
  /** Book genres (see GENRES); the entry is used only for books tagged with one of them. */
  genres?: string[];
  /** Only for these book ids (a book's own dictionary). */
  books?: string[];
  /** One of these words/phrases comes right before the match. */
  before?: string[];
  /** One of these comes right after the match. */
  after?: string[];
  notBefore?: string[];
  notAfter?: string[];
  /** The sentence contains one of these. */
  sentence?: string[];
  notSentence?: string[];
}

export interface DictEntry {
  id: string;
  /** Phrase as written in the convert. "*" = any one word, "#" = a number; use $1, $2 in target. */
  source: string;
  /** Preferred translation. Empty = keep the source as is (protects it from shorter matches). */
  target: string;
  /** Other acceptable translations (the reader can switch the preferred one). */
  alts?: string[];
  category: Category;
  tags?: string[];
  /** Higher wins between entries for the same phrase in the same dictionary layer. */
  priority?: number;
  context?: EntryContext;
  /** Default true. */
  enabled?: boolean;
  /** Marked by the reader as the translation to use for this phrase. */
  preferred?: boolean;
  note?: string;
  updatedAt?: number;
}

/** Where an entry comes from. User entries override imports, imports override the built-in list. */
export type Layer = 'builtin' | 'import' | 'user';
export const LAYER_WEIGHT: Record<Layer, number> = { builtin: 10, import: 20, user: 30 };

export interface LayeredEntry extends DictEntry {
  layer: Layer;
  /** Pack id ("builtin", "user" or an imported pack). Later packs win between imports. */
  pack: string;
  packOrder?: number;
}

/** How freely the converter rewrites. */
export type ConvertStyle = 'natural' | 'keep' | 'literal' | 'flex';

export const STYLES: { id: ConvertStyle; label: string; hint: string }[] = [
  { id: 'natural', label: 'Thuần Việt tự nhiên', hint: 'Đổi tối đa sang lời Việt thường ngày.' },
  { id: 'keep', label: 'Giữ phong cách truyện', hint: 'Giữ từ Hán Việt, thành ngữ cổ trang; chỉ sửa lỗi convert.' },
  { id: 'literal', label: 'Sát nghĩa', hint: 'Chỉ sửa ngữ pháp convert và tên riêng của bạn.' },
  { id: 'flex', label: 'Linh hoạt theo ngữ cảnh', hint: 'Dựa vào thể loại truyện: truyện cổ đại giữ Hán Việt, truyện hiện đại đổi sang lời thường.' },
];

/** Categories each style uses. User entries are always used (except in 'literal' only names/grammar/user). */
export const STYLE_CATEGORIES: Record<ConvertStyle, ReadonlySet<Category>> = {
  natural: new Set<Category>(['grammar', 'vietphrase', 'hanviet', 'expression', 'idiom', 'term', 'name', 'pronoun', 'context']),
  keep: new Set<Category>(['grammar', 'vietphrase', 'expression', 'term', 'name', 'pronoun', 'context']),
  literal: new Set<Category>(['grammar', 'name', 'pronoun']),
  flex: new Set<Category>(['grammar', 'vietphrase', 'hanviet', 'expression', 'idiom', 'term', 'name', 'pronoun', 'context']),
};

export const GENRES: { id: string; label: string; modern: boolean }[] = [
  { id: 'do-thi', label: 'Đô thị', modern: true },
  { id: 'tu-tien', label: 'Tu tiên / Huyền huyễn', modern: false },
  { id: 'he-thong', label: 'Hệ thống', modern: true },
  { id: 'tan-the', label: 'Tận thế / Sinh tồn', modern: true },
  { id: 'di-nang', label: 'Dị năng / Siêu nhiên', modern: true },
  { id: 'khoa-huyen', label: 'Khoa huyễn', modern: true },
  { id: 'lich-su', label: 'Lịch sử / Cổ đại', modern: false },
  { id: 'vo-han', label: 'Vô hạn lưu', modern: true },
  { id: 'vong-du', label: 'Võng du / Game', modern: true },
  { id: 'ngon-tinh', label: 'Ngôn tình', modern: true },
];

/** English / alternative genre names found in imported files. */
export const GENRE_ALIASES: Record<string, string> = {
  urban: 'do-thi', 'đô thị': 'do-thi', dothi: 'do-thi',
  cultivation: 'tu-tien', xianxia: 'tu-tien', xuanhuan: 'tu-tien', wuxia: 'tu-tien', 'tu tiên': 'tu-tien', 'huyền huyễn': 'tu-tien',
  system: 'he-thong', 'hệ thống': 'he-thong',
  apocalypse: 'tan-the', survival: 'tan-the', 'tận thế': 'tan-the', 'mạt thế': 'tan-the',
  supernatural: 'di-nang', 'dị năng': 'di-nang',
  scifi: 'khoa-huyen', 'sci-fi': 'khoa-huyen', 'khoa huyễn': 'khoa-huyen',
  historical: 'lich-su', 'lịch sử': 'lich-su', 'cổ đại': 'lich-su',
  infinite: 'vo-han', 'infinite flow': 'vo-han', 'vô hạn': 'vo-han',
  game: 'vong-du', litrpg: 'vong-du', 'võng du': 'vong-du',
  romance: 'ngon-tinh', 'ngôn tình': 'ngon-tinh',
};

export function normalizeGenre(g: string): string {
  const k = g.trim().toLowerCase().normalize('NFC');
  return GENRE_ALIASES[k] ?? k;
}

export const isEnabled = (e: DictEntry) => e.enabled !== false;
