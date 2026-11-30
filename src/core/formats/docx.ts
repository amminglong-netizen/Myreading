/** DOCX extraction: word/document.xml paragraphs, heading styles → explicit headings. */
import JSZip from 'jszip';
import type { Paragraph } from '../types';
import { decodeEntities, xmlTags, xmlAttr, xmlText } from './html';
import { decodeText } from './decode';
import { collapseSpaces, normalizeText } from '../text/unicode';
import type { ExtractedDocument } from './epub';

const HEADING_STYLE = /^(heading|title|tieude|tiêuđề|u1|u2|berschrift)\s*[1-3]?$|^heading[1-3]$|^[1-3]$/i;

async function part(zip: JSZip, path: string): Promise<string | null> {
  const f = zip.file(path);
  return f ? decodeText(await f.async('uint8array')).text : null;
}

export async function extractDocx(data: Uint8Array): Promise<ExtractedDocument> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error('Tệp DOCX bị hỏng hoặc không hợp lệ.');
  }
  const doc = await part(zip, 'word/document.xml');
  if (!doc) throw new Error('DOCX thiếu word/document.xml.');

  // Map styleId → style name so localized heading styles ("Tiêu đề 1") are recognised.
  const stylesXml = (await part(zip, 'word/styles.xml')) ?? '';
  const headingStyleIds = new Set<string>();
  for (const st of xmlTags(stylesXml, 'style')) {
    const id = xmlAttr(st, 'w:styleId') ?? '';
    const nameTag = xmlTags(st, 'name')[0];
    const name = nameTag ? xmlAttr(nameTag, 'w:val') ?? '' : '';
    const outline = /<w:outlineLvl\s+w:val="([0-2])"/.test(st);
    if (outline || /^(heading [1-3]|title)$/i.test(name) || HEADING_STYLE.test(id.replace(/\s/g, ''))) {
      headingStyleIds.add(id);
    }
  }

  const body = doc.replace(/^[\s\S]*?<w:body[^>]*>/, '');
  const paragraphs: Paragraph[] = [];
  const re = /<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const inner = m[1] ?? '';
    const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(inner)?.[1] ?? '';
    const outlineLvl = /<w:outlineLvl\s+w:val="([0-2])"/.test(inner);
    // Text runs, tabs and breaks in document order.
    let text = '';
    const runRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<w:cr\/>/g;
    let r: RegExpExecArray | null;
    const pieces: string[] = [];
    while ((r = runRe.exec(inner))) {
      if (r[1] !== undefined) text += decodeEntities(r[1]);
      else if (r[0].startsWith('<w:tab')) text += '\t';
      else {
        pieces.push(text);
        text = '';
      }
    }
    pieces.push(text);
    const heading = headingStyleIds.has(style) || HEADING_STYLE.test(style) || outlineLvl;
    for (const piece of pieces) {
      const clean = collapseSpaces(normalizeText(piece));
      if (clean) paragraphs.push({ text: clean, heading: heading || undefined, standalone: true });
    }
  }
  const core = (await part(zip, 'docProps/core.xml')) ?? '';
  const title = xmlTags(core, 'title')[0];
  const creator = xmlTags(core, 'creator')[0];
  return {
    title: title ? xmlText(title) || null : null,
    author: creator ? xmlText(creator) || null : null,
    paragraphs,
    outline: [],
    pageCount: null,
    warnings: [],
  };
}
