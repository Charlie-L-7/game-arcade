#!/usr/bin/env node
// HTTP 冒烟测试：起服务 → 拉取关键路径 → 校验 200 与关键内容。
import { spawn } from 'node:child_process'
import http from 'node:http'

const PORT = 18090
const paths = [
  ['/', ['game-grid', 'categoryCards', 'searchInput']],
  ['/src/styles.css', ['--bg', '.game-card']],
  ['/src/app.js', ['window.GAMES', 'renderHeroStats']],
  ['/data/games.js', ['window.GAMES =']],
  ['/src/ext/ext.css', ['--ext-bg', '.ext-']],
  ['/src/ext4/ext4.css', []],
  ['/src/favicon.svg', ['<svg']],
]

const server = spawn('python3', ['-m', 'http.server', String(PORT)], {
  cwd: process.cwd(),
  stdio: 'ignore',
})
await new Promise(r => setTimeout(r, 1200))

let pass = 0, fail = 0
for (const [p, need] of paths) {
  const ok = await new Promise(res => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, r => {
      let body = ''
      r.on('data', c => body += c)
      r.on('end', () => {
        const good = r.statusCode === 200 && need.every(s => body.includes(s))
        console.log(`${good ? '✓' : '✗'} ${p} (${r.statusCode}, ${body.length}B)`)
        res(good)
      })
    }).on('error', () => res(false))
  })
  if (ok) pass++
  else fail++
}

server.kill()
console.log(`\nHTTP 冒烟：${pass} 通过 / ${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
