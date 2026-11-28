#!/bin/bash
cd "$(dirname "$0")"
PORT=8765
URL="http://localhost:$PORT"

echo "Starting Sketch Helper at $URL ..."
(sleep 1 && open "$URL") &

if command -v python3 >/dev/null 2>&1; then
  python3 -m http.server "$PORT" --bind 127.0.0.1
elif /usr/bin/ruby -rwebrick -e '' >/dev/null 2>&1; then
  /usr/bin/ruby -run -e httpd . -p "$PORT"
elif command -v npx >/dev/null 2>&1; then
  npx --yes serve -l "$PORT" .
else
  echo "No local HTTP server found (python3, ruby webrick, or npx)."
  echo "Tip: You can also host this folder on GitHub Pages (zero install on Mac/Windows)."
  exit 1
fi
