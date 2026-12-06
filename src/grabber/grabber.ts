/**
 * "Lấy truyện" — runs inside Safari on the novel website (started from a bookmarklet).
 * Because it runs on the site itself, it can fetch the following chapters directly
 * (same origin, the user's own browser) — no proxy needed. It extracts the text and
 * saves a .novel.json package that the Novel Reader app imports.
 *
 * Built by scripts/build-runtimes.mjs into public/grabber.js (served next to the web app).
 */
import { chapterUrl, extractChapter, isSubstantial, parseChapterUrl, titleFromSlug, type ExtractedChapter } from '../core/web/extract';
import { buildPackage, packageFileName, type PackageChapter } from '../core/web/package';

const ID = 'novel-reader-grabber';

declare global {
  interface Window {
    __novelReaderGrabber?: boolean;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style: Partial<CSSStyleDeclaration> = {}, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e.style, style);
  if (text !== undefined) e.textContent = text;
  return e;
}

const C = { bg: '#F7F4EE', text: '#1D1B18', muted: '#6F695F', accent: '#9A5B2A', border: '#E5DFD4', danger: '#B3261E' };
const font = '-apple-system, system-ui, "Segoe UI", Roboto, sans-serif';

function button(label: string, primary = true): HTMLButtonElement {
  const b = el('button', {
    font: `600 16px ${font}`,
    padding: '12px 16px',
    borderRadius: '12px',
    border: primary ? '0' : `1px solid ${C.border}`,
    background: primary ? C.accent : '#fff',
    color: primary ? '#fff' : C.text,
    width: '100%',
    cursor: 'pointer',
  }, label);
  b.type = 'button';
  return b;
}

function numberInput(value: number): HTMLInputElement {
  const i = el('input', {
    font: `600 17px ${font}`,
    width: '90px',
    padding: '9px',
    borderRadius: '10px',
    border: `1px solid ${C.border}`,
    textAlign: 'center',
    background: '#fff',
    color: C.text,
  });
  i.type = 'number';
  i.inputMode = 'numeric';
  i.value = String(value);
  return i;
}

/** Real chapter text, not just the page shell (breadcrumb, toolbar, "loading…"). */
const substantial = (c: ExtractedChapter) => isSubstantial(c.paragraphs);

interface Rendered {
  chapter: ExtractedChapter | null;
  note: string;
}

/**
 * The page as a reader sees it: anti-copy sites shuffle paragraphs in the page source and put
 * them back in order with CSS flex/grid "order", or hide decoy text. This returns the HTML with
 * such children in display order and invisible elements removed. Nothing else is moved.
 */
function visualHtml(doc: Document): string {
  const win = doc.defaultView;
  const body = doc.body;
  if (!win || !body) return doc.documentElement.outerHTML;
  const els = Array.from(body.querySelectorAll('*'));
  els.forEach((el, i) => el.setAttribute('data-nr-i', String(i)));
  const hidden: number[] = [];
  const reorder: { parent: number; order: number[] }[] = [];
  try {
    els.forEach((el, i) => {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BR|IMG|SVG)$/i.test(el.tagName)) return;
      const cs = win.getComputedStyle(el);
      const text = (el.textContent ?? '').trim();
      if (text && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.fontSize) === 0 || cs.opacity === '0')) {
        hidden.push(i);
        return;
      }
      // Only undo explicit CSS reordering (flex/grid "order"). Never sort by position: pages laid
      // out in columns or horizontal pages would be scrambled.
      if (!/(flex|grid)/.test(cs.display)) return;
      const kids = Array.from(el.children);
      if (kids.length < 2) return;
      const orders = kids.map((k) => parseInt(win.getComputedStyle(k).order, 10) || 0);
      if (orders.every((o) => o === 0)) return;
      const idx = kids.map((k, j) => ({ id: Number(k.getAttribute('data-nr-i')), o: orders[j], j }));
      idx.sort((x, y) => x.o - y.o || x.j - y.j);
      if (/reverse/.test(cs.flexDirection)) idx.reverse();
      reorder.push({ parent: i, order: idx.map((x) => x.id) });
    });
    const clone = doc.documentElement.cloneNode(true) as HTMLElement;
    const at = (i: number) => clone.querySelector(`[data-nr-i="${i}"]`);
    // Children before parents, so moved subtrees are already in order.
    for (const r of reorder.reverse()) {
      const parent = at(r.parent);
      if (!parent) continue;
      for (const id of r.order) {
        const child = at(id);
        if (child && child.parentElement === parent) parent.appendChild(child);
      }
    }
    for (const id of hidden) at(id)?.remove();
    clone.querySelectorAll(`#${ID}, iframe`).forEach((el) => el.remove());
    clone.querySelectorAll('[data-nr-i]').forEach((el) => el.removeAttribute('data-nr-i'));
    return clone.outerHTML;
  } finally {
    els.forEach((el) => el.removeAttribute('data-nr-i'));
  }
}

/** How chapters are read: the page source (fast), or rendered pages in on-screen order (shuffling sites). */
let mode: 'fetch' | 'frame' = 'fetch';
const frameMode = () => mode === 'frame';

/**
 * Fallback for pages whose story is filled in by JavaScript: open the chapter in a hidden
 * same-origin iframe and read the rendered page.
 */
function renderedChapter(url: string, n: number): Promise<Rendered> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    // A real width so the page lays out like on a phone (needed for on-screen order).
    Object.assign(frame.style, { position: 'fixed', width: '400px', height: '700px', left: '-10000px', top: '0', opacity: '0', pointerEvents: 'none' });
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loadedAt = 0;
    const out: Rendered = { chapter: null, note: 'trang không có nội dung chương' };
    const finish = () => {
      clearTimeout(timer);
      frame.remove();
      resolve(out);
    };
    const poll = () => {
      try {
        const doc = frame.contentDocument;
        if (doc?.body && loadedAt) {
          const c = extractChapter(visualHtml(doc), { expected: n, url });
          if (substantial(c)) {
            out.chapter = c;
            return finish();
          }
        }
      } catch {
        out.note = 'trang chuyển sang tên miền khác';
        return finish();
      }
      if (Date.now() - started > 15000 || (loadedAt && Date.now() - loadedAt > 5000)) return finish();
      timer = setTimeout(poll, 400);
    };
    frame.onload = () => {
      loadedAt = Date.now();
      clearTimeout(timer);
      timer = setTimeout(poll, 300);
    };
    frame.src = url;
    document.body.appendChild(frame);
    timer = setTimeout(poll, 1500);
  });
}

type FetchResult = ExtractedChapter | 'not-found' | { empty: true; detail: string };

const grabLog: string[] = [];
let hadError = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sites limit fast readers: after an empty/limited answer, fetch the next chapters one by one, slower. */
let slowFor = 0;
let setStatus: (text: string) => void = () => undefined;
/** Waits before retrying a chapter the site refused to serve (≈ 1 minute in total). */
const BACKOFF = [3000, 8000, 15000, 30000];

/** Short description of a page without story text (for the error report). */
function describePage(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const text = (doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return `tiêu đề “${doc.title.trim().slice(0, 80)}”, chữ: “${text}”`;
  } catch {
    return '';
  }
}

async function fetchChapter(url: string, n: number): Promise<FetchResult> {
  let pageLoaded = false;
  let note = '';
  for (let attempt = 0; attempt <= BACKOFF.length; attempt++) {
    let wait = BACKOFF[attempt] ?? 0;
    if (mode === 'frame') {
      const r = await renderedChapter(url, n);
      if (r.chapter) return r.chapter;
      note = r.note;
      pageLoaded = true;
    } else try {
      const res = await fetch(url, { credentials: 'include' });
      if (res.status === 404 || res.status === 410) return 'not-found';
      if (res.ok) {
        pageLoaded = true;
        const html = await res.text();
        const c = extractChapter(html, { expected: n, url });
        if (substantial(c)) return c;
        if (attempt === 0) {
          // Story filled in by JavaScript → read the rendered page (once).
          const r = await renderedChapter(url, n);
          if (r.chapter) return r.chapter;
        }
        note = `trang không có nội dung chương (${describePage(html)})`;
      } else {
        note = `HTTP ${res.status}`;
        const after = parseInt(res.headers.get('retry-after') ?? '', 10);
        if ((res.status === 429 || res.status === 503) && Number.isFinite(after)) wait = Math.max(wait, Math.min(after, 60) * 1000);
      }
    } catch (e) {
      note = `lỗi mạng: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (attempt === BACKOFF.length) break;
    // Probably reading too fast for the site: slow down and try again.
    slowFor = 15;
    setStatus(`Trang yêu cầu đọc chậm lại — chờ ${Math.round(wait / 1000)} giây rồi thử lại chương ${n}…`);
    await sleep(wait);
  }
  grabLog.push(`Chương ${n} (${url}): ${note}`);
  hadError = true;
  if (pageLoaded) return { empty: true, detail: note };
  throw new Error(`Không tải được chương ${n}: ${note}.`);
}

/**
 * If the page source has the paragraphs in a different order than the screen (anti-copy
 * shuffling), read every chapter as a rendered page in on-screen order.
 */
async function checkOrder(here: ExtractedChapter): Promise<void> {
  if (!substantial(here)) return;
  try {
    const res = await fetch(location.href, { credentials: 'include' });
    if (!res.ok) return;
    const raw = extractChapter(await res.text(), { expected: null });
    if (!substantial(raw)) return;
    const seen = new Set(here.paragraphs);
    const common = raw.paragraphs.filter((p) => seen.has(p));
    if (common.length < Math.min(raw.paragraphs.length, here.paragraphs.length) * 0.6) return;
    const inScreenOrder = here.paragraphs.filter((p) => common.includes(p));
    if (common.some((p, i) => p !== inScreenOrder[i])) {
      mode = 'frame';
      grabLog.push('Trang xáo trộn thứ tự đoạn trong mã nguồn → đọc theo thứ tự hiển thị trên màn hình (chậm hơn một chút).');
      setStatus('Trang này xáo trộn thứ tự đoạn — đọc theo thứ tự hiển thị…');
    }
  } catch {
    // keep the fast mode
  }
}

function run() {
  if (document.getElementById(ID)) return;
  const parsed = parseChapterUrl(location.href);
  if (!parsed) {
    alert('Novel Reader: hãy mở một trang CHƯƠNG truyện (link dạng …/chuong-123) rồi bấm lại dấu trang “Lấy truyện”.');
    return;
  }
  let here = extractChapter(visualHtml(document), { slug: parsed.slug, expected: parsed.number, url: location.href });
  const novelTitle = here.novelTitle ?? titleFromSlug(parsed.slug);

  const overlay = el('div', {
    position: 'fixed', inset: '0', zIndex: '2147483647', background: 'rgba(20,16,10,.45)',
    display: 'flex', alignItems: 'flex-end', justifyContent: 'center', font: `16px ${font}`,
  });
  overlay.id = ID;
  const card = el('div', {
    background: C.bg, color: C.text, width: '100%', maxWidth: '520px', borderRadius: '20px 20px 0 0',
    padding: '20px 20px calc(20px + env(safe-area-inset-bottom))', boxSizing: 'border-box', display: 'flex',
    flexDirection: 'column', gap: '12px', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 -8px 30px rgba(0,0,0,.2)',
  });
  overlay.appendChild(card);

  const head = el('div', { display: 'flex', alignItems: 'center', gap: '8px' });
  head.appendChild(el('div', { font: `700 19px ${font}`, flex: '1' }, 'Novel Reader · Lấy truyện'));
  const close = el('button', { font: `22px ${font}`, background: 'none', border: '0', color: C.muted, cursor: 'pointer' }, '×');
  close.onclick = () => overlay.remove();
  head.appendChild(close);
  card.appendChild(head);

  const titleInput = el('input', {
    font: `600 16px ${font}`, padding: '10px 12px', borderRadius: '10px', border: `1px solid ${C.border}`, background: '#fff', color: C.text,
  });
  titleInput.value = novelTitle;
  card.appendChild(el('div', { color: C.muted, fontSize: '13px' }, 'Tên truyện'));
  card.appendChild(titleInput);

  const info = el('div', { color: C.muted, fontSize: '14px', lineHeight: '20px' });
  info.textContent = substantial(here)
    ? `Trang này: ${here.title ?? `Chương ${parsed.number}`} (${here.paragraphs.length} đoạn).`
    : 'Chưa đọc được nội dung trang này — vẫn thử tải các chương.';
  card.appendChild(info);

  const range = el('div', { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' });
  const from = numberInput(parsed.number);
  const to = numberInput(parsed.number + 49);
  range.append(el('span', {}, 'Từ chương'), from, el('span', {}, 'đến'), to);
  card.appendChild(range);
  card.appendChild(el('div', { color: C.muted, fontSize: '13px' }, 'Hết truyện thì tự dừng. Giữ màn hình mở trong lúc tải.'));

  const progress = el('div', { height: '6px', borderRadius: '3px', background: C.border, overflow: 'hidden', display: 'none' });
  const bar = el('div', { height: '6px', width: '0%', background: C.accent, transition: 'width .2s' });
  progress.appendChild(bar);
  const status = el('div', { fontSize: '14px', minHeight: '20px' });
  card.append(progress, status);

  const start = button('Bắt đầu tải');
  card.appendChild(start);
  const actions = el('div', { display: 'none', flexDirection: 'column', gap: '10px' });
  card.appendChild(actions);

  let stop = false;
  start.onclick = async () => {
    const a = parseInt(from.value, 10);
    const b = parseInt(to.value, 10);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a || b - a > 3000) {
      status.textContent = 'Khoảng chương không hợp lệ (tối đa 3000 chương mỗi lần).';
      status.style.color = C.danger;
      return;
    }
    start.textContent = 'Dừng lại';
    start.onclick = () => {
      stop = true;
      start.disabled = true;
      start.textContent = 'Đang dừng…';
    };
    progress.style.display = 'block';
    status.style.color = C.text;
    setStatus = (text) => (status.textContent = text);
    slowFor = 0;
    // The page has finished loading by now: read it again.
    here = extractChapter(visualHtml(document), { slug: parsed.slug, expected: parsed.number, url: location.href });
    mode = 'fetch';
    await checkOrder(here);
    const got: PackageChapter[] = [];
    let ended = '';
    const total = b - a + 1;
    let lastNext: { n: number; url: string } | null = null;
    try {
      const progressText = () => `Đã lấy ${got.length}/${total} chương · ${got[got.length - 1]?.title ?? ''}`;
      const accept = (n: number, r: FetchResult): boolean => {
        if (r === 'not-found') {
          ended = `Hết chương ở ${n - 1}.`;
          return false;
        }
        if ('empty' in r) {
          ended = `Chương ${n} không lấy được nội dung (${r.detail}) — đã dừng ở đây. Lần sau bấm lại từ chương ${n}.`;
          return false;
        }
        if (n >= a) {
          got.push({ n, title: r.title ?? `Chương ${n}`, paragraphs: r.paragraphs });
          lastNext = r.nextUrl ? { n: parseChapterUrl(r.nextUrl)?.number ?? n + 1, url: r.nextUrl } : null;
        }
        return true;
      };
      if (!parsed.titled) {
        // Links like …/chuong-123: fetch 3 chapters at a time (one at a time while the site wants us slower).
        for (let n = a; n <= b && !stop && !ended; ) {
          const nums = (slowFor > 0 || frameMode() ? [n] : [n, n + 1, n + 2]).filter((k) => k <= b);
          n += nums.length;
          const results = await Promise.all(
            nums.map((k) => (k === parsed.number && substantial(here) ? Promise.resolve<FetchResult>(here) : fetchChapter(chapterUrl(parsed.template, k), k))),
          );
          for (let i = 0; i < results.length; i++) if (!accept(nums[i], results[i])) break;
          bar.style.width = `${Math.round((got.length / total) * 100)}%`;
          status.textContent = progressText() + (slowFor > 0 ? ' (đang tải chậm theo yêu cầu của trang)' : '');
          if (slowFor > 0) slowFor -= nums.length;
          await sleep(slowFor > 0 ? 1500 : 200);
        }
      } else if (a < parsed.number) {
        ended = `Trang này có tên chương trong link nên phải bắt đầu từ chương đang mở. Hãy mở chương ${a} rồi bấm lại.`;
      } else {
        // Links like …/chuong-2-ten-chuong: follow each page's "next chapter" link.
        let n = parsed.number;
        let url: string = location.href;
        let first: ExtractedChapter | null = substantial(here) ? here : null;
        while (!stop && n <= b) {
          const r: FetchResult = first ?? (await fetchChapter(url, n));
          first = null;
          if (!accept(n, r)) break;
          bar.style.width = `${Math.round((got.length / total) * 100)}%`;
          status.textContent = n < a ? `Đang đi tới chương ${a}… (chương ${n})` : progressText();
          const next = (r as ExtractedChapter).nextUrl;
          if (!next) {
            if (n < b) ended = `Không thấy nút “Chương sau” ở chương ${n} — có thể đã hết truyện.`;
            break;
          }
          n = parseChapterUrl(next)?.number ?? n + 1;
          url = next;
          if (slowFor > 0) slowFor--;
          await sleep(slowFor > 0 ? 1500 : 100);
        }
      }
    } catch (e) {
      ended = `${e instanceof Error ? e.message : e} Đã dừng.`;
    }
    start.style.display = 'none';
    if (hadError) {
      const copyLog = button('Sao chép chi tiết lỗi (gửi cho người hỗ trợ)', false);
      copyLog.onclick = () => {
        const report = [`Trang: ${location.href}`, `Trình duyệt: ${navigator.userAgent}`, ...grabLog].join('\n');
        navigator.clipboard?.writeText(report).then(
          () => (copyLog.textContent = 'Đã sao chép ✓'),
          () => prompt('Sao chép nội dung này:', report),
        );
      };
      actions.appendChild(copyLog);
      actions.style.display = 'flex';
    }
    if (!got.length) {
      status.textContent = ended || 'Không lấy được chương nào.';
      status.style.color = C.danger;
      return;
    }
    const pkg = buildPackage({
      title: titleInput.value.trim() || novelTitle,
      author: here.author,
      source: parsed.template,
      host: location.hostname,
      chapters: got,
      next: lastNext,
    });
    const name = packageFileName(pkg, parsed.slug);
    const blob = new Blob([JSON.stringify(pkg)], { type: 'application/json' });
    status.textContent = `Xong ${got.length} chương${ended ? ` · ${ended}` : ''}. Lưu tệp rồi mở Novel Reader → Nhập ebook → Chọn tệp.`;

    const file = typeof File !== 'undefined' ? new File([blob], name, { type: 'application/json' }) : null;
    if (file && navigator.canShare?.({ files: [file] })) {
      const share = button('Lưu vào Tệp / Chia sẻ');
      share.onclick = () => navigator.share({ files: [file], title: pkg.title }).catch(() => undefined);
      actions.appendChild(share);
    }
    const dl = button('Tải tệp xuống', !actions.childElementCount);
    dl.onclick = () => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    actions.appendChild(dl);
    actions.style.display = 'flex';
  };

  document.body.appendChild(overlay);
}

if (!window.__novelReaderGrabber) {
  window.__novelReaderGrabber = true;
}
run();
