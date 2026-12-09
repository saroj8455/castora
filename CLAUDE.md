# CLAUDE.md

@AGENTS.md

## Claude Code specifics
- **Always start with `MEMORY.md`**, then your task in `docs/ROADMAP.md`. Don't re-explore the whole repo: the file maps are in `docs/ARCHITECTURE.md` and `docs/EDITOR.md`.
- The shell is Windows: PowerShell is primary and Git Bash is available.
  - **Kill stray instances first:** `Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force`. The app holds a single-instance lock.
  - **If the owner's installed Castora is running** (`C:\Program Files\Castora\Castora.exe`), a dev run exits at once because of that lock. Never close the owner's app. Run with a separate profile instead: `npx electron . --selftest --user-data-dir=<scratchpad>\ud`.
  - **On-device captions:** `npm run selftest:asr` (= `--selftest --with-asr`) downloads/verifies the 77 MB model once and checks a real transcription.
  - **Verify:** `npx electron . --selftest` prints one `SELFTEST {json}` line. Add `--keep` to inspect the project and export it produces.
  - **Check UI changes:** `npx electron . --open-editor=<projectId> --capture=<scratchpad>\shot.png` (or `--view=library|settings|record`), then read the PNG.
  - **Inspect an exported MP4:** decode frames with mediabunny in a throwaway Electron script (see `docs/TESTING.md`).
- **Clean up after testing.** Delete any project folders you created under `%USERPROFILE%\Videos\Castora` and any `castora-selftest-*.mp4` in `%TEMP%`. Never touch recordings you didn't create.
- Implement large tasks in vertical slices, and keep `npm run selftest` green after each one.
- **Project status (2026-12-09):** v0.2.0 is feature-complete and the owner has closed the project. Don't start new roadmap tasks on your own; do what the owner asks. The open items and who owns them are in `MEMORY.md` → "Current status".
- Finishing a task means code, docs and a `MEMORY.md` update. If you're running low on context, update `MEMORY.md` "Next up" first with exactly where you stopped.
