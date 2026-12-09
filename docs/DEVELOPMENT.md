# Development guide

## Setup
- You need Windows 10 (2004+) or 11, and Node.js 20 or newer (tested with 26).
- Run `npm install`. It also runs `scripts/vendor.js`, which copies mediabunny, gifenc, the RNNoise worklet and MediaPipe tasks-vision into `src/renderer/vendor/` (gitignored).
- The first `npm start` downloads the Electron binary, which takes about a minute.
- **Optional:** `copy .env.example .env` and set `GEMINI_API_KEY` (or `OPENAI_API_KEY`), which captions need.

## Configuration (.env)
| Key | Used for |
|---|---|
| `GEMINI_API_KEY` | AI captions and transcript, default provider (`src/main/ai/gemini.js`) |
| `GEMINI_MODEL` | Optional (default `gemini-flash-latest`) |
| `OPENAI_API_KEY` | Alternative provider with real word timestamps (`src/main/ai/openai.js`) |
| `OPENAI_TRANSCRIBE_MODEL` | Optional override (default `whisper-1`) |
| `CASTORA_TRANSCRIBE_PROVIDER` | `gemini` or `openai` when both keys are set |

Lookup order: real environment variables, then `%APPDATA%\Castora\.env` (installed app), then `<repo>/.env` (development). Keys are only read in main. The renderer sees `ai:status` booleans only.

## Run and debug
| Task | How |
|---|---|
| Run | `npm start`. With DevTools for every window: `npm run dev` |
| Logs | Main-process `console.*` prints to the terminal. Renderer warnings and errors are forwarded as `[renderer:main\|editor\|controlbar\|region]` and appended to `%APPDATA%\Castora\logs\castora.log` (MediaPipe glog lines filtered) |
| Outbound requests | Any window request to http(s) is cancelled and printed once per host as `[privacy] blocked …` (ADR-015) |
| Open a project's editor directly | `npx electron . --open-editor=<projectId>` |
| Open an inspector tab | With `--open-editor`: `--tab=camera` (also audio, captions, zoom, clip, overlays, …) |
| Move the playhead | With `--open-editor`: `--seek=1.5` (output seconds), e.g. to capture overlays |
| Crop view | With `--open-editor`: `--crop` opens the interactive crop |
| Export dialog | With `--open-editor`: `--open-export` |
| Switch the main window view | `npx electron . --view=library` (also record, settings) |
| Screenshot for review | Add `--capture=C:\path\shot.png`. After about 6 s it saves the editor (or main window) and quits |
| End-to-end check | `npm run selftest` (see TESTING.md); real AI: `npm run selftest:ai` |
| Stuck instance | `Get-Process electron \| Stop-Process -Force`. The single-instance lock blocks new launches |
| Reload a renderer | Ctrl+R with DevTools focused. Main-process changes need a restart |

## Data locations
| What | Where |
|---|---|
| Settings and presets | `%APPDATA%\Castora\settings.json` |
| Recordings | `%USERPROFILE%\Videos\Castora\<id>\`, changeable in Settings |
| Exports | `%USERPROFILE%\Videos\Castora\Exports\` (the default in the save dialog) |
| Self-test exports | `%TEMP%\castora-selftest-*.mp4`. Deleted unless you pass `--keep` |

## Icons and branding
- Edit `src/assets/logo.svg`, then run `npm run icons`. That regenerates:
  - `build/icon.ico` (16–256 px, used by the exe and installer)
  - `build/icon.png`
  - `src/assets/icon.png` (window icon)
  - `src/assets/tray.png`
- The brand constants live in `src/shared/constants.js` and `package.json` (`name`, `productName`, `build.appId`, `build.copyright`).

## Packaging
- `npm run dist:win` writes `dist/Castora Setup <version>.exe` (NSIS, x64, per-user, the user can choose the folder) and `dist/win-unpacked/`.
- `"npmRebuild": false` is required. uiohook-napi ships N-API prebuilds, and a rebuild would need Visual Studio.
- Don't set `win.publisherName`; electron-builder 26 removed it. Signing settings go in `win.signtoolOptions` (P6-02).
- Check the packaged app with `dist\win-unpacked\Castora.exe --selftest`. Read the result from the exit code, since stdout isn't attached for GUI apps. Use `Start-Process -Wait -PassThru`.
- The build is unsigned until P6-02, so SmartScreen warns on install.

## Common problems
| Symptom | Cause / fix |
|---|---|
| Black video when recording a window | Protected or overlay content (DRM, some games). Record the screen instead |
| No system audio | Loopback records the default output device. Check the Windows sound settings |
| "Could not start video source" | The camera is in use by another app |
| Hotkey does nothing | Another app owns the accelerator. Settings shows a toast with the hotkeys that failed |
| No auto-zooms | Window recording (no cursor mapping yet), or no clicks happened during the recording |
| "OPENAI_API_KEY is not set" | Add it to `.env` (see above) and restart |
