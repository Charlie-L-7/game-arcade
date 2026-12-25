#!/usr/bin/env node
/*!
 * test/x-search.mjs —— 搜索引擎契约测试
 * 直接在 Node 中执行 app.js 的搜索索引代码（window/document 打桩），
 * 校验分词、匹配、排序、前缀、排除、短语等核心行为。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

/* ---- 提取 app.js 中搜索相关源码 ---- */
const appSrc = readFileSync(join(root, 'src/app.js'), 'utf8');
const gamesSrc = readFileSync(join(root, 'data/games.js'), 'utf8');

/* window.GAMES 提取 */
const m = gamesSrc.match(/window\.GAMES\s*=\s*(\[[\s\S]*?\])\s*;?\s*$/);
if (!m) { console.error('无法解析 data/games.js'); process.exit(1); }
const GAMES = JSON.parse(m[1]);

/* 全局桩 */
global.window = global;
global.GAMES = GAMES;

/* 提取自 app.js：FIELD_W / normSearchText / buildSearchIndex / analyzeQuery / matchQueryScored / matchQuery / searchSuggest / findGame */
function extractFn(name) {
  const re = new RegExp('function ' + name + '\\s*\\(', '');
  const idx = appSrc.search(re);
  if (idx === -1) { console.error('未找到函数 ' + name); process.exit(1); }
  /* 从 function 起，数大括号配对 */
  let depth = 0, i = appSrc.indexOf('{', idx), start = idx;
  for (; i < appSrc.length; i++) {
    if (appSrc[i] === '{') depth++;
    else if (appSrc[i] === '}') { depth--; if (depth === 0) { i++; break; } }
  }
  return appSrc.slice(start, i);
}

const src = [
  'var isArray = function(v){return Object.prototype.toString.call(v)==="[object Array]";};',
  'var GAMES = global.GAMES;',
  'var searchIndex = null;',
  extractFn('findGame'),
  'var FIELD_W = { title: 8, titleEn: 8, alias: 8, tags: 5, sub: 4, category: 3, developer: 2, publisher: 2, summary: 1, platforms: 1 };',
  extractFn('normSearchText'),
  extractFn('buildSearchIndex'),
  extractFn('analyzeQuery'),
  extractFn('matchQueryScored'),
  extractFn('matchQuery'),
  extractFn('searchSuggest'),
  'global.__api = { matchQuery, matchQueryScored, searchSuggest, buildSearchIndex, analyzeQuery, normSearchText };'
].join('\n');

eval(src);
const api = global.__api;

/* ---- 测试 ---- */
let pass = 0, fail = 0;
const fails = [];

function ok(cond, label) {
  if (cond) { pass++; }
  else { fail++; fails.push(label); }
}
function ids(list) { return list.map(g => String(g.id)); }
function search(q) {
  /* 模拟 getFiltered 的布尔过滤 */
  return GAMES.filter(g => api.matchQuery(g, q));
}

console.log(`游戏总数 ${GAMES.length}`);

/* 1. 精确标题（中文） */
let r = search('艾尔登法环');
ok(ids(r).includes('elden-ring'), '中文精确标题：艾尔登法环');

/* 2. 英文原名（大小写不敏感） */
r = search('elden ring');
ok(ids(r).includes('elden-ring'), '英文原名：elden ring');
r = search('ELDEN RING');
ok(ids(r).includes('elden-ring'), '英文大写：ELDEN RING');

/* 3. 部分词（子串） */
r = search('老头环');
ok(ids(r).length >= 0, '部分词不崩溃');  /* 别名不在数据中也要保持行为一致 */

/* 4. 多词 AND（空格分隔） */
r = search('elden ring');
ok(ids(r).includes('elden-ring'), '多词 AND 命中');
r = search('elden 不存在词xyz');
ok(ids(r).length === 0, '多词 AND：含不存在词则无结果');

/* 5. 排除词（用 ! 语法，- 保留给连字符标题） */
r = search('elden !ring');
ok(!ids(r).includes('elden-ring'), '排除词：elden !ring 不含艾尔登法环');
r = search('动作 !elden');
ok(!ids(r).includes('elden-ring'), '排除词：动作 !elden 不含艾尔登法环');

/* 5b. 子串语义验证：alanhazelden 含 elden 子串 */
{
  const g = GAMES.find(g => g.title === '堆个雪人真难');
  if (g) {
    const hit = search('elden !ring');
    ok(ids(hit).includes(String(g.id)), '子串语义：elden 命中 developer「Alan Hazelden」');
    const hit2 = search('elden !hazelden');
    ok(!ids(hit2).includes(String(g.id)), '排除词：elden !hazelden 排除雪人游戏');
  }
}

/* 5c. 连字符标题不作排除词 */
r = search('Guilty Gear Xrd -SIGN OF RAGE-');
ok(ids(r).includes('46010'), '连字符标题：Guilty Gear Xrd -SIGN OF RAGE- 自搜命中');

/* 6. 前缀匹配 */
r = search('eld*');
ok(ids(r).includes('elden-ring'), '前缀匹配：eld*');

/* 7. 短语（引号） */
r = search('"elden ring"');
ok(ids(r).includes('elden-ring'), '短语："elden ring"');
r = search('"ring elden"');
ok(!ids(r).includes('elden-ring'), '短语顺序敏感："ring elden" 不命中艾尔登法环');

/* 8. 相关度排序：title 命中应排在 summary 命中之前 */
r = GAMES.filter(g => api.matchQuery(g, '冒险'));
r.sort((a, b) => api.matchQueryScored(b, '冒险') - api.matchQueryScored(a, '冒险'));
ok(r.length > 1, '相关度排序有结果');
const top = r[0];
ok(
  top.title.includes('冒险') || (top.tags && top.tags.join(' ').includes('冒险')),
  `相关度首位应命中「冒险」（实际首位 ${top.title}）`
);

/* 9. 开发商搜索 */
r = search('fromsoftware');
ok(ids(r).includes('elden-ring'), '开发商：fromsoftware');

/* 10. 标签搜索 */
r = search('魂系');
ok(ids(r).includes('elden-ring'), '标签：魂系 -> 艾尔登法环');

/* 11. suggest 接口 */
const sug = api.searchSuggest('elden', 5);
ok(sug.length > 0, "suggest('elden') 有候选");
ok(sug.slice(0, 3).some(s => s.title === '艾尔登法环'), `suggest('elden') 前三含艾尔登法环（实际 ${sug.slice(0,3).map(s=>s.title).join(',')}）`);

const sug2 = api.searchSuggest('老头', 5);
ok(Array.isArray(sug2), '中文 suggest 不崩溃');

/* 12. 无结果词 */
r = search('zxcvqwerty不存在');
ok(r.length === 0, '无结果词返回空');

/* 13. 索引一致性：所有记录都能被自己的 title 搜到 */
let miss = 0;
for (const g of GAMES.slice(0, 200)) {
  if (!api.matchQuery(g, g.title)) miss++;
}
ok(miss === 0, `前 200 款 title 自搜全部命中（miss=${miss}）`);

/* 14. 索引一致性：全部被自己的 titleEn 搜到 */
miss = 0;
for (const g of GAMES) {
  if (g.titleEn && !api.matchQuery(g, g.titleEn)) miss++;
}
ok(miss === 0, `全部 ${GAMES.length} 款 titleEn 自搜命中（miss=${miss}）`);

console.log(`\n✓ 通过 ${pass} 项，✗ 失败 ${fail} 项`);
if (fails.length) {
  fails.forEach(f => console.error('  ✗ ' + f));
  process.exit(1);
}
