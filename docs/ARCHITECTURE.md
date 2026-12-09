# Architecture

## Processes and windows
```
┌─────────────────────────────── Main process (Node, CommonJS) ───────────────────────────────┐
│ main.js        wiring, shared ctx, single instance, permissions, dev automation flags        │
│ ipc.js         every ipcMain handler                    windows.js  window factories          │
│ capture.js     desktopCapturer + getDisplayMedia handler (Windows loopback audio)            │
│ recording/     RecordingSession (project folder), RecordingClock, CursorTracker (+uiohook)   │
│ library.js     project CRUD, id/file validation      mediaProtocol.js  castora-media:// (Range)│
│ exporter.js    save dialog + streamed writes + copy file   ai/  Gemini|OpenAI   env.js  keys  │
│ logger.js      local error log       recording/recovery.js  crash recovery at startup       │
│ settings.js    settings.json + presets              hotkeys.js  tray.js  selftest.js          │
└──────▲──────────────────────────────▲─────────────────────────────▲──────────────────────────┘
       │ window.api (preload.js)      │                             │
┌──────┴────── Main window ───────┐ ┌─┴──── Editor window(s) ──────────────┐ ┌─┴─ Control bar ─┐
│ classic scripts, window.App     │ │ ES modules (src/renderer/editor)      │ │ timer + buttons │
│ recorder.js  MediaRecorder      │ │ player · timeline · inspector         │ │ hidden from     │
│ views: record/library/settings  │ │ compositor · scene · export · captions│ │ capture         │
│ region.html  area overlay       │ │ audio-fx (RNNoise) · camera-fx (MP)   │ └─────────────────┘
│ → shared/postprocess.mjs        │ │ → shared/postprocess.mjs, vendor/*    │
└─────────────────────────────────┘ └───────────────────────────────────────┘
```

**Who owns what**
- **Main window renderer:** owns capture streams and MediaRecorders, because media APIs only exist in renderers. After a recording stops, it runs post-processing.
- **Editor window:** one per project. It's opened with `?id=<projectId>` and owns preview, editing and export.
- **Main process:** owns the disk, the recording clock, cursor and click sampling, hotkeys, the tray, dialogs and API keys.
- **Command routing:** the control bar, hotkeys and tray all send *commands*. Main forwards them to the main window as `evt:command`.
- **Broadcasts:** main sends recording state (`evt:recState`) and library changes (`evt:libraryChanged`) to every window.

## File map
| Path | Responsibility |
|---|---|
| `src/shared/constants.js` | Brand (`APP_NAME`, `APP_ID`, `COMPANY`, `WEBSITE`), media scheme, schema version, tracks |
| `src/shared/channels.js` | IPC channel names (mirrored in preload) |
| `src/main/main.js` | Lifecycle, `ctx`, permissions, **renderer network block** (ADR-015), crash recovery at startup, tray, `--selftest` / `--selftest-ai` / `--open-editor` / `--tab` / `--view` / `--capture` |
| `src/main/ipc.js` | All handlers (see IPC.md) |
| `src/main/capture.js` | Source list; answers `getDisplayMedia()` with the prepared source and loopback audio |
| `src/main/recording/*` | Session folder and chunk appends (+ `recording.json` breadcrumb, region), pause-aware clock, cursor and click tracker, `recovery.js` |
| `src/main/library.js` | List, get, update and delete projects; `castora-media` URLs; strict id and file validation |
| `src/main/mediaProtocol.js` | `castora-media://project/<id>/<file>` with HTTP Range, used by `<video>` seeking and mediabunny `UrlSource` |
| `src/main/exporter.js` | Export and project-file write jobs (tokens); save dialog; reveal, open, copy file to clipboard |
| `src/main/license/` | Offline license keys: `licenseKey.js` (pure sign/verify), `index.js` (status, trial, activate), `publicKey.js` (generated). See LICENSING.md |
| `src/main/logger.js` | `<userData>/logs/castora.log`: uncaught main errors, renderer warnings/errors, keys redacted |
| `src/main/ai/` (`index`, `gemini`, `openai`, `words`), `env.js` | Transcription providers (Gemini default); `.env` loading (keys never leave main) |
| `src/main/tray.js`, `hotkeys.js`, `settings.js`, `windows.js` | As named |
| `src/main/selftest.js` | End-to-end automated check |
| `src/preload/preload.js` | The `window.api` surface |
| `src/renderer/index.html`, `js/*` | Main window (Record incl. area selection, Library, Settings/About) |
| `src/renderer/region.html`, `js/region.js` | Area-selection overlay |
| `src/renderer/controlbar.*` | Floating recording bar |
| `src/renderer/js/hotkey-capture.js` | P1-14: keydown → Electron accelerator + validation (`App.hotkeys`), self-tested |
| `src/main/ai/localModel.js` | P4-06: pinned Whisper model files (revision + SHA-256), download on request with progress, served via `castora-media://models/` |
| `src/main/recording/windowTracker.js` | P1-15/P1-15a: window recordings only. A PowerShell helper polls the window's client area (HWND from the source id); `RecordingSession` writes it to `cursor.json` → `windowBounds`. A helper is pre-started (`prewarm`, on `sources:list`, stopped after 3 min unused) so tracking starts within ~20 ms |
| `src/main/recording/guard.js` | P1-16: free-space check before start, auto-stop on low disk / length cap (`reasonToStop` is pure and self-tested) |
| `src/renderer/indicator.html` + `src/main/recordingIndicator.js` | Click-through red border around the recorded display/area (P1-17), excluded from capture, driven by `broadcastRecState` |
| `src/renderer/shared/postprocess.mjs` | Remux WebM to MP4 (no re-encode), media info, thumbnail |
| `src/renderer/shared/io.mjs` | mediabunny `StreamTarget` → `export:write` bridge |
| `src/renderer/editor/**` | The editor. See [EDITOR.md](EDITOR.md) |
| `src/renderer/vendor/` | Generated by `npm install` (`scripts/vendor.js`): mediabunny, gifenc, RNNoise worklet + wasm, MediaPipe tasks-vision + wasm |
| `src/assets/` | Logo SVG, generated icon PNGs, `models/selfie_segmenter.tflite`, generated `THIRD_PARTY_NOTICES.txt` |
| `scripts/` | `vendor.js` (postinstall), `make-icons.js` (`npm run icons`), `notices.js` (`npm run notices`), `licenses/` (LGPL/GPL/RNNoise texts) |

## Pipelines

### 1. Recording (main window)
1. **Pick a source.** The user picks one, and `controller.start()` releases the previews.
2. **Count down.** The countdown runs, then `window:enterRecording` shows the control bar and minimizes the window.
3. **Start capture (`Recorder.start`).**
   1. `capture:prepare` → `getDisplayMedia` (screen or window, plus loopback system audio).
   2. Open the microphone with `getUserMedia`.
   3. Route the mic through an `AudioContext` (so an unplugged mic gives silence instead of stalling) into its own audio-only MediaRecorder. System audio stays with the screen video.
   4. Open the webcam with `getUserMedia`, as a separate stream.
   5. Wait for the first captured frame (Windows capture can be late), then `recording:create` makes the project folder (+ `recording.json`, chosen `region`).
   6. Start the MediaRecorders with a 1 s timeslice.
   7. `recording:began` starts the clock, the 60 Hz cursor sampler and the uiohook click hook.
4. **Stream to disk.** Chunks go to `recording:chunk`, which appends them to `screen.webm`, `mic.webm` and `camera.webm`. Writes are chained per track so they land in order.
5. **Stop.**
   1. Flush the recorders.
   2. `recording:finish` writes `cursor.json` (samples and clicks) and `project.json` (`processed: false`).

### 2. Post-processing (`shared/postprocess.mjs`)
It runs right after a recording stops (main window). The editor also runs it when it opens a project that hasn't been processed.
1. **Remux** with mediabunny `Conversion`: copy the WebM tracks into `screen.mp4` and `camera.mp4` without re-encoding. The files are written through an export job targeting the project folder.
2. **Update `project.json`:** set `files` to the MP4s, record media info (`duration`, `width`, `height`, camera size) and set `processed: true`. Then delete the raw WebM.
3. **Write a thumbnail:** `thumbnail.jpg`, a frame taken 1 s after the first frame, 480 px wide.

### 3. Editing and preview (editor)
The source `<video>` elements are hidden. Every animation frame, the compositor draws `sceneAt(sourceTime)` onto the preview canvas. Edits live in `project.json.edits`, are autosaved, and never modify the source media. See [EDITOR.md](EDITOR.md).

### 4. Export (editor, `export.js`)
1. The save dialog (in main) returns a token.
2. mediabunny decodes source frames at exact output timestamps (`samplesAtTimestamps`).
3. The same `Compositor` draws each frame on an `OffscreenCanvas`.
4. `CanvasSource` encodes H.264 (hardware when available).
5. Audio comes from the screen track, trimmed per clip. With a separate mic track (P2-16a), `audio-mix.js` reads both files in aligned 10 s windows, runs voice clarity on the mic only, and mixes them with the per-source volumes. Otherwise, if volume/enhance is set it is rendered through `audio-fx.js` in 20 s offline chunks; encoded as AAC. Webcam frames pass through `camera-fx.js` when a background effect is on.
6. The MP4 is muxed and streamed in chunks to `export:write`.

GIF uses the same frames, run through gifenc quantization. Export runs offline, so it's deterministic and frame-accurate.

### 5. Captions (editor, `captions.js` and `main/ai/`)
1. Extract the audio to `transcribe-audio.ogg` (Opus, 32 kbps, mono).
2. `ai:transcribe`: main sends it to Gemini (`GEMINI_API_KEY`, timed segments → interpolated words) or OpenAI (`OPENAI_API_KEY`, real word timestamps). This is the only network call in the app.
3. Main saves `transcript.json` and deletes the upload file.
4. The words are copied into `edits.captions.words` (source time).
5. The compositor draws the current phrase and highlights the active word.

## Security model
- All windows run sandboxed, with context isolation and no Node in the renderer. Navigation and popups are blocked.
- Only the media, display-capture and clipboard-write permissions are granted.
- Each page has a CSP. The only non-`self` scheme allowed is `castora-media:`. The editor adds `'wasm-unsafe-eval'` for RNNoise/MediaPipe WebAssembly.
- **No renderer network access:** `webRequest` cancels every http/https/ws request from windows (blocks e.g. MediaPipe usage metrics). AI calls run in main.
- Renderers never handle paths:
  - projects are addressed by id (`/^[\w-]+$/`) and file name (`/^[\w.-]+$/`)
  - export targets come from a native save dialog in main and are referenced by token
- API keys live in main only (`env.js`). The renderer sees only `ai:status` booleans.
