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

/**
 * Some sites fill the chapter text with JavaScript, so the raw HTML has no story text.
 * Fallback: open the chapter in a hidden same-origin iframe and read the rendered page.
 */
function renderedChapter(url: string, n: number, timeoutMs = 15000): Promise<ExtractedChapter | null> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    Object.assign(frame.style, { position: 'fixed', width: '1px', height: '1px', left: '-10px', top: '-10px', opacity: '0', pointerEvents: 'none' });
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (c: ExtractedChapter | null) => {
      clearTimeout(timer);
      frame.remove();
      resolve(c);
    };
    let loadedAt = 0;
    const poll = () => {
      try {
        const doc = frame.contentDocument;
        if (doc?.body) {
          const c = extractChapter(doc.documentElement.outerHTML, { expected: n });
          if (substantial(c)) return finish(c);
        }
      } catch {
        return finish(null); // cross-origin redirect
      }
      // Give scripts a few seconds after load to fill in the text.
      if (Date.now() - started > timeoutMs || (loadedAt && Date.now() - loadedAt > 6000)) return finish(null);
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

type FetchResult = ExtractedChapter | 'not-found' | 'empty';

async function fetchChapter(template: string, n: number): Promise<FetchResult> {
  const url = chapterUrl(template, n);
  let loaded = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (res.status === 404 || res.status === 410) return 'not-found';
      if (res.ok) {
        loaded = true;
        const c = extractChapter(await res.text(), { expected: n });
        if (substantial(c)) return c;
        // Story filled in by JavaScript → read the rendered page.
        const rendered = await renderedChapter(url, n);
        if (rendered) return rendered;
      }
    } catch {
      // network error → retry
    }
    // Sites often answer fast requests with an empty shell: wait longer each time.
    await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
  }
  if (loaded) return 'empty';
  throw new Error(`Không tải được chương ${n} (lỗi mạng).`);
}

function run() {
  if (document.getElementById(ID)) return;
  const parsed = parseChapterUrl(location.href);
  if (!parsed) {
    alert('Novel Reader: hãy mở một trang CHƯƠNG truyện (link dạng …/chuong-123) rồi bấm lại dấu trang “Lấy truyện”.');
    return;
  }
  const here = extractChapter(document.documentElement.outerHTML, { slug: parsed.slug, expected: parsed.number });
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
    const got: PackageChapter[] = [];
    let ended = '';
    const total = b - a + 1;
    try {
      for (let n = a; n <= b && !stop && !ended; n += 2) {
        const nums = [n, n + 1].filter((k) => k <= b);
        const results = await Promise.all(
          nums.map((k) => (k === parsed.number && substantial(here) ? Promise.resolve<FetchResult>(here) : fetchChapter(parsed.template, k))),
        );
        for (let i = 0; i < results.length; i++) {
          const r = results[i];
          if (r === 'not-found') {
            ended = `Hết chương ở ${nums[i] - 1}.`;
            break;
          }
          if (r === 'empty') {
            ended = `Chương ${nums[i]} không có nội dung (trang chặn tải nhanh, chương khoá/VIP hoặc cần đăng nhập) — đã dừng ở đây. Lần sau bấm lại từ chương ${nums[i]}.`;
            break;
          }
          got.push({ n: nums[i], title: r.title ?? `Chương ${nums[i]}`, paragraphs: r.paragraphs });
        }
        bar.style.width = `${Math.round((got.length / total) * 100)}%`;
        status.textContent = `Đã lấy ${got.length}/${total} chương · ${got[got.length - 1]?.title ?? ''}`;
        await new Promise((r) => setTimeout(r, 500));
      }
    } catch (e) {
      ended = `${e instanceof Error ? e.message : e} Đã dừng.`;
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
