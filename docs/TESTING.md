# Testing

## Automated: `npm run selftest`
The self-test runs the real code paths end to end, with no UI interaction:
1. **Record** the primary screen with system audio, through the real `App.Recorder`: 1.2 s, pause 0.8 s, then 1.8 s more.
2. **Post-process:** remux to MP4, read the media info, write the thumbnail.
3. **Open the editor** (hidden window) and replace the edits with 2 clips (a cut in the middle), 1 manual zoom and synthetic caption words.
4. **Captions without an API key:** generate the SRT, and extract the upload audio (`transcribe-audio.ogg`).
5. **Export** a 720p30 MP4 through the export dialog code path, with voice clarity on (RNNoise offline chain).
6. **Area selection:** opens the real overlay window and confirms a rect through its API before recording; the rect must reach `project.json.region` and `edits.crop`.
7. **Voice clarity:** fan-like noise through `renderOffline` must drop ≥ 15 dB (typically ~30 dB).
8. **Webcam background:** the segmenter loads under the editor CSP; a person-free frame comes back fully replaced by the color; a second export with a synthetic webcam track and blur.
9. **Local-only:** `fetch("https://example.com")` from the editor must fail.
10. **Crash recovery:** when the session finishes, the WebM (minus its last 3 KB) and `recording.json` are copied to a new folder; `recovery.scan` must rebuild it and post-processing must remux it.

It prints one `SELFTEST {json}` line and exits with **0 for a pass, 1 for a fail**.

| Check | Pass condition |
|---|---|
| `durationExcludesPause` | Duration is between 2.5 s and 3.6 s |
| `processed`, `remuxedToMp4`, `rawWebmRemoved`, `thumbnail` | All true |
| `editsSaved` | `project.json` has 2 clips, 1 zoom and `audio.enhance` |
| `region.cropApplied` | Saved crop equals the picked area |
| `denoise.reductionDb` | ≥ 15 |
| `cameraFx` | 640 wide, red center, `network: "blocked"`, blur export > 10 KB |
| `recovery` | Found, processed, duration > 0.5 s |
| `captions.srtCues` | At least 1 |
| `captions.audioIsOgg` | The file starts with `OggS` |
| `export.mp4Header` | `ftyp` |
| `export` size | 1280×720 and more than 10 KB |

Everything it creates is deleted. Add `--keep` to keep the project and export (both paths are printed): `npx electron . --selftest --keep`.

**Packaged build:** `Start-Process dist\win-unpacked\Castora.exe -ArgumentList --selftest -Wait -PassThru`, then check `.ExitCode`.

## AI: `npm run selftest:ai`
Transcribes `test/fixtures/speech.wav` (9.7 s generated speech with known text, including "um" and "uh") through the real provider in main. Pass: ≥ 20 words, ≥ 5 keywords, ≥ 1 filler, monotonic times, last word ≤ 10.5 s, `transcript.json` saved. Prints `SELFTEST_AI {json}`. Needs `GEMINI_API_KEY` or `OPENAI_API_KEY`; costs one small API call.

### Not covered automatically
- The OpenAI provider (no key available); Gemini is covered by `selftest:ai`.
- Copy file to clipboard (it would overwrite the tester's clipboard); verified by hand 2026-12-08.
- Quality of voice clarity / webcam segmentation on real people and rooms: verified with a portrait photo and generated speech, judge by ear and eye.
- Microphone and webcam (they need devices).
- Interactive UI: drags, sliders, keyboard shortcuts. Use the manual checklist and `--capture` screenshots.

## Inspecting an export (agents)
1. Run the self-test with `--keep`.
2. In a throwaway Electron script, load a blank page.
3. Import `src/renderer/vendor/mediabunny.mjs` with a `file:///` URL.
4. `fetch('file:///…mp4')` → `BlobSource` → `VideoSampleSink.getSample(t)` → draw it to an `OffscreenCanvas` → save a PNG → view it.
5. Delete the kept files afterwards.

## Manual checklist (run the parts your change touches)
**Record**
- [ ] Sources have thumbnails. The mic meter moves. The webcam preview is round.
- [ ] Start runs the countdown, minimizes the window and shows the control bar. The bar is not visible in the recording.
- [ ] Pause and Resume work. ✕ discards the recording.
- [ ] Stop shows "Processing…" and then opens the editor (if the setting is on). The Library shows a thumbnail.
- [ ] Settings → Hotkeys: click Start/stop, press Alt+F9: it saves and works globally; Ctrl+C is rejected; using the same keys for both is rejected; Esc cancels; Backspace turns it off.
- [ ] Ctrl+Shift+R and Ctrl+Shift+P work globally. The tray menu can start and stop a recording.
- [ ] Unplug the mic or webcam while recording: a notification appears and the recording continues. Settings → "Stop recording after" 5 minutes stops by itself.
- [ ] A red border surrounds the recorded screen/area (amber dashed while paused) and is not in the video; the Settings toggle turns it off.

**Editor**
- [ ] It opens with auto-zooms when you clicked during recording.
- [ ] Play, pause, Space, arrow keys and scrubbing work, and playback skips cut regions.
- [ ] Clips: split (S), delete (Del), trim by dragging the edges. Undo and redo restore each step.
- [ ] Crop: C (or Frame → Crop on preview) shows the whole recording; corner/edge handles and moving work, size label updates; Enter/Esc/Done returns to the preview with the new crop; undo restores it.
- [ ] Overlays: Title card covers the frame with title + subtitle, fades in/out, colors editable;  T adds text; Overlays tab adds arrow/box/blur; drag them on the preview (box/blur resize from the bottom-right corner, arrow tip/tail); they zoom with the content; blur hides text in the export; Del removes the selected one.
- [ ] Webcam layout (recording with a webcam): Overlays → Camera adds a segment; Fullscreen morphs the bubble to full frame and back; Hidden fades it out; same in the export.
- [ ] Clip audio: mute a clip → silent in preview and export; clip volume 50% is quieter; Audio → Fade in/out 1 s fades both.
- [ ] Export formats: WebM and MP4 HEVC (if offered) play in VLC/Windows Media Player with sound; H.264 stays the default.
- [ ] Clip speed: Clip tab → 2x on one clip halves its width on the timeline, playback runs fast with normal-pitch voice, and the export has the same length and stays in sync.
- [ ] Zooms: Z adds one. Drag to move, drag edges to resize. The level slider works. With Follow off, clicking the preview sets the focus.
- [ ] Every background type, padding, radius, shadow, aspect and crop updates the preview live.
- [ ] Camera: shape, size, position, border and mirror (only if a webcam was recorded). Background Blur / Color separates you from the room; blur strength slider works.
- [ ] Audio: Enhance voice audibly removes fan/keyboard noise during playback; volume slider works; the export sounds the same.
- [ ] Captions: "Remove filler words" cuts um/uh.
- [ ] Cursor: highlight and ripple appear at the cursor and click positions.
- [ ] Captions (needs a key): Generate, words highlight in sync, editing a word updates the caption, ✂ cuts a sentence, SRT export works.
- [ ] Presets: save, apply on another project, set as default (a new recording picks it up).
- [ ] Rename the title; "All changes saved" appears. Close and reopen: everything is restored.

**Export**
- [ ] MP4 at 1080p60: progress and ETA. The file plays in Windows Media Player with audio, and cuts and zooms match the preview.
- [ ] 4K export works. Cancel stops the export and deletes the partial file.
- [ ] GIF at 640 px / 15 fps plays in a browser.
- [ ] "Copy file", then paste into a folder / chat: the video file is pasted.
- [ ] ⚡ Quick export (or Ctrl+Shift+E): no dialog, file appears in VideosCastoraExports (a second run makes "(2)"), and it can be pasted right away.

**License**
- [ ] Settings → License shows the trial days. `npm run license -- issue --name Test --days 30`, paste → Activate shows "Castora Pro". Remove works. A changed character in the key is rejected.

**Record (new)**
- [ ] Select area… → drag → Use this area: the text shows the area; the editor opens cropped. Esc cancels.
- [ ] Kill Castora in Task Manager while recording, start it again: a notification appears and the Library shows a "Recovered" item that opens and plays.

**About**
- [ ] Third-party licenses opens the notices; Open logs folder opens `%APPDATA%\Castora\logs`.
