/*
 * ext/stats.js —— 「数据洞察面板」模块
 *
 * 功能：
 *  1. 关键指标卡：平均评分、免费游戏占比、销量中位数、收录总量 / 平台组合数。
 *  2. 下载量最高的 10 个「平台组合」分布：环形图（conic-gradient）+ 条形榜（CSS 条）。
 *  3. 每年新增收录数的变化箭头：柱状图 + 同比 ↑/↓ 百分比。
 *  4. 全部结论用一句话短句给出，数字统一走 fmtNum() 中文可读格式。
 *
 * 数据依赖：仅依赖全局 window.GAMES。
 *  字段契约（与 data/shard-*.json 一致）：
 *    id, title, titleEn, category, sub, year, platforms[], developer, publisher,
 *    sales, downloads, rating, reviews, price, isFree, tags[], summary, accent
 *
 * 数值单位约定（重要）：sales / downloads / reviews 等字段均以「万」为基数，
 * 例如 sales = 4000 表示「4000 万份」，downloads = 12000 表示「1.2 亿次」。
 *
 * 纯原生 JS/HTML/CSS，无框架、无外部资源、无网络请求。
 */
(function (global) {
  'use strict';

  var MODULE = 'stats';
  var PANEL_ID = 'ext-stats-panel';
  var STYLE_ID = 'ext-stats-style';
  var TOP_N = 10;

  /* ------------------------------------------------------------------ *
   * 工具函数
   * ------------------------------------------------------------------ */

  /**
   * 中文可读数字格式化（统一工具函数）。
   * 入参 v 视为「万」量级数值。
   * @param {number} v
   * @param {string} [unit] 单位后缀，默认「份」
   * @returns {string} 例：3200 万份 / 1.2 亿次
   */
  function fmtNum(v, unit) {
    unit = unit || '份';
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    var sign = n < 0 ? '-' : '';
    n = Math.abs(n);
    if (n >= 10000) return sign + round1(n / 10000) + ' 亿' + unit;
    if (n >= 0.01) return sign + round1(n) + ' 万' + unit;
    return sign + '0 ' + unit;
  }
  function round1(n) {
    return String(Math.round(n * 10) / 10);
  }

  /** 千分位整数 */
  function fmtInt(v) {
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /** 百分比 */
  function fmtPct(v, digits) {
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    var d = digits == null ? 1 : digits;
    return (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)) + '%';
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

  /** HTML 转义（保留数字符号已在调用处处理） */
  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  /* ------------------------------------------------------------------ *
   * 数据准备
   * ------------------------------------------------------------------ */

  /** 平台规范顺序：把「移动+PC」与「PC+移动」这类顺序不同的组合归一 */
  var PLATFORM_ORDER = ['PC', '主机', '移动', 'VR'];

  function platformRank(p) {
    var i = PLATFORM_ORDER.indexOf(p);
    return i === -1 ? PLATFORM_ORDER.length : i;
  }

  /** 归一化平台组合：排序 + 去重 + 连接符 */
  function normalizePlatforms(list) {
    if (!list || !list.length) return '未知平台';
    var uniq = [];
    for (var i = 0; i < list.length; i++) {
      var p = String(list[i] == null ? '' : list[i]).trim();
      if (p && uniq.indexOf(p) === -1) uniq.push(p);
    }
    if (!uniq.length) return '未知平台';
    uniq.sort(function (a, b) {
      var d = platformRank(a) - platformRank(b);
      return d !== 0 ? d : a.localeCompare(b);
    });
    return uniq.join(' + ');
  }

  function num(v, fallback) {
    if (v === null || v === undefined || v === '') return fallback == null ? null : fallback;
    var n = Number(v);
    if (isNaN(n) || !isFinite(n)) return fallback == null ? null : fallback;
    return n;
  }

  /** 取数据集；window.GAMES 可能尚未就绪 */
  function getGames() {
    var g = global.GAMES;
    if (Array.isArray(g)) return g;
    if (g && Array.isArray(g.games)) return g.games;
    return [];
  }

  /** 计算全部统计指标 */
  function compute(games) {
    var list = Array.isArray(games) ? games : [];
    var n = list.length;

    var ratingSum = 0, ratingCount = 0;
    var freeCount = 0;
    var salesArr = [];
    var comboMap = Object.create(null);   // 组合 -> { downloads, count }
    var yearMap = Object.create(null);    // 年份 -> 数量

    for (var i = 0; i < n; i++) {
      var g = list[i] || {};

      var r = num(g.rating, null);
      if (r != null && r > 0) { ratingSum += r; ratingCount++; }

      if (g.isFree === true) freeCount++;

      var s = num(g.sales, null);
      if (s != null) salesArr.push(s);

      var key = normalizePlatforms(g.platforms);
      if (!comboMap[key]) comboMap[key] = { downloads: 0, count: 0 };
      comboMap[key].downloads += num(g.downloads, 0);
      comboMap[key].count += 1;

      var y = num(g.year, null);
      if (y != null && y > 0) yearMap[y] = (yearMap[y] || 0) + 1;
    }

    var avgRating = ratingCount ? ratingSum / ratingCount : null;

    // 销量中位数
    var medianSales = null;
    if (salesArr.length) {
      salesArr.sort(function (a, b) { return a - b; });
      var mid = Math.floor(salesArr.length / 2);
      medianSales = salesArr.length % 2
        ? salesArr[mid]
        : (salesArr[mid - 1] + salesArr[mid]) / 2;
    }

    // 平台组合榜
    var combos = [];
    for (var ck in comboMap) {
      if (!Object.prototype.hasOwnProperty.call(comboMap, ck)) continue;
      combos.push({ name: ck, downloads: comboMap[ck].downloads, count: comboMap[ck].count });
    }
    combos.sort(function (a, b) {
      if (b.downloads !== a.downloads) return b.downloads - a.downloads;
      return a.name.localeCompare(b.name);
    });
    var topCombos = combos.slice(0, TOP_N);
    var comboTotal = topCombos.reduce(function (s, c) { return s + c.downloads; 0; }, 0);

    // 每年新增
    var years = Object.keys(yearMap).map(Number).sort(function (a, b) { return a - b; });
    var yearRows = years.map(function (y, idx) {
      var count = yearMap[y];
      var prev = idx > 0 ? yearMap[years[idx - 1]] : null;
      var delta = null;
      if (prev != null && prev > 0) delta = ((count - prev) / prev) * 100;
      return { year: y, count: count, prev: prev, delta: delta };
    });

    return {
      total: n,
      avgRating: avgRating,
      ratingCount: ratingCount,
      freeCount: freeCount,
      freePct: n ? (freeCount / n) * 100 : 0,
      medianSales: medianSales,
      salesCount: salesArr.length,
      comboTotal: comboTotal,
      topCombos: topCombos,
      comboCount: combos.length,
      yearRows: yearRows,
      maxYearCount: yearRows.reduce(function (m, r) { return Math.max(m, r.count); }, 0),
      peakYear: yearRows.reduce(function (best, r) {
        if (!best || r.count > best.count) return r;
        return best;
      }, null)
    };
  }

  /* ------------------------------------------------------------------ *
   * 结论短句
   * ------------------------------------------------------------------ */

  function conclusions(s) {
    var out = [];

    if (s.avgRating != null) {
      out.push(s.avgRating >= 8
        ? '平均评分 ' + s.avgRating.toFixed(2) + ' 分，馆藏整体口碑扎实。'
        : '平均评分 ' + s.avgRating.toFixed(2) + ' 分，仍有拉低均分的作品。');
    }
    out.push('免费作品 ' + fmtInt(s.freeCount) + ' 款，占比 ' + fmtPct(s.freePct) + '。');

    if (s.medianSales != null) {
      out.push('销量中位数 ' + fmtNum(s.medianSales, '份') + '，过半作品落在这个量级。');
    }

    if (s.topCombos.length) {
      var top = s.topCombos[0];
      var share = s.comboTotal ? (top.downloads / s.comboTotal) * 100 : 0;
      out.push('「' + top.name + '」以 ' + fmtNum(top.downloads, '次') +
        '下载居首，占头部组合 ' + fmtPct(share) + '。');
    }

    if (s.peakYear) {
      out.push(s.peakYear.year + ' 年收录 ' + fmtInt(s.peakYear.count) +
        ' 款，是收录最密的一年。');
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * 渲染
   * ------------------------------------------------------------------ */

  function kpiCard(label, value, sub, tone) {
    return '<div class="ext-stats-kpi' + (tone ? ' is-' + tone : '') + '">' +
      '<div class="ext-stats-kpi-label">' + esc(label) + '</div>' +
      '<div class="ext-stats-kpi-value ext-num">' + value + '</div>' +
      '<div class="ext-stats-kpi-sub">' + esc(sub) + '</div>' +
      '</div>';
  }

  function renderKPIs(s) {
    var ratingValue = s.avgRating == null ? '—' : s.avgRating.toFixed(2);
    var ratingSub = s.avgRating == null
      ? '暂无评分数据'
      : (s.avgRating >= 8 ? '口碑优秀' : s.avgRating >= 6.5 ? '表现稳健' : '质量待提升');

    var medianValue = s.medianSales == null ? '—' : fmtNum(s.medianSales, '份');
    var medianSub = s.medianSales == null ? '暂无销量数据' : '基于 ' + fmtInt(s.salesCount) + ' 款样本';

    return '<div class="ext-stats-kpis">' +
      kpiCard('平均评分', ratingValue, ratingSub, 'accent') +
      kpiCard('免费游戏占比', fmtPct(s.freePct),
        fmtInt(s.freeCount) + ' / ' + fmtInt(s.total) + ' 款免费',
        s.freePct >= 30 ? 'good' : 'warn') +
      kpiCard('销量中位数', medianValue, medianSub, 'accent2') +
      kpiCard('收录总量', fmtInt(s.total),
        s.comboCount + ' 种平台组合', 'plain') +
      '</div>';
  }

  function renderComboChart(s) {
    if (!s.topCombos.length) {
      return '<div class="ext-empty">暂无平台组合数据</div>';
    }

    // 环形图：conic-gradient 分段
    var palette = ['#4cc9f0', '#7bd389', '#ffb454', '#ff5c5c', '#b07cff',
      '#4cc9f0', '#7bd389', '#ffb454', '#ff5c5c', '#b07cff'];
    var stops = [];
    var acc = 0;
    for (var i = 0; i < s.topCombos.length; i++) {
      var c = s.topCombos[i];
      var from = s.comboTotal ? (acc / s.comboTotal) * 100 : 0;
      acc += c.downloads;
      var to = s.comboTotal ? (acc / s.comboTotal) * 100 : 0;
      stops.push(palette[i % palette.length] + ' ' + from.toFixed(2) + '% ' + to.toFixed(2) + '%');
    }
    var gradient = stops.length ? 'conic-gradient(' + stops.join(',') + ')' : 'none';

    var ring = '<div class="ext-stats-ring" style="background:' + gradient + '">' +
      '<div class="ext-stats-ring-hole">' +
      '<div class="ext-stats-ring-num ext-num">' + fmtNum(s.comboTotal, '次') + '</div>' +
      '<div class="ext-stats-ring-cap">头部组合总下载</div>' +
      '</div></div>';

    // 条形榜
    var max = s.topCombos[0].downloads || 1;
    var rows = '';
    for (var j = 0; j < s.topCombos.length; j++) {
      var t = s.topCombos[j];
      var pct = s.comboTotal ? (t.downloads / s.comboTotal) * 100 : 0;
      var w = max ? (t.downloads / max) * 100 : 0;
      rows += '<div class="ext-bar-row" title="' + esc(t.name) + '：' + fmtNum(t.downloads, '次') + '">' +
        '<div class="ext-bar-label ext-muted">' + esc(t.name) + '</div>' +
        '<div class="ext-bar-track"><div class="ext-bar-fill" data-ext-stats-w="' +
        w.toFixed(2) + '"></div></div>' +
        '<div class="ext-bar-value">' + fmtNum(t.downloads, '次') +
        ' <span class="ext-stats-share">' + fmtPct(pct) + '</span></div>' +
        '</div>';
    }

    var legend = '';
    for (var k = 0; k < s.topCombos.length; k++) {
      var lg = s.topCombos[k];
      var lp = s.comboTotal ? (lg.downloads / s.comboTotal) * 100 : 0;
      legend += '<span class="ext-stats-legend-item">' +
        '<i class="ext-stats-dot" style="background:' + palette[k % palette.length] + '"></i>' +
        esc(lg.name) + ' <b class="ext-num">' + fmtPct(lp) + '</b></span>';
    }

    return '<div class="ext-stats-combo">' +
      '<div class="ext-stats-ring-wrap">' + ring +
      '<div class="ext-stats-legend">' + legend + '</div></div>' +
      '<div class="ext-bar-list ext-stats-bars">' + rows + '</div>' +
      '</div>';
  }

  function renderYearChart(s) {
    if (!s.yearRows.length) {
      return '<div class="ext-empty">暂无年份数据</div>';
    }
    var max = s.maxYearCount || 1;
    var cols = '';
    for (var i = 0; i < s.yearRows.length; i++) {
      var r = s.yearRows[i];
      var h = Math.max(3, (r.count / max) * 100);

      var arrow = '<span class="ext-stats-arrow">—</span>';
      var arrowCls = 'is-flat';
      if (r.delta != null) {
        if (r.delta > 0.5) { arrow = '▲ ' + fmtPct(Math.abs(r.delta), 0); arrowCls = 'is-up'; }
        else if (r.delta < -0.5) { arrow = '▼ ' + fmtPct(Math.abs(r.delta), 0); arrowCls = 'is-down'; }
        else { arrow = '▬ 持平'; arrowCls = 'is-flat'; }
      }

      cols += '<div class="ext-stats-year-col" title="' + r.year + ' 年：' + r.count + ' 款">' +
        '<div class="ext-stats-year-arrow ' + arrowCls + '">' + arrow + '</div>' +
        '<div class="ext-stats-year-count ext-num">' + fmtInt(r.count) + '</div>' +
        '<div class="ext-stats-year-track">' +
        '<div class="ext-stats-year-bar" data-ext-stats-h="' + h.toFixed(2) + '"></div>' +
        '</div>' +
        '<div class="ext-stats-year-label ext-mono">' + r.year + '</div>' +
        '</div>';
    }
    return '<div class="ext-stats-years">' + cols + '</div>';
  }

  function renderPanel(s) {
    var lines = conclusions(s);
    var li = '';
    for (var i = 0; i < lines.length; i++) {
      li += '<li class="ext-stats-line">' + esc(lines[i]) + '</li>';
    }

    return '<div class="ext-section-head">' +
      '<h3 class="ext-section-title">数据洞察</h3>' +
      '<span class="ext-section-sub">基于 ' + fmtInt(s.total) + ' 款收录游戏的实时统计</span>' +
      '</div>' +
      renderKPIs(s) +
      '<div class="ext-stats-subhead">下载量最高的 ' + TOP_N + ' 个平台组合</div>' +
      renderComboChart(s) +
      '<div class="ext-stats-subhead">每年新增收录数与同比变化</div>' +
      renderYearChart(s) +
      '<div class="ext-stats-concl">' +
      '<div class="ext-stats-concl-title">结论</div>' +
      '<ul class="ext-stats-concl-list">' + li + '</ul>' +
      '</div>';
  }

  /* ------------------------------------------------------------------ *
   * 挂载
   * ------------------------------------------------------------------ */

  /** 找一个合适的宿主容器；找不到就挂到 body */
  function panelHost() {
    var candidates = [
      '[data-ext-host]', '#ext-main', '#ext-root', '#app-main',
      '#main', 'main', '#app', '#root', '#content', '.container', 'body'
    ];
    for (var i = 0; i < candidates.length; i++) {
      var host = document.querySelector(candidates[i]);
      if (host) return host;
    }
    return document.body;
  }

  function ensurePanel() {
    var panel = document.getElementById(PANEL_ID);
    if (panel && panel.isConnected) return panel;

    var host = panelHost();
    if (!host) return null;

    panel = document.createElement('section');
    panel.id = PANEL_ID;
    panel.className = 'ext-root ext-section ext-stats-panel';
    panel.setAttribute('data-ext-stats-panel', '1');

    // 插在宿主末尾，视觉上作为一块独立面板
    host.appendChild(panel);
    return panel;
  }

  /** 条形图/柱状图入场动画（下一帧设置实际尺寸） */
  function animateBars(panel) {
    if (!panel) return;
    var fills = panel.querySelectorAll('[data-ext-stats-w]');
    for (var i = 0; i < fills.length; i++) {
      (function (f) {
        var w = f.getAttribute('data-ext-stats-w');
        f.classList.add('is-animate');
        f.style.width = '0%';
        global.requestAnimationFrame(function () {
          global.requestAnimationFrame(function () {
            f.classList.remove('is-animate');
            f.style.width = w + '%';
          });
        });
      })(fills[i]);
    }
    var bars = panel.querySelectorAll('[data-ext-stats-h]');
    for (var j = 0; j < bars.length; j++) {
      (function (b) {
        var h = b.getAttribute('data-ext-stats-h');
        b.classList.add('is-animate');
        b.style.height = '0%';
        global.requestAnimationFrame(function () {
          global.requestAnimationFrame(function () {
            b.classList.remove('is-animate');
            b.style.height = h + '%';
          });
        });
      })(bars[j]);
    }
  }

  function render() {
    var panel = ensurePanel();
    if (!panel) return null;
    var s = compute(getGames());
    panel.innerHTML = renderPanel(s);
    animateBars(panel);
    return s;
  }

  /* ------------------------------------------------------------------ *
   * 样式注入（自包含）
   * ------------------------------------------------------------------ */

  var CSS = [
    '.ext-stats-panel{margin:0 0 var(--ext-gap,14px);}',
    '.ext-stats-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));',
    'gap:10px;margin-bottom:16px;}',
    '.ext-stats-kpi{background:var(--ext-bg-elev,#21252f);border:1px solid var(--ext-border-soft,#232734);',
    'border-radius:var(--ext-radius-sm,9px);padding:12px 14px;min-width:0;}',
    '.ext-stats-kpi.is-accent{border-left:3px solid var(--ext-accent,#4cc9f0);}',
    '.ext-stats-kpi.is-accent2{border-left:3px solid var(--ext-accent-2,#7bd389);}',
    '.ext-stats-kpi.is-good{border-left:3px solid var(--ext-accent-2,#7bd389);}',
    '.ext-stats-kpi.is-warn{border-left:3px solid var(--ext-warn,#ffb454);}',
    '.ext-stats-kpi.is-plain{border-left:3px solid var(--ext-border,#2c3140);}',
    '.ext-stats-kpi-label{font-size:12px;color:var(--ext-fg-mute,#737a8c);margin-bottom:4px;}',
    '.ext-stats-kpi-value{font-size:22px;font-weight:700;line-height:1.2;',
    'color:var(--ext-fg,#e8ebf2);word-break:break-all;}',
    '.ext-stats-kpi-sub{font-size:11.5px;color:var(--ext-fg-mute,#737a8c);margin-top:4px;}',

    '.ext-stats-subhead{font-size:13px;font-weight:600;color:var(--ext-fg-dim,#a3a9bb);',
    'margin:18px 0 10px;padding-bottom:6px;border-bottom:1px dashed var(--ext-border-soft,#232734);}',

    '.ext-stats-combo{display:grid;grid-template-columns:minmax(180px,240px) 1fr;',
    'gap:18px;align-items:start;}',
    '.ext-stats-ring-wrap{display:flex;flex-direction:column;align-items:center;gap:12px;}',
    '.ext-stats-ring{width:150px;height:150px;border-radius:50%;position:relative;',
    'box-shadow:var(--ext-shadow-soft,0 2px 10px rgba(0,0,0,.28));}',
    '.ext-stats-ring-hole{position:absolute;inset:26px;border-radius:50%;',
    'background:var(--ext-bg-soft,#1a1d26);display:flex;flex-direction:column;',
    'align-items:center;justify-content:center;text-align:center;padding:4px;}',
    '.ext-stats-ring-num{font-size:15px;font-weight:700;color:var(--ext-fg,#e8ebf2);}',
    '.ext-stats-ring-cap{font-size:10.5px;color:var(--ext-fg-mute,#737a8c);margin-top:2px;}',
    '.ext-stats-legend{display:flex;flex-wrap:wrap;gap:4px 10px;justify-content:center;}',
    '.ext-stats-legend-item{font-size:11px;color:var(--ext-fg-mute,#737a8c);',
    'display:inline-flex;align-items:center;gap:4px;}',
    '.ext-stats-legend-item b{color:var(--ext-fg-dim,#a3a9bb);font-weight:600;}',
    '.ext-stats-dot{width:8px;height:8px;border-radius:2px;display:inline-block;flex:none;}',
    '.ext-stats-bars{gap:7px;}',
    '.ext-stats-share{color:var(--ext-fg-mute,#737a8c);font-weight:500;margin-left:2px;}',

    '.ext-stats-years{display:flex;align-items:flex-end;gap:6px;overflow-x:auto;',
    'padding-bottom:4px;min-height:150px;}',
    '.ext-stats-year-col{flex:1 0 46px;display:flex;flex-direction:column;align-items:center;gap:4px;}',
    '.ext-stats-year-arrow{font-size:10px;font-weight:600;white-space:nowrap;height:13px;}',
    '.ext-stats-year-arrow.is-up{color:var(--ext-accent-2,#7bd389);}',
    '.ext-stats-year-arrow.is-down{color:var(--ext-danger,#ff5c5c);}',
    '.ext-stats-year-arrow.is-flat{color:var(--ext-fg-mute,#737a8c);}',
    '.ext-stats-year-count{font-size:11.5px;color:var(--ext-fg-dim,#a3a9bb);}',
    '.ext-stats-year-track{width:100%;height:96px;display:flex;align-items:flex-end;',
    'background:var(--ext-track,#262b37);border-radius:5px 5px 3px 3px;overflow:hidden;}',
    '.ext-stats-year-bar{width:100%;height:0;border-radius:5px 5px 3px 3px;',
    'background:linear-gradient(180deg,var(--ext-accent-2,#7bd389),var(--ext-accent,#4cc9f0));',
    'transition:height .6s cubic-bezier(.22,.61,.36,1);}',
    '.ext-stats-year-label{font-size:10.5px;color:var(--ext-fg-mute,#737a8c);margin-top:2px;}',

    '.ext-stats-concl{margin-top:16px;padding:12px 14px;border-radius:var(--ext-radius-sm,9px);',
    'background:var(--ext-bg-elev,#21252f);border-left:3px solid var(--ext-accent,#4cc9f0);}',
    '.ext-stats-concl-title{font-size:12px;font-weight:700;color:var(--ext-fg-dim,#a3a9bb);',
    'letter-spacing:.06em;margin-bottom:6px;}',
    '.ext-stats-concl-list{margin:0;padding-left:18px;}',
    '.ext-stats-line{font-size:13px;color:var(--ext-fg-dim,#a3a9bb);line-height:1.75;}',
    '.ext-stats-line::marker{color:var(--ext-accent,#4cc9f0);}',

    '@media (max-width:760px){',
    '.ext-stats-combo{grid-template-columns:1fr;}',
    '.ext-stats-year-col{flex:1 0 38px;}',
    '}'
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

  function init() {
    injectStyle();
    render();
    // window.GAMES 可能异步到达，补渲染几次
    var timers = [200, 600, 1200, 2400];
    for (var i = 0; i < timers.length; i++) {
      global.setTimeout(function () {
        if (getGames().length) render();
      }, timers[i]);
    }
  }

  var api = {
    init: init,
    render: render,
    compute: compute,
    getStats: function () { return compute(getGames()); },
    fmtNum: fmtNum,
    fmtInt: fmtInt,
    fmtPct: fmtPct,
    normalizePlatforms: normalizePlatforms
  };

  global.EXT_FEATURES = global.EXT_FEATURES || {};
  global.EXT_FEATURES[MODULE] = api;
  global.EXT_FMT_NUM = global.EXT_FMT_NUM || fmtNum;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : this);
