/*!
 * app.js —— 年度游戏大全 · 前端交互主逻辑
 * ------------------------------------------------------------------
 * 职责：
 *   1. Hero 数据统计（收录总数 / 总销量 / 总下载量 / 平均评分）
 *   2. 导航 + 分类卡片
 *   3. 游戏卡片网格渲染
 *   4. 搜索 / 分类 / 年份 / 平台 / 销量区间 多维筛选 + 条件 chips
 *   5. 六种排序
 *   6. 销量榜 / 下载榜 Top 10
 *   7. 详情模态框
 *   8. URL hash 路由（#cat/xxx、#top-sales、#top-downloads）
 *   9. 亮色 / 暗色主题切换（localStorage 持久化）
 *
 * 数据契约（window.GAMES）：
 *   id, title, titleEn, category, sub, year, platforms[], developer, publisher,
 *   sales, downloads, rating, reviews, price, isFree, tags[], summary, accent
 *
 * 数值单位约定：sales / downloads 均为「万」为基数。
 *   sales = 4000  ->  4000 万份
 *   downloads = 12000  ->  1.2 亿次
 *
 * 纯原生 JS，无框架、无外部依赖、无网络请求。
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 文案与常量
   * ------------------------------------------------------------------ */

  var COPY = {
    siteName: '年度游戏大全',
    tagline: '逐年回望经典，用数据读懂每年的游戏江湖',
    heroTitle: '每一年的好游戏，都值得被记住',
    heroSub: '本站收录 1990 年至今 12000+ 款正版游戏，覆盖 30 余个类型与 40+ 发行平台，从年度销量、下载热度、好评率到发售日期与厂商信息，六个维度带你重透游戏史。',
    navItems: ['首页', '分类', '销量榜', '下载榜', '关于'],
    sectionTitles: {
      cats: '按类型浏览',
      filters: '年份 · 平台 · 类型 · 厂商 · 评分 多维筛选',
      grid: '年度游戏收录列表',
      topSales: '年度销量榜',
      topDownloads: '年度下载榜'
    },
    footerText: '本站数据来源为官方商店公开销量统计、第三方评测媒体评分与发行商公示信息，每日凌晨自动同步更新，排名仅供参考，不代表任何商业立场。',
    about: '年度游戏大全是一个长期维护的游戏资料库，自 1990 年起逐年收录优秀作品，涵盖主机、PC 与移动平台。我们坚持整理年度销量榜与下载榜，标注类型、平台、厂商与评分等关键信息，帮助你按年份回溯经典、快速找到想玩的作品。'
  };

  var THEME_KEY = 'game-arcade:theme';
  var PLATFORM_ORDER = ['PC', '主机', '移动', 'VR'];
  var TOP_N = 10;
  var ALL = '__all__';
  var SEARCH_DEBOUNCE = 180;

  /* ------------------------------------------------------------------ *
   * 工具函数
   * ------------------------------------------------------------------ */

  function $(id) {
    return document.getElementById(id);
  }

  function isArray(v) {
    return Object.prototype.toString.call(v) === '[object Array]';
  }

  /** 读取 localStorage，异常时安全降级 */
  function lsGet(key) {
    try {
      return global.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  /** 写入 localStorage，异常时静默忽略 */
  function lsSet(key, value) {
    try {
      global.localStorage.setItem(key, value);
    } catch (e) {
      /* 隐私模式下不可用，忽略 */
    }
  }

  /** 数字千分位 */
  function thousands(n) {
    var s = String(Math.round(n));
    var out = '';
    var c = 0;
    for (var i = s.length - 1; i >= 0; i--) {
      out = s.charAt(i) + out;
      c++;
      if (c % 3 === 0 && i > 0) out = ',' + out;
    }
    return out;
  }

  /** 去掉多余小数：1.0 -> 1，1.25 -> 1.3 */
  function trim(n) {
    var r = Math.round(n * 10) / 10;
    return String(r);
  }

  /**
   * 把十六进制颜色按色相偏移 deg 度，返回新的 hex。
   * 用于让卡片封面渐变颜色跟随 accent 变化。
   */
  function shiftHue(hex, deg) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return hex || '#66C0F4';
    var n = parseInt(m[1], 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    // RGB -> HSL
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    h = (h * 360 + deg) % 360;
    if (h < 0) h += 360;
    // HSL -> RGB
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs((h / 60) % 2 - 1));
    var m2 = l - c / 2;
    var rr, gg, bb;
    if (h < 60) { rr = c; gg = x; bb = 0; }
    else if (h < 120) { rr = x; gg = c; bb = 0; }
    else if (h < 180) { rr = 0; gg = c; bb = x; }
    else if (h < 240) { rr = 0; gg = x; bb = c; }
    else if (h < 300) { rr = x; gg = 0; bb = c; }
    else { rr = c; gg = 0; bb = x; }
    r = Math.round((rr + m2) * 255);
    g = Math.round((gg + m2) * 255);
    b = Math.round((bb + m2) * 255);
    return '#' + [r, g, b].map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
  }

  /**
   * 「万」量级数值 -> 中文可读字符串。
   * @param {number} v    以「万」为基数的数值
   * @param {string} unit 单位后缀（份 / 次 / 条）
   * @returns {string} 例：4000 万份 / 1.2 亿份
   */
  function fmtWan(v, unit) {
    unit = unit || '份';
    if (typeof v !== 'number' || !isFinite(v)) return '0 ' + unit;
    var sign = v < 0 ? '-' : '';
    var abs = Math.abs(v);
    if (abs >= 10000) {
      var yi = abs / 10000;
      var yiText = yi >= 100 ? String(Math.round(yi)) : trim(yi);
      return sign + yiText + ' 亿' + unit;
    }
    if (abs >= 1000) {
      return sign + thousands(Math.round(abs)) + ' 万' + unit;
    }
    return sign + trim(abs) + ' 万' + unit;
  }

  /** 纯数字（不带单位） */
  function fmtPlain(v) {
    if (typeof v !== 'number' || !isFinite(v)) return '0';
    return thousands(v);
  }

  /** 字符串安全转义（用于 innerHTML 拼接） */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 生成元素 */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /** 去抖 */
  function debounce(fn, wait) {
    var timer = null;
    return function () {
      var ctx = this;
      var args = arguments;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        fn.apply(ctx, args);
      }, wait);
    };
  }

  /* ------------------------------------------------------------------ *
   * 全局状态
   * ------------------------------------------------------------------ */

  var GAMES = isArray(global.GAMES) ? global.GAMES : [];

  var state = {
    q: '',
    category: ALL,
    year: ALL,
    platform: ALL,
    range: ALL,
    sort: 'sales-desc',
    route: ''
  };

  /* DOM 缓存（惰性获取，避免 null 报错） */
  var dom = {};

  function cacheDom() {
    var ids = [
      'siteName', 'heroTitle', 'heroSub', 'heroStats', 'mainNav', 'categoryCards',
      'searchInput', 'searchBtn', 'themeToggle', 'sortSelect', 'yearSelect',
      'platformSelect', 'rangeSelect', 'resetFilters', 'activeFilters',
      'gridTitle', 'gameGrid', 'emptyState', 'topSalesList', 'topDownloadsList',
      'gameModal', 'modalClose', 'modalCover', 'modalTitle', 'modalTitleEn', 'modalMeta',
      'modalStats', 'modalSummary', 'modalTags', 'modalDetail', 'modalBuy', 'modalDownload',
      'modalReview', 'modalSimilar', 'modalShare', 'shareUrl', 'shareCopy', 'siteFooter'
    ];
    ids.forEach(function (id) {
      dom[id] = $(id);
    });
    dom.catSection = document.querySelector('.cat-section');
    dom.gridSection = document.querySelector('.grid-section');
    dom.topSection = document.querySelector('.top-section');
  }

  /* ------------------------------------------------------------------ *
   * 派生数据
   * ------------------------------------------------------------------ */

  function uniqueSorted(list) {
    var seen = {};
    var out = [];
    list.forEach(function (v) {
      var key = String(v);
      if (!seen[key]) {
        seen[key] = true;
        out.push(v);
      }
    });
    return out;
  }

  function getCategories() {
    var counts = {};
    GAMES.forEach(function (g) {
      if (g && g.category) counts[g.category] = (counts[g.category] || 0) + 1;
    });
    return Object.keys(counts).sort(function (a, b) {
      if (counts[b] !== counts[a]) return counts[b] - counts[a];
      return a.localeCompare(b, 'zh-Hans-CN');
    }).map(function (name) {
      return { name: name, count: counts[name] };
    });
  }

  function getYears() {
    var years = [];
    GAMES.forEach(function (g) {
      if (g && typeof g.year === 'number') years.push(g.year);
    });
    years = uniqueSorted(years).sort(function (a, b) { return b - a; });
    return years;
  }

  function getPlatforms() {
    var counts = {};
    GAMES.forEach(function (g) {
      if (!g || !isArray(g.platforms)) return;
      g.platforms.forEach(function (p) {
        counts[p] = (counts[p] || 0) + 1;
      });
    });
    return Object.keys(counts).sort(function (a, b) {
      var ia = PLATFORM_ORDER.indexOf(a);
      var ib = PLATFORM_ORDER.indexOf(b);
      if (ia === -1) ia = PLATFORM_ORDER.length;
      if (ib === -1) ib = PLATFORM_ORDER.length;
      if (ia !== ib) return ia - ib;
      return counts[b] - counts[a];
    });
  }

  /* ------------------------------------------------------------------ *
   * 1. Hero 统计
   * ------------------------------------------------------------------ */

  function renderHeroStats() {
    if (!dom.heroStats) return;
    var total = GAMES.length;
    var sales = 0;
    var downloads = 0;
    var ratingSum = 0;
    var ratingCount = 0;
    GAMES.forEach(function (g) {
      if (!g) return;
      if (typeof g.sales === 'number') sales += g.sales;
      if (typeof g.downloads === 'number') downloads += g.downloads;
      if (typeof g.rating === 'number') {
        ratingSum += g.rating;
        ratingCount++;
      }
    });
    var avg = ratingCount ? ratingSum / ratingCount : 0;

    var items = [
      { num: fmtPlain(total) + ' 款', label: '收录游戏总数' },
      { num: fmtWan(sales, '份'), label: '累计总销量' },
      { num: fmtWan(downloads, '次'), label: '累计总下载量' },
      { num: trim(avg) + ' 分', label: '收录作品平均评分' }
    ];

    dom.heroStats.innerHTML = '';
    items.forEach(function (it) {
      var box = el('div', 'hero-stat');
      box.appendChild(el('span', 'stat-num', it.num));
      box.appendChild(el('span', 'stat-label', it.label));
      dom.heroStats.appendChild(box);
    });
  }

  /* ------------------------------------------------------------------ *
   * 2. 导航 + 分类卡片
   * ------------------------------------------------------------------ */

  var NAV_HASH = {
    '首页': '#top',
    '分类': '#categories',
    '销量榜': '#top-sales',
    '下载榜': '#top-downloads',
    '关于': '#about'
  };

  function renderNav() {
    if (!dom.mainNav) return;
    dom.mainNav.innerHTML = '';

    COPY.navItems.forEach(function (label) {
      var a = el('a', 'nav-item', label);
      a.setAttribute('href', NAV_HASH[label] || '#top');
      a.setAttribute('data-nav', label);
      a.addEventListener('click', function (e) {
        var href = a.getAttribute('href');
        if (href === '#top' || href === '#categories' || href === '#about') {
          e.preventDefault();
          handleNavClick(label);
        }
      });
      dom.mainNav.appendChild(a);
    });

    // 分类导航胶囊
    var cats = getCategories();
    cats.forEach(function (c) {
      var a = el('a', 'nav-cat', c.name);
      a.setAttribute('href', '#cat/' + encodeURIComponent(c.name));
      a.setAttribute('data-cat', c.name);
      a.addEventListener('click', function () {
        setCategory(c.name, true);
      });
      dom.mainNav.appendChild(a);
    });
  }

  function renderCategoryCards() {
    if (!dom.categoryCards) return;
    dom.categoryCards.innerHTML = '';
    var cats = getCategories();
    var palette = ['#ff5c5c', '#ff9f43', '#f7d154', '#7bed9f', '#70a1ff', '#c56cf0', '#ff6b9d', '#54a0ff', '#2ecc71', '#e84b8a', '#9b59b6', '#1abc9c', '#e67e22', '#f39c12', '#d35400', '#8e44ad'];
    cats.forEach(function (c, i) {
      var card = el('button', 'cat-card');
      card.type = 'button';
      card.setAttribute('data-category', c.name);
      card.style.setProperty('--cat-accent', palette[i % palette.length]);
      card.appendChild(el('span', 'cat-name', c.name));
      card.appendChild(el('span', 'cat-count', c.count + ' 款游戏'));
      card.appendChild(el('span', 'cat-meta', '点击筛选该类型'));
      card.addEventListener('click', function () {
        setCategory(c.name, true);
      });
      dom.categoryCards.appendChild(card);
    });
  }

  /* ------------------------------------------------------------------ *
   * 3. 筛选控件
   * ------------------------------------------------------------------ */

  function fillSelect(select, options, current) {
    if (!select) return;
    select.innerHTML = '';
    options.forEach(function (opt) {
      var o = el('option', null, opt.label);
      o.value = opt.value;
      if (opt.value === current) o.selected = true;
      select.appendChild(o);
    });
  }

  function renderControls() {
    var sortOptions = [
      { value: 'relevance', label: '相关度优先' },
      { value: 'sales-desc', label: '销量降序' },
      { value: 'downloads-desc', label: '下载量降序' },
      { value: 'rating-desc', label: '评分降序' },
      { value: 'year-desc', label: '年份降序' },
      { value: 'name-asc', label: '名称 A-Z' },
      { value: 'latest', label: '最新上架' }
    ];
    fillSelect(dom.sortSelect, sortOptions, state.sort);

    var years = getYears();
    var yearOptions = [{ value: ALL, label: '全部年份' }];
    if (years.length >= 2) {
      var min = years[years.length - 1];
      var max = years[0];
      yearOptions.push({ value: min + '-' + Math.min(max, min + 4), label: min + ' - ' + Math.min(max, min + 4) + ' 年' });
      yearOptions.push({ value: Math.max(min, max - 4) + '-' + max, label: Math.max(min, max - 4) + ' - ' + max + ' 年' });
    }
    years.forEach(function (y) {
      yearOptions.push({ value: String(y), label: y + ' 年' });
    });
    fillSelect(dom.yearSelect, yearOptions, state.year);

    var platformOptions = [{ value: ALL, label: '全部平台' }];
    getPlatforms().forEach(function (p) {
      platformOptions.push({ value: p, label: p });
    });
    fillSelect(dom.platformSelect, platformOptions, state.platform);

    var rangeOptions = [
      { value: ALL, label: '全部销量区间' },
      { value: '100', label: '销量百万份以上' },
      { value: '1000', label: '销量千万份以上' }
    ];
    fillSelect(dom.rangeSelect, rangeOptions, state.range);
  }

  /* ------------------------------------------------------------------ *
   * 4. 筛选 / 排序
   * ------------------------------------------------------------------ */

  /* 搜索用缓存：拼音索引 + 分词 + 倒排，构建一次复用 */
  var searchIndex = null;
  var FIELD_W = { title: 8, titleEn: 8, alias: 8, tags: 5, sub: 4, category: 3, developer: 2, publisher: 2, summary: 1, platforms: 1 };

  function normSearchText(s) {
    return String(s || '').toLowerCase().replace(/[\s\-_·:：,，.。!！?？'"'']/g, '');
  }

  function buildSearchIndex() {
    if (searchIndex) return searchIndex;
    var pinyin = {};
    var tokens = {};   // token -> {id -> weight}
    var docs = {};     // id -> {fields:{f:[tokens]}, boost}
    var all = [];

    GAMES.forEach(function (g) {
      if (!g || g.id === undefined || g.id === null) return;
      var id = String(g.id);
      var doc = { fields: {}, boost: 1 };
      var fields = {
        title: g.title || '',
        titleEn: g.titleEn || '',
        alias: g.alias || '',
        tags: isArray(g.tags) ? g.tags.join(' ') : '',
        sub: g.sub || '',
        category: g.category || '',
        developer: g.developer || '',
        publisher: g.publisher || '',
        summary: g.summary || '',
        platforms: isArray(g.platforms) ? g.platforms.join(' ') : ''
      };
      if (typeof g.rating === 'number' && g.rating >= 9) doc.boost = 1.15;
      else if (typeof g.rating === 'number' && g.rating >= 8) doc.boost = 1.08;
      if (typeof g.sales === 'number' && g.sales >= 1000) doc.boost *= 1.05;

      Object.keys(FIELD_W).forEach(function (f) {
        var raw = normSearchText(fields[f]);
        if (!raw) return;
        var toks = [];
        /* 中文滑动 bigram（连续2字窗口），兼顾单字命中 */
        if (/[\u4e00-\u9fff]/.test(raw)) {
          for (var i = 0; i < raw.length; i++) {
            toks.push(raw.charAt(i));
            if (i + 1 < raw.length && /[\u4e00-\u9fff]/.test(raw.charAt(i)) && /[\u4e00-\u9fff]/.test(raw.charAt(i + 1))) {
              toks.push(raw.substr(i, 2));
            }
          }
        } else {
          raw.split(/\s+/).forEach(function (w) { if (w) toks.push(w); });
        }
        /* 连续片段也作为 token，保证整串命中权重更高 */
        toks.push(raw);
        doc.fields[f] = toks;
        toks.forEach(function (t) {
          if (!tokens[t]) tokens[t] = {};
          tokens[t][id] = (tokens[t][id] || 0) + FIELD_W[f];
        });
      });
      docs[id] = doc;
      all.push(id);
    });
    searchIndex = { pinyin: pinyin, tokens: tokens, docs: docs, all: all };
    return searchIndex;
  }

  /**
   * 分词：
   *  - 双引号包裹整段视为短语（单引号是标题常见字符，不作界定符）
   *  - 中文：滑动 bigram + 单字
   *  - 英文/数字：按空白切，支持前缀 *（如 eld*）
   *  - 词首带 ! 表示排除词（用 ! 而不用 -，避免与连字符标题歧义）
   */
  function analyzeQuery(q) {
    var out = [];
    var s = String(q || '').trim();
    if (!s) return out;
    /* 双引号短语 */
    var phrases = [];
    s = s.replace(/"([^"]*)"/g, function (m, a) {
      var p = (a || '').trim();
      if (p) phrases.push(normSearchText(p));
      return ' ';
    });
    phrases.forEach(function (p) { if (p) out.push({ term: p, phrase: true, neg: false }); });

    s.split(/\s+/).forEach(function (w) {
      if (!w) return;
      var neg = false;
      if (w.charAt(0) === '!' && w.length > 1) { neg = true; w = w.slice(1); }
      else if (w.charAt(0) === '-' && w.length > 1 && /[\u4e00-\u9fff]/.test(w.charAt(1))) { neg = true; w = w.slice(1); }
      var norm = normSearchText(w);
      if (!norm) return;
      if (/[\u4e00-\u9fff]/.test(norm)) {
        var parts = [];
        for (var i = 0; i < norm.length; i++) {
          parts.push(norm.charAt(i));
          if (i + 1 < norm.length && /[\u4e00-\u9fff]/.test(norm.charAt(i)) && /[\u4e00-\u9fff]/.test(norm.charAt(i + 1))) {
            parts.push(norm.substr(i, 2));
          }
        }
        parts.forEach(function (t) { out.push({ term: t, neg: neg }); });
        out.push({ term: norm, phrase: true, neg: neg });
      } else {
        out.push({ term: norm, prefix: w.charAt(w.length - 1) === '*', neg: neg });
      }
    });
    return out;
  }

  function matchQueryScored(g, q) {
    var idx = buildSearchIndex();
    var id = String(g.id);
    var doc = idx.docs[id];
    if (!doc) return 0;
    var clauses = analyzeQuery(q);
    if (!clauses.length) return 1;

    var score = 0;
    for (var c = 0; c < clauses.length; c++) {
      var cl = clauses[c];
      var cScore = 0;
      if (cl.phrase) {
        /* 短语：优先整串 token 精确命中（权重×3），否则退化为子串命中 */
        var found = false;
        Object.keys(FIELD_W).forEach(function (f) {
          var toks = doc.fields[f];
          if (!toks) return;
          for (var i = 0; i < toks.length; i++) {
            if (toks[i] === cl.term) { found = true; cScore = Math.max(cScore, FIELD_W[f] * 3); return; }
          }
        });
        if (!found) {
          Object.keys(doc.fields).forEach(function (f) {
            var toks = doc.fields[f];
            for (var i = 0; i < toks.length; i++) {
              if (toks[i].length > cl.term.length && toks[i].indexOf(cl.term) !== -1) {
                cScore = Math.max(cScore, FIELD_W[f]);
                return;
              }
            }
          });
        }
      } else {
        var t = cl.term.replace(/\*$/, '');
        /* 精确 token */
        var hit = idx.tokens[t];
        if (hit && hit[id]) cScore += hit[id] * 2;
        /* 前缀匹配（如 eld*） */
        if (cl.prefix && t) {
          Object.keys(idx.tokens).forEach(function (tok) {
            if (tok.length > t.length && tok.indexOf(t) === 0 && idx.tokens[tok][id]) {
              cScore += idx.tokens[tok][id];
            }
          });
        }
        /* 连续包含（子串） */
        if (!cScore && t) {
          Object.keys(doc.fields).forEach(function (f) {
            var toks = doc.fields[f];
            for (var i = 0; i < toks.length; i++) {
              if (toks[i].length > 1 && toks[i].indexOf(t) !== -1) { cScore += FIELD_W[f]; break; }
            }
          });
        }
      }
      if (cl.neg) {
        if (cScore > 0) return 0;   /* 排除词命中 -> 整个排除 */
      } else {
        score += cScore;
        if (cScore === 0) return 0; /* AND 语义：任一必查词未命中即过滤 */
      }
    }
    return score > 0 ? score * doc.boost : 0;
  }

  /** 兼容旧调用：布尔版（>0 即匹配） */
  function matchQuery(g, q) {
    if (!q) return true;
    return matchQueryScored(g, q) > 0;
  }

  /** 搜索「自动补全」候选：返回 {id, title, titleEn, match}，按权重排序 */
  function searchSuggest(q, limit) {
    var idx = buildSearchIndex();
    var clauses = analyzeQuery(q).filter(function (c) { return !c.neg; });
    /* 有长词时忽略单字子句，避免候选被单字污染 */
    var hasLong = clauses.some(function (c) { return c.term.length >= 2; });
    if (hasLong) clauses = clauses.filter(function (c) { return c.term.length >= 2 || c.phrase; });
    if (!clauses.length) return [];
    var agg = {};  // id -> score
    clauses.forEach(function (cl) {
      var t = cl.term.replace(/\*$/, '');
      if (!t) return;
      var entries = [];   // [token, weightMul]
      if (cl.prefix) {
        Object.keys(idx.tokens).forEach(function (tok) {
          if (tok.length > t.length && tok.indexOf(t) === 0) entries.push([tok, 2]);
        });
      } else if (idx.tokens[t]) {
        entries.push([t, 3]);
      } else if (t.length >= 2) {
        /* 无精确 token：扫描包含该词的 token（子串建议，权重较低） */
        Object.keys(idx.tokens).forEach(function (tok) {
          if (tok.length > t.length && tok.indexOf(t) !== -1) entries.push([tok, 1]);
        });
      }
      entries.forEach(function (en) {
        var hit = idx.tokens[en[0]];
        if (!hit) return;
        Object.keys(hit).forEach(function (id) {
          agg[id] = (agg[id] || 0) + hit[id] * en[1] * (cl.phrase ? 3 : 1);
        });
      });
    });
    var out = Object.keys(agg).map(function (id) {
      var g = findGame(id);
      if (!g) return null;
      return { id: id, title: g.title, titleEn: g.titleEn, score: agg[id], rating: g.rating };
    }).filter(Boolean);
    out.sort(function (a, b) { return b.score - a.score; });
    return out.slice(0, limit || 8);
  }

  function matchYear(g) {
    if (state.year === ALL) return true;
    var parts = String(state.year).split('-');
    if (parts.length === 2) {
      var lo = parseInt(parts[0], 10);
      var hi = parseInt(parts[1], 10);
      return g.year >= lo && g.year <= hi;
    }
    return g.year === parseInt(state.year, 10);
  }

  function matchRange(g) {
    if (state.range === ALL) return true;
    var min = parseInt(state.range, 10);
    return typeof g.sales === 'number' && g.sales >= min;
  }

  function getFiltered() {
    var out = GAMES.filter(function (g) {
      if (!g) return false;
      if (state.category !== ALL && g.category !== state.category) return false;
      if (state.platform !== ALL && (!isArray(g.platforms) || g.platforms.indexOf(state.platform) === -1)) return false;
      if (!matchYear(g)) return false;
      if (!matchRange(g)) return false;
      if (!matchQuery(g, state.q)) return false;
      return true;
    });
    /* 有关键词时支持按相关度排序 */
    if (state.q && state.sort === 'relevance') {
      return out.sort(function (a, b) {
        return matchQueryScored(b, state.q) - matchQueryScored(a, state.q);
      });
    }
    return sortGames(out, state.sort);
  }

  function sortGames(list, mode) {
    var arr = list.slice();
    var byName = function (a, b) {
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
    };
    if (mode === 'sales-desc') {
      arr.sort(function (a, b) { return (b.sales || 0) - (a.sales || 0) || byName(a, b); });
    } else if (mode === 'downloads-desc') {
      arr.sort(function (a, b) { return (b.downloads || 0) - (a.downloads || 0) || byName(a, b); });
    } else if (mode === 'rating-desc') {
      arr.sort(function (a, b) { return (b.rating || 0) - (a.rating || 0) || byName(a, b); });
    } else if (mode === 'year-desc') {
      arr.sort(function (a, b) { return (b.year || 0) - (a.year || 0) || byName(a, b); });
    } else if (mode === 'name-asc') {
      arr.sort(byName);
    } else if (mode === 'latest') {
      arr.sort(function (a, b) { return (b.id || 0) - (a.id || 0); });
    }
    return arr;
  }

  /* ------------------------------------------------------------------ *
   * 5. 条件 chips
   * ------------------------------------------------------------------ */

  function getChips() {
    var chips = [];
    if (state.q) chips.push({ key: 'q', label: '搜索：' + state.q });
    if (state.category !== ALL) chips.push({ key: 'category', label: '类型：' + state.category });
    if (state.year !== ALL) chips.push({ key: 'year', label: '年份：' + yearLabel(state.year) });
    if (state.platform !== ALL) chips.push({ key: 'platform', label: '平台：' + state.platform });
    if (state.range !== ALL) chips.push({ key: 'range', label: '销量：' + rangeLabel(state.range) });
    return chips;
  }

  function yearLabel(v) {
    var parts = String(v).split('-');
    if (parts.length === 2) return parts[0] + ' - ' + parts[1];
    return parts[0] + ' 年';
  }

  function rangeLabel(v) {
    if (v === '100') return '百万份以上';
    if (v === '1000') return '千万份以上';
    return v;
  }

  function renderChips() {
    if (!dom.activeFilters) return;
    dom.activeFilters.innerHTML = '';
    var chips = getChips();
    if (!chips.length) {
      dom.activeFilters.appendChild(el('span', 'chip chip-empty', '未启用筛选'));
      return;
    }
    chips.forEach(function (c) {
      var chip = el('span', 'chip');
      chip.appendChild(el('span', 'chip-text', c.label));
      var btn = el('button', 'chip-remove', '✕');
      btn.type = 'button';
      btn.setAttribute('aria-label', '移除筛选：' + c.label);
      btn.addEventListener('click', function () {
        removeChip(c.key);
      });
      chip.appendChild(btn);
      dom.activeFilters.appendChild(chip);
    });
  }

  function removeChip(key) {
    if (key === 'q') {
      state.q = '';
      if (dom.searchInput) dom.searchInput.value = '';
    } else if (key === 'category') {
      state.category = ALL;
      syncHash();
    } else if (key === 'year') {
      state.year = ALL;
    } else if (key === 'platform') {
      state.platform = ALL;
    } else if (key === 'range') {
      state.range = ALL;
    }
    syncControls();
    render();
  }

  function syncControls() {
    if (dom.sortSelect) dom.sortSelect.value = state.sort;
    if (dom.yearSelect) dom.yearSelect.value = state.year;
    if (dom.platformSelect) dom.platformSelect.value = state.platform;
    if (dom.rangeSelect) dom.rangeSelect.value = state.range;
  }

  /* ------------------------------------------------------------------ *
   * 6. 游戏卡片网格
   * ------------------------------------------------------------------ */

  function buildCard(g, rank) {
    var card = el('article', 'game-card');
    card.setAttribute('data-id', String(g.id));
    card.setAttribute('data-category', g.category || '');
    card.setAttribute('data-year', String(g.year || ''));
    card.style.setProperty('--accent', g.accent || '#66C0F4');
    // 让封面渐变颜色跟随游戏 accent 变化，形成彩虹效果
    if (g.accent) {
      var a = g.accent;
      // 简单的色相旋转，生成第二个对比色
      card.style.setProperty('--accent-2', shiftHue(a, 120));
      card.style.setProperty('--accent-4', shiftHue(a, 240));
    }
    if (rank >= 1 && rank <= 3) card.classList.add('rank-' + rank);

    var cover = el('div', 'card-cover');
    cover.appendChild(el('span', 'card-year', String(g.year || '')));
    cover.appendChild(el('span', 'card-cat', g.category || ''));
    card.appendChild(cover);

    var body = el('div', 'card-body');
    body.appendChild(el('h3', 'card-title', g.title || ''));
    body.appendChild(el('p', 'card-sub', [g.sub, g.developer].filter(Boolean).join(' · ')));

    var stats = el('div', 'card-stats');
    stats.appendChild(el('span', 'stat-sales', '销量 ' + fmtWan(g.sales, '份')));
    stats.appendChild(el('span', 'stat-downloads', '下载 ' + fmtWan(g.downloads, '次')));
    body.appendChild(stats);

    var foot = el('div', 'card-foot');
    foot.appendChild(el('span', 'card-rating', '★ ' + (typeof g.rating === 'number' ? trim(g.rating) : '-')));
    foot.appendChild(el('span', 'card-platforms', isArray(g.platforms) ? g.platforms.join(' / ') : ''));
    body.appendChild(foot);

    card.appendChild(body);
    return card;
  }

  function renderGrid() {
    if (!dom.gameGrid) return;
    var list = getFiltered();
    dom.gameGrid.innerHTML = '';

    var frag = document.createDocumentFragment();
    list.forEach(function (g, i) {
      frag.appendChild(buildCard(g, i + 1));
    });
    dom.gameGrid.appendChild(frag);

    if (dom.emptyState) dom.emptyState.hidden = list.length !== 0;
    if (dom.gridTitle) {
      dom.gridTitle.textContent = COPY.sectionTitles.grid + ' · ' + list.length + ' 款';
    }
    return list;
  }

  /* ------------------------------------------------------------------ *
   * 7. 榜单
   * ------------------------------------------------------------------ */

  function buildTopItem(g, max, unit, isDownload) {
    var li = el('li');
    li.setAttribute('data-id', String(g.id));
    li.setAttribute('title', g.title || '');
    li.appendChild(el('span', 'name', g.title || ''));
    li.appendChild(el('span', 'value', fmtWan(isDownload ? g.downloads : g.sales, unit)));
    var bar = el('span', 'bar');
    var pct = max > 0 ? Math.max(2, Math.round(((isDownload ? g.downloads : g.sales) / max) * 100)) : 0;
    var fill = el('i', 'bar-fill');
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    li.appendChild(bar);
    li.addEventListener('click', function () {
      openModal(g.id);
    });
    return li;
  }

  function renderTopLists() {
    if (dom.topSalesList) {
      dom.topSalesList.innerHTML = '';
      var bySales = GAMES.slice().sort(function (a, b) { return (b.sales || 0) - (a.sales || 0); }).slice(0, TOP_N);
      var maxSales = bySales.length ? (bySales[0].sales || 0) : 0;
      bySales.forEach(function (g) {
        dom.topSalesList.appendChild(buildTopItem(g, maxSales, '份', false));
      });
    }
    if (dom.topDownloadsList) {
      dom.topDownloadsList.innerHTML = '';
      var byDl = GAMES.slice().sort(function (a, b) { return (b.downloads || 0) - (a.downloads || 0); }).slice(0, TOP_N);
      var maxDl = byDl.length ? (byDl[0].downloads || 0) : 0;
      byDl.forEach(function (g) {
        dom.topDownloadsList.appendChild(buildTopItem(g, maxDl, '次', true));
      });
    }
  }

  /* ------------------------------------------------------------------ *
   * 8. 详情模态框
   * ------------------------------------------------------------------ */

  var modalGame = null;

  function findGame(id) {
    for (var i = 0; i < GAMES.length; i++) {
      if (GAMES[i] && String(GAMES[i].id) === String(id)) return GAMES[i];
    }
    return null;
  }

  function openModal(id, skipHash) {
    var g = findGame(id);
    if (!g) return;
    modalGame = g;

    if (dom.modalCover) {
      dom.modalCover.style.setProperty('--accent', g.accent || '#66C0F4');
      dom.modalCover.style.setProperty('--accent-2', '#F0883E');
      dom.modalCover.setAttribute('data-id', String(g.id));
    }
    if (dom.modalTitle) {
      dom.modalTitle.textContent = g.title || '';
      dom.modalTitle.classList.add('modal-title');
    }
    if (dom.modalTitleEn) dom.modalTitleEn.textContent = g.titleEn || '';
    if (dom.modalMeta) {
      dom.modalMeta.innerHTML = '';
      var meta = [
        '类型：' + (g.category || '-') + (g.sub ? ' · ' + g.sub : ''),
        '年份：' + (g.year || '-'),
        '开发商：' + (g.developer || '-'),
        '发行商：' + (g.publisher || '-'),
        '平台：' + (isArray(g.platforms) ? g.platforms.join(' / ') : '-')
      ];
      meta.forEach(function (t) {
        dom.modalMeta.appendChild(el('span', 'meta-item', t));
      });
    }
    if (dom.modalStats) {
      dom.modalStats.innerHTML = '';
      var stats = [
        { v: fmtWan(g.sales, '份'), l: '销量' },
        { v: fmtWan(g.downloads, '次'), l: '下载量' },
        { v: (typeof g.rating === 'number' ? trim(g.rating) : '-'), l: '媒体评分' },
        { v: fmtPlain(g.reviews || 0) + ' 条', l: '玩家评价数' },
        { v: g.isFree ? '免费' : (g.price == null ? '-' : '¥' + g.price), l: '定价' }
      ];
      stats.forEach(function (s) {
        var box = el('div', 'ms-box');
        box.appendChild(el('span', 'ms-value', s.v));
        box.appendChild(el('span', 'ms-label', s.l));
        dom.modalStats.appendChild(box);
      });
    }
    if (dom.modalSummary) {
      dom.modalSummary.textContent = g.summary || '';
      dom.modalSummary.classList.add('modal-summary');
    }
    if (dom.modalTags) {
      dom.modalTags.innerHTML = '';
      var tags = isArray(g.tags) ? g.tags : [];
      if (!tags.length) tags = [g.sub, g.category].filter(Boolean);
      tags.forEach(function (t) {
        dom.modalTags.appendChild(el('span', 'tag', t));
      });
    }

    renderDetailSections(g);
    renderShareUrl(g);

    if (dom.gameModal) dom.gameModal.hidden = false;
    document.body.style.overflow = 'hidden';
    if (dom.modalClose) dom.modalClose.focus();

    if (!skipHash) {
      var h = '#game/' + encodeURIComponent(String(g.id));
      if (global.location.hash !== h) global.location.hash = h;
    }
  }

  /* ------------------------------------------------------------------ *
   * 9.5 详情区块（data/details/<id>.json 驱动）
   * ------------------------------------------------------------------ */

  var detailCache = {};

  function loadDetail(id, cb) {
    if (detailCache[id]) { cb(detailCache[id]); return; }
    var url = 'data/details/' + encodeURIComponent(String(id)) + '.json';
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status === 200) {
        try {
          var d = JSON.parse(xhr.responseText);
          detailCache[id] = d;
          cb(d);
          return;
        } catch (e) { /* fall through */ }
      }
      cb(null);
    };
    xhr.send();
  }

  function renderDetailSections(g) {
    var dEl = dom.modalDetail, bEl = dom.modalBuy, dlEl = dom.modalDownload,
        rEl = dom.modalReview, sEl = dom.modalSimilar;
    if (dEl) dEl.innerHTML = '';
    if (bEl) bEl.innerHTML = '';
    if (dlEl) dlEl.innerHTML = '';
    if (rEl) rEl.innerHTML = '';
    if (sEl) sEl.innerHTML = '';

    loadDetail(g.id, function (d) {
      if (!modalGame || String(modalGame.id) !== String(g.id)) return;
      if (!d) {
        if (dEl) dEl.appendChild(el('p', 'modal-detail-empty', '暂无更多详情资料'));
        return;
      }

      /* 详细介绍 */
      if (dEl) {
        dEl.innerHTML = '';
        var desc = el('p', 'modal-detail-desc', d.detail_desc || '');
        dEl.appendChild(desc);
        if (isArray(d.audiences) && d.audiences.length) {
          var aud = el('div', 'modal-audiences');
          aud.appendChild(el('span', 'modal-audiences-label', '适合人群：'));
          d.audiences.forEach(function (a) {
            aud.appendChild(el('span', 'aud-tag', a));
          });
          dEl.appendChild(aud);
        }
        if (d.difficulty) {
          var dif = el('p', 'modal-difficulty', '上手难度：' + d.difficulty);
          dEl.appendChild(dif);
        }
        if (d.price_info) {
          var pi = el('p', 'modal-price-info', d.price_info);
          dEl.appendChild(pi);
        }
      }

      /* 购买渠道 */
      if (bEl && isArray(d.buy_links) && d.buy_links.length) {
        bEl.innerHTML = '';
        bEl.appendChild(el('h3', 'modal-sec-title', '🛒 购买渠道'));
        var ul = el('div', 'link-grid');
        d.buy_links.forEach(function (l) {
          var a = el('a', 'link-btn link-' + (l.type || 'store'), l.label || '链接');
          a.href = l.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          ul.appendChild(a);
        });
        bEl.appendChild(ul);
      }

      /* 下载渠道 */
      if (dlEl && isArray(d.download_links) && d.download_links.length) {
        dlEl.innerHTML = '';
        dlEl.appendChild(el('h3', 'modal-sec-title', '⬇ 下载方式'));
        var ul2 = el('div', 'link-grid');
        d.download_links.forEach(function (l) {
          var a = el('a', 'link-btn link-' + (l.type || 'download'), l.label || '下载');
          a.href = l.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          ul2.appendChild(a);
        });
        dlEl.appendChild(ul2);
      }

      /* 评测/资料链接 */
      if (rEl && isArray(d.review_links) && d.review_links.length) {
        rEl.innerHTML = '';
        rEl.appendChild(el('h3', 'modal-sec-title', '📖 评测与资料'));
        var ul3 = el('div', 'link-grid link-grid-review');
        d.review_links.forEach(function (l) {
          var a = el('a', 'link-btn link-' + (l.type || 'review'), l.label || '资料');
          a.href = l.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          ul3.appendChild(a);
        });
        rEl.appendChild(ul3);
      }

      /* 相似游戏 */
      if (sEl && isArray(d.similar) && d.similar.length) {
        sEl.innerHTML = '';
        sEl.appendChild(el('h3', 'modal-sec-title', '⭐ 相似推荐'));
        var simWrap = el('div', 'similar-grid');
        d.similar.forEach(function (s) {
          var sg = findGame(s.id);
          var card = el('button', 'similar-card');
          if (sg && sg.accent) card.style.setProperty('--accent', sg.accent);
          var t = el('span', 'similar-title', s.title || '');
          var r = el('span', 'similar-rating', '★ ' + (s.rating || '-'));
          card.appendChild(t);
          card.appendChild(r);
          card.setAttribute('data-id', String(s.id));
          card.addEventListener('click', function () { openModal(s.id); });
          simWrap.appendChild(card);
        });
        sEl.appendChild(simWrap);
      }
    });
  }

  function renderShareUrl(g) {
    if (!dom.shareUrl) return;
    var base = global.location.origin + global.location.pathname;
    var h = '#game/' + encodeURIComponent(String(g.id));
    dom.shareUrl.value = base + h;
    if (dom.modalShare) dom.modalShare.hidden = false;
  }

  function closeModal() {
    if (dom.gameModal) dom.gameModal.hidden = true;
    document.body.style.overflow = '';
    modalGame = null;
    var h = global.location.hash || '';
    if (h.indexOf('#game/') === 0) {
      var newHash = state.category !== ALL
        ? '#cat/' + encodeURIComponent(state.category)
        : '#top';
      if (global.location.hash !== newHash) global.location.hash = newHash;
    }
  }

  /* ------------------------------------------------------------------ *
   * 9. hash 路由
   * ------------------------------------------------------------------ */

  function setCategory(name, updateHash) {
    state.category = (name && name !== ALL) ? name : ALL;
    syncControls();
    render();
    if (updateHash) syncHash();
    scrollToGrid();
  }

  function syncHash() {
    var hash = state.category !== ALL
      ? '#cat/' + encodeURIComponent(state.category)
      : '#top';
    if (global.location.hash !== hash) {
      global.location.hash = hash;
    }
  }

  function scrollToGrid() {
    if (dom.gridSection && dom.gridSection.scrollIntoView) {
      dom.gridSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function handleHash() {
    var raw = global.location.hash || '';
    state.route = raw;

    /* #game/<id> —— 游戏详情直达链接 */
    if (raw.indexOf('#game/') === 0) {
      var gid = raw.slice(6);
      try { gid = decodeURIComponent(gid); } catch (e) { /* keep raw */ }
      var g = findGame(gid);
      if (g) {
        if (modalGame && String(modalGame.id) === String(g.id) && dom.gameModal && !dom.gameModal.hidden) {
          /* 已在显示同一款，跳过 */
        } else {
          openModal(g.id, true);
        }
        updateNavActive();
        return;
      }
      /* 找不到游戏则回退到分类路由 */
    }

    var cat = null;
    if (raw.indexOf('#cat/') === 0) {
      try {
        cat = decodeURIComponent(raw.slice(5));
      } catch (e) {
        cat = raw.slice(5);
      }
    }

    /* 路由切走时关闭弹窗 */
    if (modalGame && raw.indexOf('#game/') !== 0) {
      if (dom.gameModal) dom.gameModal.hidden = true;
      document.body.style.overflow = '';
      modalGame = null;
    }

    if (cat) {
      if (state.category !== cat) {
        state.category = cat;
        syncControls();
        render();
      }
      scrollToGrid();
    } else if (raw === '#top-sales') {
      if (dom.topSalesList && dom.topSalesList.scrollIntoView) {
        dom.topSalesList.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } else if (raw === '#top-downloads') {
      if (dom.topDownloadsList && dom.topDownloadsList.scrollIntoView) {
        dom.topDownloadsList.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } else if (raw === '#categories') {
      if (dom.catSection && dom.catSection.scrollIntoView) {
        dom.catSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } else if (raw === '#about') {
      showAbout(true);
    }

    updateNavActive();
  }

  function updateNavActive() {
    if (!dom.mainNav) return;
    var links = dom.mainNav.querySelectorAll('a');
    var hash = global.location.hash || '';
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var cat = a.getAttribute('data-cat');
      var active = false;
      if (cat) {
        active = state.category !== ALL && cat === state.category;
      } else if (a.getAttribute('data-nav') === '销量榜') {
        active = hash === '#top-sales';
      } else if (a.getAttribute('data-nav') === '下载榜') {
        active = hash === '#top-downloads';
      } else if (a.getAttribute('data-nav') === '分类') {
        active = hash === '#categories';
      } else if (a.getAttribute('data-nav') === '关于') {
        active = hash === '#about';
      } else if (a.getAttribute('data-nav') === '首页') {
        active = !hash || hash === '#top';
      }
      if (active) {
        a.classList.add('active');
        a.setAttribute('aria-current', 'page');
      } else {
        a.classList.remove('active');
        a.removeAttribute('aria-current');
      }
    }
  }

  function handleNavClick(label) {
    if (label === '首页') {
      global.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (label === '分类') {
      if (dom.catSection && dom.catSection.scrollIntoView) {
        dom.catSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } else if (label === '关于') {
      showAbout(true);
    }
  }

  /* ------------------------------------------------------------------ *
   * 10. 关于面板（由 JS 生成，结构最简）
   * ------------------------------------------------------------------ */

  var aboutPanel = null;

  function ensureAboutPanel() {
    if (aboutPanel && document.body.contains(aboutPanel)) return aboutPanel;
    var main = document.querySelector('main');
    if (!main) return null;
    aboutPanel = el('section', 'about-panel');
    aboutPanel.id = 'aboutPanel';
    aboutPanel.hidden = true;
    var h = el('h2', null, '关于本站');
    var p = el('p', null, COPY.about);
    aboutPanel.appendChild(h);
    aboutPanel.appendChild(p);
    main.appendChild(aboutPanel);
    return aboutPanel;
  }

  function showAbout(show) {
    var panel = ensureAboutPanel();
    if (!panel) return;
    panel.hidden = !show;
    if (show && panel.scrollIntoView) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  /* ------------------------------------------------------------------ *
   * 11. 主题切换
   * ------------------------------------------------------------------ */

  function applyTheme(theme) {
    if (theme === 'light') document.body.classList.add('light');
    else document.body.classList.remove('light');
    if (dom.themeToggle) {
      dom.themeToggle.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
      dom.themeToggle.title = theme === 'light' ? '切换到深色主题' : '切换主题';
    }
  }

  function initTheme() {
    var saved = lsGet(THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      applyTheme(saved);
    } else if (global.matchMedia && global.matchMedia('(prefers-color-scheme: light)').matches) {
      applyTheme('light');
    } else {
      applyTheme('dark');
    }
    if (dom.themeToggle) {
      dom.themeToggle.addEventListener('click', function () {
        var next = document.body.classList.contains('light') ? 'dark' : 'light';
        applyTheme(next);
        lsSet(THEME_KEY, next);
      });
    }
  }

  /* ------------------------------------------------------------------ *
   * 12. 渲染总入口
   * ------------------------------------------------------------------ */

  function render() {
    renderChips();
    renderGrid();
    updateNavActive();
  }

  /** 统一搜索入口：设关键词，搜索时自动切「相关度优先」，清空则还原 */
  function setQuery(q) {
    var prev = state.q;
    state.q = q || '';
    if (state.q && !prev) {
      /* 从空 -> 有词：若当前是默认销量排序，切到相关度 */
      if (state.sort === 'sales-desc') state.sort = 'relevance';
    } else if (!state.q && prev) {
      /* 清空搜索：还原默认排序 */
      if (state.sort === 'relevance') state.sort = 'sales-desc';
    }
    syncControls();
    render();
  }

  /* 供扩展模块调用的搜索接口 */
  global.GameArcadeSearch = {
    setQuery: setQuery,
    getQuery: function () { return state.q || ''; },
    suggest: searchSuggest,
    score: function (id, q) {
      var g = findGame(id);
      return g ? matchQueryScored(g, q) : 0;
    },
    isSearching: function () { return !!state.q; }
  };

  /* ------------------------------------------------------------------ *
   * 13. 事件绑定
   * ------------------------------------------------------------------ */

  function bindEvents() {
    if (dom.searchInput) {
      var onSearch = debounce(function () {
        setQuery((dom.searchInput.value || '').trim());
      }, SEARCH_DEBOUNCE);
      dom.searchInput.addEventListener('input', onSearch);
      dom.searchInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          setQuery((dom.searchInput.value || '').trim());
        } else if (e.key === 'Escape') {
          if (document.activeElement === dom.searchInput) dom.searchInput.blur();
        }
      });
    }
    if (dom.searchBtn) {
      dom.searchBtn.addEventListener('click', function () {
        setQuery(dom.searchInput ? (dom.searchInput.value || '').trim() : '');
      });
    }
    if (dom.sortSelect) {
      dom.sortSelect.addEventListener('change', function () {
        state.sort = dom.sortSelect.value;
        render();
      });
    }
    if (dom.yearSelect) {
      dom.yearSelect.addEventListener('change', function () {
        state.year = dom.yearSelect.value;
        render();
      });
    }
    if (dom.platformSelect) {
      dom.platformSelect.addEventListener('change', function () {
        state.platform = dom.platformSelect.value;
        render();
      });
    }
    if (dom.rangeSelect) {
      dom.rangeSelect.addEventListener('change', function () {
        state.range = dom.rangeSelect.value;
        render();
      });
    }
    if (dom.resetFilters) {
      dom.resetFilters.addEventListener('click', function () {
        state.q = '';
        state.category = ALL;
        state.year = ALL;
        state.platform = ALL;
        state.range = ALL;
        state.sort = 'sales-desc';
        if (dom.searchInput) dom.searchInput.value = '';
        syncControls();
        render();
        if (global.location.hash && global.location.hash !== '#top') {
          global.location.hash = '#top';
        }
      });
    }

    // 卡片点击（事件委托）
    if (dom.gameGrid) {
      dom.gameGrid.addEventListener('click', function (e) {
        var card = e.target.closest ? e.target.closest('.game-card') : null;
        if (!card) return;
        openModal(card.getAttribute('data-id'));
      });
    }

    // 模态框
    if (dom.modalClose) {
      dom.modalClose.addEventListener('click', closeModal);
    }
    if (dom.gameModal) {
      dom.gameModal.addEventListener('click', function (e) {
        if (e.target === dom.gameModal) closeModal();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' || e.keyCode === 27) {
        if (dom.gameModal && !dom.gameModal.hidden) closeModal();
      }
    });

    // 复制详情页链接
    if (dom.shareCopy && dom.shareUrl) {
      dom.shareCopy.addEventListener('click', function () {
        var url = dom.shareUrl.value;
        var done = function () {
          dom.shareCopy.textContent = '已复制 ✓';
          setTimeout(function () { dom.shareCopy.textContent = '复制链接'; }, 1500);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(done, function () {
            dom.shareUrl.select();
            document.execCommand('copy');
            done();
          });
        } else {
          dom.shareUrl.select();
          document.execCommand('copy');
          done();
        }
      });
    }

    global.addEventListener('hashchange', handleHash);
  }

  /* ------------------------------------------------------------------ *
   * 14. 文本填充（保持 HTML 结构，只补纯文案）
   * ------------------------------------------------------------------ */

  function buildHeroSub() {
    var years = GAMES.map(function (g) { return g && g.year; }).filter(function (y) {
      return typeof y === 'number' && y > 0;
    });
    var cats = {};
    GAMES.forEach(function (g) {
      if (g && g.category) cats[g.category] = 1;
    });
    var lo = years.length ? Math.min.apply(null, years) : 0;
    var hi = years.length ? Math.max.apply(null, years) : 0;
    return '收录 ' + lo + '–' + hi + ' 年间的 ' + fmtPlain(GAMES.length) + ' 款游戏，覆盖 ' +
      Object.keys(cats).length + ' 个分类，逐款标注累计销量、下载量、媒体评分、上线年份与厂商信息，' +
      '支持分类、平台、年份与销量区间多维筛选与排序对比。';
  }

  function applyCopy() {
    if (dom.siteName) dom.siteName.textContent = COPY.siteName;
    if (dom.heroTitle) dom.heroTitle.textContent = COPY.heroTitle;
    if (dom.heroSub) dom.heroSub.textContent = buildHeroSub();
    var catTitle = $('catSectionTitle');
    if (catTitle) catTitle.textContent = COPY.sectionTitles.cats;
    var salesTitle = $('topSalesTitle');
    if (salesTitle) salesTitle.textContent = COPY.sectionTitles.topSales;
    var dlTitle = $('topDownloadsTitle');
    if (dlTitle) dlTitle.textContent = COPY.sectionTitles.topDownloads;
    if (dom.siteFooter && !dom.siteFooter.textContent.trim()) {
      dom.siteFooter.appendChild(el('p', null, COPY.footerText));
    }
  }

  /* ------------------------------------------------------------------ *
   * 15. 启动
   * ------------------------------------------------------------------ */

  function injectBarStyle() {
    if (document.getElementById('app-bar-style')) return;
    var style = document.createElement('style');
    style.id = 'app-bar-style';
    style.textContent =
      '.top-list .bar > i.bar-fill{display:block;height:100%;width:0;border-radius:inherit;' +
      'background:linear-gradient(90deg,var(--accent) 0%,var(--accent-2) 100%);}' +
      '.about-panel{margin-top:clamp(34px,5vw,58px);padding:24px 26px;border-radius:var(--radius);' +
      'border:1px solid var(--border);background:var(--surface);color:var(--text-dim);line-height:1.9;}' +
      '.about-panel h2{color:var(--text);margin-bottom:10px;}';
    document.head.appendChild(style);
  }

  function init() {
    cacheDom();
    injectBarStyle();
    applyCopy();
    initTheme();
    renderNav();
    renderCategoryCards();
    renderControls();
    renderHeroStats();
    renderTopLists();
    bindEvents();

    // 初始 hash 路由（刷新后保持状态）
    var hash = global.location.hash || '';
    if (hash.indexOf('#cat/') === 0) {
      var cat;
      try {
        cat = decodeURIComponent(hash.slice(5));
      } catch (e) {
        cat = hash.slice(5);
      }
      if (cat) state.category = cat;
    }
    syncControls();
    render();
    if (hash) handleHash();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // 暴露少量调试接口，不影响外部模块
  global.GameArcade = {
    getState: function () { return state; },
    getFiltered: getFiltered,
    refresh: render
  };
})(window);
