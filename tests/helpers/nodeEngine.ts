/**
 * Runs the real PDF engine runtime (src/engines/webview/runtime/pdfEngine.js) inside Node,
 * with pdf.js' Node build, and returns a PdfEngineClient talking to it — the same client
 * code the app uses with its hidden WebView.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PdfEngineClient, type ByteSource } from '../../src/engines/pdf/PdfEngineClient';
import { bytesToBase64 } from '../../src/core/base64';
import { buildPageLines } from '../../src/core/pdf/layout';
import type { OutlineEntry, PageText } from '../../src/core/types';

const ROOT = join(__dirname, '..', '..');

export function createNodeEngine(): PdfEngineClient {
  const g = globalThis as any;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  g.pdfjsWorker = require('pdfjs-dist/legacy/build/pdf.worker.js');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  g.pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
  const cmapDir = join(ROOT, 'node_modules/pdfjs-dist/cmaps');
  g.__CMAPS = {};
  for (const f of readdirSync(cmapDir)) {
    if (/^(Uni(GB|CNS|JIS|KS)-(UCS2|UTF16)-[HV]|Adobe-(GB1|CNS1|Japan1|Korea1)-UCS2)\.bcmap$/.test(f)) {
      g.__CMAPS[f.replace('.bcmap', '')] = readFileSync(join(cmapDir, f)).toString('base64');
    }
  }
  const listeners = new Set<(raw: string) => void>();
  g.__engineSend = (raw: string) => setImmediate(() => listeners.forEach((l) => l(raw)));
  const client = new PdfEngineClient({
    post: (raw) => setImmediate(() => g.__engineReceive(raw)),
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  });
  const code = readFileSync(join(ROOT, 'src/engines/webview/runtime/pdfEngine.js'), 'utf8');
  // eslint-disable-next-line no-new-func
  new Function(code)();
  return client;
}

export function fileSource(path: string, chunkSize = 256 * 1024): ByteSource {
  const data = new Uint8Array(readFileSync(path));
  return {
    size: data.length,
    async *chunks() {
      for (let i = 0; i < data.length; i += chunkSize) yield bytesToBase64(data.subarray(i, i + chunkSize));
    },
  };
}

export interface ExtractedPdf {
  pages: PageText[];
  outline: OutlineEntry[];
  numPages: number;
  title: string | null;
}

export async function extractPdf(client: PdfEngineClient, path: string, batch = 50): Promise<ExtractedPdf> {
  const opened = await client.open(fileSource(path));
  const pages: PageText[] = [];
  for (let from = 1; from <= opened.numPages; from += batch) {
    await client.extract(opened.docId, from, Math.min(opened.numPages, from + batch - 1), (raw) => {
      const lines = buildPageLines(raw);
      pages.push({ page: raw.page, lines, source: lines.length ? 'text' : 'none' });
    });
  }
  await client.close(opened.docId);
  return { pages, outline: opened.outline, numPages: opened.numPages, title: opened.title };
}

export function fixture(name: string): string {
  return join(ROOT, 'tests/fixtures/pdf', name);
}

export function expected(name: string): any {
  return JSON.parse(readFileSync(fixture(name), 'utf8'));
}
