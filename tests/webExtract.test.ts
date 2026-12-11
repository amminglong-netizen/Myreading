import { chapterUrl, cleanStoryParagraphs, extractChapter, findNextUrl, innerHtmlAt, isSubstantial, normalizeUrl, parseChapterUrl, titleFromSlug } from '../src/core/web/extract';
import { decodeEntities } from '../src/core/formats/html';
import { buildPackage, newChapters, packageFileName, parsePackage } from '../src/core/web/package';

const para = (i: number) => `Đây là đoạn văn số ${i}, Phương Bình cùng Diêu Tuấn tụ hợp ở phía Đông khu căn cứ.`;

function page(content: string, opts: { title?: string; h1?: string } = {}) {
  return `<!DOCTYPE html><html><head><title>${opts.title ?? 'Chương 402: Dân quốc lão quái vật tính toán - Thần Bí Khôi Phục: Ta Không Làm Người - Mê Truyện Chữ'}</title>
  <meta property="og:title" content="Chương 402: Dân quốc lão quái vật tính toán - Thần Bí Khôi Phục: Ta Không Làm Người">
  <script>var ads = "<p>không phải truyện</p>";</script><style>.x{}</style></head>
  <body><nav><a href="/">Trang chủ</a> » <a href="/truyen/than-bi-khoi-phuc-ta-khong-lam-nguoi">Thần Bí Khôi Phục: Ta Không Làm Người</a></nav>
  <h1 class="title">${opts.h1 ?? 'Chương 402: Dân quốc lão quái vật tính toán.'}</h1>
  <div class="nav"><a href="/truyen/x/chuong-401">Chương trước</a><a href="/truyen/x/chuong-403">Chương sau</a></div>
  <div class="tools"><span>Cấu hình</span><span>Mục lục</span></div>
  ${content}
  <div class="nav"><a>Chương trước</a> <a>Chương sau</a></div><footer>Bản quyền © site</footer></body></html>`;
}

describe('chapter URLs', () => {
  it('parses metruyenchu-style chapter links and builds the next ones', () => {
    const u = parseChapterUrl('https://metruyenchu.co/truyen/than-bi-khoi-phuc-ta-khong-lam-nguoi/chuong-402');
    expect(u).toMatchObject({ number: 402, slug: 'than-bi-khoi-phuc-ta-khong-lam-nguoi' });
    expect(chapterUrl(u!.template, 403)).toBe('https://metruyenchu.co/truyen/than-bi-khoi-phuc-ta-khong-lam-nguoi/chuong-403');
    expect(u!.novelUrl).toBe('https://metruyenchu.co/truyen/than-bi-khoi-phuc-ta-khong-lam-nguoi');
  });
  it('handles other common patterns and missing protocol', () => {
    expect(chapterUrl(parseChapterUrl('truyenfull.vn/abc/chuong-12/')!.template, 13)).toBe('https://truyenfull.vn/abc/chuong-13/');
    expect(parseChapterUrl('https://site.com/book/chapter-7.html')!.number).toBe(7);
    expect(parseChapterUrl('https://site.com/truyen/abc')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
  });
  it('parses links whose last segment is only the chapter number', () => {
    const u = parseChapterUrl('https://metruyenyy.fun/m/truyen/mi-luc-thang-day-theo-cao-trung-bat-dau-thanh-nam-than/1');
    expect(u).toMatchObject({ number: 1, slug: 'mi-luc-thang-day-theo-cao-trung-bat-dau-thanh-nam-than', titled: false });
    expect(chapterUrl(u!.template, 2)).toBe('https://metruyenyy.fun/m/truyen/mi-luc-thang-day-theo-cao-trung-bat-dau-thanh-nam-than/2');
    expect(u!.novelUrl).toBe('https://metruyenyy.fun/m/truyen/mi-luc-thang-day-theo-cao-trung-bat-dau-thanh-nam-than');
    expect(parseChapterUrl('https://site.com/page/2')).toBeNull();
    expect(parseChapterUrl('https://site.com/2024/05')).toBeNull();
  });
  it('makes a readable fallback title from a slug', () => {
    expect(titleFromSlug('ta-khong-lam-nguoi')).toBe('Ta Khong Lam Nguoi');
  });
});

describe('chapter extraction', () => {
  it('reads paragraphs from a content container, ignoring navigation and scripts', () => {
    const html = page(`<div id="chapter-content">${[1, 2, 3].map((i) => `<p>${para(i)}</p>`).join('')}<p>“Đây là em họ của ta, Diêu Đồng.”</p></div>`);
    const c = extractChapter(html, { slug: 'than-bi-khoi-phuc-ta-khong-lam-nguoi' });
    expect(c.title).toBe('Chương 402: Dân quốc lão quái vật tính toán.');
    expect(c.number).toBe(402);
    expect(c.paragraphs).toEqual([para(1), para(2), para(3), '“Đây là em họ của ta, Diêu Đồng.”']);
    expect(c.novelTitle).toBe('Thần Bí Khôi Phục: Ta Không Làm Người');
  });
  it('splits <br>-separated text and decodes entities', () => {
    const html = page(`<div class="chapter-c">${para(1)}<br><br>${para(2)}&nbsp;&hellip;<br/>Hắn gật đầu &amp; đi.</div>`);
    const c = extractChapter(html);
    expect(c.paragraphs).toEqual([para(1), `${para(2)} …`, 'Hắn gật đầu & đi.']);
  });
  it('handles nested elements of the same tag inside the container', () => {
    const html = page(`<div class="content"><div class="ads">Quảng cáo</div>${[1, 2].map((i) => `<div>${para(i)}</div>`).join('')}</div><div>${'x'.repeat(10)}</div>`);
    const c = extractChapter(html);
    expect(c.paragraphs).toEqual([para(1), para(2)]); // the .ads block is a widget
  });
  it('falls back to the longest run of story text when no container is recognised', () => {
    const html = page(`<main><section>${[1, 2, 3, 4].map((i) => `<p>${para(i)}</p>`).join('')}</section></main>`);
    const c = extractChapter(html);
    expect(c.paragraphs).toEqual([para(1), para(2), para(3), para(4)]);
  });
  it('balances tags when extracting inner HTML', () => {
    const html = '<div a><div>x</div><div><div>y</div></div></div><div>z</div>';
    expect(innerHtmlAt(html, 0)).toBe('<div>x</div><div><div>y</div></div>');
  });
});

describe('novel package (.novel.json from the Safari bookmarklet)', () => {
  const base = {
    title: 'Thần Bí Khôi Phục',
    author: null,
    source: 'https://metruyenchu.co/truyen/than-bi/chuong-{n}',
    host: 'metruyenchu.co',
    chapters: [
      { n: 12, title: 'Chương 12', paragraphs: ['b'] },
      { n: 11, title: ' ', paragraphs: [' a ', ''] },
      { n: 13, title: 'Chương 13', paragraphs: ['  '] },
    ],
  };
  it('round-trips, sorts chapters, trims text and drops empty chapters', () => {
    const pkg = parsePackage(JSON.stringify(buildPackage(base)));
    expect(pkg.chapters).toEqual([
      { n: 11, title: 'Chương 11', paragraphs: ['a'] },
      { n: 12, title: 'Chương 12', paragraphs: ['b'] },
    ]);
    expect(packageFileName(pkg, 'than-bi')).toBe('than-bi-c11-12.novel.json');
  });
  it('rejects files that are not packages', () => {
    expect(() => parsePackage('{oops')).toThrow(/JSON lỗi/);
    expect(() => parsePackage('{"a":1}')).toThrow(/không phải gói truyện/);
    expect(() => parsePackage(JSON.stringify({ ...buildPackage(base), source: 'x' }))).toThrow(/link nguồn/);
    expect(() => parsePackage(JSON.stringify(buildPackage({ ...base, chapters: [] })))).toThrow(/có nội dung/);
  });
  it('keeps only chapters after the last saved one', () => {
    const pkg = parsePackage(JSON.stringify(buildPackage(base)));
    expect(newChapters(pkg, 11).map((c) => c.n)).toEqual([12]);
    expect(newChapters(pkg, null).map((c) => c.n)).toEqual([11, 12]);
  });
});

describe('site chrome, duplicated titles and empty shells', () => {
  const NOVEL = 'Ta Dựa Vào Tránh Hung Thiên Phú Cẩu Đạo Trường Sinh [C]';
  const TITLE = 'Chương 6: Ngoại môn viện, thiên kiêu cùng cạnh tranh';
  const story = Array.from({ length: 6 }, (_, i) => `<p>${para(i + 1)}</p>`).join('');
  const shell = (content: string, extra = '') => `<!DOCTYPE html><html><head><title>${TITLE} - ${NOVEL}</title></head><body>
    <div class="breadcrumb">Trang chủ &amp;rsaquo;Huyền Huyễn &amp;rsaquo;${NOVEL} &amp;rsaquo;${TITLE}</div>
    <div class="toolbar"><span>Màu nền</span> <span>Font chữ</span> <span>Chiều cao dòng</span></div>
    <h2 class="truyen-title">${NOVEL.toUpperCase()}</h2>${extra}
    <div class="chapter-c">${content}</div>
    <div><a>&lsaquo;Chương trước</a></div><div><a>Chương tiếp &rsaquo;</a></div></body></html>`;

  it('decodes every entity, including double-encoded ones', () => {
    expect(decodeEntities('Trang chủ &amp;rsaquo; A &rsaquo; B &lsaquo; &Agrave;')).toBe('Trang chủ › A › B ‹ À');
  });
  it('drops breadcrumbs, toolbars, navigation and the repeated titles', () => {
    const c = extractChapter(shell(`<h3>${TITLE}</h3><p>${NOVEL}</p>${story}<p>Chương 6</p>`, `<h1 class="chapter-title">${TITLE}</h1>`), { expected: 6 });
    expect(c.title).toBe(TITLE);
    expect(c.paragraphs).toEqual([1, 2, 3, 4, 5, 6].map(para));
    expect(isSubstantial(c.paragraphs)).toBe(true);
  });
  it('a page whose story is loaded later by JavaScript is not mistaken for a chapter', () => {
    const c = extractChapter(shell(''), { expected: 6 });
    expect(c.title).toBe(TITLE); // from the document title
    expect(isSubstantial(c.paragraphs)).toBe(false);
    expect(c.paragraphs.join('\n')).not.toMatch(/Trang chủ|Màu nền|Chương trước|rsaquo/);
  });
  it('prefers a named title of the expected chapter over a bare "Chương 6" or the novel name', () => {
    const html = `<html><head><title>${TITLE} | Site</title></head><body><h1>${NOVEL}</h1><h2>Chương 6</h2><div class="chapter-c">${story}</div></body></html>`;
    expect(extractChapter(html, { expected: 6 }).title).toBe(TITLE);
    expect(extractChapter(html, { expected: 7 }).title).toBeNull();
  });
  it('keeps story lines that merely start with "Chương" or mention the toolbar words', () => {
    const lines = ['Chương 6 này hắn đọc đi đọc lại ba lần, vẫn không hiểu vì sao.', 'Hắn đổi màu nền của trận pháp sang màu đỏ thẫm, khí thế bức người.'];
    expect(cleanStoryParagraphs(lines, { title: TITLE, number: 6 })).toEqual(lines);
  });
});

describe('xtruyen-style links', () => {
  it('keeps the trailing slash in the chapter template', () => {
    const p = parseChapterUrl('https://xtruyen.vn/truyen/ta-dua-vao-tranh-hung-thien-phu-cau-dao-truong-sinh-c/chuong-1/')!;
    expect(p.template).toBe('https://xtruyen.vn/truyen/ta-dua-vao-tranh-hung-thien-phu-cau-dao-truong-sinh-c/chuong-{n}/');
    expect(p.number).toBe(1);
    expect(p.slug).toBe('ta-dua-vao-tranh-hung-thien-phu-cau-dao-truong-sinh-c');
    expect(chapterUrl(p.template, 2)).toBe('https://xtruyen.vn/truyen/ta-dua-vao-tranh-hung-thien-phu-cau-dao-truong-sinh-c/chuong-2/');
  });
  it('reads a WordPress/Madara reading-content block', () => {
    const story = Array.from({ length: 6 }, (_, i) => `<p>${para(i + 1)}</p>`).join('');
    const html = `<html><head><title>Chương 2 - Truyện X - XTruyen</title></head><body><ol class="breadcrumb"><li>Trang chủ</li><li>Truyện X</li></ol>
      <div class="reading-content"><div class="text-left"><h3>Chương 2: Khởi đầu</h3>${story}</div></div><div class="nav-links"><a class="prev_page">Chương trước</a><a class="next_page">Chương sau</a></div></body></html>`;
    const c = extractChapter(html, { expected: 2 });
    expect(c.title).toBe('Chương 2: Khởi đầu');
    expect(c.paragraphs).toEqual([1, 2, 3, 4, 5, 6].map(para));
  });
});

describe('reader widgets inside the content (xtruyen screenshot)', () => {
  const TITLE = 'Chương 6: Ngoại môn viện, thiên kiêu cùng cạnh tranh';
  const widgetText = [
    'Đang tải bình luận...', 'Đang tải danh sách chương...', `${TITLE} ⏳ Đang khởi tạo trình đọc...`, '⚙️ CÀI ĐẶT TRÌNH ĐỌC TTS', 'AI',
    '⚡ Tốc độ đọc:', '1.0x', '⏱️ Hẹn giờ tắt:', '⏭️ Tự chuyển chương', '🔇 iPhone: Vui lòng không gạt cần gạt sang chế độ im lặng.',
    '⚡ Thiết bị cần đủ mạnh để xử lý giọng đọc mượt mà.', '🎙️ Chọn giọng đọc', 'Đang tải giọng đọc...',
  ];
  it('drops loading placeholders and TTS settings left in the text', () => {
    const story = [1, 2, 3, 4, 5].map(para);
    expect(cleanStoryParagraphs([...story, ...widgetText], { title: TITLE, number: 6 })).toEqual(story);
  });
  it('removes widget elements (comments, TTS player) by their class names', () => {
    const story = Array.from({ length: 6 }, (_, i) => `<p>${para(i + 1)}</p>`).join('');
    const html = `<html><body><h1>${TITLE}</h1><div class="chapter-content">${story}
      <div id="tts-player"><div class="tts-settings"><p>Tốc độ đọc:</p><p>Giọng đọc của hệ thống rất tự nhiên và dễ nghe, phù hợp nghe truyện lâu.</p></div></div>
      <div class="comments-area"><p>Bình luận rất dài của một độc giả nào đó về chương truyện này, không phải nội dung truyện.</p></div></div></body></html>`;
    expect(extractChapter(html, { expected: 6 }).paragraphs).toEqual([1, 2, 3, 4, 5, 6].map(para));
  });
});

describe('links with the chapter title (apptruyenchu.app)', () => {
  const base = 'https://apptruyenchu.app/truyen/doc-quyen-dich-ta-dua-vao-thien-phu-tranh-hung-de-cau-dao-truong-sinh';
  it('recognises the title part and keeps a stable template without it', () => {
    const p = parseChapterUrl(`${base}/chuong-1-ky-nang-tranh-hung`)!;
    expect(p).toMatchObject({ number: 1, titled: true, template: `${base}/chuong-{n}` });
    expect(parseChapterUrl(`${base}/chuong-57-mot-ten-khac/`)!.template).toBe(`${base}/chuong-{n}/`);
    expect(parseChapterUrl('https://metruyenchu.co/truyen/x/chuong-402')!.titled).toBe(false);
    expect(parseChapterUrl('https://site.vn/truyen/x/chuong-12.html')!.titled).toBe(false);
  });
  it('finds the next chapter link (by number, else by "Chương sau")', () => {
    const page = `${base}/chuong-1-ky-nang-tranh-hung`;
    const html = `<a href="/truyen/khac/chuong-2-x">Truyện khác</a><a href="${base}/chuong-0-gioi-thieu">Chương trước</a>
      <a class="btn" href="/truyen/doc-quyen-dich-ta-dua-vao-thien-phu-tranh-hung-de-cau-dao-truong-sinh/chuong-2-ngoai-mon-vien">Chương sau ›</a>`;
    expect(findNextUrl(html, page, 1)).toBe(`${base}/chuong-2-ngoai-mon-vien`);
    const byText = `<a rel="next" href="${base}/chuong-5-nhay-chuong">Tiếp</a>`;
    expect(findNextUrl(byText, page, 1)).toBe(`${base}/chuong-5-nhay-chuong`);
    expect(findNextUrl('<a href="/">Trang chủ</a>', page, 1)).toBeNull();
  });
});
