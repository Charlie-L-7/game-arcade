# 年度游戏大全（game-arcade）

收录 2015–2026 年间 **1500+ 款** 正版游戏的销量、下载量、评分与厂商信息，
覆盖 **16 个分类**、12 个年份、5 大平台。

## 快速开始

```bash
# 起本地服务（默认 8080 端口）
cd ~/game-arcade && npm start

# 浏览器打开
open http://localhost:8080
```

## 数据

- **销量**（单位：万份）与**下载量**（单位：万次）为公开统计口径估算，非官方审计数据。
- 字段契约见 [build/merge2.py](build/merge2.py) 顶部注释，18 个必需字段。
- 每条记录含：id / title / titleEn / category / sub / year / platforms / developer / publisher / sales / downloads / rating / reviews / price / isFree / tags / summary / accent。

## 目录结构

```
data/           原始分片 + 合并后的 games.json / games.js
data/cats/      16 个分类档案
data/years/     12 个年度档案
data/glossary/  术语表
data/guides/    入门路线
data/lists*/    主题榜
src/            站点样式与主逻辑（index.html 在仓库根）
src/ext*/       扩展模块（图表 / 雷达 / 词云 / 榜单）
build/          merge2.py 合并器 + integrate.py 收口脚本
test/           Node 测试脚本
```

## 构建与测试

```bash
npm run build      # 合并分片 → data/games.json + data/games.js
npm run integrate  # 把 src/ext*/ 注入到 index.html
node test/x-contract.mjs   # 数据契约校验
node test/x-coverage.mjs   # 分类 / 年份 / 平台覆盖度
```

## 技术栈

- 纯原生 HTML / CSS / JS，无框架、无 CDN、无外链资源。
- 双主题（深浅）+ 响应式 + prefers-reduced-motion。
- 数据由 `build/merge2.py` 从分片合并，`build/integrate.py` 把扩展模块注入页面。
