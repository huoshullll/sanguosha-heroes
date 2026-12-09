@echo off
cd /d %~dp0
echo 已在 http://127.0.0.1:8099/ 启动，关闭本窗口即停止
python -m http.server 8099 --bind 127.0.0.1
pause
