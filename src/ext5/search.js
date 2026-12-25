/*!
 * ext5/search.js —— 「智能搜索增强」扩展模块
 * ------------------------------------------------------------------
 * 功能：
 *  1. 搜索建议下拉：输入时按权重给出候选（标题 / 原名 / 标签 / 厂商），
 *     支持键盘 ↑↓ 选择、Enter 补全、Esc 关闭、鼠标点击。
 *  2. 空输入聚焦时展示「热门搜索」快捷词条（按销量取 Top）。
 *  3. 结果高亮：搜索时把卡片中命中的词用 <mark> 标出。
 *  4. 结果统计：网格标题旁显示「共 N 款」徽标；无结果时给出
 *     「你是不是想找」的候选词条，点击直接替换关键词。
 *
 * 依赖：window.GAMES（数据）+ window.GameArcadeSearch（主程序搜索接口）。
 *      通过 MutationObserver 感知主程序渲染，不侵入 app.js 内部。
 *
 * 纯原生 JS，无框架 / 无外部资源 / 无网络请求。
 * 所有容器 id 以 "ext5-" 开头，class 以 "ext5-" 开头，避免命名冲突。
 */
(function (global) {
  'use strict';

  var SUGGEST_ID = 'ext5-suggest';
  var BADGE_ID = 'ext5-count-badge';
  var DIDYOU_ID = 'ext5-didyoumean';
  var HL_CLASS = 'ext5-hl';
  var DEBOUNCE = 120;
  var SUGGEST_LIMIT = 8;

  var input = null;
  var suggestBox = null;
  var activeIdx = -1;
  var activeItems = [];
  var suggestTimer = null;

  /* ------------------------------------------------------------------ *
   * 工具
   * ------------------------------------------------------------------ */

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function api() { return global.GameArcadeSearch || null; }
  function games() { return global.GAMES || []; }

  function findGame(id) {
    var gs = games();
    for (var i = 0; i < gs.length; i++) {
      if (gs[i] && String(gs[i].id) === String(id)) return gs[i];
    }
    return null;
  }

  function debounce(fn, wait) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, wait);
    };
  }

  /* 取当前搜索关键词 */
  function currentQuery() {
    var a = api();
    return a && a.getQuery ? a.getQuery() : (input ? input.value.trim() : '');
  }

  /* ------------------------------------------------------------------ *
   * 搜索建议下拉
   * ------------------------------------------------------------------ */

  function ensureSuggestBox() {
    if (suggestBox) return suggestBox;
    var host = input.parentNode;   // .search-box
    if (!host) return null;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    suggestBox = document.createElement('div');
    suggestBox.id = SUGGEST_ID;
    suggestBox.className = 'ext5-suggest';
    suggestBox.hidden = true;
    host.appendChild(suggestBox);
    return suggestBox;
  }

  function closeSuggest() {
    if (suggestBox) suggestBox.hidden = true;
    activeIdx = -1;
    activeItems = [];
  }

  function pickSuggestion(item) {
    if (!item) return;
    if (input) input.value = item.title;
    closeSuggest();
    var a = api();
    if (a && a.setQuery) a.setQuery(item.title);
  }

  function renderSuggest(list, q) {
    var box = ensureSuggestBox();
    if (!box) return;
    activeItems = list;
    activeIdx = -1;
    if (!list.length) { closeSuggest(); return; }

    var html = '';
    list.forEach(function (it, i) {
      var g = findGame(it.id);
      var meta = [];
      if (g) {
        if (g.category) meta.push(esc(g.category));
        if (g.year) meta.push(g.year + ' 年');
        if (typeof g.rating === 'number') meta.push('★ ' + g.rating.toFixed(1));
      }
      /* 命中字段提示 */
      var via = '';
      if (g && q) {
        var qn = q.toLowerCase();
        if (g.title && g.title.toLowerCase().indexOf(qn) !== -1) via = '标题';
        else if (g.titleEn && g.titleEn.toLowerCase().indexOf(qn) !== -1) via = '原名';
        else if (isArr(g.tags) && g.tags.join(' ').toLowerCase().indexOf(qn) !== -1) via = '标签';
        else if ((g.developer || '').toLowerCase().indexOf(qn) !== -1) via = '开发商';
        else if ((g.publisher || '').toLowerCase().indexOf(qn) !== -1) via = '发行商';
      }
      html += '<button type="button" class="ext5-suggest-item" data-ext5-idx="' + i + '">' +
        '<span class="ext5-suggest-title">' + esc(it.title) + '</span>' +
        (it.titleEn && it.titleEn !== it.title ? '<span class="ext5-suggest-en">' + esc(it.titleEn) + '</span>' : '') +
        '<span class="ext5-suggest-meta">' + meta.join(' · ') + '</span>' +
        (via ? '<span class="ext5-suggest-via">命中' + via + '</span>' : '') +
        '</button>';
    });
    box.innerHTML = html;
    box.hidden = false;

    box.querySelectorAll('.ext5-suggest-item').forEach(function (el) {
      el.addEventListener('mousedown', function (e) {
        e.preventDefault();   /* 阻止 input 失焦 */
        var i = parseInt(el.getAttribute('data-ext5-idx'), 10);
        pickSuggestion(activeItems[i]);
      });
    });
  }

  function isArr(v) { return Object.prototype.toString.call(v) === '[object Array]'; }

  function updateSuggest() {
    var a = api();
    if (!a || !a.suggest) return;
    var q = (input.value || '').trim();
    if (!q) { renderPopular(); return; }
    var list = a.suggest(q, SUGGEST_LIMIT);
    renderSuggest(list, q);
  }

  var updateSuggestDebounced = debounce(updateSuggest, DEBOUNCE);

  /* 热门搜索：空输入聚焦时展示 */
  function popularList() {
    var gs = games().slice();
    gs.sort(function (x, y) { return (y.sales || 0) - (x.sales || 0); });
    return gs.slice(0, 8).map(function (g) { return { id: String(g.id), title: g.title, titleEn: g.titleEn }; });
  }

  function renderPopular() {
    var box = ensureSuggestBox();
    if (!box) return;
    activeItems = popularList();
    activeIdx = -1;
    var html = '<div class="ext5-suggest-label">热门搜索</div>';
    activeItems.forEach(function (it, i) {
      html += '<button type="button" class="ext5-suggest-item ext5-suggest-pop" data-ext5-idx="' + i + '">' +
        '<span class="ext5-suggest-rank">' + (i + 1) + '</span>' +
        '<span class="ext5-suggest-title">' + esc(it.title) + '</span>' +
        '</button>';
    });
    box.innerHTML = html;
    box.hidden = false;
    box.querySelectorAll('.ext5-suggest-item').forEach(function (el) {
      el.addEventListener('mousedown', function (e) {
        e.preventDefault();
        var i = parseInt(el.getAttribute('data-ext5-idx'), 10);
        pickSuggestion(activeItems[i]);
      });
    });
  }

  function moveActive(delta) {
    if (!suggestBox || suggestBox.hidden || !activeItems.length) return;
    activeIdx += delta;
    if (activeIdx < 0) activeIdx = activeItems.length - 1;
    if (activeIdx >= activeItems.length) activeIdx = 0;
    var els = suggestBox.querySelectorAll('.ext5-suggest-item');
    els.forEach(function (el, i) {
      el.classList.toggle('ext5-active', i === activeIdx);
    });
    var act = suggestBox.querySelector('.ext5-suggest-item.ext5-active');
    if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
  }

  function onInputKeydown(e) {
    if (!suggestBox || suggestBox.hidden) {
      if (e.key === 'ArrowDown' && document.activeElement === input) {
        updateSuggest();
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'ArrowDown') { moveActive(1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { moveActive(-1); e.preventDefault(); }
    else if (e.key === 'Enter') {
      if (activeIdx >= 0 && activeItems[activeIdx]) {
        e.preventDefault();
        e.stopImmediatePropagation();   /* 避免触发主程序搜索 */
        pickSuggestion(activeItems[activeIdx]);
      } else {
        closeSuggest();
      }
    } else if (e.key === 'Escape') {
      closeSuggest();
      e.stopImmediatePropagation();
    }
  }

  /* ------------------------------------------------------------------ *
   * 结果高亮
   * ------------------------------------------------------------------ */

  function highlightTextNode(node, terms) {
    var text = node.nodeValue;
    if (!text) return;
    var lower = text.toLowerCase();
    var spans = [];   // [start, end] 区间
    terms.forEach(function (t) {
      if (!t || t.length < 1) return;
      var tl = t.toLowerCase();
      var idx = 0;
      while (true) {
        var p = lower.indexOf(tl, idx);
        if (p === -1) break;
        spans.push([p, p + tl.length]);
        idx = p + Math.max(1, tl.length);
      }
    });
    if (!spans.length) return;
    /* 合并重叠区间 */
    spans.sort(function (a, b) { return a[0] - b[0]; });
    var merged = [];
    spans.forEach(function (s) {
      if (!merged.length || s[0] > merged[merged.length - 1][1]) merged.push(s);
      else if (s[1] > merged[merged.length - 1][1]) merged[merged.length - 1][1] = s[1];
    });
    /* 构建 fragment */
    var frag = document.createDocumentFragment();
    var pos = 0;
    merged.forEach(function (s) {
      if (s[0] > pos) frag.appendChild(document.createTextNode(text.slice(pos, s[0])));
      var mark = document.createElement('mark');
      mark.className = HL_CLASS;
      mark.textContent = text.slice(s[0], s[1]);
      frag.appendChild(mark);
      pos = s[1];
    });
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    node.parentNode.replaceChild(frag, node);
  }

  function highlightCard(card, terms) {
    if (!terms.length) return;
    ['.card-title', '.card-sub', '.card-cat'].forEach(function (sel) {
      var host = card.querySelector(sel);
      if (!host) return;
      /* 跳过已高亮的节点，避免对 <mark> 再处理 */
      if (host.querySelector('mark.' + HL_CLASS)) return;
      var walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      var nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(function (n) { highlightTextNode(n, terms); });
    });
  }

  function getHighlightTerms(q) {
    if (!q) return [];
    var out = [];
    /* 引号短语 + 空白分词 + 整串 */
    String(q).replace(/"([^"]*)"|'([^']*)'/g, function (m, a, b) {
      var p = (a || b || '').trim();
      if (p) out.push(p);
      return ' ';
    });
    String(q).split(/\s+/).forEach(function (w) {
      w = w.replace(/^!/, '').replace(/\*$/, '').trim();
      if (w) out.push(w);
    });
    var uniq = [];
    out.forEach(function (t) { if (uniq.indexOf(t) === -1) uniq.push(t); });
    return uniq;
  }

  function processGrid() {
    var grid = $('gameGrid');
    if (!grid) return;
    var q = currentQuery();
    var terms = getHighlightTerms(q);
    var cards = grid.querySelectorAll('.game-card');
    cards.forEach(function (card) {
      highlightCard(card, terms);
    });
    updateCountBadge(cards.length, q);
    updateDidYouMean(grid, q);
  }

  var processGridDebounced = debounce(processGrid, 60);

  /* ------------------------------------------------------------------ *
   * 结果计数徽标 + 无结果建议
   * ------------------------------------------------------------------ */

  function updateCountBadge(count, q) {
    var title = $('gridTitle');
    if (!title) return;
    var old = $(BADGE_ID);
    if (old) old.parentNode.removeChild(old);
    if (!q) return;
    var badge = document.createElement('span');
    badge.id = BADGE_ID;
    badge.className = 'ext5-count-badge';
    badge.textContent = '「' + q + '」共 ' + count + ' 款';
    title.appendChild(badge);
  }

  function updateDidYouMean(grid, q) {
    var empty = $('emptyState');
    var a = api();
    var host = empty && empty.parentNode ? empty.parentNode : null;
    if (!host) return;
    var old = $(DIDYOU_ID);
    if (old) old.parentNode.removeChild(old);
    if (!q || !a || !a.suggest) return;
    if (grid.children.length > 0) return;   /* 有结果就不显示 */

    var cands = a.suggest(q, 5);
    if (!cands.length) return;
    var box = document.createElement('div');
    box.id = DIDYOU_ID;
    box.className = 'ext5-didyoumean';
    var html = '<p class="ext5-dym-label">没有找到「' + esc(q) + '」，你是不是想找：</p><div class="ext5-dym-chips">';
    cands.forEach(function (c) {
      html += '<button type="button" class="ext5-dym-chip" data-ext5-dym="' + esc(c.title) + '">' + esc(c.title) + '</button>';
    });
    html += '</div>';
    box.innerHTML = html;
    empty.parentNode.insertBefore(box, empty.nextSibling);
    box.querySelectorAll('.ext5-dym-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        var t = chip.getAttribute('data-ext5-dym');
        if (input) input.value = t;
        if (a.setQuery) a.setQuery(t);
      });
    });
  }

  /* ------------------------------------------------------------------ *
   * 主程序渲染感知
   * ------------------------------------------------------------------ */

  function watch() {
    var grid = $('gameGrid');
    if (!grid || !global.MutationObserver) { processGrid(); return; }
    var mo = new MutationObserver(function (records) {
      var need = false;
      records.forEach(function (r) {
        if (r.type === 'childList' && r.target === grid) need = true;
        if (r.type === 'childList' && r.target.nodeType === 1 && grid.contains(r.target)) need = true;
      });
      if (need) processGridDebounced();
    });
    mo.observe(grid, { childList: true, subtree: true });
    processGrid();
  }

  /* ------------------------------------------------------------------ *
   * 初始化
   * ------------------------------------------------------------------ */

  function init() {
    input = $('searchInput');
    if (!input) return;

    ensureSuggestBox();

    input.addEventListener('input', function () {
      updateSuggestDebounced();
    });
    input.addEventListener('focus', function () {
      if (!(input.value || '').trim()) renderPopular();
      else updateSuggest();
    });
    input.addEventListener('blur', function () {
      /* 延迟关闭，让 mousedown 先触发 */
      setTimeout(closeSuggest, 150);
    });
    /* 捕获阶段拦截，先于主程序处理 */
    input.addEventListener('keydown', onInputKeydown, true);

    /* 点击页面其它区域关闭 */
    document.addEventListener('click', function (e) {
      if (!suggestBox || suggestBox.hidden) return;
      if (e.target === input || (suggestBox.contains && suggestBox.contains(e.target))) return;
      closeSuggest();
    });

    watch();

    if (global.GameArcade && global.GameArcade.markReady) {
      global.GameArcade.markReady('search');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(init, 0); });
  } else {
    setTimeout(init, 0);
  }

  global.Ext5Search = { init: init };
})(window);
