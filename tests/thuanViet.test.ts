/** Thuần Việt conversion engine: matching priority, context, styles, punctuation, case. */
import builtinFile from '../data/dictionaries/builtin-vi.json';
import { buildEngine, convertChapterAsync, locate, tokenize } from '../src/core/dict/engine';
import type { ConvertStyle, DictEntry, LayeredEntry } from '../src/core/dict/types';

const BUILTIN: LayeredEntry[] = (builtinFile as { dictionary: DictEntry[] }).dictionary.map((e) => ({ ...e, layer: 'builtin', pack: 'builtin' }));
const user = (e: Partial<DictEntry> & { source: string; target: string }): LayeredEntry => ({ id: `u-${e.source}-${e.target}`, category: 'vietphrase', layer: 'user', pack: 'user', ...e });
const imp = (e: Partial<DictEntry> & { source: string; target: string }, order = 1): LayeredEntry => ({ id: `i-${e.source}`, category: 'vietphrase', layer: 'import', pack: 'p', packOrder: order, ...e });
const engine = (style: ConvertStyle = 'natural', extra: LayeredEntry[] = [], genres: string[] = [], bookId?: string) => buildEngine([...BUILTIN, ...extra], { style, genres, bookId });

describe('built-in dictionary', () => {
  it('is a real dictionary, not a handful of words', () => {
    expect(BUILTIN.length).toBeGreaterThan(700);
    const cats = new Set(BUILTIN.map((e) => e.category));
    for (const c of ['grammar', 'vietphrase', 'hanviet', 'expression', 'idiom', 'context']) expect(cats.has(c as never)).toBe(true);
    expect(new Set(BUILTIN.map((e) => e.id)).size).toBe(BUILTIN.length);
  });

  it('converts the examples from the brief', () => {
    const e = engine();
    expect(e('Hắn không khỏi cảm thấy có chút bất đắc dĩ.')).toBe('Hắn đành chịu, không biết phải làm sao.');
    expect(e('Thực lực của hắn đã đạt đến một cảnh giới cực kỳ khủng bố.')).toBe('Sức mạnh của hắn đã đạt đến mức vô cùng đáng sợ.');
  });

  it('keeps forms of address (ta, ngươi, hắn, nàng)', () => {
    expect(engine()('Ta nói với ngươi, hắn và nàng đều biết.')).toBe('Ta nói với ngươi, hắn và nàng đều biết.');
  });
});

describe('matching priority', () => {
  it('longest phrase wins over shorter words', () => {
    const e = engine();
    expect(e('tiểu hài tử và hài tử')).toBe('đứa trẻ và đứa trẻ');
    expect(e('Lão bản nương gọi lão bản.')).toBe('Bà chủ gọi ông chủ.');
    expect(e('đông tây nam bắc, mua chút đông tây')).toBe('đông tây nam bắc, mua chút đồ');
    const custom = buildEngine([user({ source: 'a b', target: 'X' }), user({ source: 'a b c', target: 'Y' }), user({ source: 'b c', target: 'Z' })], { style: 'natural' });
    expect(custom('a b c, a b, b c')).toBe('Y, X, Z');
  });

  it('never replaces inside a word or across punctuation', () => {
    const e = engine();
    expect(e('trượng phuxyz')).toBe('trượng phuxyz');
    expect(e('Lão, bản nương')).toBe('Lão, bản nương');
    expect(e('phụ thân.mẫu thân')).toBe('cha.mẹ');
  });

  it('user entries override imports, imports override built-in', () => {
    expect(engine('natural', [imp({ source: 'phụ thân', target: 'bố' })])('Phụ thân')).toBe('Bố');
    expect(engine('natural', [imp({ source: 'phụ thân', target: 'bố' }), user({ source: 'phụ thân', target: 'thầy u' })])('phụ thân')).toBe('thầy u');
    // later imported pack wins over an earlier one
    expect(engine('natural', [imp({ source: 'phụ thân', target: 'bố' }, 1), imp({ source: 'phụ thân', target: 'ba' }, 2)])('phụ thân')).toBe('ba');
    // an empty translation keeps the phrase (and protects it from shorter entries)
    expect(engine('natural', [user({ source: 'lão bà', target: '' })])('lão bà')).toBe('lão bà');
  });

  it('disabled entries are skipped; preferred wins between same-layer entries', () => {
    expect(engine('natural', [user({ source: 'thủ cơ', target: 'dế', enabled: false })])('thủ cơ')).toBe('điện thoại');
    const e = buildEngine([user({ source: 'x', target: 'one' }), user({ source: 'x', target: 'two', preferred: true })], { style: 'natural' });
    expect(e('x')).toBe('two');
  });

  it('wildcards: "*" any word, "{số}" a number, $1 in the translation', () => {
    const e = engine();
    expect(e('Hắn một bên cười một bên nói.')).toBe('Hắn vừa cười vừa nói.');
    expect(e('một chút cũng không sợ')).toBe('không sợ chút nào');
    expect(e('Đi mười công lý, chạy 5 mễ.')).toBe('Đi mười cây số, chạy 5 mét.');
    expect(e('đòi công lý')).toBe('đòi công lý');
  });
});

describe('context', () => {
  it('before / after / notBefore / notAfter', () => {
    const e = engine();
    expect(e('Phần tử khủng bố tấn công, cảnh tượng thật khủng bố.')).toBe('Phần tử khủng bố tấn công, cảnh tượng thật đáng sợ.');
    expect(e('Huyệt thái dương đau, thái dương mọc.')).toBe('Huyệt thái dương đau, mặt trời mọc.');
    expect(e('Con tinh tinh nhìn tinh tinh.')).toBe('Con tinh tinh nhìn ngôi sao.');
    expect(e('Một lão bà đi qua, lão bà của hắn cười.')).toBe('Một lão bà đi qua, vợ của hắn cười.');
  });

  it('sentence conditions', () => {
    const e = buildEngine([user({ source: 'thanh', target: 'thanh kiếm', context: { sentence: ['rút'] } })], { style: 'natural' });
    expect(e('Hắn rút thanh ra. Thanh niên đi.')).toBe('Hắn rút thanh kiếm ra. Thanh niên đi.');
  });

  it('a contextual entry beats a generic one when its condition holds; else the generic one is used', () => {
    const e = buildEngine(
      [user({ source: 'tin tức', target: 'tin nhắn', context: { before: ['gửi'] } }), user({ source: 'tin tức', target: 'thời sự' })],
      { style: 'natural' },
    );
    expect(e('gửi tin tức; xem tin tức')).toBe('gửi tin nhắn; xem thời sự');
  });

  it('genre-bound and book-bound entries', () => {
    expect(engine('natural', [], [])('tửu điếm')).toBe('tửu điếm');
    expect(engine('natural', [], ['do-thi'])('tửu điếm')).toBe('khách sạn');
    const book = user({ source: 'Lâm Phàm', target: 'Lâm Phạm', category: 'name', context: { books: ['b1'] } });
    expect(engine('natural', [book], [], 'b1')('Lâm Phàm')).toBe('Lâm Phạm');
    expect(engine('natural', [book], [], 'b2')('Lâm Phàm')).toBe('Lâm Phàm');
  });
});

describe('styles', () => {
  const s = 'Phụ thân nhịn không được cười, kỳ thật tâm hoa nộ phóng.';
  it('natural rewrites the most, keep keeps Hán Việt and idioms, literal only fixes grammar', () => {
    expect(engine('natural')(s)).toBe('Cha không nhịn được cười, thật ra mừng như mở cờ trong bụng.');
    expect(engine('keep')(s)).toBe('Phụ thân không nhịn được cười, thật ra tâm hoa nộ phóng.');
    expect(engine('literal')(s)).toBe('Phụ thân không nhịn được cười, kỳ thật tâm hoa nộ phóng.');
  });
  it('flex: Hán Việt replacements only for modern genres', () => {
    expect(engine('flex', [], ['tu-tien'])('phụ thân')).toBe('phụ thân');
    expect(engine('flex', [], ['do-thi'])('phụ thân')).toBe('cha');
  });
  it("the reader's own names apply in every style", () => {
    const name = user({ source: 'Lâm Phàm', target: 'Lâm Phạm', category: 'name' });
    expect(engine('literal', [name])('Lâm Phàm')).toBe('Lâm Phạm');
  });
});

describe('text handling', () => {
  it('keeps punctuation, quotes, spacing and capitals', () => {
    const e = engine();
    expect(e('“Phụ thân!” — nàng gọi…  (mẫu thân)')).toBe('“Cha!” — nàng gọi…  (mẹ)');
    expect(e('NỮ NHÂN')).toBe('PHỤ NỮ');
    expect(e('Nữ nhân')).toBe('Phụ nữ');
  });

  it('built-in patterns: 的 word order, measure words, "đạo:", interjections', () => {
    const e = engine();
    expect(e('Hắn đích kiếm rơi.')).toBe('Thanh kiếm của hắn rơi.');
    expect(e('Một đạo cửa mở ra.')).toBe('Một cánh cửa mở ra.');
    expect(e('Lâm Nghiên đạo: “Đi thôi.”')).toBe('Lâm Nghiên nói: “Đi thôi.”');
    expect(e('“Ân, ta biết.” Hảo! Ngọa tào, ngươi!')).toBe('“Ừ, ta biết.” Được! Trời đất, ngươi!');
    expect(e('Đạo lý này ai cũng hiểu.')).toBe('Đạo lý này ai cũng hiểu.');
  });

  it('handles Unicode in both NFC and NFD form', () => {
    expect(engine()('phụ thân'.normalize('NFD'))).toBe('cha');
  });

  it('tokenizes Vietnamese syllables and CJK characters', () => {
    expect(tokenize('Hắn, 修为 cao').map((t) => t.k)).toEqual(['hắn', '修', '为', 'cao']);
    const e = buildEngine([imp({ source: '修为', target: 'tu vi' })], { style: 'natural' });
    expect(e('他的修为很高')).toBe('他的tu vi很高');
  });
});

describe('selection mapping and chunked conversion', () => {
  it('maps a selection in the converted text back to the convert wording', () => {
    const e = engine();
    const conv = e.convertWithSegments('Thực lực của hắn rất cường đại.');
    expect(conv.text).toBe('Sức mạnh của hắn rất mạnh mẽ.');
    const at = conv.text.indexOf('mạnh mẽ');
    expect(locate(conv, at, at + 4)).toMatchObject({ source: 'cường đại', shown: 'mạnh mẽ' });
    expect(locate(conv, conv.text.indexOf('của'), conv.text.indexOf('của') + 3)).toMatchObject({ source: 'của', shown: 'của' });
  });

  it('converts a large chapter in steps without changing the original', async () => {
    const e = engine();
    const paragraphs = Array.from({ length: 2000 }, (_, i) => `Đoạn ${i}: phụ thân nhịn không được cười.`);
    const copy = [...paragraphs];
    const out = await convertChapterAsync(e, { title: 'Chương 1: Phụ thân', paragraphs });
    expect(out.title).toBe('Chương 1: Cha');
    expect(out.paragraphs[1999]).toBe('Đoạn 1999: cha không nhịn được cười.');
    expect(paragraphs).toEqual(copy);
  });
});
