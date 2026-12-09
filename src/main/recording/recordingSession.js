// One recording = one project folder on disk (docs/RECORDING-FORMAT.md).
// The renderer streams MediaRecorder chunks here; we append them to <track>.webm
// so a crash never loses more than the last chunk.
const fs = require('fs');
const path = require('path');
const { screen } = require('electron');
const { RecordingClock } = require('./clock');
const { CursorTracker } = require('./cursorTracker');
const { WindowTracker, hwndFromSourceId } = require('./windowTracker');
const { TRACKS, PROJECT_SCHEMA_VERSION, APP_NAME } = require('../../shared/constants');
const { PENDING_FILE } = require('./recovery');

function makeId() {
  // e.g. 2026-12-08_19-56-03 (+ suffix if two start in the same second)
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_` +
    `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
  );
}

function closeStream(stream) {
  return new Promise((resolve) => stream.end(resolve));
}

/** Validate a normalized {x,y,w,h} area (0..1 of the captured display); null = full frame. */
function cleanRegion(r) {
  if (!r || typeof r !== 'object') return null;
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : NaN);
  const x = n(r.x);
  const y = n(r.y);
  const w = Math.min(n(r.w), 1 - x);
  const h = Math.min(n(r.h), 1 - y);
  if ([x, y, w, h].some(Number.isNaN) || w < 0.02 || h < 0.02) return null;
  if (x === 0 && y === 0 && w > 0.999 && h > 0.999) return null;
  return { x, y, w, h };
}

class RecordingSession {
  /**
   * @param {object} opts
   * @param {string} opts.outputDir
   * @param {object} opts.meta  { source: {id,name,type,displayId}, audio: {system,mic}, camera: bool, mimeTypes }
   */
  constructor({ outputDir, meta }) {
    let id = makeId();
    let n = 1;
    while (fs.existsSync(path.join(outputDir, id))) id = `${makeId()}-${n++}`;
    this.id = id;
    this.dir = path.join(outputDir, id);
    this.meta = { ...meta, region: meta.source && meta.source.type === 'screen' ? cleanRegion(meta.region) : null };
    this.createdAt = new Date().toISOString();
    this.streams = {};
    this.clock = new RecordingClock();
    this.cursor = new CursorTracker();
    // P1-15: window recordings also record where the window is, so the cursor can be mapped onto it
    const hwnd = meta.source && meta.source.type === 'window' ? hwndFromSourceId(meta.source.id) : null;
    this.window = hwnd ? new WindowTracker(hwnd) : null;
    if (this.window) this.window.prepare();
    this.displays = screen.getAllDisplays().map((d) => ({
      id: String(d.id),
      bounds: d.bounds,
      scaleFactor: d.scaleFactor,
    }));
    fs.mkdirSync(this.dir, { recursive: true });
    // Crash-recovery breadcrumb (recovery.js): replaced by project.json when the recording finishes.
    fs.writeFileSync(
      path.join(this.dir, PENDING_FILE),
      JSON.stringify({ id, createdAt: this.createdAt, source: meta.source, region: this.meta.region, audio: meta.audio, mimeTypes: meta.mimeTypes || {}, displays: this.displays }, null, 2)
    );
  }

  begin() {
    this.clock.start();
    this.cursor.start(this.clock);
    if (this.window) this.window.start(this.clock);
  }

  writeChunk(track, data) {
    if (!TRACKS.includes(track)) throw new Error(`Unknown track "${track}"`);
    if (!this.streams[track]) {
      this.streams[track] = fs.createWriteStream(path.join(this.dir, `${track}.webm`));
    }
    this.streams[track].write(Buffer.from(data));
  }

  pause() {
    this.clock.pause();
  }

  resume() {
    this.clock.resume();
  }

  async finish() {
    const durationMs = this.clock.elapsed();
    const { samples, clicks } = this.cursor.stop();
    const windowBounds = this.window ? this.window.stop() : null;
    await Promise.all(Object.values(this.streams).map(closeStream));

    fs.writeFileSync(
      path.join(this.dir, 'cursor.json'),
      JSON.stringify({ coordinateSpace: 'screen-dip', samples, clicks, ...(windowBounds && windowBounds.length ? { windowBounds } : {}) })
    );

    const files = {};
    for (const track of Object.keys(this.streams)) files[track] = `${track}.webm`;
    files.cursor = 'cursor.json';

    const manifest = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      app: APP_NAME,
      id: this.id,
      title: `Recording ${this.id}`,
      createdAt: this.createdAt,
      durationMs,
      source: this.meta.source,
      region: this.meta.region, // selected recording area -> initial editor crop (null = full screen)
      audio: this.meta.audio,
      camera: Boolean(this.streams.camera),
      mimeTypes: this.meta.mimeTypes || {},
      displays: this.displays,
      files,
      processed: false, // true after post-processing (remux to MP4 + thumbnail)
      media: null, // { duration, width, height, cameraWidth, cameraHeight } set by post-processing
      thumbnail: null,
      edits: null, // editor state (src/renderer/editor), null until first opened
    };
    fs.writeFileSync(path.join(this.dir, 'project.json'), JSON.stringify(manifest, null, 2));
    fs.rmSync(path.join(this.dir, PENDING_FILE), { force: true });
    return manifest;
  }

  async discard() {
    this.cursor.stop();
    if (this.window) this.window.stop();
    await Promise.all(Object.values(this.streams).map(closeStream));
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}

module.exports = { RecordingSession, cleanRegion };
