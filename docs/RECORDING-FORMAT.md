# Project format (schema v3)

Each recording is one folder: `<outputDir>/<id>/`, where `id` is `YYYY-MM-DD_HH-mm-ss[-n]`. The default `outputDir` is `%USERPROFILE%\Videos\Castora`, and exports go to `<outputDir>\Exports` by default.

```
2026-12-08_20-37-03/
├── project.json          manifest + edits (atomic writes: *.tmp then rename)
├── recording.json        crash-recovery breadcrumb, only while recording (removed at finish)
├── screen.mp4            display video + system audio, remuxed from screen.webm (schema ≤4: + mic, mixed)
├── mic.mp4               microphone only, Opus, remuxed from mic.webm (schema 5+, if the mic was on)
├── camera.mp4            webcam video only (if recorded)
├── cursor.json           cursor samples + clicks
├── thumbnail.jpg         480 px preview frame (Library)
├── transcript.json       raw transcription (if captions were generated)
├── transcribe-audio.ogg  temporary upload audio (deleted after transcription)
└── background-<ts>.png   user background image(s) (if chosen in the editor)
```

The folder can be in one of these states:

| State | Contents | Handling |
|---|---|---|
| Recording | `recording.json` + `*.webm` | Being written |
| Not processed | `project.json` with `processed: false` and `files` pointing at `.webm` | The editor post-processes it when opened |
| Interrupted (crash) | `recording.json` and/or `*.webm`, no `project.json` | At startup `recording/recovery.js` writes a `project.json` (`recovered: true`, `durationMs: null`, empty cursor if missing) → becomes "Not processed" |

## project.json
```jsonc
{
  "schemaVersion": 5,
  "app": "Castora",
  "id": "2026-12-08_20-37-03",
  "title": "Recording 2026-12-08_20-37-03",        // renamed in the editor
  "createdAt": "2026-12-08T15:07:03.120Z", "updatedAt": "…",
  "durationMs": 3017,                               // recording clock, pauses excluded
  "source": { "id": "screen:0:0", "name": "Screen 1", "type": "screen", "displayId": "2528732444" },
  "region": { "x": 0.1, "y": 0.2, "w": 0.5, "h": 0.4 },  // v3: area picked before recording (normalized to the display) or null; seeds edits.crop
  "recovered": true,                                // v3: only on projects rebuilt by crash recovery
  "audio": { "system": true, "mic": false },
  "camera": false,
  "mimeTypes": { "screen": "video/webm;codecs=h264,opus", "camera": null },   // what MediaRecorder produced
  "displays": [ { "id": "2528732444", "bounds": {"x":0,"y":0,"width":1440,"height":900}, "scaleFactor": 2 } ],
  "files": { "screen": "screen.mp4", "cursor": "cursor.json" },              // + "camera"
  "processed": true,
  "media": { "duration": 2.96, "width": 2880, "height": 1800 },              // + cameraWidth/Height/Duration
  "thumbnail": "thumbnail.jpg",
  "edits": { … }                                     // see docs/EDITOR.md "Edits model"; null until first opened
}
```
**v1 → v2:** v1 projects have no `processed`, `media` or `thumbnail` fields and point at `.webm` files. The editor processes them on first open, so no migration step is needed.
**v2 → v3:** adds optional `region` and `recovered`. Missing means `null`/`false`; no migration.
**v4 → v5:** the microphone is recorded as its own file (`files.mic`, `mimeTypes.mic`, `media.micDuration`); `screen.*` then carries only system audio. Older projects have no `files.mic` and keep the mic mixed into the screen audio; the editor and export handle both. No migration.
**v3 → v4:** window recordings add `cursor.json` → `windowBounds`. Missing means no cursor mapping for that window recording (as before); no migration.

**Edits additions (2026-12-08, additive, `EDITS_VERSION` unchanged because `normalizeEdits`/`mergeStyle` fill defaults):** `edits.audio = { volume 0..2, enhance }`; `edits.style.camera.background` (`none|blur|color`), `backgroundBlur` (0..1), `backgroundColor`. `edits.clips[].speed` (optional, 0.25..4; absent = 1; P2-13). `edits.clips[].volume` / `.muted`, `edits.audio.fadeIn` / `.fadeOut` (P2-16). `edits.audio.micVolume` / `.systemVolume` (0..2, default 1; used only with a separate mic track, P2-16a). `edits.overlays[]` (text/arrow/box/blur, P2-17; missing = none; validated by `normalizeOverlays`).

## cursor.json
```jsonc
{
  "coordinateSpace": "screen-dip",
  "samples": [ { "t": 0, "x": 812, "y": 403 } ],              // only when the position changes (step function)
  "clicks":  [ { "t": 1530, "x": 640, "y": 220, "button": 1 } ], // uiohook mousedown; 1 = left, 2 = right, 3 = middle
  "windowBounds": [ { "t": 0, "x": 120, "y": 80, "w": 1280, "h": 800 } ] // v4, window sources only: step function, DIPs
}
```
- `t` is in ms on the **recording clock** (pauses removed), which is the same timeline as the media.
- **Screen sources.** Normalize a point with `(x - bounds.x) / bounds.width`, where `bounds` belongs to the display whose `id` equals `source.displayId`. See `editor/js/cursor-model.js`.
- **Window sources (v4).** `windowBounds` is the window's **client area** in DIPs (P1-15a: window capture records the client area only; the native title bar is not in the video, measured). Recordings made on 2026-12-09 before P1-15a stored the outer frame instead (test recordings only). Values are recorded only when it changes and never while paused or minimized. Normalize each sample and click against the entry active at its `t`. It comes from `src/main/recording/windowTracker.js`: a PowerShell helper polls every 50 ms using the HWND in the source id `window:<HWND>:<n>`. Recordings without it have no cursor mapping.
- **Resized windows.** Resizing a window while recording changes the video's frame size mid-stream (no letterboxing by Chromium). The editor and export fit every frame, centred with its aspect kept, into the **first** frame's size (`media.width/height`); `cursor-model.js` maps each `windowBounds` entry through the same fit (`letterboxFit`).
- Only mouse buttons are captured. No keyboard input is ever recorded.

## transcript.json
```jsonc
{ "provider": "gemini", "model": "gemini-flash-latest", "createdAt": "…", "language": "en", "text": "…", "wordTimingsEstimated": true,
  "words": [ { "start": 0.12, "end": 0.40, "text": "Hello" } ], "segments": [ { "start": 0, "end": 3.2, "text": "…" } ] }
```
Times are in source seconds. The editor copies `words` into `edits.captions.words`, where the user can edit them. This file is never modified after it's written.

## Versioning
Breaking manifest changes bump `PROJECT_SCHEMA_VERSION` in `src/shared/constants.js`. Readers must accept every older version. Changes to the `edits` shape bump `EDITS_VERSION` in `editor/js/defaults.js`, and `normalizeEdits()` must migrate older edits.
