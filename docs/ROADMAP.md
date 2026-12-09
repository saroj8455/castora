# Roadmap and task board

Rules:
- Pick the first unchecked task in the lowest open phase, unless `MEMORY.md` "Next up" says otherwise.
- Tick a task only when its acceptance criteria (**AC**) hold and `npm run selftest` passes.
- Never renumber tasks. Add new ones with the next free number.

---

## Phase 1: Recording MVP ✅
- [x] **P1-01** Electron scaffold, secure windows, NSIS build.
- [x] **P1-02** Screen or window picker with thumbnails; `setDisplayMediaRequestHandler`.
- [x] **P1-03** System loopback audio plus mic (device, level meter), mixed.
- [x] **P1-04** Webcam as a separate file, with a preview.
- [x] **P1-05** 60 Hz cursor sampling on a pause-aware clock.
- [x] **P1-06** Countdown, pause/resume, stop, discard. Auto-stop when the source closes.
- [x] **P1-07** Floating control bar, hidden from capture.
- [x] **P1-08** Global hotkeys, configurable.
- [x] **P1-09** Library and Settings views.
- [x] **P1-10** `npm run selftest`.

## Phase 1.5: Recording polish
- [x] **P1-11 Region recording overlay.** Record view → "Select area…" opens `region.html` on the chosen display; the rect is saved as `project.json.region` and becomes the initial `edits.crop`. Covered by the self-test (drives the real overlay).
- [x] **P1-12 App icon and tray.** Original logo (`src/assets/logo.svg`), `npm run icons`, tray menu with start/stop/pause/open/quit.
- [x] **P1-13 Crash recovery.** `recording.json` breadcrumb while recording; `recovery.js` turns interrupted folders into unprocessed projects at startup (native notification, "Recovered" badge). Self-test recovers a truncated mid-recording snapshot.
- [x] **P1-14 Hotkey recorder UI.** Click → press keys (`js/hotkey-capture.js`): needs Ctrl/Alt (or an F-key), rejects common app/Windows shortcuts and our own duplicates, Esc cancels, Backspace disables; global shortcuts are suspended while listening (`hotkeys:suspend`); OS-level conflicts still reported via `failedHotkeys`.
- [x] **P1-15 Window source geometry.** Done 2026-12-09 without a native addon: `windowTracker.js` runs a long-lived PowerShell helper (P/Invoke `DwmGetWindowAttribute`, per-monitor DPI aware) that polls the window and records `cursor.windowBounds` (schema v4). `cursor-model.js` maps against the bounds active at each sample. Self-tested with a real window moved mid-tracking.
  - [x] **P1-15a** Window tracking edge cases. Done 2026-12-09. Measured with a real recording: window capture records the **client area** (no native title bar) and a resize changes the frame size mid-stream. Now: the tracker follows the client rect; preview and export fit each frame into the first frame's size (no layout jump, no cropped export), and the cursor model maps through the same fit; a pre-started helper makes tracking start in ~20 ms. Self-test `windowRecording` records a real window, resizes it and checks all of this on pixels.
- [x] **P1-16 Robustness.** `recording/guard.js`: refuses to start under 1 GB free, auto-stops (and saves) under 400 MB or at the Settings length cap; mic always mixed so an unplugged mic becomes silence; unplugged mic/webcam warn (toast + OS notification) and recording continues. Self-test records with Chromium fake devices and unplugs both.
- [x] **P1-17 Recording indicator option.** Red border around the recorded display/area (amber dashed while paused), click-through, excluded from capture; Settings → "While recording" (default on). `recordingIndicator.js`.

## Phase 2: Editor ✅ (core)
- [x] **P2-01** UI stack ADR: native ES modules, no bundler (ADR-007).
- [x] **P2-02** Click capture through uiohook-napi into `cursor.json.clicks`.
- [x] **P2-03** Editor window, compositor, preview, autosave (`project.json.edits`).
- [x] **P2-04** Backgrounds (procedural wallpapers, gradients, colors, image + blur), padding, radius, shadow.
- [x] **P2-05** Aspect ratios.
- [x] **P2-06** Webcam styling.
- [x] **P2-07** Timeline: trim, split, delete, scrub, zoom, undo/redo.
- [x] **P2-08** Manual zoom and auto-zoom from clicks, with cursor follow (spring-smoothed).
- [ ] **P2-09 Cursor-free capture (research).** Chromium ignores `cursor:'never'` (tested 2026-12-08). Options: a Windows Graphics Capture native module with `IsCursorCaptureEnabled=false`, or masking. This would unlock cursor hide, resize and smoothing.
- [x] **P2-10** Cursor highlight and click ripple (overlay on the baked-in cursor).
- [x] **P2-11** Crop (sliders). Follow-up **P2-14**: an interactive crop rectangle on the preview.
- [x] **P2-12** Presets (save, apply, delete, default for new projects).
- [x] **P2-13 Clip speed.** Per-clip speed (0.25x–4x, Clip tab). Preview: `playbackRate` + `preservesPitch`. Export: pitch-preserving WSOLA time-stretch (`time-stretch.js`), exact length.
  - [ ] P2-13a Optional: scale zoom ease/cursor smoothing by clip speed (they run in source time, so a 2x clip zooms twice as fast).
- [x] **P2-14 Interactive crop** on the preview (`crop-tool.js`): Frame → "Crop on preview" or C; whole recording shown, dimmed outside, thirds grid, 8 handles + move, size label; Enter/Esc/Done exits. Zoom focus stays click-to-set (follow off).
  - [ ] P2-14a Draggable zoom-focus rectangle; aspect-locked crop option.
- [x] **P2-15 Webcam layout per segment.** `camera` overlay segments (Overlays tab → Camera, only when a webcam was recorded): mode fullscreen | hidden, eased 0.35 s by `cameraLayoutAt()`; the compositor morphs the bubble into the full frame or scales/fades it out.
  - [ ] P2-15a More layouts: side-by-side split, large bubble.
- [x] **P2-16 Audio.** Per-clip volume/mute (Clip tab) and whole-video fade in/out (Audio tab): one envelope function `audioEnvelopeAt` (timeline-model.js) drives the preview GainNode and the export writer.
  - [x] P2-16a Separate mic and system-audio tracks. Done 2026-12-09: `mic.webm`/`mic.mp4` (schema 5), Microphone/System audio sliders in the Audio tab, voice clarity on the mic only, mixed in preview, export (`audio-mix.js`) and caption upload. Self-tested, and the exported MP4 audio was decoded to confirm it carries the mic.
  - [x] P2-16b (part) Library player plays the separate mic track in sync (follows play/pause/seek/volume).
  - [ ] P2-16c Waveform display per source on the timeline.
- [x] **P2-17 Text and annotation overlays**: text, arrow, box, blur (`overlays.js`, Overlays tab, Overlay track, drag on preview).
  - [x] P2-17a Full-frame title cards (`title` overlay: title + subtitle on a gradient, 0.35 s fade with a slight rise).
  - [ ] P2-17b Text animations, font choice, blur that tracks moving content; title cards that insert time instead of covering the video.

## Phase 3: Export ✅ (core)
- [x] **P3-01** Encoder ADR: WebCodecs via mediabunny (ADR-008).
- [x] **P3-02** Offline frame-accurate render pipeline.
- [x] **P3-03** MP4 at 720p–4K and 24/30/60 fps, three quality levels.
- [x] **P3-04** GIF export (gifenc).
- [x] **P3-05** Export UI: progress, ETA, cancel, reveal, open.
- [x] **P3-06** Remux raw recordings to MP4 after stop.
- [x] **P3-07 Copy exported file.** "Copy file" in the export-done dialog puts the file itself on the clipboard (CF_HDROP via .NET `SetFileDropList` in an STA PowerShell) so it pastes into chats, email and Explorer. Follow-up **P3-10**: one-click quick export at the last settings.
- [x] **P3-10 Quick export.** "⚡ Quick export" / Ctrl+Shift+E: last export settings, no dialog, unique name in `<outputDir>/Exports`, file copied to the clipboard.
- [x] **P3-08 Export in a worker.** Measured instead (ADR-020): export causes ≤1 short long-task at 720p and none at 4K, so it stays on the editor thread (a worker can't run OfflineAudioContext). Self-test reports `exportMainThread`.
- [x] **P3-09 WebM/VP9 and HEVC export options.** Format MP4 / WebM / GIF; MP4 codec H.264 or HEVC, offered only when `canEncodeVideo` says this machine can at the chosen size (`codecSupport`). Self-test exports both and checks the containers.

## Phase 4: AI
- [x] **P4-01 Captions.** Gemini (default, `GEMINI_API_KEY`) or OpenAI `whisper-1`; styled burn-in, SRT export. Gemini verified against the real API (`npm run selftest:ai`, inline and Files API upload).
- [x] **P4-02 Transcript editing.** Fix words; cut sentences from the video.
- [x] **P4-03 Voice clarity.** Audio tab: "Enhance voice" (RNNoise WASM → high-pass → presence EQ → compressor) + volume, same chain in preview and export (`audio-fx.js`). ~30 dB on fan-like noise, speech loudness preserved, latency compensated (self-test checked).
- [x] **P4-04 Webcam background.** Camera tab → Background: Original / Blur / Color, MediaPipe selfie segmenter on CPU (`camera-fx.js`), shared by preview and export. Follow-up **P4-09**: move segmentation to a worker (≈40 ms/frame on the main thread; preview reuses masks up to 100 ms while playing).
- [x] **P4-09 Segmentation in a worker.** `segment-worker.js` (module worker, ES-module MediaPipe loader). Preview never blocks; export awaits the exact per-frame mask (`ensureMask`) off the UI thread.
- [ ] **P4-05 AI avatar.** Evaluate; low priority.
- [x] **P4-06 Offline captions.** Done 2026-12-09 (ADR-021): "On this PC" engine in the Captions tab; Whisper base via transformers.js in a worker; pinned, hash-checked model download (77 MB) on request. `npm run selftest:asr` downloads it and transcribes the speech fixture through the editor code.
  - [x] **P4-06a (part)** Cancel: while transcribing on-device, the Generate button turns into Cancel (terminates the worker; self-tested).
  - [x] **P4-06b (part)** Memory: audio is decoded ~60 s at a time, each piece ending at a pause (self-tested with 4 s pieces on the fixture).
  - [ ] **P4-06c** Speed: try WebGPU (`device: 'webgpu'`) and multi-threaded WASM (needs cross-origin isolation).
- [ ] **P4-07 Long recordings.** Chunk audio over 25 MB for transcription and merge the word timestamps.
- [x] **P4-08 Filler-word removal.** Captions tab → "Remove filler words" cuts every um/uh/erm/hmm from the video.

## Phase 5: Cloud and sharing ❌ dropped (owner decision 2026-12-08, ADR-015)
Castora is local-only: no S3/object storage, no cloud library. Sharing = export + "Copy file" (P3-07). Do not start these tasks unless the owner reverses ADR-015.
- [-] ~~P5-01 Backend design~~ · ~~P5-02 Upload and share link~~ · ~~P5-03 Cloud library sync~~

## Phase 6: Commercial readiness
- [x] **P6-01a** Product name "Castora", DevAPIHub branding, original icon, About with website link.
- [ ] **P6-01b** Trademark search for "Castora" in the target markets before launch.
- [ ] **P6-02** Windows code signing (OV/EV or Azure Trusted Signing) in `dist:win`.
- [ ] **P6-03** Auto-update (`electron-updater`) from devapihub.cloud releases.
- [x] **P6-04** Offline licensing: Ed25519 keys (`npm run license -- issue …`), 14-day trial, Settings → License, watermark when enforced (`LICENSE_ENFORCED`, off by default). See docs/LICENSING.md.
- [ ] **P6-08** Sales/delivery flow for keys (payment provider + issuing script on devapihub.cloud), decide `LICENSE_ENFORCED`.
- [x] **P6-05** `npm run notices` → `src/assets/THIRD_PARTY_NOTICES.txt` (shipped via extraResources), linked from Settings → About. Re-run after any dependency change.
- [x] **P6-06a** Local error log (`%APPDATA%\Castora\logs\castora.log`, rotated, keys redacted), "Open logs folder" in About.
- [ ] **P6-06b** Privacy policy (covers screen, mic and webcam recording, the Gemini/OpenAI audio upload for cloud captions, and the on-request speech model download from Hugging Face). No telemetry (ADR-015).
- [ ] **P6-07** macOS port (ScreenCaptureKit system audio, permissions).
