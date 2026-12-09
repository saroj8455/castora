// Samples the global cursor position (60 Hz) and mouse clicks while recording.
// The editor uses this for auto-zoom, zoom-follow, cursor highlight and click ripples.
//
// Coordinates are global screen coordinates in DIPs (Electron's screen API).
// Positions are stored only when they change (step function).
// Clicks come from a native global hook (uiohook-napi). It only runs while recording,
// and only mouse-button events are kept. No keyboard input is captured.
const { screen } = require('electron');

const SAMPLE_INTERVAL_MS = 1000 / 60;

let uiohook = null;
try {
  uiohook = require('uiohook-napi').uIOhook;
} catch (err) {
  console.warn('[cursor] uiohook-napi unavailable, clicks will not be recorded:', err.message);
}

class CursorTracker {
  constructor() {
    this.samples = [];
    this.clicks = [];
    this.timer = null;
    this.onMouseDown = null;
  }

  start(clock) {
    this.samples = [];
    this.clicks = [];
    this.timer = setInterval(() => {
      if (clock.paused) return;
      const p = screen.getCursorScreenPoint();
      const last = this.samples[this.samples.length - 1];
      if (last && last.x === p.x && last.y === p.y) return;
      this.samples.push({ t: Math.round(clock.elapsed()), x: p.x, y: p.y });
    }, SAMPLE_INTERVAL_MS);

    if (uiohook) {
      this.onMouseDown = (e) => {
        if (clock.paused) return;
        // The hook reports physical pixels; convert to DIPs to match getCursorScreenPoint().
        const p = typeof screen.screenToDipPoint === 'function' ? screen.screenToDipPoint({ x: e.x, y: e.y }) : { x: e.x, y: e.y };
        this.clicks.push({ t: Math.round(clock.elapsed()), x: Math.round(p.x), y: Math.round(p.y), button: e.button });
      };
      try {
        uiohook.on('mousedown', this.onMouseDown);
        uiohook.start();
      } catch (err) {
        console.warn('[cursor] could not start input hook:', err.message);
      }
    }
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    if (uiohook && this.onMouseDown) {
      uiohook.removeListener('mousedown', this.onMouseDown);
      try {
        uiohook.stop();
      } catch {
        /* already stopped */
      }
      this.onMouseDown = null;
    }
    return { samples: this.samples, clicks: this.clicks };
  }
}

module.exports = { CursorTracker };
