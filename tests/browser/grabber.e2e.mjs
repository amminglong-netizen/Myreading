#!/usr/bin/env node
/**
 * End-to-end test of the Safari "Lấy truyện" bookmarklet:
 *   app (web build, served like GitHub Pages) + a fake novel site on another origin.
 *   1. copy the bookmarklet from the app's import screen,
 *   2. run it on a chapter page of a deliberately messy fake site (ads between paragraphs,
 *      comments, menus, related links, watermark lines, an anti-copy script that scrambles
 *      the open page, <br>-separated text, a JS-rendered chapter, 404 after the last one),
 *      and check that only the story text comes out, in order, with the right titles,
 *   3. import the .novel.json into the app and read it,
 *   4. grab again from a later chapter and import → chapters are appended, not duplicated.
 *
 *   npm run build:web && node tests/browser/grabber.e2e.mjs
 */
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? '/opt/npm-tools/node_modules/playwright');
const REPO = 'Myreading';
const LAST = 8;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf' };
const app = createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let p = join(root, url.slice(REPO.length + 2));
  if (!url.startsWith(`/${REPO}/`)) return res.writeHead(404).end();
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) return res.writeHead(404, { 'content-type': 'text/html' }).end(readFileSync(join(root, '404.html')));
  res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' }).end(readFileSync(p));
});

const paras = (n) => [
  `Ở phía Đông khu căn cứ, Phương Bình cùng Diêu Tuấn tụ hợp lần thứ ${n}.`,
  'Bên đối phương còn có một cô gái trẻ tuổi, người mặc áo Tshirt màu hồng.',
  '“Đây là em họ của ta, Diêu Đồng.”',
  'Phương Bình gật đầu chào hỏi, trong lòng lại âm thầm tính toán chuyện ngày mai phải làm cho xong.',
  'Gió đêm thổi qua bãi đất trống, mang theo mùi khói xe và tiếng còi xa xa của thành phố đang lên đèn.',
  'Ba người đứng thêm một lúc rồi cùng nhau đi về phía quán ăn nhỏ ở đầu con hẻm quen thuộc.',
];
let requests = 0;
let wideRange = false;
const NOVEL = 'Thần Bí Khôi Phục';
const titleOf = (n) => `Chương ${n}: Ma Vật ${n}`;
const story = (n) => {
  const ps = paras(n);
  // Ads and watermarks in the middle of the text, like real sites.
  const html = ps.map((p) => `<p>${p}</p>`);
  html.splice(2, 0, '<div class="ads ads-inline"><ins class="adsbygoogle">Quảng cáo</ins><a href="/vip">Mua VIP giảm 50%</a></div>');
  html.splice(4, 0, '<p>Đọc truyện nhanh nhất tại metruyenchu.co</p>');
  // Odd chapters use <br> between paragraphs instead of <p>.
  return n % 2 ? ps.slice(0, 3).join('<br><br>') + '<div class="quang-cao">Tải app để đọc không quảng cáo</div>' + ps.slice(3).join('<br>') : html.join('');
};
function chapterPage(n) {
  const title = titleOf(n);
  const content =
    n === 7 // rendered client-side: nothing in the page source
      ? `<div id="chapter-c"></div><script>setTimeout(function(){document.getElementById('chapter-c').innerHTML=${JSON.stringify(story(n))}},300)</script>`
      : `<div id="chapter-c" class="chapter-c">${story(n)}</div>`;
  // Anti-copy: scrambles the paragraphs of the open page (the page source stays in order).
  const scramble = `<script>(function(){var c=document.getElementById('chapter-c');if(!c)return;var ps=[].slice.call(c.querySelectorAll('p'));ps.reverse().forEach(function(p){c.appendChild(p)});})()</script>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} - ${NOVEL} - Mê Truyện Chữ</title></head><body>
    <header class="site-header"><a href="/">MTC</a><form><input placeholder="Tìm truyện"></form></header>
    <nav class="breadcrumb"><a href="/">Trang chủ</a> › <a href="/the-loai/do-thi">Đô Thị</a> › <a href="/truyen/than-bi-khoi-phuc">${NOVEL}</a> › Chương ${n}</nav>
    <div class="reading-toolbar"><span>Màu nền</span> <span>Font chữ</span> <span>Cỡ chữ</span></div>
    <h2 class="truyen-title">${NOVEL}</h2><h1 class="chapter-title">${title}</h1>
    <div class="chapter-nav"><a href="/truyen/than-bi-khoi-phuc/chuong-${n - 1}">Chương trước</a> <a href="/truyen/than-bi-khoi-phuc/chuong-${n + 1}">Chương sau</a></div>
    ${content}
    <div class="chapter-nav"><a href="/truyen/than-bi-khoi-phuc/chuong-${n - 1}">‹ Chương trước</a> <a href="/truyen/than-bi-khoi-phuc/chuong-${n + 1}">Chương sau ›</a></div>
    <section id="comments"><h3>Bình luận</h3><div class="comment"><p>Truyện hay quá, tác giả viết chương này rất cuốn, mong ra chương mới sớm nha mọi người!</p></div></section>
    <div class="related"><h3>Truyện liên quan</h3><ul><li><a href="/truyen/a">Đấu Phá Thương Khung - Thiên Tằm Thổ Đậu</a></li><li><a href="/truyen/b">Vũ Động Càn Khôn - Thiên Tằm Thổ Đậu</a></li><li><a href="/truyen/c">Già Thiên - Thần Đông</a></li></ul></div>
    <footer class="site-footer"><p>© 2026 Mê Truyện Chữ. Mọi nội dung do người dùng đăng tải, liên hệ để gỡ bỏ.</p></footer>
    ${scramble}</body></html>`;
}
// Sites whose chapter links carry the chapter's own title (apptruyenchu.app): a wrong link → HTTP 500.
const TITLED = ['', 'ky-nang-tranh-hung', 'ngoai-mon-vien', 'thien-kieu-canh-tranh', 'ket-thuc-quyen-mot'];
let locked = 0; // a chapter whose page has no story text (VIP / login)
let hits = [];
let limited429 = 0;
const site = createServer((req, res) => {
  requests++;
  const t = /^\/truyen\/titled-demo\/chuong-(\d+)-([a-z-]+)$/.exec(req.url.split('?')[0]);
  if (t) {
    const n = parseInt(t[1], 10);
    if (TITLED[n] !== t[2]) return res.writeHead(500, { 'content-type': 'text/html' }).end('<h1>Server Error</h1>');
    const next = n + 1 < TITLED.length ? `<a class="next" href="/truyen/titled-demo/chuong-${n + 1}-${TITLED[n + 1]}">Chương sau</a>` : '';
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Chương ${n}: Tên riêng ${n} - Truyện Có Tên</title></head><body><h1>Chương ${n}: Tên riêng ${n}</h1>
      <div id="chapter-content">${paras(n).map((p) => `<p>${p}</p>`).join('')}</div><div class="nav">${next}</div></body></html>`,
    );
  }
  // Like xtruyen.vn: the source holds the first part of the chapter, cut off with "…"; the
  // page's script unpacks the rest into the page.
  if (req.url === '/assets/js/pako.min.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end('window.pakoLoaded = true;');
  const x = /^\/truyen\/nen-truyen\/chuong-(\d+)\/$/.exec(req.url.split('?')[0]);
  if (x) {
    const n = parseInt(x[1], 10);
    // Rate limit like xtruyen: more than 4 chapter pages within 2 s → 429 (Retry-After: 1).
    const now = Date.now();
    hits = hits.filter((t) => now - t < 2000);
    if (hits.length >= 4) {
      limited429++; if (process.env.DBG) console.log('429', req.url, Date.now() % 100000);
      return res.writeHead(429, { 'content-type': 'text/html', 'retry-after': '1' }).end('<h1>429 Too Many Requests</h1>');
    }
    hits.push(now); if (process.env.DBG) console.log('200', req.url, Date.now() % 100000);
    if (n > 6) return res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>404</h1>');
    const all = paras(n);
    const head = all.slice(0, 3).map((p) => `<p>${p}</p>`).join('') + `<p>${all[3].slice(0, 40)}...</p>`;
    const rest = JSON.stringify(all.slice(3));
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Truyện Nén - Chương ${n}: Nén ${n} | XT</title></head><body>
      <h1>Chương ${n}: Nén ${n}</h1><div id="chapter-reading-content" class="text-left">${head}</div>
      <a href="/truyen/nen-truyen/chuong-${n + 1}/">Chương sau</a>
      <script src="/assets/js/pako.min.js"></script>
      <script>setTimeout(() => { const c = document.getElementById('chapter-reading-content'); c.lastElementChild.remove(); for (const t of ${rest}) { const p = document.createElement('p'); p.textContent = t; c.appendChild(p); } }, 150);</script>
      </body></html>`,
    );
  }
  const m = /^\/truyen\/than-bi-khoi-phuc\/chuong-(\d+)$/.exec(req.url.split('?')[0]);
  const n = m ? parseInt(m[1], 10) : 0;
  const last = wideRange ? 40 : LAST;
  if (!m || n < 1 || n > last) return res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>404</h1>');
  if (n === locked) return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<html><head><title>${titleOf(n)}</title></head><body><h1>${titleOf(n)}</h1><p>Chương VIP — hãy đăng nhập để đọc.</p></body></html>`);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(chapterPage(n));
});
await Promise.all([new Promise((r) => app.listen(0, r)), new Promise((r) => site.listen(0, r))]);
const appOrigin = `http://localhost:${app.address().port}`;
const siteOrigin = `http://127.0.0.1:${site.address().port}`;

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (e) {
    results.push(['FAIL', name, e.message.split('\n').slice(0, 4).join(' | ')]);
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  acceptDownloads: true,
  permissions: ['clipboard-read', 'clipboard-write'],
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});
const page = await context.newPage();
const dialogs = [];
page.on('dialog', (d) => {
  dialogs.push(d.message());
  d.accept();
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const dir = mkdtempSync(join(tmpdir(), 'grab-'));

let shortCode = '';
let fullCode = '';
await test('import screen shows the bookmarklet guide and copies both codes', async () => {
  await page.goto(`${appOrigin}/${REPO}/web/import`);
  await page.getByText('Lấy truyện bằng Safari').first().waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Sao chép mã dấu trang' }).click();
  await page.waitForTimeout(300);
  shortCode = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(shortCode, /^javascript:\(function\(\)\{/);
  assert.ok(shortCode.includes(`${appOrigin}/${REPO}/web/grabber.js`), 'short code loads grabber.js from the app site');
  await page.getByRole('button', { name: /mã đầy đủ/ }).click();
  await page.waitForTimeout(300);
  fullCode = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(fullCode.startsWith('javascript:') && fullCode.length > 10000, 'full code embeds the grabber');
});

const runBookmarklet = (code) => page.evaluate((c) => (0, eval)(decodeURIComponent(c.slice('javascript:'.length))), code);

async function grab(fromPage, from, to) {
  await page.goto(`${siteOrigin}/truyen/than-bi-khoi-phuc/chuong-${fromPage}`);
  await runBookmarklet(shortCode);
  const overlay = page.locator('#novel-reader-grabber');
  await overlay.getByText('Novel Reader · Lấy truyện').waitFor({ timeout: 10000 });
  const inputs = overlay.locator('input[type=number]');
  await inputs.nth(0).fill(String(from));
  await inputs.nth(1).fill(String(to));
  await overlay.getByRole('button', { name: 'Bắt đầu tải' }).click();
  await overlay.getByText(/^Xong \d+ chương/).waitFor({ timeout: 60000 });
  const status = await overlay.getByText(/^Xong \d+ chương/).innerText();
  const dl = page.waitForEvent('download');
  await overlay.getByRole('button', { name: 'Tải tệp xuống' }).click();
  const download = await dl;
  const path = join(dir, download.suggestedFilename());
  await download.saveAs(path);
  return { path, name: download.suggestedFilename(), status };
}

let first;
await test('messy site: only the story text, in order, right titles — incl. the open (scrambled) chapter, <br> text, JS-rendered chapter; stops at the end', async () => {
  first = await grab(3, 3, 52);
  assert.equal(first.name, 'than-bi-khoi-phuc-c3-8.novel.json');
  assert.match(first.status, /Xong 6 chương · Hết chương ở 8\./);
  const pkg = JSON.parse(readFileSync(first.path, 'utf8'));
  assert.equal(pkg.title, NOVEL);
  assert.deepEqual(pkg.chapters.map((c) => c.n), [3, 4, 5, 6, 7, 8]);
  for (const c of pkg.chapters) {
    assert.equal(c.title, titleOf(c.n), `chapter ${c.n} title`);
    assert.deepEqual(c.paragraphs, paras(c.n), `chapter ${c.n}: exactly the story paragraphs, in order`);
  }
});

await test('fast: 38 chapters in a few seconds', async () => {
  wideRange = true;
  try {
    const t = Date.now();
    const r = await grab(3, 3, 40);
    const secs = (Date.now() - t) / 1000;
    const pkg = JSON.parse(readFileSync(r.path, 'utf8'));
    assert.equal(pkg.chapters.length, 38);
    assert.deepEqual(pkg.chapters.filter((c) => c.paragraphs.length !== 6).map((c) => [c.n, c.paragraphs.length]), []);
    assert.ok(secs < 25, `took ${secs.toFixed(1)} s`);
  } finally {
    wideRange = false;
  }
});

await test('a locked chapter stops the download there with a clear message (no junk saved)', async () => {
  locked = 5;
  try {
    const r = await grab(3, 3, 8);
    assert.match(r.status, /Xong 2 chương · Chương 5: trang không có nội dung chương/);
    const pkg = JSON.parse(readFileSync(r.path, 'utf8'));
    assert.deepEqual(pkg.chapters.map((c) => c.n), [3, 4]);
  } finally {
    locked = 0;
  }
});

await test('links with the chapter title: follows "Chương sau" (no guessed links → no HTTP 500)', async () => {
  await page.goto(`${siteOrigin}/truyen/titled-demo/chuong-1-ky-nang-tranh-hung`);
  await runBookmarklet(shortCode);
  const overlay = page.locator('#novel-reader-grabber');
  const inputs = overlay.locator('input[type=number]');
  await inputs.nth(0).fill('1');
  await inputs.nth(1).fill('50');
  await overlay.getByRole('button', { name: 'Bắt đầu tải' }).click();
  await overlay.getByText(/^Xong \d+ chương/).waitFor({ timeout: 60000 });
  assert.match(await overlay.getByText(/^Xong \d+ chương/).innerText(), /Xong 4 chương · Không thấy link chương sau ở chương 4/);
  const dl = page.waitForEvent('download');
  await overlay.getByRole('button', { name: 'Tải tệp xuống' }).click();
  const d = await dl;
  const path = join(dir, 'titled.json');
  await d.saveAs(path);
  const pkg = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(pkg.chapters.map((c) => [c.n, c.title]), [1, 2, 3, 4].map((n) => [n, `Chương ${n}: Tên riêng ${n}`]));
  for (const c of pkg.chapters) assert.deepEqual(c.paragraphs, paras(c.n));
});

await test('the full (self-contained) bookmarklet also opens the grabber', async () => {
  await page.goto(`${siteOrigin}/truyen/than-bi-khoi-phuc/chuong-1`);
  await runBookmarklet(fullCode);
  await page.locator('#novel-reader-grabber').getByText('Novel Reader · Lấy truyện').waitFor({ timeout: 10000 });
});

await test('on a non-chapter page it explains what to do', async () => {
  await page.goto(`${siteOrigin}/truyen/than-bi-khoi-phuc`);
  dialogs.length = 0;
  await runBookmarklet(fullCode);
  await page.waitForTimeout(300);
  assert.match(dialogs[0] ?? '', /không giống trang CHƯƠNG/);
});

await test('xtruyen-style pages (source cut off, rest unpacked by the page script, rate-limited with 429): whole chapters', async () => {
  limited429 = 0;
  await page.goto(`${siteOrigin}/truyen/nen-truyen/chuong-1/`);
  await runBookmarklet(shortCode);
  const overlay = page.locator('#novel-reader-grabber');
  await overlay.getByText('Novel Reader · Lấy truyện').waitFor({ timeout: 10000 });
  await overlay.locator('input[type=number]').nth(1).fill('10');
  await overlay.getByRole('button', { name: 'Bắt đầu tải' }).click();
  try {
    await overlay.getByText(/^Xong \d+ chương/).waitFor({ timeout: 150000 });
  } catch (e) {
    throw new Error('status: ' + (await overlay.innerText()).replace(/\s+/g, ' ').slice(0, 400));
  }
  const dl = page.waitForEvent('download');
  await overlay.getByRole('button', { name: 'Tải tệp xuống' }).click();
  const download = await dl;
  const path = join(dir, download.suggestedFilename());
  await download.saveAs(path);
  const pkg = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(pkg.chapters.map((c) => c.n), [1, 2, 3, 4, 5, 6]);
  for (const c of pkg.chapters) assert.deepEqual(c.paragraphs, paras(c.n), `chapter ${c.n}: the whole chapter, not just the part in the source`);
  assert.ok(limited429 > 0, 'the site did refuse some requests (429), and the grabber waited and went on');
});

await test('"Chẩn đoán trang" saves a report of how the site serves its text', async () => {
  await page.goto(`${siteOrigin}/truyen/than-bi-khoi-phuc/chuong-3`);
  await runBookmarklet(shortCode);
  const overlay = page.locator('#novel-reader-grabber');
  await overlay.getByText('Trang này lấy bị lỗi? Chẩn đoán trang').click();
  await overlay.getByText(/^Xong chẩn đoán/).waitFor({ timeout: 30000 });
  const dl = page.waitForEvent('download');
  await overlay.getByRole('button', { name: 'Tải tệp xuống' }).click();
  const download = await dl;
  assert.match(download.suggestedFilename(), /^chan-doan-.+\.json$/);
  const path = join(dir, download.suggestedFilename());
  await download.saveAs(path);
  const r = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(r.kind, 'novel-reader-site-diagnosis');
  assert.ok(r.live.paragraphs > 3, 'reads the live page');
  assert.equal(r.sourceThisPage.status, 200);
  assert.ok(r.sourceThisPage.extracted.paragraphs > 3, 'reads the page source');
  assert.ok(r.sourceNextChapter?.status === 200, 'tries the next chapter');
  assert.ok(Array.isArray(r.scripts.external) && Array.isArray(r.fonts.faces) && typeof r.hidden.count === 'number');
  await page.keyboard.press('Escape');
});

async function importFile(path) {
  await page.goto(`${appOrigin}/${REPO}/web/import`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Chọn tệp' }).click();
  await (await chooser).setFiles(path);
  dialogs.length = 0;
  await page.getByRole('button', { name: /Nhập 1 tệp/ }).click();
  await page.waitForFunction(() => location.pathname.endsWith('/web/') || location.pathname.endsWith('/web'), null, { timeout: 20000 });
  return dialogs.join('\n');
}

const frame = () => page.frameLocator('iframe[title="content"]');
await test('the package imports into the app as a book and opens in the reader', async () => {
  const msg = await importFile(first.path);
  assert.match(msg, /Thần Bí Khôi Phục/);
  await page.getByText(/6 chương/).first().waitFor({ timeout: 15000 });
  await page.getByText('Thần Bí Khôi Phục', { exact: true }).first().click();
  await frame().locator('h1.ch-title', { hasText: 'Chương 3: Ma Vật 3' }).waitFor({ timeout: 15000 });
  const text = await frame().locator('#flow').innerText();
  assert.ok(text.includes('Phương Bình cùng Diêu Tuấn tụ hợp lần thứ 3.'));
  assert.ok(!/Quảng cáo|metruyenchu\.co|Bình luận/.test(text), 'no ads / watermark / comments in the book');
});

await test('a later package of the same novel appends only the new chapters', async () => {
  // Site grows to 10 chapters; grab 7–10 (7, 8 already saved).
  const prev = LAST;
  site.removeAllListeners('request');
  site.on('request', (req, res) => {
    const m = /chuong-(\d+)$/.exec(req.url.split('?')[0]);
    const n = m ? parseInt(m[1], 10) : 0;
    if (!m || n < 1 || n > 10) return res.writeHead(404).end('404');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(chapterPage(n));
  });
  assert.ok(prev === 8);
  const second = await grab(7, 7, 20);
  assert.equal(second.name, 'than-bi-khoi-phuc-c7-10.novel.json');
  const msg = await importFile(second.path);
  assert.match(msg, /nối thêm 2 chương \(9–10\)/);
  await page.getByText(/8 chương/).first().waitFor({ timeout: 15000 });
});

await browser.close();
app.close();
site.close();
for (const [s, n, e] of results) console.log(`${s === 'PASS' ? '✓' : '✗'} ${n}${e ? ` — ${e}` : ''}`);
if (errors.length) console.log('page errors:', errors.slice(0, 5));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed (${requests} requests to the fake site)`);
process.exit(failed ? 1 : 0);
