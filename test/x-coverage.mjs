#!/usr/bin/env node
// 覆盖度统计：分类 / 年份 / 平台分布，以及重复项检测。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const games = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'games.json'), 'utf8'))

const CATS = ['动作', '射击', '角色扮演', '策略', '模拟经营', '体育竞速', '益智休闲',
  '冒险解谜', '恐怖生存', '格斗', '卡牌棋牌', '音舞游戏', '沙盒创造', 'MMORPG', '独立佳作', '多人竞技']
const PLATS = ['PC', 'PlayStation', 'Xbox', 'Nintendo Switch', '移动端']
const YEARS = []
for (let y = 2015; y <= 2026; y++) YEARS.push(y)

const byCat = new Map(CATS.map(c => [c, { n: 0, sales: 0, dl: 0, rating: 0 }]))
const byYear = new Map(YEARS.map(y => [y, { n: 0, sales: 0, dl: 0 }]))
const byPlat = new Map(PLATS.map(p => [p, { n: 0, sales: 0 }]))
const idCount = new Map(), titleCount = new Map()

for (const g of games) {
  const c = byCat.get(g.category)
  if (c) { c.n++; c.sales += g.sales; c.dl += g.downloads; c.rating += g.rating }
  const y = byYear.get(g.year)
  if (y) { y.n++; y.sales += g.sales; y.dl += g.downloads }
  for (const p of g.platforms || []) {
    const e = byPlat.get(p)
    if (e) { e.n++; e.sales += g.sales }
  }
  idCount.set(g.id, (idCount.get(g.id) || 0) + 1)
  const t = String(g.title).trim().toLowerCase()
  titleCount.set(t, (titleCount.get(t) || 0) + 1)
}

let fail = 0
const say = (ok, msg) => { console.log(`${ok ? '✓' : '✗'} ${msg}`); if (!ok) fail++ }

console.log('=== 分类分布 ===')
for (const [cat, s] of byCat) {
  const avg = s.n ? (s.rating / s.n).toFixed(2) : '-'
  console.log(`  ${cat.padEnd(6, '　')} ${String(s.n).padStart(5)} 款  销量 ${s.sales.toFixed(0).padStart(7)} 万份  下载 ${s.dl.toFixed(0).padStart(8)} 万次  均分 ${avg}`)
  say(s.n >= 20, `分类「${cat}」样本数 ≥ 20（实际 ${s.n}）`)
}

console.log('\n=== 年份分布 ===')
for (const [y, s] of byYear) {
  console.log(`  ${y}  ${String(s.n).padStart(5)} 款  销量 ${s.sales.toFixed(0).padStart(7)} 万份  下载 ${s.dl.toFixed(0).padStart(8)} 万次`)
  say(s.n > 0, `年份 ${y} 有样本`)
}

console.log('\n=== 平台分布 ===')
for (const [p, s] of byPlat) {
  console.log(`  ${p.padEnd(16)} ${String(s.n).padStart(5)} 款  销量 ${s.sales.toFixed(0).padStart(7)} 万份`)
  say(s.n > 0, `平台「${p}」有样本`)
}

console.log('\n=== 重复检测 ===')
const dupIds = [...idCount].filter(([, n]) => n > 1)
const dupTitles = [...titleCount].filter(([, n]) => n > 1)
say(dupIds.length === 0, `id 无重复（发现 ${dupIds.length} 组）`)
say(dupTitles.length === 0, `title 无重复（发现 ${dupTitles.length} 组）`)
for (const [t, n] of dupTitles.slice(0, 10)) console.log(`  重复标题: ${t} × ${n}`)

console.log(`\n总计 ${games.length} 款游戏`)
process.exit(fail === 0 ? 0 : 1)
