#!/bin/sh
# Starts the demo on this computer at http://localhost:8000 (no internet needed).
# macOS: double-click. Linux: run ./start-demo.command
cd "$(dirname "$0")"
PORT=8000
( sleep 1; (open "http://localhost:$PORT/" 2>/dev/null || xdg-open "http://localhost:$PORT/" 2>/dev/null) ) &
if command -v python3 >/dev/null 2>&1; then exec python3 -m http.server $PORT
elif command -v python >/dev/null 2>&1; then exec python -m http.server $PORT
else echo "Python was not found. Open the GitHub Pages link instead."; fi
