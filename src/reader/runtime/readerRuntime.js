/* eslint-disable */
/**
 * Reader runtime — runs inside the reader WebView.
 *
 * Why a WebView: it gives the OS-native text selection (partial select, Select All,
 * Copy, selection handles) on both iOS and Android, and CSS multi-column layout,
 * which paginates text to the exact screen size and reflows instantly when the
 * font/size/spacing changes, without ever cutting a line or dropping a paragraph.
 *
 * Positions are anchors { ch, id, i, off } (chapter index, chapter id, paragraph index,
 * character offset) so switching paginated ⇄ continuous keeps the exact reading spot.
 */
(function (root) {
  'use strict';
  var doc = root.document;
  var flow, viewport, endMarker;
  var state = {
    mode: 'paginated', // 'paginated' | 'continuous'
    dir: 'ltr', // page turn direction for paginated mode
    page: 0,
    pages: 1,
    vw: 0,
    vh: 0,
    padH: 20,
    padTop: 24,
    padBottom: 28,
    animate: true,
    pendingEdge: null,
    reportTimer: null,
    lastReport: '',
    noMore: { next: false, prev: false },
  };

  function send(msg) {
    var raw = JSON.stringify(msg);
    if (root.ReactNativeWebView) root.ReactNativeWebView.postMessage(raw);
    else if (root.__readerSend) root.__readerSend(raw);
  }

  // ---------- Content ----------

  function buildChapter(ch) {
    var section = doc.createElement('section');
    section.className = 'chapter';
    section.setAttribute('data-ch', String(ch.index));
    section.setAttribute('data-id', ch.id);
    var h = doc.createElement('h1');
    h.className = 'ch-title';
    h.setAttribute('data-i', '-1');
    h.textContent = ch.title;
    section.appendChild(h);
    var frag = doc.createDocumentFragment();
    for (var i = 0; i < ch.paragraphs.length; i++) {
      var p = doc.createElement('p');
      p.setAttribute('data-i', String(i));
      p.textContent = ch.paragraphs[i];
      frag.appendChild(p);
    }
    section.appendChild(frag);
    if (ch.marks) applyMarks(section, ch.marks);
    return section;
  }

  function sections() {
    return Array.prototype.slice.call(flow.querySelectorAll('section.chapter'));
  }

  function sectionByIndex(idx) {
    return flow.querySelector('section.chapter[data-ch="' + idx + '"]');
  }

  // ---------- Marks (highlights) ----------

  function textNodeAt(el, offset) {
    var walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var n,
      acc = 0,
      last = null;
    while ((n = walker.nextNode())) {
      last = n;
      if (acc + n.length >= offset) return { node: n, offset: offset - acc };
      acc += n.length;
    }
    return last ? { node: last, offset: last.length } : null;
  }

  function offsetWithin(el, node, nodeOffset) {
    var walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var n,
      acc = 0;
    while ((n = walker.nextNode())) {
      if (n === node) return acc + nodeOffset;
      acc += n.length;
    }
    // node is an element: count text before it
    if (node && node.nodeType === 1 && el.contains(node)) {
      var r = doc.createRange();
      r.setStart(el, 0);
      r.setStart(el, 0);
      try {
        r.setEnd(node, nodeOffset);
        return r.toString().length;
      } catch (e) {}
    }
    return 0;
  }

  function wrapRange(p, start, end, id) {
    var a = textNodeAt(p, start);
    var b = textNodeAt(p, end);
    if (!a || !b) return;
    var range = doc.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    var mark = doc.createElement('mark');
    mark.setAttribute('data-mark', String(id));
    try {
      mark.appendChild(range.extractContents());
      range.insertNode(mark);
    } catch (e) {}
  }

  function applyMarks(section, marks) {
    for (var i = 0; i < marks.length; i++) {
      var m = marks[i];
      var p = section.querySelector('[data-i="' + m.i + '"]');
      if (p && m.end > m.start) wrapRange(p, m.start, m.end, m.id);
    }
  }

  function removeMark(id) {
    var els = flow.querySelectorAll('mark[data-mark="' + id + '"]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var parent = el.parentNode;
      while (el.firstChild) parent.insertBefore(el.firstChild, el);
      parent.removeChild(el);
      parent.normalize();
    }
  }

  // ---------- Layout ----------

  function px(n) {
    return Math.round(n) + 'px';
  }

  function layout() {
    state.vw = root.innerWidth;
    state.vh = root.innerHeight;
    var colW = state.vw - state.padH * 2;
    if (state.mode === 'paginated') {
      doc.documentElement.className = 'paginated';
      flow.style.width = px(colW);
      flow.style.marginLeft = px(state.padH);
      flow.style.height = px(state.vh - state.padTop - state.padBottom);
      flow.style.marginTop = px(state.padTop);
      flow.style.columnWidth = px(colW);
      flow.style.webkitColumnWidth = px(colW);
      flow.style.columnGap = px(state.padH * 2);
      flow.style.webkitColumnGap = px(state.padH * 2);
      flow.style.direction = state.dir === 'rtl' ? 'rtl' : 'ltr';
      flow.style.paddingBottom = '0px';
      // Measure from a known origin (page 0); callers then jump to their anchor.
      state.page = 0;
      flow.style.transition = 'none';
      flow.style.transform = 'translate3d(0,0,0)';
      state.pages = countPages();
    } else {
      doc.documentElement.className = 'continuous';
      flow.style.width = px(colW);
      flow.style.marginLeft = px(state.padH);
      flow.style.height = 'auto';
      flow.style.marginTop = px(state.padTop);
      flow.style.columnWidth = 'auto';
      flow.style.webkitColumnWidth = 'auto';
      flow.style.direction = 'ltr';
      flow.style.transform = 'none';
      flow.style.paddingBottom = px(state.padBottom + state.vh * 0.3);
      state.pages = 1;
    }
  }

  /** Distance of a rect from the start edge of page 0 (independent of current translation). */
  function distFromStart(rect) {
    var shift = currentShift();
    if (state.dir === 'rtl') {
      var startRight = state.padH + (state.vw - 2 * state.padH) + shift;
      return startRight - rect.right;
    }
    return rect.left - state.padH - shift;
  }

  function currentShift() {
    // translation currently applied (px). LTR shows page k at -k*vw, RTL at +k*vw.
    return state.dir === 'rtl' ? state.page * state.vw : -state.page * state.vw;
  }

  function countPages() {
    if (!endMarker.parentNode) flow.appendChild(endMarker);
    else flow.appendChild(endMarker); // keep last
    var r = endMarker.getBoundingClientRect();
    var d = distFromStart(r);
    return Math.max(1, Math.floor((d + 1) / state.vw) + 1);
  }

  function setPage(n, animate) {
    n = Math.max(0, Math.min(state.pages - 1, n));
    state.page = n;
    flow.style.transition = animate && state.animate ? 'transform 260ms cubic-bezier(0.22, 0.8, 0.25, 1)' : 'none';
    var shift = currentShift();
    flow.style.transform = 'translate3d(' + shift + 'px,0,0)';
    scheduleReport();
  }

  function pageOfRect(rect) {
    return Math.max(0, Math.min(state.pages - 1, Math.floor((distFromStart(rect) + 2) / state.vw)));
  }

  // ---------- Anchors ----------

  function anchorElement(a) {
    var sec = a.id ? flow.querySelector('section.chapter[data-id="' + a.id + '"]') : sectionByIndex(a.ch);
    if (!sec) sec = sections()[0];
    if (!sec) return null;
    var el = sec.querySelector('[data-i="' + a.i + '"]') || sec.querySelector('[data-i="-1"]');
    return { sec: sec, el: el };
  }

  function rectForAnchor(a) {
    var found = anchorElement(a);
    if (!found || !found.el) return null;
    var el = found.el;
    if (a.off > 0) {
      var t = textNodeAt(el, a.off);
      if (t) {
        var r = doc.createRange();
        r.setStart(t.node, Math.min(t.offset, t.node.length));
        r.setEnd(t.node, Math.min(t.offset + 1, t.node.length));
        var rects = r.getClientRects();
        if (rects.length) return rects[0];
      }
    }
    var rs = el.getClientRects();
    return rs.length ? rs[0] : el.getBoundingClientRect();
  }

  function goToAnchor(a, animate) {
    if (!a) return;
    var rect = rectForAnchor(a);
    if (!rect) return;
    if (state.mode === 'paginated') {
      setPage(pageOfRect(rect), animate);
    } else {
      var y = rect.top + root.scrollY - state.padTop - 4;
      root.scrollTo(0, Math.max(0, y));
      scheduleReport();
    }
  }

  function anchorFromPoint(x, y) {
    var range = null;
    if (doc.caretRangeFromPoint) range = doc.caretRangeFromPoint(x, y);
    else if (doc.caretPositionFromPoint) {
      var pos = doc.caretPositionFromPoint(x, y);
      if (pos) {
        range = doc.createRange();
        range.setStart(pos.offsetNode, pos.offset);
      }
    }
    if (!range) return null;
    var node = range.startContainer;
    var el = node.nodeType === 3 ? node.parentElement : node;
    var p = el && el.closest ? el.closest('[data-i]') : null;
    if (!p) return null;
    var sec = p.closest('section.chapter');
    if (!sec) return null;
    return {
      ch: +sec.getAttribute('data-ch'),
      id: sec.getAttribute('data-id'),
      i: +p.getAttribute('data-i'),
      off: p.getAttribute('data-i') === '-1' ? 0 : offsetWithin(p, node, range.startOffset),
    };
  }

  function firstVisibleAnchor() {
    var x = state.padH + 2;
    var lh = parseFloat(root.getComputedStyle(flow).lineHeight) || 24;
    for (var y = state.padTop + 2; y < state.vh - state.padBottom; y += Math.max(6, lh / 2)) {
      var a = anchorFromPoint(state.dir === 'rtl' && state.mode === 'paginated' ? x : x, y);
      if (a) return a;
      var a2 = anchorFromPoint(state.vw / 2, y);
      if (a2) return a2;
    }
    // Fallback: scan elements.
    var els = flow.querySelectorAll('[data-i]');
    for (var i = 0; i < els.length; i++) {
      var r = els[i].getBoundingClientRect();
      var visible =
        state.mode === 'paginated'
          ? r.right > 0 && r.left < state.vw && r.bottom > 0
          : r.bottom > state.padTop && r.top < state.vh;
      if (visible) {
        var sec = els[i].closest('section.chapter');
        return { ch: +sec.getAttribute('data-ch'), id: sec.getAttribute('data-id'), i: +els[i].getAttribute('data-i'), off: 0 };
      }
    }
    return null;
  }

  // ---------- Reporting ----------

  function chapterProgress(a) {
    if (state.mode === 'paginated') return state.pages <= 1 ? 1 : state.page / (state.pages - 1);
    var sec = a ? anchorElement(a).sec : sections()[0];
    if (!sec) return 0;
    var top = sec.offsetTop;
    var h = sec.offsetHeight - (state.vh - state.padTop - state.padBottom);
    if (h <= 0) return 1;
    return Math.max(0, Math.min(1, (root.scrollY - top + state.padTop) / h));
  }

  function report() {
    state.reportTimer = null;
    var a = firstVisibleAnchor();
    if (!a) return;
    var msg = {
      type: 'position',
      anchor: a,
      page: state.page,
      pages: state.pages,
      chapterProgress: chapterProgress(a),
      scrollY: Math.round(root.scrollY || 0),
      atEnd: state.mode === 'paginated' ? state.page >= state.pages - 1 : false,
    };
    var key = JSON.stringify(msg);
    if (key === state.lastReport) return;
    state.lastReport = key;
    send(msg);
  }

  function scheduleReport() {
    if (state.reportTimer) clearTimeout(state.reportTimer);
    state.reportTimer = setTimeout(report, 180);
  }

  // ---------- Navigation ----------

  function next() {
    if (state.mode !== 'paginated') {
      root.scrollBy({ top: state.vh * 0.85, behavior: 'smooth' });
      return;
    }
    if (state.page < state.pages - 1) setPage(state.page + 1, true);
    else edge('next');
  }

  function prev() {
    if (state.mode !== 'paginated') {
      root.scrollBy({ top: -state.vh * 0.85, behavior: 'smooth' });
      return;
    }
    if (state.page > 0) setPage(state.page - 1, true);
    else edge('prev');
  }

  function edge(dir) {
    if (state.noMore[dir]) return;
    if (state.pendingEdge === dir) return;
    state.pendingEdge = dir;
    send({ type: 'edge', dir: dir });
    setTimeout(function () {
      if (state.pendingEdge === dir) state.pendingEdge = null;
    }, 1500);
  }

  function hasSelection() {
    var s = root.getSelection && root.getSelection();
    return !!(s && !s.isCollapsed && s.toString().length > 0);
  }

  // ---------- Gestures (paginated) ----------

  var touch = null;
  function onTouchStart(e) {
    if (state.mode !== 'paginated' || e.touches.length !== 1) {
      touch = null;
      return;
    }
    var t = e.touches[0];
    touch = { x: t.clientX, y: t.clientY, t: Date.now(), dragging: false, dx: 0, sel: hasSelection() };
  }
  function onTouchMove(e) {
    if (!touch || touch.sel) return;
    var t = e.touches[0];
    var dx = t.clientX - touch.x;
    var dy = t.clientY - touch.y;
    if (!touch.dragging) {
      // Only quick horizontal swipes turn pages; long-press is left to native text selection.
      if (Date.now() - touch.t > 350) return;
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) touch.dragging = true;
      else return;
    }
    e.preventDefault();
    touch.dx = dx;
    flow.style.transition = 'none';
    flow.style.transform = 'translate3d(' + (currentShift() + dx * 0.9) + 'px,0,0)';
  }
  function onTouchEnd() {
    if (!touch) return;
    var t = touch;
    touch = null;
    if (!t.dragging) return;
    var forward = state.dir === 'rtl' ? t.dx > 0 : t.dx < 0;
    if (Math.abs(t.dx) > Math.min(80, state.vw * 0.18)) {
      if (forward) {
        if (state.page < state.pages - 1) setPage(state.page + 1, true);
        else {
          setPage(state.page, true);
          edge('next');
        }
      } else {
        if (state.page > 0) setPage(state.page - 1, true);
        else {
          setPage(state.page, true);
          edge('prev');
        }
      }
    } else setPage(state.page, true);
    state.suppressClick = Date.now();
  }

  function onClick(e) {
    if (state.suppressClick && Date.now() - state.suppressClick < 400) return;
    if (hasSelection()) return;
    if (e.target && e.target.closest && e.target.closest('mark')) {
      var m = e.target.closest('mark');
      send({ type: 'markTap', id: m.getAttribute('data-mark') });
      return;
    }
    var x = e.clientX / state.vw;
    if (state.mode === 'paginated' && state.tapZones) {
      var leftZone = x < 0.28;
      var rightZone = x > 0.72;
      if (leftZone || rightZone) {
        var forward = state.dir === 'rtl' ? leftZone : rightZone;
        if (forward) next();
        else prev();
        send({ type: 'turn' });
        return;
      }
    }
    send({ type: 'tap' });
  }

  // ---------- Continuous scroll ----------

  var scrollRaf = null;
  function onScroll() {
    if (state.mode !== 'continuous') return;
    if (scrollRaf) return;
    scrollRaf = root.requestAnimationFrame(function () {
      scrollRaf = null;
      var max = doc.documentElement.scrollHeight - state.vh;
      if (root.scrollY > max - state.vh * 1.5) edge('next');
      else if (root.scrollY < state.vh * 0.5) edge('prev');
      scheduleReport();
    });
  }

  /** Keeps at most 3 chapters in the DOM, never removing the one being read. */
  function trimSections(side) {
    var secs = sections();
    var a = firstVisibleAnchor();
    while (secs.length > 3) {
      var victim = side === 'end' ? secs[0] : secs[secs.length - 1];
      if (a && +victim.getAttribute('data-ch') === a.ch) break;
      if (victim === secs[0]) {
        var h = victim.offsetHeight + (parseFloat(root.getComputedStyle(secs[1]).marginTop) || 0);
        var y = root.scrollY;
        flow.removeChild(victim);
        root.scrollTo(0, Math.max(0, y - h));
      } else flow.removeChild(victim);
      secs = sections();
    }
    send({
      type: 'sections',
      list: secs.map(function (x) {
        return +x.getAttribute('data-ch');
      }),
    });
  }

  // ---------- Commands ----------

  var commands = {
    init: function (msg) {
      commands.settings(msg);
    },
    settings: function (msg) {
      var anchor = flow.childNodes.length > 1 ? firstVisibleAnchor() : null;
      var s = msg.settings;
      var st = doc.documentElement.style;
      st.setProperty('--fg', s.fg);
      st.setProperty('--bg', s.bg);
      st.setProperty('--muted', s.muted);
      st.setProperty('--accent', s.accent);
      st.setProperty('--mark', s.mark);
      st.setProperty('--font', s.fontFamily);
      st.setProperty('--size', s.fontSize + 'px');
      st.setProperty('--weight', String(s.fontWeight));
      st.setProperty('--lh', String(s.lineHeight));
      st.setProperty('--ls', s.letterSpacing + 'px');
      st.setProperty('--ps', s.paragraphSpacing + 'em');
      st.setProperty('--align', s.textAlign);
      st.setProperty('--indent', s.indent ? '2em' : '0');
      doc.body.style.background = s.bg;
      state.padH = s.paddingH;
      state.padTop = s.paddingTop;
      state.padBottom = s.paddingBottom;
      state.tapZones = s.tapZones !== false;
      state.animate = s.pageAnimation !== false;
      var modeChanged = msg.mode && msg.mode !== state.mode;
      if (msg.mode) state.mode = msg.mode;
      if (msg.dir) state.dir = msg.dir;
      if (modeChanged && state.mode === 'paginated') {
        // Paginated mode shows one chapter; keep the one being read.
        var keep = anchor ? anchorElement(anchor).sec : null;
        sections().forEach(function (sec) {
          if (sec !== keep) flow.removeChild(sec);
        });
        root.scrollTo(0, 0);
      }
      layout();
      if (anchor) goToAnchor(anchor, false);
      else setPage(0, false);
      scheduleReport();
    },
    load: function (msg) {
      sections().forEach(function (s) {
        flow.removeChild(s);
      });
      flow.insertBefore(buildChapter(msg.chapter), endMarker);
      state.pendingEdge = null;
      root.scrollTo(0, 0);
      state.page = 0;
      layout();
      if (msg.at === 'end') {
        if (state.mode === 'paginated') setPage(state.pages - 1, false);
        else root.scrollTo(0, doc.documentElement.scrollHeight);
      } else if (msg.anchor) goToAnchor(msg.anchor, false);
      else setPage(0, false);
      state.lastReport = '';
      state.noMore = { next: false, prev: false };
      scheduleReport();
      send({ type: 'loaded', ch: msg.chapter.index });
    },
    append: function (msg) {
      if (sectionByIndex(msg.chapter.index)) return;
      flow.insertBefore(buildChapter(msg.chapter), endMarker);
      state.pendingEdge = null;
      trimSections('end');
      scheduleReport();
    },
    prepend: function (msg) {
      if (sectionByIndex(msg.chapter.index)) return;
      var first = sections()[0];
      var before = doc.documentElement.scrollHeight;
      flow.insertBefore(buildChapter(msg.chapter), first || endMarker);
      var added = doc.documentElement.scrollHeight - before;
      root.scrollTo(0, root.scrollY + added);
      state.pendingEdge = null;
      trimSections('start');
      scheduleReport();
    },
    goto: function (msg) {
      goToAnchor(msg.anchor, false);
    },
    next: next,
    prev: prev,
    noMore: function (msg) {
      state.noMore[msg.dir] = true;
      state.pendingEdge = null;
    },
    getSelection: function (msg) {
      var s = root.getSelection();
      if (!s || s.isCollapsed || s.rangeCount === 0) {
        send({ type: 'selection', reqId: msg.reqId, selection: null });
        return;
      }
      var r = s.getRangeAt(0);
      var startEl = (r.startContainer.nodeType === 3 ? r.startContainer.parentElement : r.startContainer).closest('[data-i]');
      var sec = startEl && startEl.closest('section.chapter');
      var result = { text: s.toString() };
      if (startEl && sec && startEl.getAttribute('data-i') !== '-1') {
        var start = offsetWithin(startEl, r.startContainer, r.startOffset);
        var endEl = (r.endContainer.nodeType === 3 ? r.endContainer.parentElement : r.endContainer).closest('[data-i]');
        var end = endEl === startEl ? offsetWithin(startEl, r.endContainer, r.endOffset) : startEl.textContent.length;
        result.anchor = { ch: +sec.getAttribute('data-ch'), id: sec.getAttribute('data-id'), i: +startEl.getAttribute('data-i'), off: start };
        result.start = start;
        result.end = end;
      }
      send({ type: 'selection', reqId: msg.reqId, selection: result });
    },
    clearSelection: function () {
      var s = root.getSelection();
      if (s) s.removeAllRanges();
    },
    addMark: function (msg) {
      var sec = flow.querySelector('section.chapter[data-id="' + msg.chapterId + '"]');
      if (sec) applyMarks(sec, [msg.mark]);
      commands.clearSelection();
      if (state.mode === 'paginated') {
        state.pages = countPages();
      }
    },
    removeMark: function (msg) {
      removeMark(msg.id);
    },
  };

  root.__readerReceive = function (raw) {
    var msg;
    try {
      msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) {
      return;
    }
    if (msg.seq) {
      if (msg.seq <= (state.lastSeq || 0)) return; // duplicate delivery (Android window+document)
      state.lastSeq = msg.seq;
    }
    var fn = commands[msg.type];
    if (!fn) return;
    try {
      fn(msg);
    } catch (e) {
      send({ type: 'error', message: String((e && e.message) || e), command: msg.type });
    }
  };

  function onMessage(e) {
    root.__readerReceive(e.data);
  }

  function boot() {
    flow = doc.getElementById('flow');
    viewport = doc.getElementById('viewport');
    endMarker = doc.createElement('span');
    endMarker.id = 'end-marker';
    flow.appendChild(endMarker);
    root.addEventListener('message', onMessage);
    doc.addEventListener('message', onMessage);
    doc.addEventListener('touchstart', onTouchStart, { passive: true });
    doc.addEventListener('touchmove', onTouchMove, { passive: false });
    doc.addEventListener('touchend', onTouchEnd, { passive: true });
    doc.addEventListener('touchcancel', onTouchEnd, { passive: true });
    doc.addEventListener('click', onClick);
    root.addEventListener('scroll', onScroll, { passive: true });
    doc.addEventListener('selectionchange', function () {
      var has = hasSelection();
      if (has !== state.hadSelection) {
        state.hadSelection = has;
        send({ type: 'selectionChange', has: has });
      }
    });
    var resizeTimer = null;
    root.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var a = firstVisibleAnchor();
        layout();
        goToAnchor(a, false);
      }, 120);
    });
    send({ type: 'ready' });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
