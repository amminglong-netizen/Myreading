#!/usr/bin/env node
/**
 * End-to-end test of the Safari "Lấy truyện" bookmarklet:
 *   app (web build, served like GitHub Pages) + a fake novel site on another origin.
 *   1. copy the bookmarklet from the app's import screen,
 *   2. run it on a chapter page of the fake site, download chapters (some pages render
 *      their text with JavaScript, the last chapter is followed by a 404),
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
  `Ở phía Đông khu căn cứ, Phương Bình cùng Diêu Tuấn tụ hợp lần thứ ${n}, trời vừa sập tối.`,
  'Bên đối phương còn có một cô gái trẻ tuổi, người mặc áo Tshirt màu hồng, đứng cạnh chiếc xe cũ.',
  '“Đây là em họ của ta, Diêu Đồng.” Diêu Tuấn cười giới thiệu, giọng có chút đắc ý.',
  'Phương Bình gật đầu chào hỏi, trong lòng lại âm thầm tính toán chuyện ngày mai phải làm.',
  'Gió đêm thổi qua bãi đất trống, mang theo mùi khói xe và tiếng còi xa xa của thành phố.',
  'Ba người đứng thêm một lúc rồi cùng nhau đi về phía quán ăn nhỏ ở đầu con hẻm quen thuộc.',
];
const NOVEL = 'Thần Bí Khôi Phục';
let requests = 0;
let vip = 0; // a locked chapter: page loads but never has story text
let blockFetch = false; // anti-bot: script requests get 403, page visits work
let blockAll = false;
let shuffle = false; // anti-copy (metruyenchu.co): the page source is in order; a script shuffles the paragraphs on the open page
let columns = false; // reader laid out in CSS columns (horizontal pages): order must NOT change
let limiter = null; // rate limit: after `after` chapter requests, the next `empty` ones get a page without story
let split = false; // the site sends half the chapter; its script adds the rest (and a TTS widget)
const hits = new Map();
// Looks like the site in the user's screenshot: breadcrumb with (double-encoded) &rsaquo;, reader
// toolbar, the novel title in capitals and the chapter title repeated inside the content.
function chapterPage(n, withStory) {
  const title = `Chương ${n}: Ma Vật ${n}`;
  const story = withStory ? `<p>${title}</p>${paras(n).map((p) => `<p>${p}</p>`).join('')}` : '';
  if (columns && withStory) {
    const title = `Chương ${n}: Ma Vật ${n}`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} - ${NOVEL}</title></head><body><h1>${title}</h1>
      <div id="chapter-content" style="column-width:140px;column-gap:10px;height:260px;overflow:hidden">${paras(n).map((p) => `<p>${p}</p>`).join('')}</div>
      <div style="position:absolute;top:0;right:0"><p>Thanh công cụ nằm góc phải màn hình</p></div></body></html>`;
  }
  if (shuffle && withStory) {
    const title = `Chương ${n}: Ma Vật ${n}`;
    const body = paras(n).map((p) => `<p>${p}</p>`).join('');
    // After load: move paragraphs around in the page and put them back visually with CSS order.
    const script = `<script>(function(){var c=document.getElementById('chapter-content');var ps=[].slice.call(c.children);
      ps.forEach(function(p,i){p.style.order=i});c.style.display='flex';c.style.flexDirection='column';
      [3,0,5,2,4,1].forEach(function(i){c.appendChild(ps[i])});
      var d=document.createElement('p');d.style.position='absolute';d.style.left='-9999px';d.textContent='Đoạn mồi chống sao chép, nằm ngoài màn hình, người đọc không thấy dòng này.';c.appendChild(d);})()</script>`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} - ${NOVEL}</title></head><body><h1>${title}</h1>
      <div id="chapter-content">${body}</div>${script}</body></html>`;
  }
  if (split && withStory) {
    const all = [title, ...paras(n)].map((p) => `<p>${p}</p>`);
    const first = all.slice(0, 4).join('');
    const rest = all.slice(4);
    const widget = '<p>Đang tải bình luận...</p><p>⚙️ CÀI ĐẶT TRÌNH ĐỌC TTS</p><p>⚡ Tốc độ đọc:</p><p>1.0x</p><p>🔇 iPhone: Vui lòng không gạt cần gạt sang chế độ im lặng.</p>';
    const body = `<div class="chapter-c" id="chapter-content">${first}<span id="more"></span>${widget}</div>
      <script>var rest=${JSON.stringify(rest)};var i=0;(function add(){if(i<rest.length){document.getElementById('more').insertAdjacentHTML('beforebegin',rest[i++]);setTimeout(add,400)}})();</script>`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} - ${NOVEL}</title></head><body><h1>${title}</h1>${body}</body></html>`;
  }
  const content =
    n === 7 && withStory // rendered client-side
      ? `<div class="chapter-c" id="chapter-content"></div><script>setTimeout(function(){document.getElementById('chapter-content').innerHTML=${JSON.stringify(story)}},300)</script>`
      : `<div class="chapter-c" id="chapter-content">${story}</div>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} - ${NOVEL} - Mê Truyện Chữ</title></head><body>
    <div class="breadcrumb">Trang chủ &amp;rsaquo;Huyền Huyễn &amp;rsaquo;<a href="/truyen/than-bi-khoi-phuc">${NOVEL}</a> &amp;rsaquo;${title}</div>
    <div class="tools"><span>Màu nền</span> <span>Font chữ</span> <span>Chiều cao dòng</span></div>
    <h2 class="truyen-title">${NOVEL.toUpperCase()}</h2>${n === 4 ? '' : `<h1 class="chapter-title">${title}</h1>`}
    ${content}<div><a>&lsaquo;Chương trước</a></div><div><a>Chương tiếp &rsaquo;</a></div></body></html>`;
}
// apptruyenchu.app style: every chapter link carries its own title; a wrong link → HTTP 500.
const TITLED = ['', 'ky-nang-tranh-hung', 'ngoai-mon-vien', 'thien-kieu-canh-tranh', 'ket-thuc-quyen-mot'];
function titledPage(n) {
  const title = `Chương ${n}: Tên riêng ${n}`;
  const next = n + 1 < TITLED.length ? `<a class="next" href="/truyen/titled-demo/chuong-${n + 1}-${TITLED[n + 1]}">Chương sau</a>` : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} - Truyện Có Tên</title></head><body>
    <h1>${title}</h1><div id="chapter-content">${paras(n).map((p) => `<p>${p}</p>`).join('')}</div>
    <a href="/truyen/titled-demo/chuong-${n - 1}-${TITLED[n - 1] ?? ''}">Chương trước</a>${next}</body></html>`;
}
const site = createServer((req, res) => {
  requests++;
  const t = /^\/truyen\/titled-demo\/chuong-(\d+)-([a-z-]+)$/.exec(req.url.split('?')[0]);
  if (t) {
    const n = parseInt(t[1], 10);
    if (TITLED[n] !== t[2]) return res.writeHead(500, { 'content-type': 'text/html' }).end('<h1>Server Error</h1>');
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(titledPage(n));
  }
  const m = /^\/truyen\/than-bi-khoi-phuc\/chuong-(\d+)$/.exec(req.url.split('?')[0]);
  const n = m ? parseInt(m[1], 10) : 0;
  if (!m || n < 1 || n > LAST) return res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>404</h1>');
  hits.set(n, (hits.get(n) ?? 0) + 1);
  const dest = req.headers['sec-fetch-dest'];
  if (blockAll || (blockFetch && dest === 'empty')) return res.writeHead(403, { 'content-type': 'text/html' }).end('<h1>Forbidden</h1>');
  // Chapter 5 answers the first (too fast) request with an empty shell.
  let withStory = n !== vip && !(n === 5 && hits.get(n) === 1);
  if (limiter && limiter.seen++ >= limiter.after && limiter.served < limiter.empty) {
    limiter.served++;
    withStory = false;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(chapterPage(n, withStory));
});
await Promise.all([new Promise((r) => app.listen(0, r)), new Promise((r) => site.listen(0, r))]);
const appOrigin = `http://localhost:${app.address().port}`;
const siteOrigin = `http://127.0.0.1:${site.address().port}`;

const results = [];
async function test(name, fn) {
  if (process.env.ONLY && !name.includes(process.env.ONLY) && !name.startsWith('import screen')) return;
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (e) {
    results.push(['FAIL', name, e.message.split('\n').slice(0, 3).join(' | ')]);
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
  await overlay.getByText(/^Xong \d+ chương/).waitFor({ timeout: 120000 });
  const status = await overlay.getByText(/^Xong \d+ chương/).innerText();
  const dl = page.waitForEvent('download');
  await overlay.getByRole('button', { name: 'Tải tệp xuống' }).click();
  const download = await dl;
  const path = join(dir, download.suggestedFilename());
  await download.saveAs(path);
  return { path, name: download.suggestedFilename(), status };
}

let first;
await test('bookmarklet on a chapter page downloads chapters (incl. JS-rendered) and stops at the end', async () => {
  first = await grab(3, 3, 52);
  assert.equal(first.name, 'than-bi-khoi-phuc-c3-8.novel.json');
  assert.match(first.status, /Xong 6 chương · Hết chương ở 8\./);
  const pkg = JSON.parse(readFileSync(first.path, 'utf8'));
  assert.equal(pkg.type, 'novel-reader-web');
  assert.equal(pkg.title, 'Thần Bí Khôi Phục');
  assert.equal(pkg.source, `${siteOrigin}/truyen/than-bi-khoi-phuc/chuong-{n}`);
  assert.deepEqual(pkg.chapters.map((c) => c.n), [3, 4, 5, 6, 7, 8]);
  for (const c of pkg.chapters) {
    assert.deepEqual(c.paragraphs, paras(c.n), `chapter ${c.n}: only story text (no menus, no repeated titles)`);
    assert.equal(c.title, `Chương ${c.n}: Ma Vật ${c.n}`, `chapter ${c.n} title`);
  }
  assert.ok(hits.get(5) >= 2, 'chapter 5 was retried after an empty answer');
});

await test('a site that limits fast readers (empty pages after a burst) → slows down and gets every chapter', async () => {
  limiter = { after: 4, empty: 5, seen: 0, served: 0 };
  try {
    const r = await grab(1, 1, 8);
    assert.match(r.status, /^Xong 8 chương\./);
    const pkg = JSON.parse(readFileSync(r.path, 'utf8'));
    assert.deepEqual(pkg.chapters.map((c) => c.n), [1, 2, 3, 4, 5, 6, 7, 8]);
    for (const c of pkg.chapters) assert.deepEqual(c.paragraphs, paras(c.n));
    assert.equal(limiter.served, 5, 'the limited answers really happened');
  } finally {
    limiter = null;
  }
});

await test('a reader laid out in columns keeps the paragraph order (no reordering by position)', async () => {
  columns = true;
  try {
    const r = await grab(2, 2, 4);
    assert.match(r.status, /^Xong 3 chương/);
    const pkg = JSON.parse(readFileSync(r.path, 'utf8'));
    for (const c of pkg.chapters) assert.deepEqual(c.paragraphs, paras(c.n), `chapter ${c.n} keeps its order`);
  } finally {
    columns = false;
  }
});

await test('the open page is shuffled by an anti-copy script → chapters (incl. the open one) come from the page source, in order', async () => {
  shuffle = true;
  try {
    const r = await grab(2, 2, 4);
    const pkg = JSON.parse(readFileSync(r.path, 'utf8'));
    assert.deepEqual(pkg.chapters.map((c) => c.n), [2, 3, 4]);
    for (const c of pkg.chapters) assert.deepEqual(c.paragraphs, paras(c.n), `chapter ${c.n} in reading order, no decoy`);
  } finally {
    shuffle = false;
  }
});

await test('a locked/empty chapter stops the download there instead of saving junk', async () => {
  vip = 4;
  try {
    const r = await grab(1, 1, 8);
    assert.match(r.status, /Xong 3 chương · Chương 4 không lấy được nội dung/);
    const pkg = JSON.parse(readFileSync(r.path, 'utf8'));
    assert.deepEqual(pkg.chapters.map((c) => c.n), [1, 2, 3]);
  } finally {
    vip = 0;
  }
});

await test('when everything is blocked the real reason is shown and can be copied', async () => {
  await page.goto(`${siteOrigin}/truyen/than-bi-khoi-phuc/chuong-1`);
  blockAll = true;
  try {
    await runBookmarklet(shortCode);
    const overlay = page.locator('#novel-reader-grabber');
    const inputs = overlay.locator('input[type=number]');
    await inputs.nth(0).fill('2');
    await inputs.nth(1).fill('3');
    await overlay.getByRole('button', { name: 'Bắt đầu tải' }).click();
    await overlay.getByText(/Không tải được chương 2: HTTP 403/).waitFor({ timeout: 120000 });
    await overlay.getByRole('button', { name: /Sao chép chi tiết lỗi/ }).click();
    await page.waitForTimeout(300);
    const report = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(report, /Chương 2 \(.*chuong-2\): HTTP 403/);
  } finally {
    blockAll = false;
  }
});

await test('links with the chapter title: follows "Chương sau" instead of guessing (no HTTP 500)', async () => {
  const run = async (from, to) => {
    await page.goto(`${siteOrigin}/truyen/titled-demo/chuong-1-ky-nang-tranh-hung`);
    await runBookmarklet(shortCode);
    const overlay = page.locator('#novel-reader-grabber');
    const inputs = overlay.locator('input[type=number]');
    await inputs.nth(0).fill(String(from));
    await inputs.nth(1).fill(String(to));
    await overlay.getByRole('button', { name: 'Bắt đầu tải' }).click();
    await overlay.getByText(/^Xong \d+ chương/).waitFor({ timeout: 60000 });
    const status = await overlay.getByText(/^Xong \d+ chương/).innerText();
    const dl = page.waitForEvent('download');
    await overlay.getByRole('button', { name: 'Tải tệp xuống' }).click();
    const d = await dl;
    const path = join(dir, `titled-${from}-${to}.json`);
    await d.saveAs(path);
    return { status, pkg: JSON.parse(readFileSync(path, 'utf8')) };
  };
  const all = await run(1, 50);
  assert.match(all.status, /Xong 4 chương · Không thấy nút “Chương sau” ở chương 4/);
  assert.deepEqual(all.pkg.chapters.map((c) => [c.n, c.title]), [1, 2, 3, 4].map((n) => [n, `Chương ${n}: Tên riêng ${n}`]));
  for (const c of all.pkg.chapters) assert.deepEqual(c.paragraphs, paras(c.n));
  assert.equal(all.pkg.source, `${siteOrigin}/truyen/titled-demo/chuong-{n}`);
  const part = await run(2, 3);
  assert.deepEqual(part.pkg.chapters.map((c) => c.n), [2, 3]);
  assert.deepEqual(part.pkg.next, { n: 4, url: `${siteOrigin}/truyen/titled-demo/chuong-4-ket-thuc-quyen-mot` }, 'real link of the next chapter kept for later');
  assert.equal(all.pkg.next, null);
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
  assert.match(dialogs[0] ?? '', /mở một trang CHƯƠNG/);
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
  assert.ok(text.includes('Phương Bình cùng Diêu Tuấn tụ hợp lần thứ 3,'));
});

await test('a later package of the same novel appends only the new chapters', async () => {
  // Site grows to 10 chapters; grab 7–10 (7, 8 already saved).
  const prev = LAST;
  site.removeAllListeners('request');
  site.on('request', (req, res) => {
    const m = /chuong-(\d+)$/.exec(req.url.split('?')[0]);
    const n = m ? parseInt(m[1], 10) : 0;
    if (!m || n < 1 || n > 10) return res.writeHead(404).end('404');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(chapterPage(n, true));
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
