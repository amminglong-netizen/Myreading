/* eslint-disable */
/**
 * PDF Engine runtime — runs inside a hidden WebView (and inside Node for tests).
 * Requires the pdf.js UMD build (`pdfjsLib`) and worker (`pdfjsWorker`) to be loaded first;
 * with `pdfjsWorker` on globalThis, pdf.js uses its in-thread "fake worker" so no
 * separate worker file or network access is needed.
 *
 * Protocol (JSON strings):
 *   request  { reqId, type, ...payload }
 *   response { reqId, kind: 'event' | 'result' | 'error', ... }
 */
(function (root) {
  'use strict';
  var pdfjsLib = root.pdfjsLib;
  var docs = {};
  var ocrWorker = null;
  var ocrLangs = null;
  var seen = {};
  var seenOrder = [];

  function send(msg) {
    var raw = JSON.stringify(msg);
    if (root.ReactNativeWebView) root.ReactNativeWebView.postMessage(raw);
    else if (root.__engineSend) root.__engineSend(raw);
  }

  function b64ToBytes(b64) {
    var bin = root.atob(b64);
    var len = bin.length;
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function round(n) {
    return Math.round(n * 100) / 100;
  }

  function friendlyError(e) {
    var name = (e && e.name) || 'Error';
    var message = (e && e.message) || String(e);
    if (name === 'PasswordException') return { name: name, code: 'password', message: 'PDF được bảo vệ bằng mật khẩu nên không thể đọc.' };
    if (name === 'InvalidPDFException') return { name: name, code: 'invalid', message: 'Tệp PDF bị hỏng hoặc không đúng định dạng.' };
    if (name === 'MissingPDFException') return { name: name, code: 'missing', message: 'Không tìm thấy dữ liệu PDF.' };
    if (name === 'OcrUnavailable') return { name: name, code: 'ocr-unavailable', message: message };
    return { name: name, code: 'unknown', message: message };
  }

  async function resolveOutline(doc) {
    var raw;
    try {
      raw = await doc.getOutline();
    } catch (e) {
      return [];
    }
    if (!raw) return [];
    var out = [];
    async function walk(items, depth) {
      for (var i = 0; i < items.length && out.length < 10000; i++) {
        var it = items[i];
        var page = null;
        try {
          var dest = it.dest;
          if (typeof dest === 'string') dest = await doc.getDestination(dest);
          if (Array.isArray(dest) && dest[0]) {
            page = typeof dest[0] === 'number' ? dest[0] + 1 : (await doc.getPageIndex(dest[0])) + 1;
          }
        } catch (e) {
          page = null;
        }
        if (page && it.title) out.push({ title: String(it.title), page: page, depth: depth });
        if (it.items && it.items.length) await walk(it.items, depth + 1);
      }
    }
    await walk(raw, 0);
    return out;
  }

  async function renderToCanvas(doc, pageNo, targetWidth) {
    var page = await doc.getPage(pageNo);
    var base = page.getViewport({ scale: 1 });
    var scale = Math.max(0.1, targetWidth / base.width);
    var viewport = page.getViewport({ scale: scale });
    var canvas = root.document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: viewport }).promise;
    page.cleanup();
    return canvas;
  }

  function loadScript(src, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var s = root.document.createElement('script');
      var timer = setTimeout(function () {
        reject(new Error('timeout'));
      }, timeoutMs);
      s.src = src;
      s.onload = function () {
        clearTimeout(timer);
        resolve();
      };
      s.onerror = function () {
        clearTimeout(timer);
        reject(new Error('network'));
      };
      root.document.head.appendChild(s);
    });
  }

  async function ensureOcr(langs, reqId) {
    if (ocrWorker && ocrLangs === langs.join('+')) return ocrWorker;
    if (!root.Tesseract) {
      try {
        await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js', 30000);
      } catch (e) {
        var err = new Error('Không tải được bộ OCR. OCR cần kết nối Internet ở lần dùng đầu tiên để tải dữ liệu nhận dạng tiếng Việt/Anh.');
        err.name = 'OcrUnavailable';
        throw err;
      }
    }
    if (ocrWorker) {
      try { await ocrWorker.terminate(); } catch (e) {}
    }
    ocrWorker = await root.Tesseract.createWorker(langs, 1, {
      logger: function (m) {
        if (m && m.status && typeof m.progress === 'number') {
          send({ reqId: reqId, kind: 'event', event: { type: 'ocrInit', status: m.status, progress: m.progress } });
        }
      },
    });
    ocrLangs = langs.join('+');
    return ocrWorker;
  }

  /** Serves the CJK CMaps embedded in the page (window.__CMAPS) so CJK PDFs work offline. */
  function EmbeddedCMapFactory(opts) {
    this.baseUrl = (opts && opts.baseUrl) || 'embedded:';
    this.isCompressed = true;
  }
  EmbeddedCMapFactory.prototype.fetch = function (args) {
    var name = args && args.name;
    var table = root.__CMAPS || {};
    if (!name || !table[name]) return Promise.reject(new Error('CMap ' + name + ' is not bundled'));
    return Promise.resolve({ cMapData: b64ToBytes(table[name]), compressionType: 1 });
  };

  var handlers = {
    ping: async function () {
      return { ok: true, pdfjs: pdfjsLib && pdfjsLib.version };
    },
    begin: async function (msg) {
      docs[msg.docId] = { parts: [], size: 0, doc: null };
      return { ok: true };
    },
    chunk: async function (msg) {
      var d = docs[msg.docId];
      if (!d) throw new Error('Unknown document ' + msg.docId);
      var bytes = b64ToBytes(msg.data);
      d.parts.push(bytes);
      d.size += bytes.length;
      return { received: d.size };
    },
    open: async function (msg) {
      var d = docs[msg.docId];
      if (!d) throw new Error('Unknown document ' + msg.docId);
      var data = new Uint8Array(d.size);
      var off = 0;
      for (var i = 0; i < d.parts.length; i++) {
        data.set(d.parts[i], off);
        off += d.parts[i].length;
      }
      d.parts = [];
      var task = pdfjsLib.getDocument({
        data: data,
        isEvalSupported: false,
        disableFontFace: true,
        useSystemFonts: false,
        verbosity: 0,
        stopAtErrors: false,
        cMapUrl: 'embedded:',
        cMapPacked: true,
        CMapReaderFactory: EmbeddedCMapFactory,
      });
      d.doc = await task.promise;
      var info = {};
      try {
        var meta = await d.doc.getMetadata();
        info = (meta && meta.info) || {};
      } catch (e) {}
      var outline = await resolveOutline(d.doc);
      return {
        numPages: d.doc.numPages,
        title: info.Title ? String(info.Title) : null,
        author: info.Author ? String(info.Author) : null,
        outline: outline,
      };
    },
    extract: async function (msg) {
      var d = docs[msg.docId];
      if (!d || !d.doc) throw new Error('Document not open');
      var to = Math.min(msg.to, d.doc.numPages);
      for (var p = msg.from; p <= to; p++) {
        var runs = [];
        var width = 0;
        var height = 0;
        try {
          var page = await d.doc.getPage(p);
          var viewport = page.getViewport({ scale: 1 });
          width = viewport.width;
          height = viewport.height;
          var tc = await page.getTextContent({ includeMarkedContent: false });
          for (var i = 0; i < tc.items.length; i++) {
            var it = tc.items[i];
            if (typeof it.str !== 'string' || it.str.length === 0) continue;
            var tx = pdfjsLib.Util.transform(viewport.transform, it.transform);
            var fh = Math.hypot(tx[2], tx[3]);
            runs.push([it.str, round(tx[4]), round(tx[5]), round(it.width * viewport.scale), round(fh), it.hasEOL ? 1 : 0]);
          }
          page.cleanup();
        } catch (e) {
          send({ reqId: msg.reqId, kind: 'event', event: { type: 'pageError', page: p, message: String((e && e.message) || e) } });
        }
        send({ reqId: msg.reqId, kind: 'event', event: { type: 'page', page: p, width: round(width), height: round(height), runs: runs } });
      }
      return { from: msg.from, to: to };
    },
    render: async function (msg) {
      var d = docs[msg.docId];
      if (!d || !d.doc) throw new Error('Document not open');
      var canvas = await renderToCanvas(d.doc, msg.page, msg.width || 360);
      var url = canvas.toDataURL('image/jpeg', msg.quality || 0.8);
      canvas.width = 0;
      canvas.height = 0;
      return { dataUrl: url };
    },
    ocr: async function (msg) {
      var d = docs[msg.docId];
      if (!d || !d.doc) throw new Error('Document not open');
      var worker = await ensureOcr(msg.langs || ['vie', 'eng'], msg.reqId);
      var canvas = await renderToCanvas(d.doc, msg.page, msg.width || 1800);
      var res = await worker.recognize(canvas);
      canvas.width = 0;
      canvas.height = 0;
      var data = res && res.data ? res.data : {};
      return { page: msg.page, text: data.text || '', confidence: typeof data.confidence === 'number' ? data.confidence : 0 };
    },
    close: async function (msg) {
      var d = docs[msg.docId];
      if (d && d.doc) {
        try { await d.doc.destroy(); } catch (e) {}
      }
      delete docs[msg.docId];
      return { ok: true };
    },
  };

  root.__engineReceive = function (raw) {
    var msg;
    try {
      msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) {
      return;
    }
    if (msg.reqId && seen[msg.reqId]) return; // Android may deliver a message on both window and document
    if (msg.reqId) {
      seen[msg.reqId] = 1;
      seenOrder.push(msg.reqId);
      if (seenOrder.length > 500) delete seen[seenOrder.shift()];
    }
    var h = handlers[msg.type];
    if (!h) {
      send({ reqId: msg.reqId, kind: 'error', error: { name: 'UnknownRequest', code: 'unknown', message: 'Unknown request ' + msg.type } });
      return;
    }
    h(msg).then(
      function (data) {
        send({ reqId: msg.reqId, kind: 'result', data: data });
      },
      function (e) {
        send({ reqId: msg.reqId, kind: 'error', error: friendlyError(e) });
      },
    );
  };

  function onMessage(e) {
    root.__engineReceive(e.data);
  }
  if (root.addEventListener) root.addEventListener('message', onMessage);
  if (root.document && root.document.addEventListener) root.document.addEventListener('message', onMessage);

  send({ reqId: 0, kind: 'event', event: { type: 'ready', pdfjs: pdfjsLib ? pdfjsLib.version : null } });
})(typeof window !== 'undefined' ? window : globalThis);
