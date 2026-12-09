// Crash recovery (ROADMAP P1-13). A recording writes recording.json (its metadata) when it starts
// and project.json only when it finishes. A folder that has recording.json or raw .webm chunks but
// no project.json is a recording that was cut off (crash, power loss, kill): turn it into a normal
// unprocessed project so the Library lists it and the editor post-processes (remuxes) it.
const fs = require('fs');
const path = require('path');
const { APP_NAME, PROJECT_SCHEMA_VERSION, TRACKS } = require('../../shared/constants');

const PENDING_FILE = 'recording.json';
const ID_RE = /^[\w-]{1,80}$/;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Build a project.json for an interrupted recording folder, or null if there is nothing usable. */
function recoverFolder(dir, id) {
  if (fs.existsSync(path.join(dir, 'project.json'))) return null;
  const files = {};
  for (const track of TRACKS) {
    const f = path.join(dir, `${track}.webm`);
    if (fs.existsSync(f) && fs.statSync(f).size > 1024) files[track] = `${track}.webm`;
  }
  if (!files.screen) return null; // nothing playable; leave the folder alone
  const pending = readJson(path.join(dir, PENDING_FILE)) || {};
  const cursor = { coordinateSpace: 'screen-dip', samples: [], clicks: [] };
  if (!fs.existsSync(path.join(dir, 'cursor.json'))) fs.writeFileSync(path.join(dir, 'cursor.json'), JSON.stringify(cursor));
  files.cursor = 'cursor.json';
  const createdAt = pending.createdAt || fs.statSync(path.join(dir, files.screen)).birthtime.toISOString();
  const manifest = {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    app: APP_NAME,
    id,
    title: `Recovered recording ${id}`,
    createdAt,
    durationMs: null, // unknown: post-processing reads the real duration into media.duration
    source: pending.source || null,
    region: pending.region || null,
    // Without metadata assume audio may exist; export skips the audio track if the file has none.
    audio: pending.audio || { system: true, mic: false },
    camera: Boolean(files.camera),
    mimeTypes: pending.mimeTypes || {},
    displays: pending.displays || [],
    files,
    processed: false,
    media: null,
    thumbnail: null,
    edits: null,
    recovered: true,
  };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(manifest, null, 2));
  fs.rmSync(path.join(dir, PENDING_FILE), { force: true });
  return manifest;
}

/** Scan the recordings folder; returns the ids that were recovered. Never throws. */
function scan(outputDir) {
  const recovered = [];
  if (!fs.existsSync(outputDir)) return recovered;
  for (const entry of fs.readdirSync(outputDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    try {
      const m = recoverFolder(path.join(outputDir, entry.name), entry.name);
      if (m) recovered.push(m.id);
    } catch (err) {
      console.warn(`[recovery] could not recover ${entry.name}:`, err.message);
    }
  }
  return recovered;
}

module.exports = { scan, recoverFolder, PENDING_FILE };
