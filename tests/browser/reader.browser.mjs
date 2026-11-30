#!/usr/bin/env node
/**
 * Browser test for the reader runtime (the code that runs inside the reader WebView).
 * Runs in real Chrome (WebKit/Blink layout is what matters for CSS-column pagination)
 * with a phone-sized viewport and touch, and simulates the React Native bridge.
 *
 *   node tests/browser/reader.browser.mjs [--screenshots <dir>]
 *
 * Requires Playwright + Chrome (set PLAYWRIGHT_PATH / CHROME_PATH if not in default locations).
 */
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? '/opt/npm-tools/node_modules/playwright');
const shotsDir = process.argv.includes('--screenshots') ? process.argv[process.argv.indexOf('--screenshots') + 1] : null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

const htmlTs = readFileSync(join(root, 'src/reader/readerHtml.ts'), 'utf8');
const css = /const CSS = `([\s\S]*?)`;/.exec(htmlTs)[1];
const runtime = readFileSync(join(root, 'src/reader/runtime/readerRuntime.js'), 'utf8');
const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>${css}</style></head><body><div id="viewport"><div id="flow"></div></div>
<script>window.__msgs=[];window.ReactNativeWebView={postMessage:function(m){window.__msgs.push(JSON.parse(m));}};</script>
<script>${runtime}</script></body></html>`;

const words = 'gió núi thổi qua rặng tre xanh mướt mặt hồ phẳng lặng như gương trời chiều nhuộm màu đỏ thẫm lão nhân chống gậy bước chậm rãi trên con đường đá cũ thiếu niên ngẩng đầu nhìn về phía xa nơi mây trắng vờn quanh đỉnh núi'.split(' ');
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function para(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(words[Math.floor(rnd() * words.length)]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return out.join(' ') + '.';
}
function chapter(index, count) {
  return {
    id: `ch${index}`,
    index,
    title: `Chương ${index + 1}: Tiên Lộ`,
    paragraphs: Array.from({ length: count }, (_, i) => (i % 5 === 3 ? '- ' : '') + `[${index}.${i}] ` + para(20 + Math.floor(rnd() * 60))),
    marks: [],
  };
}

const SETTINGS = {
  fg: '#3B2F22', bg: '#F4ECD8', muted: '#8C7A62', accent: '#9A5B2A', mark: 'rgba(230,170,60,.45)',
  fontFamily: 'Georgia, serif', fontSize: 19, fontWeight: 400, lineHeight: 1.65, letterSpacing: 0,
  paragraphSpacing: 0.7, textAlign: 'justify', indent: false, paddingH: 22, paddingTop: 70, paddingBottom: 60,
  tapZones: true, pageAnimation: false,
};

let seq = 0;
const send = (page, msg) => page.evaluate((m) => window.__readerReceive(JSON.stringify(m)), { ...msg, seq: ++seq });
const lastMsg = (page, type) =>
  page.evaluate((t) => [...window.__msgs].reverse().find((m) => m.type === t) ?? null, type);
const settle = (page, ms = 350) => page.waitForTimeout(ms);
const clearMsgs = (page) => page.evaluate(() => (window.__msgs.length = 0));

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (e) {
    results.push(['FAIL', name, e.message]);
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await context.newPage();
await page.setContent(html);
await page.waitForFunction(() => window.__msgs.some((m) => m.type === 'ready'));

const ch0 = chapter(0, 80);
const ch1 = chapter(1, 40);
const ch2 = chapter(2, 40);

await test('loads a chapter in paginated mode and paginates to screen size', async () => {
  await send(page, { type: 'settings', settings: SETTINGS, mode: 'paginated', dir: 'ltr' });
  await send(page, { type: 'load', chapter: ch0, anchor: null, at: 'start' });
  await settle(page);
  const pos = await lastMsg(page, 'position');
  assert.ok(pos, 'position reported');
  assert.equal(pos.page, 0);
  assert.ok(pos.pages > 5, `expected many pages, got ${pos.pages}`);
  assert.equal(pos.anchor.ch, 0);
  if (shotsDir) await page.screenshot({ path: join(shotsDir, '01-paginated-sepia.png') });
});

await test('all text is present in the DOM exactly once and in order', async () => {
  const texts = await page.evaluate(() => [...document.querySelectorAll('#flow p')].map((p) => p.textContent));
  assert.deepEqual(texts, ch0.paragraphs);
});

await test('pages never cut a line: every line box sits fully inside one page', async () => {
  const bad = await page.evaluate(() => {
    const vw = innerWidth;
    const flow = document.getElementById('flow');
    const top = flow.getBoundingClientRect().top;
    const height = flow.getBoundingClientRect().height;
    const r = document.createRange();
    let problems = 0;
    for (const p of document.querySelectorAll('#flow p')) {
      r.selectNodeContents(p);
      for (const rect of r.getClientRects()) {
        if (rect.width === 0) continue;
        if (rect.top < top - 1 || rect.bottom > top + height + 1) problems++;
        const startPage = Math.floor((rect.left + 1) / vw);
        const endPage = Math.floor((rect.right - 1) / vw);
        if (startPage !== endPage) problems++;
      }
    }
    return problems;
  });
  assert.equal(bad, 0);
});

await test('next/prev change pages and report a moving anchor', async () => {
  const before = await lastMsg(page, 'position');
  await send(page, { type: 'next' });
  await send(page, { type: 'next' });
  await send(page, { type: 'next' });
  await settle(page);
  const after = await lastMsg(page, 'position');
  assert.equal(after.page, 3);
  assert.ok(after.anchor.i > before.anchor.i, 'anchor moved forward');
  await send(page, { type: 'prev' });
  await settle(page);
  assert.equal((await lastMsg(page, 'position')).page, 2);
});

await test('font size change re-paginates and keeps the reading position', async () => {
  const before = await lastMsg(page, 'position');
  await send(page, { type: 'settings', settings: { ...SETTINGS, fontSize: 26 }, mode: 'paginated', dir: 'ltr' });
  await settle(page);
  const after = await lastMsg(page, 'position');
  assert.ok(after.pages > before.pages, 'more pages with bigger font');
  // The first visible text after reflow must be at (or just before) the old anchor.
  assert.ok(after.anchor.i <= before.anchor.i && after.anchor.i >= before.anchor.i - 1, `anchor ${before.anchor.i} -> ${after.anchor.i}`);
  const visible = await page.evaluate((a) => {
    const p = document.querySelector(`[data-i="${a.i}"]`);
    return [...p.getClientRects()].some((r) => r.left >= 0 && r.right <= innerWidth + 1);
  }, before.anchor);
  assert.ok(visible, 'old anchor paragraph is on the current page');
  await send(page, { type: 'settings', settings: SETTINGS, mode: 'paginated', dir: 'ltr' });
  await settle(page);
});

await test('switching to continuous mode keeps the position, and back again', async () => {
  const before = await lastMsg(page, 'position');
  await send(page, { type: 'settings', settings: SETTINGS, mode: 'continuous', dir: 'ltr' });
  await settle(page);
  const cont = await lastMsg(page, 'position');
  assert.equal(cont.anchor.ch, before.anchor.ch);
  assert.ok(Math.abs(cont.anchor.i - before.anchor.i) <= 1, `continuous anchor ${cont.anchor.i} vs ${before.anchor.i}`);
  assert.ok(cont.scrollY > 0, 'scrolled into the chapter');
  if (shotsDir) await page.screenshot({ path: join(shotsDir, '02-continuous.png') });
  await send(page, { type: 'settings', settings: SETTINGS, mode: 'paginated', dir: 'ltr' });
  await settle(page);
  const back = await lastMsg(page, 'position');
  assert.ok(Math.abs(back.anchor.i - before.anchor.i) <= 1, `paginated anchor ${back.anchor.i} vs ${before.anchor.i}`);
});

await test('reaching the last page asks for the next chapter (edge event)', async () => {
  const pos = await lastMsg(page, 'position');
  await clearMsgs(page);
  for (let i = pos.page; i < pos.pages + 1; i++) await send(page, { type: 'next' });
  await settle(page);
  const edge = await lastMsg(page, 'edge');
  assert.equal(edge?.dir, 'next');
});

await test('loading the previous chapter at its end shows its last page', async () => {
  await send(page, { type: 'load', chapter: ch1, anchor: null, at: 'end' });
  await settle(page);
  const pos = await lastMsg(page, 'position');
  assert.equal(pos.anchor.ch, 1);
  assert.equal(pos.page, pos.pages - 1);
  assert.equal(pos.atEnd, true);
});

await test('restores an exact anchor (paragraph + character offset)', async () => {
  await send(page, { type: 'load', chapter: ch0, anchor: { ch: 0, id: 'ch0', i: 50, off: 40 }, at: 'start' });
  await settle(page);
  const pos = await lastMsg(page, 'position');
  const onPage = await page.evaluate(() => {
    const p = document.querySelector('[data-i="50"]');
    const r = document.createRange();
    r.setStart(p.firstChild, 40);
    r.setEnd(p.firstChild, 41);
    const rect = r.getClientRects()[0];
    return rect.left >= 0 && rect.right <= innerWidth;
  });
  assert.ok(onPage, 'character 40 of paragraph 50 is visible');
  assert.ok(pos.anchor.i <= 50 && pos.anchor.i >= 47, `anchor ${pos.anchor.i}`);
});

await test('swipe left turns the page (touch gesture)', async () => {
  const before = await lastMsg(page, 'position');
  const cdp = await context.newCDPSession(page);
  const touch = async (type, x, y) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', 300, 400);
  for (let x = 280; x >= 120; x -= 40) await touch('touchMove', x, 402);
  await touch('touchEnd', 120, 402);
  await settle(page, 500);
  const after = await lastMsg(page, 'position');
  assert.equal(after.page, before.page + 1);
});

await test('tap on the right edge turns the page, tap in the centre toggles the UI', async () => {
  const before = await lastMsg(page, 'position');
  await clearMsgs(page);
  await page.touchscreen.tap(370, 420);
  await settle(page);
  assert.equal((await lastMsg(page, 'position')).page, before.page + 1);
  await page.touchscreen.tap(195, 420);
  await settle(page, 200);
  assert.ok(await lastMsg(page, 'tap'));
});

await test('text selection returns exact paragraph offsets and highlights apply', async () => {
  await send(page, { type: 'load', chapter: ch2, anchor: null, at: 'start' });
  await settle(page);
  await page.evaluate(() => {
    const p = document.querySelector('[data-i="1"]');
    const r = document.createRange();
    r.setStart(p.firstChild, 5);
    r.setEnd(p.firstChild, 25);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  });
  await send(page, { type: 'getSelection', reqId: 99 });
  await settle(page, 100);
  const sel = await lastMsg(page, 'selection');
  assert.equal(sel.selection.anchor.i, 1);
  assert.equal(sel.selection.start, 5);
  assert.equal(sel.selection.end, 25);
  assert.equal(sel.selection.text, ch2.paragraphs[1].slice(5, 25));
  await send(page, { type: 'addMark', chapterId: 'ch2', mark: { id: 'm1', i: 1, start: 5, end: 25 } });
  const marked = await page.evaluate(() => document.querySelector('mark[data-mark="m1"]')?.textContent);
  assert.equal(marked, ch2.paragraphs[1].slice(5, 25));
  // Marks must not change the text content (copy must stay identical).
  const text = await page.evaluate(() => document.querySelector('[data-i="1"]').textContent);
  assert.equal(text, ch2.paragraphs[1]);
  await send(page, { type: 'removeMark', id: 'm1' });
  assert.equal(await page.evaluate(() => document.querySelectorAll('mark').length), 0);
});

await test('selected text copies with Vietnamese diacritics and paragraph breaks', async () => {
  const copied = await page.evaluate(() => {
    const ps = document.querySelectorAll('#flow p');
    const r = document.createRange();
    r.setStart(ps[0].firstChild, 0);
    r.setEnd(ps[2].firstChild, ps[2].firstChild.length);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    return getSelection().toString();
  });
  assert.ok(copied.includes(ch2.paragraphs[0]) && copied.includes(ch2.paragraphs[2]));
  assert.ok(/\n/.test(copied), 'paragraph breaks preserved');
  assert.ok(!copied.includes('Chương 3'), 'chapter title not included in a body selection');
  await send(page, { type: 'clearSelection' });
});

await test('continuous mode streams following chapters and trims old ones', async () => {
  await send(page, { type: 'settings', settings: SETTINGS, mode: 'continuous', dir: 'ltr' });
  await send(page, { type: 'load', chapter: ch0, anchor: null, at: 'start' });
  await settle(page);
  await clearMsgs(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settle(page);
  assert.equal((await lastMsg(page, 'edge'))?.dir, 'next');
  const scrollInto = (idx) =>
    page.evaluate((i) => {
      const sec = document.querySelector(`section.chapter[data-ch="${i}"]`);
      window.scrollTo(0, sec.offsetTop + sec.offsetHeight * 0.6);
    }, idx);
  await send(page, { type: 'append', chapter: ch1 });
  await scrollInto(1);
  await send(page, { type: 'append', chapter: ch2 });
  await scrollInto(2);
  await send(page, { type: 'append', chapter: chapter(3, 30) });
  await settle(page);
  const sections = await page.evaluate(() => [...document.querySelectorAll('section.chapter')].map((s) => +s.dataset.ch));
  assert.deepEqual(sections, [1, 2, 3]);
  assert.deepEqual((await lastMsg(page, 'sections')).list, [1, 2, 3]);
  const pos = await lastMsg(page, 'position');
  assert.equal(pos.anchor.ch, 2, 'still reading chapter 3 after the first chapter was trimmed');
  if (shotsDir) await page.screenshot({ path: join(shotsDir, '03-continuous-boundary.png') });
});

await test('right-to-left page direction moves forward with a right swipe', async () => {
  await send(page, { type: 'settings', settings: SETTINGS, mode: 'paginated', dir: 'rtl' });
  await send(page, { type: 'load', chapter: ch0, anchor: null, at: 'start' });
  await settle(page);
  await send(page, { type: 'next' });
  await send(page, { type: 'next' });
  await settle(page);
  const pos = await lastMsg(page, 'position');
  assert.equal(pos.page, 2);
  const visible = await page.evaluate((a) => {
    const p = document.querySelector(`[data-i="${a.i}"]`);
    return [...p.getClientRects()].some((r) => r.right > 0 && r.left < innerWidth);
  }, pos.anchor);
  assert.ok(visible, 'reported anchor is on screen in RTL');
  await send(page, { type: 'settings', settings: SETTINGS, mode: 'paginated', dir: 'ltr' });
});

await test('dark and AMOLED themes render (screenshots)', async () => {
  await send(page, { type: 'settings', settings: { ...SETTINGS, bg: '#000000', fg: '#BDBAB2', muted: '#77746D' }, mode: 'paginated', dir: 'ltr' });
  await send(page, { type: 'load', chapter: ch1, anchor: null, at: 'start' });
  await settle(page);
  if (shotsDir) await page.screenshot({ path: join(shotsDir, '04-amoled.png') });
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(bg, 'rgb(0, 0, 0)');
});

await test('a 3,000-paragraph chapter loads and paginates quickly', async () => {
  const big = chapter(9, 3000);
  const t0 = Date.now();
  await send(page, { type: 'settings', settings: SETTINGS, mode: 'paginated', dir: 'ltr' });
  await send(page, { type: 'load', chapter: big, anchor: { ch: 9, id: 'ch9', i: 2500, off: 0 }, at: 'start' });
  await settle(page, 400);
  const pos = await lastMsg(page, 'position');
  const ms = Date.now() - t0 - 400;
  assert.ok(pos.anchor.i >= 2497 && pos.anchor.i <= 2500, `anchor ${pos.anchor.i}`);
  assert.ok(ms < 3000, `took ${ms} ms`);
  results.push(['INFO', `3000-paragraph chapter: ${pos.pages} pages, load+jump ~${Math.max(0, ms)} ms`]);
});

await browser.close();
for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.filter((r) => r[0] === 'PASS').length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
