/**
 * End-to-end PDF tests: real PDFs → engine runtime (pdf.js) → layout → cleanup → chapter detection.
 * Every body paragraph in the fixtures carries a unique marker "(cXpY)"; we check that each
 * marker survives exactly once, in the right chapter, in the right order, in its own paragraph.
 */
import { createNodeEngine, expected, extractPdf, fixture } from './helpers/nodeEngine';
import { isScannedPdf, pdfTextStats, processPdfPages } from '../src/core/pipeline';
import type { DetectedChapter } from '../src/core/types';
import type { PdfEngineClient } from '../src/engines/pdf/PdfEngineClient';

let engine: PdfEngineClient;
beforeAll(() => {
  engine = createNodeEngine();
});
afterAll(() => engine.dispose());

const MARKER = /\((c\d+p\d+)\)/g;

function markersOf(ch: DetectedChapter): string[] {
  return ch.paragraphs.flatMap((p) => [...p.matchAll(MARKER)].map((m) => m[1]));
}

/** Asserts that body chapters contain exactly the expected markers, in order, one per paragraph. */
function assertIntegrity(chapters: DetectedChapter[], exp: { chapters: { title: string; markers: string[] }[] }) {
  const body = chapters.filter((c) => c.origin !== 'front-matter');
  expect(body.length).toBe(exp.chapters.length);
  exp.chapters.forEach((e, i) => {
    expect(markersOf(body[i])).toEqual(e.markers);
    // one marker per paragraph → no two paragraphs were glued together
    for (const p of body[i].paragraphs) expect([...p.matchAll(MARKER)].length).toBeLessThanOrEqual(1);
    // each marker starts its own paragraph (paragraph breaks preserved)
    const withMarker = body[i].paragraphs.filter((p) => /\(c\d+p\d+\)/.test(p));
    expect(withMarker.length).toBe(e.markers.length);
    // and no paragraph was split into fragments (every fixture paragraph carries a marker)
    expect(body[i].paragraphs.length).toBe(e.markers.length);
  });
}

describe('PDF with text layer (Vietnamese)', () => {
  let chapters: DetectedChapter[];
  let warnings: string[];
  beforeAll(async () => {
    const pdf = await extractPdf(engine, fixture('vi_text.pdf'));
    const res = processPdfPages(pdf.pages, pdf.outline);
    chapters = res.chapters;
    warnings = res.warnings.map((w) => w.code);
  });

  it('detects "Chương N: Tên" chapters with numbers and names', () => {
    const exp = expected('vi_text.json');
    const body = chapters.filter((c) => c.origin !== 'front-matter');
    expect(body.map((c) => c.title)).toEqual(exp.chapters.map((c: any) => c.title));
    expect(body.map((c) => c.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(body[0].name).toBe('Tiên Lộ');
  });

  it('keeps the table of contents in front matter instead of making empty chapters', () => {
    expect(chapters[0].origin).toBe('front-matter');
    expect(warnings).toContain('toc-skipped');
    expect(chapters[0].paragraphs.join('\n')).toContain('Chương 3');
  });

  it('keeps every paragraph exactly once, in order, Vietnamese diacritics intact', () => {
    assertIntegrity(chapters, expected('vi_text.json'));
    const all = chapters.flatMap((c) => c.paragraphs).join('\n');
    for (const w of ["rặng", "thẫm", "nhuộm", "giấc", "đỉnh", "chậm rãi".split(" ")[1]]) expect(all).toContain(w);
    expect(all.normalize('NFC')).toBe(all);
  });

  it('removes running headers and page numbers', () => {
    const body = chapters.filter((c) => c.origin !== 'front-matter').flatMap((c) => c.paragraphs);
    expect(body.some((p) => /Trang \d+/.test(p))).toBe(false);
    expect(body.some((p) => p.includes('Tiên Lộ Ký'))).toBe(false);
  });

  it('starts dialogue on a new paragraph', () => {
    const body = chapters.filter((c) => c.origin !== 'front-matter');
    const dialogue = body[0].paragraphs.filter((p) => p.startsWith('- '));
    expect(dialogue.length).toBeGreaterThan(0);
  });
});

describe('PDF with hundreds of pages', () => {
  it('detects 60 zero-padded chapters ("Chương 001") without losing text', async () => {
    const pdf = await extractPdf(engine, fixture('hundreds.pdf'));
    expect(pdf.numPages).toBeGreaterThanOrEqual(200);
    const { chapters } = processPdfPages(pdf.pages, pdf.outline);
    assertIntegrity(chapters, expected('hundreds.json'));
    expect(chapters.filter((c) => c.origin !== 'front-matter').map((c) => c.number)).toEqual(
      Array.from({ length: 60 }, (_, i) => i + 1),
    );
  });
});

describe('PDF with thousands of pages', () => {
  it('processes >1000 pages, 400 chapters, repairs hyphenation', async () => {
    const t0 = Date.now();
    const pdf = await extractPdf(engine, fixture('thousands.pdf'));
    const t1 = Date.now();
    const { chapters } = processPdfPages(pdf.pages, pdf.outline);
    const t2 = Date.now();
    expect(pdf.numPages).toBeGreaterThanOrEqual(1000);
    assertIntegrity(chapters, expected('thousands.json'));
    const text = chapters.flatMap((c) => c.paragraphs).join('\n');
    // No hyphenated fragments left from line wrapping ("extraordi- nary").
    expect(text).not.toMatch(/[a-z]- [a-z]/);
    expect(text).toMatch(/extraordinary|responsibility|considered/);
    // eslint-disable-next-line no-console
    console.log(`thousands.pdf: ${pdf.numPages} pages extracted in ${t1 - t0} ms, pipeline ${t2 - t1} ms`);
    expect(t2 - t1).toBeLessThan(15000);
  });
});

describe('PDF without clear chapter headings', () => {
  it('auto-splits into parts, warns, and keeps all text', async () => {
    const pdf = await extractPdf(engine, fixture('no_headings.pdf'));
    const res = processPdfPages(pdf.pages, pdf.outline);
    expect(res.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['no-headings', 'auto-split']));
    expect(res.chapters.length).toBeGreaterThan(1);
    expect(res.chapters.every((c) => c.origin === 'auto-split')).toBe(true);
    const markers = res.chapters.flatMap(markersOf);
    expect(markers).toEqual(expected('no_headings.json').markers);
  });
});

describe('PDF with two columns', () => {
  it('reads the left column before the right column', async () => {
    const pdf = await extractPdf(engine, fixture('two_columns.pdf'));
    const { chapters } = processPdfPages(pdf.pages, pdf.outline);
    assertIntegrity(chapters, expected('two_columns.json'));
  });
});

describe('PDF outline (bookmarks)', () => {
  it('uses bookmarks when headings match no pattern', async () => {
    const pdf = await extractPdf(engine, fixture('outline.pdf'));
    expect(pdf.outline.length).toBe(4);
    const { chapters } = processPdfPages(pdf.pages, pdf.outline);
    const body = chapters.filter((c) => c.origin === 'outline');
    expect(body.map((c) => c.title)).toEqual(expected('outline.json').chapters.map((c: any) => c.title));
    assertIntegrity(chapters, expected('outline.json'));
  });
});

describe('Chinese headings (CID font with predefined CMap)', () => {
  it('detects 第001章 headings', async () => {
    const pdf = await extractPdf(engine, fixture('chinese.pdf'));
    const { chapters } = processPdfPages(pdf.pages, pdf.outline);
    const body = chapters.filter((c) => c.origin !== 'front-matter');
    expect(body.map((c) => c.number)).toEqual([1, 2, 3, 4, 5]);
    expect(body[0].title).toContain('第001章');
    assertIntegrity(chapters, expected('chinese.json'));
  });
});

describe('Scanned PDF (no text layer)', () => {
  it('is detected as scanned so the app offers OCR', async () => {
    const pdf = await extractPdf(engine, fixture('scanned.pdf'));
    const stats = pdfTextStats(pdf.pages);
    expect(stats.totalPages).toBe(3);
    expect(stats.textPages).toBe(0);
    expect(isScannedPdf(stats)).toBe(true);
  });
});

describe('Engine errors', () => {
  it('reports a clear error for a corrupt PDF', async () => {
    const src = {
      size: 10,
      async *chunks() {
        yield Buffer.from('not a pdf at all').toString('base64');
      },
    };
    await expect(engine.open(src)).rejects.toMatchObject({ code: 'invalid' });
  });
});
