/**
 * EPUB 2/3 extraction: OPF metadata, spine order, NCX/nav table of contents
 * (incl. fragment anchors) → paragraphs + outline usable by the chapter detector.
 */
import JSZip from 'jszip';
import type { OutlineEntry, Paragraph } from '../types';
import { decodeEntities, htmlToParagraphs, xmlAttr, xmlTags, xmlText } from './html';
import { decodeText } from './decode';

export interface ExtractedDocument {
  title: string | null;
  author: string | null;
  paragraphs: Paragraph[];
  outline: OutlineEntry[];
  pageCount: number | null;
  warnings: string[];
}

function resolvePath(base: string, href: string): string {
  const clean = decodeURIComponent(href.split('#')[0]);
  if (clean.startsWith('/')) return clean.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

async function readText(zip: JSZip, path: string): Promise<string | null> {
  const file = zip.file(path) ?? zip.file(decodeURIComponent(path));
  if (!file) {
    // Some EPUBs use different casing.
    const lower = path.toLowerCase();
    const match = Object.keys(zip.files).find((k) => k.toLowerCase() === lower);
    if (!match) return null;
    return decodeText(await zip.file(match)!.async('uint8array')).text;
  }
  return decodeText(await file.async('uint8array')).text;
}

interface TocItem {
  title: string;
  path: string;
  fragment: string | null;
  depth: number;
}

function depthAt(source: string, index: number, open: RegExp, close: RegExp): number {
  const before = source.slice(0, index);
  return (before.match(open)?.length ?? 0) - (before.match(close)?.length ?? 0);
}

function parseNcx(ncx: string, ncxPath: string): TocItem[] {
  const items: TocItem[] = [];
  const re = /<navLabel[^>]*>[\s\S]*?<text[^>]*>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>\s*<content[^>]*?src\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(ncx))) {
    const [href, frag] = m[2].split('#');
    items.push({
      title: xmlText(m[1]),
      path: resolvePath(ncxPath, href),
      fragment: frag ? decodeURIComponent(frag) : null,
      depth: Math.max(0, depthAt(ncx, m.index, /<navPoint\b/gi, /<\/navPoint>/gi) - 1),
    });
  }
  return items;
}

function parseNav(nav: string, navPath: string): TocItem[] {
  const tocMatch = /<nav\b[^>]*(?:epub:)?type\s*=\s*["'][^"']*toc[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(nav);
  const section = tocMatch ? tocMatch[1] : nav;
  const items: TocItem[] = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(section))) {
    const href = xmlAttr(m[1], 'href');
    if (!href) continue;
    const [file, frag] = href.split('#');
    items.push({
      title: xmlText(m[2]),
      path: resolvePath(navPath, file),
      fragment: frag ? decodeURIComponent(frag) : null,
      depth: Math.max(0, depthAt(section, m.index, /<ol\b/gi, /<\/ol>/gi) - 1),
    });
  }
  return items;
}

export async function extractEpub(data: Uint8Array): Promise<ExtractedDocument> {
  const warnings: string[] = [];
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error('Tệp EPUB bị hỏng hoặc không phải định dạng ZIP hợp lệ.');
  }
  const container = await readText(zip, 'META-INF/container.xml');
  const rootfileTag = container ? xmlTags(container, 'rootfile')[0] : undefined;
  const opfPath = rootfileTag ? xmlAttr(rootfileTag, 'full-path') : null;
  if (!opfPath) throw new Error('EPUB thiếu META-INF/container.xml hoặc rootfile.');
  const opf = await readText(zip, opfPath);
  if (!opf) throw new Error(`Không đọc được tệp OPF (${opfPath}).`);

  const titleTag = xmlTags(opf, 'title')[0];
  const creatorTag = xmlTags(opf, 'creator')[0];
  const title = titleTag ? xmlText(titleTag) || null : null;
  const author = creatorTag ? xmlText(creatorTag) || null : null;

  const manifest = new Map<string, { href: string; type: string; props: string }>();
  for (const item of xmlTags(opf, 'item')) {
    const id = xmlAttr(item, 'id');
    const href = xmlAttr(item, 'href');
    if (id && href) {
      manifest.set(id, {
        href: resolvePath(opfPath, decodeEntities(href)),
        type: xmlAttr(item, 'media-type') ?? '',
        props: xmlAttr(item, 'properties') ?? '',
      });
    }
  }
  const spineTag = xmlTags(opf, 'spine')[0] ?? '';
  const spine = xmlTags(spineTag, 'itemref')
    .map((t) => manifest.get(xmlAttr(t, 'idref') ?? ''))
    .filter((x): x is { href: string; type: string; props: string } => !!x && /html|xml/.test(x.type));
  if (spine.length === 0) throw new Error('EPUB không có nội dung trong spine.');

  // Table of contents: EPUB3 nav first, then NCX.
  let toc: TocItem[] = [];
  const navItem = [...manifest.values()].find((m) => /\bnav\b/.test(m.props));
  if (navItem) {
    const nav = await readText(zip, navItem.href);
    if (nav) toc = parseNav(nav, navItem.href);
  }
  if (toc.length === 0) {
    const tocId = xmlAttr(spineTag, 'toc');
    const ncxItem = (tocId && manifest.get(tocId)) || [...manifest.values()].find((m) => m.type.includes('ncx'));
    if (ncxItem) {
      const ncx = await readText(zip, ncxItem.href);
      if (ncx) toc = parseNcx(ncx, ncxItem.href);
    }
  }

  const fragmentsByPath = new Map<string, Set<string>>();
  for (const t of toc) {
    if (!t.fragment) continue;
    if (!fragmentsByPath.has(t.path)) fragmentsByPath.set(t.path, new Set());
    fragmentsByPath.get(t.path)!.add(t.fragment);
  }

  const paragraphs: Paragraph[] = [];
  const docStart = new Map<string, number>();
  const anchorIndex = new Map<string, number>();
  for (const item of spine) {
    const html = await readText(zip, item.href);
    if (html === null) {
      warnings.push(`Thiếu tệp ${item.href} trong EPUB.`);
      continue;
    }
    const parsed = htmlToParagraphs(html, fragmentsByPath.get(item.href) ?? new Set());
    docStart.set(item.href, paragraphs.length);
    for (const [id, idx] of parsed.anchors) anchorIndex.set(`${item.href}#${id}`, paragraphs.length + idx);
    paragraphs.push(...parsed.paragraphs);
  }

  const outline: OutlineEntry[] = [];
  for (const t of toc) {
    const idx = t.fragment ? anchorIndex.get(`${t.path}#${t.fragment}`) ?? docStart.get(t.path) : docStart.get(t.path);
    if (idx === undefined || idx >= paragraphs.length) continue;
    outline.push({ title: t.title || `Mục ${outline.length + 1}`, paragraphIndex: idx, depth: t.depth });
  }
  return { title, author, paragraphs, outline, pageCount: null, warnings };
}
