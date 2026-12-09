// System tray icon + menu. Shows recording state and lets the user start/stop without the main window.
const path = require('path');
const { Tray, Menu, nativeImage } = require('electron');
const { APP_NAME } = require('../shared/constants');

let tray = null;

/**
 * @param {object} h handlers: { getState, sendCommand, showMain, openFolder, quit }
 */
function create(h) {
  const icon = nativeImage.createFromPath(path.join(__dirname, '../assets/tray.png'));
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.on('click', h.showMain);
  update(h);
  return tray;
}

function update(h) {
  if (!tray) return;
  const state = h.getState();
  const recording = state !== 'idle';
  tray.setToolTip(recording ? `${APP_NAME} - ${state === 'paused' ? 'Paused' : 'Recording…'}` : APP_NAME);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      recording
        ? { label: 'Stop recording', click: () => h.sendCommand('stop') }
        : { label: 'Start recording', click: () => h.sendCommand('start') },
      { label: state === 'paused' ? 'Resume' : 'Pause', enabled: recording, click: () => h.sendCommand('togglePause') },
      { type: 'separator' },
      { label: `Open ${APP_NAME}`, click: h.showMain },
      { label: 'Open recordings folder', click: h.openFolder },
      { type: 'separator' },
      { label: 'Quit', click: h.quit },
    ])
  );
}

function destroy() {
  if (tray) tray.destroy();
  tray = null;
}

module.exports = { create, update, destroy };
