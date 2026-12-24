#!/usr/bin/env python3
"""收口脚本：合并数据分片 + 把扩展模块挂进 index.html + 校验产物完整性。"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
INDEX = ROOT / "index.html"


def run(cmd):
    print("$", " ".join(cmd))
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    sys.stdout.write(r.stdout)
    sys.stderr.write(r.stderr)
    return r.returncode


def merge():
    for script in ("build/merge2.py", "build/merge.py", "build/fix.py"):
        p = ROOT / script
        if p.exists():
            run(["python3", "-I", script])
            break
    else:
        print("!! 未找到 merge.py/fix.py")
        return False
    archive = ROOT / "build" / "archive.py"
    if archive.exists():
        run(["python3", "-I", "build/archive.py"])
    return (ROOT / "data" / "games.js").exists()


def collect(dirname, exts):
    d = SRC / dirname
    if not d.is_dir():
        return [], []
    js = sorted(p for p in d.glob("*.js") if p.name not in ("ext.css",))
    css = sorted(d.glob("*.css"))
    return js, css


def inject():
    if not INDEX.exists():
        print("!! index.html 不存在")
        return False
    html = INDEX.read_text(encoding="utf-8")

    js_dirs = sorted(p.name for p in SRC.glob("ext*") if p.is_dir())
    js_files, css_files = [], []
    for d in js_dirs:
        j, c = collect(d, None)
        js_files += j
        css_files += c

    # 移除旧的自动注入标记块，便于重复执行
    html = re.sub(r"\n?<!-- AUTO-INJECT:START -->.*?<!-- AUTO-INJECT:END -->", "", html, flags=re.S)

    parts = ["\n<!-- AUTO-INJECT:START -->"]
    for css in css_files:
        parts.append(f'<link rel="stylesheet" href="src/{css.parent.name}/{css.name}">')
    for js in js_files:
        parts.append(f'<script src="src/{js.parent.name}/{js.name}" defer></script>')
    manifest = SRC / "manifest.webmanifest"
    if manifest.exists() and "manifest.webmanifest" not in html:
        parts.append('<link rel="manifest" href="src/manifest.webmanifest">')
    archives = ROOT / "data" / "archives.js"
    if archives.exists() and "archives.js" not in html:
        parts.append('<script src="data/archives.js" defer></script>')
    parts.append("<!-- AUTO-INJECT:END -->")

    block = "\n".join(parts)
    if "</head>" in html:
        html = html.replace("</head>", block + "\n</head>", 1)
    else:
        html += block
    INDEX.write_text(html, encoding="utf-8")
    print(f"注入 {len(css_files)} 个样式、{len(js_files)} 个脚本到 index.html")
    return True


def verify():
    games_js = ROOT / "data" / "games.js"
    total = 0
    if games_js.exists():
        raw = games_js.read_text(encoding="utf-8")
        m = re.search(r"window\.GAMES\s*=\s*(\[.*?\]);?\s*$", raw, re.S)
        if m:
            total = len(json.loads(m.group(1)))
    print(f"游戏记录总数: {total}")
    print(f"分片文件数: {len(list((ROOT / 'data').glob('shard-*.json')))}")
    for p in ("src/index.html", "src/styles.css", "src/app.js", "data/games.js"):
        print(f"  {'OK ' if (ROOT / p).exists() else 'MISS'} {p}")
    ext = sorted((ROOT / "src" / "ext").glob("*.js")) + sorted((ROOT / "src" / "ext2").glob("*.js"))
    print(f"扩展模块: {len(ext)} 个 -> {[p.name for p in ext]}")
    return total


if __name__ == "__main__":
    merge()
    inject()
    verify()
