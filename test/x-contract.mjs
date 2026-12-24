#!/usr/bin/env node
// 数据契约校验：18 个必需字段、取值范围、枚举、唯一性。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const GAMES = path.join(ROOT, 'data', 'games.json')

const CATS = new Set(['动作', '射击', '角色扮演', '策略', '模拟经营', '体育竞速', '益智休闲',
  '冒险解谜', '恐怖生存', '格斗', '卡牌棋牌', '音舞游戏', '沙盒创造', 'MMORPG', '独立佳作', '多人竞技'])
const PLATS = new Set(['PC', 'PlayStation', 'Xbox', 'Nintendo Switch', '移动端', '主机', 'VR'])
const REQUIRED = ['id', 'title', 'titleEn', 'category', 'sub', 'year', 'platforms',
  'developer', 'publisher', 'sales', 'downloads', 'rating', 'reviews', 'price', 'isFree',
  'tags', 'summary', 'accent']
const HEX = /^#[0-9a-fA-F]{6}$/

let pass = 0, fail = 0
const bad = []
function check(cond, label, detail) {
  if (cond) pass++
  else { fail++; if (bad.length < 20) bad.push(`${label}: ${detail}`) }
}

const data = JSON.parse(fs.readFileSync(GAMES, 'utf8'))
check(Array.isArray(data), '根为数组', typeof data)
check(data.length > 0, '非空', data.length)

const ids = new Set(), titles = new Set(), titlesEn = new Set()
for (const [i, g] of data.entries()) {
  const where = `#${i} ${g && g.title ? g.title : '(无标题)'}`
  const missing = REQUIRED.filter(k => !(g && k in g))
  check(missing.length === 0, `${where} 字段齐全`, `缺 ${missing.join(',')}`)
  if (missing.length) continue

  check(typeof g.id === 'string' && g.id.length > 0, `${where} id`, typeof g.id)
  check(!ids.has(g.id), `${where} id 唯一`, g.id)
  ids.add(g.id)

  check(typeof g.title === 'string' && g.title.trim().length > 0, `${where} title`, JSON.stringify(g.title))
  check(typeof g.titleEn === 'string' && g.titleEn.trim().length > 0, `${where} titleEn`, JSON.stringify(g.titleEn))
  const t = String(g.title).trim().toLowerCase()
  check(!titles.has(t), `${where} title 唯一`, g.title)
  titles.add(t)
  const te = String(g.titleEn).trim().toLowerCase()
  check(!titlesEn.has(te), `${where} titleEn 唯一`, g.titleEn)
  titlesEn.add(te)

  check(CATS.has(g.category), `${where} category 合法`, g.category)
  check(Number.isInteger(g.year) && g.year >= 2015 && g.year <= 2026, `${where} year 范围`, g.year)
  check(Array.isArray(g.platforms) && g.platforms.length > 0, `${where} platforms 非空`, JSON.stringify(g.platforms))
  if (Array.isArray(g.platforms)) {
    const badP = g.platforms.filter(p => !PLATS.has(p))
    check(badP.length === 0, `${where} platforms 枚举`, badP.join(','))
  }
  check(typeof g.sales === 'number' && g.sales >= 0, `${where} sales`, g.sales)
  check(typeof g.downloads === 'number' && g.downloads >= 0, `${where} downloads`, g.downloads)
  check(typeof g.rating === 'number' && g.rating >= 0 && g.rating <= 10, `${where} rating`, g.rating)
  check(Number.isInteger(g.reviews) && g.reviews >= 0, `${where} reviews`, g.reviews)
  check(typeof g.isFree === 'boolean', `${where} isFree`, typeof g.isFree)
  if (g.isFree) check(g.price === null, `${where} 免费游戏 price=null`, g.price)
  else check(g.price === null || (typeof g.price === 'number' && g.price >= 0), `${where} price`, g.price)
  check(Array.isArray(g.tags), `${where} tags 是数组`, typeof g.tags)
  check(typeof g.summary === 'string', `${where} summary 是字符串`, typeof g.summary)
  check(HEX.test(String(g.accent)), `${where} accent 十六进制`, g.accent)
  check(typeof g.developer === 'string' && g.developer.length > 0, `${where} developer`, g.developer)
  check(typeof g.publisher === 'string' && g.publisher.length > 0, `${where} publisher`, g.publisher)
}

console.log(`记录总数 ${data.length}，唯一 id ${ids.size}，唯一 title ${titles.size}`)
console.log(`✓ 通过 ${pass} 项，✗ 失败 ${fail} 项`)
if (bad.length) {
  console.log('失败明细（前 20 条）:')
  for (const b of bad) console.log('  -', b)
}
process.exit(fail === 0 ? 0 : 1)
