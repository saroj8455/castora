# Architecture Decision Records

Format: **context → decision → consequences**. Add new ADRs at the bottom. Supersede an old ADR rather than editing it.

## ADR-001: Electron for a Windows-first desktop app (2026-12-08)
Chromium media APIs (getDisplayMedia, MediaRecorder, WebCodecs) plus a rich UI, with a path to macOS. We use Electron 45.x and electron-builder NSIS x64. Anything outside Chromium, such as input hooks or window geometry, needs native modules.

## ADR-002: Strict renderer sandbox (2026-12-08)
Renderers run with `contextIsolation` and `sandbox`, and without `nodeIntegration`. A single `window.api` bridge connects them to main. IPC carries ids instead of paths, and secrets stay in main. Because a sandboxed preload can't `require`, channel names are duplicated in the preload.

## ADR-003: No build step for the main window (2026-12-08)
The main window uses plain classic scripts and the `window.App` namespace. This is still in force for the main window and control bar.

## ADR-004: Record raw tracks separately and composite later (2026-12-08)
`screen` (video plus mixed audio) and `camera` are recorded as separate files, alongside `cursor.json` on a pause-aware clock. Editing is non-destructive. Export composites everything.

## ADR-005: H.264 in WebM first for capture (2026-12-08)
Hardware encoding means low CPU use while recording. VP9 and VP8 are the fallbacks. The WebM has no cues; see ADR-009.

## ADR-006: System audio through Electron loopback (2026-12-08)
This works on Windows only, and needs no virtual audio driver.

## ADR-007: Editor stack is native ES modules, no framework or bundler (2026-12-08)
- **Context:** the editor is mostly imperative canvas and timeline code. A framework would add a build step, dev server and packaging complexity for modest benefit. Electron loads `<script type="module">` and dynamic `import()` from `file://` (verified).
- **Decision:**
  - The editor (`src/renderer/editor`) and `src/renderer/shared` are native ES modules.
  - State is a small immutable store with undo/redo (`store.js`).
  - The UI is plain DOM, with two-way bound controls through `Binder`.
  - Third-party browser libraries are copied to `src/renderer/vendor/` by `scripts/vendor.js` on postinstall, and are devDependencies.
- **Consequences:** zero build time, with simple debugging and packaging. Watch for DOM rebuild pitfalls (see the EDITOR.md "UI invariants"). If the UI grows a lot, Preact with htm (no build) is the next step before a bundler.

## ADR-008: Export through WebCodecs, using mediabunny (2026-12-08)
- **Context:** we need frame-accurate, faster-than-realtime MP4 export for a commercial product. The ffmpeg-static builds are GPL, which isn't acceptable here.
- **Decision:** mediabunny (MPL-2.0) handles demuxing (WebM/MP4), decoding (`VideoSampleSink.samplesAtTimestamps`), encoding (`CanvasSource` H.264, `AudioSampleSource` AAC), muxing (MP4) and streaming output (`StreamTarget` → `export:write`).
- **Consequences:**
  - Encoding is hardware-accelerated and needs no native binaries. Measured: 1080p at about 130 fps of encoding.
  - The same compositor serves preview and export.
  - GIF uses gifenc (MIT).
  - MPL-2.0 requires mediabunny's files to stay unmodified, or the modifications to be published. Its license ships in `vendor/`.

## ADR-009: Remux recordings to MP4 right after recording (2026-12-08)
- **Context:** WebM from MediaRecorder lacks a duration and cues, so seeking is unreliable and slow.
- **Decision:** `shared/postprocess.mjs` copies the tracks into MP4 without re-encoding (opus in MP4 is fine for Chromium), then deletes the WebM. It also writes media info and a thumbnail.
- **Consequences:** a few seconds of processing after stop, then precise seeking in the editor.

## ADR-010: `castora-media://` protocol for project files (2026-12-08)
- **Context:** the editor needs seekable `<video>` sources and lazy file reads for mediabunny (`UrlSource`) without loading GB files into memory, and without exposing `file://` paths.
- **Decision:** a privileged custom scheme with Range, HEAD and CORS support, keyed by `(projectId, fileName)` and validated in main.
- **Consequences:** renderer CSPs only need `castora-media:`, and no raw paths reach renderers.

## ADR-011: Clicks through uiohook-napi, only while recording (2026-12-08)
- **Context:** auto-zoom needs click times and positions, which Chromium can't observe outside the window.
- **Decision:** `uiohook-napi` (MIT, N-API prebuilds). It starts on `recording:began` and stops at finish. Only mousedown events are kept. Physical coordinates are converted to DIPs with `screen.screenToDipPoint`.
- **Consequences:** electron-builder runs with `npmRebuild: false`, because the prebuilds work and there's no Visual Studio. No keyboard data is ever stored, which is a privacy promise.

## ADR-012: Captions through the OpenAI API first, local model later (2026-12-08)
- **Context:** the owner supplies API keys through `.env`. Local Whisper adds hundreds of MB of model and build complexity.
- **Decision:** `whisper-1` with word timestamps, called from main with the key from `env.js`. The audio is uploaded as mono Opus at 32 kbps. Words are stored in source time in `edits.captions`.
- **Consequences:** this needs a network connection and a key, and the privacy policy must mention the upload. A local model stays on the roadmap (P4-06).

## ADR-013: Brand is "Castora by DevAPIHub" (2026-12-08)
Product name Castora, appId `cloud.devapihub.castora`, website devapihub.cloud. The logo is original SVG artwork, rendered to icons by `npm run icons`. A web search found no screen recorder with this name, but a formal trademark search is still pending (P6-01b).

## ADR-014: Gemini is the default caption provider (2026-12-08)
- **Context:** the owner has a Gemini key, not an OpenAI key.
- **Decision:** `src/main/ai/` has providers `gemini.js` (default) and `openai.js`; `index.js` picks via `CASTORA_TRANSCRIBE_PROVIDER` or the first key present. Gemini `generateContent` with a JSON `responseSchema` returns timed segments of ≤8 words; word times are interpolated inside each segment by character length (`words.js`). Audio ≤14 MB goes inline, larger through the Files API (deleted afterwards).
- **Consequences:** word highlight timing is approximate (`wordTimingsEstimated: true`), good enough for phrase captions and filler cuts. Supersedes ADR-012's provider choice; the rest of ADR-012 stands.

## ADR-015: Local-only product; Phase 5 cloud dropped (2026-12-08)
- **Context:** owner decision: no S3 or object storage, everything stays on the user's machine.
- **Decision:** no cloud sync, upload or share links. Sharing is export + copy file to clipboard. Renderer network access is blocked at the session level (`webRequest.onBeforeRequest` cancels all http/https/ws from windows); the only outbound call is the caption request made by main to the user's chosen AI provider when they click Generate. Licensing (P6-04) must work offline.
- **Consequences:** vendored libraries cannot phone home (MediaPipe Tasks contains a usage-metrics logger; it is blocked). Any future online feature needs a new ADR and must go through main.

## ADR-016: Voice clarity = RNNoise + light mastering, one chain for preview and export (2026-12-08)
- **Decision:** `@sapphi-red/web-noise-suppressor` (MIT; RNNoise BSD-3; WASM build Apache-2.0) AudioWorklet → high-pass 85 Hz → +2.5 dB @3 kHz → DynamicsCompressor (its automatic makeup gain is enough, no extra gain). Preview: `MediaElementSource` → chain. Export: 20 s chunks through `OfflineAudioContext` with 0.5 s preroll; the wet path's measured 1280-frame latency is shifted out.
- **Gotcha:** the worklet initialises WASM asynchronously and outputs silence until ready; `rnnoise-ready-shim.js` wraps `registerProcessor` so the node posts `castora:ready`, and offline renders wait for it.
- **Consequences:** applied to the mixed screen audio (mic + system); RNNoise is speech-tuned, so music in system audio is also suppressed when enhance is on (the UI text says it is for voice).

## ADR-017: Webcam background via MediaPipe selfie segmenter, CPU, IMAGE mode (2026-12-08)
- **Decision:** `@mediapipe/tasks-vision` (Apache-2.0) + `selfie_segmenter.tflite` (Apache-2.0, committed in `src/assets/models`). IMAGE mode (no temporal state) so a frame renders the same in preview and export. CPU delegate: GPU was only ~2× faster here and its first call stalled ~10 s compiling shaders.
- **Consequences:** ~40 ms/frame. **Update (P4-09):** segmentation runs in a module worker for both preview (non-blocking, newest mask) and export (awaits the exact mask). Only the ES-module WASM loader (`vision_wasm_module_internal.*`) is vendored: it works in module workers, while the classic loader needs `importScripts` and the module loader fails as a page `<script>`. `'wasm-unsafe-eval'` is in the editor CSP for RNNoise/MediaPipe WASM.

## ADR-018: libuiohook is LGPL-3.0 (corrects ADR-011) (2026-12-08)
- **Context:** ADR-011 listed uiohook-napi as MIT. The wrapper is MIT, but the libuiohook code compiled into `uiohook-napi.node` is LGPL-3.0-or-later.
- **Decision:** acceptable under the "LGPL only as a separate binary" rule: the `.node` file is a separately loaded DLL that electron-builder unpacks to `app.asar.unpacked`, so users can replace it. THIRD_PARTY_NOTICES carries the LGPL/GPL texts and source links.
- **Consequences:** never statically merge libuiohook into another binary or block replacing the `.node` file.

## ADR-019: Offline Ed25519 license keys, soft enforcement (2026-12-08)
- **Context:** local-only (ADR-015) rules out an activation server; the owner hasn't decided pricing.
- **Decision:** signed keys verified with a shipped public key (`src/main/license/`), trial clock with roll-back guard in `license.json`. Enforcement is a single constant, off for now; when on, the only restriction is a watermark drawn by the compositor (preview = export). Private key lives outside the repo (`%USERPROFILE%.castora-license`).
- **Consequences:** keys can't be revoked or seat-limited; deleting `license.json` restarts a trial. Acceptable for an offline desktop tool; revisit if piracy matters more than friction.

## ADR-020: Export stays in the editor renderer, not a worker (P3-08) (2026-12-09)
- **Context:** P3-08 proposed moving export into an OffscreenCanvas worker for responsiveness.
- **Measured:** main-thread long tasks during export (self-test `exportMainThread`): 720p = one 51 ms task, 4K = none. Decode/encode are WebCodecs (async, off-thread) and the loop awaits each frame, so the editor keeps painting; the editor is also its own renderer process, so the main window is never affected.
- **Decision:** don't move it. A worker can't use `OfflineAudioContext` (voice clarity export, ADR-016) and would need a second IPC path for output bytes, for no measurable gain.
- **Consequences:** keep per-frame work async; the self-test reports `exportMainThread` so a regression shows up.

## ADR-021: On-device captions with transformers.js + Whisper base, model downloaded on request (P4-06) (2026-12-09)
- **Context:** captions needed a cloud key (Gemini/OpenAI). P4-06 asked for an offline option. whisper.cpp would need a native build (no Visual Studio here) or a shipped exe per CPU type.
- **Decision:** transformers.js (Apache-2.0, browser bundle with ONNX Runtime Web inlined, MIT) runs `onnx-community/whisper-base_timestamped` (8-bit, 77 MB) in an editor module worker on WASM. It gives real word timestamps. The model is **not** shipped: main downloads it when the user clicks "Download speech model", from one pinned Hugging Face revision, checking each file's size and SHA-256 (`src/main/ai/localModel.js`). It is served to the worker over `castora-media://models/` (whitelisted files only) with remote model loading disabled.
- **ADR-015 impact:** a second outbound call from main, user-initiated, a plain file download with no user data. Windows stay fully blocked (Node `fetch` in main, not the window session). "On this PC" is the default engine, so captions no longer have to upload audio.
- **Measured:** 9.7 s of speech in ~4.4 s after a ~2 s model load (single-threaded WASM on the dev machine), so about 0.45× real time. Audio is decoded and transcribed ~60 s at a time (pieces end at pauses), so memory doesn't grow with recording length. The installer grows by ~28 MB (ORT asyncify WASM + bundle).
- **Consequences:** whisper.cpp/WebGPU speedups remain possible later. Whisper tends to drop "um/uh", so filler removal finds fewer words than with Gemini. The spoken language must be set (default English); there's no auto-detect in this pipeline.

## Dependency log
| Package | Kind | Why | License |
|---|---|---|---|
| electron | dev | runtime | MIT |
| electron-builder | dev | Windows installer | MIT |
| mediabunny | dev (vendored) | demux, decode, encode, mux, remux | MPL-2.0 |
| gifenc | dev (vendored) | GIF encoding | MIT |
| uiohook-napi | runtime (native) | global mouse-click hook while recording | MIT wrapper; contains libuiohook LGPL-3.0 (ADR-018) |
| @sapphi-red/web-noise-suppressor | dev (vendored) | RNNoise AudioWorklet for voice clarity | MIT (+ RNNoise BSD-3, rnnoise-wasm Apache-2.0) |
| @mediapipe/tasks-vision | dev (vendored) | webcam person segmentation | Apache-2.0 |
| selfie_segmenter.tflite | asset (committed) | segmentation model | Apache-2.0 (Google) |
| @huggingface/transformers | dev (vendored: `transformers.mjs`, `ort/ort-wasm-simd-threaded.asyncify.*`) | on-device Whisper captions (ADR-021). Its own deps (sharp, onnxruntime-node) are install-time only and never shipped | Apache-2.0 (+ onnxruntime-web MIT) |
| whisper-base_timestamped | model (downloaded on request, not shipped) | on-device captions | Apache-2.0 |
