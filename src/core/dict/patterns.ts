/**
 * Built-in sentence patterns: convert grammar that a word list can't fix (word order of 的,
 * Chinese measure words, "X đạo:", interjections). They run before the dictionary, on the convert
 * text, so dictionary entries still see convert wording.
 */

/**
 * Chinese measure words left in convert ("đạo", "bả", "trương"…) → the Vietnamese classifier that
 * goes with the noun. Only listed nouns are changed.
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
  'điện thoại': 'chiếc điện thoại',
  'thủ cơ': 'chiếc điện thoại',
  'lệnh bài': 'tấm lệnh bài',
  'ngọc bội': 'miếng ngọc bội',
  'đan dược': 'viên đan dược',
  'linh thạch': 'viên linh thạch',
  'quyền': 'cú đấm',
  'chưởng': 'chưởng',
  'ánh sáng': 'luồng ánh sáng',
  'hào quang': 'luồng hào quang',
  'khí tức': 'luồng khí tức',
  'lực lượng': 'luồng sức mạnh',
};

// Letters/digits incl. Vietnamese (no \p{L}: keep it portable across JS engines).
export const WORD = 'A-Za-z0-9À-ɏḀ-ỿ';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function cap(word: string, like: string): string {
  return like.charAt(0) !== like.charAt(0).toLowerCase() ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

const PRONOUNS = 'hắn|nàng|ta|ngươi|y|nó|chúng ta|bọn họ|bọn hắn|các ngươi|họ|lão|ông ta|bà ta|cô ta|anh ta';
const MEASURE = 'đạo|bả|trương|khỏa|cỗ|tòa|tọa|gian|kiện|chích|đầu|phiến|tôn|cái|cây|thanh|chiếc|con|mai|cá';
const NUM = 'một|hai|ba|bốn|năm|mấy|vài|mỗi|Một|Hai|Ba|Mấy|Vài|Mỗi';

type Rule = [RegExp, string | ((...m: string[]) => string)];

let cachedGrammar: Rule[] | null = null;

/** Word-order and measure-word rules (all styles). */
function grammarRules(): Rule[] {
  if (cachedGrammar) return cachedGrammar;
  const nouns = Object.keys(CLASSIFIERS).sort((a, b) => b.length - a.length).map(escape).join('|');
  cachedGrammar = [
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
      new RegExp(`(^|[^${WORD}])(${NUM}) (?:${MEASURE}) (${nouns})(?![${WORD}])`, 'g'),
      (_m, pre, num, noun) => `${pre}${num} ${CLASSIFIERS[noun.toLowerCase()]}`,
    ],
    // 道 "said": "Lâm Nghiên đạo:" → "Lâm Nghiên nói:", "cười đạo," → "cười nói,"
    [new RegExp(`(^|[^${WORD}])(nói|hỏi|cười|quát|thét|kêu|hô|than|trả lời|lạnh lùng|cười lạnh) đạo(?=\\s*[:,“"])`, 'gi'), '$1$2'],
    [/ đạo(\s*:)/g, ' nói$1'],
  ];
  return cachedGrammar;
}

const INTERJECTIONS: Record<string, string> = { Ân: 'Ừ', Ngô: 'Ừm', Nga: 'Ồ', Uy: 'Này', Hảo: 'Được', Di: 'Ơ', Ách: 'Ờ' };
const EXCLAIM: Record<string, string> = { 'Ta đi': 'Trời ạ', 'Ta dựa': 'Trời ạ', 'Ta sát': 'Trời đất', 'Ngọa tào': 'Trời đất', 'Đáng chết': 'Chết tiệt' };

/** Rewording rules that are a matter of style (not used by the 'literal' style). */
const STYLE_RULES: Rule[] = [
  // 非常 before an adjective: "phi thường mạnh" → "vô cùng mạnh" (keeps "sức mạnh phi thường").
  [new RegExp(`(^|[^${WORD}])(P|p)hi thường(?= [${WORD}])`, 'g'), (_m, pre, p) => `${pre}${p === 'P' ? 'V' : 'v'}ô cùng`],
  // Interjections at the start of a sentence / quote: "Ân," → "Ừ,", "Hảo!" → "Được!"
  [
    new RegExp(`(^|[.!?…”"»]\\s+|[“"«]\\s*)(${Object.keys(INTERJECTIONS).join('|')})(?=\\s*[,.!?…])`, 'g'),
    (_m, pre, w) => `${pre}${INTERJECTIONS[w]}`,
  ],
  [
    new RegExp(`(^|[.!?…”"»]\\s+|[“"«]\\s*)(${Object.keys(EXCLAIM).join('|')})(?=\\s*[,!…])`, 'g'),
    (_m, pre, w) => `${pre}${EXCLAIM[w]}`,
  ],
];

/** Applies the built-in patterns. `withStyle` adds the rewording rules (not for 'literal'). */
export function applyPatterns(text: string, withStyle: boolean): string {
  let s = text;
  for (const [re, rep] of grammarRules()) s = s.replace(re, rep as never);
  if (withStyle) for (const [re, rep] of STYLE_RULES) s = s.replace(re, rep as never);
  return s;
}
