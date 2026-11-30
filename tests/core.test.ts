import JSZip from 'jszip';
import { parseHeading } from '../src/core/chapters/patterns';
import { parseChineseNumber, parseNumberToken, parseRoman, parseVietnameseNumber } from '../src/core/chapters/numbers';
import { detectChapters } from '../src/core/chapters/detect';
import { applyRemap, mergeChapters, splitChapter } from '../src/core/chapters/operations';
import { assembleParagraphs, isPageNumberLine, joinFragments, stripHeadersFooters } from '../src/core/text/cleanup';
import { foldForSearch, looksLikeLegacyVietnameseEncoding, normalizeText } from '../src/core/text/unicode';
import { decodeText } from '../src/core/formats/decode';
import { txtToParagraphs, extractTxt } from '../src/core/formats/txt';
import { htmlToParagraphs } from '../src/core/formats/html';
import { extractEpub } from '../src/core/formats/epub';
import { extractDocx } from '../src/core/formats/docx';
import { base64ToBytes, bytesToBase64 } from '../src/core/base64';
import { buildPageLines, type RawRun } from '../src/core/pdf/layout';
import type { PageText, Paragraph } from '../src/core/types';

const P = (text: string, extra: Partial<Paragraph> = {}): Paragraph => ({ text, standalone: text.length < 80, ...extra });
const body = (n: number, tag: string) =>
  Array.from({ length: n }, (_, i) => P(`Đoạn văn số ${i + 1} của ${tag}, kể về những ngày tháng đã qua trên núi cao và thung lũng xa xôi.`, { standalone: false }));

describe('numbers', () => {
  it.each([
    ['12', 12], ['001', 1], ['１２', 12], ['IV', 4], ['xii', 12], ['一百二十三', 123], ['十', 10], ['两千零五', 2005],
    ['mười hai', 12], ['hai mươi mốt', 21], ['một trăm lẻ năm', 105], ['thứ nhất', 1], ['twenty-one', 21],
  ])('parses %s → %d', (token, n) => {
    expect(parseNumberToken(token)).toBe(n);
  });
  it('rejects non-canonical roman numerals and junk', () => {
    expect(parseRoman('iiii')).toBeNull();
    expect(parseChineseNumber('abc')).toBeNull();
    expect(parseVietnameseNumber('con mèo')).toBeNull();
  });
});

describe('heading patterns', () => {
  it.each([
    ['Chương 1', 1, null, null],
    ['Chương 001: Khởi đầu', 1, 'Khởi đầu', null],
    ['CHƯƠNG 12 - TIÊN LỘ', 12, 'TIÊN LỘ', null],
    ['Chapter 1', 1, null, null],
    ['Chapter IV: Dawn', 4, 'Dawn', null],
    ['第001章', 1, null, null],
    ['第一百二十章 风起云涌', 120, '风起云涌', null],
    ['Quyển 1 – Chương 1', 1, null, 'Quyển 1'],
    ['Quyển 2 - Chương 15: Mưa', 15, 'Mưa', 'Quyển 2'],
    ['Hồi 1', 1, null, null],
    ['Hồi thứ nhất', 1, null, null],
    ['Chương 1: Tiên Lộ', 1, 'Tiên Lộ', null],
    ['Chương mười hai', 12, null, null],
  ])('%s', (text, number, name, volume) => {
    const h = parseHeading(text);
    expect(h).not.toBeNull();
    expect(h!.kind).toBe('chapter');
    expect(h!.number).toBe(number);
    expect(h!.name).toBe(name);
    expect(h!.volume).toBe(volume);
  });
  it('recognises volumes and special sections', () => {
    expect(parseHeading('Quyển 3')?.kind).toBe('volume');
    expect(parseHeading('第二卷')?.kind).toBe('volume');
    expect(parseHeading('Lời mở đầu')?.kind).toBe('special');
    expect(parseHeading('Ngoại truyện 2')?.kind).toBe('special');
    expect(parseHeading('Prologue')?.kind).toBe('special');
  });
  it('does not treat prose as a heading', () => {
    expect(parseHeading('Chương này kể về một thiếu niên đi tìm kiếm sư phụ của mình.')).toBeNull();
    expect(parseHeading('Chapter one was long,')).toBeNull();
    expect(parseHeading('Hồi ấy hắn còn nhỏ')).toBeNull();
    expect(parseHeading('Chương 3 kể rằng ' + 'rất nhiều chữ '.repeat(20))).toBeNull();
  });
});

describe('chapter detection', () => {
  it('splits at headings, keeps front matter, merges a name line', () => {
    const paras = [
      P('Lời giới thiệu ngắn về bộ truyện, tác giả và bối cảnh của câu chuyện dài này.', { standalone: false }),
      P('CHƯƠNG 1'),
      P('TIÊN LỘ'),
      ...body(3, 'c1'),
      P('Chương 2: Gió Núi'),
      ...body(2, 'c2'),
    ];
    const { chapters } = detectChapters(paras);
    expect(chapters.map((c) => c.title)).toEqual(['Mở đầu', 'CHƯƠNG 1: TIÊN LỘ', 'Chương 2: Gió Núi']);
    expect(chapters[1].paragraphs).toHaveLength(3);
    expect(chapters[1].name).toBe('TIÊN LỘ');
  });

  it('applies volume labels and drops a duplicate running heading', () => {
    const paras = [
      P('Quyển 1'),
      P('Chương 1'),
      ...body(2, 'a'),
      P('Chương 1'), // running header duplicated right after a page break
      ...body(2, 'b'),
      P('Chương 2'),
      ...body(2, 'c'),
    ];
    const { chapters } = detectChapters(paras);
    expect(chapters[0].title).toBe('Quyển 1 – Chương 1');
    expect(chapters[0].volume).toBe('Quyển 1');
    expect(chapters[1].volume).toBe('Quyển 1');
  });

  it('warns about gaps in numbering', () => {
    const paras = [P('Chương 1'), ...body(2, 'a'), P('Chương 2'), ...body(2, 'b'), P('Chương 5'), ...body(2, 'c')];
    const { warnings } = detectChapters(paras);
    expect(warnings.some((w) => w.code === 'number-gap')).toBe(true);
  });

  it('uses bare increasing numbers as a fallback', () => {
    const paras = [P('1'), ...body(3, 'a'), P('2'), ...body(3, 'b'), P('3'), ...body(3, 'c')];
    const { chapters } = detectChapters(paras);
    expect(chapters.map((c) => c.title)).toEqual(['Chương 1', 'Chương 2', 'Chương 3']);
  });

  it('puts a short document without headings into one chapter', () => {
    const { chapters, warnings } = detectChapters(body(5, 'x'));
    expect(chapters).toHaveLength(1);
    expect(chapters[0].paragraphs).toHaveLength(5);
    expect(warnings[0].code).toBe('no-headings');
  });

  it('uses explicit source headings (EPUB/DOCX) when no pattern exists', () => {
    const paras = [P('Mùa xuân', { heading: true }), ...body(2, 'a'), P('Mùa hạ', { heading: true }), ...body(2, 'b')];
    const { chapters } = detectChapters(paras);
    expect(chapters.map((c) => c.title)).toEqual(['Mùa xuân', 'Mùa hạ']);
  });
});

describe('chapter editing operations', () => {
  const a = { id: 'a', title: 'Chương 1', number: 1, name: null, volume: null, paragraphs: ['x', 'y'] };
  const b = { id: 'b', title: 'Chương 2', number: 2, name: null, volume: null, paragraphs: ['z'] };
  it('merges without losing the heading text and remaps positions', () => {
    const { merged, remap } = mergeChapters(a, b);
    expect(merged.paragraphs).toEqual(['x', 'y', 'Chương 2', 'z']);
    expect(applyRemap({ chapterId: 'b', paragraph: 0, offset: 3 }, remap)).toEqual({ chapterId: 'a', paragraph: 3, offset: 3 });
    expect(applyRemap({ chapterId: 'b', paragraph: -1, offset: 0 }, remap)).toEqual({ chapterId: 'a', paragraph: 2, offset: 0 });
  });
  it('splits using a short paragraph as the new title', () => {
    const c = { ...a, paragraphs: ['p0', 'p1', 'Chương 2', 'p3'] };
    const { first, second, remap } = splitChapter(c, 2, 'n');
    expect(first.paragraphs).toEqual(['p0', 'p1']);
    expect(second.title).toBe('Chương 2');
    expect(second.paragraphs).toEqual(['p3']);
    expect(applyRemap({ chapterId: 'a', paragraph: 3, offset: 1 }, remap)).toEqual({ chapterId: 'n', paragraph: 0, offset: 1 });
    expect(applyRemap({ chapterId: 'a', paragraph: 1, offset: 1 }, remap)).toEqual({ chapterId: 'a', paragraph: 1, offset: 1 });
  });
  it('refuses to split at the edges', () => {
    expect(() => splitChapter(a, 0, 'n')).toThrow();
  });
});

describe('text cleanup', () => {
  it('normalises decomposed Vietnamese to NFC and removes junk', () => {
    const decomposed = 'Tiếng Việt­ ﬁle';
    expect(normalizeText(decomposed)).toBe('Tiếng Việt file');
    expect(normalizeText('a ́b')).toBe('áb');
  });
  it('folds diacritics for search', () => {
    expect(foldForSearch('Tiên Lộ Đường')).toBe('tien lo duong');
  });
  it('detects page number lines', () => {
    for (const t of ['12', '- 12 -', 'Trang 5', 'Page 7 of 300', 'xii']) expect(isPageNumberLine(t)).toBe(true);
    expect(isPageNumberLine('Chương 12')).toBe(false);
  });
  it('joins hyphenated words and CJK without spaces', () => {
    expect(joinFragments('an extraordi-', 'nary day')).toBe('an extraordinary day');
    expect(joinFragments('một hai -', 'ba')).toBe('một hai - ba');
    expect(joinFragments('他说', '你好')).toBe('他说你好');
  });
  it('removes running headers but keeps the first real chapter heading', () => {
    const pages: PageText[] = Array.from({ length: 6 }, (_, i) => ({
      page: i + 1,
      source: 'text' as const,
      lines: [
        { text: i < 3 ? 'Chương 1: Mở màn' : 'Chương 2: Hạ màn' },
        { text: 'Tên Sách Hay' },
        { text: `Nội dung trang ${i + 1} rất dài để không bị coi là tiêu đề, tiếp tục câu chuyện.` },
        { text: `${i + 1}` },
      ],
    }));
    const out = stripHeadersFooters(pages);
    const texts = out.flatMap((p) => p.lines.map((l) => l.text));
    expect(texts.filter((t) => t === 'Chương 1: Mở màn')).toHaveLength(1);
    expect(texts.filter((t) => t === 'Chương 2: Hạ màn')).toHaveLength(1);
    expect(texts).not.toContain('Tên Sách Hay');
    expect(texts.some((t) => /^\d+$/.test(t))).toBe(false);
  });
  it('assembles hard-wrapped plain text (no geometry) into paragraphs', () => {
    const line = 'x'.repeat(70);
    const pages: PageText[] = [
      { page: 1, source: 'text', lines: [{ text: line }, { text: line }, { text: 'kết thúc.' }, { text: line }, { text: 'hết.' }] },
    ];
    const paras = assembleParagraphs(pages);
    expect(paras).toHaveLength(2);
  });
  it('detects legacy TCVN3 garbage', () => {
    const garbage = 'Ch­¬ng mét: ng¸y x·a cã mét ng­êi '.repeat(20);
    expect(looksLikeLegacyVietnameseEncoding(garbage)).toBe(true);
    expect(looksLikeLegacyVietnameseEncoding('Chương một: ngày xưa có một người '.repeat(20))).toBe(false);
  });
});

describe('layout', () => {
  it('inserts spaces between separated runs and keeps reading order', () => {
    const runs: RawRun[] = [
      ['Xin', 50, 100, 18, 10, 0],
      ['chào', 72, 100, 25, 10, 0],
      ['dòng', 50, 115, 25, 10, 0],
      ['hai', 80, 115, 15, 10, 0],
    ];
    const lines = buildPageLines({ page: 1, width: 400, height: 600, runs });
    expect(lines.map((l) => l.text)).toEqual(['Xin chào', 'dòng hai']);
  });
});

describe('formats', () => {
  it('decodes UTF-8 (with BOM), UTF-16 and falls back to cp1252 with a warning', () => {
    const utf8 = Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from('Tiếng Việt', 'utf8')]);
    expect(decodeText(utf8)).toMatchObject({ text: 'Tiếng Việt', encoding: 'utf-8', lossy: false });
    const utf16 = Uint8Array.from([0xff, 0xfe, ...Buffer.from('Xin chào', 'utf16le')]);
    expect(decodeText(utf16).text).toBe('Xin chào');
    expect(decodeText(Uint8Array.from([0x43, 0x68, 0xb8, 0x6f])).lossy).toBe(true);
    expect(extractTxt(Uint8Array.from([0x43, 0xb8]), 'a.txt').warnings).toHaveLength(1);
  });
  it('parses TXT with one paragraph per line and headings', () => {
    const long = 'Đây là một đoạn văn rất dài '.repeat(8);
    const text = `Chương 1: Mở đầu\n${long}\n${long}\nChương 2: Tiếp\n${long}`;
    const paras = txtToParagraphs(text);
    const { chapters } = detectChapters(paras);
    expect(chapters.map((c) => c.title)).toEqual(['Chương 1: Mở đầu', 'Chương 2: Tiếp']);
    expect(chapters[0].paragraphs).toHaveLength(2);
  });
  it('parses TXT with blank-line separated, hard-wrapped paragraphs', () => {
    const text = 'Chương 1\n\nDòng một của đoạn\nvăn được ngắt cứng.\n\nĐoạn hai ngắn.\n\nChương 2\n\nNội dung.';
    const paras = txtToParagraphs(text);
    expect(paras.map((p) => p.text)).toEqual(['Chương 1', 'Dòng một của đoạn văn được ngắt cứng.', 'Đoạn hai ngắn.', 'Chương 2', 'Nội dung.']);
  });
  it('converts HTML to paragraphs with entities, headings and anchors', () => {
    const html =
      '<html><head><title>T</title><style>p{}</style></head><body><h1 id="c1">Chương&nbsp;1</h1><p>A &amp; B&#8230;</p><p id="x">C<br/>D</p><script>x</script></body></html>';
    const r = htmlToParagraphs(html, new Set(['c1', 'x']));
    expect(r.title).toBe('T');
    expect(r.paragraphs.map((p) => p.text)).toEqual(['Chương 1', 'A & B…', 'C', 'D']);
    expect(r.paragraphs[0].heading).toBe(true);
    expect(r.anchors.get('c1')).toBe(0);
    expect(r.anchors.get('x')).toBe(2);
  });

  it('extracts an EPUB with NCX table of contents and fragment anchors', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    zip.file(
      'OEBPS/content.opf',
      `<package><metadata><dc:title>Truyện Thử</dc:title><dc:creator>Tác Giả A</dc:creator></metadata>
       <manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
       <item id="t1" href="text/part1.xhtml" media-type="application/xhtml+xml"/>
       <item id="t2" href="text/part2.xhtml" media-type="application/xhtml+xml"/></manifest>
       <spine toc="ncx"><itemref idref="t1"/><itemref idref="t2"/></spine></package>`,
    );
    zip.file(
      'OEBPS/toc.ncx',
      `<ncx><navMap>
        <navPoint id="n1"><navLabel><text>Khởi đầu</text></navLabel><content src="text/part1.xhtml"/></navPoint>
        <navPoint id="n2"><navLabel><text>Gặp gỡ</text></navLabel><content src="text/part1.xhtml#s2"/></navPoint>
        <navPoint id="n3"><navLabel><text>Chia ly</text></navLabel><content src="text/part2.xhtml"/></navPoint>
      </navMap></ncx>`,
    );
    zip.file('OEBPS/text/part1.xhtml', '<html><body><h2>Khởi đầu</h2><p>Một.</p><p>Hai.</p><h2 id="s2">Gặp gỡ</h2><p>Ba.</p></body></html>');
    zip.file('OEBPS/text/part2.xhtml', '<html><body><h2>Chia ly</h2><p>Bốn.</p></body></html>');
    const data = await zip.generateAsync({ type: 'uint8array' });
    const doc = await extractEpub(data);
    expect(doc.title).toBe('Truyện Thử');
    expect(doc.author).toBe('Tác Giả A');
    const { chapters } = detectChapters(doc.paragraphs, { outline: doc.outline });
    expect(chapters.map((c) => c.title)).toEqual(['Khởi đầu', 'Gặp gỡ', 'Chia ly']);
    expect(chapters.map((c) => c.paragraphs)).toEqual([['Một.', 'Hai.'], ['Ba.'], ['Bốn.']]);
  });

  it('extracts DOCX paragraphs and heading styles', async () => {
    const zip = new JSZip();
    const p = (t: string, style?: string) =>
      `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
    zip.file(
      'word/document.xml',
      `<w:document><w:body>${p('Phần một', 'Heading1')}${p('Nội dung &amp; chi tiết.')}${p('Phần hai', 'Heading1')}${p('Kết.')}</w:body></w:document>`,
    );
    zip.file('docProps/core.xml', '<cp:coreProperties><dc:title>Sách DOCX</dc:title><dc:creator>B</dc:creator></cp:coreProperties>');
    const doc = await extractDocx(await zip.generateAsync({ type: 'uint8array' }));
    expect(doc.title).toBe('Sách DOCX');
    const { chapters } = detectChapters(doc.paragraphs);
    expect(chapters.map((c) => c.title)).toEqual(['Phần một', 'Phần hai']);
    expect(chapters[0].paragraphs).toEqual(['Nội dung & chi tiết.']);
  });

  it('rejects corrupt archives with a clear message', async () => {
    await expect(extractEpub(Uint8Array.from([1, 2, 3]))).rejects.toThrow(/EPUB/);
    await expect(extractDocx(Uint8Array.from([1, 2, 3]))).rejects.toThrow(/DOCX/);
  });
});

describe('base64', () => {
  it('round-trips arbitrary bytes and matches Node', () => {
    for (const len of [0, 1, 2, 3, 4, 5, 1000, 65537]) {
      const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + len) & 255);
      const b64 = bytesToBase64(bytes);
      expect(b64).toBe(Buffer.from(bytes).toString('base64'));
      expect(Array.from(base64ToBytes(b64))).toEqual(Array.from(bytes));
    }
  });
});
