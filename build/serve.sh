#!/usr/bin/env bash
# 启动 game-arcade 静态服务（端口 8080）
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8080}"

cd "$ROOT_DIR"

echo "==> game-arcade: serving $ROOT_DIR at http://localhost:$PORT/"
exec python3 -m http.server "$PORT"
