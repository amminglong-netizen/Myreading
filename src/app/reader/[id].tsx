/**
 * Reader screen — Reader Engine host.
 * The text lives in a WebView (native selection + CSS pagination); this screen owns
 * data loading, chapter navigation, progress persistence, bookmarks and the chrome UI.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { WebView, type WebViewHandle, type WebViewMessageEvent } from '@/ui/WebViewCompat';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { copyText } from '@/ui/clipboard';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { BookmarksRepo, BooksRepo, ChaptersRepo, ProgressRepo } from '@/storage/repositories';
import type { Book, Bookmark, Chapter, ChapterMeta } from '@/storage/models';
import { useLibrary, useSettings } from '@/stores';
import { READER_HTML } from '@/reader/readerHtml';
import { runtimeSettings, THEMES } from '@/reader/settings';
import { ReadingSettingsPanel } from '@/reader/ReadingSettingsPanel';
import { ThuanVietPanel } from '@/reader/ThuanVietPanel';
import { QuickEditSheet, type QuickEditData } from '@/reader/QuickEditSheet';
import { convertedChapter, engineFor, useDictVersion } from '@/services/dictionary';
import { locate } from '@/core/dict/engine';
import { useSmoothJob } from '@/services/gemini';
import { PolishedRepo } from '@/storage/repositories';
import { COPY_LIMIT_CHARS, displayNumber, planRange, rangeLabel, resolveChapter } from '@/reader/copyRange';
import { TocList } from '@/ui/TocList';
import { Button, EmptyState, IconButton, ProgressBar, Sheet } from '@/ui/components';
import { formatPercent } from '@/ui/format';
import { space } from '@/ui/theme';

interface Anchor {
  ch: number;
  id: string;
  i: number;
  off: number;
}

interface PositionMsg {
  type: 'position';
  anchor: Anchor;
  page: number;
  pages: number;
  chapterProgress: number;
  scrollY: number;
  atEnd: boolean;
}

type SheetKind = 'settings' | 'toc' | 'more' | 'copy' | 'mark' | 'viet' | null;

/** A chapter as displayed: the original, its offline "thuần Việt" version, or the Gemini "dịch mượt" version. */
type ShownChapter = Chapter & { converted?: boolean; smooth?: boolean };

function chapterText(ch: ShownChapter): string {
  return [ch.title, ...ch.paragraphs].join('\n\n');
}

export default function ReaderScreen() {
  const params = useLocalSearchParams<{ id: string; chapter?: string; paragraph?: string; offset?: string }>();
  const bookId = params.id;
  const insets = useSafeAreaInsets();
  const settings = useSettings((s) => s.settings);
  const updateSettings = useSettings((s) => s.update);
  const theme = THEMES[settings.theme];

  const [book, setBook] = useState<Book | null>(null);
  const [metas, setMetas] = useState<ChapterMeta[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [webReady, setWebReady] = useState(false);
  const [contentShown, setContentShown] = useState(false);
  const [chrome, setChrome] = useState(false);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pos, setPos] = useState<{ idx: number; page: number; pages: number; chapterProgress: number; percent: number; anchor: Anchor | null }>({
    idx: 0, page: 0, pages: 1, chapterProgress: 0, percent: 0, anchor: null,
  });
  const [markTarget, setMarkTarget] = useState<Bookmark | null>(null);

  const web = useRef<WebViewHandle>(null);
  const seq = useRef(0);
  const metasRef = useRef<ChapterMeta[]>([]);
  const bookRef = useRef<Book | null>(null);
  const startAnchor = useRef<Anchor | null>(null);
  const loaded = useRef<Set<number>>(new Set());
  const chapterCache = useRef<Map<number, Chapter>>(new Map());
  const currentIdx = useRef(0);
  const lastPosition = useRef<PositionMsg | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readMarked = useRef<Set<string>>(new Set());
  const selectionWaiters = useRef<Map<number, (s: any) => void>>(new Map());
  const modeRef = useRef(settings.mode);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const totalChars = useMemo(() => metas.reduce((n, m) => n + m.charCount, 0), [metas]);
  const totalRef = useRef(0);
  const bookmarksRef = useRef<Bookmark[]>([]);
  useEffect(() => {
    totalRef.current = totalChars;
  }, [totalChars]);
  useEffect(() => {
    bookmarksRef.current = bookmarks;
  }, [bookmarks]);

  const send = useCallback((msg: Record<string, unknown>) => {
    seq.current += 1;
    web.current?.postMessage(JSON.stringify({ ...msg, seq: seq.current }));
  }, []);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 1800);
  }, []);

  // ---------- data ----------

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const b = await BooksRepo.get(bookId);
        if (!b) throw new Error('Không tìm thấy sách.');
        if (b.status !== 'ready') throw new Error('Sách chưa xử lý xong.');
        const [chs, progress, bms] = await Promise.all([ChaptersRepo.listMeta(bookId), ProgressRepo.get(bookId), BookmarksRepo.list(bookId)]);
        if (!chs.length) throw new Error('Sách không có chương nào.');
        if (!alive) return;
        bookRef.current = b;
        metasRef.current = chs;
        setBook(b);
        setMetas(chs);
        setBookmarks(bms);
        for (const ch of chs) if (ch.readAt) readMarked.current.add(ch.id);
        const requested = params.chapter !== undefined ? Number(params.chapter) : NaN;
        if (Number.isFinite(requested) && chs[requested]) {
          startAnchor.current = {
            ch: requested,
            id: chs[requested].id,
            i: params.paragraph !== undefined ? Number(params.paragraph) : -1,
            off: params.offset !== undefined ? Number(params.offset) : 0,
          };
        } else if (progress) {
          const meta = chs.find((m) => m.id === progress.chapterId) ?? chs[Math.min(progress.chapterIdx, chs.length - 1)];
          startAnchor.current = { ch: meta.idx, id: meta.id, i: meta.id === progress.chapterId ? progress.paragraph : -1, off: progress.charOffset };
        } else {
          startAnchor.current = { ch: 0, id: chs[0].id, i: -1, off: 0 };
        }
        currentIdx.current = startAnchor.current.ch;
        setPos((p) => ({ ...p, idx: startAnchor.current!.ch }));
      } catch (e) {
        if (alive) setFailure(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [bookId, params.chapter, params.paragraph, params.offset]);

  const pureRef = useRef(settings.pureViet);
  const styleRef = useRef(settings.vietStyle);
  const convertedCache = useRef<Map<string, ShownChapter>>(new Map());
  const showSmoothRef = useRef(settings.showSmooth);
  const smoothCache = useRef<Map<string, string[] | null>>(new Map());
  const [smoothIds, setSmoothIds] = useState<Set<string>>(new Set());
  const smoothIdsRef = useRef<Set<string>>(new Set());

  const getChapter = useCallback(
    async (idx: number): Promise<ShownChapter | null> => {
      let ch = chapterCache.current.get(idx) ?? null;
      if (!ch) {
        ch = await ChaptersRepo.getByIndex(bookId, idx);
        if (ch) {
          chapterCache.current.set(idx, ch);
          if (chapterCache.current.size > 6) {
            const first = chapterCache.current.keys().next().value;
            if (first !== undefined && first !== idx) chapterCache.current.delete(first);
          }
        }
      }
      if (!ch) return ch;
      // Gemini "dịch mượt" version first, when there is one.
      if (showSmoothRef.current && smoothIdsRef.current.has(ch.id)) {
        if (!smoothCache.current.has(ch.id)) {
          const p = await PolishedRepo.get(ch.id);
          smoothCache.current.set(ch.id, p && p.paragraphs.length === ch.paragraphs.length ? p.paragraphs : null);
        }
        const sm = smoothCache.current.get(ch.id);
        if (sm) return { ...ch, paragraphs: sm, smooth: true };
      }
      if (!pureRef.current) return ch;
      // "Thuần Việt": converted with the offline dictionary (saved per chapter and reused until a
      // dictionary change touches it); the stored text stays untouched.
      const hit = convertedCache.current.get(ch.id);
      if (hit) return hit;
      const conv = await convertedChapter(bookId, ch, styleRef.current ?? 'natural');
      const shown: ShownChapter = { ...ch, title: conv.title, paragraphs: conv.paragraphs, converted: true };
      convertedCache.current.set(ch.id, shown);
      if (convertedCache.current.size > 8) {
        const first = convertedCache.current.keys().next().value;
        if (first !== undefined) convertedCache.current.delete(first);
      }
      return shown;
    },
    [bookId],
  );

  const runtimeChapter = useCallback(
    (ch: ShownChapter) => ({
      id: ch.id,
      index: ch.idx,
      title: ch.title,
      paragraphs: ch.paragraphs,
      // Highlights point into the original wording; not shown on the rewritten Gemini text.
      marks: ch.smooth ? [] : bookmarksRef.current
        .filter((b) => b.kind === 'highlight' && b.chapterId === ch.id && b.endOffset !== null)
        .map((b) => ({ id: b.id, i: b.paragraph, start: b.charOffset, end: b.endOffset })),
    }),
    [],
  );
  const loadChapter = useCallback(
    async (idx: number, opts: { anchor?: Anchor; at?: 'start' | 'end' } = {}) => {
      const ch = await getChapter(idx);
      if (!ch) return;
      loaded.current = new Set([idx]);
      currentIdx.current = idx;
      send({ type: 'load', chapter: runtimeChapter(ch), anchor: opts.anchor ?? null, at: opts.at ?? 'start' });
      setContentShown(true);
    },
    [getChapter, runtimeChapter, send],
  );

  /** Re-renders the chapter being read (same position), e.g. after switching original/edited text. */
  const reloadCurrent = useCallback(async () => {
    const a = lastPosition.current?.anchor;
    await loadChapter(currentIdx.current, a ? { anchor: a } : { at: 'start' });
  }, [loadChapter]);

  // Chapters with a Gemini version; re-render when the chapter being read just got one.
  const smoothVersion = useSmoothJob((s) => s.version);
  const contentShownRef = useRef(false);
  useEffect(() => {
    contentShownRef.current = contentShown;
  }, [contentShown]);
  useEffect(() => {
    let alive = true;
    PolishedRepo.ids(bookId).then((ids) => {
      if (!alive) return;
      const prev = smoothIdsRef.current;
      smoothCache.current.clear();
      smoothIdsRef.current = ids;
      setSmoothIds(ids);
      const cur = metasRef.current[currentIdx.current]?.id;
      // Re-render when the chapter being read got (or lost) a Gemini version, or was re-translated.
      const changed = cur ? ids.has(cur) !== prev.has(cur) || (ids.has(cur) && !useSmoothJob.getState().running) : false;
      if (changed && contentShownRef.current && showSmoothRef.current) void reloadCurrent();
    });
    return () => {
      alive = false;
    };
  }, [bookId, smoothVersion, reloadCurrent]);

  useEffect(() => {
    if (showSmoothRef.current === settings.showSmooth) return;
    showSmoothRef.current = settings.showSmooth;
    if (contentShown) void reloadCurrent();
  }, [settings.showSmooth, contentShown, reloadCurrent]);

  // A dictionary changed or the switch was flipped: re-render the chapter being read.
  const dictVersion = useDictVersion((s) => s.version);
  const dictSeen = useRef(dictVersion);
  const skipNextReload = useRef(false);
  useEffect(() => {
    const switched = pureRef.current !== settings.pureViet || styleRef.current !== settings.vietStyle;
    const dictChanged = dictSeen.current !== dictVersion;
    if (!switched && !dictChanged) return;
    pureRef.current = settings.pureViet;
    styleRef.current = settings.vietStyle;
    dictSeen.current = dictVersion;
    convertedCache.current.clear();
    // A quick-edit saved with "apply now" off keeps the chapter on screen as it is.
    if (skipNextReload.current && !switched) {
      skipNextReload.current = false;
      return;
    }
    if (contentShown && (switched || settings.pureViet)) void reloadCurrent();
  }, [settings.pureViet, settings.vietStyle, dictVersion, contentShown, reloadCurrent]);

  // ---------- progress ----------

  const persist = useCallback(async () => {
    const p = lastPosition.current;
    const b = bookRef.current;
    if (!p || !b) return;
    const meta = metasRef.current[p.anchor.ch];
    if (!meta) return;
    const total = totalRef.current || 1;
    await ProgressRepo.save({
      bookId: b.id,
      chapterId: meta.id,
      chapterIdx: meta.idx,
      paragraph: p.anchor.i,
      charOffset: p.anchor.off,
      page: p.page,
      pageCount: p.pages,
      scrollY: p.scrollY,
      chapterProgress: p.chapterProgress,
      percent: Math.min(1, (meta.charStart + p.chapterProgress * meta.charCount) / total),
      mode: modeRef.current,
    });
  }, []);

  const flush = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    return persist().catch(() => undefined);
  }, [persist]);

  const markRead = useCallback((meta: ChapterMeta | undefined) => {
    if (!meta || readMarked.current.has(meta.id)) return;
    readMarked.current.add(meta.id);
    ChaptersRepo.markRead(meta.id).catch(() => undefined);
    metasRef.current = metasRef.current.map((m) => (m.id === meta.id ? { ...m, readAt: Date.now() } : m));
    setMetas(metasRef.current);
  }, []);

  const onPosition = useCallback(
    (msg: PositionMsg) => {
      lastPosition.current = msg;
      const meta = metasRef.current[msg.anchor.ch];
      if (!meta) return;
      const prevIdx = currentIdx.current;
      if (msg.anchor.ch !== prevIdx) {
        if (msg.anchor.ch > prevIdx) markRead(metasRef.current[prevIdx]);
        currentIdx.current = msg.anchor.ch;
      }
      if (msg.atEnd || msg.chapterProgress >= 0.995) markRead(meta);
      const total = totalRef.current || 1;
      setPos({
        idx: msg.anchor.ch,
        page: msg.page,
        pages: msg.pages,
        chapterProgress: msg.chapterProgress,
        percent: Math.min(1, (meta.charStart + msg.chapterProgress * meta.charCount) / total),
        anchor: msg.anchor,
      });
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        persist().catch(() => undefined);
      }, 500);
    },
    [markRead, persist],
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void flush();
    });
    return () => {
      sub.remove();
      void flush().then(() => useLibrary.getState().reload());
    };
  }, [flush]);

  useEffect(() => {
    if (!settings.keepAwake) return;
    activateKeepAwakeAsync('reader').catch(() => undefined);
    return () => {
      deactivateKeepAwake('reader').catch(() => undefined);
    };
  }, [settings.keepAwake]);

  // ---------- runtime wiring ----------

  const pushSettings = useCallback(() => {
    send({
      type: 'settings',
      settings: runtimeSettings(useSettings.getState().settings, insets.top, insets.bottom),
      mode: useSettings.getState().settings.mode,
      dir: useSettings.getState().settings.direction,
    });
  }, [insets.top, insets.bottom, send]);

  // Initial load once both the page and the data are ready.
  useEffect(() => {
    if (!webReady || !metas.length || contentShown || !startAnchor.current) return;
    pushSettings();
    void loadChapter(startAnchor.current.ch, { anchor: startAnchor.current });
  }, [webReady, metas.length, contentShown, pushSettings, loadChapter]);

  // Live settings updates (font, theme, mode…) keep the reading position.
  useEffect(() => {
    if (!webReady || !contentShown) return;
    if (modeRef.current !== settings.mode) {
      modeRef.current = settings.mode;
      if (settings.mode === 'paginated') loaded.current = new Set([currentIdx.current]);
    }
    pushSettings();
  }, [settings, webReady, contentShown, pushSettings]);

  const onEdge = useCallback(
    async (dir: 'next' | 'prev') => {
      const list = metasRef.current;
      if (modeRef.current === 'paginated') {
        const idx = currentIdx.current;
        if (dir === 'next') {
          if (idx + 1 < list.length) {
            markRead(list[idx]);
            await loadChapter(idx + 1, { at: 'start' });
          } else {
            markRead(list[idx]);
            send({ type: 'noMore', dir });
            showToast('Bạn đã đọc hết sách 🎉');
            if (bookRef.current) BooksRepo.update(bookRef.current.id, { finished: true }).catch(() => undefined);
          }
        } else if (idx > 0) await loadChapter(idx - 1, { at: 'end' });
        else {
          send({ type: 'noMore', dir });
          showToast('Đây là trang đầu tiên');
        }
        return;
      }
      // Continuous: stream neighbouring chapters into the page.
      const indices = [...loaded.current];
      if (dir === 'next') {
        const nextIdx = Math.max(...indices) + 1;
        if (nextIdx >= list.length) return send({ type: 'noMore', dir });
        const ch = await getChapter(nextIdx);
        if (!ch) return;
        loaded.current.add(nextIdx);
        send({ type: 'append', chapter: runtimeChapter(ch) });
      } else {
        const prevIdx = Math.min(...indices) - 1;
        if (prevIdx < 0) return send({ type: 'noMore', dir });
        const ch = await getChapter(prevIdx);
        if (!ch) return;
        loaded.current.add(prevIdx);
        send({ type: 'prepend', chapter: runtimeChapter(ch) });
      }
    },
    [getChapter, loadChapter, markRead, runtimeChapter, send, showToast],
  );

  const requestSelection = useCallback(
    () =>
      new Promise<any>((resolve) => {
        const reqId = Date.now();
        selectionWaiters.current.set(reqId, resolve);
        send({ type: 'getSelection', reqId });
        setTimeout(() => {
          if (selectionWaiters.current.delete(reqId)) resolve(null);
        }, 1500);
      }),
    [send],
  );

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let msg: any;
      try {
        msg = JSON.parse(e.nativeEvent.data);
      } catch {
        return;
      }
      switch (msg.type) {
        case 'ready':
          setWebReady(true);
          break;
        case 'position':
          onPosition(msg as PositionMsg);
          break;
        case 'edge':
          void onEdge(msg.dir);
          break;
        case 'tap':
          setChrome((v) => !v);
          break;
        case 'turn':
          setChrome(false);
          break;
        case 'sections':
          // Continuous mode: the page reports which chapters it actually keeps in the DOM.
          if (Array.isArray(msg.list) && msg.list.length) loaded.current = new Set<number>(msg.list);
          break;
        case 'selectionChange':
          setHasSelection(!!msg.has);
          break;
        case 'selection': {
          const w = selectionWaiters.current.get(msg.reqId);
          if (w) {
            selectionWaiters.current.delete(msg.reqId);
            w(msg.selection);
          }
          break;
        }
        case 'markTap': {
          const b = bookmarksRef.current.find((x) => x.id === msg.id);
          if (b) {
            setMarkTarget(b);
            setSheet('mark');
          }
          break;
        }
        default:
          break;
      }
    },
    [onEdge, onPosition],
  );

  // ---------- actions ----------

  const jumpTo = useCallback(
    async (idx: number) => {
      setSheet(null);
      setChrome(false);
      await flush();
      await loadChapter(idx, { at: 'start' });
    },
    [flush, loadChapter],
  );

  const currentBookmark = useMemo(() => {
    const a = pos.anchor;
    if (!a) return null;
    return bookmarks.find((b) => b.kind === 'bookmark' && b.chapterId === a.id && b.paragraph === a.i && Math.abs(b.charOffset - a.off) < 400) ?? null;
  }, [bookmarks, pos.anchor]);

  const toggleBookmark = async () => {
    const a = pos.anchor;
    if (!a || !book) return;
    Haptics.selectionAsync().catch(() => undefined);
    if (currentBookmark) {
      await BookmarksRepo.remove(currentBookmark.id);
      setBookmarks(bookmarks.filter((b) => b.id !== currentBookmark.id));
      showToast('Đã bỏ dấu trang');
      return;
    }
    const ch = await getChapter(a.ch);
    const para = a.i >= 0 ? ch?.paragraphs[a.i] ?? '' : ch?.title ?? '';
    const excerpt = (para.slice(a.off) || para).slice(0, 160);
    const bm = await BookmarksRepo.add({
      bookId: book.id, kind: 'bookmark', chapterId: a.id, chapterIdx: a.ch, paragraph: a.i, charOffset: a.off,
      endOffset: null, excerpt, note: null, percent: pos.percent,
    });
    setBookmarks([...bookmarks, bm]);
    showToast('Đã thêm dấu trang');
  };

  // Copy actions start the clipboard write synchronously inside the tap (required by Safari).
  // ---------- quick dictionary edit ----------
  const [quick, setQuick] = useState<QuickEditData | null>(null);
  const startQuickEdit = async () => {
    const sel = await requestSelection();
    const text = String(sel?.text ?? '').replace(/\s+/g, ' ').trim();
    if (!sel?.anchor || !text) {
      showToast('Chọn một từ hoặc cụm từ để sửa');
      return;
    }
    if (text.length > 80) {
      showToast('Chọn ngắn hơn: một từ hoặc cụm từ');
      return;
    }
    let source = text;
    let shown = text;
    try {
      const engine = await engineFor(bookId, settings.vietStyle);
      const idx = sel.anchor.ch as number;
      const original = chapterCache.current.get(idx) ?? (await ChaptersRepo.getByIndex(bookId, idx));
      const para = original?.paragraphs[sel.anchor.i];
      const smoothShown = settings.showSmooth && original && smoothIdsRef.current.has(original.id);
      if (settings.pureViet && para && !smoothShown && sel.end > sel.start) {
        // Map the selection in the converted paragraph back to the convert wording.
        const conv = engine.convertWithSegments(para);
        if (conv.text.slice(sel.start, sel.end).trim() === text || conv.text.includes(text)) {
          const loc = locate(conv, sel.start, sel.end);
          source = loc.source || text;
          shown = loc.shown || text;
        }
      } else if (!smoothShown) {
        shown = engine(text);
      }
    } catch {
      // fall back to the selected text
    }
    send({ type: 'clearSelection' });
    setQuick({ source, shown });
  };

  const copySelection = () => {
    const text = requestSelection().then((sel) => (sel?.text ? String(sel.text) : ''));
    copyText(text)
      .then((t) => {
        if (!t) return;
        send({ type: 'clearSelection' });
        showToast(`Đã sao chép ${t.length.toLocaleString('vi-VN')} ký tự`);
      })
      .catch((e) => showToast(e instanceof Error ? e.message : 'Không sao chép được'));
  };

  const highlightSelection = async () => {
    const sel = await requestSelection();
    if (!sel?.anchor || !book || sel.end <= sel.start) {
      showToast('Chọn chữ trong một đoạn văn để đánh dấu');
      return;
    }
    const bm = await BookmarksRepo.add({
      bookId: book.id, kind: 'highlight', chapterId: sel.anchor.id, chapterIdx: sel.anchor.ch, paragraph: sel.anchor.i,
      charOffset: sel.start, endOffset: sel.end, excerpt: String(sel.text).slice(0, 1000), note: null, percent: pos.percent,
    });
    setBookmarks([...bookmarks, bm]);
    send({ type: 'addMark', chapterId: sel.anchor.id, mark: { id: bm.id, i: bm.paragraph, start: bm.charOffset, end: bm.endOffset } });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    showToast('Đã đánh dấu');
  };

  const copyChapter = () => {
    setSheet(null);
    const text = getChapter(pos.idx).then((ch) => (ch ? chapterText(ch) : ''));
    copyText(text)
      .then((t) => showToast(`Đã sao chép chương (${t.length.toLocaleString('vi-VN')} ký tự)`))
      .catch((e) => showToast(e instanceof Error ? e.message : 'Không sao chép được'));
  };

  /** Copies chapters [from, to] (TOC positions), clamped to the copy limit. */
  const copyChapterRange = (fromIdx: number, toIdx: number) => {
    const plan = planRange(metasRef.current, fromIdx, toIdx);
    if (!plan) return;
    setSheet(null);
    const label = rangeLabel(metasRef.current, plan.from, plan.to);
    const text = (async () => {
      const parts: string[] = [];
      for (let i = plan.from; i <= plan.to; i++) {
        const ch = await getChapter(i);
        if (ch) parts.push(chapterText(ch));
      }
      return parts.join('\n\n\n');
    })();
    copyText(text)
      .then(() =>
        showToast(
          plan.truncated
            ? `Đã sao chép ${label} (${plan.count} chương, giới hạn ${COPY_LIMIT_CHARS.toLocaleString('vi-VN')} ký tự)`
            : `Đã sao chép ${label} (${plan.count} chương)`,
        ),
      )
      .catch((e) => showToast(e instanceof Error ? e.message : 'Không sao chép được'));
  };

  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const openCopySheet = () => {
    const cur = metasRef.current[pos.idx];
    const n = cur ? displayNumber(cur) : pos.idx + 1;
    setRangeFrom(String(n));
    setRangeTo(String(n + 9));
    setSheet('copy');
  };
  const customRange = useMemo(() => {
    const a = resolveChapter(metas, parseInt(rangeFrom, 10), pos.idx);
    if (a === null) return { error: rangeFrom ? `Không tìm thấy chương ${rangeFrom}` : 'Nhập chương bắt đầu' };
    const b = resolveChapter(metas, parseInt(rangeTo, 10), a);
    if (b === null) return { error: rangeTo ? `Không tìm thấy chương ${rangeTo}` : 'Nhập chương kết thúc' };
    const plan = planRange(metas, a, b);
    return plan ? { plan } : { error: 'Không có chương' };
  }, [metas, rangeFrom, rangeTo, pos.idx]);
  const quickRange = (count: number) => {
    const plan = planRange(metas, pos.idx, pos.idx + count - 1);
    return plan ? rangeLabel(metas, plan.from, plan.to) + (plan.count < count ? ` (${plan.count} chương)` : '') : '';
  };

  const removeHighlight = async (b: Bookmark) => {
    await BookmarksRepo.remove(b.id);
    setBookmarks(bookmarks.filter((x) => x.id !== b.id));
    send({ type: 'removeMark', id: b.id });
    setSheet(null);
  };

  // ---------- render ----------

  if (failure) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: insets.top }}>
        <EmptyState
          icon="alert-circle-outline"
          title="Không mở được sách"
          message={failure}
          action={
            <Button
              title="Xem chi tiết sách"
              onPress={() => router.replace({ pathname: '/book/[id]', params: { id: bookId } })}
            />
          }
        />
      </View>
    );
  }

  const meta = metas[pos.idx];
  const chromeStyle = { backgroundColor: theme.chrome, borderColor: theme.border };
  const paginated = settings.mode === 'paginated';

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <StatusBar style={theme.statusBar === 'light' ? 'light' : 'dark'} hidden={!chrome} animated />
      <WebView
        ref={web}
        source={{ html: READER_HTML, baseUrl: 'https://reader.novelreader.local/' }}
        originWhitelist={['*']}
        onMessage={onMessage}
        style={{ flex: 1, backgroundColor: theme.bg }}
        containerStyle={{ backgroundColor: theme.bg }}
        scrollEnabled={!paginated}
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        textInteractionEnabled
        allowsLinkPreview={false}
        setSupportMultipleWindows={false}
        textZoom={100}
        decelerationRate="normal"
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        onContentProcessDidTerminate={() => web.current?.reload()}
        onRenderProcessGone={() => web.current?.reload()}
        onLoadStart={() => {
          setWebReady(false);
          setContentShown(false);
          if (lastPosition.current) {
            const a = lastPosition.current.anchor;
            startAnchor.current = a;
          }
        }}
      />

      {!contentShown ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: theme.bg }]}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : null}

      {/* Quiet header / footer shown while reading */}
      {!chrome && meta ? (
        <>
          <View pointerEvents="none" style={[styles.quietTop, { top: insets.top + 4, left: settings.paddingH, right: settings.paddingH }]}>
            <Text numberOfLines={1} style={[styles.quietText, { color: theme.muted }]}>
              {(settings.showSmooth && smoothIds.has(meta.id)) || settings.pureViet ? '✦ ' : ''}
              {meta.title}
            </Text>
          </View>
          <View pointerEvents="none" style={[styles.quietBottom, { bottom: insets.bottom + 6, left: settings.paddingH, right: settings.paddingH }]}>
            <Text numberOfLines={1} style={[styles.quietText, { color: theme.muted, flex: 1 }]}>
              {book?.title}
            </Text>
            <Text style={[styles.quietText, { color: theme.muted }]}>
              {paginated ? `${pos.page + 1}/${pos.pages} · ` : ''}
              {formatPercent(pos.percent)}
            </Text>
          </View>
        </>
      ) : null}

      {hasSelection ? (
        <View style={[styles.selectionBar, { bottom: insets.bottom + (chrome ? 150 : 34), backgroundColor: theme.chrome, borderColor: theme.border }]}>
          <Pressable onPress={copySelection} style={styles.selBtn} accessibilityRole="button">
            <Ionicons name="copy-outline" size={18} color={theme.chromeText} />
            <Text style={[styles.selText, { color: theme.chromeText }]}>Sao chép</Text>
          </Pressable>
          <View style={[styles.selDivider, { backgroundColor: theme.border }]} />
          <Pressable onPress={highlightSelection} style={styles.selBtn} accessibilityRole="button">
            <Ionicons name="color-wand-outline" size={18} color={theme.accent} />
            <Text style={[styles.selText, { color: theme.accent }]}>Đánh dấu</Text>
          </Pressable>
          <View style={[styles.selDivider, { backgroundColor: theme.border }]} />
          <Pressable onPress={startQuickEdit} style={styles.selBtn} accessibilityRole="button" accessibilityLabel="Sửa từ trong từ điển">
            <Ionicons name="create-outline" size={18} color={theme.chromeText} />
            <Text style={[styles.selText, { color: theme.chromeText }]}>Sửa từ</Text>
          </Pressable>
        </View>
      ) : null}

      {toast ? (
        <View pointerEvents="none" style={[styles.toast, { top: insets.top + 56 }]}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}

      {chrome ? (
        <>
          <View style={[styles.topChrome, chromeStyle, { paddingTop: insets.top + 4 }]}>
            <IconButton name="chevron-back" label="Quay lại" color={theme.chromeText} onPress={() => router.back()} />
            <View style={{ flex: 1, paddingHorizontal: 4 }}>
              <Text numberOfLines={1} style={[styles.chromeSub, { color: theme.muted }]}>
                {book?.title}
              </Text>
              <Text numberOfLines={1} style={[styles.chromeTitle, { color: theme.chromeText }]}>
                {meta?.title}
              </Text>
            </View>
            <IconButton
              name={settings.pureViet || (meta && settings.showSmooth && smoothIds.has(meta.id)) ? 'language' : 'language-outline'}
              label="Thuần Việt"
              color={settings.pureViet || (meta && settings.showSmooth && smoothIds.has(meta.id)) ? theme.accent : theme.chromeText}
              onPress={() => setSheet('viet')}
            />
            <IconButton
              name={currentBookmark ? 'bookmark' : 'bookmark-outline'}
              label={currentBookmark ? 'Bỏ dấu trang' : 'Thêm dấu trang'}
              color={currentBookmark ? theme.accent : theme.chromeText}
              onPress={toggleBookmark}
            />
            <IconButton name="ellipsis-horizontal" label="Thêm" color={theme.chromeText} onPress={() => setSheet('more')} />
          </View>

          <View style={[styles.bottomChrome, chromeStyle, { paddingBottom: insets.bottom + 8 }]}>
            <View style={styles.progressRow}>
              <IconButton name="play-skip-back" label="Chương trước" size={18} color={theme.chromeText} disabled={pos.idx <= 0} onPress={() => jumpTo(pos.idx - 1)} />
              <View style={{ flex: 1, gap: 6 }}>
                <ProgressBar value={pos.percent} track={theme.border} color={theme.accent} />
                <Text style={[styles.progressText, { color: theme.muted }]}>
                  Chương {pos.idx + 1}/{metas.length}
                  {paginated ? ` · Trang ${pos.page + 1}/${pos.pages}` : ''} · {formatPercent(pos.percent)} cả sách
                </Text>
              </View>
              <IconButton name="play-skip-forward" label="Chương sau" size={18} color={theme.chromeText} disabled={pos.idx >= metas.length - 1} onPress={() => jumpTo(pos.idx + 1)} />
            </View>
            <View style={styles.toolRow}>
              <Tool icon="list" label="Mục lục" color={theme.chromeText} onPress={() => setSheet('toc')} />
              <Tool icon="text" label="Giao diện" color={theme.chromeText} onPress={() => setSheet('settings')} />
              <Tool
                icon={paginated ? 'reorder-four-outline' : 'book-outline'}
                label={paginated ? 'Cuộn dọc' : 'Lật trang'}
                color={theme.chromeText}
                onPress={() => updateSettings({ mode: paginated ? 'continuous' : 'paginated' })}
              />
              <Tool icon="copy-outline" label="Sao chép" color={theme.chromeText} onPress={openCopySheet} />
              <Tool
                icon={settings.theme === 'dark' || settings.theme === 'amoled' ? 'sunny-outline' : 'moon-outline'}
                label={settings.theme === 'dark' || settings.theme === 'amoled' ? 'Sáng' : 'Tối'}
                color={theme.chromeText}
                onPress={() => updateSettings({ theme: settings.theme === 'dark' || settings.theme === 'amoled' ? 'sepia' : 'dark' })}
              />
            </View>
          </View>
        </>
      ) : null}

      <Sheet visible={sheet === 'settings'} onClose={() => setSheet(null)} title="Giao diện đọc" background={theme.chrome} textColor={theme.chromeText} height="70%">
        <ReadingSettingsPanel theme={theme} compact />
      </Sheet>

      <Sheet visible={sheet === 'toc'} onClose={() => setSheet(null)} title="Mục lục" background={theme.chrome} textColor={theme.chromeText} height="85%">
        <TocList
          chapters={metas}
          currentIdx={pos.idx}
          onSelect={(ch) => jumpTo(ch.idx)}
          colors={{ text: theme.chromeText, muted: theme.muted, accent: theme.accent, accentSoft: theme.mark, surface: theme.bg, border: theme.border }}
        />
      </Sheet>

      <Sheet visible={sheet === 'copy'} onClose={() => setSheet(null)} title="Sao chép" background={theme.chrome} textColor={theme.chromeText}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: space.sm }}>
        <Text style={{ color: theme.muted, paddingHorizontal: space.lg, paddingBottom: space.sm, fontSize: 13 }}>
          Muốn chép một đoạn: nhấn giữ lên chữ, kéo để chọn rồi chọn Sao chép (hoặc “Chọn tất cả”).
        </Text>
        <SheetRow icon="document-text-outline" title="Chương hiện tại" subtitle={meta?.title} theme={theme} onPress={copyChapter} />
        <View style={[styles.rangeBox, { borderColor: theme.border }]}>
          <Text style={{ color: theme.chromeText, fontSize: 15, fontWeight: '600' }}>Chọn khoảng chương</Text>
          <View style={styles.rangeRow}>
            <Text style={{ color: theme.muted, fontSize: 15 }}>Chương</Text>
            <TextInput
              value={rangeFrom}
              onChangeText={(t) => setRangeFrom(t.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              inputMode="numeric"
              selectTextOnFocus
              style={[styles.rangeInput, { color: theme.chromeText, borderColor: theme.border, backgroundColor: theme.bg }]}
            />
            <Text style={{ color: theme.muted, fontSize: 15 }}>đến chương</Text>
            <TextInput
              value={rangeTo}
              onChangeText={(t) => setRangeTo(t.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              inputMode="numeric"
              selectTextOnFocus
              style={[styles.rangeInput, { color: theme.chromeText, borderColor: theme.border, backgroundColor: theme.bg }]}
            />
          </View>
          <Text style={{ color: 'error' in customRange ? theme.accent : theme.muted, fontSize: 13 }} numberOfLines={2}>
            {'plan' in customRange && customRange.plan
              ? `${rangeLabel(metas, customRange.plan.from, customRange.plan.to)} · ${customRange.plan.count} chương · ~${Math.round(customRange.plan.chars / 1000).toLocaleString('vi-VN')}k ký tự` +
                (customRange.plan.truncated ? ' (đã cắt theo giới hạn 500.000 ký tự)' : '')
              : customRange.error}
          </Text>
          <Button
            compact
            title="Sao chép khoảng này"
            icon="copy-outline"
            disabled={!('plan' in customRange)}
            onPress={() => {
              if ('plan' in customRange && customRange.plan) copyChapterRange(customRange.plan.from, customRange.plan.to);
            }}
          />
        </View>
        {[5, 10, 20].map((n) => (
          <SheetRow
            key={n}
            icon="documents-outline"
            title={`${n} chương từ đây`}
            subtitle={quickRange(n)}
            theme={theme}
            onPress={() => copyChapterRange(pos.idx, pos.idx + n - 1)}
          />
        ))}
        </ScrollView>
      </Sheet>

      <Sheet visible={sheet === 'more'} onClose={() => setSheet(null)} title={book?.title} background={theme.chrome} textColor={theme.chromeText}>
        <SheetRow icon="bookmarks-outline" title="Dấu trang & đánh dấu" theme={theme} onPress={() => { setSheet(null); router.push({ pathname: '/book/[id]/bookmarks', params: { id: bookId } }); }} />
        <SheetRow icon="git-merge-outline" title="Chỉnh sửa chương" theme={theme} onPress={() => { setSheet(null); router.push({ pathname: '/book/[id]/edit', params: { id: bookId } }); }} />
        <SheetRow icon="information-circle-outline" title="Chi tiết sách" theme={theme} onPress={() => { setSheet(null); router.push({ pathname: '/book/[id]', params: { id: bookId } }); }} />
        <SheetRow icon="settings-outline" title="Tất cả cài đặt đọc" theme={theme} onPress={() => { setSheet(null); router.push('/settings'); }} />
      </Sheet>

      <QuickEditSheet
        data={quick}
        bookId={bookId}
        theme={theme}
        onClose={() => setQuick(null)}
        onSaved={(applyNow, msg) => {
          if (!applyNow) skipNextReload.current = true;
          showToast(msg);
        }}
        onOpenDictionary={() => {
          setQuick(null);
          router.push({ pathname: '/dictionary', params: { book: bookId } });
        }}
      />

      <Sheet visible={sheet === 'viet'} onClose={() => setSheet(null)} title="Thuần Việt" background={theme.chrome} textColor={theme.chromeText} height="80%">
        <ThuanVietPanel
          bookId={bookId}
          enabled={settings.pureViet}
          onToggle={(v) => updateSettings({ pureViet: v })}
          style={settings.vietStyle ?? 'natural'}
          onStyle={(v) => updateSettings({ vietStyle: v })}
          chapterIdx={pos.idx}
          chapterCount={metas.length}
          onOpenDictionary={() => {
            setSheet(null);
            router.push({ pathname: '/dictionary', params: { book: bookId } });
          }}
          theme={theme}
          gemini={
            meta
              ? {
                  chapterId: meta.id,
                  chapterIdx: pos.idx,
                  chapterTitle: meta.title,
                  isSmooth: smoothIds.has(meta.id),
                  showSmooth: settings.showSmooth,
                  onToggleShow: (v) => updateSettings({ showSmooth: v }),
                }
              : null
          }
        />
      </Sheet>

      <Sheet visible={sheet === 'mark'} onClose={() => setSheet(null)} title="Đoạn đánh dấu" background={theme.chrome} textColor={theme.chromeText}>
        {markTarget ? (
          <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
            <Text style={{ color: theme.chromeText, fontSize: 15, lineHeight: 22 }} numberOfLines={6}>
              {markTarget.excerpt}
            </Text>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button
                compact
                kind="secondary"
                title="Sao chép"
                icon="copy-outline"
                onPress={() => {
                  copyText(markTarget.excerpt)
                    .then(() => showToast('Đã sao chép'))
                    .catch(() => undefined);
                  setSheet(null);
                }}
              />
              <Button compact kind="danger" title="Xoá đánh dấu" icon="trash-outline" onPress={() => removeHighlight(markTarget)} />
            </View>
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

function Tool({ icon, label, onPress, color }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; color: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.tool, pressed && { opacity: 0.5 }]}>
      <Ionicons name={icon} size={21} color={color} />
      <Text style={[styles.toolText, { color }]}>{label}</Text>
    </Pressable>
  );
}

function SheetRow({
  icon,
  title,
  subtitle,
  onPress,
  theme,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle?: string;
  onPress: () => void;
  theme: (typeof THEMES)['light'];
}) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.sheetRow, pressed && { opacity: 0.6 }]}>
      <Ionicons name={icon} size={20} color={theme.accent} style={{ width: 28 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.chromeText, fontSize: 16 }}>{title}</Text>
        {subtitle ? (
          <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, marginTop: 2 }}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  quietTop: { position: 'absolute', alignItems: 'center' },
  quietBottom: { position: 'absolute', flexDirection: 'row', gap: 12 },
  quietText: { fontSize: 11.5, letterSpacing: 0.2, fontVariant: ['tabular-nums'] },
  topChrome: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chromeSub: { fontSize: 12 },
  chromeTitle: { fontSize: 16, fontWeight: '600' },
  bottomChrome: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 10,
    paddingHorizontal: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  progressText: { fontSize: 12, textAlign: 'center', fontVariant: ['tabular-nums'] },
  toolRow: { flexDirection: 'row', justifyContent: 'space-around' },
  tool: { alignItems: 'center', gap: 3, paddingVertical: 6, minWidth: 60 },
  toolText: { fontSize: 11 },
  selectionBar: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
    overflow: 'hidden',
  },
  selBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 11 },
  selText: { fontSize: 14, fontWeight: '600' },
  selDivider: { width: StyleSheet.hairlineWidth },
  toast: { position: 'absolute', alignSelf: 'center', backgroundColor: 'rgba(30,30,30,0.9)', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20 },
  toastText: { color: '#fff', fontSize: 14 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: 12 },
  rangeBox: { marginHorizontal: space.lg, marginVertical: space.sm, padding: space.md, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, gap: 10 },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rangeInput: { width: 76, flexGrow: 0, flexShrink: 0, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, fontSize: 16, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
