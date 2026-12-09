# Feature spec and status

The target feature set comes from public marketing descriptions of products in this category (read 2026-12-08). Only the *what* comes from there. Castora's design, code and assets are original.

Status: ✅ done · 🟡 partial · ⬜ not started. The task IDs refer to [ROADMAP.md](ROADMAP.md).

## Recording
| Feature | Status | Notes |
|---|---|---|
| Full-screen recording, single-window recording | ✅ | A window recording stops automatically if the window closes |
| Region (area) recording | 🟡 | Record the full screen, then crop in the editor. A drag-to-select overlay is P1-11 |
| System audio and microphone | ✅ | Windows loopback plus mic, recorded as separate tracks with their own volumes (voice clarity applies to the mic only). Includes a device picker and level meter |
| Screen and webcam together | ✅ | The webcam is a separate file, so it stays fully editable |
| Countdown, pause/resume, discard, floating control bar, global hotkeys, tray menu | ✅ | The control bar is hidden from the capture. Hotkeys are set by pressing them in Settings |
| Cursor and click tracking | ✅ | 60 Hz positions plus native click hook. Screens and windows (window bounds tracked over time, P1-15) |
| Frame rate up to 60 fps, bitrate presets | ✅ | Settings |

## Editing
| Feature | Status | Notes |
|---|---|---|
| Real-time preview | ✅ | Uses the same compositor as export |
| Backgrounds | ✅ | 6 original wallpapers, 10 gradients, 10 colors plus a custom color, your own image with blur |
| Padding, rounded corners, shadow | ✅ | |
| Aspect ratio | ✅ | Auto, 16:9, 9:16, 1:1, 4:5, 4:3 |
| Crop | ✅ | Left/right/top/bottom sliders. An interactive crop handle is P2-11 |
| Webcam: shape, size, roundness, border, mirror, position, offset, shrink while zoomed | ✅ | Shapes: circle, squircle, rounded, landscape |
| Webcam background blur or color | ✅ | On-device person segmentation (MediaPipe), nothing uploaded |
| Record a selected area | ✅ | "Select area…" in the Record view; the editor opens cropped to it (crop stays adjustable) |
| Safe long recordings | ✅ | Won't start with <1 GB free; stops and saves when the drive is nearly full or at an optional length limit (Settings); an unplugged mic/webcam doesn't end the recording |
| Recording border | ✅ | Red frame around the recorded screen/area (amber while paused), never in the video. Settings → While recording |
| Crash recovery | ✅ | Recordings cut off by a crash reappear in the Library as "Recovered" |
| Timeline | ✅ | Trim, split, delete, scrub, timeline zoom, undo/redo |
| Webcam layouts over time | ✅ | Overlays → Camera: make the webcam fullscreen or hide it for a stretch, with a smooth transition |
| Visual crop | ✅ | Frame → Crop on preview (C): drag the crop rectangle over the whole recording |
| Text & annotations | ✅ | Overlays tab / T: full-frame title cards (intro/chapter/outro), text (titles, notes), arrows, highlight boxes, blur boxes to hide sensitive info. Drag on the preview; they follow zoom and cuts |
| Clip volume, mute and fades | ✅ | Clip tab: mute or change the volume of one clip; Audio tab: fade in/out |
| Clip speed | ✅ | Clip tab: 0.25x–4x per clip (split first to speed up just one part). Voice keeps its pitch in preview and export |
| Manual zoom | ✅ | Add, move, resize, set the level, follow the cursor or click the preview to set the focus |
| Automatic zoom from clicks | ✅ | Generated when a project is first opened, and again on demand |
| Cursor effects: highlight, click ripple | ✅ | Drawn on top of the cursor in the recording |
| Cursor hide, resize, smoothing | ⬜ | Needs a cursor-free capture (P2-09) |
| Presets | ✅ | Save, apply, delete, and set a default for new recordings |
| Autosave and rename | ✅ | |

## Exporting
| Feature | Status | Notes |
|---|---|---|
| MP4 export (H.264 + AAC) | ✅ | 720p, 1080p, 1440p, 4K at 24/30/60 fps. Standard, high and very high quality. Uses the computer's built-in video encoder (hardware where available) |
| GIF export | ✅ | 480–1024 px wide at 10–25 fps |
| Progress, ETA, cancel, show in folder, open | ✅ | |
| Subtitles (.srt) | ✅ | Times follow the edited timeline |
| Copy exported file to clipboard | ✅ | "Copy file" after export: paste into chat apps, email or a folder |
| WebM and HEVC | ✅ | Export as WebM (VP9 + Opus) or MP4 with HEVC (smaller files) when the computer supports it |
| One-click quick export | ✅ | ⚡ Quick export (Ctrl+Shift+E): last settings, saved to VideosCastoraExports and copied to the clipboard |

## AI
| Feature | Status | Notes |
|---|---|---|
| Captions | ✅ | Google Gemini (`GEMINI_API_KEY`, default) or OpenAI (`OPENAI_API_KEY`). Word-by-word highlight, plus position, size, colors and background |
| Remove filler words | ✅ | One click cuts every "um", "uh", "erm", "hmm" |
| Transcript editing | ✅ | Edit words to fix captions. ✂ cuts a sentence out of the video |
| Voice clarity | ✅ | Audio tab: "Enhance voice" (on-device RNNoise noise removal + EQ + leveling) and volume. Same in preview and export |
| AI avatar | ⬜ | P4-05, low priority |

## Cloud and sharing
| Feature | Status | Notes |
|---|---|---|
| Cloud library, share links | ❌ | Dropped: Castora is local-only (ADR-015). Share by exporting and copying the file |

## Setting up AI captions
**On this PC (default, no key):** open the **Captions** tab, click **Download speech model** once (77 MB, from Hugging Face), type the spoken language (default `en`), then click **Generate captions**. Nothing is uploaded.

**Cloud AI (optional):**
1. Get a Google Gemini API key (or an OpenAI key).
2. Put `GEMINI_API_KEY=...` (or `OPENAI_API_KEY=sk-...`) in one of these files:
   - `.env` in the project root, when running from source
   - `%APPDATA%\Castora\.env`, for the installed app
3. Restart Castora.
4. In the editor, open the **Captions** tab and click **Generate captions**.

The audio, as mono Opus at 32 kbps, is sent to the chosen provider (Google or OpenAI) only when you click Generate. This is the only data Castora ever sends anywhere. Mention it in the privacy policy (see LEGAL-AND-BRANDING.md).
