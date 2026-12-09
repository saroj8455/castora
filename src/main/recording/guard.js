// Recording guard (P1-16): refuses to start on a nearly full disk, and while recording stops
// gracefully (keeping everything recorded so far) when the disk runs low or the length cap set in
// Settings is reached. Runs in main so it works while the app window is minimized.
const fs = require('fs');
const settings = require('../settings');

const MIN_FREE_TO_START = 1024 ** 3; // 1 GB
const MIN_FREE_WHILE_RECORDING = 400 * 1024 ** 2; // stop below 400 MB, leaving room to finalize
const CHECK_MS = 5000;

let timer = null;

/** Free bytes on the volume holding `dir` (null if it can't be read). */
function freeBytes(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

const gb = (n) => `${(n / 1024 ** 3).toFixed(1)} GB`;

/** Throws a user-facing error if a new recording shouldn't start. */
function checkCanStart(outputDir) {
  const free = freeBytes(outputDir);
  if (free !== null && free < MIN_FREE_TO_START) {
    throw new Error(`Only ${gb(free)} free on the recordings drive. Free up space or pick another folder in Settings.`);
  }
}

/**
 * Start watching the active session. stop(reason) is called once when recording must end.
 * @param {() => {session:object, state:string}} getState
 * @param {(reason:string) => void} stop
 */
function watch(getState, stop) {
  unwatch();
  timer = setInterval(() => {
    const { session, state } = getState();
    if (!session || (state !== 'recording' && state !== 'paused')) return;
    const reason = reasonToStop({ free: freeBytes(session.dir), elapsedMs: session.clock.elapsed(), state, maxMin: Number(settings.get().maxRecordingMinutes) || 0 });
    if (reason) {
      unwatch();
      stop(reason);
    }
  }, CHECK_MS);
}

/** Pure decision (self-tested): a user-facing reason to stop now, or null. */
function reasonToStop({ free, elapsedMs, state, maxMin }) {
  if (free !== null && free < MIN_FREE_WHILE_RECORDING) return `Recording stopped: the drive is almost full (${gb(free)} left). Everything recorded so far was saved.`;
  if (maxMin > 0 && state === 'recording' && elapsedMs >= maxMin * 60000) return `Recording stopped at the ${maxMin}-minute limit set in Settings.`;
  return null;
}

function unwatch() {
  clearInterval(timer);
  timer = null;
}

module.exports = { checkCanStart, watch, unwatch, freeBytes, reasonToStop, MIN_FREE_TO_START };
