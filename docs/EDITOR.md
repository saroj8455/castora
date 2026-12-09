# Editor internals (`src/renderer/editor`)

The editor uses native ES modules with no bundler, and opens one window per project (`editor.html?id=<projectId>`).

## Time domains (the most important concept)
| Domain | Meaning | Used by |
|---|---|---|
| **Source time** (s) | Position in `screen.mp4`, which equals the recording clock with pauses removed (cursor `t`/1000) | clips, zooms, caption words, cursor tracks, `sceneAt()` |
| **Output time** (s) | Position in the edited video: the clips joined in order | playhead, timeline pixels, export frame timestamps, SRT |

Conversion lives in `timeline-model.js`:
- `outputToSource(clips, t)` returns `{ index, source }`
- `sourceToOutput(clips, s)` returns a time, or `null` when `s` is in a cut
- A clip's output length is `(end − start) / speed` (`clipOutputLength`). Always use these helpers; never compute `end − start` for output time.

Zooms and caption words are stored in source time, so trimming or cutting never shifts them relative to the content.

## Module map
| File | Role |
|---|---|
| `main.js` | Boot: loads the project, runs `postprocess` if needed, creates the default edits (default preset plus auto-zooms from clicks), wires everything, keyboard shortcuts, preview canvas sizing and drawing |
| `defaults.js` | Style catalog (aspects, gradients, procedural wallpapers, colors, camera shapes), `defaultStyle()`, `defaultEdits()`, `normalizeEdits()` / `mergeStyle()` (forward-compatible loading) |
| `store.js` | Immutable store (`update(mutator, {key})`), undo/redo (rapid updates with the same `key` merge into one step), debounced autosave → `project:saveEdits` |
| `overlays.js` | Text/arrow/box/blur overlays (P2-17): `createOverlay`, `normalizeOverlays`, `overlaysAt` (fade), `drawContentOverlays` (inside the screen frame, follows crop + zoom), `drawTextOverlays` (canvas-relative), `textLayout` (shared with preview hit-testing) |
| `crop-tool.js` | P2-14 interactive crop view: `dragCrop`/`cleanCrop` (pure), `CropTool` draw + hit-test + drag. An editing view, not an effect: it replaces the compositor frame while active |
| `time-stretch.js` | Streaming WSOLA time-stretch (pitch kept) for clip speed in the export audio; pure, self-tested |
| `timeline-model.js` | Pure functions: time mapping (speed-aware), split, trim, remove, `setClipSpeed`, `cutSourceRange`, `zoomAt` (eased), `viewRect`, `generateAutoZooms`, `normalizeZooms` |
| `cursor-model.js` | `cursor.json` → normalized 60 Hz tracks: `rawAt` (matches the baked-in cursor) and `cameraAt` (spring-smoothed, for zoom follow). Clicks are normalized to the source. Only available for **screen** recordings |
| `scene.js` | `sceneAt(s, edits, cursor)` → `{crop, view, zoomAmount, cursor, clicks, caption}`; `outputSize(style, media, crop, shortSide)` |
| `compositor.js` | Canvas2D renderer used by preview **and** export: background (cached static layer with shadow), framed screen (crop and zoom; frames whose size differs from the first frame, e.g. a window resized while recording, are fitted centred into it, P1-15a), cursor highlight and ripples, webcam shape, captions |
| `player.js` | Plays the hidden `<video>`s over the edited timeline and jumps across cuts. The camera is synced to the screen's media time |
| `timeline.js` | DOM timeline: ruler, clip track (select, trim handles), zoom track (select, move, resize, double-click to add), playhead scrub, Ctrl+wheel zoom |
| `inspector.js` | Tabs: Background, Frame (aspect, padding, radius, shadow, crop), Camera (incl. background blur/color), Cursor, Zoom, Audio (enhance voice, volume), Captions (generate, transcript edit, remove fillers), Presets. Controls are two-way bound through `ui.js`'s `Binder` |
| `captions.js` | Audio extraction for upload, phrase grouping, `captionAt`, `rewritePhrase`, `findFillerWords`, `toSrt` |
| `local-asr.js` | P4-06 on-device captions: `decodeRange` (16 kHz mono mix of screen + mic), `quietestCut`, `transcribeLocal` (decodes ~60 s at a time, ends each piece at the quietest 100 ms of its last 6 s, drives the worker, offsets word times; memory stays at one piece) |
| `asr-worker.js` | Module worker: transformers.js Whisper pipeline (`dtype q8`, WASM), model from `castora-media://models/`, remote loading off |
| `audio-mix.js` | P2-16a separate mic track: `openAudio`, `readPcm` (sample-aligned PCM windows, resampled to 48 kHz), `mixInto`, `mixGains`. Used by export and caption extraction; player.js mixes the same gains live (mic `<audio>` → voice clarity → micGain, screen → sysGain) |
| `audio-fx.js` | Volume + voice clarity graph (RNNoise worklet → high-pass → presence EQ → compressor). `createChain(ctx)` for the live preview (player.js), `renderOffline()` for export chunks. Wet-path latency `WET_LATENCY` (1280 frames, measured) is removed offline |
| `rnnoise-ready-shim.js` | AudioWorklet shim: makes the RNNoise processor post `castora:ready` once its WASM is loaded (offline renders wait for it) |
| `camera-fx.js` | Webcam background blur/color: `WorkerMasker` (talks to `segment-worker.js`), `CameraFx.process(src,w,h,cam,key)` → canvas or `null` before the first mask; export calls `await ensureMask()` first for an exact mask. Called right before the compositor by preview (`main.js previewCamera`) and export (`renderFrames`) |
| `segment-worker.js` | Module worker running the MediaPipe selfie segmenter (CPU, IMAGE mode) |
| `export.js` / `export-ui.js` | Offline render and encode (MP4/GIF); export dialog, progress and cancel; `window.__castoraSelftestExport` |
| `ui.js` | `el()`, `formatTime()`, `toast()`, `Binder` |

## Edits model (`project.json.edits`, version 1)
```jsonc
{
  "version": 1,
  "clips": [{ "id": "k3j2", "start": 0, "end": 12.4, "speed": 2, "volume": 0.5, "muted": false }], // source seconds, ordered, non-overlapping; speed (0.25..4), volume (0..2), muted: optional
  "zooms": [{ "id": "z1", "start": 3.1, "end": 6.0, "scale": 2, "x": 0.42, "y": 0.61, "follow": true, "auto": true }],
  "overlays": [                                                   // P2-17, source time; see overlays.js
    { "id": "o1", "type": "text", "start": 1, "end": 4, "text": "Step 1", "x": 0.5, "y": 0.14, "size": 0.06, "color": "#FFFFFF", "background": 0.55, "bgColor": "#111118", "bold": true },
    { "id": "o2", "type": "arrow", "start": 2, "end": 5, "x1": 0.3, "y1": 0.3, "x2": 0.42, "y2": 0.42, "color": "#FF3B5C", "width": 0.008 },
    { "id": "o3", "type": "box", "start": 2, "end": 5, "x": 0.4, "y": 0.4, "w": 0.2, "h": 0.12, "color": "#FFC531", "width": 0.005 },
    { "id": "o4", "type": "blur", "start": 0, "end": 9, "x": 0.6, "y": 0.05, "w": 0.3, "h": 0.06, "amount": 0.6 },
    { "id": "o5", "type": "camera", "start": 10, "end": 15, "mode": "fullscreen" },  // P2-15: fullscreen | hidden
    { "id": "o6", "type": "title", "start": 0, "end": 3, "title": "Intro", "subtitle": "", "color": "#FFFFFF", "bg": "#4F46E5", "bg2": "#9333EA" } // P2-17a
  ],                                                              // text: canvas fractions; others: fractions of the full recording
  "crop": null,                                                   // or {x,y,w,h} normalized source
  "style": {
    "aspect": "16:9",                                             // auto|16:9|9:16|1:1|4:5|4:3
    "background": { "type": "wallpaper", "wallpaper": "aurora", "gradient": "indigo", "color": "#4F46E5", "image": null, "blur": 0 },
    "frame": { "padding": 0.07, "radius": 0.022, "shadow": 0.6 },  // fractions of the canvas' shorter side
    "camera": { "visible": true, "shape": "circle", "size": 0.24, "roundness": 0.28, "position": "bottom-right",
                "offsetX": 0, "offsetY": 0, "margin": 0.035, "border": 0, "borderColor": "#FFFFFF", "mirror": true, "shrinkOnZoom": true,
                "background": "none", "backgroundBlur": 0.5, "backgroundColor": "#1E293B" },   // none|blur|color
    "cursor": { "highlight": false, "highlightSize": 1, "highlightColor": "#FFD60A", "clickEffect": true, "clickColor": "#FFFFFF" },
    "zoom": { "defaultScale": 2, "ease": 0.45, "follow": 0.5 }
  },
  "audio": { "volume": 1, "enhance": false, "fadeIn": 0, "fadeOut": 0, "micVolume": 1, "systemVolume": 1 }, // fades in seconds (0..5); mic/system volumes only with a separate mic track                    // 0..2; enhance = voice clarity (audio-fx.js)
  "captions": { "enabled": false, "language": null, "words": [{ "start": 0.1, "end": 0.4, "text": "Hello" }],
                "style": { "size": 0.05, "position": "bottom", "color": "#FFFFFF", "highlight": "#FACC15", "background": 0.55, "maxWords": 6 } }
}
```
**Adding a style field:** add it to `defaultStyle()`. `mergeStyle()` fills it in for older projects automatically, and no schema bump is needed. Presets store `style` only. Background images are per-project and are dropped from presets.

## Rendering rules
- **Everything is relative to the canvas** (fractions of the shorter side), so the preview and a 4K export look identical.
- **The static layer** (background and frame shadow) is cached and keyed by its inputs. Per frame, only the screen, overlays, camera and captions are drawn.
- **Zoom:**
  - `viewRect(scale, center, amount)` interpolates between the full frame and the target rectangle.
  - The center comes from the segment's `x/y`, or from `cursor.cameraAt(s)` when `follow` is on.
  - Ease-in/out uses `style.zoom.ease`.
- **Auto-zoom:** clicks within `mergeGap` (1 s) merge into one segment, spanning `[t − 0.6 s, t + 2 s]`.
- **Pre-compositor stages** (same code for preview and export): `camera-fx.js` (webcam frame → processed canvas) and `audio-fx.js` (audio). The only allowed preview difference: while *playing*, the segmentation mask may be a frame or two old (the worker never blocks playback); paused frames and export are exact.
- **Overlays:** blur/box/arrow are drawn inside the screen frame's clip right after the screen (so they zoom and crop with the content; blur averages the *source* pixels into cells of ~3% of the canvas, never faded); text is drawn after the webcam, before captions, with a 0.2 s fade. Preview drag (main.js `startOverlayDrag`) moves the selected/topmost overlay; box/blur resize from the bottom-right corner, arrows by tip/tail.
- **Webcam layouts (P2-15):** `scene.cameraLayout = cameraLayoutAt(overlays, s)` → `{mode, amount}`; amount 0 draws the exact Camera-tab shape, otherwise a rounded rect interpolated to the full canvas (fullscreen, radius/border → 0) or scaled 75% + faded (hidden).
- **Clip audio:** `audioEnvelopeAt(clips, audio, outputT)` = clip volume/mute (20 ms ramp at clip boundaries) × fade in/out. Preview: a GainNode after the effect chain, updated every frame. Export: `PcmWriter` multiplies (every 64 samples, interpolated) on the output timeline.
- **Clip speed:** preview sets the media elements' `playbackRate` (pitch preserved); export picks frames via `outputToSource` and stretches audio with `time-stretch.js` (after voice clarity) to exactly `clipOutputLength`.
- **Initial crop:** a new project with `project.region` (area picked before recording) starts with `edits.crop = region`.

## UI invariants (bugs we already hit)
- **Drags:** the timeline DOM is rebuilt on every store update, so drag listeners must be attached to `window`.
- **Inputs:** inspector sections that contain inputs (selected zoom, transcript) rebuild only when their data identity changes. Otherwise typing or slider drags break.
- **Slider undo:** use a stable `key` per drag so the drag is one undo step.

## Keyboard shortcuts
| Key | Action |
|---|---|
| Space | Play / pause |
| S | Split at the playhead |
| Z | Add a zoom at the playhead |
| T | Add a text overlay at the playhead |
| C | Crop on the preview (Enter / Esc to finish) |
| Del / Backspace | Delete the selection |
| ← / → | Step 1 frame (hold Shift for 1 s) |
| Home / End | Jump to start / end |
| Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | Undo, redo |
| Ctrl+E / Ctrl+Shift+E | Export… / Quick export |
| Ctrl+wheel (on the timeline) | Zoom the timeline |
