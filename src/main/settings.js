const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { RECORDINGS_FOLDER } = require('../shared/constants');

const DEFAULTS = {
  outputDir: null, // null = <Videos>/<RECORDINGS_FOLDER>
  countdownSeconds: 3,
  fps: 30,
  videoBitsPerSecond: 12_000_000,
  captureSystemAudio: true,
  captureMic: true,
  micDeviceId: null,
  captureCamera: false,
  cameraDeviceId: null,
  hotkeys: {
    toggleRecording: 'CommandOrControl+Shift+R',
    togglePause: 'CommandOrControl+Shift+P',
  },
  openEditorAfterRecording: true,
  showRecordingBorder: true, // P1-17 red frame around the recorded display/area
  maxRecordingMinutes: 0, // P1-16 auto-stop after N minutes (0 = no limit)
  // Editor style presets: [{ id, name, style }] (style = edits.style, see editor/js/defaults.js)
  presets: [],
  defaultPresetId: null,
};

let cache = null;

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function get() {
  if (cache) return cache;
  let stored = {};
  try {
    stored = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    // first run or corrupt file: fall back to defaults
  }
  cache = { ...DEFAULTS, ...stored, hotkeys: { ...DEFAULTS.hotkeys, ...(stored.hotkeys || {}) } };
  return cache;
}

function update(patch) {
  const current = get();
  cache = {
    ...current,
    ...patch,
    hotkeys: { ...current.hotkeys, ...(patch.hotkeys || {}) },
  };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(cache, null, 2));
  return cache;
}

function getOutputDir() {
  return get().outputDir || path.join(app.getPath('videos'), RECORDINGS_FOLDER);
}

module.exports = { DEFAULTS, get, update, getOutputDir };
