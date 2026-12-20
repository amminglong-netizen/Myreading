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
    results.push(['FAIL', name, e.message.split('\n').slice(0, 12).join(' ⏎ ')]);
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

await test('imports a novel from a chapter link (proxy mocked) and reads it', async () => {
  const fake = (n) => `<html><head><title>Chương ${n}: Ma Vật ẩn thân ${n} - Thần Bí Khôi Phục - Mê Truyện Chữ</title></head><body>
    <h1>Chương ${n}: Ma Vật ẩn thân ${n}</h1><div>Mục lục</div><div id="chapter-content">
    <p>Ở phía Đông khu căn cứ, Phương Bình cùng Diêu Tuấn tụ hợp lần thứ ${n}.</p>
    <p>Bên đối phương còn có một nữ nhân trẻ tuổi, người mặc áo Tshirt màu hồng.</p>
    <p>“Đây là em họ của ta, Diêu Đồng.”</p>
    <p>Phương Bình gật gật đầu chào hỏi, kỳ thật trong lòng lại âm thầm tính toán chuyện ngày mai phải làm cho xong.</p>
    <p>Gió đêm thổi qua bãi đất trống, mang theo mùi khói xe và tiếng còi xa xa của thành phố đang lên đèn.</p>
    <p>Ba người đứng thêm một lúc rồi cùng nhau đi về phía quán ăn nhỏ ở đầu con hẻm quen thuộc.</p></div></body></html>`;
  await page.route('https://corsproxy.io/**', (route) => {
    const target = decodeURIComponent(new URL(route.request().url()).searchParams.get('url') ?? '');
    const n = parseInt(/chuong-(\d+)/.exec(target)?.[1] ?? '0', 10);
    if (n >= 400 && n <= 405) route.fulfill({ status: 200, contentType: 'text/html', body: fake(n) });
    else route.fulfill({ status: 404, body: 'not found' });
  });
  await page.goto(`${origin}/${REPO}/web/import`);
  await page.getByPlaceholder('https://…/chuong-1').fill('https://metruyenchu.co/truyen/than-bi-khoi-phuc-ta-khong-lam-nguoi/chuong-402');
  await page.getByRole('button', { name: 'Kiểm tra link' }).click();
  await page.getByText('Chương 402: Ma Vật ẩn thân 402').waitFor({ timeout: 15000 });
  await shot('web-10-link-preview.png');
  await page.getByRole('button', { name: /Tải 100 chương/ }).click();
  await page.getByText(/Đã hết chương mới \(dừng ở chương 405\)/).waitFor({ timeout: 30000 });
  await page.goto(`${origin}/${REPO}/web/`);
  await page.getByText('Thần Bí Khôi Phục', { exact: true }).first().click();
  await frame().locator('h1.ch-title', { hasText: 'Chương 402' }).waitFor({ timeout: 15000 });
});

// Opens the reader's Thuần Việt sheet (shows the top bar first if it is hidden).
async function openViet() {
  const b = page.getByRole('button', { name: 'Thuần Việt' });
  for (let i = 0; i < 3; i++) {
    if (!(await b.isVisible())) await page.mouse.click(195, 420);
    try {
      await b.click({ timeout: 4000 });
      return;
    } catch {
      await page.waitForTimeout(500);
    }
  }
  await b.click();
}

await test('Thuần Việt: offline conversion, style, quick edit while reading, switch off restores', async () => {
  let external = 0;
  const count = (r) => {
    if (!r.url().startsWith(origin)) external++;
  };
  page.on('request', count);
  await openViet();
  await page.getByRole('switch').first().click();
  await frame().locator('p', { hasText: 'còn có một phụ nữ trẻ tuổi' }).waitFor({ timeout: 10000 });
  await frame().locator('p', { hasText: 'Phương Bình gật đầu chào hỏi, thật ra trong lòng' }).waitFor({ timeout: 10000 });
  // "Giữ phong cách truyện" keeps Hán Việt words; back to "tự nhiên".
  await page.getByRole('radio', { name: /Sát nghĩa/ }).click();
  await frame().locator('p', { hasText: 'gật đầu chào hỏi, kỳ thật trong lòng' }).waitFor({ timeout: 10000 });
  await page.getByRole('radio', { name: /Thuần Việt tự nhiên/ }).click();
  await frame().locator('p', { hasText: 'gật đầu chào hỏi, thật ra trong lòng' }).waitFor({ timeout: 10000 });
  await shot('web-11-thuan-viet.png');
  await page.getByRole('button', { name: 'Đóng' }).last().click();

  // Quick edit: select a converted word on the page → "Sửa từ" → save → the chapter updates.
  await frame().locator('p', { hasText: 'phụ nữ trẻ tuổi' }).evaluate((p) => {
    const node = [...p.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes('phụ nữ'));
    const i = node.textContent.indexOf('phụ nữ');
    const r = p.ownerDocument.createRange();
    r.setStart(node, i);
    r.setEnd(node, i + 'phụ nữ'.length);
    const sel = p.ownerDocument.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    p.ownerDocument.dispatchEvent(new Event('selectionchange'));
  });
  await page.getByRole('button', { name: 'Sửa từ trong từ điển' }).click();
  await page.getByLabel('Từ gốc trong bản convert').waitFor();
  assert.equal(await page.getByLabel('Từ gốc trong bản convert').inputValue(), 'nữ nhân', 'maps the shown word back to the convert wording');
  await page.getByLabel('Cách viết muốn đọc').fill('cô gái');
  await page.getByRole('button', { name: 'Lưu vào từ điển' }).click();
  await frame().locator('p', { hasText: 'còn có một cô gái trẻ tuổi' }).waitFor({ timeout: 10000 });
  await shot('web-11b-quick-edit.png');
  assert.equal(external, 0, 'no network calls (offline, free)');
  page.off('request', count);

  // Switch off: the original text comes back.
  await openViet();
  await page.getByRole('switch').first().click();
  await frame().locator('p', { hasText: 'còn có một nữ nhân trẻ tuổi' }).waitFor({ timeout: 10000 });
  await page.getByRole('switch').first().click();
  await frame().locator('p', { hasText: 'còn có một cô gái trẻ tuổi' }).waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Đóng' }).last().click();
});

await test('Dictionary screen: search, add, edit, switch off, import with preview, export; survives reload', async () => {
  await page.goto(`${origin}/${REPO}/web/dictionary`);
  await page.getByText('Hoạt động hoàn toàn không cần mạng · lưu trên máy').waitFor({ timeout: 15000 });
  // Search with or without accents finds built-in entries; the quick edit from the reader is listed.
  await page.getByLabel('Tìm trong từ điển').fill('thuc luc');
  await page.getByRole('button', { name: /^thực lực, sức mạnh/ }).waitFor();
  await page.getByLabel('Tìm trong từ điển').fill('nữ nhân');
  await page.getByRole('button', { name: /^nữ nhân, cô gái/ }).waitFor();
  // Add an entry.
  await page.getByLabel('Tìm trong từ điển').fill('');
  await page.getByRole('button', { name: 'Thêm' }).click();
  await page.getByLabel('Từ gốc', { exact: true }).fill('Diêu Đồng');
  await page.getByLabel('Nghĩa', { exact: true }).fill('Diêu Đồng Đồng');
  await page.getByText('Tên riêng', { exact: true }).click();
  await page.getByRole('button', { name: 'Lưu', exact: true }).click();
  await page.getByText('Đã lưu “Diêu Đồng”.').waitFor();
  await page.getByRole('button', { name: 'Của tôi' }).click();
  await page.getByRole('button', { name: /^Diêu Đồng, Diêu Đồng Đồng/ }).click();
  // Edit: add an alternative and a context rule.
  await page.getByLabel('Nghĩa khác').fill('Đồng Đồng');
  await page.getByText('Quy tắc ngữ cảnh').click();
  await page.getByLabel('Không dùng khi ngay trước là').fill('chị');
  await page.getByRole('button', { name: 'Lưu', exact: true }).click();
  await page.getByText('Đã lưu “Diêu Đồng”.').waitFor();
  // Switch off a built-in entry.
  await page.getByRole('button', { name: 'Tất cả' }).click();
  await page.getByLabel('Tìm trong từ điển').fill('thủ cơ');
  await page.getByRole('button', { name: /^thủ cơ, điện thoại/ }).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Tắt mục có sẵn' }).click();
  await page.getByText('Đã tắt “thủ cơ”.').waitFor();
  // Import a TXT file: preview shows new / conflicting entries; apply.
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Nhập tệp' }).click();
  await (await chooser).setFiles({ name: 'goi-thu.txt', mimeType: 'text/plain', buffer: Buffer.from('## category: term\nlinh khí=khí thiêng\nphụ thân=bố\nsai dòng', 'utf8') });
  await page.getByText('Xem trước khi nhập').waitFor();
  await page.getByText('1 dòng lỗi', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Nghĩa phụ' }).click();
  await shot('web-13-dict-import.png');
  await page.getByRole('button', { name: /^Nhập \d+ mục$/ }).click();
  await page.getByText(/Đã nhập 1 mục/).waitFor();
  await page.getByLabel('Tìm trong từ điển').fill('linh khí');
  await page.getByRole('button', { name: /^linh khí, khí thiêng/ }).waitFor();
  // Export my entries as JSON.
  await page.getByRole('button', { name: 'Xuất / sao lưu' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Xuất tệp' }).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), 'tu-dien-cua-toi.json');
  const exported = JSON.parse(await (await import('node:fs/promises')).readFile(await file.path(), 'utf8'));
  assert.ok(exported.dictionary.some((e) => e.source === 'Diêu Đồng' && e.alts?.[0] === 'Đồng Đồng' && e.context?.notBefore?.[0] === 'chị'));
  await page.getByRole('button', { name: 'Đóng' }).last().click();
  await shot('web-14-dictionary.png');
  // Everything is still there after a reload.
  await page.reload();
  await page.getByRole('button', { name: 'Của tôi' }).click();
  await page.getByRole('button', { name: /^Diêu Đồng, Diêu Đồng Đồng/ }).waitFor({ timeout: 15000 });
  // …and the reader uses it.
  await page.goto(`${origin}/${REPO}/web/`);
  await page.getByText('Thần Bí Khôi Phục', { exact: true }).first().click();
  await frame().locator('p', { hasText: 'em họ của ta, Diêu Đồng Đồng' }).waitFor({ timeout: 15000 });
});

await test('Nhập thêm chương: adds chapters from another file to an existing book', async () => {
  await page.goto(`${origin}/${REPO}/web/`);
  // the web novel (Thần Bí Khôi Phục, chương 402–405)
  await page.getByRole('button', { name: 'Chi tiết sách' }).first().waitFor({ timeout: 15000 });
  const n = await page.getByRole('button', { name: 'Chi tiết sách' }).count();
  for (let i = 0; i < n; i++) {
    await page.goto(`${origin}/${REPO}/web/`);
    await page.getByRole('button', { name: 'Chi tiết sách' }).nth(i).click();
    await page.getByText('Xoá sách').waitFor();
    if (await page.getByText('Thần Bí Khôi Phục').count()) break;
  }
  const para = (k, n) => `Đoạn ${k} của chương ${n}: Phương Bình đi qua con hẻm quen thuộc, gió đêm thổi qua bãi đất trống của thành phố.`;
  const txt = [405, 406, 407].map((n) => `Chương ${n}: Đêm dài ${n}\n\n${[1, 2, 3, 4, 5].map((k) => para(k, n)).join('\n\n')}`).join('\n\n');
  const chooser = page.waitForEvent('filechooser', { timeout: 10000 });
  await page.getByText('Nhập thêm chương').click();
  await (await chooser).setFiles({ name: 'than-bi-406-407.txt', mimeType: 'text/plain', buffer: Buffer.from(txt, 'utf8') });
  await page.getByText('than-bi-406-407.txt').waitFor({ timeout: 15000 });
  await page.getByText('chương mới', { exact: true }).waitFor();
  await page.getByText(/Chương mới được xếp theo số chương/).waitFor();
  await shot('web-15-append.png');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Thêm 2 chương' }).click();
  await page.getByText(/^6 chương$/).first().waitFor({ timeout: 15000 });
  await page.getByText('Mục lục').click();
  await page.getByText('Chương 407: Đêm dài 407').waitFor({ timeout: 10000 });
  await page.getByText('Chương 405: Ma Vật ẩn thân 405').waitFor();
  // back to reading the book (the next test continues in the reader)
  await page.goto(`${origin}/${REPO}/web/`);
  await page.getByText('Thần Bí Khôi Phục', { exact: true }).first().click();
  await frame().locator('p').first().waitFor({ timeout: 15000 });
});

await test('Gemini dịch mượt: free key, translate the chapter (API mocked), toggle', async () => {
  const seen = { key: null, model: null, prompt: '', thinking: null };
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const url = route.request().url();
    seen.key = route.request().headers()['x-goog-api-key'];
    if (url.includes('/models?')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-3.8-flash-lite', 'gemma-4-26b-a4b-it', 'gemma-4-31b-it'].map((m) => ({ name: `models/${m}`, supportedGenerationMethods: ['generateContent'] })) }),
      });
    }
    seen.model = /models\/([^:]+):streamGenerateContent/.exec(url)?.[1];
    const body = JSON.parse(route.request().postData());
    seen.prompt = body.systemInstruction?.parts[0].text ?? body.contents[0].parts[0].text;
    seen.thinking = body.generationConfig.thinkingConfig?.thinkingLevel;
    const user = body.contents[0].parts[0].text;
    const lines = [...user.matchAll(/^\[(\d+)\] (.*)$/gm)].map((m) => `[${m[1]}] ✎ ${m[2]}`);
    // Streamed answer (server-sent events), like the real API: a "thought" first, then the text in pieces.
    const half = Math.ceil(lines.length / 2);
    const events = [
      { candidates: [{ content: { parts: [{ text: 'Đang suy nghĩ về bản dịch…', thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: lines.slice(0, half).join('\n') + '\n' }] } }] },
      { candidates: [{ content: { parts: [{ text: lines.slice(half).join('\n') }] }, finishReason: 'STOP' }] },
    ];
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join(''),
    });
  });
  await page.reload();
  await frame().locator('p').first().waitFor({ timeout: 15000 });
  await openViet();
  await page.getByPlaceholder('Dán khoá Gemini (AIza…)').fill('AIzaSyTest-free-key-0123456789');
  await page.getByRole('button', { name: 'Lưu khoá Gemini' }).click();
  await page.getByRole('button', { name: 'Dịch mượt chương này' }).click();
  await page.getByText('✦ Đã có bản dịch mượt').waitFor({ timeout: 15000 });
  assert.equal(seen.key, 'AIzaSyTest-free-key-0123456789');
  assert.equal(seen.model, 'gemma-4-26b-a4b-it', 'Gemma by default (most free requests), fastest variant');
  assert.equal(seen.thinking, 'low');
  assert.match(seen.prompt, /Cánh cửa bật tung sau một cú đá của hắn/);
  await frame().locator('p', { hasText: '✎ Ở phía Đông' }).waitFor({ timeout: 10000 });
  await shot('web-12-gemini.png');
  await page.getByRole('switch').nth(1).click(); // hide the Gemini version
  await frame().locator('p', { hasText: /^Ở phía Đông/ }).waitFor({ timeout: 10000 });
  assert.equal(await frame().locator('p', { hasText: '✎' }).count(), 0);
});

await test('after an update (screen file missing) the app reloads itself instead of a black screen', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  let failed = 0;
  await p.route(/\/_expo\/static\/js\/web\/import-[^/]+\.js/, (route) => (failed++ === 0 ? route.fulfill({ status: 404, body: 'gone' }) : route.continue()));
  await p.goto(`${origin}/${REPO}/web/`);
  await p.getByRole('button', { name: 'Nhập ebook' }).first().click({ timeout: 30000 });
  await p.getByText('Thêm sách từ thiết bị').waitFor({ timeout: 30000 });
  assert.ok(failed >= 2, 'the missing file was requested again after the automatic reload');
  await ctx.close();
});

await test('book detail: delete with confirmation empties the library', async () => {
  await page.goto(`${origin}/${REPO}/web/`);
  await page.getByRole('button', { name: 'Chi tiết sách' }).first().click();
  await page.getByText('Xoá sách').waitFor();
  await shot('web-08-detail.png');
  page.once('dialog', (d) => d.accept());
  await page.getByText('Xoá sách').click();
  await page.waitForURL(/\/web\/?$/, { timeout: 10000 });
  const left = await page.getByRole('button', { name: 'Chi tiết sách' }).count();
  if (left > 0) {
    await page.getByRole('button', { name: 'Chi tiết sách' }).first().click();
    page.once('dialog', (d) => d.accept());
    await page.getByText('Xoá sách').click();
  }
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
