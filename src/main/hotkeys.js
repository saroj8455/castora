// Global (system-wide) hotkeys. They work even when the app is minimized.
const { globalShortcut } = require('electron');

/**
 * @param {{toggleRecording:string, togglePause:string}} hotkeys accelerators
 * @param {(action:'toggleRecording'|'togglePause') => void} onAction
 * @returns {string[]} accelerators that failed to register (already taken by another app)
 */
function register(hotkeys, onAction) {
  globalShortcut.unregisterAll();
  const failed = [];
  for (const [action, accel] of Object.entries(hotkeys)) {
    if (!accel) continue;
    try {
      if (!globalShortcut.register(accel, () => onAction(action))) failed.push(accel);
    } catch {
      failed.push(accel);
    }
  }
  return failed;
}

function unregisterAll() {
  globalShortcut.unregisterAll();
}

module.exports = { register, unregisterAll };
