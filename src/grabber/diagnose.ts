/**
 * "Chẩn đoán trang này": when a site can't be grabbed, the reader runs this on the chapter page
 * (in their own Safari/Chrome) and sends the resulting JSON. It records how the site delivers its
 * text — what the live page shows vs. what the page source and the next chapter return, hidden
 * or reordered elements, custom fonts (font-based scrambling), scripts and data requests that
 * load the chapter — so a site-specific reader can be written without visiting the site.
 * Nothing is sent anywhere: the report is only saved as a file.
 */
import { chapterUrl, parseChapterUrl } from '../core/web/extract';
import { extractFromHtml, paragraphsOf } from './domExtract';

const MAX_HTML = 30000;

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

function selectorOf(el: Element | null): string {
  const parts: string[] = [];
  for (let e = el; e && e.tagName !== 'HTML' && parts.length < 6; e = e.parentElement) {
    let s = e.tagName.toLowerCase();
    if (e.id) s += `#${e.id}`;
    const cls = (e.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
    if (cls.length) s += '.' + cls.join('.');
    parts.unshift(s);
  }
  return parts.join(' > ');
}

/** The element holding most of the story text on the live page. */
function liveContainer(doc: Document): Element | null {
  let best: Element | null = null;
  let bestScore = 0;
  doc.querySelectorAll('div, article, section, main, td').forEach((el) => {
    const text = (el as HTMLElement).innerText ?? el.textContent ?? '';
    const links = [...el.querySelectorAll('a')].reduce((n, a) => n + (a.textContent?.length ?? 0), 0);
    const ps = el.querySelectorAll(':scope > p, :scope > div > p, :scope > br').length;
    const score = (text.length - links * 3) * (1 + Math.min(ps, 50) / 50);
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  });
  // Narrow down: prefer the deepest child that still holds 80% of the text.
  let cur = best as Element | null;
  for (;;) {
    if (!cur) break;
    const total = (cur as HTMLElement).innerText?.length ?? 0;
    const child = [...cur.children].find((c) => ((c as HTMLElement).innerText?.length ?? 0) > total * 0.8);
    if (!child) break;
    cur = child;
  }
  return cur;
}

function hiddenInside(root: Element | null) {
  const out = { count: 0, samples: [] as { tag: string; cls: string; why: string; text: string }[], cssOrder: 0, flexOrGrid: false, pseudoContent: 0 };
  if (!root) return out;
  const win = root.ownerDocument.defaultView!;
  const rs = win.getComputedStyle(root);
  out.flexOrGrid = /flex|grid/.test(rs.display);
  root.querySelectorAll('*').forEach((el) => {
    const s = win.getComputedStyle(el);
    let why = '';
    if (s.display === 'none') why = 'display:none';
    else if (s.visibility === 'hidden') why = 'visibility:hidden';
    else if (parseFloat(s.fontSize) < 2) why = `font-size:${s.fontSize}`;
    else if (s.opacity === '0') why = 'opacity:0';
    else if (s.position === 'absolute' && (parseFloat(s.left) < -1000 || parseFloat(s.top) < -1000)) why = 'off-screen';
    else if (s.color === s.backgroundColor && s.color !== 'rgba(0, 0, 0, 0)') why = 'same color as background';
    if (s.order && s.order !== '0') out.cssOrder++;
    const before = win.getComputedStyle(el, '::before').content;
    const after = win.getComputedStyle(el, '::after').content;
    if ((before && before !== 'none' && before !== 'normal' && before !== '""') || (after && after !== 'none' && after !== 'normal' && after !== '""')) out.pseudoContent++;
    if (why && el.textContent?.trim()) {
      out.count++;
      if (out.samples.length < 15) out.samples.push({ tag: el.tagName.toLowerCase(), cls: el.getAttribute('class') ?? '', why, text: norm(el.textContent).slice(0, 120) });
    }
  });
  return out;
}

function fonts(doc: Document, root: Element | null) {
  const faces: { family: string; src: string }[] = [];
  for (const sheet of [...doc.styleSheets]) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      faces.push({ family: '(stylesheet không đọc được)', src: sheet.href ?? '' });
      continue;
    }
    for (const r of [...rules]) {
      if (r instanceof CSSFontFaceRule) faces.push({ family: r.style.getPropertyValue('font-family'), src: r.style.getPropertyValue('src').slice(0, 300) });
    }
  }
  const used = new Set<string>();
  if (root) {
    const win = doc.defaultView!;
    used.add(win.getComputedStyle(root).fontFamily);
    root.querySelectorAll('p, span, div').forEach((el, i) => {
      if (i < 400) used.add(win.getComputedStyle(el).fontFamily);
    });
  }
  return { faces: faces.slice(0, 30), usedInContent: [...used].slice(0, 20) };
}

function scripts(doc: Document) {
  const KEY = /decrypt|encrypt|atob|CryptoJS|AES|base64|chapter|content|chuong|noidung|ajax|fetch\(|XMLHttpRequest|fromCharCode|shuffle|reverse\(|font/i;
  const ext = [...doc.querySelectorAll('script[src]')].map((s) => (s as HTMLScriptElement).src).slice(0, 60);
  const inline = [...doc.querySelectorAll('script:not([src])')]
    .map((s) => s.textContent ?? '')
    .filter((t) => KEY.test(t))
    .map((t) => {
      const i = t.search(KEY);
      return { length: t.length, around: t.slice(Math.max(0, i - 300), i + 900) };
    })
    .slice(0, 12);
  return { external: ext, inlineMatches: inline };
}

function resources() {
  try {
    return (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((r) => ['xmlhttprequest', 'fetch', 'iframe', 'other'].includes(r.initiatorType) || /api|ajax|chapter|chuong|content/i.test(r.name))
      .map((r) => ({ type: r.initiatorType, url: r.name.slice(0, 300), size: r.transferSize }))
      .slice(0, 80);
  } catch {
    return [];
  }
}

async function probe(url: string, n: number, slug: string | null, liveParas: string[]) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { credentials: 'include' });
    const html = await res.text();
    const headers: Record<string, string> = {};
    ['content-type', 'server', 'cf-ray', 'cf-cache-status', 'x-powered-by', 'cache-control', 'set-cookie', 'location'].forEach((h) => {
      const v = res.headers.get(h);
      if (v) headers[h] = v.slice(0, 200);
    });
    const ex = extractFromHtml(html, url, n, slug);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const raw = paragraphsOf(doc.body);
    const text = norm(doc.body?.textContent ?? '');
    const compare = liveParas.length
      ? {
          liveParagraphsFoundInSource: liveParas.filter((p) => text.includes(norm(p).slice(0, 60))).length,
          liveParagraphs: liveParas.length,
          firstMismatches: liveParas
            .map((p, i) => ({ i, live: norm(p).slice(0, 160), inSource: text.includes(norm(p).slice(0, 60)) }))
            .filter((x) => !x.inSource)
            .slice(0, 6),
        }
      : null;
    return {
      url,
      status: res.status,
      redirected: res.redirected,
      finalUrl: res.url,
      ms: Date.now() - t0,
      headers,
      htmlLength: html.length,
      looksLikeChallenge: /cf-chl|challenge-platform|just a moment|captcha|turnstile|ddos/i.test(html),
      extracted: { title: ex.title, paragraphs: ex.paragraphs.length, first: ex.paragraphs.slice(0, 3), last: ex.paragraphs.slice(-3), nextUrl: ex.nextUrl },
      rawParagraphs: raw.length,
      compare,
      htmlHead: html.slice(0, 4000),
      htmlAroundStory: (() => {
        const probeText = liveParas[Math.min(2, liveParas.length - 1)]?.slice(0, 30);
        const i = probeText ? html.indexOf(probeText) : -1;
        return i >= 0 ? html.slice(Math.max(0, i - 6000), i + 6000) : html.slice(0, MAX_HTML);
      })(),
    };
  } catch (e) {
    return { url, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e), ms: Date.now() - t0 };
  }
}

export async function diagnose(onStep: (msg: string) => void): Promise<{ name: string; blob: Blob; summary: string }> {
  const parsed = parseChapterUrl(location.href);
  onStep('Đang xem trang đang mở…');
  const root = liveContainer(document);
  const liveText = (root as HTMLElement | null)?.innerText ?? '';
  const liveParas = liveText.split(/\n+/).map((s) => s.trim()).filter((s) => s.length > 1);
  const live = {
    container: selectorOf(root),
    textLength: liveText.length,
    paragraphs: liveParas.length,
    first: liveParas.slice(0, 5),
    last: liveParas.slice(-5),
    containerHtml: root ? root.outerHTML.slice(0, MAX_HTML) : '',
    extractor: (() => {
      const ex = extractFromHtml(document.documentElement.outerHTML, location.href, parsed?.number ?? null, parsed?.slug ?? null);
      return { title: ex.title, paragraphs: ex.paragraphs.length, first: ex.paragraphs.slice(0, 3), last: ex.paragraphs.slice(-3), nextUrl: ex.nextUrl };
    })(),
  };
  onStep('Đang kiểm tra phần tử ẩn, phông chữ, script…');
  const report: Record<string, unknown> = {
    kind: 'novel-reader-site-diagnosis',
    version: 1,
    url: location.href,
    title: document.title,
    userAgent: navigator.userAgent,
    at: new Date().toISOString(),
    parsedUrl: parsed,
    cookies: document.cookie ? document.cookie.split(';').map((c) => c.split('=')[0].trim()) : [],
    live,
    hidden: hiddenInside(root),
    fonts: fonts(document, root),
    scripts: scripts(document),
    requests: resources(),
  };
  onStep('Đang tải lại trang này từ mã nguồn…');
  report.sourceThisPage = await probe(location.href, parsed?.number ?? 0, parsed?.slug ?? null, liveParas);
  if (parsed) {
    const nextUrl = live.extractor.nextUrl ?? (parsed.titled ? null : chapterUrl(parsed.template, parsed.number + 1));
    if (nextUrl) {
      onStep('Đang thử chương sau…');
      report.sourceNextChapter = await probe(nextUrl, parsed.number + 1, parsed.slug, []);
    }
  }
  const src = report.sourceThisPage as { status?: number; compare?: { liveParagraphsFoundInSource: number; liveParagraphs: number } | null; error?: string };
  const summary = src.error
    ? `Không tải lại được trang (${src.error}).`
    : `Trang hiện ${liveParas.length} đoạn; mã nguồn (mã ${src.status}) chứa ${src.compare?.liveParagraphsFoundInSource ?? 0}/${src.compare?.liveParagraphs ?? 0} đoạn đó.`;
  report.summary = summary;
  const host = location.hostname.replace(/^www\./, '').replace(/[^a-z0-9.-]/gi, '');
  return { name: `chan-doan-${host}.json`, blob: new Blob([JSON.stringify(report, null, 1)], { type: 'application/json' }), summary };
}
