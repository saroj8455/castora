<p align="center"><img src="build/icon.png" width="96" alt="Castora" /></p>

# Castora, by DevAPIHub

Castora is a desktop screen recorder and editor for Windows. You record your screen with your voice and webcam. Castora then gives the video a polished look: automatic zoom on your clicks, backgrounds, a styled webcam bubble and captions. You can export it as MP4 (up to 4K60) or GIF.

Website: https://devapihub.cloud

## Features
- **Record:** a full screen, a selected area or a window, system audio and microphone, and your webcam. Includes a countdown, pause, a floating control bar that stays out of the video, global hotkeys and a tray menu.
- **Edit:**
  - automatic zoom from your clicks, with cursor follow, plus manual zooms
  - backgrounds: wallpapers, gradients, colors or your own image
  - padding, rounded corners, shadow, aspect ratio (16:9, 9:16, 1:1, 4:5, 4:3) and crop
  - webcam shape, size and position, with on-device background blur or color
  - cursor highlight and click ripples
  - timeline trim, split and delete, undo/redo, and style presets
- **Export:** MP4 (H.264/AAC, 720p to 4K, 24/30/60 fps) and GIF, then copy the file straight to the clipboard. Export uses the computer's built-in video encoder (hardware where available).
- **Audio:** one-click "Enhance voice" (on-device RNNoise noise removal) and volume.
- **Local-only:** no cloud, no telemetry. Interrupted recordings are recovered automatically.
- **AI:** captions with word-by-word highlighting, transcript editing (cut a sentence out of the video), one-click filler-word removal and SRT export. Captions need a Gemini (or OpenAI) API key.

## Quick start
```powershell
npm install            # also copies browser libraries into src/renderer/vendor
copy .env.example .env # optional: add GEMINI_API_KEY for captions
npm start
npm run selftest       # automated end-to-end check (exit code 0 = pass)
npm run selftest:ai    # real caption API check (needs a key in .env)
npm run notices        # regenerate third-party license notices
npm run dist:win       # build the Windows installer into dist/
```
Requirements: Windows 10 (2004+) or 11, and Node.js 20 or newer.

Recordings are saved to `%USERPROFILE%\Videos\Castora\<date_time>\`. Exports go to `…\Castora\Exports\` by default.

## Docs
- [AGENTS.md](AGENTS.md): rules for AI agents and contributors. [CLAUDE.md](CLAUDE.md): Claude Code specifics.
- [MEMORY.md](MEMORY.md): live status and what to do next.
- [docs/](docs/README.md): architecture, editor internals, roadmap, features, IPC, data format, decisions, testing, legal.

© 2026 DevAPIHub. All rights reserved.
