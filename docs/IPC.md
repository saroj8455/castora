# IPC reference

Channels are defined in `src/shared/channels.js`, exposed in `src/preload/preload.js` as `window.api.*`, and handled in `src/main/ipc.js`.
**To add a channel, change all three files and this one.**

## Renderer → main (`invoke`, returns a Promise)
| `window.api…` | Channel | Args → Returns |
|---|---|---|
| `app.getInfo()` | `app:getInfo` | → `{name, version, platform, electron, chrome, node, website}` |
| `app.openWebsite()` | `app:openWebsite` | Opens devapihub.cloud in the default browser |
| `app.openNotices()` | `app:openNotices` | Opens THIRD_PARTY_NOTICES.txt (packaged: `resources/`) |
| `app.openLogs()` | `app:openLogs` | Opens `<userData>/logs` |
| `license.status()` | `license:status` | → `{state:'trial'|'trial-ended'|'licensed'|'expired', licensed, enforced, watermark, trialDaysLeft?, name?, email?, plan?, expires?, keyHint?}`. Never returns the key |
| `license.activate(key)` | `license:activate` | Verifies (string ≤ 4 KB) and stores → `{ok, status}` or `{ok:false, reason}` |
| `license.remove()` | `license:remove` | Forgets the key → status |
| `capture.selectRegion(displayId)` | `region:select` | Opens the area overlay on that display → `{x,y,w,h}` normalized, or `null` if cancelled. One at a time |
| `region.done(rect)` | `region:done` | Overlay only (sender must be the overlay): confirms the area; validated with `cleanRegion` |
| `capture.listSources()` | `sources:list` | → `[{id, name, type, displayId, thumbnail, appIcon}]` |
| `capture.prepare(id, {systemAudio})` | `capture:prepare` | The next `getDisplayMedia()` uses this source |
| `recording.create(meta)` | `recording:create` | `{source, region, audio, camera, mimeTypes}` → `{id, dir}`. Writes the `recording.json` crash breadcrumb |
| `recording.began(id)` | `recording:began` | Starts the clock, cursor sampler and click hook |
| `recording.writeChunk(id, track, buf)` | `recording:chunk` | Appends to `<track>.webm` (`screen` or `camera`) |
| `recording.pause/resume(id)` | `recording:pause` / `recording:resume` | |
| `recording.finish(id)` | `recording:finish` | → manifest (`processed: false`) |
| `recording.discard(id)` | `recording:discard` | Deletes the folder |
| `window.enterRecordingMode()` / `exitRecordingMode()` | `window:enterRecording` / `window:exitRecording` | Shows the control bar and minimizes, or the reverse |
| `library.list()` | `library:list` | → manifests + `{dir, urls, sizeBytes}`, newest first |
| `library.reveal(id)` / `remove(id)` / `openFolder()` | `library:reveal` / `library:delete` / `library:openFolder` | |
| `project.get(id)` | `project:get` | → manifest + `{urls:{screen,camera,cursor,thumbnail}, dir, cursor:{samples,clicks}}` |
| `project.update(id, {patch, deleteFiles})` | `project:update` | Allowed patch keys: `title, files, processed, media, thumbnail, edits, mimeTypes`. Files still referenced in `files` are never deleted |
| `project.saveEdits(id, edits)` | `project:saveEdits` | Editor autosave |
| `project.writeFile(id, name, bytes)` | `project:writeFile` | Writes a small file (e.g. `thumbnail.jpg`). `project.json` is refused |
| `project.importImage(id)` | `project:importImage` | Open dialog → copies the image into the project → `{file, url}` or `null` |
| `editor.open(id)` | `editor:open` | Opens the project's editor window, or focuses it if already open |
| `ai.status()` | `ai:status` | → `{transcription:boolean, provider:'gemini'\|'openai'\|null, providerLabel, envFiles:{userData, dev}}`. Never returns key values |
| `ai.modelStatus()` | `ai:modelStatus` | `{id, label, installed, bytes, downloading}` for the on-device speech model (P4-06) |
| `ai.downloadModel()` | `ai:modelDownload` | Downloads/verifies the pinned model files (progress via `ai.onModelProgress`) → status. Joins a running download |
| `ai.removeModel()` | `ai:modelRemove` | Deletes `<userData>/models/<id>` → status |
| `ai.saveTranscript(id, {words, language})` | `ai:saveTranscript` | Validates on-device transcription words and writes `transcript.json` (`provider: 'local'`) → the cleaned transcript |
| `ai.transcribe(id, audioFile, {language, duration})` | `ai:transcribe` | Sends `<project>/<audioFile>` to the provider (from main) → `{provider, words:[{start,end,text}], segments, text, language, wordTimingsEstimated}`. Saves `transcript.json`, deletes the upload file |
| `exporter.begin({title, format})` | `export:begin` | Save dialog (`mp4`, `gif` or `srt`) → `{token, path, name}` or `null` |
| `exporter.begin({title, format, quick: true})` | `export:begin` | Quick export: no dialog, `<outputDir>/Exports/<title>[ (n)].<fmt>` (never overwrites) |
| `exporter.begin({projectId, projectFile})` | `export:begin` | Write job inside the project (`<name>.mp4/.jpg/.ogg`), no dialog |
| `exporter.write(token, bytes, position)` | `export:write` | Positional write |
| `exporter.finish(token)` / `abort(token)` | `export:finish` / `export:abort` | → `{path, size}`; abort deletes the partial file |
| `exporter.reveal(token)` / `open(token)` | `export:reveal` / `export:open` | |
| `exporter.copyFile(token)` | `export:copyFile` | Puts the exported file on the clipboard (Windows file drop list) → `{mode:'file'\|'path'}` |
| `settings.get()` / `update(patch)` / `chooseOutputDir()` | `settings:*` | `update` → settings + `{resolvedOutputDir, failedHotkeys}` |
| (export formats) | `export:begin` | `format` may be `mp4`, `webm`, `gif` or `srt` (P3-09 added `webm`) |
| `settings.suspendHotkeys(bool)` | `hotkeys:suspend` | P1-14: `true` unregisters the global shortcuts while the hotkey recorder listens; `false` re-registers them and returns the accelerators that failed |

## Renderer → main (`send`)
| `window.api…` | Channel | Payload |
|---|---|---|
| `commands.send(cmd)` | `control:command` | `stop`, `pause`, `resume`, `togglePause` or `cancel`. Forwarded to the main window |

## Main → renderer events (each `on…` returns an unsubscribe function)
| Subscribe with | Channel | Payload | Sent to |
|---|---|---|---|
| `commands.onCommand(cb)` | `evt:command` | `{command}`: `start`, `stop`, `pause`, `resume`, `togglePause` or `cancel` | main window |
| `recording.onState(cb)` | `evt:recState` | `{state, elapsedMs, at}` | all windows, and the tray updates |
| `library.onChanged(cb)` | `evt:libraryChanged` | `{}` | all windows |
| `ai.onModelProgress(cb)` | `evt:modelProgress` | `{received, total}` bytes | the window that started the download |

## Custom protocol
`castora-media://project/<id>/<file>` serves project files with Range, HEAD and CORS (`*`) support. It's registered as standard, secure, stream and fetch-enabled. Renderers get these URLs from `project.get` and `library.list`.

## Validation rules
- Project ids must match `/^[\w-]+$/`. File names must match `/^[\w.-]+$/`.
- Chunk `track` must be in `TRACKS`. Recording calls must match the active session id.
- Export tokens are random UUIDs that map to paths chosen in main.
- Renderers have **no network access** (session-level block, ADR-015). `castora-media:` and `file:` only.
