/*
 * ext/fav.js —— 「收藏夹」模块
 *
 * 功能：
 *  1. 本地收藏：游戏卡片与详情页均可加/取消星标，localStorage 持久化。
 *  2. 页面顶部与底部各插入一个「我的收藏」区域，显示收藏数量 + 收藏卡片网格，可逐个移除或一键清空。
 *  3. 对已有卡片的 DOM 结构不做任何假设：星标按钮通过事件委托（document 级 click）处理，
 *     并用 MutationObserver 自动发现/补挂星标，不依赖卡片内部的子节点结构。
 *
 * 数据依赖：仅依赖全局 window.GAMES。
 *  字段契约（data/games.js 与 data/shard-*.json 一致）：
 *    id, title, titleEn, category, sub, year, platforms, developer, publisher,
 *    sales, downloads, rating, reviews, price, isFree, tags, summary, accent
 *
 * 纯原生 JS，无框架、无外部资源、无网络请求。
 */
(function (global) {
  'use strict';

  var MODULE = 'fav';
  var LS_KEY = 'arcade:favorites:v1';
  var STAR_BTN_CLASS = 'ext-fav-star';
  var PANEL_ID = 'ext-fav-panel';

  /* ------------------------------------------------------------------ *
   * 工具函数
   * ------------------------------------------------------------------ */

  /**
   * 中文可读数字格式化（统一工具函数）。
   *
   * 注意：本项目数据（data/games.js、data/shard-*.json、data/years/*.json）中的
   * sales / downloads / reviews / totalSales 等数值均以「万」为单位，
   * 例如 sales = 4000 表示「4000 万份」，downloads = 12000 表示「1.2 亿次」。
   * 因此本函数把入参 v 视为「万」量级的数值。
   *
   * @param {number} v     数值（万为基数）
   * @param {string} [unit] 单位后缀，默认「份」。例：3200 万份 / 1.2 亿次
   * @returns {string}
   */
  function fmtNum(v, unit) {
    unit = unit || '份';
    var n = Number(v);
    if (!isFinite(n) || isNaN(n)) return '—';
    var sign = n < 0 ? '-' : '';
    n = Math.abs(n);
    if (n >= 10000) {
      return sign + trimZero(n / 10000) + ' 亿' + unit;
    }
    if (n >= 0.01) {
      return sign + trimZero(n) + ' 万' + unit;
    }
    return sign + '0 ' + unit;
  }
  function trimZero(n) {
    var s = (Math.round(n * 10) / 10).toString();
    return s;
  }

  /** 安全获取 localStorage（隐私模式 / file:// 下可能抛错） */
  function safeStorage() {
    try {
      var ls = global.localStorage;
      if (!ls) return null;
      var t = '__ext_fav_probe__';
      ls.setItem(t, '1');
      ls.removeItem(t);
      return ls;
    } catch (e) {
      return null;
    }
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
   * 状态
   * ------------------------------------------------------------------ */

  var store = safeStorage();
  var favIds = [];          // 有序数组，收藏越靠前越新
  var favSet = Object.create(null);
  var gameIndex = null;     // id -> game
  var titleIndex = null;    // title -> game
  var buttonsById = Object.create(null); // id -> [HTMLElement]

  function loadFavs() {
    favIds = [];
    favSet = Object.create(null);
    if (!store) return;
    try {
      var raw = store.getItem(LS_KEY);
      if (!raw) return;
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return;
      arr.forEach(function (id) {
        var key = String(id);
        if (!favSet[key]) {
          favSet[key] = true;
          favIds.push(key);
        }
      });
    } catch (e) {
      favIds = [];
      favSet = Object.create(null);
    }
  }

  function saveFavs() {
    if (!store) return;
    try {
      store.setItem(LS_KEY, JSON.stringify(favIds));
    } catch (e) { /* 忽略写入失败 */ }
  }

  function isFav(id) {
    return !!favSet[String(id)];
  }

  function addFav(id) {
    var key = String(id);
    if (favSet[key]) return false;
    favSet[key] = true;
    favIds.unshift(key);
    saveFavs();
    return true;
  }

  function removeFav(id) {
    var key = String(id);
    if (!favSet[key]) return false;
    delete favSet[key];
    favIds = favIds.filter(function (x) { return x !== key; });
    saveFavs();
    return true;
  }

  function toggleFav(id) {
    var added = removeFav(id) ? false : addFav(id);
    syncButtons();
    renderPanel();
    return added;
  }

  /* ------------------------------------------------------------------ *
   * window.GAMES 索引
   * ------------------------------------------------------------------ */

  function getGames() {
    var g = global.GAMES;
    if (!g) return [];
    if (Array.isArray(g)) return g;
    if (Array.isArray(g.games)) return g.games;
    if (typeof g === 'object') {
      var out = [];
      for (var k in g) {
        if (Object.prototype.hasOwnProperty.call(g, k)) {
          var v = g[k];
          if (v && typeof v === 'object' && v.title) {
            if (v.id == null) v.id = k;
            out.push(v);
          }
        }
      }
      return out;
    }
    return [];
  }

  function rebuildIndex() {
    var games = getGames();
    gameIndex = Object.create(null);
    titleIndex = Object.create(null);
    games.forEach(function (game) {
      if (!game) return;
      var id = game.id != null ? String(game.id) : null;
      if (id) gameIndex[id] = game;
      if (game.title) titleIndex[String(game.title)] = game;
      if (game.titleEn) titleIndex[String(game.titleEn)] = game;
    });
    return games.length;
  }

  function ensureIndex() {
    var games = getGames();
    if (!gameIndex || !titleIndex) rebuildIndex();
    else if (games.length && Object.keys(gameIndex).length !== games.length) rebuildIndex();
    return games;
  }

  function getGame(id) {
    ensureIndex();
    return gameIndex[String(id)] || null;
  }

  /* ------------------------------------------------------------------ *
   * 识别「某张卡片 / 某个详情页属于哪个游戏」
   * 不假设子节点结构：优先用 data-* 属性，其次 href 路由，最后标题文本匹配。
   * ------------------------------------------------------------------ */

  var ID_ATTRS = ['data-game-id', 'data-gameid', 'data-game', 'data-item-id', 'data-id'];
  var HREF_RE = /(?:game|detail|item)\/([A-Za-z0-9_-]+)/;

  function idFromAttrs(root) {
    var el = root;
    if (!el || !el.getAttribute) return null;
    // 1) 自身
    for (var i = 0; i < ID_ATTRS.length; i++) {
      var v = el.getAttribute(ID_ATTRS[i]);
      if (v != null && v !== '') return v;
    }
    // 2) 内部带 id 属性的元素（取第一个）
    if (el.querySelector) {
      for (var k = 0; k < ID_ATTRS.length; k++) {
        var inner = el.querySelector('[' + ID_ATTRS[k] + ']');
        if (inner) {
          var iv = inner.getAttribute(ID_ATTRS[k]);
          if (iv != null && iv !== '') return iv;
        }
      }
    }
    // 3) 祖先（仅当祖先本身是「卡片/详情」语义时才采纳，避免整张列表被误判成同一款游戏）
    var p = el.parentElement;
    var depth = 0;
    while (p && depth < 4) {
      for (var j = 0; j < ID_ATTRS.length; j++) {
        var av = p.getAttribute(ID_ATTRS[j]);
        if (av != null && av !== '' && looksLikeCard(p)) return av;
      }
      p = p.parentElement;
      depth++;
    }
    return null;
  }

  var CARD_CLASS_RE = /(^|[\s_-])(card|game|tile|item|entry|detail|modal|dialog|panel)([\s_-]|$)/i;

  function looksLikeCard(el) {
    if (!el || !el.getAttribute) return false;
    var hints = [el.id || '', el.getAttribute('class') || ''].join(' ');
    return CARD_CLASS_RE.test(hints);
  }

  function idFromHref(root) {
    if (!root.querySelectorAll) return null;
    var links = root.querySelectorAll('a[href]');
    for (var i = 0; i < links.length && i < 20; i++) {
      var h = links[i].getAttribute('href') || '';
      var m = HREF_RE.exec(h);
      if (m) return m[1];
      var q = /[?&]id=([A-Za-z0-9_-]+)/.exec(h);
      if (q) return q[1];
    }
    return null;
  }

  function idFromTitle(root) {
    if (!root.textContent) return null;
    ensureIndex();
    var text = root.textContent.replace(/\s+/g, ' ');
    if (text.length > 400) text = text.slice(0, 400);
    var best = null;
    for (var key in titleIndex) {
      if (!Object.prototype.hasOwnProperty.call(titleIndex, key)) continue;
      if (!key) continue;
      if (text.indexOf(key) !== -1) {
        if (!best || key.length > best.title.length) best = titleIndex[key];
      }
    }
    return best ? String(best.id) : null;
  }

  function findGameId(root) {
    var id = idFromAttrs(root);
    if (id != null) return id;
    id = idFromHref(root);
    if (id != null) return id;
    return idFromTitle(root);
  }

  /* ------------------------------------------------------------------ *
   * 星标按钮
   * ------------------------------------------------------------------ */

  function ensureButtonRegistry(id) {
    var key = String(id);
    if (!buttonsById[key]) buttonsById[key] = [];
    return buttonsById[key];
  }

  function makeStar(id, extraClass) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = STAR_BTN_CLASS + (extraClass ? ' ' + extraClass : '');
    btn.setAttribute('data-ext-fav-toggle', String(id));
    btn.setAttribute('data-ext-fav-id', String(id));
    btn.setAttribute('aria-pressed', isFav(id) ? 'true' : 'false');
    btn.setAttribute('title', '收藏');
    btn.innerHTML = '<span class="ext-fav-star-glyph" aria-hidden="true">★</span>';
    return btn;
  }

  function registerButton(btn, id) {
    var list = ensureButtonRegistry(id);
    if (list.indexOf(btn) === -1) list.push(btn);
  }

  function syncButtons() {
    for (var id in buttonsById) {
      if (!Object.prototype.hasOwnProperty.call(buttonsById, id)) continue;
      var on = isFav(id);
      var list = buttonsById[id];
      for (var i = 0; i < list.length; i++) {
        var btn = list[i];
        if (!btn || !btn.isConnected) {
          list.splice(i, 1);
          i--;
          continue;
        }
        if (on) btn.classList.add('is-on');
        else btn.classList.remove('is-on');
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.setAttribute('title', on ? '取消收藏' : '收藏');
      }
    }
  }

  /** 把星标挂到宿主任一节点上（不假设其内部结构，追加为子元素并绝对定位） */
  function mountStar(host, id) {
    if (!host || !host.appendChild) return null;
    if (host.getAttribute('data-ext-fav-mounted') === String(id)) return null;
    // 宿主内已有同 id 的星标则跳过
    var existing = host.querySelector ? host.querySelector('[data-ext-fav-toggle="' + cssEscape(String(id)) + '"]') : null;
    if (existing) return existing;

    var btn = makeStar(id);
    // 保证宿主可作为绝对定位的参照
    if (host.style && (!host.style.position)) {
      try {
        var pos = global.getComputedStyle ? global.getComputedStyle(host).position : '';
        if (!pos || pos === 'static') host.style.position = 'relative';
      } catch (e) { host.style.position = 'relative'; }
    }
    host.appendChild(btn);
    host.setAttribute('data-ext-fav-mounted', String(id));
    registerButton(btn, id);
    return btn;
  }

  function cssEscape(s) {
    if (global.CSS && global.CSS.escape) return global.CSS.escape(s);
    return String(s).replace(/["'\\\]]/g, '\\$&');
  }

  /* ------------------------------------------------------------------ *
   * 扫描 DOM：为游戏卡片 / 详情页挂星标
   * ------------------------------------------------------------------ */

  var CARD_SELECTORS = [
    '[data-game-id]', '[data-game]', '[data-item-id]',
    '.game-card', '.card', '[class*="card"]', '[class*="game-item"]', '[class*="game-card"]',
    '[id*="detail"]', '[class*="detail"]', '[role="dialog"]'
  ];

  function collectCandidates(root) {
    var out = [];
    if (!root || !root.querySelectorAll) return out;
    var seen = [];
    function push(el) {
      if (!el || el.nodeType !== 1) return;
      if (seen.indexOf(el) !== -1) return;
      seen.push(el);
      out.push(el);
    }
    for (var i = 0; i < CARD_SELECTORS.length; i++) {
      var nodes;
      try {
        nodes = root.querySelectorAll(CARD_SELECTORS[i]);
      } catch (e) { continue; }
      for (var j = 0; j < nodes.length; j++) push(nodes[j]);
    }
    if (root.matches) {
      for (var k = 0; k < CARD_SELECTORS.length; k++) {
        try {
          if (root.matches(CARD_SELECTORS[k])) push(root);
        } catch (e) { /* ignore */ }
      }
    }
    return out;
  }

  function isInsidePanel(el) {
    var p = el;
    while (p) {
      if (p.getAttribute && p.getAttribute('data-ext-fav-panel')) return true;
      p = p.parentElement;
    }
    return false;
  }

  function scan(root) {
    if (!root) return;
    var candidates = collectCandidates(root);
    // 先解析出带明确 id 属性的候选（可信度高）
    var resolved = [];
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (isInsidePanel(el)) continue;
      var id = idFromAttrs(el);
      if (id != null) resolved.push({ el: el, id: id, trusted: true });
    }
    // 去掉「包含其它可信候选」的容器（列表壳子），只保留叶子卡片
    var trusted = resolved.filter(function (c) {
      for (var i = 0; i < resolved.length; i++) {
        var o = resolved[i];
        if (o === c) continue;
        if (o.el !== c.el && c.el.contains && c.el.contains(o.el)) return false;
      }
      return true;
    });

    trusted.forEach(function (c) {
      mountStar(c.el, c.id);
    });

    // 详情页 / 无 id 属性容器：用标题或 href 兜底
    // 仅处理「看起来是详情容器」的节点（detail/dialog 语义，或文本很短的单体节点），
    // 避免在列表网格容器上按标题误判。
    var loose = candidates.filter(function (el) {
      if (isInsidePanel(el)) return false;
      for (var i = 0; i < trusted.length; i++) {
        if (trusted[i].el === el) return false;
        if (el.contains && el.contains(trusted[i].el)) return false;
      }
      return true;
    });
    for (var m = 0; m < loose.length; m++) {
      var node = loose[m];
      if (node.getAttribute && node.getAttribute('data-ext-fav-mounted')) continue;
      var gid = idFromHref(node);
      if (gid == null) {
        // 标题兜底要求节点是详情语义，且文本长度可控，避免误判到列表容器
        if (!looksLikeDetail(node)) continue;
        gid = idFromTitle(node);
        if (gid == null) continue;
      }
      mountStar(node, gid);
    }
  }

  var DETAIL_RE = /(^|[\s_-])(detail|modal|dialog|drawer|overlay|popup)([\s_-]|$)/i;

  function looksLikeDetail(el) {
    if (!el) return false;
    var hints = [
      el.id || '',
      el.getAttribute ? (el.getAttribute('class') || '') : '',
      el.getAttribute ? (el.getAttribute('role') || '') : ''
    ].join(' ');
    if (DETAIL_RE.test(hints)) return true;
    var text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 120) return false;
    ensureIndex();
    for (var key in titleIndex) {
      if (!Object.prototype.hasOwnProperty.call(titleIndex, key)) continue;
      if (key && text.indexOf(key) !== -1) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ *
   * 「我的收藏」区域
   * ------------------------------------------------------------------ */

  function panelHost() {
    var sel = ['main', '#app', '#root', '.app', '.app-main', '.container', '#content'];
    for (var i = 0; i < sel.length; i++) {
      var el = document.querySelector(sel[i]);
      if (el) return el;
    }
    return document.body;
  }

  function favoritesHTML() {
    if (!favIds.length) {
      return '<p class="ext-fav-empty">还没有收藏的游戏，点击卡片上的 ★ 即可加入。</p>';
    }
    var html = ['<div class="ext-fav-grid">'];
    favIds.forEach(function (id) {
      var g = getGame(id);
      var title = g && g.title ? g.title : '游戏 #' + esc(id);
      var accent = g && g.accent ? g.accent : '#6c7a89';
      var meta = [];
      if (g) {
        if (g.category) meta.push(esc(g.category));
        if (g.year) meta.push(esc(g.year));
        if (g.rating != null) meta.push('评分 ' + esc(g.rating));
      }
      var stats = [];
      if (g && g.sales != null) stats.push('销量 ' + fmtNum(g.sales, '份'));
      if (g && g.downloads != null) stats.push('下载 ' + fmtNum(g.downloads, '次'));
      html.push(
        '<article class="ext-fav-card" data-ext-fav-card="' + esc(id) + '" style="--ext-fav-accent:' + esc(accent) + '">' +
          '<div class="ext-fav-card-main">' +
            '<h4 class="ext-fav-card-title">' + esc(title) + '</h4>' +
            (g && g.titleEn ? '<p class="ext-fav-card-en">' + esc(g.titleEn) + '</p>' : '') +
            (meta.length ? '<p class="ext-fav-card-meta">' + meta.join(' · ') + '</p>' : '') +
            (stats.length ? '<p class="ext-fav-card-stats">' + stats.join(' · ') + '</p>' : '') +
          '</div>' +
          '<div class="ext-fav-card-actions">' +
            '<button type="button" class="ext-fav-remove" data-ext-fav-remove="' + esc(id) + '" title="移除收藏" aria-label="移除收藏 ' + esc(title) + '">✕</button>' +
          '</div>' +
        '</article>'
      );
    });
    html.push('</div>');
    return html.join('');
  }

  function panelHTML(where) {
    var count = favIds.length;
    return '' +
      '<div class="ext-fav-panel-inner" data-ext-fav-where="' + where + '">' +
        '<div class="ext-fav-head">' +
          '<h3 class="ext-fav-title">我的收藏</h3>' +
          '<span class="ext-fav-count" data-ext-fav-count>' + count + '</span>' +
          '<button type="button" class="ext-fav-clear" data-ext-fav-clear' + (count ? '' : ' disabled') + '>清空</button>' +
        '</div>' +
        '<div class="ext-fav-body" data-ext-fav-body>' + favoritesHTML() + '</div>' +
      '</div>';
  }

  function renderPanel() {
    var panels = document.querySelectorAll('[data-ext-fav-panel]');
    if (!panels.length) {
      mountPanel();
      panels = document.querySelectorAll('[data-ext-fav-panel]');
      if (!panels.length) return;
    }
    var html = favoritesHTML();
    for (var i = 0; i < panels.length; i++) {
      var panel = panels[i];
      var countEls = panel.querySelectorAll('[data-ext-fav-count]');
      for (var j = 0; j < countEls.length; j++) countEls[j].textContent = String(favIds.length);
      var bodies = panel.querySelectorAll('[data-ext-fav-body]');
      for (var k = 0; k < bodies.length; k++) bodies[k].innerHTML = html;
      var clears = panel.querySelectorAll('[data-ext-fav-clear]');
      for (var m = 0; m < clears.length; m++) clears[m].disabled = favIds.length === 0;
    }
    syncButtons();
  }

  function mountPanel() {
    if (document.querySelector('[data-ext-fav-panel]')) return;
    var host = panelHost();
    if (!host) return;

    // 顶部「我的收藏」区域
    var top = document.createElement('section');
    top.id = PANEL_ID;
    top.className = 'ext-fav-panel ext-fav-panel-top';
    top.setAttribute('data-ext-fav-panel', '1');
    top.innerHTML = panelHTML('top');
    host.insertBefore(top, host.firstChild);

    // 底部「我的收藏」区域
    var bottom = document.createElement('section');
    bottom.className = 'ext-fav-panel ext-fav-panel-bottom';
    bottom.setAttribute('data-ext-fav-panel', '1');
    bottom.innerHTML = panelHTML('bottom');
    host.appendChild(bottom);
  }

  /* ------------------------------------------------------------------ *
   * 事件委托（不绑定到具体子节点）
   * ------------------------------------------------------------------ */

  function onDocumentClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;

    var toggle = t.closest('[data-ext-fav-toggle]');
    if (toggle) {
      e.preventDefault();
      e.stopPropagation();
      toggleFav(toggle.getAttribute('data-ext-fav-toggle'));
      return;
    }

    var remove = t.closest('[data-ext-fav-remove]');
    if (remove) {
      e.preventDefault();
      e.stopPropagation();
      removeFav(remove.getAttribute('data-ext-fav-remove'));
      syncButtons();
      renderPanel();
      return;
    }

    var clear = t.closest('[data-ext-fav-clear]');
    if (clear) {
      e.preventDefault();
      e.stopPropagation();
      favIds = [];
      favSet = Object.create(null);
      saveFavs();
      syncButtons();
      renderPanel();
    }
  }

  /* ------------------------------------------------------------------ *
   * DOM 观察：卡片异步渲染时自动补挂星标
   * ------------------------------------------------------------------ */

  var observer = null;
  var pending = null;

  function scheduleScan(root) {
    if (pending) cancelAnimationFrame(pending);
    pending = requestAnimationFrame(function () {
      pending = null;
      scan(root && root.isConnected ? root : document.body);
    });
  }

  function startObserver() {
    if (observer || !global.MutationObserver) return;
    observer = new global.MutationObserver(function (records) {
      var changed = false;
      for (var i = 0; i < records.length; i++) {
        var r = records[i];
        if (r.type === 'childList' && r.addedNodes && r.addedNodes.length) { changed = true; break; }
      }
      if (changed) scheduleScan(document.body);
    });
    try {
      observer.observe(document.body, { childList: true, subtree: true });
    } catch (e) { observer = null; }
  }

  /* ------------------------------------------------------------------ *
   * 样式注入（自包含，不依赖外部 CSS）
   * ------------------------------------------------------------------ */

  var CSS = [
    '.ext-fav-star{position:absolute;top:8px;right:8px;z-index:9;',
    'width:30px;height:30px;line-height:1;border-radius:50%;',
    'border:1px solid rgba(255,255,255,.28);background:rgba(12,16,22,.62);',
    'color:rgba(255,255,255,.72);font-size:15px;cursor:pointer;',
    'display:flex;align-items:center;justify-content:center;padding:0;',
    'transition:transform .15s ease,color .15s ease,background .15s ease;}',
    '.ext-fav-star:hover{transform:scale(1.12);color:#ffd166;}',
    '.ext-fav-star.is-on{color:#ffd166;background:rgba(255,209,102,.16);border-color:rgba(255,209,102,.55);}',
    '.ext-fav-star-glyph{pointer-events:none;line-height:1;}',
    '.ext-fav-panel{margin:16px 0;padding:14px 16px;border-radius:14px;',
    'background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);}',
    '.ext-fav-panel-bottom{margin-bottom:28px;}',
    '.ext-fav-head{display:flex;align-items:center;gap:10px;margin-bottom:10px;}',
    '.ext-fav-title{margin:0;font-size:16px;font-weight:600;letter-spacing:.5px;}',
    '.ext-fav-count{min-width:22px;padding:1px 8px;border-radius:999px;font-size:12px;',
    'background:rgba(255,209,102,.16);color:#ffd166;text-align:center;}',
    '.ext-fav-clear{margin-left:auto;border:1px solid rgba(255,255,255,.18);background:transparent;',
    'color:rgba(255,255,255,.7);font-size:12px;padding:3px 10px;border-radius:999px;cursor:pointer;}',
    '.ext-fav-clear:hover:not(:disabled){color:#ff8080;border-color:rgba(255,128,128,.5);}',
    '.ext-fav-clear:disabled{opacity:.4;cursor:default;}',
    '.ext-fav-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;}',
    '.ext-fav-card{display:flex;gap:8px;align-items:flex-start;padding:10px 12px;border-radius:10px;',
    'background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.02));',
    'border-left:3px solid var(--ext-fav-accent,#6c7a89);}',
    '.ext-fav-card-main{min-width:0;flex:1;}',
    '.ext-fav-card-title{margin:0;font-size:14px;font-weight:600;white-space:nowrap;',
    'overflow:hidden;text-overflow:ellipsis;}',
    '.ext-fav-card-en{margin:2px 0 0;font-size:11px;color:rgba(255,255,255,.45);',
    'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.ext-fav-card-meta,.ext-fav-card-stats{margin:4px 0 0;font-size:11px;color:rgba(255,255,255,.55);}',
    '.ext-fav-remove{border:none;background:transparent;color:rgba(255,255,255,.4);',
    'font-size:13px;cursor:pointer;line-height:1;padding:2px 4px;border-radius:6px;}',
    '.ext-fav-remove:hover{color:#ff8080;background:rgba(255,128,128,.12);}',
    '.ext-fav-empty{margin:0;font-size:13px;color:rgba(255,255,255,.45);}',
    '.ext-fav-sep{border:none;border-top:1px dashed rgba(255,255,255,.12);margin:18px 0;}'
  ].join('');

  function injectStyle() {
    if (document.getElementById('ext-fav-style')) return;
    var style = document.createElement('style');
    style.id = 'ext-fav-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ------------------------------------------------------------------ *
   * 对外 API
   * ------------------------------------------------------------------ */

  function init() {
    if (document.getElementById('ext-fav-style') === null) injectStyle();
    loadFavs();
    ensureIndex();
    mountPanel();
    renderPanel();
    if (!document.__extFavClickBound) {
      document.__extFavClickBound = true;
      document.addEventListener('click', onDocumentClick, false);
    }
    startObserver();
    scheduleScan(document.body);
    // 数据异步到达时重扫一次
    setTimeout(function () { ensureIndex(); renderPanel(); scheduleScan(document.body); }, 400);
    setTimeout(function () { ensureIndex(); renderPanel(); scheduleScan(document.body); }, 1200);
  }

  var api = {
    init: init,
    toggle: function (id) { return toggleFav(id); },
    isFavorite: isFav,
    getFavorites: function () { return favIds.slice(); },
    clear: function () {
      favIds = []; favSet = Object.create(null); saveFavs(); syncButtons(); renderPanel();
    },
    fmtNum: fmtNum,
    rescan: function () { ensureIndex(); renderPanel(); scheduleScan(document.body); }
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
