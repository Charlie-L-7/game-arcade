/*
 * ext4/wordcloud.js —— 「标签词云」模块
 *
 * 功能：
 *  1. 统计 window.GAMES 中各「标签 / 分类 / 玩法 / 厂商 / 平台」的出现频次，
 *     用纯 SVG 绘制词云：字号随频次变化（对数刻度），颜色按频次分三档。
 *  2. 悬浮任意词条 -> 提示框显示：出现款数、占比、累计销量、累计下载量、代表游戏。
 *  3. 点击词条 -> 下方详情面板列出该词条的代表游戏清单（可再次点击其它词条切换）。
 *  4. 提供「数据表」视图（表格），保证不依赖颜色/尺寸也能读取全部数值。
 *
 * 数据依赖：仅依赖全局 window.GAMES。
 *  字段契约（与 data/games.js、data/shard-*.json 一致）：
 *    id, title, titleEn, category, sub, year, platforms[], developer, publisher,
 *    sales, downloads, rating, reviews, price, isFree, tags[], summary, accent
 *  数值单位说明：sales / downloads 均为「万」量级（sales=3200 -> 3200 万份；
 *  downloads=12000 -> 1.2 亿次），沿用本项目统一口径。
 *
 * 自包含：自己创建容器（id 以 ext4- 开头）、自己挂载样式（ext4.css），
 *  不依赖 src/index.html / src/app.js / src/styles.css 的任何内部结构。
 *
 * 纯原生 JS + SVG，无框架、无图表库、无外部资源、无网络请求。
 */
(function (global) {
  'use strict';

  var MODULE = 'wordcloud';
  var PANEL_ID = 'ext4-wordcloud-panel';
  var SVG_ID = 'ext4-wordcloud-svg';
  var LINK_ID = 'ext4-wordcloud-style';
  var FALLBACK_ID = 'ext4-wordcloud-style-fallback';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* 在脚本求值阶段记录自身路径（DOMContentLoaded 时 document.currentScript 已为 null） */
  var SCRIPT_BASE = '';
  try {
    var cur = document.currentScript;
    if (cur && cur.src) SCRIPT_BASE = cur.src.replace(/[^\/]*$/, '');
  } catch (e) { /* 忽略 */ }

  /* 画布几何（viewBox 坐标） */
  var VW = 960;
  var VH = 460;
  var PAD_X = 26;
  var PAD_Y = 26;

  /* 词条数量与字号范围 */
  var MAX_WORDS = 90;
  var MIN_SIZE = 13;
  var MAX_SIZE = 52;
  var MAX_TERM_CHARS = 12;

  /* 可切换的统计维度 */
  var DIMS = [
    {
      key: 'tags',
      label: '标签',
      hint: '游戏自带标签（tags）的出现频次',
      pick: function (g) { return g.tags || []; }
    },
    {
      key: 'category',
      label: '分类',
      hint: '游戏大类（category）的出现频次',
      pick: function (g) { return g.category ? [g.category] : []; }
    },
    {
      key: 'sub',
      label: '玩法',
      hint: '细分玩法（sub）的出现频次',
      pick: function (g) { return g.sub ? [g.sub] : []; }
    },
    {
      key: 'developer',
      label: '厂商',
      hint: '研发厂商（developer）的出现频次',
      pick: function (g) { return g.developer ? [g.developer] : []; }
    },
    {
      key: 'platform',
      label: '平台',
      hint: '发行平台（platforms）的出现频次',
      pick: function (g) { return g.platforms || []; }
    }
  ];

  var state = {
    dim: 'tags',
    selected: null,   /* 当前选中的词条 */
    tableOpen: false,
    terms: [],        /* 当前维度的词条（已排序） */
    games: []         /* 全部游戏 */
  };

  var root = null;    /* 面板根节点 */
  var els = {};       /* 关键 DOM 引用 */

  /* ------------------------------------------------------------------ *
   * 工具函数
   * ------------------------------------------------------------------ */

  /** HTML 转义 */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 去掉多余小数位（最多保留 1 位） */
  function trimZero(n) {
    return (Math.round(n * 10) / 10).toString();
  }

  /**
   * 统一数字格式化：把「万」量级的数值转成中文可读字符串。
   *   fmtNum(3200, '份')  -> "3200 万份"
   *   fmtNum(12000, '次') -> "1.2 亿次"
   *
   * @param {number} v     数值（以「万」为基数）
   * @param {string} [unit] 单位后缀，默认「份」
   * @returns {string}
   */
  function fmtNum(v, unit) {
    unit = unit || '份';
    var n = Number(v);
    if (!isFinite(n) || isNaN(n)) return '—';
    var sign = n < 0 ? '-' : '';
    n = Math.abs(n);
    if (n >= 10000) return sign + trimZero(n / 10000) + ' 亿' + unit;
    if (n >= 1) return sign + trimZero(n) + ' 万' + unit;
    return sign + '0 ' + unit;
  }

  /** 整数千分位：1234 -> "1,234" */
  function fmtInt(v) {
    var n = Number(v);
    if (!isFinite(n) || isNaN(n)) return '—';
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /** 百分比：0.1234 -> "12.3%" */
  function fmtPct(v) {
    var n = Number(v);
    if (!isFinite(n) || isNaN(n)) return '—';
    return trimZero(n * 100) + '%';
  }

  /** 截断过长词条 */
  function clip(s, n) {
    s = String(s == null ? '' : s).trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  /** 取全局游戏列表 */
  function getGames() {
    var g = global.GAMES;
    return g && g.length ? g : [];
  }

  /** 当前维度配置 */
  function currentDim() {
    for (var i = 0; i < DIMS.length; i++) {
      if (DIMS[i].key === state.dim) return DIMS[i];
    }
    return DIMS[0];
  }

  /* ------------------------------------------------------------------ *
   * 样式注入：优先链接 ext4.css，失败时回落到内联样式
   * ------------------------------------------------------------------ */

  var FALLBACK_CSS = [
    '.ext4-wc{--ext4-surface:#161b22;--ext4-surface-2:#1c2230;--ext4-text:#e6edf3;',
    '--ext4-text-dim:#9aa7b6;--ext4-text-mute:#7b8797;--ext4-border:#2b3542;',
    '--ext4-accent:#66c0f4;--ext4-tier-1:#338ced;--ext4-tier-2:#e76624;--ext4-tier-3:#00a888;',
    'box-sizing:border-box;width:100%;max-width:1200px;margin:0 auto;padding:22px;',
    'border-radius:16px;background:var(--ext4-surface);color:var(--ext4-text);',
    'border:1px solid var(--ext4-border);font-family:system-ui,sans-serif}',
    'body.light .ext4-wc{--ext4-surface:#fff;--ext4-surface-2:#f5f7fb;--ext4-text:#14202b;',
    '--ext4-text-dim:#5b6b7c;--ext4-text-mute:#7c8798;--ext4-border:#dde3ec;',
    '--ext4-accent:#1b64be;--ext4-tier-1:#257de0;--ext4-tier-2:#f47230;--ext4-tier-3:#00b894}',
    '.ext4-wc__title{font-size:19px;font-weight:700;margin:0}',
    '.ext4-wc__cloud{width:100%;height:auto;display:block}',
    '.ext4-wc__word--t1{fill:var(--ext4-tier-1)}',
    '.ext4-wc__word--t2{fill:var(--ext4-tier-2)}',
    '.ext4-wc__word--t3{fill:var(--ext4-tier-3)}',
    '.ext4-wc__btn{cursor:pointer;border-radius:999px;padding:5px 13px;margin-right:6px}',
    '.ext4-wc__btn.is-active{background:var(--ext4-accent);color:var(--ext4-surface)}'
  ].join('');

  function injectStyle() {
    if (document.getElementById(LINK_ID) || document.getElementById(FALLBACK_ID)) return;

    var base = SCRIPT_BASE;

    if (!base) { injectFallback(); return; }

    var link = document.createElement('link');
    link.id = LINK_ID;
    link.rel = 'stylesheet';
    link.href = base + 'ext4.css';
    link.onerror = injectFallback;
    (document.head || document.documentElement).appendChild(link);
  }

  function injectFallback() {
    if (document.getElementById(FALLBACK_ID)) return;
    var st = document.createElement('style');
    st.id = FALLBACK_ID;
    st.textContent = FALLBACK_CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ------------------------------------------------------------------ *
   * 数据统计
   * ------------------------------------------------------------------ */

  /**
   * 统计当前维度下各词条的频次与聚合指标。
   * @returns {Array} 按频次降序的词条数组
   */
  function collectTerms() {
    var dim = currentDim();
    var games = state.games;
    var map = Object.create(null);

    for (var i = 0; i < games.length; i++) {
      var g = games[i];
      if (!g) continue;
      var raw;
      try {
        raw = dim.pick(g) || [];
      } catch (e) {
        raw = [];
      }
      if (!raw.length) continue;

      for (var j = 0; j < raw.length; j++) {
        var name = raw[j];
        if (name == null) continue;
        name = String(name).trim();
        if (!name) continue;

        var t = map[name];
        if (!t) {
          t = map[name] = { term: name, count: 0, games: [], sales: 0, downloads: 0 };
        }
        t.count++;
        t.games.push(g);
        t.sales += Number(g.sales) || 0;
        t.downloads += Number(g.downloads) || 0;
      }
    }

    var list = [];
    for (var key in map) {
      if (Object.prototype.hasOwnProperty.call(map, key)) list.push(map[key]);
    }
    list.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      return a.term < b.term ? -1 : (a.term > b.term ? 1 : 0);
    });
    return list;
  }

  /**
   * 计算词条的字号与频次分层。
   * 字号：频次开方后线性映射（对数刻度），避免头部词条过大淹没其余词条。
   */
  function scaleTerms(list) {
    if (!list.length) return [];
    var max = list[0].count;
    var min = list[list.length - 1].count;
    var sMax = Math.sqrt(max);
    var sMin = Math.sqrt(min);
    var span = (sMax - sMin) || 1;

    var shown = list.slice(0, MAX_WORDS);
    for (var i = 0; i < shown.length; i++) {
      var t = shown[i];
      var ratio = (Math.sqrt(t.count) - sMin) / span;
      t.size = Math.round(MIN_SIZE + (MAX_SIZE - MIN_SIZE) * ratio);
      t.label = clip(t.term, MAX_TERM_CHARS);
      t.tier = t.count >= max * 0.45 ? 1 : (t.count >= max * 0.12 ? 2 : 3);
      t.share = state.games.length ? t.count / state.games.length : 0;
    }
    return shown;
  }

  /* ------------------------------------------------------------------ *
   * 词云排布（螺旋扫描 + 碰撞检测）
   * ------------------------------------------------------------------ */

  /**
   * 在画布内寻找一个不与已有词条重叠的位置。
   * @returns {?{x:number,y:number}} 左上角坐标；找不到返回 null
   */
  function spiralFind(placed, w, h, box) {
    var cx = box.x + box.w / 2;
    var cy = box.y + box.h / 2;
    var padX = 3;
    var padY = 2;

    for (var i = 0; i < 2200; i++) {
      var ang = i * 0.32;
      var rad = 2 + i * 0.78;
      var x = cx + rad * Math.cos(ang) * 1.55 - w / 2;
      var y = cy + rad * Math.sin(ang) * 0.82 - h / 2;

      if (x < box.x || y < box.y || x + w > box.x + box.w || y + h > box.y + box.h) {
        /* 越界但螺旋已扫过足够范围 -> 提前结束 */
        if (rad > Math.max(box.w, box.h)) break;
        continue;
      }

      var hit = false;
      for (var j = 0; j < placed.length; j++) {
        var p = placed[j];
        if (x + w > p.x - padX && x < p.x + p.w + padX &&
            y + h > p.y - padY && y < p.y + p.h + padY) {
          hit = true;
          break;
        }
      }
      if (!hit) return { x: x, y: y };
    }
    return null;
  }

  /**
   * 渲染词云到 SVG：先测量文字宽度，再螺旋排布。
   */
  function drawCloud() {
    var svg = els.svg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var defs = document.createElementNS(SVG_NS, 'defs');
    var clipPath = document.createElementNS(SVG_NS, 'clipPath');
    clipPath.setAttribute('id', 'ext4-wordcloud-clip');
    var rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', 0); rect.setAttribute('y', 0);
    rect.setAttribute('width', VW); rect.setAttribute('height', VH);
    clipPath.appendChild(rect);
    defs.appendChild(clipPath);
    svg.appendChild(defs);

    var g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('clip-path', 'url(#ext4-wordcloud-clip)');
    g.setAttribute('style', 'opacity:0');
    svg.appendChild(g);

    var terms = state.terms;
    if (!terms.length) {
      g.setAttribute('style', 'opacity:1');
      var empty = document.createElementNS(SVG_NS, 'text');
      empty.setAttribute('class', 'ext4-wc__empty-text');
      empty.setAttribute('x', VW / 2);
      empty.setAttribute('y', VH / 2);
      empty.setAttribute('text-anchor', 'middle');
      empty.setAttribute('font-size', 15);
      empty.textContent = '暂无可用数据';
      g.appendChild(empty);
      return;
    }

    var items = [];
    for (var i = 0; i < terms.length; i++) {
      var t = terms[i];
      var el = document.createElementNS(SVG_NS, 'text');
      el.setAttribute('class', 'ext4-wc__word ext4-wc__word--t' + t.tier);
      el.setAttribute('text-anchor', 'middle');
      el.setAttribute('font-size', t.size);
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', t.term + '：出现 ' + t.count + ' 款游戏');
      el.textContent = t.label;
      g.appendChild(el);
      items.push({ t: t, el: el, w: 0, h: 0 });
    }

    /* 测量 + 排布 */
    var box = { x: PAD_X, y: PAD_Y, w: VW - PAD_X * 2, h: VH - PAD_Y * 2 };
    var placed = [];

    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      var size = it.t.size;
      var ok = false;

      for (var attempt = 0; attempt < 5 && !ok; attempt++) {
        var scale = Math.pow(0.88, attempt);
        var fs = Math.max(10, Math.round(size * scale));
        it.el.setAttribute('font-size', fs);

        var w = 0;
        try { w = it.el.getComputedTextLength(); } catch (e) { w = 0; }
        if (!w || !isFinite(w)) w = it.t.label.length * fs * 0.62;

        var h = fs * 1.22;
        var pos = spiralFind(placed, w, h, box);
        if (pos) {
          placed.push({ x: pos.x, y: pos.y, w: w, h: h });
          it.el.setAttribute('x', 0);
          it.el.setAttribute('y', (h * 0.36).toFixed(1));
          it.el.setAttribute('transform', 'translate(' + (pos.x + w / 2).toFixed(1) + ',' + pos.y.toFixed(1) + ')');
          it.w = w; it.h = h;
          it.el.__item = it;
          ok = true;
        }
      }

      if (!ok) {
        /* 实在放不下：缩小并靠左下角排布，或直接隐藏 */
        it.el.setAttribute('font-size', 10);
        var w2 = 0;
        try { w2 = it.el.getComputedTextLength(); } catch (e2) { w2 = 0; }
        if (!w2 || !isFinite(w2)) w2 = it.t.label.length * 10 * 0.62;
        var h2 = 10 * 1.22;
        var pos2 = spiralFind(placed, w2, h2, box);
        if (pos2) {
          placed.push({ x: pos2.x, y: pos2.y, w: w2, h: h2 });
          it.el.setAttribute('x', 0);
          it.el.setAttribute('y', (h2 * 0.36).toFixed(1));
          it.el.setAttribute('transform', 'translate(' + (pos2.x + w2 / 2).toFixed(1) + ',' + pos2.y.toFixed(1) + ')');
          it.el.__item = it;
        } else {
          it.el.setAttribute('visibility', 'hidden');
        }
      }
    }

    g.setAttribute('style', 'opacity:1');
    applySelection();
  }

  /* ------------------------------------------------------------------ *
   * 渲染：图例 / 详情 / 表格
   * ------------------------------------------------------------------ */

  function renderLegend() {
    var maxC = state.terms.length ? state.terms[0].count : 0;
    var minC = state.terms.length ? state.terms[state.terms.length - 1].count : 0;
    var hi = state.terms.filter(function (t) { return t.tier === 1; }).length;
    var mid = state.terms.filter(function (t) { return t.tier === 2; }).length;
    var lo = state.terms.filter(function (t) { return t.tier === 3; }).length;

    els.legend.innerHTML =
      '<span class="ext4-wc__legend-title">图例</span>' +
      '<span class="ext4-wc__legend-item"><i class="ext4-wc__swatch ext4-wc__swatch--t1"></i>' +
      '高频（≥ ' + Math.round(maxC * 0.45) + ' 款）· ' + hi + ' 词</span>' +
      '<span class="ext4-wc__legend-item"><i class="ext4-wc__swatch ext4-wc__swatch--t2"></i>' +
      '中频（≥ ' + Math.round(maxC * 0.12) + ' 款）· ' + mid + ' 词</span>' +
      '<span class="ext4-wc__legend-item"><i class="ext4-wc__swatch ext4-wc__swatch--t3"></i>' +
      '低频（&lt; ' + Math.round(maxC * 0.12) + ' 款）· ' + lo + ' 词</span>' +
      '<span class="ext4-wc__size-key"><span>字号：</span>' +
      '<i class="ext4-wc__size-dot ext4-wc__size-dot--s"></i>' +
      '<i class="ext4-wc__size-dot ext4-wc__size-dot--m"></i>' +
      '<i class="ext4-wc__size-dot ext4-wc__size-dot--l"></i>' +
      '<span>' + minC + ' 款 → ' + maxC + ' 款（对数刻度）</span></span>';
  }

  function renderDetail() {
    var box = els.detail;
    if (!state.selected) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    var t = state.selected;
    var dim = currentDim();

    var list = t.games.slice().sort(function (a, b) {
      return (Number(b.sales) || 0) - (Number(a.sales) || 0);
    }).slice(0, 8);

    var rows = '';
    for (var i = 0; i < list.length; i++) {
      var g = list[i];
      rows += '<li><b>' + esc(g.title) + '</b><span>' + esc(g.year) + ' · 销量 ' +
        fmtNum(g.sales, '份') + '</span></li>';
    }

    box.hidden = false;
    box.innerHTML =
      '<div class="ext4-wc__detail-head">' +
      '<div class="ext4-wc__detail-title">' + esc(t.term) + '</div>' +
      '<div class="ext4-wc__detail-meta">' + esc(dim.label) + ' · 共 ' +
      fmtInt(t.count) + ' 款游戏 · 占 ' + fmtPct(t.share) + '</div>' +
      '</div>' +
      '<div class="ext4-wc__detail-meta">累计销量 ' + fmtNum(t.sales, '份') +
      ' · 累计下载量 ' + fmtNum(t.downloads, '次') + '</div>' +
      '<ul class="ext4-wc__game-list">' + rows + '</ul>';
  }

  function renderTable() {
    var wrap = els.tableWrap;
    wrap.hidden = !state.tableOpen;
    if (!state.tableOpen) return;

    var dim = currentDim();
    var rows = '';
    var top = state.terms.slice(0, 20);
    for (var i = 0; i < top.length; i++) {
      var t = top[i];
      rows += '<tr><td>' + esc(t.term) + '</td><td>' + fmtInt(t.count) + '</td>' +
        '<td>' + fmtPct(t.share) + '</td>' +
        '<td>' + fmtNum(t.sales, '份') + '</td>' +
        '<td>' + fmtNum(t.downloads, '次') + '</td></tr>';
    }
    wrap.innerHTML =
      '<table class="ext4-wc__table">' +
      '<caption>' + esc(dim.label) + '频次 Top ' + top.length + '（表格视图，与词云等价的可读数据）</caption>' +
      '<thead><tr><th scope="col">词条</th><th scope="col">出现款数</th>' +
      '<th scope="col">占比</th><th scope="col">累计销量</th><th scope="col">累计下载量</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>';
  }

  /* ------------------------------------------------------------------ *
   * 交互
   * ------------------------------------------------------------------ */

  function showTip(target, ev) {
    var t = target.__item ? target.__item.t : null;
    if (!t) return;
    var dim = currentDim();

    var games = t.games.slice().sort(function (a, b) {
      return (Number(b.sales) || 0) - (Number(a.sales) || 0);
    }).slice(0, 3);
    var glist = '';
    for (var i = 0; i < games.length; i++) {
      glist += '<li>' + esc(games[i].title) + '（' + esc(games[i].year) + '）</li>';
    }

    els.tip.innerHTML =
      '<div class="ext4-wc__tip-title">' + esc(t.term) + '</div>' +
      '<div class="ext4-wc__tip-row"><span>' + esc(dim.label) + '出现</span><b>' +
      fmtInt(t.count) + ' 款</b></div>' +
      '<div class="ext4-wc__tip-row"><span>占收录</span><b>' + fmtPct(t.share) + '</b></div>' +
      '<div class="ext4-wc__tip-row"><span>累计销量</span><b>' + fmtNum(t.sales, '份') + '</b></div>' +
      '<div class="ext4-wc__tip-row"><span>累计下载量</span><b>' + fmtNum(t.downloads, '次') + '</b></div>' +
      '<ul class="ext4-wc__tip-list">' + glist + '</ul>';

    els.tip.classList.add('is-open');

    var stageRect = els.stage.getBoundingClientRect();
    var x = ev.clientX - stageRect.left;
    var y = ev.clientY - stageRect.top;
    var tw = els.tip.offsetWidth;
    var th = els.tip.offsetHeight;
    if (x + tw + 12 > stageRect.width) x = Math.max(4, stageRect.width - tw - 8);
    if (y + th + 12 > stageRect.height) y = Math.max(4, y - th - 16);
    els.tip.style.left = Math.max(4, x + 12) + 'px';
    els.tip.style.top = Math.max(4, y + 14) + 'px';
  }

  function hideTip() {
    els.tip.classList.remove('is-open');
  }

  function applySelection() {
    var svg = els.svg;
    var nodes = svg.querySelectorAll('.ext4-wc__word');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var it = el.__item;
      if (!it) continue;
      var on = state.selected && it.t.term === state.selected.term;
      el.classList.toggle('is-selected', !!on);
      el.classList.toggle('is-dim', !!state.selected && !on);
    }
  }

  function selectTerm(t) {
    state.selected = (state.selected && t && state.selected.term === t.term) ? null : t;
    applySelection();
    renderDetail();
  }

  /* ------------------------------------------------------------------ *
   * 主渲染流程
   * ------------------------------------------------------------------ */

  function refresh() {
    state.games = getGames();
    state.terms = scaleTerms(collectTerms());

    var dim = currentDim();
    els.subtitle.innerHTML = '基于收录库 ' + fmtInt(state.games.length) + ' 款游戏，统计各「' +
      esc(dim.label) + '」的出现频次；' + esc(dim.hint) + '。字号越大表示出现越频繁。';

    renderLegend();
    drawCloud();
    renderDetail();
    renderTable();
  }

  function setDim(key) {
    if (state.dim === key) return;
    state.dim = key;
    state.selected = null;
    var btns = els.toolbar.querySelectorAll('[data-ext4-dim]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', btns[i].getAttribute('data-ext4-dim') === key);
    }
    refresh();
  }

  /* ------------------------------------------------------------------ *
   * 构建 DOM
   * ------------------------------------------------------------------ */

  function build() {
    root = document.getElementById(PANEL_ID);
    if (!root) {
      root = document.createElement('section');
      root.id = PANEL_ID;
      root.className = 'ext4-wc';
      root.setAttribute('aria-label', '标签词云');
    }

    var html = '';
    html += '<header class="ext4-wc__head">';
    html += '<div><h2 class="ext4-wc__title">标签词云 · 游戏特征一览</h2>';
    html += '<p class="ext4-wc__subtitle"></p></div>';
    html += '<div class="ext4-wc__toolbar"></div>';
    html += '</header>';
    html += '<div class="ext4-wc__legend"></div>';
    html += '<div class="ext4-wc__stage">';
    html += '<svg class="ext4-wc__cloud" id="' + SVG_ID + '" viewBox="0 0 ' + VW + ' ' + VH +
      '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="词云：字号代表词条出现频次"></svg>';
    html += '<div class="ext4-wc__tip" role="status" aria-live="polite"></div>';
    html += '</div>';
    html += '<div class="ext4-wc__detail" hidden></div>';
    html += '<div class="ext4-wc__table-wrap" hidden></div>';
    html += '<footer class="ext4-wc__foot">';
    html += '<p><b>单位说明：</b>频次单位为「款」（含该标签的收录游戏数）；占比 = 该词条游戏数 ÷ 收录总数。' +
      '销量 / 下载量沿用项目统一口径，数值为「万」量级：3200 表示 3200 万份，12000 表示 1.2 亿次。' +
      '字号按频次开方后线性映射（对数刻度），颜色按频次分高 / 中 / 低三档。</p>';
    html += '<p><b>数据来源：</b>game-arcade 内置收录库 <code>window.GAMES</code>（字段 tags / category / sub / ' +
      'developer / platforms），由本页在浏览器内实时统计得出；无外部数据源、无网络请求。</p>';
    html += '</footer>';

    root.innerHTML = html;

    els.subtitle = root.querySelector('.ext4-wc__subtitle');
    els.toolbar = root.querySelector('.ext4-wc__toolbar');
    els.legend = root.querySelector('.ext4-wc__legend');
    els.stage = root.querySelector('.ext4-wc__stage');
    els.svg = root.querySelector('#' + SVG_ID);
    els.tip = root.querySelector('.ext4-wc__tip');
    els.detail = root.querySelector('.ext4-wc__detail');
    els.tableWrap = root.querySelector('.ext4-wc__table-wrap');

    /* 维度切换按钮 */
    var bar = '';
    for (var i = 0; i < DIMS.length; i++) {
      bar += '<button type="button" class="ext4-wc__btn' +
        (DIMS[i].key === state.dim ? ' is-active' : '') +
        '" data-ext4-dim="' + DIMS[i].key + '">' + esc(DIMS[i].label) + '</button>';
    }
    bar += '<span class="ext4-wc__toolbar-spacer"></span>';
    bar += '<button type="button" class="ext4-wc__btn" data-ext4-table="1">数据表</button>';
    els.toolbar.innerHTML = bar;

    bindEvents();
  }

  function bindEvents() {
    if (root.__ext4Bound) return;
    root.__ext4Bound = true;

    els.toolbar.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-ext4-dim]') : null;
      if (btn) {
        setDim(btn.getAttribute('data-ext4-dim'));
        return;
      }
      var tbtn = ev.target && ev.target.closest ? ev.target.closest('[data-ext4-table]') : null;
      if (tbtn) {
        state.tableOpen = !state.tableOpen;
        tbtn.classList.toggle('is-active', state.tableOpen);
        renderTable();
      }
    }, false);

    els.svg.addEventListener('mouseover', function (ev) {
      var t = ev.target;
      if (t && t.classList && t.classList.contains('ext4-wc__word')) showTip(t, ev);
    }, false);

    els.svg.addEventListener('mousemove', function (ev) {
      var t = ev.target;
      if (t && t.classList && t.classList.contains('ext4-wc__word')) showTip(t, ev);
    }, false);

    els.svg.addEventListener('mouseout', function (ev) {
      var t = ev.target;
      if (t && t.classList && t.classList.contains('ext4-wc__word')) hideTip();
    }, false);

    els.svg.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t && t.classList && t.classList.contains('ext4-wc__word') && t.__item) {
        selectTerm(t.__item.t);
      } else {
        state.selected = null;
        applySelection();
        renderDetail();
      }
    }, false);

    els.svg.addEventListener('keydown', function (ev) {
      var t = ev.target;
      if (!t || !t.classList || !t.classList.contains('ext4-wc__word')) return;
      if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
        ev.preventDefault();
        if (t.__item) selectTerm(t.__item.t);
      }
    }, false);

    els.stage.addEventListener('mouseleave', hideTip, false);
  }

  /* ------------------------------------------------------------------ *
   * 初始化
   * ------------------------------------------------------------------ */

  function init() {
    injectStyle();
    build();

    if (!root.parentNode) {
      (document.body || document.documentElement).appendChild(root);
    }

    refresh();

    /* 数据可能异步到达（data/games.js 由主页面加载） */
    if (!state.games.length) {
      var tries = 0;
      (function waitData() {
        var games = getGames();
        if (games.length) { refresh(); return; }
        tries++;
        if (tries <= 12) setTimeout(waitData, 300);
      })();
    }
  }

  var api = {
    init: init,
    refresh: refresh,
    setDim: setDim,
    getTerms: function () { return state.terms.slice(); },
    getState: function () { return { dim: state.dim, selected: state.selected }; },
    fmtNum: fmtNum,
    fmtInt: fmtInt,
    destroy: function () {
      if (root && root.parentNode) root.parentNode.removeChild(root);
      root = null;
      els = {};
    }
  };

  global.EXT_FEATURES = global.EXT_FEATURES || {};
  global.EXT_FEATURES[MODULE] = api;
  global.EXT_FMT_NUM = global.EXT_FMT_NUM || fmtNum;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(window);
