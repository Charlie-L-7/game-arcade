# 绑定自定义域名 LZQgame.com

## 第 1 步：买域名（如果还没买）

推荐：
- **Cloudflare Registrar**: https://dash.cloudflare.com/ → Domain Registration → Register Domain
- **Namecheap**: https://www.namecheap.com/ → 搜 `lzqgame.com` → 加入购物车 → 结账

`.com` 域名约 $10-15/年。

---

## 第 2 步：配置 DNS

### 方案 A：Cloudflare（推荐，免费 CDN + HTTPS）

1. 打开 https://dash.cloudflare.com/ → **Add a site**
2. 输入 `lzqgame.com` → 选 **Free** 计划
3. 它会给你两个 **Nameserver** 地址（如 `ella.ns.cloudflare.com`）
4. 去你买域名的地方，把 Nameserver 改成这两个
5. 等 5-30 分钟生效

生效后：
6. Cloudflare 面板 → **DNS** → **Add record**
   - Type: `CNAME`, Name: `@`, Target: `charlie-l-7.github.io`, Proxy: ✅
   - Type: `CNAME`, Name: `www`, Target: `charlie-l-7.github.io`, Proxy: ✅
7. **SSL/TLS** → 选 **Full**（默认就是 Full）

### 方案 B：Namecheap / 其他 DNS

1. 打开域名的 **Advanced DNS** 设置
2. 添加两条记录：
   - `CNAME Record` | `@` | `charlie-l-7.github.io`
   - `CNAME Record` | `www` | `charlie-l-7.github.io`
3. 等 5-30 分钟生效

---

## 第 3 步：仓库里加 CNAME 文件

```
lzqgame.com
```

（我已经写好了，你只需要推到仓库）

---

## 第 4 步：GitHub 仓库设置

1. 打开 https://github.com/Charlie-L-7/game-arcade/settings/pages
2. **Custom domain** 填 `lzqgame.com` → 点 **Save**
3. 勾上 **Enforce HTTPS**（等证书签好，约 5 分钟）

---

## 完成

等 DNS 生效 + 证书签好（约 5-30 分钟），访问：
- https://lzqgame.com
- https://www.lzqgame.com
