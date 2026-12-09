# MEMORY.md: project working memory

> The handoff file between sessions. Keep it short and current, with the newest session-log entries at the top.
> Long-lived facts belong in `docs/`. This file holds *state*.

## Current status (2026-12-09, v0.2.0 feature-complete; owner closed the project for now)
- **State:** All agent-doable recording work is done, including P1-15a. On 2026-12-09 the owner chose to **skip the remaining Editor and AI follow-ups** (P2-09, P2-13a, P2-14a, P2-15a, P2-16c, P2-17b, P4-05, P4-06c, P4-07) and finish. They stay open in the ROADMAP for a future session. Only start them if the owner asks.
- **Source:** public GitHub repo https://github.com/saroj8455/castora (branch `main`, first pushed 2026-12-09). It has no LICENSE file, so all rights are reserved. Never commit `.env`, `dist/` or the license private key (they live outside git or are ignored).
- **Left for the owner (not agent work):** P6-08 sales/delivery + `LICENSE_ENFORCED`, P6-01b trademark, P6-02 code signing, P6-06b privacy policy, P6-03 auto-update hosting, P6-07 macOS.

## History of the status (2026-12-08, end of session 3)
- **Product:** **Castora by DevAPIHub** (https://devapihub.cloud). Package `castora` 0.2.0, appId `cloud.devapihub.castora`.
- **Owner decisions:** **local-only** (no S3/cloud/telemetry, Phase 5 dropped, ADR-015). Owner has a **Gemini** key (`GEMINI_API_KEY` in `.env`), no OpenAI key.
- **Done:** Phase 1 recording, Phase 2 editor core, Phase 3 export core, and in session 3:
  - Gemini captions (default provider) + filler-word removal (P4-01/P4-08), verified against the real API
  - Voice clarity: RNNoise + EQ + compressor, Audio tab with volume (P4-03)
  - Webcam background blur/color via MediaPipe (P4-04)
  - Copy exported file to clipboard (P3-07); area selection before recording (P1-11); crash recovery (P1-13)
  - THIRD_PARTY_NOTICES + About links (P6-05); local error log (P6-06a); renderer network block
  - Offline license keys + trial + watermark (P6-04, enforcement OFF); segmentation worker (P4-09); quick export (P3-10)
  - Clip speed 0.25x–4x with pitch-preserving export audio (P2-13)
  - Text/arrow/box/blur overlays with an Overlay track and on-preview dragging (P2-17)
  - On-device captions, no key needed (Whisper base via transformers.js; model downloaded on request, hash-pinned; P4-06, ADR-021)
  - Separate mic and system-audio tracks with their own volumes (P2-16a, schema 5)
  - Window recordings get cursor effects/auto-zoom: client area tracked over time, resized windows letterboxed, tracking from frame one (P1-15/P1-15a, schema v4)
- **Owner's license private key:** `%USERPROFILE%\.castora-license\private-key.pem` (created 2026-12-08). Must be backed up; never commit/ship.
- **Verification:** `npm run selftest` covers all of the above (3/3 green runs). `npm run selftest:ai` is green with Gemini. Last installer: see the session log.

## Next up
1. Nothing scheduled for the agent (see Current status). If the owner reopens work: P2-13a, P2-16c, P2-14a, P2-15a, P4-06c, P2-17b, P4-07, P2-09 (research). Installer rebuilt 2026-12-09 after P1-15a; packaged `--selftest --with-asr` green.
2. **P6-08** key sales/delivery flow; owner decides `LICENSE_ENFORCED` (owner decision, not agent work).
3. **Phase 6:** trademark check, code signing, auto-update (must be local-friendly: a static update feed is fine), privacy policy (P6-06b).

## Known issues / limitations
- **Overlays are static in screen space.** Blur boxes don't track content that scrolls/moves; split the time range or adjust. Zoom ease and cursor smoothing run in source time, so on a 2x clip they're twice as fast (P2-13a).
- **The cursor is baked into the video.** Chromium ignores `cursor: 'never'` (tested). Cursor effects are overlays, so there's no cursor hiding, resizing or smoothing (P2-09).
- **Voice clarity is speech-tuned.** On schema 5+ recordings it runs on the mic track only. Older recordings have the mic mixed into the screen audio, so there it also suppresses music in system audio.
- **Webcam blur costs ≈40 ms/frame (CPU) in a worker.** Preview stays smooth (mask a frame or two behind while playing); export with a webcam + effect is slower but exact.
- **Gemini word timings are interpolated** inside ≤8-word segments (`wordTimingsEstimated`), so the word highlight is approximate.
- **Window recordings made before schema v4 have no cursor mapping.** New ones track the client area through a PowerShell helper (P1-15). If PowerShell is blocked by policy, cursor effects for that recording are simply off. A window resized while recording shows black bars (letterbox) for the part with a different aspect (P1-15a).
- **Camera and screen start a few ms apart.** That's fine in practice. Camera time = screen media time.
- **GIF export holds the whole GIF in memory.** Long or large GIFs can be huge, and the UI warns above 30 s.
- **Long transcriptions:** Gemini uses the Files API above 14 MB (no hard limit tested beyond the fixture); OpenAI has a 25 MB limit (~100 min). Chunking is P4-07.
- **The installer is unsigned**, so SmartScreen warns (P6-02).

## Gotchas learned (save future debugging time)
- **The owner runs the installed Castora** (`C:\Program Files\Castora`). It holds the single-instance lock, so `npx electron . --selftest` silently exits at once. Don't kill the owner's app: run tests with a separate profile, `electron . --selftest --user-data-dir=<scratchpad>\ud`. Recordings still go to `Videos\Castora` (clean up as usual).
- **Window capture = client area only**, and resizing changes the frame size mid-stream (measured, P1-15a). desktopCapturer window ids are `window:<HWND>:<n>` and `<n>` isn't always 0. Windows hidden from the taskbar aren't listed as sources.
- **Main-process downloads must use Node `fetch`, not `electron.net`:** the window session blocks all http(s) (ADR-015), and `net.fetch` goes through it (`ERR_BLOCKED_BY_CLIENT`).
- **Throwaway Electron scripts:** run `node_modules/electron/dist/electron.exe <script.js>` directly, log to a file, and add a hard `setTimeout(app.exit)`. Don't build JS with Python string escapes (`
` and backticks get mangled); use the Write tool.
- **Self-test uses Chromium fake media devices** (`--selftest` only): the main export now includes a (synthetic) webcam track. Real-device behaviour still needs the manual checklist.
- **Sandboxed preload can't `require` local files.** IPC channel names are therefore duplicated in `preload.js`.
- **Electron 45 `console-message`** uses the event object (`event.level`, `event.message`).
- **`npm run dist:win`:**
  - needs `"npmRebuild": false`, because uiohook-napi is N-API with prebuilds and there's no Visual Studio here
  - fails if `win.publisherName` is set (removed in electron-builder 26)
- **Dynamic `import()` paths:** relative to the *script file* in classic scripts, but relative to the *page* inside `executeJavaScript`.
- **MediaRecorder WebM has no duration or cues.** We remux to MP4 right after recording (`shared/postprocess.mjs`).
- **The timeline DOM rebuilds on every store update.** Drag listeners must be on `window`, and inspector panels with inputs must only rebuild when their data identity changes.
- **`style-src 'unsafe-inline'` is needed in the editor CSP** because elements get `style="…"` attributes. There's no remote content.
- **Opus compresses silence to a few hundred bytes.** Check file headers, not sizes, in tests.
- **The OpenAI word-timestamp parameter is `timestamp_granularities[]`.**
- **RNNoise worklet outputs silence until its WASM is loaded** (async). Offline renders finish first unless you wait: `rnnoise-ready-shim.js` posts `castora:ready`. Wet-path latency is 1280 frames (measured, not computed).
- **Chromium's DynamicsCompressor has automatic makeup gain.** An extra gain stage lifted the noise floor.
- **Windows capture may deliver its first frame >1 s late** and only sends frames on change. The recorder waits for the first frame; thumbnails are taken relative to the first timestamp.
- **`Set-Clipboard -LiteralPath` silently does nothing** from a child process; use .NET `Clipboard.SetFileDropList` in `powershell -STA`. PowerShell 7 lacks `Get-Clipboard -Format`.
- **`executeJavaScript` into a window that closes itself** rejects with "Render frame was disposed"; don't await it.
- **MediaPipe Tasks contains a usage-metrics logger** (`odml.pa.googleapis.com`); blocked by CSP + the session webRequest block. Its glog output arrives as console warnings/errors (filtered in windows.js).
- **MediaPipe in a module worker** needs the ES-module WASM loader (`forVisionTasks(dir, true)`); that loader does NOT work on a page (it's injected as a classic <script>). So all segmentation lives in the worker.
- **When scripting doc edits from bash**, don't use sed with `&`/`|` or backticks in pwsh strings inside bash double quotes; use the Edit tool.

## Session log
- **2026-12-09 (8):** P1-15a window edge cases (client-area tracking, letterbox of resized frames in compositor + cursor model, pre-started helper: ready in 19 ms; selftest `windowRecording` records a real window and checks pixels). Owner skipped the remaining Editor/AI follow-ups and closed the project; docs, AGENTS.md and CLAUDE.md updated. Installer rebuilt.
- **2026-12-09 (7):** P4-06b piece-by-piece ASR decoding (bounded memory). P2-16b Library player plays the mic track. P4-06a transcription cancel. P4-06 on-device captions (ADR-021; `npm run selftest:asr` green: 24 words, 6/6 keywords, 6 s). The model sits in `%APPDATA%\Castora\models` on the dev machine (left there; remove from the Captions tab). Packaged self-test with ASR green (fixture read from the working folder since test files aren't packaged). P2-16a separate mic track (`mic.webm`, `audio-mix.js`, schema 5; export audio decoded to confirm the mic is in it). P1-15 window source geometry (`windowTracker.js` PowerShell/DWM helper, `cursor.windowBounds`, schema v4, cursor-model maps window recordings; selftest moves a real window).
- **2026-12-09 (6):** P3-09 WebM/HEVC export; `--open-export` dev flag. P3-08 closed by measurement (ADR-020). P2-17a title cards (`title` overlay type, drawTitleCards in the compositor, selftest pixel check + in the export).
- **2026-12-08 (5):** P2-14 interactive crop (C key, `--crop` dev flag); fixed overlay selection being cleared on every edit. P2-15 webcam layout segments (camera overlay type). P2-16 per-clip volume/mute + fades (export RMS verified). P1-14 hotkey recorder (+ `hotkeys:suspend` channel). P1-16 robustness (disk guard, length cap, device unplug; selftest now records with fake mic+webcam via `use-fake-device-for-media-stream` in --selftest only). P1-17 recording border (verified absent from the video by pixel sampling). Default Electron menu bar removed (Menu.setApplicationMenu(null)). P2-17 overlays (text/arrow/box/blur, Overlays tab, T key, Overlay track with lanes, preview drag; selftest checks blur removes detail + text draws + validation); `--seek` dev flag. Installer rebuilt (distCastora Setup 0.2.0.exe), packaged selftest green. P2-13 clip speed (Clip tab, `clip.speed`, speed-aware timeline math, playbackRate preview, WSOLA export stretch; selftest checks length + pitch; A/V sync verified on a real export).
- **2026-12-08 (4):** P6-04 offline licensing (Ed25519, `npm run license`, Settings → License, watermark in compositor; enforcement off), P4-09 segmentation worker (preview + export), P3-10 quick export. docs/LICENSING.md, ADR-019.
- **2026-12-08 (3):** Gemini provider + selftest:ai; P4-08 fillers; P4-03 voice clarity; P4-04 webcam background; P3-07 copy file; P1-11 area select; P1-13 crash recovery; P6-05 notices (found libuiohook is LGPL, ADR-018); local log; renderer network block (ADR-015, local-only). Schema v3. Self-test extended to cover all of it.
- **2026-12-08 (2):**
  - Rebranded to Castora/DevAPIHub with an original icon, tray, and the media protocol.
  - Added click capture (uiohook) and post-processing (remux, thumbnail).
  - Built the full editor (Phase 2), the WebCodecs export (Phase 3), and AI captions and transcript cut (P4-01/02).
  - Extended the self-test to the full pipeline and verified the packaged build. Rewrote the docs.
- **2026-12-08 (1):** Scaffold plus the Phase 1 recorder, self-test, and AGENTS/CLAUDE/MEMORY/docs.
