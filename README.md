# Sketch Helper

A lightweight, 100% local, cross-platform (Windows & Mac) web app for timed figure/reference sketching.

## Quick Start

### Windows
Double-click **`start-windows.bat`** — it starts a zero-dependency local server on `http://localhost:8765` and opens your browser automatically.

### Mac
Double-click **`start-mac.command`** (if macOS asks for permission the first time, run `chmod +x start-mac.command` in Terminal).

> **Tip (Chrome App Window):** Once open in Chrome at `http://localhost:8765`, click the **Install** icon in Chrome's address bar (or Menu → *Cast, save, and share* → *Install page as app*) to open Sketch Helper in its own clean standalone window.

## Features

1. **Reference Slideshow + Subfolder Support**
   - Click **Folder** and select your reference directory (e.g. `C:\Users\theru\Desktop\Ref\Figure`).
   - All subfolders are scanned automatically; use the dropdown to filter to a specific subfolder or practice from all of them.
   - Presets (`30s`, `1m`, `5m`, `10m`) or custom interval, Shuffle, Hide Done, Flip Horizontal (`H`), Grayscale (`G`), and optional chime.
2. **Independent Long Session Timer**
   - Always visible in the top bar; runs completely independently of the reference interval timer.
   - Switch between **Countdown** and **Stopwatch**, pause/resume anytime, and click **+ Log** to add elapsed minutes to today's notebook.
3. **Finished List & Daily Notebook (Simple JSON)**
   - Click **Mark Finished** (`F`) to record completed image paths.
   - Use **Daily Notebook** to track practice minutes and free-text notes per day.
   - Click **Local Only** in the top-right to link a local `sketch-data.json` file for automatic saving on disk (or use **Export** / **Import** anytime).
