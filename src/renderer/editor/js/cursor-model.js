// Turns cursor.json (global screen DIPs, recording-clock ms) into tracks normalized to the
// recorded source (0..1), sampled at a fixed rate so preview and export are deterministic.
//   raw    - exact position (matches the cursor baked into the video) -> highlight
//   camera - spring-smoothed position -> zoom "follow" focus
const RATE = 60;

/**
 * Where content of aspect `a` sits when fitted (centred, aspect kept) into a frame of aspect `base`,
 * as fractions of that frame: { x, y, w, h }. Same rule as the compositor's frame drawing.
 */
export function letterboxFit(a, base) {
  if (!(a > 0) || !(base > 0) || Math.abs(a - base) < 1e-6) return { x: 0, y: 0, w: 1, h: 1 };
  if (a > base) {
    const h = base / a;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = a / base;
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

/**
 * Where the recorded source was on screen (DIPs) at recording time tMs, or null if unknown.
 * Screens: the display's bounds. Windows: cursor.windowBounds, a step function written by
 * main's WindowTracker (P1-15); older window recordings have none.
 */
export function sourceBoundsFor(project) {
  const src = project.source || {};
  if (src.type === 'window') {
    const wb = ((project.cursor || {}).windowBounds || []).filter((b) => b && b.w > 0 && b.h > 0);
    if (!wb.length) return null;
    const media = project.media || {};
    const baseAspect = media.width && media.height ? media.width / media.height : wb[0].w / wb[0].h;
    return (tMs) => {
      let i = 0;
      while (i + 1 < wb.length && wb[i + 1].t <= tMs) i++;
      const b = wb[i];
      // P1-15a: after a resize the frame is letterboxed into the first frame's aspect (compositor), so
      // grow the bounds by the bars: then (p - x) / width lands where the content is drawn.
      const fit = letterboxFit(b.w / b.h, baseAspect);
      const width = b.w / fit.w;
      const height = b.h / fit.h;
      return { x: b.x - fit.x * width, y: b.y - fit.y * height, width, height };
    };
  }
  if (src.type !== 'screen') return null;
  const displays = project.displays || [];
  const d = displays.find((x) => x.id === String(src.displayId)) || (displays.length === 1 ? displays[0] : null);
  return d ? () => d.bounds : null;
}

function holdSample(samples, tMs, cursorIdx) {
  // advance index while next sample is <= t (samples sorted by t)
  let i = cursorIdx;
  while (i + 1 < samples.length && samples[i + 1].t <= tMs) i++;
  return i;
}

function spring(track, omega) {
  // Critically damped spring following `track` (Float32Array [x0,y0,x1,y1,...]).
  const out = new Float32Array(track.length);
  const dt = 1 / RATE;
  let px = track[0];
  let py = track[1];
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < track.length; i += 2) {
    const ax = omega * omega * (track[i] - px) - 2 * omega * vx;
    const ay = omega * omega * (track[i + 1] - py) - 2 * omega * vy;
    vx += ax * dt;
    vy += ay * dt;
    px += vx * dt;
    py += vy * dt;
    out[i] = px;
    out[i + 1] = py;
  }
  return out;
}

export class CursorModel {
  /**
   * @param {object} project from api.project.get (has cursor, displays, source, media)
   */
  constructor(project) {
    this.available = false;
    this.clicks = [];
    const boundsAt = sourceBoundsFor(project);
    const cursor = project.cursor || { samples: [] };
    const duration = (project.media && project.media.duration) || project.durationMs / 1000 || 0;
    if (!boundsAt || !cursor.samples || !cursor.samples.length || !duration) return;

    const norm = (p) => {
      const b = boundsAt(p.t);
      return { nx: (p.x - b.x) / b.width, ny: (p.y - b.y) / b.height };
    };
    const n = Math.ceil(duration * RATE) + 1;
    const raw = new Float32Array(n * 2);
    let idx = 0;
    for (let i = 0; i < n; i++) {
      idx = holdSample(cursor.samples, (i / RATE) * 1000, idx);
      const p = norm(cursor.samples[idx]);
      raw[i * 2] = p.nx;
      raw[i * 2 + 1] = p.ny;
    }
    this.raw = raw;
    this.n = n;
    this.cameraTrackFor(0.5);
    this.clicks = (cursor.clicks || []).map((c) => ({ t: c.t / 1000, button: c.button, ...norm(c) }));
    this.available = true;
  }

  /** (Re)build the zoom-follow track. follow 0 = snappy, 1 = very smooth. */
  cameraTrackFor(follow) {
    if (this._follow === follow && this.camera) return;
    this._follow = follow;
    const omega = 9 - 7.5 * Math.min(1, Math.max(0, follow)); // rad/s
    this.camera = spring(this.raw, omega);
  }

  _at(track, s) {
    if (!this.available) return null;
    const f = Math.min(this.n - 1, Math.max(0, s * RATE));
    const i = Math.floor(f);
    const j = Math.min(this.n - 1, i + 1);
    const k = f - i;
    return { x: track[i * 2] + (track[j * 2] - track[i * 2]) * k, y: track[i * 2 + 1] + (track[j * 2 + 1] - track[i * 2 + 1]) * k };
  }

  /** Exact (unsmoothed) cursor, normalized to source. Held, not interpolated, to match the video. */
  rawAt(s) {
    if (!this.available) return null;
    const i = Math.min(this.n - 1, Math.max(0, Math.round(s * RATE)));
    return { x: this.raw[i * 2], y: this.raw[i * 2 + 1] };
  }

  cameraAt(s) {
    return this._at(this.camera, s);
  }

  /** Clicks with 0 <= age < window (seconds) at source time s. */
  recentClicks(s, window = 0.6) {
    const out = [];
    for (const c of this.clicks) {
      const age = s - c.t;
      if (age >= 0 && age < window) out.push({ ...c, age });
    }
    return out;
  }
}
