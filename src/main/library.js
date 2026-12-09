// Project folders on disk: list, read, update, delete (docs/RECORDING-FORMAT.md).
// Renderers address projects by id only; ids and file names are validated here.
const fs = require('fs');
const path = require('path');
const settings = require('./settings');
const { MEDIA_SCHEME } = require('../shared/constants');

const ID_RE = /^[\w-]+$/;
const FILE_RE = /^[\w.-]+$/;
const PROTECTED_FILES = new Set(['project.json']);

function projectDir(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('Invalid project id');
  return path.join(settings.getOutputDir(), id);
}

function projectFile(id, file) {
  if (typeof file !== 'string' || !FILE_RE.test(file)) throw new Error('Invalid file name');
  return path.join(projectDir(id), file);
}

function mediaUrl(id, file) {
  return `${MEDIA_SCHEME}://project/${encodeURIComponent(id)}/${encodeURIComponent(file)}`;
}

function folderSize(dir) {
  let total = 0;
  for (const f of fs.readdirSync(dir)) {
    const st = fs.statSync(path.join(dir, f));
    if (st.isFile()) total += st.size;
  }
  return total;
}

function readManifest(id) {
  return JSON.parse(fs.readFileSync(projectFile(id, 'project.json'), 'utf8'));
}

function writeManifest(id, manifest) {
  const file = projectFile(id, 'project.json');
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2));
  fs.renameSync(tmp, file); // atomic replace: never leave a half-written manifest
}

/** Manifest + media URLs for renderers. */
function decorate(manifest) {
  const id = manifest.id;
  const urls = {};
  for (const [track, file] of Object.entries(manifest.files || {})) urls[track] = mediaUrl(id, file);
  if (manifest.thumbnail) urls.thumbnail = mediaUrl(id, manifest.thumbnail);
  return { ...manifest, urls };
}

function list() {
  const root = settings.getOutputDir();
  if (!fs.existsSync(root)) return [];
  const items = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    const dir = path.join(root, entry.name);
    try {
      const manifest = readManifest(entry.name);
      items.push({ ...decorate(manifest), dir, sizeBytes: folderSize(dir) });
    } catch {
      // folder without a valid project.json (e.g. crashed recording) - see ROADMAP P1-13
    }
  }
  return items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** Full project for the editor: manifest + urls + cursor data. */
function get(id) {
  const manifest = readManifest(id);
  let cursor = { samples: [], clicks: [] };
  try {
    cursor = JSON.parse(fs.readFileSync(projectFile(id, 'cursor.json'), 'utf8'));
    cursor.clicks = cursor.clicks || [];
  } catch {
    /* no cursor data */
  }
  return { ...decorate(manifest), dir: projectDir(id), cursor };
}

/** Shallow-merge `patch` into project.json; optionally delete files (e.g. raw .webm after remux). */
function update(id, { patch = {}, deleteFiles = [] } = {}) {
  const manifest = readManifest(id);
  const allowed = ['title', 'files', 'processed', 'media', 'thumbnail', 'edits', 'mimeTypes'];
  for (const key of Object.keys(patch)) {
    if (!allowed.includes(key)) throw new Error(`Field "${key}" cannot be updated`);
    manifest[key] = patch[key];
  }
  manifest.updatedAt = new Date().toISOString();
  writeManifest(id, manifest);
  for (const f of deleteFiles) {
    if (PROTECTED_FILES.has(f) || Object.values(manifest.files || {}).includes(f)) continue;
    fs.rmSync(projectFile(id, f), { force: true });
  }
  return decorate(manifest);
}

function saveEdits(id, edits) {
  return update(id, { patch: { edits } });
}

function writeFile(id, file, data) {
  if (PROTECTED_FILES.has(file)) throw new Error('Protected file');
  fs.writeFileSync(projectFile(id, file), Buffer.from(data));
  return mediaUrl(id, file);
}

/** Copy an external file (picked via dialog in main) into the project. Returns the new file name. */
function importFile(id, sourcePath, prefix) {
  const ext = path.extname(sourcePath).toLowerCase().replace(/[^.\w]/g, '');
  const name = `${prefix}-${Date.now()}${ext}`;
  fs.copyFileSync(sourcePath, projectFile(id, name));
  return name;
}

function remove(id) {
  fs.rmSync(projectDir(id), { recursive: true, force: true });
}

module.exports = { list, get, update, saveEdits, writeFile, importFile, remove, projectDir, mediaUrl, ID_RE };
