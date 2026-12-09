# AGENTS.md: rules for any AI coding agent in this repo

> Tool-agnostic. Claude Code reads this via `CLAUDE.md`. Other agents (Codex, Cursor, Copilot…) read it directly.

## What this project is
**Castora by DevAPIHub** (https://devapihub.cloud) is a Windows-first desktop **screen recorder and video editor** built with Electron. It covers recording, an auto-zoom editor, backgrounds, webcam styling, MP4/GIF export and AI captions. The owner sells it commercially, so all code and assets must be original.
The folder is still named `CanvidClone` for historical reasons. The product name is **Castora**.

## Project status
**v0.2.0 is feature-complete (2026-12-09), and the owner has closed active development.** Open roadmap items are either owner decisions (sales/keys, signing, trademark, privacy policy, update hosting, macOS) or editor/AI extras the owner chose to skip. Don't start them unless the owner asks. See `MEMORY.md` → "Current status".

## Start-of-session checklist (every time)
1. Read **`MEMORY.md`**: current status, the next task, known issues and gotchas.
2. Find your task in **`docs/ROADMAP.md`**. Task IDs look like `P4-03`.
3. Read the matching part of **`docs/ARCHITECTURE.md`**. Read **`docs/EDITOR.md`** too if you'll touch `src/renderer/editor/`.
4. Run `npm run selftest` to confirm everything works before you change anything.

## End-of-task checklist (this is how the next session picks up)
1. `npm run selftest` passes. Also run the manual checks in `docs/TESTING.md` for any UI you touched.
2. Tick the task in `docs/ROADMAP.md` and add any follow-up tasks you found.
3. Update `MEMORY.md`: "Current status", "Next up", and one line in "Session log".
4. Update the affected docs in the same change: `IPC.md`, `RECORDING-FORMAT.md`, `ARCHITECTURE.md`, `EDITOR.md`, `DECISIONS.md`.

## Hard rules
- **No proprietary material.** Never read, decompile, extract (`app.asar`) or copy code, images, icons, fonts, sounds or text from Canvid or any other commercial app. Use public feature descriptions only. See `docs/LEGAL-AND-BRANDING.md`.
- **The security model is fixed:**
  - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
  - Renderers reach main **only** through `window.api` (`src/preload/preload.js`).
  - Renderers never send file paths, only project ids and validated file names. Files are served through `castora-media://`.
- **Secrets stay in main.** API keys come from `.env` (`src/main/env.js`). Renderers only get capability flags (`ai:status`). Never send a key to a renderer, and never log one.
- **Adding an IPC channel** means updating `src/shared/channels.js`, `src/preload/preload.js` (the sandboxed preload can't `require`, so names are duplicated) and `docs/IPC.md`. Validate every argument in main.
- **Recording-format changes** bump `PROJECT_SCHEMA_VERSION` (`src/shared/constants.js`) and update `docs/RECORDING-FORMAT.md`. Old projects must still open.
- **Preview and export share code.** All visuals go through `compositor.js` and `scene.js`. Never add a preview-only effect.
- **Windows is the base target.**
- **Local-only (ADR-015).** No cloud/S3/telemetry. Renderers have no network access; the only outbound calls are from main: the cloud caption request, and the user-requested speech-model download (ADR-021).
- **Dependencies** need an ADR line in `docs/DECISIONS.md` (why, plus license). No GPL in the shipped app. LGPL is allowed only as a separate binary. MPL files must stay unmodified, or the modifications must be published.

## Commands
| Command | Purpose |
|---|---|
| `npm install` | Installs dependencies and copies browser libraries into `src/renderer/vendor/` (postinstall) |
| `npm start` / `npm run dev` | Run the app (dev opens DevTools) |
| `npm run selftest` | Headless end-to-end check: area select → record (screen, plus a real window that is resized mid-recording) → crash recovery → remux → edit → captions → voice clarity → webcam blur → separate mic mix → export. Exits 0 on pass, 1 on fail. If the installed app is running, add `--user-data-dir=<temp dir>` |
| `npm run selftest:asr` | Self-test plus on-device captions: downloads/verifies the speech model (77 MB, once) and transcribes `test/fixtures/speech.wav` in the editor worker |
| `npm run selftest:ai` | Real transcription of `test/fixtures/speech.wav` (needs a key in `.env`, one small API call) |
| `npm run license -- issue --name … --email … [--days N|--lifetime]` | Owner tool: issue a license key (docs/LICENSING.md). Never ship or commit the private key |
| `npm run notices` | Regenerate `src/assets/THIRD_PARTY_NOTICES.txt` after any shipped dependency change |
| `npm run icons` | Regenerate the icons from `src/assets/logo.svg` |
| `npm run dist:win` | Build the NSIS installer into `dist/` |
| `npx electron . --open-editor=<id> --capture=<png>` | Open a project's editor and save a screenshot after about 6 s (see DEVELOPMENT.md) |

Renderer warnings and errors are forwarded to the terminal as `[renderer:<window>] …`.

## Code conventions
- No bundler (ADR-003/007).
  - **Main:** CommonJS.
  - **Main window and control bar:** classic scripts plus the `window.App` namespace.
  - **Editor** (`src/renderer/editor`) **and** `src/renderer/shared`: native ES modules.
- Keep modules small and single-purpose. `main.js` files only do wiring.
- Comment the *why*. Every file starts with a 1–3 line purpose comment.
- Show user-facing errors as a toast. Never fail silently.
