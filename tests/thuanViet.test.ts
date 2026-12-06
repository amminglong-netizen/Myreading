import { BUILTIN_DICT, buildConverter, parseDict } from '../src/core/text/thuanViet';

const conv = buildConverter(BUILTIN_DICT);

describe('Thuần Việt converter', () => {
  it('replaces common convert phrases, keeping capitals', () => {
    expect(conv('Nữ nhân kia nhìn thoáng qua hắn, kỳ thật trong lòng có chút khẩn trương.')).toBe(
      'Phụ nữ kia liếc nhìn hắn, thật ra trong lòng có chút căng thẳng.',
    );
    expect(conv('NỮ NHÂN')).toBe('PHỤ NỮ');
    expect(conv('Phụ thân, mẫu thân, ta đã trở về!')).toBe('Cha, mẹ, ta đã trở về!');
  });
  it('longest phrase wins and only whole words are replaced', () => {
    expect(conv('tiểu hài tử và hài tử')).toBe('đứa trẻ và đứa trẻ');
    expect(conv('đông tây nam bắc, mua chút đông tây')).toBe('đông tây nam bắc, mua chút đồ');
    // "lão bản nương" (bà chủ) before "lão bản" (ông chủ); no match inside other words
    expect(conv('Lão bản nương gọi lão bản.')).toBe('Bà chủ gọi ông chủ.');
    expect(conv('trượng phuxyz')).toBe('trượng phuxyz');
  });
  it('fixes "đạo:" (said), "phi thường + adjective" and interjections', () => {
    expect(conv('Lâm Nghiên đạo: “Đi thôi.”')).toBe('Lâm Nghiên nói: “Đi thôi.”');
    expect(conv('Hắn cười đạo, “Được.”')).toBe('Hắn cười, “Được.”');
    expect(conv('Hắn phi thường mạnh. Sức mạnh phi thường.')).toBe('Hắn vô cùng mạnh. Sức mạnh phi thường.');
    expect(conv('“Ân, ta biết.” Ngô. Nga! Uy, ngươi!')).toBe('“Ừ, ta biết.” Ừm. Ồ! Này, ngươi!');
    expect(conv('Đạo lý này ai cũng hiểu, Đạo giáo cũng vậy.')).toBe('Đạo lý này ai cũng hiểu, Đạo giáo cũng vậy.');
  });
  it('user lists override built-ins; an empty value switches an entry off', () => {
    const user = parseDict('# tên riêng\nLâm Phàm = Lâm Phạm\nlão bà → bà lão\nphụ thân =\n  sai dòng  ');
    expect(user).toEqual([
      ['Lâm Phàm', 'Lâm Phạm'],
      ['lão bà', 'bà lão'],
      ['phụ thân', ''],
    ]);
    const c = buildConverter(BUILTIN_DICT, user);
    expect(c('Lâm Phàm gặp lão bà và phụ thân.')).toBe('Lâm Phạm gặp bà lão và phụ thân.');
    expect(c.size).toBe(BUILTIN_DICT.length - 1 + 1);
  });
  it('handles decomposed Unicode and line breaks inside a phrase', () => {
    expect(conv('n\u01b0\u0303 nh\u00e2n')).toBe('phụ nữ');
    expect(conv('nữ\nnhân')).toBe('phụ nữ');
  });
  it('is fast enough for a whole chapter', () => {
    const text = 'Nữ nhân kia nhìn thoáng qua hắn, kỳ thật trong lòng có chút khẩn trương. '.repeat(400);
    const t = Date.now();
    conv(text);
    expect(Date.now() - t).toBeLessThan(200);
  });
});
