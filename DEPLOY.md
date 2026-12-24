# 部署到 GitHub Pages（无需登录任何 CLI，只需浏览器）

## 第 1 步：把代码推到 GitHub

```bash
cd ~/game-arcade
git init
git add .
git commit -m "init"
git remote add origin https://github.com/<你的用户名>/game-arcade.git
git push -u origin main
```

## 第 2 步：开 Pages（浏览器里 30 秒）

1. 打开 `https://github.com/<你的用户名>/game-arcade/settings/pages`
2. Source 选 **Deploy from a branch**
3. Branch 选 **main** / **(root)** → Save
4. 等 1 分钟，访问 `https://<你的用户名>.github.io/game-arcade/`

## 为什么不用 Netlify / Vercel CLI

它们都需要交互式登录（浏览器弹窗），我这里无法替你完成。
GitHub Pages 只需要你在浏览器里点两下，是最快的路径。

## 备选：Cloudflare Pages（也只需浏览器）

1. 打开 `https://dash.cloudflare.com/` → Workers & Pages → Create → Pages → Upload assets
2. 把 `~/game-arcade` 整个文件夹拖进去
3. 得到 `https://<项目名>.pages.dev` 链接
