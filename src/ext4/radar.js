/*
 * ext4/radar.js —— 「分类能力雷达图」模块
 *
 * 功能：
 *   1. 主雷达图：把「销量 / 下载量 / 评分 / 数量 / 均价 / 年份跨度」六个维度
 *      归一化到 0-100%，画出「当前选中分类」的实心轮廓 + 「各分类均值」的
 *      虚线参照轮廓。
 *   2. 小图矩阵：每个分类一张迷你雷达图，直观展示该分类在六维上的轮廓形状，
 *      点击即选中，悬停显示六维原始数值。
 *   3. 数据表视图：所有分类的六维原始数值（可排序、可切换显示）。
 *   4. 数值格式化全部自实现：中文单位（"3200 万份" / "1.2 亿次" / "¥268"）。
 *
 * 数据依赖：仅依赖全局 window.GAMES。
 *   字段契约（与 data/games.js、data/shard-*.json 一致）：
 *     id, title, titleEn, category, sub, year, platforms[], developer, publisher,
 *     sales, downloads, rating, reviews, price, isFree, tags[], summary, accent
 *
 * 单位约定（与项目其它扩展模块一致）：
 *   sales / downloads / reviews 均以「万」为基数，
 *   例如 sales = 4000 表示「4000 万份」，downloads = 12000 表示「1.2 亿次」。
 *   price 单位为元（人民币），isFree = true 时 price 视为 0，不计入均价。
 *
 * 样式：全部写在 src/ext4/ext4.css，类名统一 "ext4-" 前缀；本文件仅负责
 *   在样式表缺失时补一条 <link>，不内联注入 CSS 文本。
 *
 * 自包含：自己创建容器（id 一律 "ext4-" 前缀），不依赖 src/index.html、
 *   src/app.js、src/styles.css 的任何内部结构。
 *
 * 纯原生 JS + SVG，无框架、无图表库、无外部资源、无网络请求。
 */
(function (global) {
  'use strict';

  var MODULE = 'radar';
  var PANEL_ID = 'ext4-radar-panel';
  var CSS_ID = 'ext4-radar-css';

  /* 六个维度的定义：key / 中文名 / 单位 / 原始值格式化 */
  var DIMS = [
    { key: 'sales', label: '销量', unit: '万份', fmt: function (v) { return fmtWan(v, '份'); } },
    { key: 'downloads', label: '下载量', unit: '万次', fmt: function (v) { return fmtWan(v, '次'); } },
    { key: 'rating', label: '评分', unit: '分', fmt: function (v) { return fmtRating(v); } },
    { key: 'count', label: '数量', unit: '款', fmt: function (v) { return fmtCount(v); } },
    { key: 'price', label: '均价', unit: '元', fmt: function (v) { return fmtPrice(v); } },
    { key: 'span', label: '年份跨度', unit: '年', fmt: function (v) { return fmtSpan(v); } }
  ];

  /* 主图几何 */
  var VW = 560, VH = 470, CX = 280, CY = 214, R = 152;
  /* 迷你图几何 */
  var MVW = 130, MVH = 118, MCX = 65, MCY = 56, MR = 40;

  var state = {
    cats: [],          /* 每个分类的聚合结果 */
    max: {},          /* 各维度在所有分类中的最大值（归一化分母） */
    avg: {},          /* 各维度在所有分类中的平均值（参照轮廓） */
    selected: null,   /* 当前选中的分类名 */
    sortKey: 'sales', /* 小图矩阵排序维度 */
    showTable: false
  };

  var root = null;
  var els = {};

  /* ================================================================== *
   * 1. 数值格式化（自实现，不依赖任何库）
   * ================================================================== */

  /** 千分位整数 */
  function fmtInt(v) {
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /** 保留 1 位小数，去掉多余的 .0 */
  function round1(n) {
    var r = Math.round(n * 10) / 10;
    return String(r);
  }

  /**
   * 「万」量级数值 → 中文可读。
   * 3200 → "3200 万份"；12000 → "1.2 亿份"。
   */
  function fmtWan(v, unit) {
    unit = unit || '份';
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    var sign = n < 0 ? '-' : '';
    n = Math.abs(n);
    if (n >= 10000) return sign + round1(n / 10000) + ' 亿' + unit;
    if (n >= 1) return sign + round1(n) + ' 万' + unit;
    return sign + round1(n * 10000) + ' ' + unit;
  }

  /** 评分：一位小数 */
  function fmtRating(v) {
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    return round1(n) + ' 分';
  }

  /** 数量：款 */
  function fmtCount(v) {
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    return fmtInt(n) + ' 款';
  }

  /** 均价：元 */
  function fmtPrice(v) {
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    if (n <= 0) return '无收费款';
    return '¥' + fmtInt(n);
  }

  /** 年份跨度：年 */
  function fmtSpan(v) {
    var n = Number(v);
    if (v == null || !isFinite(n) || isNaN(n)) return '—';
    return fmtInt(n) + ' 年';
  }

  /* ================================================================== *
   * 2. 数据聚合
   * ================================================================== */

  function getGames() {
    var g = global.GAMES;
    return Array.isArray(g) ? g : [];
  }

  /** 按分类聚合六个维度 */
  function computeStats(games) {
    var map = {};
    var i, g, cat;

    for (i = 0; i < games.length; i++) {
      g = games[i];
      if (!g) continue;
      cat = (g.category && String(g.category).trim()) || '未分类';
      if (!map[cat]) {
        map[cat] = {
          name: cat,
          sales: 0,
          downloads: 0,
          ratingSum: 0,
          ratingN: 0,
          count: 0,
          priceSum: 0,
          priceN: 0,
          minYear: null,
          maxYear: null
        };
      }
      var c = map[cat];
      c.count += 1;
      c.sales += num(g.sales);
      c.downloads += num(g.downloads);

      var r = Number(g.rating);
      if (g.rating != null && isFinite(r) && r > 0) { c.ratingSum += r; c.ratingN += 1; }

      if (!g.isFree && g.price != null && isFinite(Number(g.price)) && Number(g.price) > 0) {
        c.priceSum += Number(g.price);
        c.priceN += 1;
      }

      var y = Number(g.year);
      if (g.year != null && isFinite(y) && y > 1900) {
        if (c.minYear === null || y < c.minYear) c.minYear = y;
        if (c.maxYear === null || y > c.maxYear) c.maxYear = y;
      }
    }

    var list = [];
    for (cat in map) {
      if (!Object.prototype.hasOwnProperty.call(map, cat)) continue;
      var m = map[cat];
      list.push({
        name: cat,
        sales: m.sales,
        downloads: m.downloads,
        rating: m.ratingN ? m.ratingSum / m.ratingN : 0,
        count: m.count,
        price: m.priceN ? m.priceSum / m.priceN : 0,
        span: (m.minYear === null) ? 0 : (m.maxYear - m.minYear),
        minYear: m.minYear,
        maxYear: m.maxYear
      });
    }

    list.sort(function (a, b) { return b.sales - a.sales; });

    /* 各维度最大值与各分类均值 */
    var max = {}, sum = {}, k, d;
    for (k = 0; k < DIMS.length; k++) {
      d = DIMS[k].key;
      max[d] = 0;
      sum[d] = 0;
    }
    for (i = 0; i < list.length; i++) {
      for (k = 0; k < DIMS.length; k++) {
        d = DIMS[k].key;
        if (list[i][d] > max[d]) max[d] = list[i][d];
        sum[d] += list[i][d];
      }
    }
    var avg = {};
    for (k = 0; k < DIMS.length; k++) {
      d = DIMS[k].key;
      avg[d] = list.length ? sum[d] / list.length : 0;
      if (max[d] <= 0) max[d] = 1; /* 防止除零 */
    }

    state.cats = list;
    state.max = max;
    state.avg = avg;

    if (!state.selected || !hasCat(state.selected)) {
      state.selected = list.length ? list[0].name : null;
    }
  }

  function num(v) {
    var n = Number(v);
    return isFinite(n) && !isNaN(n) ? n : 0;
  }

  function hasCat(name) {
    for (var i = 0; i < state.cats.length; i++) {
      if (state.cats[i].name === name) return true;
    }
    return false;
  }

  function catByName(name) {
    for (var i = 0; i < state.cats.length; i++) {
      if (state.cats[i].name === name) return state.cats[i];
    }
    return null;
  }

  /** 归一化：0-100（按该维度在所有分类中的最大值） */
  function norm(cat, key) {
    var v = num(cat[key]);
    var m = state.max[key] || 1;
    var p = (v / m) * 100;
    if (p < 0) p = 0;
    if (p > 100) p = 100;
    return p;
  }

  /* ================================================================== *
   * 3. SVG 几何
   * ================================================================== */

  function angle(i) {
    return (-90 + i * (360 / DIMS.length)) * Math.PI / 180;
  }

  function pt(i, radius, cx, cy) {
    var a = angle(i);
    return {
      x: cx + Math.cos(a) * radius,
      y: cy + Math.sin(a) * radius
    };
  }

  function ringPath(radius, cx, cy) {
    var pts = [], i;
    for (i = 0; i < DIMS.length; i++) {
      var p = pt(i, radius, cx, cy);
      pts.push((i === 0 ? 'M' : 'L') + p.x.toFixed(2) + ' ' + p.y.toFixed(2));
    }
    return pts.join(' ') + ' Z';
  }

  function shapePath(cat, cx, cy, radius) {
    var pts = [], i;
    for (i = 0; i < DIMS.length; i++) {
      var p = pt(i, radius * norm(cat, DIMS[i].key) / 100, cx, cy);
      pts.push((i === 0 ? 'M' : 'L') + p.x.toFixed(2) + ' ' + p.y.toFixed(2));
    }
    return pts.join(' ') + ' Z';
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** 主雷达图 SVG 字符串 */
  function mainSvg(cat) {
    var s = '';
    var i, d, p;

    s += '<svg class="ext4-svg" viewBox="0 0 ' + VW + ' ' + VH + '" role="img" ' +
      'aria-label="' + esc(cat ? cat.name + ' 的六维能力雷达图' : '分类能力雷达图') + '">';

    /* 网格：4 圈 */
    var levels = [0.25, 0.5, 0.75, 1];
    for (i = 0; i < levels.length; i++) {
      s += '<path class="ext4-grid-line" d="' + ringPath(R * levels[i], CX, CY) + '"/>';
    }

    /* 轴线 */
    for (i = 0; i < DIMS.length; i++) {
      p = pt(i, R, CX, CY);
      s += '<line class="ext4-axis-line" x1="' + CX + '" y1="' + CY + '" x2="' + p.x.toFixed(2) +
        '" y2="' + p.y.toFixed(2) + '"/>';
    }

    /* 参照轮廓：各分类均值 */
    var avgCat = { name: '各分类均值' };
    for (i = 0; i < DIMS.length; i++) {
      d = DIMS[i].key;
      avgCat[d] = state.avg[d];
    }
    s += '<path class="ext4-shape is-ref" d="' + shapePath(avgCat, CX, CY, R) + '"/>';

    /* 选中分类轮廓 */
    if (cat) {
      s += '<path class="ext4-shape" d="' + shapePath(cat, CX, CY, R) + '"/>';
      for (i = 0; i < DIMS.length; i++) {
        p = pt(i, R * norm(cat, DIMS[i].key) / 100, CX, CY);
        s += '<circle class="ext4-dot" cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) +
          '" r="4" data-ext4-dim="' + i + '"/>';
      }
      /* 均值参照点 */
      for (i = 0; i < DIMS.length; i++) {
        p = pt(i, R * norm(avgCat, DIMS[i].key) / 100, CX, CY);
        s += '<circle class="ext4-dot is-ref" cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) + '" r="3"/>';
      }
    }

    /* 轴标签 */
    for (i = 0; i < DIMS.length; i++) {
      d = DIMS[i];
      p = pt(i, R + 30, CX, CY);
      var a = angle(i);
      var cos = Math.cos(a);
      var anchor = cos > 0.25 ? 'start' : (cos < -0.25 ? 'end' : 'middle');
      var maxTxt = fmtDimMax(d.key);
      s += '<text class="ext4-axis-label" x="' + p.x.toFixed(2) + '" y="' + (p.y - 4).toFixed(2) +
        '" text-anchor="' + anchor + '">' + esc(d.label) + '</text>';
      s += '<text class="ext4-axis-sub" x="' + p.x.toFixed(2) + '" y="' + (p.y + 12).toFixed(2) +
        '" text-anchor="' + anchor + '">上限 ' + esc(maxTxt) + '</text>';
    }

    /* 环形刻度（百分比，标在正上方轴附近） */
    var tickLabels = ['25%', '50%', '75%', '100%'];
    for (i = 0; i < levels.length; i++) {
      var tp = pt(0, R * levels[i], CX, CY);
      s += '<text class="ext4-tick" x="' + (tp.x + 5).toFixed(2) + '" y="' + (tp.y + 3).toFixed(2) +
        '" text-anchor="start">' + tickLabels[i] + '</text>';
    }

    s += '</svg>';
    return s;
  }

  /** 某维度在所有分类中的最大值（显示为量程上限） */
  function fmtDimMax(key) {
    var m = state.max[key];
    for (var i = 0; i < DIMS.length; i++) {
      if (DIMS[i].key === key) return DIMS[i].fmt(m);
    }
    return String(m);
  }

  /** 迷你雷达图 SVG */
  function miniSvg(cat) {
    var s = '';
    var levels = [0.5, 1];
    var i;
    for (i = 0; i < levels.length; i++) {
      s += '<path class="ext4-mini-grid-line" d="' + ringPath(MR * levels[i], MCX, MCY) + '"/>';
    }
    for (i = 0; i < DIMS.length; i++) {
      var p = pt(i, MR, MCX, MCY);
      s += '<line class="ext4-mini-axis-line" x1="' + MCX + '" y1="' + MCY + '" x2="' + p.x.toFixed(2) +
        '" y2="' + p.y.toFixed(2) + '"/>';
    }
    s += '<path class="ext4-mini-shape" d="' + shapePath(cat, MCX, MCY, MR) + '"/>';
    s += '</svg>';
    return s;
  }

  /* ================================================================== *
   * 4. 渲染
   * ================================================================== */

  function renderMain() {
    var cat = catByName(state.selected);
    els.chart.innerHTML = mainSvg(cat);

    var legend = '';
    legend += '<span class="ext4-legend-item"><i class="ext4-legend-swatch"></i>' +
      esc(cat ? cat.name : '（无数据）') + ' 实线轮廓</span>';
    legend += '<span class="ext4-legend-item"><i class="ext4-legend-swatch is-ref"></i>' +
      '各分类均值 虚线参照</span>';
    els.legend.innerHTML = legend;

    /* 维度清单 */
    var dl = '';
    for (var i = 0; i < DIMS.length; i++) {
      var d = DIMS[i];
      dl += '<li><b>' + esc(d.label) + '</b>（' + esc(d.unit) + '）：量程上限 ' +
        esc(fmtDimMax(d.key)) + '</li>';
    }
    els.dims.innerHTML = dl;

    els.read.innerHTML = buildRead(cat);

    els.tableWrap.hidden = !state.showTable;
    els.tableBtn.classList.toggle('is-active', state.showTable);
    els.tableBtn.setAttribute('aria-expanded', state.showTable ? 'true' : 'false');
  }

  function buildRead(cat) {
    if (!cat) return '<strong>暂无可用数据。</strong>';
    var strong = [], weak = [], i, d;
    for (i = 0; i < DIMS.length; i++) {
      d = DIMS[i];
      var p = norm(cat, d.key);
      if (p >= 70) strong.push(d.label + '（' + d.fmt(cat[d.key]) + '）');
      if (p <= 30) weak.push(d.label + '（' + d.fmt(cat[d.key]) + '）');
    }
    var out = '<strong>' + esc(cat.name) + '</strong> 共收录 <strong>' + fmtInt(cat.count) +
      '</strong> 款作品，年份跨度 <strong>' + fmtSpan(cat.span) + '</strong>' +
      (cat.minYear === null ? '' : '（' + cat.minYear + '–' + cat.maxYear + '）') + '。';
    if (strong.length) out += '优势维度：' + esc(strong.join('、')) + '。';
    if (weak.length) out += '相对薄弱：' + esc(weak.join('、')) + '。';
    if (!strong.length && !weak.length) out += '六个维度均处于中位水平。';
    return out;
  }

  function renderMinis() {
    var cats = state.cats.slice();
    var key = state.sortKey;
    cats.sort(function (a, b) {
      var d = b[key] - a[key];
      if (d !== 0) return d;
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    });

    var html = '';
    for (var i = 0; i < cats.length; i++) {
      var c = cats[i];
      var cls = 'ext4-mini' + (c.name === state.selected ? ' is-selected' : '');
      html += '<button type="button" class="' + cls + '" data-ext4-cat="' + esc(c.name) + '" ' +
        'aria-pressed="' + (c.name === state.selected ? 'true' : 'false') + '" ' +
        'title="' + esc(c.name + '：销量 ' + DIMS[0].fmt(c.sales) + '，评分 ' + fmtRating(c.rating)) + '">' +
        '<span class="ext4-mini-title">' + esc(c.name) + '</span>' +
        miniSvg(c) +
        '<span class="ext4-mini-meta">' + esc(fmtWan(c.sales, '份')) + ' · ' +
        esc(fmtRating(c.rating)) + '</span>' +
        '</button>';
    }
    els.minis.innerHTML = html;
  }

  function renderTable() {
    if (!state.showTable) { els.tableWrap.hidden = true; return; }
    var cats = state.cats.slice();
    var key = state.sortKey;
    cats.sort(function (a, b) {
      var d = b[key] - a[key];
      if (d !== 0) return d;
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    });

    var head = '<tr><th scope="col">分类</th>';
    for (var i = 0; i < DIMS.length; i++) {
      head += '<th scope="col">' + esc(DIMS[i].label) + '（' + esc(DIMS[i].unit) + '）</th>';
    }
    head += '</tr>';

    var body = '';
    for (var j = 0; j < cats.length; j++) {
      var c = cats[j];
      var cls = c.name === state.selected ? ' class="is-selected"' : '';
      body += '<tr' + cls + '><td>' + esc(c.name) + '</td>';
      for (var k = 0; k < DIMS.length; k++) {
        body += '<td>' + esc(DIMS[k].fmt(c[DIMS[k].key])) + '</td>';
      }
      body += '</tr>';
    }

    els.table.innerHTML = '<caption>各分类六维原始数值（按当前排序维度排列）</caption>' +
      '<thead>' + head + '</thead><tbody>' + body + '</tbody>';
    els.tableWrap.hidden = false;
  }

  function render() {
    renderMain();
    renderMinis();
    renderTable();
  }

  /* ================================================================== *
   * 5. 提示浮层
   * ================================================================== */

  function showTip(html, x, y) {
    els.tip.innerHTML = html;
    els.tip.classList.add('is-visible');
    var host = els.chart.getBoundingClientRect();
    var tip = els.tip.getBoundingClientRect();
    var left = x + 14;
    var top = y + 12;
    if (left + tip.width > host.width) left = x - tip.width - 14;
    if (left < 0) left = 4;
    if (top + tip.height > host.height) top = host.height - tip.height - 4;
    if (top < 0) top = 4;
    els.tip.style.left = (left + host.left) + 'px';
    els.tip.style.top = (top + host.top) + 'px';
  }

  function hideTip() {
    els.tip.classList.remove('is-visible');
  }

  function tipRows(cat) {
    var html = '<div class="ext4-tip-title">' + esc(cat.name) + '</div>';
    for (var i = 0; i < DIMS.length; i++) {
      html += '<div class="ext4-tip-row"><span>' + esc(DIMS[i].label) + '</span><span>' +
        esc(DIMS[i].fmt(cat[DIMS[i].key])) + '</span></div>';
    }
    return html;
  }

  /* ================================================================== *
   * 6. 挂载与事件
   * ================================================================== */

  function hostContainer() {
    var sel = ['main', '#app', '#root', '.app', '.app-main', '#content', 'body'];
    for (var i = 0; i < sel.length; i++) {
      var el = document.querySelector(sel[i]);
      if (el) return el;
    }
    return document.body;
  }

  /** 样式表若尚未挂载，补一条 <link>（相对根目录） */
  function ensureCss() {
    if (document.getElementById(CSS_ID)) return;
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < links.length; i++) {
      var href = links[i].getAttribute('href') || '';
      if (href.indexOf('ext4/ext4.css') !== -1) {
        links[i].id = CSS_ID;
        return;
      }
    }
    var link = document.createElement('link');
    link.id = CSS_ID;
    link.rel = 'stylesheet';
    link.href = 'src/ext4/ext4.css';
    (document.head || document.documentElement).appendChild(link);
  }

  function mountPanel() {
    var existing = document.getElementById(PANEL_ID);
    if (existing) {
      root = existing;
      return root;
    }
    var el = document.createElement('section');
    el.id = PANEL_ID;
    el.className = 'ext4-root';
    el.setAttribute('data-ext4-radar', '1');
    el.innerHTML = '' +
      '<div class="ext4-head">' +
        '<div>' +
          '<h2 class="ext4-title">分类能力雷达图</h2>' +
          '<p class="ext4-subtitle">销量 / 下载量 / 评分 / 数量 / 均价 / 年份跨度 六维对照 · ' +
            '每条轴按「该维度在所有分类中的最大值」归一化到 0–100%</p>' +
        '</div>' +
        '<div class="ext4-head-tools">' +
          '<label class="ext4-sr" for="ext4-radar-sort">小图排序维度</label>' +
          '<select class="ext4-btn" id="ext4-radar-sort"></select>' +
          '<button type="button" class="ext4-btn" id="ext4-radar-table" aria-expanded="false" ' +
            'aria-controls="ext4-radar-table-wrap">数据表</button>' +
        '</div>' +
      '</div>' +
      '<div class="ext4-body">' +
        '<div class="ext4-main">' +
          '<div class="ext4-chart-box">' +
            '<div data-ext4-chart></div>' +
            '<div class="ext4-tip" data-ext4-tip role="status" aria-live="polite"></div>' +
          '</div>' +
          '<div class="ext4-legend" data-ext4-legend></div>' +
          '<p class="ext4-scale-note">读图说明：环形刻度为该维度自身量程的百分比；' +
            '每条轴下方标注的是该维度在全部分类中的最大值。</p>' +
          '<ul class="ext4-dims" data-ext4-dims></ul>' +
          '<p class="ext4-read" data-ext4-read></p>' +
        '</div>' +
        '<div class="ext4-side">' +
          '<div class="ext4-sub-head"><h3>各分类轮廓</h3>' +
            '<span>点击小图切换主图分类</span></div>' +
          '<div class="ext4-mini-grid" data-ext4-minis></div>' +
        '</div>' +
      '</div>' +
      '<div class="ext4-table-wrap" id="ext4-radar-table-wrap" data-ext4-table-wrap hidden>' +
        '<div class="ext4-table-scroll"><table class="ext4-table" data-ext4-table></table></div>' +
      '</div>' +
      '<p class="ext4-hint">提示：主图实线为所选分类，虚线为全部分类的平均轮廓；' +
        '「年份跨度」指该分类最早与最晚发行年份之差。悬停图形可查看六维原始数值。</p>' +
      '<div class="ext4-foot">' +
        '<p><b>单位说明：</b>销量与下载量以「万」为基数（如 3200 表示 3200 万份、' +
          '12000 表示 1.2 亿次）；评分满分 10 分；数量为收录款数；均价为非免费作品的' +
          '平均定价（元）；年份跨度单位为年。</p>' +
        '<p><b>数据来源：</b>本站收录的官方商店公开销量统计、第三方评测媒体评分与发行商公示信息' +
          '（data/games.js 本地数据集），统计口径为全库累计值，仅供参考。</p>' +
      '</div>';

    var host = hostContainer();
    if (!host) return null;
    host.appendChild(el);
    root = el;
    return el;
  }

  function cacheEls() {
    els.chart = root.querySelector('[data-ext4-chart]');
    els.legend = root.querySelector('[data-ext4-legend]');
    els.dims = root.querySelector('[data-ext4-dims]');
    els.read = root.querySelector('[data-ext4-read]');
    els.minis = root.querySelector('[data-ext4-minis]');
    els.table = root.querySelector('[data-ext4-table]');
    els.tableWrap = root.querySelector('[data-ext4-table-wrap]');
    els.tableBtn = root.querySelector('#ext4-radar-table');
    els.sort = root.querySelector('#ext4-radar-sort');
    els.tip = root.querySelector('[data-ext4-tip]');
  }

  function fillSortOptions() {
    var html = '';
    for (var i = 0; i < DIMS.length; i++) {
      html += '<option value="' + DIMS[i].key + '"' + (DIMS[i].key === state.sortKey ? ' selected' : '') +
        '>' + esc(DIMS[i].label) + '排序</option>';
    }
    els.sort.innerHTML = html;
  }

  function onClick(e) {
    var t = e.target;

    var mini = t.closest ? t.closest('.ext4-mini') : null;
    if (mini) {
      var name = mini.getAttribute('data-ext4-cat');
      if (name) {
        state.selected = name;
        render();
      }
      return;
    }

    if (t.id === 'ext4-radar-table') {
      state.showTable = !state.showTable;
      renderMain();
      renderTable();
      return;
    }
  }

  function onChange(e) {
    if (e.target && e.target.id === 'ext4-radar-sort') {
      state.sortKey = e.target.value || 'sales';
      renderMinis();
      renderTable();
    }
  }

  function onMove(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;

    var dim = t.getAttribute('data-ext4-dim');
    if (dim !== null) {
      var cat = catByName(state.selected);
      if (cat) {
        var d = DIMS[Number(dim)];
        var html = '<div class="ext4-tip-title">' + esc(cat.name) + ' · ' + esc(d.label) + '</div>' +
          '<div class="ext4-tip-row"><span>实际值</span><span>' + esc(d.fmt(cat[d.key])) + '</span></div>' +
          '<div class="ext4-tip-row"><span>占量程</span><span>' + Math.round(norm(cat, d.key)) + '%</span></div>';
        showTip(html, e.clientX, e.clientY);
      }
      return;
    }

    var miniBtn = t.closest ? t.closest('.ext4-mini') : null;
    if (miniBtn) {
      var nm = miniBtn.getAttribute('data-ext4-cat');
      var c2 = catByName(nm);
      if (c2) showTip(tipRows(c2), e.clientX, e.clientY);
      return;
    }

    hideTip();
  }

  function onLeave(e) {
    var t = e.target;
    if (t && t.closest && t.closest('.ext4-mini')) return;
    hideTip();
  }

  /* ================================================================== *
   * 7. 生命周期
   * ================================================================== */

  function refresh() {
    computeStats(getGames());
    render();
  }

  function init() {
    ensureCss();
    if (!mountPanel()) return;
    cacheEls();
    fillSortOptions();
    computeStats(getGames());
    render();

    if (!document.__ext4RadarBound) {
      document.__ext4RadarBound = true;
      root.addEventListener('click', onClick, false);
      root.addEventListener('change', onChange, false);
      root.addEventListener('mousemove', onMove, false);
      root.addEventListener('mouseleave', onLeave, false);
    }

    /* 数据可能异步到达（data/games.js 由主页面加载） */
    var tries = 0;
    (function waitData() {
      if (getGames().length) {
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
    select: function (name) {
      if (hasCat(name)) { state.selected = name; render(); }
    },
    getCategories: function () { return state.cats.slice(); },
    fmtWan: fmtWan
  };

  global.EXT_FEATURES = global.EXT_FEATURES || {};
  global.EXT_FEATURES[MODULE] = api;
  global.EXT4_RADAR = api;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(window);
