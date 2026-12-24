/*!
 * compare.js — 「对比工具」扩展模块
 * ------------------------------------------------------------------
 * 功能：最多勾选 4 款游戏，生成并排对比表（销量 / 下载量 / 评分 / 评价数 /
 *       平台 / 价格 / 开发商 / 发行商），桌面端为表格，窄屏自动转卡片式布局。
 *
 * 数据契约（依赖全局 window.GAMES）：
 *   id, title, titleEn, category, sub, year, platforms[], developer,
 *   publisher, sales, downloads, rating, reviews, price, isFree, tags[],
 *   summary, accent
 *   - sales / downloads 在本项目的数据分片中以「万」为单位（如 4000 = 4000 万份）；
 *     模块会在运行时自动探测量纲，兼容「原始份数」写法。
 *   - price 为人民币元；isFree 为 true 时 price 通常为 null。
 *
 * 约束：纯原生 JS/HTML/CSS，无框架 / 无外部资源 / 无网络请求。
 *       所有容器 id 以 "ext-" 开头，所有 class 以 "ext-cmp-" 开头，避免与
 *       src/index.html、src/styles.css 及其它并行开发的扩展模块冲突。
 */
(function (global) {
  'use strict';

  var MAX_COMPARE = 4;      // 最多同时对比的游戏数量
  var LIST_PAGE = 60;       // 未搜索时最多渲染多少条候选项
  var SEARCH_PAGE = 200;    // 搜索时最多渲染多少条候选项
  var STORE_KEY = 'ext-compare-selection';

  /* ------------------------------------------------------------------ *
   * 工具函数
   * ------------------------------------------------------------------ */

  /** 去掉多余小数位：1.0 -> 1，1.25 -> 1.3 */
  function trimNum(n) {
    var r = Math.round(n * 10) / 10;
    return String(r);
  }

  /**
   * 统一数字格式化：把原始数值转成中文可读字符串。
   * fmtNum(32000000, '份') -> "3200 万份"
   * fmtNum(120000000, '次') -> "1.2 亿次"
   * fmtNum(86000, '条')    -> "8.6 万条"
   */
  function fmtNum(v, unit) {
    if (v === null || v === undefined || v === '' || isNaN(v)) return '—';
    var n = Number(v);
    if (!isFinite(n)) return '—';
    var u = unit === undefined || unit === null ? '' : String(unit);
    var abs = Math.abs(n);
    if (abs >= 1e8) return trimNum(n / 1e8) + ' 亿' + u;
    if (abs >= 1e4) return trimNum(n / 1e4) + ' 万' + u;
    return trimNum(n) + u;
  }

  /** 人民币价格展示 */
  function fmtPrice(g) {
    if (!g) return '—';
    if (g.isFree) return '免费';
    if (g.price === null || g.price === undefined || g.price === '') return '—';
    return '¥' + Number(g.price).toLocaleString('zh-CN');
  }

  /** 评分展示 */
  function fmtRating(g) {
    if (!g || g.rating === null || g.rating === undefined) return '—';
    return Number(g.rating).toFixed(1) + ' 分';
  }

  /** 平台数组 -> 文本 */
  function fmtPlatforms(g) {
    if (!g || !g.platforms || !g.platforms.length) return '—';
    return g.platforms.join(' / ');
  }

  /** 文本字段兜底 */
  function fmtText(v) {
    if (v === null || v === undefined || v === '') return '—';
    return String(v);
  }

  /** HTML 转义，所有注入 DOM 的用户/数据文本都要过一遍 */
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 归一化 window.GAMES 的可能形态（数组 / {games:[...]} / Promise） */
  function readGames() {
    var g = global.GAMES;
    if (!g) return null;
    if (Array.isArray(g)) return g;
    if (typeof g.then === 'function') {
      g.then(function (v) {
        global.GAMES = v;
        var list = Array.isArray(v) ? v : (v && Array.isArray(v.games) ? v.games : null);
        if (list) setData(list);
      }).catch(function () { /* 忽略：数据不可用时保持空态 */ });
      return null;
    }
    if (Array.isArray(g.games)) return g.games;
    if (g.items && Array.isArray(g.items)) return g.items;
    return null;
  }

  /* ------------------------------------------------------------------ *
   * 对比指标定义
   * ------------------------------------------------------------------ */

  var METRICS = [
    { key: 'sales', label: '销量', kind: 'scale', unit: '份', best: 'max' },
    { key: 'downloads', label: '下载量', kind: 'scale', unit: '次', best: 'max' },
    { key: 'rating', label: '评分', kind: 'rating', best: 'max' },
    { key: 'reviews', label: '评价数', kind: 'raw', unit: '条', best: 'max' },
    { key: 'platforms', label: '平台', kind: 'platforms' },
    { key: 'price', label: '价格', kind: 'price' },
    { key: 'year', label: '发售年份', kind: 'year' },
    { key: 'category', label: '类型', kind: 'category' },
    { key: 'developer', label: '开发商', kind: 'text' },
    { key: 'publisher', label: '发行商', kind: 'text' }
  ];

  /** 量纲探测：数据是「万」为单位时返回 10000，否则返回 1 */
  function detectScale(games) {
    var max = 0;
    for (var i = 0; i < games.length; i++) {
      var s = Number(games[i] && games[i].sales);
      if (isFinite(s) && s > max) max = s;
    }
    return max > 200000 ? 1 : 10000;
  }

  /** 取某个指标的可比较数值（用于标出最优项） */
  function metricValue(g, m, scale) {
    if (!g) return null;
    switch (m.kind) {
      case 'scale': {
        var v = Number(g[m.key]);
        if (!isFinite(v)) return null;
        return v * scale;
      }
      case 'raw': {
        var v2 = Number(g[m.key]);
        return isFinite(v2) ? v2 : null;
      }
      case 'rating': {
        var v3 = Number(g.rating);
        return isFinite(v3) ? v3 : null;
      }
      default:
        return null;
    }
  }

  /** 指标单元格文本 */
  function metricText(g, m, scale) {
    if (!g) return '—';
    switch (m.kind) {
      case 'scale': return fmtNum(Number(g[m.key]) * scale, m.unit);
      case 'raw': return fmtNum(g[m.key], m.unit);
      case 'rating': return fmtRating(g);
      case 'platforms': return fmtPlatforms(g);
      case 'price': return fmtPrice(g);
      case 'year': return g.year ? String(g.year) : '—';
      case 'category': return fmtText(g.category) + (g.sub ? ' · ' + g.sub : '');
      case 'text': return fmtText(g[m.key]);
      default: return '—';
    }
  }

  /* ------------------------------------------------------------------ *
   * 模块状态
   * ------------------------------------------------------------------ */

  var state = {
    ready: false,
    games: [],
    byId: {},
    selected: [],     // 已选游戏 id（有序，最多 MAX_COMPARE 个）
    query: '',
    category: '',
    scale: 10000,
    root: null,
    els: {}
  };

  /* ------------------------------------------------------------------ *
   * 样式注入（自包含，不依赖 ext.css）
   * ------------------------------------------------------------------ */

  var STYLE_ID = 'ext-compare-style';
  var CSS = [
    '#ext-compare{--ext-cmp-accent:var(--accent,#4cc9f0);position:relative;margin:24px 0;padding:20px;',
    'background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.10);',
    'border-radius:16px;color:inherit;}',
    '#ext-compare.ext-cmp-dark{--ext-cmp-fg:#e9edf5;--ext-cmp-muted:#9aa4b8;}',
    '.ext-cmp-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px;}',
    '.ext-cmp-head h2{margin:0;font-size:18px;letter-spacing:.5px;}',
    '.ext-cmp-count{font-size:13px;padding:3px 10px;border-radius:999px;',
    'background:rgba(76,201,240,.14);border:1px solid rgba(76,201,240,.35);}',
    '.ext-cmp-count.ext-cmp-full{background:rgba(255,176,32,.16);border-color:rgba(255,176,32,.45);}',
    '.ext-cmp-spacer{flex:1 1 auto;}',
    '.ext-cmp-btn{cursor:pointer;font:inherit;font-size:13px;padding:6px 12px;border-radius:8px;',
    'background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.16);color:inherit;}',
    '.ext-cmp-btn:hover{background:rgba(255,255,255,.12);}',
    '.ext-cmp-btn:disabled{opacity:.45;cursor:not-allowed;}',
    '.ext-cmp-body{display:grid;grid-template-columns:minmax(240px,320px) 1fr;gap:18px;align-items:start;}',
    '.ext-cmp-picker{display:flex;flex-direction:column;gap:10px;min-width:0;}',
    '.ext-cmp-search{width:100%;box-sizing:border-box;font:inherit;font-size:14px;padding:8px 10px;',
    'border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.20);color:inherit;}',
    '.ext-cmp-search:focus{outline:2px solid var(--ext-cmp-accent);outline-offset:1px;}',
    '.ext-cmp-filters{display:flex;gap:8px;flex-wrap:wrap;}',
    '.ext-cmp-cat{cursor:pointer;font:inherit;font-size:12px;padding:4px 10px;border-radius:999px;',
    'background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.14);color:inherit;}',
    '.ext-cmp-cat.ext-cmp-on{background:var(--ext-cmp-accent);border-color:var(--ext-cmp-accent);color:#0b1020;}',
    '.ext-cmp-list{max-height:420px;overflow:auto;display:flex;flex-direction:column;gap:6px;',
    'padding:4px;border-radius:12px;background:rgba(0,0,0,.18);border:1px solid rgba(255,255,255,.08);}',
    '.ext-cmp-item{display:flex;align-items:center;gap:9px;padding:7px 9px;border-radius:9px;',
    'cursor:pointer;font-size:13px;line-height:1.3;transition:background .15s;}',
    '.ext-cmp-item:hover{background:rgba(255,255,255,.07);}',
    '.ext-cmp-item.ext-cmp-on{background:rgba(76,201,240,.16);}',
    '.ext-cmp-item.ext-cmp-off{opacity:.42;cursor:not-allowed;}',
    '.ext-cmp-item input{margin:0;flex:none;accent-color:var(--ext-cmp-accent);}',
    '.ext-cmp-dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--ext-cmp-accent);}',
    '.ext-cmp-nm{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ext-cmp-nm small{display:block;opacity:.6;font-size:11px;}',
    '.ext-cmp-more{font-size:12px;opacity:.65;padding:2px 4px;}',
    '.ext-cmp-result{min-width:0;}',
    '.ext-cmp-chips{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;}',
    '.ext-cmp-chip{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;padding:4px 8px 4px 10px;',
    'border-radius:999px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.14);}',
    '.ext-cmp-chip button{cursor:pointer;border:0;background:transparent;color:inherit;font-size:14px;',
    'line-height:1;padding:0 2px;opacity:.7;}',
    '.ext-cmp-chip button:hover{opacity:1;}',
    '.ext-cmp-empty{padding:26px 12px;text-align:center;font-size:14px;opacity:.68;',
    'border:1px dashed rgba(255,255,255,.18);border-radius:12px;}',
    '.ext-cmp-empty b{display:block;font-size:15px;margin-bottom:6px;opacity:.9;}',
    '.ext-cmp-tablewrap{overflow-x:auto;}',
    '.ext-cmp-table{width:100%;border-collapse:collapse;font-size:13.5px;}',
    '.ext-cmp-table th,.ext-cmp-table td{padding:9px 11px;text-align:left;vertical-align:top;',
    'border-bottom:1px solid rgba(255,255,255,.09);}',
    '.ext-cmp-table thead th{background:rgba(255,255,255,.06);white-space:nowrap;}',
    '.ext-cmp-table tbody th{font-weight:600;opacity:.78;white-space:nowrap;width:96px;}',
    '.ext-cmp-table tr:last-child th,.ext-cmp-table tr:last-child td{border-bottom:0;}',
    '.ext-cmp-gh{display:flex;align-items:center;gap:8px;min-width:132px;}',
    '.ext-cmp-gh .ext-cmp-dot{width:10px;height:10px;}',
    '.ext-cmp-gname{font-weight:600;line-height:1.25;}',
    '.ext-cmp-gmeta{display:block;font-size:11px;opacity:.6;font-weight:400;}',
    '.ext-cmp-del{cursor:pointer;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);',
    'color:inherit;border-radius:6px;font-size:11px;line-height:1;padding:3px 6px;margin-left:auto;}',
    '.ext-cmp-del:hover{background:rgba(255,90,90,.18);border-color:rgba(255,90,90,.4);}',
    '.ext-cmp-best{display:inline-block;font-size:11px;padding:1px 6px;border-radius:999px;margin-left:6px;',
    'background:rgba(123,211,137,.18);border:1px solid rgba(123,211,137,.42);color:#9fe6ac;}',
    '.ext-cmp-cards{display:none;flex-direction:column;gap:12px;}',
    '.ext-cmp-card{border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:13px;',
    'background:rgba(255,255,255,.04);}',
    '.ext-cmp-cardhead{display:flex;align-items:center;gap:9px;margin-bottom:10px;}',
    '.ext-cmp-cardhead .ext-cmp-gname{font-size:15px;}',
    '.ext-cmp-dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:6px 12px;font-size:13px;}',
    '.ext-cmp-dl dt{opacity:.66;white-space:nowrap;}',
    '.ext-cmp-dl dd{margin:0;word-break:break-word;}',
    '@media (max-width:860px){',
    '.ext-cmp-body{grid-template-columns:1fr;}',
    '.ext-cmp-list{max-height:280px;}',
    '.ext-cmp-tablewrap{display:none;}',
    '.ext-cmp-cards{display:flex;}',
    '}',
    '@media (max-width:480px){',
    '#ext-compare{padding:14px;}',
    '.ext-cmp-dl{grid-template-columns:1fr;gap:2px 0;}',
    '.ext-cmp-dl dd{margin-bottom:7px;}',
    '}'
  ].join('');

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  /* ------------------------------------------------------------------ *
   * DOM 构建
   * ------------------------------------------------------------------ */

  function buildDom() {
    var root = document.createElement('section');
    root.id = 'ext-compare';
    root.className = 'ext-cmp-dark';
    root.innerHTML = [
      '<div class="ext-cmp-head">',
      '  <h2>对比工具</h2>',
      '  <span class="ext-cmp-count" data-role="count">已选 0 / ' + MAX_COMPARE + '</span>',
      '  <span class="ext-cmp-spacer"></span>',
      '  <button type="button" class="ext-cmp-btn" data-role="clear">清空选择</button>',
      '</div>',
      '<div class="ext-cmp-body">',
      '  <div class="ext-cmp-picker">',
      '    <input type="search" class="ext-cmp-search" data-role="search" placeholder="搜索游戏 / 开发商 / 标签…" autocomplete="off">',
      '    <div class="ext-cmp-filters" data-role="cats"></div>',
      '    <div class="ext-cmp-list" data-role="list"></div>',
      '  </div>',
      '  <div class="ext-cmp-result">',
      '    <div class="ext-cmp-chips" data-role="chips"></div>',
      '    <div data-role="empty" class="ext-cmp-empty">',
      '      <b>还没有选择游戏</b>在左侧勾选最多 ' + MAX_COMPARE + ' 款游戏，即可生成并排对比表。',
      '    </div>',
      '    <div class="ext-cmp-tablewrap" data-role="tablewrap"></div>',
      '    <div class="ext-cmp-cards" data-role="cards"></div>',
      '  </div>',
      '</div>'
    ].join('');

    var q = function (role) { return root.querySelector('[data-role="' + role + '"]'); };
    state.root = root;
    state.els = {
      count: q('count'),
      clear: q('clear'),
      search: q('search'),
      cats: q('cats'),
      list: q('list'),
      chips: q('chips'),
      empty: q('empty'),
      tablewrap: q('tablewrap'),
      cards: q('cards')
    };

    state.els.search.addEventListener('input', function () {
      state.query = this.value.trim().toLowerCase();
      renderList();
    });
    state.els.clear.addEventListener('click', function () {
      state.selected = [];
      saveSelection();
      render();
    });
    state.els.list.addEventListener('change', function (e) {
      var t = e.target;
      if (!t || t.type !== 'checkbox') return;
      toggleSelect(parseInt(t.value, 10), t.checked);
    });
    state.els.list.addEventListener('click', function (e) {
      var label = e.target.closest ? e.target.closest('.ext-cmp-item') : null;
      if (!label) return;
      if (e.target.tagName === 'INPUT') return;
      var cb = label.querySelector('input');
      if (!cb || cb.disabled) return;
      toggleSelect(parseInt(cb.value, 10), !cb.checked);
    });
    state.els.chips.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('button[data-id]') : null;
      if (!btn) return;
      toggleSelect(parseInt(btn.getAttribute('data-id'), 10), false);
    });
    state.els.tablewrap.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('button[data-id]') : null;
      if (!btn) return;
      toggleSelect(parseInt(btn.getAttribute('data-id'), 10), false);
    });
    state.els.cards.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('button[data-id]') : null;
      if (!btn) return;
      toggleSelect(parseInt(btn.getAttribute('data-id'), 10), false);
    });

    return root;
  }

  /* ------------------------------------------------------------------ *
   * 交互
   * ------------------------------------------------------------------ */

  function toggleSelect(id, on) {
    if (isNaN(id)) return;
    var idx = state.selected.indexOf(id);
    if (on) {
      if (idx !== -1) return;
      if (state.selected.length >= MAX_COMPARE) {
        flash('最多只能同时对比 ' + MAX_COMPARE + ' 款游戏');
        renderList();
        return;
      }
      state.selected.push(id);
    } else {
      if (idx === -1) return;
      state.selected.splice(idx, 1);
    }
    saveSelection();
    render();
  }

  var flashTimer = null;
  function flash(msg) {
    var el = state.els.count;
    if (!el) return;
    var old = el.textContent;
    el.textContent = msg;
    el.classList.add('ext-cmp-full');
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(function () {
      el.textContent = old;
      renderCount();
    }, 1600);
  }

  function renderCount() {
    var el = state.els.count;
    if (!el) return;
    el.textContent = '已选 ' + state.selected.length + ' / ' + MAX_COMPARE;
    el.classList.toggle('ext-cmp-full', state.selected.length >= MAX_COMPARE);
  }

  function saveSelection() {
    try {
      global.localStorage.setItem(STORE_KEY, JSON.stringify(state.selected));
    } catch (err) { /* 隐私模式 / 存储不可用时忽略 */ }
  }

  function loadSelection() {
    try {
      var raw = global.localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return;
      state.selected = arr
        .map(function (v) { return parseInt(v, 10); })
        .filter(function (v) { return !isNaN(v) && state.byId[v]; })
        .slice(0, MAX_COMPARE);
    } catch (err) { /* 忽略非法缓存 */ }
  }

  /* ------------------------------------------------------------------ *
   * 渲染
   * ------------------------------------------------------------------ */

  function matchQuery(g, q) {
    if (!q) return true;
    var fields = [g.title, g.titleEn, g.developer, g.publisher, g.category, g.sub, g.year];
    var i;
    for (i = 0; i < fields.length; i++) {
      if (fields[i] !== null && fields[i] !== undefined &&
          String(fields[i]).toLowerCase().indexOf(q) !== -1) return true;
    }
    if (g.tags && g.tags.length) {
      for (i = 0; i < g.tags.length; i++) {
        if (String(g.tags[i]).toLowerCase().indexOf(q) !== -1) return true;
      }
    }
    return false;
  }

  function renderCats() {
    var seen = {};
    var cats = [];
    state.games.forEach(function (g) {
      var c = g && g.category;
      if (c && !seen[c]) { seen[c] = 1; cats.push(c); }
    });
    cats.sort();
    var html = ['<button type="button" class="ext-cmp-cat' +
      (state.category ? '' : ' ext-cmp-on') + '" data-cat="">全部</button>'];
    cats.forEach(function (c) {
      html.push('<button type="button" class="ext-cmp-cat' +
        (state.category === c ? ' ext-cmp-on' : '') +
        '" data-cat="' + esc(c) + '">' + esc(c) + '</button>');
    });
    state.els.cats.innerHTML = html.join('');
    state.els.cats.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('.ext-cmp-cat') : null;
      if (!b) return;
      state.category = b.getAttribute('data-cat') || '';
      renderCats();
      renderList();
    };
  }

  function renderList() {
    if (!state.els.list) return;
    var q = state.query;
    var matched = [];
    for (var i = 0; i < state.games.length; i++) {
      var g = state.games[i];
      if (state.category && g.category !== state.category) continue;
      if (!matchQuery(g, q)) continue;
      matched.push(g);
    }
    var limit = q ? SEARCH_PAGE : LIST_PAGE;
    var shown = matched.slice(0, limit);
    var full = state.selected.length >= MAX_COMPARE;

    var html = shown.map(function (g) {
      var on = state.selected.indexOf(g.id) !== -1;
      var off = !on && full;
      var meta = [g.year, g.developer].filter(Boolean).join(' · ');
      return '<label class="ext-cmp-item' + (on ? ' ext-cmp-on' : '') +
        (off ? ' ext-cmp-off' : '') + '">' +
        '<input type="checkbox" value="' + esc(g.id) + '"' + (on ? ' checked' : '') +
        (off ? ' disabled' : '') + '>' +
        '<span class="ext-cmp-dot" style="background:' + esc(g.accent || '#4cc9f0') + '"></span>' +
        '<span class="ext-cmp-nm">' + esc(g.title) +
        (meta ? '<small>' + esc(meta) + '</small>' : '') + '</span>' +
        '</label>';
    });

    if (!shown.length) {
      html = ['<div class="ext-cmp-more">没有匹配的游戏</div>'];
    } else if (matched.length > shown.length) {
      html.push('<div class="ext-cmp-more">共 ' + matched.length + ' 款，已显示前 ' +
        shown.length + ' 款，可用搜索缩小范围</div>');
    }
    // 重绘列表会重置滚动位置，这里保留回来
    var top = state.els.list.scrollTop;
    state.els.list.innerHTML = html.join('');
    state.els.list.scrollTop = top;
  }

  function renderChips() {
    var games = state.selected.map(function (id) { return state.byId[id]; }).filter(Boolean);
    if (!games.length) {
      state.els.chips.innerHTML = '';
      return;
    }
    state.els.chips.innerHTML = games.map(function (g) {
      return '<span class="ext-cmp-chip">' +
        '<span class="ext-cmp-dot" style="background:' + esc(g.accent || '#4cc9f0') + '"></span>' +
        esc(g.title) +
        '<button type="button" data-id="' + esc(g.id) + '" title="移除">×</button>' +
        '</span>';
    }).join('');
  }

  function gameHead(g, removable) {
    var meta = [g.titleEn, g.year].filter(Boolean).join(' · ');
    return '<div class="ext-cmp-gh">' +
      '<span class="ext-cmp-dot" style="background:' + esc(g.accent || '#4cc9f0') + '"></span>' +
      '<span class="ext-cmp-gname">' + esc(g.title) +
      (meta ? '<span class="ext-cmp-gmeta">' + esc(meta) + '</span>' : '') + '</span>' +
      (removable ? '<button type="button" class="ext-cmp-del" data-id="' + esc(g.id) + '">移除</button>' : '') +
      '</div>';
  }

  function bestIds(games, m) {
    if (!m.best) return {};
    var map = {};
    var best = null;
    games.forEach(function (g) {
      var v = metricValue(g, m, state.scale);
      if (v === null) return;
      if (best === null || v > best) { best = v; }
    });
    if (best === null) return map;
    games.forEach(function (g) {
      var v = metricValue(g, m, state.scale);
      if (v !== null && v === best) map[g.id] = true;
    });
    return map;
  }

  function renderTable(games) {
    var head = ['<table class="ext-cmp-table"><thead><tr><th>指标</th>'];
    games.forEach(function (g) {
      head.push('<th>' + gameHead(g, true) + '</th>');
    });
    head.push('</tr></thead><tbody>');

    METRICS.forEach(function (m) {
      var best = bestIds(games, m);
      head.push('<tr><th scope="row">' + esc(m.label) + '</th>');
      games.forEach(function (g) {
        var txt = metricText(g, m, state.scale);
        var tag = best[g.id] ? '<span class="ext-cmp-best">最高</span>' : '';
        head.push('<td>' + esc(txt) + tag + '</td>');
      });
      head.push('</tr>');
    });
    head.push('</tbody></table>');
    state.els.tablewrap.innerHTML = head.join('');
  }

  function renderCards(games) {
    var html = games.map(function (g) {
      var rows = METRICS.map(function (m) {
        var best = bestIds(games, m);
        var txt = metricText(g, m, state.scale);
        var tag = best[g.id] ? '<span class="ext-cmp-best">最高</span>' : '';
        return '<dt>' + esc(m.label) + '</dt><dd>' + esc(txt) + tag + '</dd>';
      }).join('');
      return '<article class="ext-cmp-card">' +
        '<div class="ext-cmp-cardhead">' + gameHead(g, true) + '</div>' +
        '<dl class="ext-cmp-dl">' + rows + '</dl>' +
        '</article>';
    });
    state.els.cards.innerHTML = html.join('');
  }

  function render() {
    if (!state.root) return;
    var games = state.selected.map(function (id) { return state.byId[id]; }).filter(Boolean);
    renderCount();
    renderList();
    renderChips();

    if (!games.length) {
      state.els.empty.style.display = '';
      state.els.tablewrap.innerHTML = '';
      state.els.cards.innerHTML = '';
      return;
    }
    state.els.empty.style.display = 'none';
    renderTable(games);
    renderCards(games);
  }

  /* ------------------------------------------------------------------ *
   * 初始化
   * ------------------------------------------------------------------ */

  function setData(games) {
    if (!Array.isArray(games) || !games.length) return false;
    state.games = games;
    state.byId = {};
    games.forEach(function (g) {
      if (g && g.id !== undefined && g.id !== null) state.byId[g.id] = g;
    });
    state.scale = detectScale(games);
    state.ready = true;
    if (!state.selected.length) loadSelection();
    renderCats();
    render();
    return true;
  }

  function initCompare() {
    if (state.root && document.body.contains(state.root)) {
      var g = readGames();
      if (g) setData(g);
      return state.root;
    }
    injectStyle();
    var root = buildDom();

    // 挂载：优先放进主内容区，找不到就追加到 body 末尾
    var host = document.querySelector('main') || document.querySelector('#app') ||
      document.querySelector('.app') || document.body;
    host.appendChild(root);

    var games = readGames();
    if (games && games.length) {
      setData(games);
    } else {
      renderCats();
      render();
      // 数据可能晚于脚本加载到位，轮询等待 window.GAMES
      var tries = 0;
      var timer = setInterval(function () {
        tries += 1;
        var list = readGames();
        if (list && list.length) {
          clearInterval(timer);
          setData(list);
        } else if (tries > 100) {
          clearInterval(timer);
        }
      }, 150);
    }
    return root;
  }

  /* 导出：值本身是初始化函数，同时挂 .init 便于按对象方式调用 */
  initCompare.init = initCompare;
  initCompare.fmtNum = fmtNum;
  initCompare.render = render;
  global.EXT_FEATURES = global.EXT_FEATURES || {};
  global.EXT_FEATURES.compare = initCompare;
  global.EXT_FMT_NUM = global.EXT_FMT_NUM || fmtNum;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCompare);
  } else {
    initCompare();
  }
})(window);
