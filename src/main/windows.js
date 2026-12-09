// Window factories (main, editor, control bar) + shared hardening: console forwarding/logging, navigation lock.
const path = require('path');
const logger = require('./logger');
const { BrowserWindow, screen } = require('electron');
const { APP_NAME } = require('../shared/constants');

const PRELOAD = path.join(__dirname, '../preload/preload.js');
const RENDERER = path.join(__dirname, '../renderer');
const ICON = path.join(__dirname, '../assets/icon.png');

const secureWebPreferences = {
  preload: PRELOAD,
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  // Keep MediaRecorder/timers/export running at full speed while minimized or hidden.
  backgroundThrottling: false,
};

// Forward renderer warnings/errors to the terminal so they show up in `npm start` output.
// MediaPipe's WASM prints its internal glog/TFLite lines via console.warn/error; they are not errors.
const VENDOR_LOG_NOISE = /^(INFO: |[IWE]d{4} dd:dd:dd.d+ +d+ [w.]+:d+])/;

function forwardConsole(win, label) {
  win.webContents.on('console-message', (event) => {
    const { level, message } = event; // Electron >= 35 event object API
    if (VENDOR_LOG_NOISE.test(message)) return;
    if (level === 'warning' || level === 'error') {
      console.log(`[renderer:${label}] ${level}: ${message}`);
      logger.write(level, `renderer:${label}`, message);
    }
  });
  win.webContents.on('preload-error', (_e, p, err) => console.error(`[preload:${label}] ${p}`, err));
  win.webContents.on('render-process-gone', (_e, d) => console.error(`[renderer:${label}] gone: ${d.reason}`));
}

// Never navigate away from our own pages or open popups.
function lockNavigation(win) {
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function createMainWindow({ devTools = false } = {}) {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    icon: ICON,
    backgroundColor: '#f4f4f6',
    show: false,
    webPreferences: secureWebPreferences,
  });
  forwardConsole(win, 'main');
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'index.html'));
  win.once('ready-to-show', () => {
    if (!process.argv.includes('--selftest')) win.show();
  });
  if (devTools) win.webContents.openDevTools({ mode: 'detach' });
  return win;
}

const editors = new Map(); // projectId -> BrowserWindow

function createEditorWindow(projectId, { devTools = false, show = true } = {}) {
  const existing = editors.get(projectId);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return existing;
  }
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: `${APP_NAME} Editor`,
    icon: ICON,
    backgroundColor: '#0f0f13',
    show: false,
    webPreferences: secureWebPreferences,
  });
  forwardConsole(win, 'editor');
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'editor', 'editor.html'), { query: { id: projectId } });
  win.once('ready-to-show', () => {
    if (show) {
      win.maximize();
      win.show();
    }
  });
  if (devTools) win.webContents.openDevTools({ mode: 'detach' });
  editors.set(projectId, win);
  win.on('closed', () => editors.delete(projectId));
  return win;
}

// Small always-on-top bar shown while recording. Excluded from screen capture
// via setContentProtection (Windows 10 2004+), so it never appears in recordings.
function createControlBar() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 300;
  const height = 56;
  const win = new BrowserWindow({
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y + 16,
    frame: false,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    show: false,
    backgroundColor: '#1c1c1f',
    webPreferences: secureWebPreferences,
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setContentProtection(true);
  forwardConsole(win, 'controlbar');
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'controlbar.html'));
  return win;
}

/** Transparent full-display overlay for dragging a recording area (region.html). */
function createRegionOverlay(display) {
  const { x, y, width, height } = display.bounds;
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    webPreferences: secureWebPreferences,
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setBounds({ x, y, width, height }); // re-apply: Windows may adjust bounds on mixed-DPI setups
  forwardConsole(win, 'region');
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'region.html'));
  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });
  return win;
}

/** Click-through recording border (P1-17, recordingIndicator.js); excluded from capture. */
function createIndicatorWindow(bounds) {
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    webPreferences: secureWebPreferences,
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.setContentProtection(true);
  win.setBounds(bounds); // re-apply: Windows may adjust bounds on mixed-DPI setups
  forwardConsole(win, 'indicator');
  lockNavigation(win);
  win.loadFile(path.join(RENDERER, 'indicator.html'));
  win.once('ready-to-show', () => !win.isDestroyed() && win.showInactive());
  return win;
}

module.exports = { createMainWindow, createEditorWindow, createControlBar, createRegionOverlay, createIndicatorWindow };
