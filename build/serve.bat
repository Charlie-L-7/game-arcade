@echo off
REM 启动 game-arcade 静态服务（端口 8080）
setlocal
set "ROOT_DIR=%~dp0.."
set "PORT=8080"

cd /d "%ROOT_DIR%"
echo ==^> game-arcade: serving %ROOT_DIR% at http://localhost:%PORT%/
python -m http.server %PORT%
endlocal
