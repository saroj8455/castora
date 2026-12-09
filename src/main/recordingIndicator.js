// Recording indicator (P1-17): a click-through red border around the display or area being recorded.
// Excluded from capture with setContentProtection (Windows 10 2004+), like the control bar. Around an
// area it sits just OUTSIDE the area, so even where exclusion is unsupported it is never in the video.
// Driven by ctx.broadcastRecState(): show() while recording/paused, hide() otherwise.
const { screen } = require('electron');
const { createIndicatorWindow } = require('./windows');

const BORDER = 4; // css px, matches indicator.html
let win = null;
let shownFor = null;
let lastState = null;

function boundsFor(source, region) {
  if (!source || source.type !== 'screen') return null; // window recordings: no geometry (P1-15)
  const display = screen.getAllDisplays().find((d) => String(d.id) === String(source.displayId)) || screen.getPrimaryDisplay();
  const b = display.bounds;
  if (!region) return b;
  const x = Math.round(b.x + region.x * b.width) - BORDER;
  const y = Math.round(b.y + region.y * b.height) - BORDER;
  return { x, y, width: Math.round(region.w * b.width) + 2 * BORDER, height: Math.round(region.h * b.height) + 2 * BORDER };
}

/** @param {object} session RecordingSession @param {'recording'|'paused'} state */
function show(session, state) {
  const key = session.id;
  if (shownFor !== key) {
    hide();
    const bounds = boundsFor(session.meta.source, session.meta.region);
    if (!bounds) return;
    win = createIndicatorWindow(bounds);
    win.on('closed', () => {
      win = null;
      shownFor = null;
    });
    shownFor = key;
    lastState = null;
  }
  if (win && state !== lastState) {
    lastState = state;
    // main-originated, no IPC channel needed: just a class on a static page
    const apply = () => win && !win.isDestroyed() && win.webContents.executeJavaScript(`document.body.className = ${JSON.stringify(state)}`).catch(() => {});
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', apply);
    else apply();
  }
}

function hide() {
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
  shownFor = null;
  lastState = null;
}

/** For the self-test. */
function current() {
  return win && !win.isDestroyed() ? { bounds: win.getBounds(), visible: win.isVisible() } : null;
}

module.exports = { show, hide, current, boundsFor };
