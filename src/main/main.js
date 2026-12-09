// App entry point: lifecycle, windows, shared state. See docs/ARCHITECTURE.md.
const fs = require('fs');
const { app, BrowserWindow, Menu, Notification, session, shell } = require('electron');
const { APP_ID, APP_NAME } = require('../shared/constants');
const C = require('../shared/channels');
const capture = require('./capture');
const settings = require('./settings');
const hotkeys = require('./hotkeys');
const mediaProtocol = require('./mediaProtocol');
const tray = require('./tray');
const recovery = require('./recording/recovery');
const indicator = require('./recordingIndicator');
const { registerIpc } = require('./ipc');
const { createMainWindow, createEditorWindow, createControlBar } = require('./windows');

const isDev = process.argv.includes('--dev');
const isSelftest = process.argv.includes('--selftest') || process.argv.includes('--selftest-ai');

app.setName(APP_NAME);
// Self-test only: Chromium's synthetic mic + webcam, so recording with devices (and unplugging
// them mid-recording, P1-16) is tested without real hardware.
if (process.argv.includes('--selftest')) app.commandLine.appendSwitch('use-fake-device-for-media-stream');
require('./logger').install();
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

mediaProtocol.registerScheme(); // must happen before 'ready'

let mainWindow = null;
let controlBar = null;

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createMainWindow({ devTools: isDev });
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const trayHandlers = {
  getState: () => ctx.recording.state,
  sendCommand: (cmd) => ctx.sendCommand(cmd),
  showMain,
  openFolder: () => {
    fs.mkdirSync(settings.getOutputDir(), { recursive: true });
    shell.openPath(settings.getOutputDir());
  },
  quit: () => app.quit(),
};

const ctx = {
  recording: { session: null, state: 'idle' },

  getMainWindow: () => mainWindow,

  // Send recorder state to every window (main UI + control bar + editors) and the tray.
  broadcastRecState() {
    const s = ctx.recording.session;
    const payload = {
      state: ctx.recording.state,
      elapsedMs: s ? s.clock.elapsed() : 0,
      at: Date.now(),
    };
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(C.EVT_REC_STATE, payload);
    }
    tray.update(trayHandlers);
    // P1-17: border around what is being recorded (setting, default on)
    const active = s && (ctx.recording.state === 'recording' || ctx.recording.state === 'paused');
    if (active && settings.get().showRecordingBorder !== false) indicator.show(s, ctx.recording.state);
    else indicator.hide();
  },

  notifyLibraryChanged() {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(C.EVT_LIBRARY_CHANGED, {});
    }
  },

  // Commands (control bar, hotkeys, tray) go to the main window, which owns the recorder.
  sendCommand(command) {
    if (!mainWindow || mainWindow.isDestroyed()) {
      if (command !== 'start') return;
      showMain();
      mainWindow.webContents.once('did-finish-load', () => ctx.sendCommand(command));
      return;
    }
    mainWindow.webContents.send(C.EVT_COMMAND, { command });
  },

  enterRecordingMode() {
    if (!controlBar || controlBar.isDestroyed()) controlBar = createControlBar();
    controlBar.showInactive();
    mainWindow?.minimize();
  },

  exitRecordingMode() {
    controlBar?.hide();
    showMain();
  },

  openEditor(id) {
    return createEditorWindow(id, { devTools: isDev, show: !isSelftest });
  },

  applyHotkeys() {
    const failed = hotkeys.register(settings.get().hotkeys, (action) => {
      const state = ctx.recording.state;
      if (action === 'toggleRecording') ctx.sendCommand(state === 'idle' ? 'start' : 'stop');
      if (action === 'togglePause' && state !== 'idle') ctx.sendCommand('togglePause');
    });
    if (failed.length) console.warn('[hotkeys] could not register:', failed.join(', '));
    return failed;
  },
};

function installPermissionHandlers() {
  // Only grant what a screen recorder needs; deny everything else.
  const allowed = new Set(['media', 'display-capture', 'clipboard-sanitized-write', 'notifications']); // notifications: local OS toasts (P1-16)
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  // Local-only: renderers never talk to the internet. Pages load from file:// and castora-media://;
  // AI calls run in main (Node fetch, not this session). This also stops vendored libraries from
  // phoning home (MediaPipe Tasks has a built-in usage-metrics logger) even if a CSP is loosened.
  const reported = new Set();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => {
    const host = (() => {
      try {
        return new URL(details.url).host;
      } catch {
        return details.url;
      }
    })();
    if (!reported.has(host)) {
      reported.add(host);
      console.log(`[privacy] blocked outbound request from a window to ${host}`);
    }
    callback({ cancel: true });
  });
}

// Dev/agent helpers (docs/DEVELOPMENT.md):
//   --open-editor=<projectId>   open that project's editor on start
//   --view=<record|library|settings>  switch the main window view
//   --tab=<inspector tab id>    with --open-editor: show that inspector tab (camera, audio, captions…)
//   --seek=<seconds>            with --open-editor: move the playhead (output time)
//   --crop                      with --open-editor: open the interactive crop view
//   --open-export               with --open-editor: open the Export dialog
//   --capture=<file.png>        after ~6 s save a screenshot of the editor (or main window) and quit
function devAutomation() {
  const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=').slice(1).join('=') || null;
  const editorId = arg('open-editor');
  const view = arg('view');
  const capture = arg('capture');
  const editor = editorId ? ctx.openEditor(editorId) : null;
  const tab = arg('tab');
  const seek = Number(arg('seek'));
  const crop = process.argv.includes('--crop');
  const openExport = process.argv.includes('--open-export');
  if (editor && (tab || seek || crop || openExport)) {
    const js =
      (tab ? `window.__castora.inspector.show(${JSON.stringify(tab.replace(/\W/g, ''))});` : '') +
      (seek ? `window.__castora.player.seek(${seek});` : '') +
      (crop ? 'window.__castora.crop.toggle(true);' : '') +
      (openExport ? "document.getElementById('btn-export').click();" : '');
    editor.webContents.once('did-finish-load', () => editor.webContents.executeJavaScript(`window.__castora.ready.then(() => { ${js} })`));
  }
  if (view) mainWindow.webContents.once('did-finish-load', () => mainWindow.webContents.executeJavaScript(`document.querySelector('[data-view="${view.replace(/\W/g, '')}"]').click()`));
  if (capture) {
    setTimeout(async () => {
      const target = editor && !editor.isDestroyed() ? editor : mainWindow;
      const image = await target.webContents.capturePage();
      fs.writeFileSync(capture, image.toPNG());
      console.log(`[capture] saved ${capture}`);
      app.exit(0);
    }, 6000);
  }
}

// Recordings cut off by a crash or power loss become normal (unprocessed) Library items.
function recoverInterruptedRecordings() {
  const ids = recovery.scan(settings.getOutputDir());
  if (!ids.length) return;
  console.log(`[recovery] recovered ${ids.length} interrupted recording(s): ${ids.join(', ')}`);
  ctx.notifyLibraryChanged();
  if (Notification.isSupported()) {
    new Notification({
      title: APP_NAME,
      body: `Recovered ${ids.length} recording${ids.length > 1 ? 's' : ''} that did not finish saving. Open ${ids.length > 1 ? 'them' : 'it'} from the Library.`,
    }).show();
  }
}

app.on('second-instance', showMain);

app.whenReady().then(() => {
  // No default File/Edit/View menu bar: the app has its own UI. On Windows, copy/paste/undo in
  // text fields still work without a menu; DevTools opens automatically with --dev.
  Menu.setApplicationMenu(null);
  installPermissionHandlers();
  mediaProtocol.handle();
  capture.installDisplayMediaHandler();
  registerIpc(ctx);
  ctx.applyHotkeys();
  if (!isSelftest) tray.create(trayHandlers);

  mainWindow = createMainWindow({ devTools: isDev });
  if (process.argv.includes('--selftest') && !process.argv.includes('--with-asr')) require('./selftest').run(mainWindow, ctx);
  if (process.argv.includes('--selftest') && process.argv.includes('--with-asr')) {
    // P4-06: fetch/verify the pinned on-device caption model, then the full selftest (which uses it)
    require('./ai/localModel')
      .download()
      .then(() => require('./selftest').run(mainWindow, ctx))
      .catch((err) => {
        console.log('SELFTEST ' + JSON.stringify({ ok: false, error: 'model download: ' + err.message }));
        app.exit(1);
      });
  }
  if (process.argv.includes('--selftest-ai')) require('./selftest').runAi();
  devAutomation();
  if (!isSelftest) recoverInterruptedRecordings();
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (controlBar && !controlBar.isDestroyed()) controlBar.destroy();
  });

  app.on('activate', showMain);
});

app.on('will-quit', () => {
  hotkeys.unregisterAll();
  tray.destroy();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
