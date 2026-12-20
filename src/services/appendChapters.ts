/**
 * "Nhập thêm chương": read chapters from another file and add them to an existing book.
 * The file is read the same way as a normal import (PDF with a text layer, EPUB, DOCX, TXT,
 * .novel.json) but no new book is created; the temporary copy is deleted afterwards.
 */
import * as DocumentPicker from 'expo-document-picker';
import { buildPageLines } from '../core/pdf/layout';
import { isScannedPdf, pdfTextStats, processParagraphs, processPdfPages } from '../core/pipeline';
import { extractEpub } from '../core/formats/epub';
import { extractDocx } from '../core/formats/docx';
import { extractTxt } from '../core/formats/txt';
import { parseHeading } from '../core/chapters/patterns';
import { mergeAppend, planAppend, type AppendChapter, type AppendPlan } from '../core/chapters/append';
import { parsePackage } from '../core/web/package';
import type { OutlineEntry, PageText, SourceFormat } from '../core/types';
import { withPdfEngine } from '../engines/webview/EngineHost';
import { newId } from '../storage/db';
import { byteSource, deleteBookFiles, extensionOf, readBytes, readPickedText, storeBookFile } from '../storage/files';
import { ChaptersRepo, SettingsRepo, type ChapterInput } from '../storage/repositories';
import { useLibrary } from '../stores';

const FORMAT_BY_EXT: Record<string, SourceFormat | 'web'> = { pdf: 'pdf', epub: 'epub', docx: 'docx', txt: 'txt', json: 'web' };
const PICKER_TYPES = [
  'application/pdf',
  'application/epub+zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'application/json',
  '*/*',
];

export interface ChapterFile {
  fileName: string;
  chapters: (AppendChapter & { startPage?: number | null })[];
}

/** Lets the reader pick one file. Null when cancelled. */
export async function pickChapterFile(): Promise<{ uri: string; name: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: PICKER_TYPES, multiple: false, copyToCacheDirectory: true });
  if (res.canceled || !res.assets[0]) return null;
  return { uri: res.assets[0].uri, name: res.assets[0].name };
}

/** Reads the chapters of a file without creating a book. */
export async function readChapterFile(file: { uri: string; name: string }, onProgress?: (msg: string) => void): Promise<ChapterFile> {
  const ext = extensionOf(file.name);
  const format = FORMAT_BY_EXT[ext] ?? (file.name.toLowerCase().endsWith('.novel.json') ? 'web' : null);
  if (!format) throw new Error('Định dạng chưa hỗ trợ (PDF, EPUB, DOCX, TXT hoặc .novel.json).');

  if (format === 'web') {
    const pkg = parsePackage(await readPickedText(file.uri));
    return {
      fileName: file.name,
      chapters: pkg.chapters.map((c) => {
        const h = parseHeading(c.title);
        return { number: c.n, volume: null, title: c.title, name: h?.name ?? null, paragraphs: c.paragraphs };
      }),
    };
  }

  const tempId = `tmp-${newId()}`;
  onProgress?.('Đang chép tệp…');
  const { relPath, size } = await storeBookFile(file.uri, tempId, ext);
  try {
    if (!size) throw new Error('Tệp rỗng (0 byte).');
    if (format === 'pdf') {
      const pages: PageText[] = [];
      let outline: OutlineEntry[] = [];
      await withPdfEngine(async (engine) => {
        onProgress?.('Đang mở PDF…');
        const opened = await engine.open(byteSource(relPath));
        try {
          outline = opened.outline ?? [];
          for (let from = 1; from <= opened.numPages; from += 20) {
            const to = Math.min(opened.numPages, from + 19);
            await engine.extract(opened.docId, from, to, (raw) => {
              const lines = buildPageLines(raw);
              pages.push({ page: raw.page, lines, source: lines.length ? 'text' : 'none' });
            });
            onProgress?.(`Đang đọc trang ${to}/${opened.numPages}…`);
          }
        } finally {
          await engine.close(opened.docId);
        }
      });
      if (isScannedPdf(pdfTextStats(pages))) throw new Error('PDF này là ảnh chụp (không có lớp chữ). Hãy nhập như một sách mới rồi chạy OCR.');
      const result = processPdfPages(pages, outline);
      return { fileName: file.name, chapters: result.chapters };
    }
    onProgress?.('Đang đọc tệp…');
    const data = await readBytes(relPath);
    const doc = format === 'epub' ? await extractEpub(data) : format === 'docx' ? await extractDocx(data) : extractTxt(data, file.name);
    onProgress?.('Đang tìm chương…');
    const result = processParagraphs(doc.paragraphs, { outline: doc.outline });
    return { fileName: file.name, chapters: result.chapters };
  } finally {
    deleteBookFiles(relPath, null);
  }
}

type Existing = Awaited<ReturnType<typeof ChaptersRepo.getAllEditable>>[number];

export interface AppendPreview {
  file: ChapterFile;
  plan: AppendPlan<Existing, ChapterFile['chapters'][number]>;
  existingCount: number;
  lastExisting: string | null;
}

export async function previewAppend(bookId: string, file: ChapterFile): Promise<AppendPreview> {
  const existing = await ChaptersRepo.getAllEditable(bookId);
  return { file, plan: planAppend(existing, file.chapters), existingCount: existing.length, lastExisting: existing[existing.length - 1]?.title ?? null };
}

/** Writes the merged chapter list. Reading position, bookmarks and untouched chapters stay. */
export async function applyAppend(bookId: string, preview: AppendPreview, duplicates: 'skip' | 'replace'): Promise<{ added: number; replaced: number; total: number }> {
  const existing = await ChaptersRepo.getAllEditable(bookId);
  const plan = planAppend(existing, preview.file.chapters);
  const merged = mergeAppend(existing, plan, duplicates);
  const inputs: ChapterInput[] = merged.map((c) => {
    const e = c as Partial<Existing> & AppendChapter;
    return {
      id: e.id,
      number: c.number,
      title: c.title,
      name: c.name,
      volume: c.volume,
      paragraphs: c.paragraphs,
      startPage: e.id ? (e.startPage ?? null) : null,
      origin: e.id ? (e.origin ?? null) : 'append',
      readAt: e.id ? (e.readAt ?? null) : null,
    };
  });
  await ChaptersRepo.replaceAll(bookId, inputs);
  const replaced = duplicates === 'replace' ? plan.duplicates.length : 0;
  // Replaced chapters have new text: drop their saved Thuần Việt conversion.
  if (replaced) for (const d of plan.duplicates) await SettingsRepo.set(`conv:${d.existing.id}`, { rev: -1 });
  await useLibrary.getState().reload();
  return { added: plan.fresh.length, replaced, total: inputs.length };
}
