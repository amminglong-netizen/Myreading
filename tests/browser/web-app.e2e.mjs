#!/usr/bin/env node
/**
 * End-to-end test of the web build exactly as GitHub Pages serves it
 * (repo root mounted at /<repo>/, unknown paths → 404.html).
 *
 *   npm run build:web && node tests/browser/web-app.e2e.mjs [--screenshots <dir>]
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? '/opt/npm-tools/node_modules/playwright');
const REPO = process.env.PAGES_REPO ?? 'Myreading';
const shots = process.argv.includes('--screenshots') ? process.argv[process.argv.indexOf('--screenshots') + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.css': 'text/css' };
const server = createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (!url.startsWith(`/${REPO}/`)) {
    res.writeHead(404).end('not found');
    return;
  }
  let p = join(root, url.slice(REPO.length + 2));
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) {
    res.writeHead(404, { 'content-type': 'text/html' }).end(readFileSync(join(root, '404.html')));
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' }).end(readFileSync(p));
});
await new Promise((r) => server.listen(0, r));
const origin = `http://localhost:${server.address().port}`;

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (e) {
    results.push(['FAIL', name, e.message.split('\n')[0]]);
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  permissions: ['clipboard-read', 'clipboard-write'],
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const shot = (name) => (shots ? page.screenshot({ path: join(shots, name) }) : Promise.resolve());

await test('root URL redirects to the app and shows the empty library', async () => {
  await page.goto(`${origin}/${REPO}/`);
  await page.waitForURL(`**/${REPO}/web/**`);
  await page.getByText('Thư viện đang trống').waitFor({ timeout: 30000 });
  await shot('web-01-empty.png');
});

await test('every file of the web build is committed (nothing hidden by .gitignore)', async () => {
  const { execSync } = await import('node:child_process');
  const ignored = execSync('git ls-files --others --ignored --exclude-standard web', { cwd: root }).toString().trim();
  assert.equal(ignored, '', `ignored files in web/: ${ignored.split('\n').slice(0, 3).join(', ')}`);
});

await test('icon font loads (icons are not empty squares)', async () => {
  await page.waitForFunction(() => [...document.fonts].some((f) => /ionicons/i.test(f.family) && f.status === 'loaded'), null, { timeout: 15000 });
});

await test('imports a PDF through the file picker and processes it', async () => {
  await page.getByRole('button', { name: 'Nhập ebook' }).first().click();
  await page.getByText('Thêm sách từ thiết bị').waitFor();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Chọn tệp' }).click();
  await (await chooser).setFiles(join(root, 'tests/fixtures/pdf/vi_text.pdf'));
  await page.getByText('vi_text.pdf').waitFor();
  await shot('web-02-import.png');
  await page.getByRole('button', { name: /Nhập 1 tệp/ }).click();
  await page.getByText('Hoàn tất').waitFor({ timeout: 90000 });
  await shot('web-03-processing.png');
});

await test('library lists the book with chapters and pages', async () => {
  await page.goto(`${origin}/${REPO}/web/`);
  await page.getByText(/9 chương · 18 trang/).waitFor({ timeout: 20000 });
  await shot('web-04-library.png');
});

const frame = () => page.frameLocator('iframe[title="content"]');

await test('opens the reader and shows chapter text in paginated mode', async () => {
  await page.getByText('vi text', { exact: true }).first().click();
  await frame().locator('h1.ch-title').first().waitFor({ timeout: 20000 });
  const text = await frame().locator('#flow').innerText();
  assert.ok(text.length > 80, 'chapter text visible');
  await page.waitForTimeout(600);
  await shot('web-05-reader.png');
});

await test('tapping the right edge turns the page and progress is saved', async () => {
  const quiet = page.getByText(/^\d+\/\d+ · /);
  await quiet.waitFor();
  const before = await quiet.innerText();
  await page.mouse.click(375, 420);
  await page.waitForTimeout(700);
  const after = await quiet.innerText();
  assert.notEqual(after, before);
  await page.waitForTimeout(800); // progress save debounce
});

await test('chrome menu opens with a centre tap; table of contents jumps to chapter 3', async () => {
  await page.mouse.click(195, 420);
  await page.getByRole('button', { name: 'Mục lục' }).waitFor();
  await shot('web-06-chrome.png');
  await page.getByRole('button', { name: 'Mục lục' }).click();
  await page.getByText('Chương 3: Gió Núi').last().click();
  await frame().locator('h1.ch-title', { hasText: 'Chương 3' }).waitFor({ timeout: 10000 });
  await page.waitForTimeout(800);
});

await test('switching to continuous mode keeps the chapter', async () => {
  await page.mouse.click(195, 420);
  await page.getByRole('button', { name: 'Cuộn dọc' }).click();
  await page.waitForTimeout(800);
  const cls = await frame().locator('html').getAttribute('class');
  assert.equal(cls, 'continuous');
  assert.ok(await frame().locator('h1.ch-title', { hasText: 'Chương 3' }).isVisible());
  await shot('web-07-continuous.png');
});

await test('reading position survives a full reload (IndexedDB)', async () => {
  await page.waitForTimeout(800);
  await page.reload();
  await frame().locator('h1.ch-title').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(500);
  assert.ok(await frame().locator('h1.ch-title', { hasText: 'Chương 3' }).count());
});

await test('copy chapter puts the text on the clipboard', async () => {
  await page.mouse.click(195, 420);
  await page.getByRole('button', { name: 'Sao chép', exact: true }).click();
  await page.getByText('Chương hiện tại', { exact: true }).click();
  await page.getByText(/Đã sao chép chương/).waitFor({ timeout: 5000 });
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(clip.startsWith('Chương 3: Gió Núi'), clip.slice(0, 40));
  assert.ok(clip.includes('(c3p1)'));
});

await test('copy a chapter range shows chapter numbers and copies those chapters', async () => {
  await page.mouse.click(195, 420);
  await page.getByRole('button', { name: 'Sao chép', exact: true }).click();
  await page.getByText('5 chương từ đây').waitFor();
  await page.getByText(/^Chương 3–7$/).waitFor(); // quick option shows the range
  const inputs = page.locator('input[inputmode="numeric"]');
  await inputs.nth(0).fill('2');
  await inputs.nth(1).fill('4');
  await page.getByText(/Chương 2–4 · 3 chương/).waitFor();
  await shot('web-09-copy-range.png');
  await page.getByRole('button', { name: 'Sao chép khoảng này' }).click();
  await page.getByText(/Đã sao chép Chương 2–4 \(3 chương\)/).waitFor({ timeout: 5000 });
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(clip.startsWith('Chương 2: Khởi Đầu'), clip.slice(0, 30));
  assert.ok(clip.includes('Chương 4: Kiếm Gỗ') && !clip.includes('Chương 5: Trăng Lạnh'));
});

await test('deep link refresh works (GitHub Pages 404 fallback)', async () => {
  const url = page.url();
  assert.ok(url.includes('/reader/'), url);
  const res = await page.goto(url);
  assert.equal(res.status(), 404); // served by 404.html, still renders the app
  await frame().locator('h1.ch-title').first().waitFor({ timeout: 20000 });
});

await test('book detail: delete with confirmation empties the library', async () => {
  await page.goto(`${origin}/${REPO}/web/`);
  await page.getByRole('button', { name: 'Chi tiết sách' }).first().click();
  await page.getByText('Xoá sách').waitFor();
  await shot('web-08-detail.png');
  page.once('dialog', (d) => d.accept());
  await page.getByText('Xoá sách').click();
  await page.getByText('Thư viện đang trống').waitFor({ timeout: 10000 });
});

await browser.close();
server.close();
const relevant = errors.filter((e) => !/favicon|DevTools|ResizeObserver|Download the React DevTools/.test(e));
for (const r of results) console.log(r.join('  '));
if (relevant.length) console.log('\nBrowser errors:\n' + [...new Set(relevant)].slice(0, 10).join('\n'));
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
