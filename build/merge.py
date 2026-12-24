#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""数据合并与校验脚本。

读取 data/shard-*.json 全部数据分片 -> 字段校验 -> 去重（重复 id / 重复 title）
-> 按 id 排序 -> 输出 data/games.js (window.GAMES = [...];) 与 data/games.json。

用法:
    python3 -I build/merge.py
"""
from __future__ import annotations

import glob
import json
import os
import sys
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
SHARD_GLOB = os.path.join(DATA_DIR, "shard-*.json")
OUT_JS = os.path.join(DATA_DIR, "games.js")
OUT_JSON = os.path.join(DATA_DIR, "games.json")

# ---------------------------------------------------------------- 枚举契约
CATEGORIES = [
    "动作", "射击", "角色扮演", "策略", "模拟经营", "体育竞速",
    "益智休闲", "冒险解谜", "恐怖生存", "格斗", "卡牌棋牌",
    "音舞游戏", "沙盒创造", "MMORPG", "独立佳作", "多人竞技",
]
CATEGORY_SET = set(CATEGORIES)

PLATFORMS = ["PC", "主机", "移动", "VR"]
PLATFORM_SET = set(PLATFORMS)

ACCENTS = [
    "#ff5c5c", "#4cc9f0", "#7bd389", "#ffd166", "#9b5de5",
    "#ff6b6b", "#00d9a3", "#ff9f43", "#f15bb5", "#4895ef",
]
ACCENT_SET = set(ACCENTS)

YEAR_MIN, YEAR_MAX = 2015, 2026

FIELD_ORDER = [
    "id", "title", "titleEn", "category", "sub", "year", "platforms",
    "developer", "publisher", "sales", "downloads", "rating", "reviews",
    "price", "isFree", "tags", "summary", "accent",
]

# ---------------------------------------------------------------- 校验器
rejects = Counter()      # 丢弃原因计数
reject_samples = {}      # 丢弃原因 -> 首个样例


def reject(reason: str, sample: str) -> None:
    rejects[reason] += 1
    reject_samples.setdefault(reason, sample)


def is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def validate(g) -> bool:
    """字段校验：缺字段 / 类型不对 / 枚举值越界的记录返回 False。"""
    if not isinstance(g, dict):
        reject("not_an_object", repr(g)[:120])
        return False

    for k in FIELD_ORDER:
        if k not in g:
            reject("missing_field:" + k, json.dumps(g, ensure_ascii=False)[:120])
            return False

    if not is_int(g["id"]) or g["id"] <= 0:
        reject("bad_id", repr(g["id"])[:120]); return False
    for k in ("title", "titleEn", "category", "sub", "developer", "publisher"):
        if not isinstance(g[k], str) or not g[k].strip():
            reject("bad_string:" + k, repr(g.get(k))[:120]); return False
    if g["category"] not in CATEGORY_SET:
        reject("category_out_of_range", repr(g["category"])[:120]); return False
    if not is_int(g["year"]) or not (YEAR_MIN <= g["year"] <= YEAR_MAX):
        reject("year_out_of_range", repr(g["year"])[:120]); return False
    p = g["platforms"]
    if not isinstance(p, list) or not p or not all(isinstance(x, str) for x in p):
        reject("bad_platforms", repr(p)[:120]); return False
    if not set(p) <= PLATFORM_SET:
        reject("platform_out_of_range", repr(p)[:120]); return False
    if not is_num(g["sales"]) or g["sales"] < 0:
        reject("bad_sales", repr(g["sales"])[:120]); return False
    if not is_num(g["downloads"]) or g["downloads"] < 0:
        reject("bad_downloads", repr(g["downloads"])[:120]); return False
    if not is_num(g["rating"]) or not (0 <= g["rating"] <= 10):
        reject("rating_out_of_range", repr(g["rating"])[:120]); return False
    if not is_int(g["reviews"]) or g["reviews"] < 0:
        reject("bad_reviews", repr(g["reviews"])[:120]); return False
    price = g["price"]
    if price is not None and (not is_num(price) or price < 0):
        reject("bad_price", repr(price)[:120]); return False
    if not isinstance(g["isFree"], bool):
        reject("bad_isFree", repr(g["isFree"])[:120]); return False
    if g["isFree"] and price is not None:
        reject("free_with_price", repr(price)[:120]); return False
    tags = g["tags"]
    if (not isinstance(tags, list) or not all(isinstance(t, str) and t for t in tags)
            or not (3 <= len(tags) <= 5)):
        reject("bad_tags", repr(tags)[:120]); return False
    s = g["summary"]
    if not isinstance(s, str) or not (40 <= len(s) <= 90):
        reject("bad_summary", repr(s)[:120]); return False
    if g["accent"] not in ACCENT_SET:
        reject("accent_out_of_range", repr(g["accent"])[:120]); return False
    return True


# ---------------------------------------------------------------- 主流程
def main() -> int:
    files = sorted(glob.glob(SHARD_GLOB))
    if not files:
        print("!! 未找到任何数据分片:", SHARD_GLOB)
        return 1

    raw = []
    unreadable = 0
    for path in files:
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, json.JSONDecodeError) as e:
            unreadable += 1
            print("!! 跳过无法解析的分片 %s: %s" % (os.path.basename(path), e))
            continue
        if not isinstance(data, list):
            unreadable += 1
            print("!! 跳过非数组分片:", os.path.basename(path))
            continue
        raw.extend(data)

    print("=" * 60)
    print("读取分片文件 : %d 个（解析失败跳过 %d 个）" % (len(files), unreadable))
    print("原始记录条数 : %d" % len(raw))

    # 1) 字段校验
    valid = []
    for g in raw:
        if validate(g):
            valid.append(g)
    print("校验通过条数 : %d" % len(valid))
    if rejects:
        print("校验丢弃明细 :")
        for reason, cnt in rejects.most_common():
            print("   - %-28s %5d  例: %s" % (reason, cnt, reject_samples.get(reason, "")))
    else:
        print("校验丢弃明细 : 无")

    # 2) 去重 id：同 id 保留销量最高的一条
    by_id = defaultdict(list)
    for g in valid:
        by_id[g["id"]].append(g)
    after_id = []
    for gid, items in by_id.items():
        if len(items) > 1:
            items.sort(key=lambda x: (x["sales"], x["rating"], x["reviews"]), reverse=True)
            reject("duplicate_id", "id=%s 保留 sales=%s" % (gid, items[0]["sales"]))
        after_id.append(items[0])
    print("去重 id 后   : %d（移除 %d）" % (len(after_id), len(valid) - len(after_id)))

    # 3) 去重 title：同 title 保留销量最高的一条
    by_title = defaultdict(list)
    for g in after_id:
        by_title[g["title"]].append(g)
    final = []
    for title, items in by_title.items():
        if len(items) > 1:
            items.sort(key=lambda x: (x["sales"], x["rating"], x["reviews"]), reverse=True)
            reject("duplicate_title", "%s 保留 id=%s sales=%s" % (title, items[0]["id"], items[0]["sales"]))
        final.append(items[0])
    print("去重 title 后: %d（移除 %d）" % (len(final), len(after_id) - len(final)))

    # 4) 按 id 排序并规范字段顺序
    final.sort(key=lambda x: x["id"])
    final = [{k: g[k] for k in FIELD_ORDER} for g in final]

    # 5) 输出
    payload = json.dumps(final, ensure_ascii=False, separators=(",", ":"))
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        f.write(json.dumps(final, ensure_ascii=False, indent=2))
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write("window.GAMES = " + payload + ";\n")

    # 6) 统计
    cats = Counter(g["category"] for g in final)
    plats = Counter(p for g in final for p in g["platforms"])
    years = sorted({g["year"] for g in final})
    top5 = sorted(final, key=lambda x: (-x["sales"], -x["rating"], x["id"]))[:5]

    print("=" * 60)
    print("输出文件:")
    for path in (OUT_JS, OUT_JSON):
        print("   %s  (%d bytes)" % (path, os.path.getsize(path)))
    print("总条数       : %d" % len(final))
    print("年份范围     : %d - %d" % (years[0], years[-1]))
    print("平台分布     : %s" % dict(plats))
    print("分类计数:")
    for c in CATEGORIES:
        print("   %-8s %4d" % (c, cats.get(c, 0)))
    extra = set(cats) - CATEGORY_SET
    if extra:
        print("   未知分类:", extra)
    print("销量最高前 5 :")
    for i, g in enumerate(top5, 1):
        print("   %d. %-16s %-8s %5d 万份  评分 %.1f" % (i, g["title"], g["year"], g["sales"], g["rating"]))
    print("=" * 60)
    return 0


if __name__ == "__main__":
    sys.exit(main())
