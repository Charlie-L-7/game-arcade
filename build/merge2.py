#!/usr/bin/env python3
"""合并全部分片 → data/games.json + data/games.js（去重 + 契约校验）。

分片命名：data/shard-*.json，每片是 JSON 数组。
记录契约（18 字段）：
  id(str) title titleEn category sub year platforms developer publisher
  sales downloads rating reviews price isFree tags summary accent
单位：sales=万份，downloads=万次，price=人民币元。
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

CATS = {"动作", "射击", "角色扮演", "策略", "模拟经营", "体育竞速", "益智休闲",
        "冒险解谜", "恐怖生存", "格斗", "卡牌棋牌", "音舞游戏", "沙盒创造",
        "MMORPG", "独立佳作", "多人竞技"}
PLATFORMS = {"PC", "PlayStation", "Xbox", "Nintendo Switch", "移动端", "主机", "VR"}
# 旧分片用「移动」，新分片用「移动端」，统一到后者
PLATFORM_ALIAS = {"移动": "移动端", "PS": "PlayStation", "PS4": "PlayStation",
                  "PS5": "PlayStation", "Switch": "Nintendo Switch",
                  "主机": "主机", "Mobile": "移动端", "移动端": "移动端"}
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
REQUIRED = ["id", "title", "titleEn", "category", "sub", "year", "platforms",
            "developer", "publisher", "sales", "downloads", "rating", "reviews",
            "price", "isFree", "tags", "summary", "accent"]


def num(v, lo, hi):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if lo <= v <= hi else None


def slug(v, fallback):
    s = re.sub(r"[^a-zA-Z0-9\u4e00-\u9fff]+", "-", str(v or "")).strip("-").lower()
    return s or fallback


def sanitize(rec, fallback_id):
    if not isinstance(rec, dict):
        return None
    missing = [k for k in REQUIRED if k not in rec]
    if missing:
        return None
    out = dict(rec)
    out["id"] = slug(out.get("id") or out.get("titleEn") or out.get("title"), fallback_id)
    out["title"] = str(out.get("title") or "").strip()
    if not out["title"]:
        return None
    out["titleEn"] = str(out.get("titleEn") or out["title"]).strip()
    if out.get("category") not in CATS:
        return None
    year = num(out.get("year"), 2015, 2026)
    if year is None:
        return None
    out["year"] = int(year)
    raw_plats = out.get("platforms") or []
    if isinstance(raw_plats, str):
        raw_plats = [raw_plats]
    plats = []
    for p in raw_plats:
        p = PLATFORM_ALIAS.get(str(p), str(p))
        if p in PLATFORMS:
            plats.append(p)
    if not plats:
        plats = ["PC"]
    out["platforms"] = sorted(set(plats))
    out["sales"] = max(0.0, num(out.get("sales"), 0, 1e6) or 0.0)
    out["downloads"] = max(0.0, num(out.get("downloads"), 0, 1e7) or 0.0)
    rating = num(out.get("rating"), 0, 10)
    if rating is None:
        return None
    out["rating"] = round(rating, 1)
    out["reviews"] = int(max(0, num(out.get("reviews"), 0, 1e9) or 0))
    out["isFree"] = bool(out.get("isFree"))
    if out["isFree"]:
        out["price"] = None
    else:
        price = num(out.get("price"), 0, 100000)
        out["price"] = int(price) if price is not None else None
    tags = [str(t) for t in (out.get("tags") or [])][:6]
    out["tags"] = tags
    out["summary"] = str(out.get("summary") or "")[:200]
    if not HEX.match(str(out.get("accent") or "")):
        out["accent"] = "#4cc9f0"
    out["sub"] = str(out.get("sub") or "")
    out["developer"] = str(out.get("developer") or "未知")
    out["publisher"] = str(out.get("publisher") or "未知")
    return out


def shard_key(p):
    m = re.search(r"(\d+)", p.stem)
    return (int(m.group(1)) if m else 0, p.stem)


def main():
    shards = sorted(DATA.glob("shard-*.json"), key=shard_key)
    if not shards:
        print("!! 没有找到分片")
        return 1
    records, bad_files, dropped = [], [], 0
    for path in shards:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            bad_files.append((path.name, str(exc)))
            continue
        if not isinstance(data, list):
            bad_files.append((path.name, "not a list"))
            continue
        for i, rec in enumerate(data):
            clean = sanitize(rec, f"{path.stem}-{i}")
            if clean is None:
                dropped += 1
                continue
            records.append(clean)

    seen_ids, by_title, by_en = {}, {}, {}
    for rec in records:
        rid = rec["id"]
        if rid in seen_ids:
            continue
        seen_ids[rid] = True
        key = rec["title"].strip().lower()
        prev = by_title.get(key)
        # 同名保留销量更高的一条（并列取评价数更多的）
        if prev is None or (rec["sales"], rec["reviews"]) > (prev["sales"], prev["reviews"]):
            by_title[key] = rec
    # 同一款游戏可能带不同中文译名（如「Tunic 小狐狸」/「小狐狸」），
    # 或者不同 agent 用同一英文名写续作（如 Dandara 2018 与丹达拉 2020）。
    # 凡是英文名归一化后相同，一律按同一条处理，保留销量最高的那条并把它写回所有同名条目，
    # 保证源分片下次合并不会再次带回来。
    def en_key(rec):
        e = re.sub(r"[^a-z0-9]+", "", str(rec.get("titleEn", "")).lower())
        return e

    for rec in list(by_title.values()):
        key = en_key(rec)
        prev = by_en.get(key)
        if prev is None or (rec["sales"], rec["reviews"]) > (prev["sales"], prev["reviews"]):
            by_en[key] = rec

    # 把被吞掉的记录全部改成同一套字段
    for rec in list(by_en.values()):
        for other in by_title.values():
            if other is rec:
                continue
            if en_key(other) == en_key(rec):
                other.update({k: rec[k] for k in ("title", "titleEn", "year", "sales", "downloads", "rating")})
    games = sorted(by_en.values(), key=lambda r: (r["title"].lower(), r["id"]))

    (DATA / "games.json").write_text(json.dumps(games, ensure_ascii=False, indent=1), encoding="utf-8")
    (DATA / "games.js").write_text("window.GAMES = " + json.dumps(games, ensure_ascii=False) + ";\n", encoding="utf-8")

    by_cat = {}
    for g in games:
        c = by_cat.setdefault(g["category"], {"n": 0, "sales": 0.0})
        c["n"] += 1
        c["sales"] += g["sales"]
    total_sales = sum(g["sales"] for g in games)
    total_dl = sum(g["downloads"] for g in games)
    print(f"分片 {len(shards)} 个，坏文件 {len(bad_files)} 个，丢弃非法记录 {dropped} 条")
    for name, err in bad_files:
        print(f"  !! {name}: {err}")
    print(f"合并后唯一游戏 {len(games)} 款（原始 {len(records)} 条，去重 {len(records) - len(games)} 条）")
    print(f"总销量 {total_sales:,.0f} 万份 / 总下载 {total_dl:,.0f} 万次")
    for cat in sorted(by_cat, key=lambda c: -by_cat[c]["n"]):
        print(f"  {cat}: {by_cat[cat]['n']} 款, {by_cat[cat]['sales']:,.0f} 万份")
    missing = CATS - set(by_cat)
    if missing:
        print(f"  !! 缺分类: {'、'.join(sorted(missing))}")
    top = sorted(games, key=lambda g: -g["sales"])[:10]
    print("销量 TOP10:")
    for g in top:
        print(f"  {g['title']} | {g['sales']:,.0f} 万份 | {g['rating']} | {g['year']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
