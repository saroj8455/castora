// Local error log: <userData>/logs/castora.log (rotated at 1 MB to castora.old.log).
// Never uploaded anywhere; users can open the folder from Settings > About to send it to support.
// Logs uncaught main-process errors and renderer warnings/errors forwarded by windows.js.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const MAX_BYTES = 1024 * 1024;
let dir = null;

function logDir() {
  dir ||= path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Keep secrets out of the log even if an error message happens to contain one.
function redact(text) {
  return String(text)
    .replace(/(key=|x-goog-api-key["':\s]+|Bearer\s+)[\w.-]{8,}/gi, '$1[redacted]')
    .replace(/\bAIza[\w-]{20,}\b/g, '[redacted]')
    .replace(/\bsk-[\w-]{20,}\b/g, '[redacted]');
}

function write(level, source, message) {
  try {
    const file = path.join(logDir(), 'castora.log');
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, path.join(logDir(), 'castora.old.log'));
    fs.appendFileSync(file, `${new Date().toISOString()} ${level.toUpperCase()} [${source}] ${redact(message)}\n`);
  } catch {
    /* logging must never throw */
  }
}

function install() {
  process.on('uncaughtException', (err) => {
    write('error', 'main', err && err.stack ? err.stack : String(err));
    console.error(err);
  });
  process.on('unhandledRejection', (err) => {
    write('error', 'main', `unhandled rejection: ${err && err.stack ? err.stack : String(err)}`);
    console.error(err);
  });
  app.on('render-process-gone', (_e, _wc, details) => write('error', 'renderer', `render process gone: ${details.reason} (exit ${details.exitCode})`));
  app.on('child-process-gone', (_e, details) => write('error', 'child', `${details.type} gone: ${details.reason} (exit ${details.exitCode})`));
  write('info', 'main', `${app.getName()} ${app.getVersion()} started (Electron ${process.versions.electron}, ${process.platform} ${process.getSystemVersion()})`);
}

module.exports = { install, write, logDir, redact };
