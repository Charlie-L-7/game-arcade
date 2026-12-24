/*
 * ext/trend.js —— 「年度趋势图」模块
 *
 * 功能：
 *  1. 按 2015-2026 每年统计：收录数量 / 总销量 / 总下载量 / 平均评分。
 *  2. 用纯 SVG 画「柱状 + 折线」组合图：
 *       - 柱状（主轴，左）：当前选中的统计量（收录数量 / 总销量 / 总下载量）
 *       - 折线（次轴，右，0-10）：平均评分
 *  3. 点击柱子 / 折线点 / 年份刻度即可选中该年份，联动筛选：
 *       把该年份的游戏在主列表中滚动到视野并高亮，其余游戏卡片淡出。
 *     同时派发 window 上的 'ext-trend:select-year' 事件，主程序可另行监听。
 *
 * 数据依赖：仅依赖全局 window.GAMES。
 *  字段契约（与 data/games.js、data/shard-*.json 一致）：
 *    id, title, titleEn, category, sub, year, platforms, developer, publisher,
 *    sales, downloads, rating, reviews, price, isFree, tags, summary, accent
 *  数值单位说明：sales / downloads 均为「万」量级（sales=4000 -> 4000 万份；
 *  downloads=12000 -> 1.2 亿次），沿用本项目统一口径。
 *
 * 自包含：自己创建容器（id 以 ext- 开头）、自己注入样式，
 *  不依赖 src/index.html / src/app.js / src/styles.css 的任何内部结构。
 *
 * 纯原生 JS，无框架、无外部资源、无网络请求。
 */
(function (global) {
  'use strict';

  var MODULE = 'trend';
  var PANEL_ID = 'ext-trend-panel';
  var STYLE_ID = 'ext-trend-style';

  var YEAR_MIN = 2015;
  var YEAR_MAX = 2026;

  /* 图表几何 */
  var VW = 960;          /* viewBox 宽 */
  var VH = 340;          /* viewBox 高 */
  var PL = 52;           /* 左边距：主轴 */
  var PR = 52;           /* 右边距：次轴 */
  var PT = 18;           /* 上边距 */
  var PB = 44;           /* 下边距：年份刻度 */
  var RATING_MAX = 10;   /* 评分轴上限 */

  var METRICS = {
    count:    { key: 'count',    label: '收录数量', unit: '款', axis: '款' },
    sales:    { key: 'sales',    label: '总销量',   unit: '份', axis: '万份' },
    downloads:{ key: 'downloads',label: '总下载量', unit: '次', axis: '万次' }
  };

  var state = {
    metric: 'count',
    selectedYear: null,   /* null 表示未选中 */
    stats: [],            /* [{year,count,sales,downloads,rating}] */
    byYear: null         /* year -> {ids:[], games:[]} */
  };

  var mutedEls = [];      /* 记录被淡出的卡片，便于还原 */
  var root = null;        /* 面板根节点 */

  /* ------------------------------------------------------------------ *
   * 工具函数
   * ------------------------------------------------------------------ */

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
    return sign + trimZero(n) + ' ' + unit;
  }

  /** 去掉多余小数位（最多保留 1 位） */
  function trimZero(n) {
    var s = (Math.round(n * 10) / 10).toString();
    return s;
  }

  /** 坐标轴用的紧凑写法：3200 -> "3200万"，12000 -> "1.2亿" */
  function fmtAxis(v) {
    var n = Number(v);
    if (!isFinite(n) || isNaN(n)) return '0';
    if (n >= 10000) return trimZero(n / 10000) + '亿';
    if (n >= 1000) return String(Math.round(n));
    return trimZero(n);
  }

  /** HTML 转义 */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ------------------------------------------------------------------ *
   * 数据统计
   * ------------------------------------------------------------------ */

  function getGames() {
    var g = global.GAMES;
    if (Array.isArray(g)) return g;
    if (g && Array.isArray(g.games)) return g.games;
    return [];
  }

  /** 逐年聚合；数据缺失的年份补 0，保证 2015-2026 每年都有 */
  function computeStats(games) {
    var map = Object.create(null);
    for (var y = YEAR_MIN; y <= YEAR_MAX; y++) {
      map[y] = { year: y, count: 0, sales: 0, downloads: 0, ratingSum: 0, rated: 0, games: [] };
    }
    games.forEach(function (g) {
      if (!g) return;
      var y = Number(g.year);
      if (!isFinite(y) || y < YEAR_MIN || y > YEAR_MAX) return;
      var bucket = map[y];
      if (!bucket) return;
      bucket.count += 1;
      bucket.sales += Number(g.sales) || 0;
      bucket.downloads += Number(g.downloads) || 0;
      var r = Number(g.rating);
      if (isFinite(r)) { bucket.ratingSum += r; bucket.rated += 1; }
      bucket.games.push(g);
    });

    var stats = [];
    for (var i = YEAR_MIN; i <= YEAR_MAX; i++) {
      var b = map[i];
      stats.push({
        year: b.year,
        count: b.count,
        sales: b.sales,
        downloads: b.downloads,
        rating: b.rated ? b.ratingSum / b.rated : 0
      });
    }
    state.stats = stats;

    var byYear = Object.create(null);
    for (var j = 0; j < stats.length; j++) {
      var s = stats[j];
      byYear[s.year] = {
        ids: map[s.year].games.map(function (g) { return String(g.id); }),
        games: map[s.year].games
      };
    }
    state.byYear = byYear;
    return stats;
  }

  /* ------------------------------------------------------------------ *
   * SVG 图表
   * ------------------------------------------------------------------ */

  function chartSVG() {
    var stats = state.stats;
    var metric = METRICS[state.metric] || METRICS.count;
    var n = stats.length;
    var plotW = VW - PL - PR;
    var plotH = VH - PT - PB;
    var slot = plotW / n;

    var maxV = 0;
    stats.forEach(function (s) {
      var v = Number(s[metric.key]) || 0;
      if (v > maxV) maxV = v;
    });
    if (maxV <= 0) maxV = 1;

    function yLeft(v) {
      return PT + (1 - (Number(v) || 0) / maxV) * plotH;
    }
    function yRight(v) {
      var r = Number(v) || 0;
      if (r > RATING_MAX) r = RATING_MAX;
      if (r < 0) r = 0;
      return PT + (1 - r / RATING_MAX) * plotH;
    }
    function cx(i) {
      return PL + slot * i + slot / 2;
    }

    var barW = Math.min(46, slot * 0.52);
    var parts = [];

    parts.push('<svg class="ext-trend-svg" viewBox="0 0 ' + VW + ' ' + VH +
      '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="2015 至 2026 年度趋势组合图">');

    /* 渐变（供 ext.css 的 .ext-trend-area 使用） */
    parts.push('<defs><linearGradient id="extTrendGradient" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--ext-accent)"></stop>' +
      '<stop offset="100%" stop-color="var(--ext-accent)" stop-opacity="0"></stop>' +
      '</linearGradient></defs>');

    /* 网格 + 双轴刻度 */
    var i;
    for (i = 0; i <= 4; i++) {
      var gv = maxV * i / 4;
      var gy = yLeft(gv);
      parts.push('<line class="ext-trend-grid" x1="' + PL + '" y1="' + gy.toFixed(1) +
        '" x2="' + (VW - PR) + '" y2="' + gy.toFixed(1) + '"></line>');
      parts.push('<text class="ext-trend-axis" x="' + (PL - 8) + '" y="' + (gy + 3.5).toFixed(1) +
        '" text-anchor="end">' + esc(fmtAxis(gv)) + '</text>');
    }
    /* 右轴（评分） */
    for (i = 0; i <= 5; i++) {
      var rv = RATING_MAX * i / 5;
      var ry = yRight(rv);
      parts.push('<text class="ext-trend-axis" x="' + (VW - PR + 8) + '" y="' + (ry + 3.5).toFixed(1) +
        '" text-anchor="start">' + (Math.round(rv * 10) / 10) + '</text>');
    }

    /* 评分折线（次轴） */
    var pts = [];
    for (i = 0; i < n; i++) {
      pts.push(cx(i).toFixed(1) + ',' + yRight(stats[i].rating).toFixed(1));
    }
    parts.push('<polyline class="ext-trend-line" points="' + pts.join(' ') + '"></polyline>');

    /* 柱状（主轴） */
    for (i = 0; i < n; i++) {
      var s = stats[i];
      var v = Number(s[metric.key]) || 0;
      var y = yLeft(v);
      var h = Math.max(0, (PT + plotH) - y);
      var x = cx(i) - barW / 2;
      var active = state.selectedYear === s.year;
      var cls = 'ext-trend-bar' + (active ? ' is-active' : '');
      var title = s.year + ' 年 · ' + metric.label + ' ' + fmtNum(v, metric.unit) +
        ' · 平均评分 ' + (Math.round(s.rating * 10) / 10);
      parts.push('<rect class="' + cls + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) +
        '" width="' + barW.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="4" ry="4"' +
        ' data-year="' + s.year + '" tabindex="0" role="button" aria-label="' + esc(title) + '">' +
        '<title>' + esc(title) + '</title></rect>');
    }

    /* 评分折线上的点 */
    for (i = 0; i < n; i++) {
      var st = stats[i];
      var active2 = state.selectedYear === st.year;
      var t2 = st.year + ' 年 · 平均评分 ' + (Math.round(st.rating * 10) / 10);
      parts.push('<circle class="ext-trend-dot' + (active2 ? ' is-active' : '') + '" cx="' +
        cx(i).toFixed(1) + '" cy="' + yRight(st.rating).toFixed(1) + '" r="3.6"' +
        ' data-year="' + st.year + '" tabindex="0" role="button" aria-label="' + esc(t2) + '">' +
        '<title>' + esc(t2) + '</title></circle>');
    }

    /* 年份刻度（可点击） */
    for (i = 0; i < n; i++) {
      var yy = stats[i].year;
      var act3 = state.selectedYear === yy;
      parts.push('<text class="ext-trend-axis ext-trend-year' + (act3 ? ' is-active' : '') +
        '" x="' + cx(i).toFixed(1) + '" y="' + (PT + plotH + 18) + '" text-anchor="middle"' +
        ' data-year="' + yy + '" tabindex="0" role="button" aria-label="筛选 ' + yy + ' 年">' +
        String(yy).slice(2) + '</text>');
    }

    /* 轴标题 */
    parts.push('<text class="ext-trend-axis" x="' + PL + '" y="' + (PT - 6) + '" text-anchor="start">' +
      esc(metric.axis) + '</text>');
    parts.push('<text class="ext-trend-axis" x="' + (VW - PR) + '" y="' + (PT - 6) + '" text-anchor="end">评分</text>');

    parts.push('</svg>');
    return parts.join('');
  }

  /* ------------------------------------------------------------------ *
   * 面板渲染
   * ------------------------------------------------------------------ */

  function metricButtonsHTML() {
    var keys = ['count', 'sales', 'downloads'];
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      var m = METRICS[keys[i]];
      out.push('<button type="button" class="ext-chip ext-chip-is-clickable ext-trend-metric' +
        (state.metric === m.key ? ' is-active' : '') + '" data-ext-trend-metric="' + m.key +
        '" aria-pressed="' + (state.metric === m.key ? 'true' : 'false') + '">' + esc(m.label) + '</button>');
    }
    return out.join('');
  }

  function legendHTML() {
    var m = METRICS[state.metric] || METRICS.count;
    return '' +
      '<span class="ext-trend-legend-item"><span class="ext-trend-legend-swatch"></span>' +
        esc(m.label) + '（左轴）</span>' +
      '<span class="ext-trend-legend-item">' +
        '<span class="ext-trend-legend-swatch ext-trend-legend-line"></span>平均评分（右轴）</span>';
  }

  function summaryHTML() {
    if (state.selectedYear == null) {
      return '<p class="ext-trend-summary ext-muted">点击柱子、折线点或年份，选择某一年度以联动筛选列表。</p>';
    }
    var s = null;
    for (var i = 0; i < state.stats.length; i++) {
      if (state.stats[i].year === state.selectedYear) { s = state.stats[i]; break; }
    }
    if (!s) return '';
    return '' +
      '<p class="ext-trend-summary" data-ext-trend-summary>' +
        '<strong>' + s.year + ' 年</strong>' +
        '<span class="ext-trend-chip">收录 ' + s.count + ' 款</span>' +
        '<span class="ext-trend-chip">销量 ' + esc(fmtNum(s.sales, '份')) + '</span>' +
        '<span class="ext-trend-chip">下载 ' + esc(fmtNum(s.downloads, '次')) + '</span>' +
        '<span class="ext-trend-chip">均分 ' + (Math.round(s.rating * 10) / 10) + '</span>' +
        '<button type="button" class="ext-btn ext-trend-clear" data-ext-trend-clear>清除筛选</button>' +
      '</p>';
  }

  function render() {
    if (!root) return;
    var chartHost = root.querySelector('[data-ext-trend-chart]');
    if (chartHost) chartHost.innerHTML = chartSVG();
    var legendHost = root.querySelector('[data-ext-trend-legend]');
    if (legendHost) legendHost.innerHTML = legendHTML();
    var sumHost = root.querySelector('[data-ext-trend-summary-host]');
    if (sumHost) sumHost.innerHTML = summaryHTML();
    var metricHost = root.querySelector('[data-ext-trend-metrics]');
    if (metricHost) metricHost.innerHTML = metricButtonsHTML();
  }

  /* ------------------------------------------------------------------ *
   * 面板挂载
   * ------------------------------------------------------------------ */

  function hostContainer() {
    var sel = ['main', '#app', '#root', '.app', '.app-main', '.container', '#content', 'body'];
    for (var i = 0; i < sel.length; i++) {
      var el = document.querySelector(sel[i]);
      if (el) return el;
    }
    return document.body;
  }

  function mountPanel() {
    if (document.getElementById(PANEL_ID)) {
      root = document.getElementById(PANEL_ID);
      return root;
    }
    var el = document.createElement('section');
    el.id = PANEL_ID;
    el.className = 'ext-root ext-section ext-trend-panel';
    el.setAttribute('data-ext-trend-panel', '1');
    el.innerHTML = '' +
      '<div class="ext-section-head">' +
        '<h3 class="ext-section-title">年度趋势图</h3>' +
        '<span class="ext-section-sub">2015 - 2026 · 柱状为统计量，折线为平均评分</span>' +
        '<div class="ext-section-actions" data-ext-trend-metrics></div>' +
      '</div>' +
      '<div class="ext-section-body">' +
        '<div data-ext-trend-summary-host></div>' +
        '<div class="ext-trend-wrap ext-scroll-x" data-ext-trend-chart></div>' +
        '<div class="ext-trend-legend" data-ext-trend-legend></div>' +
        '<p class="ext-hint">点击柱子 / 评分点 / 年份可筛选该年度，游戏会在下方列表中自动定位并高亮。</p>' +
      '</div>';

    var host = hostContainer();
    if (!host) return null;
    host.insertBefore(el, host.firstChild);
    root = el;
    return el;
  }

  /* ------------------------------------------------------------------ *
   * 联动筛选：定位并高亮该年的游戏
   * ------------------------------------------------------------------ */

  var CARD_SELECTORS = [
    '[data-game-id]', '[data-gameid]', '[data-game]', '[data-item-id]',
    '.game-card', '.card', '[class*="game-item"]', '[class*="game-card"]', '[class*="card"]'
  ];
  var ID_ATTRS = ['data-game-id', 'data-gameid', 'data-game', 'data-item-id', 'data-id'];

  function isInsidePanel(el) {
    var p = el;
    while (p) {
      if (p.getAttribute && p.getAttribute('data-ext-trend-panel')) return true;
      p = p.parentElement;
    }
    return false;
  }

  function idFromAttrs(el) {
    if (!el || !el.getAttribute) return null;
    for (var i = 0; i < ID_ATTRS.length; i++) {
      var v = el.getAttribute(ID_ATTRS[i]);
      if (v != null && v !== '') return String(v);
    }
    var p = el.parentElement;
    var depth = 0;
    while (p && depth < 3) {
      for (var j = 0; j < ID_ATTRS.length; j++) {
        var av = p.getAttribute(ID_ATTRS[j]);
        if (av != null && av !== '') return String(av);
      }
      p = p.parentElement;
      depth++;
    }
    return null;
  }

  /** 收集页面上的游戏卡片元素 */
  function collectCards() {
    var out = [];
    var seen = [];
    for (var i = 0; i < CARD_SELECTORS.length; i++) {
      var nodes;
      try { nodes = document.querySelectorAll(CARD_SELECTORS[i]); } catch (e) { continue; }
      for (var j = 0; j < nodes.length; j++) {
        var el = nodes[j];
        if (seen.indexOf(el) !== -1) continue;
        seen.push(el);
        if (isInsidePanel(el)) continue;
        out.push(el);
      }
    }
    /* 去掉包含其它候选的大容器，只保留叶子卡片 */
    var leaves = out.filter(function (c) {
      for (var i = 0; i < out.length; i++) {
        if (out[i] !== c && c.contains && c.contains(out[i])) return false;
      }
      return true;
    });
    return leaves;
  }

  /** 还原之前淡出的卡片 */
  function unmute() {
    for (var i = 0; i < mutedEls.length; i++) {
      var el = mutedEls[i];
      if (!el) continue;
      el.classList.remove('ext-trend-muted');
      el.classList.remove('ext-trend-hit');
    }
    mutedEls = [];
  }

  /** 全部游戏标题索引：title / titleEn -> id；另有合法 id 集合 */
  var titleIndex = null;
  var idSet = null;
  var titleIndexSize = -1;

  function allGameTitles() {
    var games = getGames();
    if (!titleIndex || titleIndexSize !== games.length) {
      titleIndex = Object.create(null);
      idSet = Object.create(null);
      games.forEach(function (g) {
        if (!g || g.id == null) return;
        idSet[String(g.id)] = true;
        if (g.title) titleIndex[String(g.title)] = String(g.id);
        if (g.titleEn) titleIndex[String(g.titleEn)] = String(g.id);
      });
      titleIndexSize = games.length;
    }
    return titleIndex;
  }

  /**
   * 判断一个卡片元素属于哪个游戏。
   * 先用 data-* 属性，再退回标题文本匹配；都失败返回 null。
   */
  function resolveGameId(el, titles) {
    var id = idFromAttrs(el);
    if (id != null && idSet && idSet[id]) return id;

    var text = (el.textContent || '').replace(/\s+/g, ' ');
    if (text.length > 600) text = text.slice(0, 600);
    var best = null;
    for (var key in titles) {
      if (!Object.prototype.hasOwnProperty.call(titles, key)) continue;
      if (!key) continue;
      if (text.indexOf(key) !== -1) {
        if (!best || key.length > best.len) best = { len: key.length, id: titles[key] };
      }
    }
    return best ? best.id : null;
  }

  /**
   * 选中年份后：定位并高亮该年份的游戏卡片。
   * 不假设主列表的内部结构 —— 先用 data-* 属性判定 id，
   * 找不到时退回按标题文本匹配。
   */
  function focusYear(year) {
    unmute();
    var info = state.byYear ? state.byYear[year] : null;
    if (!info) return;

    var yearIds = Object.create(null);
    info.ids.forEach(function (id) { yearIds[id] = true; });

    /* 全部游戏标题索引（用于无 data-id 时的文本兜底匹配） */
    var allTitles = allGameTitles();

    var cards = collectCards();
    var matched = [];
    var others = [];

    cards.forEach(function (el) {
      var gid = resolveGameId(el, allTitles);
      if (gid == null) return;              /* 认不出来的卡片不参与联动 */
      if (yearIds[gid]) matched.push(el);
      else others.push(el);
    });

    matched.forEach(function (el) {
      el.classList.add('ext-trend-hit');
      mutedEls.push(el);
    });
    others.forEach(function (el) {
      el.classList.add('ext-trend-muted');
      mutedEls.push(el);
    });

    if (matched.length && matched[0].scrollIntoView) {
      try {
        matched[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        try { matched[0].scrollIntoView(); } catch (e2) { /* ignore */ }
      }
    }

    /* 通知主程序（若需要可自行监听） */
    try {
      global.dispatchEvent(new global.CustomEvent('ext-trend:select-year', {
        detail: { year: year, ids: info.ids.slice(), count: matched.length }
      }));
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ *
   * 交互
   * ------------------------------------------------------------------ */

  function selectYear(year) {
    year = Number(year);
    if (!isFinite(year)) return;
    if (state.selectedYear === year) {
      state.selectedYear = null;
      unmute();
    } else {
      state.selectedYear = year;
      focusYear(year);
    }
    render();
  }

  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;

    var metricBtn = t.closest('[data-ext-trend-metric]');
    if (metricBtn) {
      e.preventDefault();
      var mk = metricBtn.getAttribute('data-ext-trend-metric');
      if (METRICS[mk] && mk !== state.metric) {
        state.metric = mk;
        render();
      }
      return;
    }

    if (t.closest('[data-ext-trend-clear]')) {
      e.preventDefault();
      state.selectedYear = null;
      unmute();
      render();
      return;
    }

    var yearEl = t.closest('[data-year]');
    if (yearEl) {
      e.preventDefault();
      selectYear(yearEl.getAttribute('data-year'));
    }
  }

  function onKeydown(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var yearEl = t.closest('[data-year]');
    if (!yearEl) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      selectYear(yearEl.getAttribute('data-year'));
    }
  }

  /* ------------------------------------------------------------------ *
   * 样式注入（自包含）
   * ------------------------------------------------------------------ */

  var CSS = [
    '.ext-trend-panel{margin:0 0 var(--ext-gap,14px);}',
    '.ext-trend-wrap{width:100%;}',
    '.ext-trend-wrap .ext-trend-svg{min-width:680px;}',
    '.ext-trend-bar{cursor:pointer;fill:color-mix(in srgb,var(--ext-accent) 58%,transparent);',
    'transition:fill .18s ease,opacity .18s ease;}',
    '.ext-trend-bar:hover{fill:var(--ext-accent);}',
    '.ext-trend-bar.is-active{fill:var(--ext-accent);}',
    '.ext-trend-dot{cursor:pointer;}',
    '.ext-trend-dot.is-active{r:5;fill:var(--ext-accent);}',
    '.ext-trend-year{cursor:pointer;}',
    '.ext-trend-year.is-active{fill:var(--ext-accent);font-weight:700;}',
    '.ext-trend-legend-line{width:16px;height:3px;border-radius:2px;',
    'background:var(--ext-accent);}',
    '.ext-trend-summary{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 10px;',
    'font-size:13px;color:var(--ext-fg);}',
    '.ext-trend-summary strong{font-size:14px;}',
    '.ext-trend-chip{padding:1px 9px;border-radius:999px;font-size:12px;',
    'border:1px solid var(--ext-border);background:var(--ext-bg-elev);color:var(--ext-fg-dim);}',
    '.ext-trend-clear{margin-left:auto;}',
    '.ext-trend-metric{font-family:inherit;}',
    /* 联动高亮：作用在主列表的游戏卡片上 */
    '.ext-trend-hit{outline:2px solid var(--ext-accent);outline-offset:2px;',
    'border-radius:var(--ext-radius-sm,9px);box-shadow:0 0 0 4px color-mix(in srgb,var(--ext-accent) 22%,transparent)!important;}',
    '.ext-trend-muted{opacity:.28;filter:grayscale(.65);transition:opacity .25s ease;}'
  ].join('');

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ------------------------------------------------------------------ *
   * 对外 API
   * ------------------------------------------------------------------ */

  function refresh() {
    computeStats(getGames());
    render();
  }

  function init() {
    injectStyle();
    if (!mountPanel()) return;
    computeStats(getGames());
    render();

    if (!document.__extTrendBound) {
      document.__extTrendBound = true;
      root.addEventListener('click', onClick, false);
      root.addEventListener('keydown', onKeydown, false);
    }

    /* 数据可能异步到达（data/games.js 由主页面加载） */
    var tries = 0;
    (function waitData() {
      var games = getGames();
      if (games.length) {
        refresh();
        return;
      }
      tries++;
      if (tries <= 12) setTimeout(waitData, 300);
    })();
  }

  var api = {
    init: init,
    refresh: refresh,
    selectYear: function (year) { selectYear(year); },
    clear: function () { state.selectedYear = null; unmute(); render(); },
    getStats: function () { return state.stats.slice(); },
    fmtNum: fmtNum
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
