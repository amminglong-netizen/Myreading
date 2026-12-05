/**
 * "Lấy truyện" — runs inside Safari on the novel website (started from a bookmarklet).
 * Because it runs on the site itself, it can fetch the following chapters directly
 * (same origin, the user's own browser) — no proxy needed. It extracts the text and
 * saves a .novel.json package that the Novel Reader app imports.
 *
 * Built by scripts/build-runtimes.mjs into public/grabber.js (served next to the web app).
 */
import { chapterUrl, extractChapter, isSubstantial, parseChapterUrl, storyChars, titleFromSlug, type ExtractedChapter } from '../core/web/extract';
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
  /** Why nothing usable was found (for the error report). */
  note: string;
  /** The page itself opened (so the problem is the content, not the connection). */
  opened: boolean;
  notFound: boolean;
}

/**
 * Opens the chapter in a hidden same-origin iframe — like a normal page visit — and reads the
 * rendered page. Works when the story is filled in by JavaScript, and when the site blocks
 * script requests (fetch) but not page visits (anti-bot / Cloudflare).
 */
function renderedChapter(url: string, n: number): Promise<Rendered> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    Object.assign(frame.style, { position: 'fixed', width: '1px', height: '1px', left: '-10px', top: '-10px', opacity: '0', pointerEvents: 'none' });
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loadedAt = 0;
    let lastLen = -1;
    let stable = 0;
    const out: Rendered = { chapter: null, note: 'trang không mở được trong khung ẩn', opened: false, notFound: false };
    const finish = () => {
      clearTimeout(timer);
      frame.remove();
      resolve(out);
    };
    const poll = () => {
      let challenge = false;
      try {
        const doc = frame.contentDocument;
        if (doc?.body && loadedAt) {
          const html = doc.documentElement.outerHTML;
          const c = extractChapter(html, { expected: n });
          if (substantial(c)) {
            // Some sites add the text in several steps: wait until it stops growing.
            const len = storyChars(c.paragraphs);
            stable = len === lastLen ? stable + 1 : 0;
            lastLen = len;
            out.chapter = c;
            if (stable >= 3 || Date.now() - loadedAt > 12000) return finish();
            timer = setTimeout(poll, 500);
            return;
          }
          challenge = /just a moment|checking your browser|cf-chl|challenge-platform|ddos-guard/i.test(html);
          out.notFound = !challenge && /\b404\b|không tìm thấy|not found/i.test(doc.title);
          out.opened = !challenge;
          out.note = challenge ? 'trang đang kiểm tra chống bot (Cloudflare)' : out.notFound ? 'trang báo không tìm thấy' : 'trang mở được nhưng không có nội dung chương';
        }
      } catch {
        out.note = 'trang chuyển sang tên miền khác hoặc chặn khung';
        return finish();
      }
      // Scripts get a few seconds after load (a bot check gets longer).
      const wait = challenge ? 20000 : 7000;
      if (Date.now() - started > 30000 || (loadedAt && Date.now() - loadedAt > wait)) return finish();
      timer = setTimeout(poll, 500);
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

/** How chapters are loaded: direct requests (fast) or page visits in a hidden frame (sites that block requests). */
let mode: 'fetch' | 'frame' = 'fetch';
const grabLog: string[] = [];
let hadError = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchChapter(template: string, n: number): Promise<FetchResult> {
  const url = chapterUrl(template, n);
  const notes: string[] = [];
  let pageLoaded = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    let wait = 3000 * (attempt + 1);
    let fetchBlocked = false;
    if (mode === 'fetch') {
      try {
        const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
        if (res.status === 404 || res.status === 410) return 'not-found';
        if (res.ok) {
          pageLoaded = true;
          const c = extractChapter(await res.text(), { expected: n });
          if (substantial(c)) return c;
          notes.push('tải được trang nhưng chưa có chữ');
        } else {
          fetchBlocked = true;
          notes.push(`HTTP ${res.status}`);
          if (res.status === 429 || res.status === 503) {
            const after = parseInt(res.headers.get('retry-after') ?? '', 10);
            wait = Number.isFinite(after) ? Math.min(after, 60) * 1000 : 15000 * (attempt + 1);
          }
        }
      } catch (e) {
        fetchBlocked = true;
        notes.push(`lỗi mạng: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const r = await renderedChapter(url, n);
    if (r.chapter) {
      if (fetchBlocked && mode === 'fetch') {
        mode = 'frame';
        grabLog.push(`Trang chặn tải trực tiếp (${notes[notes.length - 1]}) → chuyển sang mở từng trang.`);
      }
      return r.chapter;
    }
    notes.push(r.note);
    if (mode === 'frame') {
      // Nothing usable in the page: ask the server directly to learn why (end of novel, blocked…).
      try {
        const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
        if (res.status === 404 || res.status === 410) return 'not-found';
        if (!res.ok) {
          fetchBlocked = true;
          notes.push(`HTTP ${res.status}`);
        }
      } catch {
        // the frame result stands
      }
    }
    if (r.notFound && (mode === 'frame' || pageLoaded)) return 'not-found';
    // A page that opens while direct requests are refused is most likely an error/blocked page.
    pageLoaded = pageLoaded || (r.opened && !fetchBlocked);
    await sleep(wait);
  }
  // Server answers (HTTP codes) first: they are the most telling.
  const detail = [...new Set(notes)].sort((x, y) => Number(!x.startsWith('HTTP')) - Number(!y.startsWith('HTTP'))).join('; ');
  grabLog.push(`Chương ${n} (${url}): ${detail}`);
  hadError = true;
  if (pageLoaded) return { empty: true, detail };
  throw new Error(`Không tải được chương ${n}: ${detail}.`);
}

/**
 * Compares the current page as the site sends it with what the browser shows. If the site sends
 * only part of the chapter (the rest is added by its scripts), chapters are read as rendered pages.
 */
async function calibrate(here: ExtractedChapter, n: number): Promise<void> {
  if (!substantial(here)) return;
  try {
    const res = await fetch(location.href, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) {
      mode = 'frame';
      grabLog.push(`Trang chặn tải trực tiếp (HTTP ${res.status}) → mở từng trang.`);
      return;
    }
    const raw = extractChapter(await res.text(), { expected: n });
    if (!substantial(raw) || storyChars(raw.paragraphs) < storyChars(here.paragraphs) * 0.9) {
      mode = 'frame';
      grabLog.push(`Trang chỉ gửi ${storyChars(raw.paragraphs)}/${storyChars(here.paragraphs)} ký tự, phần còn lại do script hiện thêm → mở từng trang.`);
    }
  } catch (e) {
    mode = 'frame';
    grabLog.push(`Không tải trực tiếp được (${e instanceof Error ? e.message : String(e)}) → mở từng trang.`);
  }
}

function run() {
  if (document.getElementById(ID)) return;
  const parsed = parseChapterUrl(location.href);
  if (!parsed) {
    alert('Novel Reader: hãy mở một trang CHƯƠNG truyện (link dạng …/chuong-123) rồi bấm lại dấu trang “Lấy truyện”.');
    return;
  }
  let here = extractChapter(document.documentElement.outerHTML, { slug: parsed.slug, expected: parsed.number });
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
    status.textContent = 'Đang kiểm tra trang…';
    // The page has finished loading by now: read it again, then check how the site sends chapters.
    here = extractChapter(document.documentElement.outerHTML, { slug: parsed.slug, expected: parsed.number });
    await calibrate(here, parsed.number);
    const got: PackageChapter[] = [];
    let ended = '';
    const total = b - a + 1;
    try {
      for (let n = a; n <= b && !stop && !ended; ) {
        // Page visits are heavier: one at a time.
        const nums = (mode === 'fetch' ? [n, n + 1] : [n]).filter((k) => k <= b);
        n += nums.length;
        const results = await Promise.all(
          nums.map((k) => (k === parsed.number && substantial(here) ? Promise.resolve<FetchResult>(here) : fetchChapter(parsed.template, k))),
        );
        for (let i = 0; i < results.length; i++) {
          const r = results[i];
          if (r === 'not-found') {
            ended = `Hết chương ở ${nums[i] - 1}.`;
            break;
          }
          if ('empty' in r) {
            ended = `Chương ${nums[i]} không lấy được nội dung (${r.detail}) — đã dừng ở đây. Lần sau bấm lại từ chương ${nums[i]}.`;
            break;
          }
          got.push({ n: nums[i], title: r.title ?? `Chương ${nums[i]}`, paragraphs: r.paragraphs });
        }
        bar.style.width = `${Math.round((got.length / total) * 100)}%`;
        status.textContent = `Đã lấy ${got.length}/${total} chương${mode === 'frame' ? ' (chế độ mở từng trang)' : ''} · ${got[got.length - 1]?.title ?? ''}`;
        await sleep(mode === 'fetch' ? 500 : 800);
      }
    } catch (e) {
      ended = `${e instanceof Error ? e.message : e} Đã dừng.`;
    }
    start.style.display = 'none';
    if (hadError) {
      const copyLog = button('Sao chép chi tiết lỗi (gửi cho người hỗ trợ)', false);
      copyLog.onclick = () => {
        const report = [`Trang: ${location.href}`, `Trình duyệt: ${navigator.userAgent}`, `Chế độ: ${mode}`, ...grabLog].join('\n');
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
