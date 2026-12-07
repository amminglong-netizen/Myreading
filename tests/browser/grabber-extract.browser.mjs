#!/usr/bin/env node
/**
 * The bookmarklet's reader-mode extractor (src/grabber/domExtract.ts) on common page layouts,
 * in a real browser (it uses DOMParser).   node tests/browser/grabber-extract.browser.mjs
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? '/opt/npm-tools/node_modules/playwright');
const esbuild = require(join(root, 'node_modules', 'esbuild'));

const bundle = esbuild.buildSync({
  stdin: { contents: "import { extractFromHtml } from './src/grabber/domExtract'; window.ex = extractFromHtml;", resolveDir: root, loader: 'ts' },
  bundle: true,
  format: 'iife',
  write: false,
}).outputFiles[0].text;

const P = [
  'Ở phía Đông khu căn cứ, Phương Bình cùng Diêu Tuấn tụ hợp lần thứ chín.',
  'Bên đối phương còn có một cô gái trẻ tuổi, người mặc áo Tshirt màu hồng.',
  '“Đây là em họ của ta, Diêu Đồng.”',
  'Phương Bình gật đầu chào hỏi, trong lòng lại âm thầm tính toán chuyện ngày mai phải làm cho xong.',
  'Gió đêm thổi qua bãi đất trống, mang theo mùi khói xe và tiếng còi xa xa của thành phố đang lên đèn.',
  'Ba người đứng thêm một lúc rồi cùng nhau đi về phía quán ăn nhỏ ở đầu con hẻm quen thuộc.',
];
const T = 'Chương 9: Ma Vật 9';
const ps = (list = P) => list.map((p) => `<p>${p}</p>`).join('');
const wrap = (b) =>
  `<html><head><title>${T} - Truyện X - Web Truyện</title></head><body><div class="menu"><a href="/">Trang chủ</a><a href="/a">Thể loại</a></div>
   <ol class="breadcrumb"><li><a href="/">Trang chủ</a></li><li><a href="/x">Truyện X</a></li><li>Chương 9</li></ol><h1>${T}</h1>${b}
   <div class="footer-links"><a href="/1">Liên hệ</a> | <a href="/2">Điều khoản</a></div></body></html>`;

const layouts = {
  'plain <p> in a content div': wrap(`<div id="chapter-c">${ps()}</div>`),
  'each paragraph in its own div': wrap(`<div class="box"><div class="inner"><div class="content-wrap">${P.map((p) => `<div class="line"><p>${p}</p></div>`).join('')}</div></div></div>`),
  'WordPress/Madara reading-content': wrap(`<div class="reading-content"><div class="text-left"><h3>${T}</h3>${ps()}<div class="code-block"><ins class="adsbygoogle"></ins></div></div></div>`),
  '<br> text directly in a div': wrap(`<div id="chapter-content">${P.join('<br>\n<br>\n')}</div>`),
  'text split in two blocks by an ad': wrap(`<div class="chapter"><div class="part">${ps(P.slice(0, 3))}</div><div class="ads"><a href="/x">Quảng cáo khuyến mãi lớn mùa hè này</a></div><div class="part">${ps(P.slice(3))}</div></div>`),
  'ad + watermark between paragraphs': wrap(`<div class="chapter-content">${ps(P.slice(0, 2))}<div id="ads-1">Quảng cáo</div><p>Truyện được đăng tại webtruyen.vn, đọc nhanh nhất tại đây.</p>${ps(P.slice(2))}</div>`),
  'sidebar with a long blurb': wrap(`<div class="row"><div class="col-main"><div class="chapter">${ps()}</div></div><div class="col-side"><p>Giới thiệu: Truyện kể về một thế giới nơi linh khí khôi phục, những sinh vật thần bí xuất hiện khắp nơi khiến nhân loại phải thức tỉnh.</p></div></div>`),
  'comments with long text below': wrap(`<div class="chapter-c">${ps()}</div><div id="comment-list"><div class="item"><p>Truyện hay quá, tác giả viết chương này rất cuốn, mong ra chương mới sớm nha mọi người ơi, hóng quá!</p></div><div class="item"><p>Đọc tới đây thấy nhân vật chính phát triển khá hợp lý, không bị buff quá đà như mấy truyện khác.</p></div></div>`),
  'hidden decoy text': wrap(`<div class="chapter-c">${ps(P.slice(0, 3))}<p style="display:none">Đoạn mồi chống sao chép, người đọc không nhìn thấy dòng này đâu nhé.</p>${ps(P.slice(3))}</div>`),
  'chapter list inside the content': wrap(`<div class="chapter-c">${ps()}<ul><li><a href="/c/1">Chương 1: Khởi đầu</a></li><li><a href="/c/2">Chương 2: Gặp gỡ</a></li><li><a href="/c/3">Chương 3: Biến cố</a></li></ul></div>`),
};

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const page = await browser.newPage();
await page.setContent('<html><body></body></html>');
await page.addScriptTag({ content: bundle });
let failed = 0;
for (const [name, html] of Object.entries(layouts)) {
  const r = await page.evaluate((h) => window.ex(h, 'http://x.test/truyen/x/chuong-9', 9, 'x'), html);
  const ok = JSON.stringify(r.paragraphs) === JSON.stringify(P) && r.title === T;
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${JSON.stringify({ title: r.title, paragraphs: r.paragraphs })}`}`);
}
await browser.close();
console.log(`\n${Object.keys(layouts).length - failed}/${Object.keys(layouts).length} passed`);
process.exit(failed ? 1 : 0);
