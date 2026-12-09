#!/bin/bash
# 本地预览：双击运行（macOS）或在终端执行 ./启动本地预览.command
# 站点是纯静态的，但必须用 http 起服务，直接双击 index.html（file://）会因浏览器限制读不到 JSON。
cd "$(dirname "$0")"
PORT=8099
echo "已在 http://127.0.0.1:$PORT/ 启动，按 Ctrl+C 停止"
python3 -m http.server $PORT --bind 127.0.0.1
