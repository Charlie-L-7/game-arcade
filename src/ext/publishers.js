/*
 * ext/publishers.js —— 「厂商排行榜」模块
 *
 * 功能：
 *  1. 统计全库中「开发商」与「发行商」的收录数量、合计销量、合计下载量。
 *  2. 提供可切换的 Top 15 榜单（开发商 / 发行商），带条形进度条，
 *     并可在「销量 / 下载量 / 收录数」三种口径之间切换排序与条长。
 *  3. 点击厂商名即可筛选该厂商的游戏：模块内展开该厂商作品清单，
 *     同时向外派发 CustomEvent('arcade:filter')，供主程序联动筛选。
 *
 * 数据依赖：仅依赖全局 window.GAMES。
 *  字段契约（data/games.js 与 data/shard-*.json 一致）：
 *    id, title, titleEn, category, sub, year, platforms[], developer, publisher,
 *    sales, downloads, rating, reviews, price, isFree, tags[], summary, accent
 *  注意：sales / downloads 均以「万」为基数（sales = 4000 → 4000 万份）。
 *
 * 纯原生 JS，无框架、无外部资源、无网络请求。
 */
(function (global) {
  'use strict';

  var MODULE = 'publishers';
  var ROOT_ID = 'ext-publishers';
  var STYLE_ID = 'ext-publishers-style';
  var TOP_N = 15;

  /* ------------------------------------------------------------------ *
   * 工具函数
   * ------------------------------------------------------------------ */

  /**
   * 中文可读数字格式化（统一工具函数）。
   * 入参 v 以「万」为基数：3200 → "3200 万份"，12000 → "1.2 亿次"。
   *
   * @param {number} v      数值（万为基数）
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
    if (n > 0) return sign + trimZero(n) + ' 万' + unit;
    return '0 ' + unit;
  }

  /** 去掉多余小数位（最多一位小数） */
  function trimZero(n) {
    var r = Math.round(n * 10) / 10;
    return r.toString();
  }

  /** 计数格式化（款 / 部） */
  function fmtCount(n, unit) {
    var v = Number(n);
    if (!isFinite(v) || isNaN(v)) return '—';
    return v.toLocaleString('zh-CN') + ' ' + (unit || '款');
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

  /** 取全局数据（兼容 window.GAMES / window.GAMES.data） */
  function getGames() {
    var g = global.GAMES;
    if (Array.isArray(g)) return g;
    if (g && Array.isArray(g.data)) return g.data;
    if (g && Array.isArray(g.games)) return g.games;
    return [];
  }

  /* ------------------------------------------------------------------ *
   * 聚合统计
   * ------------------------------------------------------------------ */

  var ROLES = {
    developer: { key: 'developer', label: '开发商', unit: '款' },
    publisher: { key: 'publisher', label: '发行商', unit: '款' }
  };

  var METRICS = {
    sales: { key: 'sales', label: '销量', unit: '份', isCount: false },
    downloads: { key: 'downloads', label: '下载量', unit: '次', isCount: false },
    count: { key: 'count', label: '收录数', unit: '款', isCount: true }
  };

  /**
   * 按厂商聚合：收录数量 / 合计销量 / 合计下载量 / 平均评分
   * @param {Array} games
   * @param {string} role 'developer' | 'publisher'
   * @returns {Array} 已按销量降序排列的聚合对象数组
   */
  function aggregate(games, role) {
    var map = Object.create(null);
    for (var i = 0; i < games.length; i++) {
      var g = games[i];
      if (!g) continue;
      var name = g[role];
      if (name == null) continue;
      name = String(name).trim();
      if (!name) continue;
      var rec = map[name];
      if (!rec) {
        rec = map[name] = {
          name: name,
          count: 0,
          sales: 0,
          downloads: 0,
          ratingSum: 0,
          ratingN: 0,
          titles: []
        };
      }
      rec.count += 1;
      rec.sales += toNum(g.sales);
      rec.downloads += toNum(g.downloads);
      if (typeof g.rating === 'number' && isFinite(g.rating)) {
        rec.ratingSum += g.rating;
        rec.ratingN += 1;
      }
      rec.titles.push(g);
    }
    var list = [];
    for (var k in map) {
      if (Object.prototype.hasOwnProperty.call(map, k)) list.push(map[k]);
    }
    list.sort(function (a, b) {
      if (b.sales !== a.sales) return b.sales - a.sales;
      if (b.downloads !== a.downloads) return b.downloads - a.downloads;
      return b.count - a.count;
    });
    return list;
  }

  function toNum(v) {
    var n = Number(v);
    return isFinite(n) && !isNaN(n) ? n : 0;
  }

  /* ------------------------------------------------------------------ *
   * 模块状态
   * ------------------------------------------------------------------ */

  var state = {
    role: 'developer',
    metric: 'sales',
    selected: '',        // 当前选中的厂商名
    data: [],            // 当前角色的聚合结果
    games: []
  };

  var el = {};           // DOM 引用

  /* ------------------------------------------------------------------ *
   * 样式注入（自包含，不依赖外部 CSS）
   * ------------------------------------------------------------------ */

  var CSS = [
    '.ext-pub{margin:0 0 18px;}',
    '.ext-pub-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:12px;}',
    '.ext-pub-title{margin:0;font-size:16px;font-weight:700;letter-spacing:.02em;}',
    '.ext-pub-sub{font-size:12px;color:var(--ext-fg-mute, #737a8c);}',
    '.ext-pub-actions{margin-left:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
    '.ext-pub-group{display:inline-flex;align-items:center;gap:4px;padding:3px;border-radius:999px;',
    'border:1px solid var(--ext-border, #2c3140);background:var(--ext-bg-elev, #21252f);}',
    '.ext-pub-group button{border:none;background:transparent;color:var(--ext-fg-dim, #a3a9bb);',
    'font:inherit;font-size:12.5px;line-height:1.7;padding:3px 12px;border-radius:999px;cursor:pointer;',
    'transition:background .18s ease,color .18s ease;}',
    '.ext-pub-group button:hover{color:var(--ext-fg, #e8ebf2);}',
    '.ext-pub-group button.is-active{background:var(--ext-accent, #4cc9f0);color:#08131a;font-weight:600;}',
    '.ext-pub-list{display:flex;flex-direction:column;gap:9px;margin:0;padding:0;list-style:none;}',
    '.ext-pub-item{position:relative;display:grid;',
    'grid-template-columns:26px minmax(96px,24%) 1fr auto;align-items:center;gap:10px;',
    'padding:6px 8px;border-radius:10px;border:1px solid transparent;',
    'transition:background .18s ease,border-color .18s ease;}',
    '.ext-pub-item:hover{background:var(--ext-bg-hover, #272c38);}',
    '.ext-pub-item.is-selected{border-color:var(--ext-accent, #4cc9f0);',
    'background:color-mix(in srgb, var(--ext-accent, #4cc9f0) 12%, transparent);}',
    '.ext-pub-rank{font-size:12px;font-weight:700;color:var(--ext-fg-mute, #737a8c);',
    'text-align:center;font-variant-numeric:tabular-nums;}',
    '.ext-pub-item:nth-child(1) .ext-pub-rank,',
    '.ext-pub-item:nth-child(2) .ext-pub-rank,',
    '.ext-pub-item:nth-child(3) .ext-pub-rank{color:var(--ext-warn, #ffb454);}',
    '.ext-pub-name{display:block;width:100%;text-align:left;border:none;background:transparent;',
    'font:inherit;font-size:13px;color:var(--ext-fg, #e8ebf2);cursor:pointer;padding:2px 0;',
    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ext-pub-name:hover{color:var(--ext-accent, #4cc9f0);text-decoration:underline;}',
    '.ext-pub-name:focus-visible{outline:none;box-shadow:var(--ext-ring, 0 0 0 2px rgba(76,201,240,.55));',
    'border-radius:4px;}',
    '.ext-pub-track{position:relative;height:12px;border-radius:999px;',
    'background:var(--ext-track, #262b37);overflow:hidden;}',
    '.ext-pub-fill{position:absolute;left:0;top:0;bottom:0;width:0;border-radius:inherit;',
    'background:linear-gradient(90deg,var(--ext-accent,#4cc9f0),var(--ext-accent-2,#7bd389));',
    'transition:width .6s cubic-bezier(.22,.61,.36,1);}',
    '.ext-pub-value{font-size:12.5px;font-weight:600;color:var(--ext-fg, #e8ebf2);white-space:nowrap;',
    'font-variant-numeric:tabular-nums;text-align:right;min-width:88px;}',
    '.ext-pub-meta{grid-column:2 / -1;display:flex;gap:10px;flex-wrap:wrap;',
    'font-size:11.5px;color:var(--ext-fg-mute, #737a8c);margin-top:-4px;}',
    '.ext-pub-meta b{color:var(--ext-fg-dim, #a3a9bb);font-weight:600;}',
    '.ext-pub-detail{margin-top:12px;padding:12px 14px;border-radius:12px;',
    'border:1px solid var(--ext-border-soft, #232734);background:var(--ext-bg-soft, #1a1d26);}',
    '.ext-pub-detail-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;}',
    '.ext-pub-detail-title{margin:0;font-size:14px;font-weight:600;}',
    '.ext-pub-detail-stats{font-size:11.5px;color:var(--ext-fg-mute, #737a8c);}',
    '.ext-pub-clear{margin-left:auto;border:1px solid var(--ext-border, #2c3140);background:transparent;',
    'color:var(--ext-fg-dim, #a3a9bb);font:inherit;font-size:12px;padding:3px 10px;',
    'border-radius:999px;cursor:pointer;}',
    '.ext-pub-clear:hover{color:var(--ext-danger, #ff5c5c);border-color:var(--ext-danger, #ff5c5c);}',
    '.ext-pub-games{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;}',
    '.ext-pub-game{padding:8px 10px;border-radius:9px;border:1px solid var(--ext-border-soft, #232734);',
    'background:var(--ext-bg-elev, #21252f);border-left:3px solid var(--ext-accent, #4cc9f0);cursor:pointer;',
    'text-align:left;font:inherit;color:inherit;width:100%;}',
    '.ext-pub-game:hover{border-color:var(--ext-accent, #4cc9f0);background:var(--ext-bg-hover, #272c38);}',
    '.ext-pub-game:focus-visible{outline:none;box-shadow:var(--ext-ring, 0 0 0 2px rgba(76,201,240,.55));}',
    '.ext-pub-game-title{margin:0;font-size:13px;font-weight:600;color:var(--ext-fg, #e8ebf2);',
    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ext-pub-game-meta{margin:3px 0 0;font-size:11px;color:var(--ext-fg-mute, #737a8c);',
    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.ext-pub-empty{margin:0;padding:18px 8px;text-align:center;font-size:12.5px;',
    'color:var(--ext-fg-mute, #737a8c);border:1px dashed var(--ext-border, #2c3140);border-radius:9px;}',
    '@media (max-width:640px){',
    '.ext-pub-item{grid-template-columns:22px minmax(80px,32%) 1fr;}',
    '.ext-pub-value{grid-column:3;text-align:left;min-width:0;}',
    '.ext-pub-meta{grid-column:2 / -1;}',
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
   * DOM 构建
   * ------------------------------------------------------------------ */

  /** 找到合适的挂载点 */
  function findHost() {
    var candidates = [
      '#ext-modules', '#ext-modules-host', '#ext-host', '.ext-modules',
      'main', '#main', '#app', '#root', '#content'
    ];
    for (var i = 0; i < candidates.length; i++) {
      var n = document.querySelector(candidates[i]);
      if (n) return n;
    }
    return document.body;
  }

  function buildShell() {
    var root = document.createElement('section');
    root.id = ROOT_ID;
    root.className = 'ext-root ext-pub';

    var head = document.createElement('div');
    head.className = 'ext-pub-head';
    head.innerHTML =
      '<h3 class="ext-pub-title">厂商排行榜</h3>' +
      '<span class="ext-pub-sub" id="ext-pub-sub">加载中…</span>';
    var actions = document.createElement('div');
    actions.className = 'ext-pub-actions';
    actions.innerHTML =
      '<div class="ext-pub-group" id="ext-pub-role" role="group" aria-label="厂商类型"></div>' +
      '<div class="ext-pub-group" id="ext-pub-metric" role="group" aria-label="排序口径"></div>';
    head.appendChild(actions);
    root.appendChild(head);

    var body = document.createElement('div');
    body.className = 'ext-pub-body';
    var list = document.createElement('ol');
    list.className = 'ext-pub-list';
    list.id = 'ext-pub-list';
    body.appendChild(list);
    var detail = document.createElement('div');
    detail.className = 'ext-pub-detail ext-hide';
    detail.id = 'ext-pub-detail';
    body.appendChild(detail);
    root.appendChild(body);

    var host = findHost();
    if (host) host.appendChild(root);

    el.root = root;
    el.sub = root.querySelector('#ext-pub-sub');
    el.roleBox = root.querySelector('#ext-pub-role');
    el.metricBox = root.querySelector('#ext-pub-metric');
    el.list = root.querySelector('#ext-pub-list');
    el.detail = root.querySelector('#ext-pub-detail');

    buildGroups();
  }

  function buildGroups() {
    var roleBtns = '';
    Object.keys(ROLES).forEach(function (k) {
      roleBtns += '<button type="button" data-role="' + k + '">' + ROLES[k].label + '</button>';
    });
    el.roleBox.innerHTML = roleBtns;

    var metricBtns = '';
    Object.keys(METRICS).forEach(function (k) {
      metricBtns += '<button type="button" data-metric="' + k + '">' + METRICS[k].label + '</button>';
    });
    el.metricBox.innerHTML = metricBtns;

    el.roleBox.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-role]') : null;
      if (!b) return;
      var role = b.getAttribute('data-role');
      if (!ROLES[role] || role === state.role) return;
      state.role = role;
      state.selected = '';
      recompute();
      render();
    });

    el.metricBox.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-metric]') : null;
      if (!b) return;
      var metric = b.getAttribute('data-metric');
      if (!METRICS[metric] || metric === state.metric) return;
      state.metric = metric;
      render();
    });

    el.list.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.ext-pub-name') : null;
      if (!b) return;
      var name = b.getAttribute('data-name');
      select(name === state.selected ? '' : name);
    });

    el.detail.addEventListener('click', function (e) {
      var clear = e.target.closest ? e.target.closest('.ext-pub-clear') : null;
      if (clear) { select(''); return; }
      var g = e.target.closest ? e.target.closest('.ext-pub-game') : null;
      if (g) {
        var id = g.getAttribute('data-id');
        dispatch('arcade:game-select', { id: id != null ? Number(id) : null });
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * 渲染
   * ------------------------------------------------------------------ */

  function recompute() {
    state.games = getGames();
    state.data = aggregate(state.games, state.role);
  }

  function metricValue(rec) {
    var m = METRICS[state.metric];
    if (!m) return 0;
    return m.isCount ? rec.count : rec[state.metric];
  }

  function metricText(rec) {
    var m = METRICS[state.metric];
    if (!m) return '—';
    if (m.isCount) return fmtCount(rec.count, m.unit);
    return fmtNum(rec[state.metric], m.unit);
  }

  function render() {
    if (!el.list) return;
    syncActiveStates();

    var role = ROLES[state.role];
    var total = state.data.length;
    var games = state.games.length;

    if (el.sub) {
      el.sub.textContent = games
        ? '共收录 ' + fmtCount(games, '款') + '游戏 · ' + total + ' 家' + role.label +
          ' · 按' + METRICS[state.metric].label + '排序'
        : '等待数据加载…';
    }

    if (!state.data.length) {
      el.list.innerHTML = '<li class="ext-pub-empty">' +
        (games ? '暂无' + role.label + '数据' : '数据尚未就绪，稍后自动刷新') + '</li>';
      el.detail.classList.add('ext-hide');
      el.detail.innerHTML = '';
      return;
    }

    var rows = state.data.slice(0, TOP_N);
    var max = 0;
    for (var i = 0; i < rows.length; i++) max = Math.max(max, metricValue(rows[i]));
    if (max <= 0) max = 1;

    var html = '';
    for (var j = 0; j < rows.length; j++) {
      var rec = rows[j];
      var val = metricValue(rec);
      var pct = Math.max(2, Math.round((val / max) * 100));
      var avg = rec.ratingN ? (rec.ratingSum / rec.ratingN).toFixed(1) : '—';
      html += '<li class="ext-pub-item' + (rec.name === state.selected ? ' is-selected' : '') + '">' +
        '<span class="ext-pub-rank">' + (j + 1) + '</span>' +
        '<button type="button" class="ext-pub-name" data-name="' + esc(rec.name) + '" ' +
        'title="点击筛选该' + role.label + '的游戏">' + esc(rec.name) + '</button>' +
        '<span class="ext-pub-track"><span class="ext-pub-fill" style="width:' + pct + '%"></span></span>' +
        '<span class="ext-pub-value">' + metricText(rec) + '</span>' +
        '<span class="ext-pub-meta">' +
        '<span>收录 <b>' + rec.count + '</b> 款</span>' +
        '<span>销量 <b>' + fmtNum(rec.sales, '份') + '</b></span>' +
        '<span>下载 <b>' + fmtNum(rec.downloads, '次') + '</b></span>' +
        '<span>均分 <b>' + avg + '</b></span>' +
        '</span></li>';
    }
    el.list.innerHTML = html;

    renderDetail();
  }

  function syncActiveStates() {
    var rb = el.roleBox ? el.roleBox.querySelectorAll('button[data-role]') : [];
    for (var i = 0; i < rb.length; i++) {
      rb[i].classList.toggle('is-active', rb[i].getAttribute('data-role') === state.role);
    }
    var mb = el.metricBox ? el.metricBox.querySelectorAll('button[data-metric]') : [];
    for (var j = 0; j < mb.length; j++) {
      mb[j].classList.toggle('is-active', mb[j].getAttribute('data-metric') === state.metric);
    }
  }

  function renderDetail() {
    if (!el.detail) return;
    if (!state.selected) {
      el.detail.classList.add('ext-hide');
      el.detail.innerHTML = '';
      return;
    }
    var rec = null;
    for (var i = 0; i < state.data.length; i++) {
      if (state.data[i].name === state.selected) { rec = state.data[i]; break; }
    }
    if (!rec) {
      state.selected = '';
      el.detail.classList.add('ext-hide');
      el.detail.innerHTML = '';
      return;
    }

    var role = ROLES[state.role];
    var avg = rec.ratingN ? (rec.ratingSum / rec.ratingN).toFixed(1) : '—';
    var games = rec.titles.slice().sort(function (a, b) {
      return toNum(b.sales) - toNum(a.sales);
    });

    var cards = '';
    for (var j = 0; j < games.length; j++) {
      var g = games[j];
      var accent = g.accent || 'var(--ext-accent,#4cc9f0)';
      var meta = [
        g.category || '—',
        g.year || '—',
        fmtNum(g.sales, '份'),
        '评分 ' + (typeof g.rating === 'number' ? g.rating : '—')
      ].join(' · ');
      cards += '<button type="button" class="ext-pub-game" data-id="' + esc(g.id) + '" ' +
        'style="border-left-color:' + esc(accent) + '" title="' + esc(g.titleEn || g.title) + '">' +
        '<p class="ext-pub-game-title">' + esc(g.title) + '</p>' +
        '<p class="ext-pub-game-meta">' + esc(meta) + '</p></button>';
    }

    el.detail.classList.remove('ext-hide');
    el.detail.innerHTML =
      '<div class="ext-pub-detail-head">' +
      '<h4 class="ext-pub-detail-title">' + esc(rec.name) + '</h4>' +
      '<span class="ext-pub-detail-stats">' +
      '收录 ' + rec.count + ' 款 · 销量 ' + fmtNum(rec.sales, '份') +
      ' · 下载 ' + fmtNum(rec.downloads, '次') + ' · 均分 ' + avg +
      '</span>' +
      '<button type="button" class="ext-pub-clear">清除筛选</button>' +
      '</div>' +
      '<div class="ext-pub-games">' + (cards || '<p class="ext-pub-empty">暂无作品</p>') + '</div>';
  }

  /* ------------------------------------------------------------------ *
   * 交互 / 对外事件
   * ------------------------------------------------------------------ */

  function select(name) {
    state.selected = name || '';
    render();
    var role = ROLES[state.role];
    dispatch('arcade:filter', {
      type: state.role,           // 'developer' | 'publisher'
      role: state.role,
      label: role.label,
      value: state.selected,
      name: state.selected
    });
  }

  /** 派发 CustomEvent，便于主程序联动筛选 */
  function dispatch(name, detail) {
    var ev;
    try {
      ev = new CustomEvent(name, { detail: detail, bubbles: true, cancelable: false });
    } catch (e) {
      if (!document.createEvent) return;
      ev = document.createEvent('CustomEvent');
      ev.initCustomEvent(name, true, false, detail);
    }
    try {
      global.dispatchEvent(ev);
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ *
   * 初始化
   * ------------------------------------------------------------------ */

  var retries = 0;
  function checkData() {
    var games = getGames();
    if (games.length) {
      recompute();
      render();
      return true;
    }
    retries += 1;
    if (retries < 12) setTimeout(checkData, 400);
    else render();
    return false;
  }

  function init() {
    injectStyle();
    if (!el.root) buildShell();
    syncActiveStates();
    if (!checkData()) render();
    // 数据异步到达时兜底刷新
    setTimeout(checkData, 800);
    setTimeout(checkData, 2000);
    setTimeout(checkData, 4000);
  }

  var api = {
    init: init,
    fmtNum: fmtNum,
    fmtCount: fmtCount,
    getRows: function (role, metric, n) {
      var list = aggregate(getGames(), role || state.role);
      var mk = METRICS[metric || state.metric];
      if (mk && !mk.isCount) {
        list.sort(function (a, b) { return b[mk.key] - a[mk.key]; });
      }
      return list.slice(0, n || TOP_N);
    },
    select: select,
    setRole: function (role) {
      if (!ROLES[role]) return;
      state.role = role;
      state.selected = '';
      recompute();
      render();
    },
    setMetric: function (metric) {
      if (!METRICS[metric]) return;
      state.metric = metric;
      render();
    },
    refresh: function () {
      recompute();
      render();
    }
  };

  global.EXT_FEATURES = global.EXT_FEATURES || {};
  global.EXT_FEATURES[MODULE] = api;
  if (!global.EXT_FMT_NUM) global.EXT_FMT_NUM = fmtNum;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : this);
