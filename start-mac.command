#!/bin/bash
cd "$(dirname "$0")"
PORT=8765
URL="http://localhost:$PORT"
echo "Starting Sketch Helper at $URL ..."
(sleep 1 && open "$URL") &
python3 -m http.server "$PORT" --bind 127.0.0.1
