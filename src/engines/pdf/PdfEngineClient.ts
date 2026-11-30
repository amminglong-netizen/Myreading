/**
 * Typed client for the PDF engine runtime. Transport-agnostic: the app wires it to a
 * hidden WebView; tests wire it to the same runtime running inside Node.
 */
import type { OutlineEntry } from '../../core/types';
import type { RawPage } from '../../core/pdf/layout';

export interface EngineTransport {
  post(raw: string): void;
  subscribe(listener: (raw: string) => void): () => void;
}

export interface OpenResult {
  numPages: number;
  title: string | null;
  author: string | null;
  outline: OutlineEntry[];
}

export interface OcrPageResult {
  page: number;
  text: string;
  confidence: number;
}

export class EngineError extends Error {
  code: string;
  constructor(message: string, code: string, name?: string) {
    super(message);
    this.code = code;
    this.name = name ?? 'EngineError';
  }
}

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onEvent?: (e: any) => void;
  timer?: ReturnType<typeof setTimeout>;
};

export interface ByteSource {
  size: number;
  /** Yields base64 chunks in order. */
  chunks(): AsyncIterable<string>;
}

let docCounter = 0;

export class PdfEngineClient {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private readyWaiters: (() => void)[] = [];
  private ready = false;
  private unsubscribe: () => void;

  constructor(private transport: EngineTransport, private requestTimeoutMs = 120_000) {
    this.unsubscribe = transport.subscribe((raw) => this.onMessage(raw));
  }

  dispose() {
    this.unsubscribe();
    for (const p of this.pending.values()) p.reject(new EngineError('Engine disposed', 'disposed'));
    this.pending.clear();
  }

  /** Called when the hosting WebView is unmounted or crashed: pending requests fail clearly. */
  resetConnection(reason = 'Bộ xử lý PDF đã khởi động lại. Hãy thử lại.') {
    this.ready = false;
    for (const p of this.pending.values()) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new EngineError(reason, 'engine-restart'));
    }
    this.pending.clear();
  }

  /** Marks the engine as ready (used when the ready event was observed before subscribing). */
  markReady() {
    this.ready = true;
    this.readyWaiters.splice(0).forEach((f) => f());
  }

  waitReady(timeoutMs = 20_000): Promise<void> {
    if (this.ready) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new EngineError('Bộ xử lý PDF không khởi động được.', 'engine-timeout')), timeoutMs);
      this.readyWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  private onMessage(raw: string) {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.kind === 'event' && msg.event?.type === 'ready') {
      this.markReady();
      return;
    }
    const p = this.pending.get(msg.reqId);
    if (!p) return;
    if (msg.kind === 'event') {
      p.onEvent?.(msg.event);
      this.armTimeout(msg.reqId, p);
      return;
    }
    this.pending.delete(msg.reqId);
    if (p.timer) clearTimeout(p.timer);
    if (msg.kind === 'result') p.resolve(msg.data);
    else p.reject(new EngineError(msg.error?.message ?? 'Lỗi không xác định', msg.error?.code ?? 'unknown', msg.error?.name));
  }

  private armTimeout(reqId: number, p: Pending) {
    if (p.timer) clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      if (this.pending.delete(reqId)) p.reject(new EngineError('Quá thời gian xử lý PDF.', 'timeout'));
    }, this.requestTimeoutMs);
  }

  request<T>(type: string, payload: Record<string, unknown>, onEvent?: (e: any) => void): Promise<T> {
    const reqId = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const p: Pending = { resolve: resolve as (v: unknown) => void, reject, onEvent };
      this.pending.set(reqId, p);
      this.armTimeout(reqId, p);
      this.transport.post(JSON.stringify({ reqId, type, ...payload }));
    });
  }

  /** Streams the document bytes into the engine and opens it. */
  async open(source: ByteSource, onProgress?: (received: number, total: number) => void): Promise<{ docId: string } & OpenResult> {
    await this.waitReady();
    const docId = `doc${++docCounter}_${Date.now()}`;
    await this.request('begin', { docId });
    for await (const chunk of source.chunks()) {
      const r = await this.request<{ received: number }>('chunk', { docId, data: chunk });
      onProgress?.(r.received, source.size);
    }
    const info = await this.request<OpenResult>('open', { docId });
    return { docId, ...info };
  }

  /** Extracts pages [from, to] (1-based, inclusive); `onPage` is called for each page in order. */
  async extract(docId: string, from: number, to: number, onPage: (page: RawPage) => void | Promise<void>): Promise<void> {
    const queue: RawPage[] = [];
    await this.request('extract', { docId, from, to }, (e) => {
      if (e.type === 'page') queue.push({ page: e.page, width: e.width, height: e.height, runs: e.runs });
    });
    for (const p of queue) await onPage(p);
  }

  render(docId: string, page: number, width: number, quality = 0.8): Promise<{ dataUrl: string }> {
    return this.request('render', { docId, page, width, quality });
  }

  ocr(docId: string, page: number, langs: string[], onInit?: (status: string, progress: number) => void): Promise<OcrPageResult> {
    return this.request('ocr', { docId, page, langs }, (e) => {
      if (e.type === 'ocrInit') onInit?.(e.status, e.progress);
    });
  }

  async close(docId: string): Promise<void> {
    try {
      await this.request('close', { docId });
    } catch {
      // closing is best effort
    }
  }
}
