// Minimal .env loader (no dependency). Secrets stay in the main process; renderers only
// ever see capability flags (ai:status), never key values.
// Lookup order (first match per key wins):
//   1. real environment variables
//   2. <userData>/.env   (installed app: %APPDATA%\Castora\.env)
//   3. <app root>/.env   (development checkout)
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let cache = null;

function parse(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

function load() {
  if (cache) return cache;
  cache = {};
  const files = [path.join(app.getPath('userData'), '.env'), path.join(app.getAppPath(), '.env')];
  for (const f of files.reverse()) {
    try {
      Object.assign(cache, parse(fs.readFileSync(f, 'utf8')));
    } catch {
      /* file not present */
    }
  }
  return cache;
}

function get(key) {
  return process.env[key] || load()[key] || null;
}

function envFileLocations() {
  return { userData: path.join(app.getPath('userData'), '.env'), dev: path.join(app.getAppPath(), '.env') };
}

module.exports = { get, envFileLocations };
