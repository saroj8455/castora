// All ipcMain handlers. Channel reference: docs/IPC.md.
const fs = require('fs');
const path = require('path');
const { app, ipcMain, shell, dialog, BrowserWindow, Notification } = require('electron');
const C = require('../shared/channels');
const { WEBSITE } = require('../shared/constants');
const capture = require('./capture');
const settings = require('./settings');
const library = require('./library');
const exporter = require('./exporter');
const ai = require('./ai');
const localModel = require('./ai/localModel');
const license = require('./license');
const { RecordingSession, cleanRegion } = require('./recording/recordingSession');
const guard = require('./recording/guard');
const { createRegionOverlay } = require('./windows');

/**
 * @param {object} ctx  shared app context created in main.js
 *   ctx.getMainWindow(), ctx.recording { session, state }, ctx.broadcastRecState(),
 *   ctx.sendCommand(cmd), ctx.enterRecordingMode(), ctx.exitRecordingMode(),
 *   ctx.applyHotkeys(), ctx.openEditor(id), ctx.notifyLibraryChanged()
 */
function registerIpc(ctx) {
  const requireSession = (id) => {
    const s = ctx.recording.session;
    if (!s || s.id !== id) throw new Error('No active recording with that id');
    return s;
  };
  const senderWindow = (e) => BrowserWindow.fromWebContents(e.sender);

  ipcMain.handle(C.APP_INFO, () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    website: WEBSITE,
  }));
  ipcMain.handle(C.APP_OPEN_WEBSITE, () => shell.openExternal(WEBSITE));
  // ---- license (P6-04): renderer gets status only, never the stored key ----
  ipcMain.handle(C.LICENSE_STATUS, () => license.status());
  ipcMain.handle(C.LICENSE_ACTIVATE, (_e, key) => license.activate(key));
  ipcMain.handle(C.LICENSE_REMOVE, () => license.remove());
  ipcMain.handle(C.APP_OPEN_LOGS, () => shell.openPath(require('./logger').logDir()));
  // Packaged: resources/THIRD_PARTY_NOTICES.txt (extraResources; files inside app.asar can't be opened).
  ipcMain.handle(C.APP_OPEN_NOTICES, () =>
    shell.openPath(app.isPackaged ? path.join(process.resourcesPath, 'THIRD_PARTY_NOTICES.txt') : path.join(__dirname, '../assets/THIRD_PARTY_NOTICES.txt'))
  );

  // ---- capture ----
  ipcMain.handle(C.SOURCES_LIST, () => {
    // P1-15a: the user is about to pick a source; start a window-tracking helper so a window
    // recording is tracked from its first frame (the helper needs ~1 s to start)
    require('./recording/windowTracker').prewarm();
    return capture.listSources();
  });
  ipcMain.handle(C.CAPTURE_PREPARE, (_e, sourceId, opts) => capture.prepare(sourceId, opts));

  // ---- area selection (P1-11): one overlay at a time, resolved by region:done or closing it ----
  let regionPending = null;
  ipcMain.handle(C.REGION_SELECT, (e, displayId) => {
    if (regionPending) return null;
    const { screen } = require('electron');
    const display = screen.getAllDisplays().find((d) => String(d.id) === String(displayId)) || screen.getPrimaryDisplay();
    const caller = senderWindow(e);
    const overlay = createRegionOverlay(display);
    return new Promise((resolve) => {
      regionPending = { overlay, resolve };
      overlay.on('closed', () => {
        if (regionPending && regionPending.overlay === overlay) {
          regionPending = null;
          resolve(null);
        }
        if (caller && !caller.isDestroyed()) caller.focus();
      });
    });
  });
  ipcMain.handle(C.REGION_DONE, (e, rect) => {
    if (!regionPending || e.sender !== regionPending.overlay.webContents) return;
    const { overlay, resolve } = regionPending;
    regionPending = null;
    resolve(cleanRegion(rect));
    overlay.close();
  });

  // ---- recording lifecycle ----
  ipcMain.handle(C.REC_CREATE, (_e, meta) => {
    if (ctx.recording.session) throw new Error('A recording is already in progress');
    guard.checkCanStart(settings.getOutputDir()); // P1-16: low disk
    const session = new RecordingSession({ outputDir: settings.getOutputDir(), meta });
    ctx.recording.session = session;
    return { id: session.id, dir: session.dir };
  });

  ipcMain.handle(C.REC_BEGAN, (_e, id) => {
    requireSession(id).begin();
    ctx.recording.state = 'recording';
    ctx.broadcastRecState();
    // P1-16: stop gracefully on low disk / length cap (the renderer finishes and saves as usual)
    guard.watch(
      () => ({ session: ctx.recording.session, state: ctx.recording.state }),
      (reason) => {
        console.log(`[guard] ${reason}`);
        ctx.sendCommand('stop');
        if (Notification.isSupported()) new Notification({ title: 'Castora', body: reason }).show();
      }
    );
  });

  ipcMain.handle(C.REC_CHUNK, (_e, id, track, data) => {
    requireSession(id).writeChunk(track, data);
  });

  ipcMain.handle(C.REC_PAUSE, (_e, id) => {
    requireSession(id).pause();
    ctx.recording.state = 'paused';
    ctx.broadcastRecState();
  });

  ipcMain.handle(C.REC_RESUME, (_e, id) => {
    requireSession(id).resume();
    ctx.recording.state = 'recording';
    ctx.broadcastRecState();
  });

  ipcMain.handle(C.REC_FINISH, async (_e, id) => {
    const manifest = await requireSession(id).finish();
    guard.unwatch();
    ctx.recording.session = null;
    ctx.recording.state = 'idle';
    ctx.broadcastRecState();
    ctx.notifyLibraryChanged();
    return manifest;
  });

  ipcMain.handle(C.REC_DISCARD, async (_e, id) => {
    await requireSession(id).discard();
    guard.unwatch();
    ctx.recording.session = null;
    ctx.recording.state = 'idle';
    ctx.broadcastRecState();
  });

  // ---- window mode ----
  ipcMain.handle(C.WINDOW_ENTER_RECORDING, () => ctx.enterRecordingMode());
  ipcMain.handle(C.WINDOW_EXIT_RECORDING, () => ctx.exitRecordingMode());

  // control bar buttons -> forwarded to the main window, which owns the recorder
  ipcMain.on(C.CONTROL_COMMAND, (_e, command) => ctx.sendCommand(command));

  // ---- library ----
  ipcMain.handle(C.LIBRARY_LIST, () => library.list());
  ipcMain.handle(C.LIBRARY_REVEAL, (_e, id) => shell.openPath(library.projectDir(id)));
  ipcMain.handle(C.LIBRARY_DELETE, (_e, id) => {
    library.remove(id);
    ctx.notifyLibraryChanged();
  });
  ipcMain.handle(C.LIBRARY_OPEN_FOLDER, () => {
    const dir = settings.getOutputDir();
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });

  // ---- projects ----
  ipcMain.handle(C.PROJECT_GET, (_e, id) => library.get(id));
  ipcMain.handle(C.PROJECT_UPDATE, (_e, id, change) => {
    const res = library.update(id, change || {});
    ctx.notifyLibraryChanged();
    return res;
  });
  ipcMain.handle(C.PROJECT_SAVE_EDITS, (_e, id, edits) => library.saveEdits(id, edits));
  ipcMain.handle(C.PROJECT_WRITE_FILE, (_e, id, file, data) => library.writeFile(id, file, data));
  ipcMain.handle(C.PROJECT_IMPORT_IMAGE, async (e, id) => {
    const res = await dialog.showOpenDialog(senderWindow(e), {
      title: 'Choose a background image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const file = library.importFile(id, res.filePaths[0], 'background');
    return { file, url: library.mediaUrl(id, file) };
  });

  ipcMain.handle(C.EDITOR_OPEN, (_e, id) => {
    library.projectDir(id); // validates id
    ctx.openEditor(id);
  });

  // ---- AI ----
  ipcMain.handle(C.AI_STATUS, () => ai.status());
  ipcMain.handle(C.AI_TRANSCRIBE, (_e, id, audioFile, opts) => ai.transcribe(id, audioFile, opts));
  // P4-06 on-device captions: model download/remove (main does the only network access) + saving the result
  ipcMain.handle(C.AI_MODEL_STATUS, () => localModel.status());
  ipcMain.handle(C.AI_MODEL_DOWNLOAD, (e) =>
    localModel.download((p) => {
      if (!e.sender.isDestroyed()) e.sender.send(C.EVT_MODEL_PROGRESS, p);
    })
  );
  ipcMain.handle(C.AI_MODEL_REMOVE, () => localModel.remove());
  ipcMain.handle(C.AI_SAVE_TRANSCRIPT, (_e, id, transcript) => ai.saveLocalTranscript(id, transcript));

  // ---- export ----
  ipcMain.handle(C.EXPORT_BEGIN, (e, opts) => exporter.begin(senderWindow(e), opts || {}));
  ipcMain.handle(C.EXPORT_WRITE, (_e, token, data, position) => exporter.write(token, data, position));
  ipcMain.handle(C.EXPORT_FINISH, (_e, token) => exporter.finish(token));
  ipcMain.handle(C.EXPORT_ABORT, (_e, token) => exporter.abort(token));
  ipcMain.handle(C.EXPORT_REVEAL, (_e, token) => exporter.reveal(token));
  ipcMain.handle(C.EXPORT_OPEN, (_e, token) => exporter.open(token));
  ipcMain.handle(C.EXPORT_COPY_FILE, (_e, token) => exporter.copyFile(token));

  // ---- settings ----
  ipcMain.handle(C.SETTINGS_GET, () => ({
    ...settings.get(),
    resolvedOutputDir: settings.getOutputDir(),
  }));
  ipcMain.handle(C.HOTKEYS_SUSPEND, (_e, suspend) => {
    if (typeof suspend !== 'boolean') throw new Error('suspend must be a boolean');
    if (suspend) require('./hotkeys').unregisterAll();
    else return ctx.applyHotkeys();
    return [];
  });
  ipcMain.handle(C.SETTINGS_UPDATE, (_e, patch) => {
    const updated = settings.update(patch || {});
    const failedHotkeys = patch && patch.hotkeys ? ctx.applyHotkeys() : [];
    if (patch && 'outputDir' in patch) ctx.notifyLibraryChanged();
    return { ...updated, resolvedOutputDir: settings.getOutputDir(), failedHotkeys };
  });
  ipcMain.handle(C.SETTINGS_CHOOSE_OUTPUT_DIR, async (e) => {
    const res = await dialog.showOpenDialog(senderWindow(e), {
      title: 'Choose recordings folder',
      defaultPath: settings.getOutputDir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    settings.update({ outputDir: res.filePaths[0] });
    ctx.notifyLibraryChanged();
    return res.filePaths[0];
  });
}

module.exports = { registerIpc };
