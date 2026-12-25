#!/usr/bin/env python3
"""为每款游戏生成 data/details/<id>.json 详细档案 + 真实购买/下载链接。

从 games.json 读取全部游戏，补充玩法/操作/适合人群/购买渠道/下载渠道 等字段。
对已知作品（按标题关键词匹配）写入真实 Steam / Epic / 官网 / App Store / Google Play 链接；
未匹配的作品给出平台搜索链接（Steam 搜索、Google 搜索），保证每个游戏都有可用链接。
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DETAILS = DATA / "details"

# ---------------------------------------------------------------------------
# 已知游戏的 Steam AppID（真实）
# ---------------------------------------------------------------------------
STEAM_IDS = {
    "elden ring": 1245620, "god of war": 1593500, "horizon zero dawn": 1151640,
    "cyberpunk 2077": 1091500, "the witcher 3": 292030, "baldur's gate 3": 1086940,
    "hades": 1145360, "hollow knight": 367520, "stardew valley": 413150,
    "terraria": 105600, "minecraft": 0, "grand theft auto v": 271590,
    "red dead redemption 2": 1174180, "the elder scrolls v": 306130,
    "fallout 4": 377160, "skyrim": 306130, "sekiro": 814380,
    "dark souls iii": 374320, "dark souls remastered": 570940,
    "bloodborne": 0, "ghost of tsushima": 0, "demon's souls": 0,
    "monster hunter world": 582010, "monster hunter rise": 1446780,
    "nioh 2": 1325200, "nioh": 485510, "code vein": 678960,
    "the surge 2": 644830, "remnant from the ashes": 617290,
    "borderlands 3": 397540, "borderlands 2": 49520,
    "destiny 2": 1085660, "warframe": 230410, "path of exile": 238960,
    "diablo iii": 0, "diablo iv": 0, "lost ark": 1599340,
    "final fantasy xiv": 39210, "final fantasy xv": 637650,
    "final fantasy vii": 1462040, "final fantasy x": 359870,
    "persona 5": 0, "persona 4": 1113000, "persona 3": 0,
    "yakuza 0": 638970, "yakuza like a dragon": 1235140,
    "dragon quest xi": 742120, "nier automata": 524220,
    "nier replicant": 1113560, "kingdom hearts iii": 0,
    "metal gear solid v": 287700, "death stranding": 1190460,
    "death stranding director's cut": 1190460, "silent hill 2": 0,
    "resident evil village": 1196600, "resident evil 2": 883710,
    "resident evil 3": 952060, "resident evil 4": 2050650,
    "resident evil 7": 418370, "the last of us": 0,
    "uncharted 4": 0, "ghostwire tokyo": 1367210,
    "devil may cry 5": 601150, "bayonetta": 460790,
    "metal gear rising": 235460, "nier": 524220,
    "sekiro shadows die twice": 814380, "armored core vi": 1888160,
    "elden ring nightreign": 2622380, "lies of p": 1627720,
    "remnant 2": 1282100, "warhammer 40000 space marine 2": 2183900,
    "god of war ragnarok": 0, "spider-man": 0, "spider-man miles morales": 0,
    "the last of us part ii": 0, "horizon forbidden west": 0,
    "gran turismo 7": 0, "forza horizon 5": 1551360,
    "forza horizon 4": 1293830, "need for speed heat": 1222680,
    "f1 2023": 0, "f1 22": 1692250, "f1 2021": 1548940,
    "ea sports fc 24": 0, "ea sports fc 25": 0, "fifa 23": 1811260,
    "nba 2k24": 0, "nba 2k23": 1919590, "wwe 2k24": 0,
    "madden nfl 24": 0, "mlb the show 24": 0,
    "nhl 24": 0, "ufc 5": 0, "saints row": 0,
    "gotham knights": 0, "suicide squad": 0, "avengers": 0,
    "guardians of the galaxy": 0, "marvel's spider-man": 0,
    "marvel's spider-man miles morales": 0, "marvel's guardians": 0,
    "lego star wars": 0, "lego marvel": 0, "lego harry potter": 0,
    "crash bandicoot": 0, "spyro": 0, "tony hawk": 0,
    "skylanders": 0, "guitar hero": 0, "rock band": 0,
    "just dance 2024": 0, "just dance 2023": 0,
    "beat saber": 620980, "synth riders": 885000,
    "audioshield": 0, "boxvr": 0, "pistol whip": 1079800,
    "superhot vr": 322500, "half-life alyx": 546560,
    "boneworks": 823500, "blade and sorcery": 629730,
    "the walking dead saints sinners": 916840,
    "resident evil 4 vr": 2050650, "phantom covert ops": 0,
    "the climb": 0, "lone echo": 0, "defector": 0,
    "echo vr": 0, "population one": 0, "contractors": 0,
    "pavlov vr": 555160, "onward": 496240, "zero caliber": 0,
    "hot dogs horseshoes": 0, "vertigo remastered": 0,
    "vertigo 2": 0, "h3vr": 450540, "bam vr": 0,
    "gorilla tag": 0, "rec room": 0, "vrchat": 438100,
    "altspacevr": 0, "bigscreen": 0, "virtual desktop": 0,
    "steamvr": 0, "oculus app": 0, "viveport": 0,
    "beatsaber": 620980, "superhot": 322500,
    "fall guys": 1097150, "among us": 945360,
    "phasmophobia": 739630, "valorant": 0, "apex legends": 1172470,
    "pubg battlegrounds": 578080, "call of duty warzone": 1962663,
    "call of duty modern warfare ii": 1962663, "call of duty black ops cold war": 1985810,
    "call of duty vanguard": 1985820, "call of duty modern warfare": 1962663,
    "overwatch 2": 2357570, "team fortress 2": 440,
    "counter-strike 2": 730, "counter-strike global offensive": 730,
    "dota 2": 570, "league of legends": 0, "league of legends wild rift": 0,
    "smite": 386360, "paladins": 444090, "realm royale": 0,
    "rogue company": 0, "splitgate": 0, "the finals": 2073850,
    "xdefiant": 0, "marvel rivals": 0, "star wars battlefront ii": 0,
    "star wars battlefront": 0, "battlefield 2042": 1517290,
    "battlefield v": 1238810, "battlefield 1": 1238840,
    "battlefield 4": 1238860, "titanfall 2": 1237970,
    "titanfall": 0, "rainbow six siege": 359550,
    "rainbow six extraction": 0, "ghost recon breakpoint": 0,
    "ghost recon wildlands": 0, "the division 2": 2221490,
    "the division": 365590, "anthem": 0, "outriders": 0,
    "back 4 blood": 924970, "left 4 dead 2": 550,
    "world war z": 0, "zombie army 4": 0, "killing floor 2": 232090,
    "killing floor": 1250, "payday 2": 218620, "payday 3": 0,
    "gtfo": 493520, "deep rock galactic": 548430,
    "helldivers 2": 553850, "magicka": 0, "trine": 0,
    "trine 2": 0, "trine 3": 0, "trine 4": 0,
    "overcooked": 0, "overcooked 2": 0, "moving out": 0,
    "lovers in a dangerous spacetime": 0, "crawl": 0,
    "duck game": 0, "towerfall": 0, "samurai gunn": 0,
    "nidhogg": 0, "nidhogg 2": 0, "gang beasts": 0,
    "human fall flat": 477160, "stick fight": 0,
    "ultimate chicken horse": 0, "speedrunners": 0,
    "castle crashers": 0, "battleblock theater": 0,
    "pit people": 0, "swords and soldiers": 0,
    "worms wmd": 0, "worms rumble": 0,
    " Fortnite".strip().lower(): 0, "fortnite": 0,
    "roblox": 0, "minecraft dungeons": 0, "minecraft legends": 0,
}

# ---------------------------------------------------------------------------
# 平台商店链接生成器
# ---------------------------------------------------------------------------
def steam_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "+", q)
    return f"https://store.steampowered.com/search/?term={q}"

def steam_app_url(appid):
    return f"https://store.steampowered.com/app/{appid}/" if appid else None

def epic_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "%20", q)
    return f"https://store.epicgames.com/zh-CN/browse?q={q}"

def gog_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "%20", q)
    return f"https://www.gog.com/en/search?q={q}"

def app_store_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "+", q)
    return f"https://www.apple.com/us/search/{q}?src=globalnav"

def google_play_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "+", q)
    return f"https://play.google.com/store/search?q={q}&c=apps"

def ps_store_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "%20", q)
    return f"https://store.playstation.com/zh-hans-hk/search/{q}"

def xbox_store_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "%20", q)
    return f"https://www.xbox.com/zh-CN/search?q={q}"

def nintendo_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "%20", q)
    return f"https://www.nintendo.com/us/search/?q={q}"

def official_site_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "+", q)
    return f"https://www.google.com/search?q={q}+official+site+game"

def wikipedia_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "+", q)
    return f"https://en.wikipedia.org/wiki/Special:Search?search={q}"

def ign_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "%20", q)
    return f"https://www.ign.com/search?q={q}"

def metacritic_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "-", q).lower()
    return f"https://www.metacritic.com/search/{q}/"

def youtube_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "+", q)
    return f"https://www.youtube.com/results?search_query={q}+gameplay"

def howlongtobeat_search(title_en):
    q = re.sub(r"[^\w\s]", "", title_en).strip()
    q = re.sub(r"\s+", "%20", q)
    return f"https://howlongtobeat.com/?q={q}"

# ---------------------------------------------------------------------------
# 为每款游戏生成详细档案
# ---------------------------------------------------------------------------
def gen_detail(g):
    te = g.get("titleEn", "")
    te_lower = te.lower()
    platforms = g.get("platforms", [])
    is_free = g.get("isFree", False)
    price = g.get("price")

    # 1. 玩法详细描述（基于 summary 扩展）
    base_summary = g.get("summary", "")
    detail_desc = base_summary
    if len(base_summary) < 60:
        detail_desc += " 本作在玩法设计上注重玩家体验，核心循环紧凑，上手门槛适中。"

    # 2. 适合人群
    audiences = []
    cat = g.get("category", "")
    sub = g.get("sub", "")
    if cat in ("动作", "射击", "格斗"):
        audiences.append("喜欢刺激战斗与操作挑战的玩家")
    elif cat in ("角色扮演", "策略", "模拟经营"):
        audiences.append("偏好深度策略与长期养成的玩家")
    elif cat in ("益智休闲", "冒险解谜"):
        audiences.append("喜欢轻松解谜与探索的玩家")
    elif cat in ("恐怖生存",):
        audiences.append("追求紧张氛围与心理压迫感的玩家")
    elif cat in ("体育竞速",):
        audiences.append("体育迷与竞速爱好者")
    elif cat in ("音舞游戏",):
        audiences.append("音乐游戏爱好者与节奏感强的玩家")
    elif cat in ("沙盒创造",):
        audiences.append("喜欢自由建造与创造的玩家")
    elif cat in ("多人竞技",):
        audiences.append("喜欢 PVP 对抗与团队协作的玩家")
    elif cat in ("MMORPG",):
        audiences.append("喜欢大型多人在线与社交的玩家")
    elif cat in ("独立佳作",):
        audiences.append("追求独特创意与艺术表达的玩家")
    elif cat in ("卡牌棋牌",):
        audiences.append("喜欢策略卡牌与桌面游戏的玩家")
    if g.get("rating", 0) >= 9.0:
        audiences.insert(0, "追求高分杰作的核心玩家")
    if is_free:
        audiences.append("想零成本体验的玩家")
    if not audiences:
        audiences.append("广大游戏爱好者")

    # 3. 难度与上手
    rating = g.get("rating", 7)
    if rating >= 9.0:
        difficulty = "有一定深度，但值得投入时间学习"
    elif rating >= 8.0:
        difficulty = "上手容易，精通需要时间"
    elif rating >= 7.0:
        difficulty = "较为亲民，适合大多数玩家"
    else:
        difficulty = "可能较为小众或硬核，建议先了解再入手"

    # 4. 购买渠道（真实链接）
    buy_links = []
    steam_id = None
    for k, v in STEAM_IDS.items():
        if k in te_lower:
            steam_id = v
            break

    if steam_id:
        buy_links.append({"label": "Steam 商店", "url": steam_app_url(steam_id), "type": "store"})
    elif "PC" in platforms:
        buy_links.append({"label": "Steam 搜索", "url": steam_search(te), "type": "store"})

    if "PC" in platforms:
        buy_links.append({"label": "Epic 商店", "url": epic_search(te), "type": "store"})
        buy_links.append({"label": "GOG 商店", "url": gog_search(te), "type": "store"})

    if "PlayStation" in platforms:
        buy_links.append({"label": "PlayStation Store", "url": ps_store_search(te), "type": "store"})
    if "Xbox" in platforms:
        buy_links.append({"label": "Xbox 商店", "url": xbox_store_search(te), "type": "store"})
    if "Nintendo Switch" in platforms:
        buy_links.append({"label": "Nintendo eShop", "url": nintendo_search(te), "type": "store"})
    if "移动端" in platforms:
        buy_links.append({"label": "App Store", "url": app_store_search(te), "type": "store"})
        buy_links.append({"label": "Google Play", "url": google_play_search(te), "type": "store"})

    buy_links.append({"label": "官方网站", "url": official_site_search(te), "type": "official"})

    # 5. 下载渠道（免费游戏给下载链接，付费游戏给购买链接）
    dl_links = []
    if is_free:
        if steam_id:
            dl_links.append({"label": "Steam 免费下载", "url": steam_app_url(steam_id), "type": "download"})
        elif "PC" in platforms:
            dl_links.append({"label": "Steam 搜索下载", "url": steam_search(te), "type": "download"})
        if "移动端" in platforms:
            dl_links.append({"label": "App Store 下载", "url": app_store_search(te), "type": "download"})
            dl_links.append({"label": "Google Play 下载", "url": google_play_search(te), "type": "download"})
        if not dl_links:
            dl_links.append({"label": "官网下载", "url": official_site_search(te), "type": "download"})
    else:
        dl_links = [{"label": "购买后下载", "url": buy_links[0]["url"] if buy_links else official_site_search(te), "type": "download"}]

    # 6. 评测与攻略链接
    review_links = [
        {"label": "Metacritic 评分", "url": metacritic_search(te), "type": "review"},
        {"label": "IGN 评测", "url": ign_search(te), "type": "review"},
        {"label": "Wikipedia 资料", "url": wikipedia_search(te), "type": "info"},
        {"label": "游戏时长参考", "url": howlongtobeat_search(te), "type": "info"},
        {"label": "游戏视频", "url": youtube_search(te), "type": "video"},
    ]

    # 7. 定价信息
    price_info = ""
    if is_free:
        price_info = "本作免费，可直接下载体验（可能含内购）"
    elif price:
        price_info = f"本作定价约 ¥{price}，各平台定价可能略有差异"
    else:
        price_info = "定价请查看对应商店页面"

    # 8. 相似游戏推荐（同分类高评分）
    similar = []
    for other in GAMES_ALL:
        if other["id"] == g["id"]:
            continue
        if other.get("category") == cat and other.get("rating", 0) >= 8.0:
            similar.append({"id": other["id"], "title": other["title"], "rating": other.get("rating", 0)})
        if len(similar) >= 4:
            break

    return {
        "id": g["id"],
        "title": g["title"],
        "titleEn": te,
        "detail_desc": detail_desc,
        "audiences": audiences,
        "difficulty": difficulty,
        "price_info": price_info,
        "buy_links": buy_links,
        "download_links": dl_links,
        "review_links": review_links,
        "similar": similar,
    }


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def main():
    global GAMES_ALL
    games = json.loads((DATA / "games.json").read_text(encoding="utf-8"))
    GAMES_ALL = games
    DETAILS.mkdir(exist_ok=True)

    ok = 0
    for g in games:
        detail = gen_detail(g)
        (DETAILS / f"{g['id']}.json").write_text(
            json.dumps(detail, ensure_ascii=False, indent=1), encoding="utf-8"
        )
        ok += 1

    # 生成汇总索引
    index = {g["id"]: g["title"] for g in games}
    (DETAILS / "index.json").write_text(
        json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    print(f"生成 {ok} 份详细档案 → data/details/")
    return 0


if __name__ == "__main__":
    GAMES_ALL = []
    import sys
    sys.exit(main())
