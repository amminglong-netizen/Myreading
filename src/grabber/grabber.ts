/**
 * "Lấy truyện" — runs inside Safari on the novel website (started from a bookmarklet).
 * Because it runs on the site itself, it can fetch chapters directly (same origin, the user's
 * own browser) — no proxy needed. Every chapter, the open one included, is read from the page
 * source (never the live page, which anti-copy scripts may scramble), 3 at a time, with a
 * reader-mode extractor that keeps only the story text. Saves a .novel.json package that the
 * Novel Reader app imports.
 *
 * Built by scripts/build-runtimes.mjs into public/grabber.js (served next to the web app).
 */
import { chapterUrl, parseChapterUrl, titleFromSlug, type ExtractedChapter } from '../core/web/extract';
import { extractFromHtml, substantial } from './domExtract';
import { buildPackage, packageFileName, type PackageChapter } from '../core/web/package';
import { diagnose } from './diagnose';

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

/**
 * Story filled in by JavaScript (nothing in the page source): open the chapter in a hidden
 * same-origin frame and read it once its text has appeared.
 */
function renderedChapter(url: string, n: number, slug: string | null): Promise<ExtractedChapter | null | 'limited'> {
  return new Promise((resolve) => {
    const frame = el('iframe', { position: 'fixed', width: '400px', height: '700px', left: '-10000px', top: '0', opacity: '0', pointerEvents: 'none' });
    const started = Date.now();
    let loadedAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (c: ExtractedChapter | null | 'limited') => {
      clearTimeout(timer);
      frame.remove();
      resolve(c);
    };
    // The page's script may still be adding text: accept once the story stopped growing.
    let lastChars = -1;
    let stableSince = 0;
    const poll = () => {
      try {
        const doc = frame.contentDocument;
        if (doc?.body && loadedAt) {
          // The site refused the page (read too fast): say so instead of waiting for text.
          if (/\b(429|503)\b|too many requests|quá nhiều yêu cầu/i.test(`${doc.title} ${(doc.body.textContent ?? '').slice(0, 300)}`) && (doc.body.textContent ?? '').length < 2000) return finish('limited');
          const c = extractFromHtml(doc.documentElement.outerHTML, url, n, slug);
          const chars = storyChars(c);
          if (chars !== lastChars) {
            lastChars = chars;
            stableSince = Date.now();
          } else if (substantial(c) && !cutOff(c) && Date.now() - stableSince >= 600) return finish(c);
        }
      } catch {
        return finish(null);
      }
      if (Date.now() - started > 15000 || (loadedAt && Date.now() - loadedAt > 5000)) return finish(null);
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

/** Offers a file: share sheet (Safari: "Lưu vào Tệp") when available, plus a download button. */
function offerFile(box: HTMLElement, blob: Blob, name: string, title: string) {
  box.textContent = '';
  const file = typeof File !== 'undefined' ? new File([blob], name, { type: blob.type }) : null;
  if (file && navigator.canShare?.({ files: [file] })) {
    const share = button('Lưu vào Tệp / Chia sẻ');
    share.onclick = () => navigator.share({ files: [file], title }).catch(() => undefined);
    box.appendChild(share);
  }
  const dl = button('Tải tệp xuống', !box.childElementCount);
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
  box.appendChild(dl);
  box.style.display = 'flex';
}

const storyChars = (c: ExtractedChapter) => c.paragraphs.reduce((n, p) => n + p.length, 0);
/** The last paragraph stops mid-sentence with "…": the rest is added by the page's script. */
const cutOff = (c: ExtractedChapter) => /(\.\.\.|…)\s*$/.test(c.paragraphs[c.paragraphs.length - 1] ?? '') && !/[.!?…”"]\s*(\.\.\.|…)\s*$/.test(c.paragraphs[c.paragraphs.length - 1] ?? '');
/** Pages that ship part of the chapter compressed and unpack it in the browser (e.g. xtruyen.vn). */
const assemblesText = (html: string) => /<script[^>]+src=["'][^"']*pako[^"']*\.js/i.test(html);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Fetched = ExtractedChapter | 'not-found' | { failed: string };

/**
 * Sites that limit how fast pages are read answer 429/503. Then: wait as long as asked, and
 * from there on read one chapter at a time with a pause in between (longer after each refusal).
 */
const pace = { single: false, gap: 0, bumped: 0, notify: (_msg: string) => {} };
const BACKOFF = [8000, 15000, 25000, 40000, 60000, 60000];

/** Once the site asked to slow down, page loads (source reads and frames) go one at a time, spaced out. */
let lane: Promise<unknown> = Promise.resolve();
function gently<T>(load: () => Promise<T>): Promise<T> {
  if (!pace.single) return load();
  const run = lane.then(async () => {
    await sleep(pace.gap);
    return load();
  });
  lane = run.catch(() => undefined);
  return run;
}

async function waitOut(res: Response | null, attempt: number) {
  pace.single = true;
  // Several chapters may hit the limit together: slow down once per episode.
  if (Date.now() - pace.bumped > 10000) {
    pace.gap = Math.min(3000, Math.max(1500, Math.round(pace.gap * 1.5)));
    pace.bumped = Date.now();
  }
  const asked = Number(res?.headers.get('retry-after'));
  const ms = Number.isFinite(asked) && asked > 0 ? Math.min(asked * 1000, 120000) : BACKOFF[Math.min(attempt, BACKOFF.length - 1)];
  for (let left = Math.ceil(ms / 1000); left > 0; left--) {
    pace.notify(`Trang yêu cầu đọc chậm lại — chờ ${left} giây rồi tải tiếp…`);
    await sleep(1000);
  }
}

/** One chapter from its page source (retries; JS-rendered pages through a hidden frame). */
async function fetchChapter(url: string, n: number, slug: string | null): Promise<Fetched> {
  let note = '';
  let limited = 0;
  let renders = 0;
  for (let attempt = 0; attempt < 3 + limited; attempt++) {
    try {
      const res = await gently(() => fetch(url, { credentials: 'include' }));
      if (res.status === 404 || res.status === 410) return 'not-found';
      if ((res.status === 429 || res.status === 503) && limited < BACKOFF.length) {
        await waitOut(res, limited++);
        note = `trang báo lỗi ${res.status} (đọc quá nhanh)`;
        continue;
      }
      if (res.ok) {
        const html = await res.text();
        const c = extractFromHtml(html, url, n, slug);
        // Part of the chapter is filled in by the page's script: read it as the browser shows it.
        if (substantial(c) && (cutOff(c) || assemblesText(html))) {
          // Each chapter costs two page loads here: go gently from the start.
          if (!pace.single) {
            pace.single = true;
            pace.gap = Math.max(pace.gap, 1200);
          }
          const r = await gently(() => renderedChapter(url, n, slug));
          if (r === 'limited') {
            if (limited < BACKOFF.length) await waitOut(null, limited++);
            note = 'trang báo đọc quá nhanh';
            continue;
          }
          if (r && storyChars(r) >= storyChars(c)) return { ...r, nextUrl: r.nextUrl ?? c.nextUrl };
          if (!cutOff(c)) return c;
          note = 'chỉ đọc được phần đầu chương (phần sau do trang tự tải không hiện)';
        } else if (substantial(c)) return c;
        else if (renders < 1 + limited) {
          // Nothing in the source: the page's script fills it in (first try, and after each wait).
          renders++;
          const r = await gently(() => renderedChapter(url, n, slug));
          if (r === 'limited') {
            if (limited < BACKOFF.length) await waitOut(null, limited++);
            note = 'trang báo đọc quá nhanh';
            continue;
          }
          if (r) return r;
        }
        if (!note) note = 'trang không có nội dung chương (có thể chương bị khoá, cần đăng nhập, hoặc trang chặn tải nhanh)';
      } else {
        note = `trang báo lỗi ${res.status}`;
      }
    } catch {
      note = 'lỗi mạng';
    }
    await sleep(1500 * (attempt + 1));
  }
  return { failed: note };
}

function run() {
  if (document.getElementById(ID)) return;
  const parsed = parseChapterUrl(location.href);
  if (!parsed) {
    if (confirm('Novel Reader: link này không giống trang CHƯƠNG truyện (…/chuong-123).\n\nBấm OK để chẩn đoán trang (lưu một tệp gửi cho Claude), hoặc Huỷ.')) {
      void diagnose(() => undefined).then((r) => {
        const url = URL.createObjectURL(r.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = r.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      });
    }
    return;
  }
  // The open page only fills in the defaults; chapters themselves come from the page source.
  const here = extractFromHtml(document.documentElement.outerHTML, location.href, parsed.number, parsed.slug);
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
  info.textContent = here.paragraphs.length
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
    pace.notify = (msg) => (status.textContent = msg);
    const got: PackageChapter[] = [];
    let ended = '';
    const total = b - a + 1;
    let next: { n: number; url: string } | null = null;
    const accept = (n: number, r: Fetched): boolean => {
      if (r === 'not-found') {
        ended = `Hết chương ở ${n - 1}.`;
        return false;
      }
      if ('failed' in r) {
        ended = `Chương ${n}: ${r.failed}. Đã dừng — lần sau bắt đầu lại từ chương ${n}.`;
        return false;
      }
      if (n >= a) {
        got.push({ n, title: r.title ?? `Chương ${n}`, paragraphs: r.paragraphs });
        next = r.nextUrl ? { n: parseChapterUrl(r.nextUrl)?.number ?? n + 1, url: r.nextUrl } : null;
      }
      return true;
    };
    const show = () => {
      bar.style.width = `${Math.round((got.length / total) * 100)}%`;
      status.textContent = `Đã lấy ${got.length}/${total} chương · ${got[got.length - 1]?.title ?? ''}`;
    };
    if (!parsed.titled) {
      // Links like …/chuong-123: 3 chapters at a time.
      for (let n = a; n <= b && !stop && !ended; ) {
        // 3 chapters at a time, or 1 once the site asked to slow down.
        const nums = (pace.single ? [n] : [n, n + 1, n + 2]).filter((k) => k <= b);
        const results = await Promise.all(nums.map((k) => fetchChapter(k === parsed.number ? location.href : chapterUrl(parsed.template, k), k, parsed.slug)));
        for (let i = 0; i < results.length; i++) if (!accept(nums[i], results[i])) break;
        n += nums.length;
        show();
      }
    } else if (a < parsed.number) {
      ended = `Link chương của trang này có kèm tên chương, nên phải bắt đầu từ chương đang mở. Hãy mở chương ${a} rồi bấm lại.`;
    } else {
      // Links like …/chuong-2-ten-chuong: follow each page's "next chapter" link.
      let n = parsed.number;
      let url = location.href;
      while (!stop && n <= b) {
        const r = await fetchChapter(url, n, parsed.slug);
        if (!accept(n, r)) break;
        show();
        const link = (r as ExtractedChapter).nextUrl;
        if (!link) {
          if (n < b) ended = `Không thấy link chương sau ở chương ${n} — có thể đã hết truyện.`;
          break;
        }
        n = parseChapterUrl(link)?.number ?? n + 1;
        url = link;
      }
    }
    start.style.display = 'none';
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
      next,
    });
    const name = packageFileName(pkg, parsed.slug);
    const blob = new Blob([JSON.stringify(pkg)], { type: 'application/json' });
    status.textContent = `Xong ${got.length} chương${ended ? ` · ${ended}` : ''}. Lưu tệp rồi mở Novel Reader → Nhập ebook → Chọn tệp.`;
    offerFile(actions, blob, name, pkg.title);
  };

  // A site that doesn't grab well: record how it serves its text, for a site-specific fix.
  const diag = el('button', { font: `14px ${font}`, background: 'none', border: '0', color: C.muted, textDecoration: 'underline', cursor: 'pointer', padding: '6px', alignSelf: 'center' }, 'Trang này lấy bị lỗi? Chẩn đoán trang');
  diag.type = 'button';
  diag.onclick = async () => {
    diag.disabled = true;
    start.disabled = true;
    status.style.color = C.text;
    try {
      const r = await diagnose((m) => (status.textContent = m));
      status.textContent = `Xong chẩn đoán. ${r.summary} Lưu tệp rồi gửi cho Claude.`;
      offerFile(actions, r.blob, r.name, 'Chẩn đoán trang');
    } catch (e) {
      status.textContent = 'Không chẩn đoán được: ' + (e instanceof Error ? e.message : String(e));
      status.style.color = C.danger;
    } finally {
      diag.disabled = false;
      start.disabled = false;
    }
  };
  card.appendChild(diag);

  document.body.appendChild(overlay);
}

if (!window.__novelReaderGrabber) {
  window.__novelReaderGrabber = true;
}
run();
