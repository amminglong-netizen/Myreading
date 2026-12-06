/**
 * "Thuần Việt": turns Vietnamese convert text (machine Hán-Việt conversion of Chinese novels)
 * into more natural Vietnamese — offline, free, instant. Dictionary based: built-in common
 * convert phrases + the reader's own lists (global and per book). Longest match wins, case is
 * kept ("Nữ nhân" → "Phụ nữ"), whole words only. The original text is never modified.
 */

/** Built-in replacements. Only phrases whose convert meaning is (nearly) unambiguous. */
export const BUILTIN_DICT: readonly (readonly [string, string])[] = [
  // people & family
  ['nữ nhân', 'phụ nữ'],
  ['nam nhân', 'đàn ông'],
  ['lão nhân gia', 'cụ'],
  ['lão nhân', 'ông lão'],
  ['lão giả', 'ông lão'],
  ['lão đầu', 'ông lão'],
  ['lão thái thái', 'bà cụ'],
  ['lão thái bà', 'bà lão'],
  ['tiểu hài tử', 'đứa trẻ'],
  ['nữ hài tử', 'cô gái'],
  ['nam hài tử', 'cậu bé'],
  ['hài tử', 'đứa trẻ'],
  ['tiểu nữ hài', 'cô bé'],
  ['nữ hài', 'cô gái'],
  ['nam hài', 'cậu bé'],
  ['phụ thân', 'cha'],
  ['mẫu thân', 'mẹ'],
  ['phụ mẫu', 'cha mẹ'],
  ['nhi tử', 'con trai'],
  ['nữ nhi', 'con gái'],
  ['tôn nữ', 'cháu gái'],
  ['ca ca', 'anh'],
  ['tỷ tỷ', 'chị'],
  ['muội muội', 'em gái'],
  ['đệ đệ', 'em trai'],
  ['gia gia', 'ông nội'],
  ['nãi nãi', 'bà nội'],
  ['thúc thúc', 'chú'],
  ['a di', 'dì'],
  ['bá bá', 'bác'],
  ['cữu cữu', 'cậu'],
  ['biểu ca', 'anh họ'],
  ['biểu tỷ', 'chị họ'],
  ['biểu muội', 'em họ'],
  ['biểu đệ', 'em họ'],
  ['đường ca', 'anh họ'],
  ['đường muội', 'em họ'],
  ['lão bà', 'vợ'],
  ['lão công', 'chồng'],
  ['tức phụ', 'vợ'],
  ['thê tử', 'vợ'],
  ['trượng phu', 'chồng'],
  ['nữ bằng hữu', 'bạn gái'],
  ['nam bằng hữu', 'bạn trai'],
  ['bằng hữu', 'bạn bè'],
  ['hảo hữu', 'bạn thân'],
  ['lão hữu', 'bạn cũ'],
  ['huynh đệ', 'anh em'],
  ['tỷ muội', 'chị em'],
  ['đồng học', 'bạn học'],
  ['đồng sự', 'đồng nghiệp'],
  ['lão sư', 'thầy giáo'],
  ['lão bản nương', 'bà chủ'],
  ['lão bản', 'ông chủ'],
  ['bảo an', 'bảo vệ'],
  ['y sinh', 'bác sĩ'],
  ['hộ sĩ', 'y tá'],
  ['đại học sinh', 'sinh viên'],
  ['cao trung', 'cấp ba'],
  ['sơ trung', 'cấp hai'],
  ['mỹ nữ', 'người đẹp'],
  ['soái ca', 'anh đẹp trai'],
  ['tiểu gia hỏa', 'nhóc con'],
  ['gia hỏa', 'gã'],
  ['xú tiểu tử', 'thằng nhóc thối'],
  ['tiểu tử thúi', 'thằng nhóc thối'],
  ['tiểu tử', 'thằng nhóc'],
  ['tiểu nha đầu', 'con nhóc'],
  ['nha đầu', 'con bé'],
  // things
  ['thủ cơ', 'điện thoại'],
  ['điện não', 'máy tính'],
  ['bút ký bản', 'laptop'],
  ['xe con', 'ô tô'],
  ['xuất tô xa', 'taxi'],
  ['địa thiết', 'tàu điện ngầm'],
  ['công giao xa', 'xe buýt'],
  ['phi cơ', 'máy bay'],
  ['võng du', 'game online'],
  ['đông tây nam bắc', 'đông tây nam bắc'],
  ['đông tây', 'đồ'],
  ['đồ vật', 'đồ'],
  ['sự tình', 'chuyện'],
  ['tình huống', 'tình hình'],
  ['thân thể', 'cơ thể'],
  ['thanh âm', 'âm thanh'],
  // connectors & adverbs
  ['kỳ thật', 'thật ra'],
  ['kỳ thực', 'thật ra'],
  ['nguyên lai', 'hóa ra'],
  ['cư nhiên', 'vậy mà'],
  ['nhưng là', 'nhưng'],
  ['bất quá là', 'chẳng qua là'],
  ['bất quá', 'có điều'],
  ['đến tột cùng', 'rốt cuộc'],
  ['tựa hồ', 'dường như'],
  ['phảng phất như', 'như thể'],
  ['thập phần', 'vô cùng'],
  ['hết thảy', 'tất cả'],
  ['như thế nào', 'thế nào'],
  ['vì cái gì', 'vì sao'],
  ['làm cái gì', 'làm gì'],
  ['nói không chừng', 'không chừng'],
  ['nhịn không được', 'không nhịn được'],
  ['nói không nên lời', 'không nói nên lời'],
  ['giờ khắc này', 'lúc này'],
  ['chỉ chốc lát', 'chẳng mấy chốc'],
  // feelings & states
  ['minh bạch', 'hiểu'],
  ['lý giải', 'hiểu'],
  ['trầm mặc', 'im lặng'],
  ['chấn kinh', 'kinh ngạc'],
  ['kinh hỉ', 'vui mừng bất ngờ'],
  ['hưng phấn', 'phấn khích'],
  ['cao hứng', 'vui'],
  ['phiền toái', 'phiền phức'],
  ['tiểu tâm', 'cẩn thận'],
  ['ôn nhu', 'dịu dàng'],
  ['mỹ lệ', 'xinh đẹp'],
  ['soái khí', 'đẹp trai'],
  ['ủy khuất', 'tủi thân'],
  ['khẩn trương', 'căng thẳng'],
  ['nhận thật', 'nghiêm túc'],
  ['nhận chân', 'nghiêm túc'],
  ['có ý tứ', 'thú vị'],
  ['ý tứ', 'ý'],
  // actions
  ['ngây ngẩn cả người', 'sững người'],
  ['nhìn thoáng qua', 'liếc nhìn'],
  ['hít sâu một hơi', 'hít một hơi thật sâu'],
  ['thở dài một hơi', 'thở dài'],
  ['gật gật đầu', 'gật đầu'],
  ['lắc lắc đầu', 'lắc đầu'],
  ['rất nhanh liền', 'nhanh chóng'],
  ['dần dần giáng lâm', 'dần buông xuống'],
  ['hoàng hôn giáng lâm', 'hoàng hôn buông xuống'],
  ['màn đêm giáng lâm', 'màn đêm buông xuống'],
  ['bóng đêm giáng lâm', 'màn đêm buông xuống'],
  ['thanh thúy', 'trong trẻo'],
  ['khói bếp', 'khói bếp'],
  ['thân ảnh', 'bóng dáng'],
  ['một đạo thanh âm', 'một giọng nói'],
  ['một cỗ khí tức', 'một luồng khí tức'],
  ['một cỗ lực lượng', 'một luồng sức mạnh'],
];

/**
 * Chinese measure words left in convert ("đạo", "bả", "trương"…) → the Vietnamese classifier that
 * goes with the noun. Used by the rules below; only listed nouns are changed.
 */
export const CLASSIFIERS: Readonly<Record<string, string>> = {
  'cửa': 'cánh cửa',
  'cửa sổ': 'cánh cửa sổ',
  'kiếm': 'thanh kiếm',
  'đao': 'thanh đao',
  'trường kiếm': 'thanh trường kiếm',
  'trường đao': 'thanh trường đao',
  'thương': 'cây thương',
  'cung': 'cây cung',
  'lầu': 'tòa lầu',
  'tháp': 'tòa tháp',
  'cung điện': 'tòa cung điện',
  'thành': 'tòa thành',
  'núi': 'ngọn núi',
  'sơn': 'ngọn núi',
  'nhà': 'ngôi nhà',
  'phòng': 'căn phòng',
  'xe': 'chiếc xe',
  'thuyền': 'chiếc thuyền',
  'mặt': 'khuôn mặt',
  'gương mặt': 'gương mặt',
  'giấy': 'tờ giấy',
  'bàn': 'cái bàn',
  'ghế': 'cái ghế',
  'giường': 'chiếc giường',
  'ngựa': 'con ngựa',
  'chó': 'con chó',
  'mèo': 'con mèo',
  'sông': 'dòng sông',
  'đường': 'con đường',
  'cây': 'cái cây',
  'đèn': 'ngọn đèn',
  'thư': 'lá thư',
  'sách': 'cuốn sách',
  'ánh mắt': 'ánh mắt',
  'thân ảnh': 'bóng dáng',
  'bóng người': 'bóng người',
  'thanh âm': 'giọng nói',
  'tia sáng': 'tia sáng',
  'kim quang': 'luồng kim quang',
  'kiếm quang': 'luồng kiếm quang',
  'vết thương': 'vết thương',
  'người': 'người',
  'nữ tử': 'cô gái',
  'thiếu nữ': 'thiếu nữ',
  'thiếu niên': 'thiếu niên',
  'lão giả': 'ông lão',
};

export type DictEntry = readonly [string, string];

/**
 * Parses a user list: one "từ gốc = từ thay" per line ("=", "→", "->" or ":" work). Lines
 * starting with # are comments.
 */
export function parseDict(text: string): DictEntry[] {
  const out: DictEntry[] = [];
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(.+?)\s*(?:=|→|->|:)\s*(.*)$/.exec(line);
    if (!m) continue;
    const from = m[1].trim().normalize('NFC');
    if (from) out.push([from, m[2].trim().normalize('NFC')]);
  }
  return out;
}

// Letters/digits incl. Vietnamese (no \p{L}: keep it portable across JS engines).
const WORD = 'A-Za-z0-9À-ɏḀ-ỿ';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function keepCase(source: string, replacement: string): string {
  if (!replacement) return replacement;
  const letters = source.replace(new RegExp(`[^${WORD}]`, 'g'), '');
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return replacement.toUpperCase();
  const first = source.charAt(0);
  if (first !== first.toLowerCase()) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  return replacement;
}

/** Grammar fixes that need more than a word list. */
const RULES: [RegExp, string | ((...m: string[]) => string)][] = [
  // 道 "said": "Lâm Nghiên đạo:" → "Lâm Nghiên nói:", "cười đạo," → "cười nói,"
  [new RegExp(`(^|[^${WORD}])(nói|hỏi|cười|quát|thét|kêu|hô|than|trả lời|lạnh lùng|cười lạnh) đạo(?=\\s*[:,“"])`, 'gi'), '$1$2'],
  [/ đạo(\s*:)/g, ' nói$1'],
  // 非常 before an adjective: "phi thường mạnh" → "vô cùng mạnh" (keeps "sức mạnh phi thường").
  [new RegExp(`(^|[^${WORD}])(P|p)hi thường(?= [${WORD}])`, 'g'), (_m, pre, p) => `${pre}${p === 'P' ? 'V' : 'v'}ô cùng`],
  // Interjections at the start of a sentence / quote: "Ân," → "Ừ,", "Ngô." → "Ừm.", "Nga!" → "Ồ!", "Uy," → "Này,"
  [/(^|[.!?…”"»]\s+|[“"«]\s*)(Ân|Ngô|Nga|Uy)(?=\s*[,.!?…])/g, (_m, pre, w) => `${pre}${({ Ân: 'Ừ', Ngô: 'Ừm', Nga: 'Ồ', Uy: 'Này' } as Record<string, string>)[w]}`],
];

const PRONOUNS = 'hắn|nàng|ta|ngươi|y|nó|chúng ta|bọn họ|bọn hắn|các ngươi|họ|lão|ông ta|bà ta|cô ta|anh ta';
const MEASURE = 'đạo|bả|trương|khỏa|cỗ|tòa|tọa|gian|kiện|chích|đầu|phiến|tôn|cái|cây|thanh|chiếc|con';
const NOUNS = () => Object.keys(CLASSIFIERS).sort((a, b) => b.length - a.length).map(escape).join('|');

function cap(word: string, like: string): string {
  return like.charAt(0) !== like.charAt(0).toLowerCase() ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

/** Word-order rules: run before the dictionary (they need the convert words). */
function orderRules(): [RegExp, (...m: string[]) => string][] {
  const nouns = NOUNS();
  return [
    // 的: "Hắn đích kiếm" → "Kiếm của hắn" (pronoun + đích + one word or a known noun).
    [
      new RegExp(`(^|[^${WORD}])(${PRONOUNS}) đích (${nouns}|[${WORD}]+)(?![${WORD}])`, 'gi'),
      (_m, pre, who, what) => {
        const noun = CLASSIFIERS[what.toLowerCase()] ?? what.toLowerCase();
        return `${pre}${cap(noun, who)} của ${who.toLowerCase()}`;
      },
    ],
    // "cái kia đạo cửa" / "cái này người" → "cánh cửa kia" / "người này"
    [
      new RegExp(`(^|[^${WORD}])(cái|Cái) (kia|này|đó)(?: (?:${MEASURE}))? (${nouns})(?![${WORD}])`, 'g'),
      (_m, pre, c, dem, noun) => `${pre}${cap(CLASSIFIERS[noun.toLowerCase()], c)} ${dem}`,
    ],
    // "một đạo cửa", "hai bả kiếm" → "một cánh cửa", "hai thanh kiếm"
    [
      new RegExp(`(^|[^${WORD}])(một|hai|ba|bốn|năm|mấy|vài|mỗi|Một|Hai|Ba|Mấy|Vài|Mỗi) (?:${MEASURE}) (${nouns})(?![${WORD}])`, 'g'),
      (_m, pre, num, noun) => `${pre}${num} ${CLASSIFIERS[noun.toLowerCase()]}`,
    ],
  ];
}

export interface Converter {
  (text: string): string;
  /** Number of dictionary entries in use. */
  size: number;
}

/**
 * Builds a converter. Later lists win over earlier ones for the same phrase (built-in < global
 * < book). An empty replacement keeps the phrase as is (to switch off a built-in entry).
 */
export function buildConverter(...lists: (readonly DictEntry[])[]): Converter {
  const map = new Map<string, string>();
  for (const list of lists) for (const [from, to] of list) map.set(from.normalize('NFC').toLowerCase(), to);
  for (const [k, v] of [...map]) if (!v) map.delete(k);
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  const re = keys.length ? new RegExp(`(^|[^${WORD}])(${keys.map((k) => escape(k).replace(/ +/g, '\\s+')).join('|')})(?![${WORD}])`, 'gi') : null;
  const ORDER = orderRules();
  const convert = ((text: string) => {
    if (!text) return text;
    let s = text.normalize('NFC');
    for (const [rule, rep] of ORDER) s = s.replace(rule, rep as never);
    if (re) {
      s = s.replace(re, (_m, pre: string, word: string) => {
        const to = map.get(word.toLowerCase().replace(/\s+/g, ' '));
        return pre + (to === undefined ? word : keepCase(word, to));
      });
    }
    for (const [rule, rep] of RULES) s = s.replace(rule, rep as never);
    return s;
  }) as Converter;
  convert.size = map.size;
  return convert;
}
