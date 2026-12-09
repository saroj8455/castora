// Pure timeline math. Two time domains (seconds):
//   source time = position in the recorded media (screen.mp4)
//   output time = position in the edited video (clips concatenated in order)
// Clips are ordered, non-overlapping source ranges. Zoom segments live in SOURCE time,
// so trimming/splitting never moves them relative to the content.
import { uid } from './defaults.js';

export const MIN_CLIP = 0.1;
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Playback speed of a clip (P2-13). Missing = 1 (projects before speed existed). */
export const clipSpeed = (c) => clamp(Number(c.speed) || 1, MIN_SPEED, MAX_SPEED);

/** Length of a clip on the OUTPUT timeline (source length / speed). */
export const clipOutputLength = (c) => (c.end - c.start) / clipSpeed(c);

export function outputDuration(clips) {
  return clips.reduce((sum, c) => sum + clipOutputLength(c), 0);
}

export function clipOutputStart(clips, index) {
  let acc = 0;
  for (let i = 0; i < index; i++) acc += clipOutputLength(clips[i]);
  return acc;
}

/** @returns {{ index:number, source:number }} */
export function outputToSource(clips, t) {
  let acc = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const len = clipOutputLength(c);
    if (t < acc + len || i === clips.length - 1) return { index: i, source: c.start + clamp(t - acc, 0, len) * clipSpeed(c) };
    acc += len;
  }
  return { index: 0, source: 0 };
}

/** @returns {number|null} output time, or null when the source time was cut out */
export function sourceToOutput(clips, s) {
  let acc = 0;
  for (const c of clips) {
    if (s >= c.start - 1e-6 && s <= c.end + 1e-6) return acc + clamp(s - c.start, 0, c.end - c.start) / clipSpeed(c);
    acc += clipOutputLength(c);
  }
  return null;
}

// Fields a clip piece inherits when a clip is split (speed etc.); id/start/end are per piece.
const inherit = (c) => {
  const { id, start, end, ...rest } = c;
  return rest;
};

export function splitAt(clips, t) {
  const { index, source } = outputToSource(clips, t);
  const c = clips[index];
  if (source - c.start < MIN_CLIP || c.end - source < MIN_CLIP) return clips;
  const next = clips.slice();
  next.splice(index, 1, { ...c, end: source }, { ...inherit(c), id: uid(), start: source, end: c.end });
  return next;
}

export function removeClip(clips, index) {
  if (clips.length <= 1) return clips;
  return clips.filter((_, i) => i !== index);
}

/** Remove a SOURCE range [a, b] from every clip (transcript-based cutting). */
export function cutSourceRange(clips, a, b) {
  const out = [];
  for (const c of clips) {
    if (b <= c.start || a >= c.end) {
      out.push(c);
      continue;
    }
    if (a - c.start >= MIN_CLIP) out.push({ ...c, end: a });
    if (c.end - b >= MIN_CLIP) out.push({ ...inherit(c), id: uid(), start: b, end: c.end });
  }
  return out.length ? out : clips;
}

/** Move one edge of a clip (source seconds), bounded by its neighbours and the media duration. */
export function trimClip(clips, index, edge, source, duration) {
  const c = clips[index];
  const prevEnd = index > 0 ? clips[index - 1].end : 0;
  const nextStart = index < clips.length - 1 ? clips[index + 1].start : duration;
  const next = clips.slice();
  if (edge === 'start') next[index] = { ...c, start: clamp(source, prevEnd, c.end - MIN_CLIP) };
  else next[index] = { ...c, end: clamp(source, c.start + MIN_CLIP, nextStart) };
  return next;
}

/** Set a clip's speed (clamped; 1 removes the field so old-format projects stay identical). */
export function setClipAudio(clips, index, { volume, muted }) {
  const next = clips.slice();
  const c = { ...clips[index] };
  if (volume !== undefined) {
    const v = Math.round(clamp(Number(volume), 0, 2) * 100) / 100;
    if (v === 1) delete c.volume;
    else c.volume = v;
  }
  if (muted !== undefined) {
    if (muted) c.muted = true;
    else delete c.muted;
  }
  next[index] = c;
  return next;
}

export function setClipSpeed(clips, index, speed) {
  const next = clips.slice();
  const c = { ...clips[index] };
  const v = Math.round(clamp(Number(speed) || 1, MIN_SPEED, MAX_SPEED) * 100) / 100;
  if (v === 1) delete c.speed;
  else c.speed = v;
  next[index] = c;
  return next;
}

// ---------------- per-clip audio (P2-16) ----------------

/** A clip's own gain: muted = 0, otherwise volume (0..2, absent = 1). */
export const clipGain = (c) => (c.muted ? 0 : clamp(Number.isFinite(c.volume) ? c.volume : 1, 0, 2));

const RAMP = 0.02; // s, gain change at a clip boundary (avoids clicks)

/** True when the audio envelope is not flat 1 (export then needs the PCM path). */
export function hasAudioEnvelope(clips, audio) {
  return Boolean((audio && (audio.fadeIn > 0 || audio.fadeOut > 0)) || clips.some((c) => clipGain(c) !== 1));
}

/** Gain at OUTPUT time t: clip volume/mute (ramped at boundaries) x whole-video fade in/out. Preview + export. */
export function audioEnvelopeAt(clips, audio, t) {
  let acc = 0;
  let g = 1;
  for (let i = 0; i < clips.length; i++) {
    const len = clipOutputLength(clips[i]);
    if (t < acc + len || i === clips.length - 1) {
      g = clipGain(clips[i]);
      const into = t - acc;
      if (i > 0 && into < RAMP) {
        const prev = clipGain(clips[i - 1]);
        g = prev + (g - prev) * clamp(into / RAMP, 0, 1);
      }
      break;
    }
    acc += len;
  }
  const total = outputDuration(clips);
  if (audio && audio.fadeIn > 0) g *= clamp(t / audio.fadeIn, 0, 1);
  if (audio && audio.fadeOut > 0) g *= clamp((total - t) / audio.fadeOut, 0, 1);
  return g;
}

/** Output-time pieces of a source range (a zoom segment may span a cut). */
export function sourceRangeToOutputPieces(clips, start, end) {
  const pieces = [];
  let acc = 0;
  for (const c of clips) {
    const a = Math.max(start, c.start);
    const b = Math.min(end, c.end);
    const sp = clipSpeed(c);
    if (b > a) pieces.push({ start: acc + (a - c.start) / sp, end: acc + (b - c.start) / sp });
    acc += clipOutputLength(c);
  }
  return pieces;
}

// ---------------- zoom ----------------

const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/** Active zoom at source time s: { seg, amount 0..1 } or null. */
export function zoomAt(zooms, s, easeSeconds) {
  for (const z of zooms) {
    if (s < z.start || s > z.end) continue;
    const ease = Math.min(easeSeconds, (z.end - z.start) / 2);
    const inP = ease > 0 ? (s - z.start) / ease : 1;
    const outP = ease > 0 ? (z.end - s) / ease : 1;
    return { seg: z, amount: easeInOut(clamp(Math.min(inP, outP), 0, 1)) };
  }
  return null;
}

/**
 * Visible source rect (normalized within the crop) for zoom state.
 * @param {{x:number,y:number}} center focus point, normalized within the crop
 */
export function viewRect(scale, center, amount) {
  const w = 1 / scale;
  const tx = clamp(center.x - w / 2, 0, 1 - w);
  const ty = clamp(center.y - w / 2, 0, 1 - w);
  const lerp = (a, b) => a + (b - a) * amount;
  return { x: lerp(0, tx), y: lerp(0, ty), w: lerp(1, w), h: lerp(1, w) };
}

/**
 * Auto-zoom: one segment per burst of clicks.
 * @param {{t:number,nx:number,ny:number}[]} clicks source seconds + normalized position
 */
export function generateAutoZooms(clicks, duration, { scale = 2, pre = 0.6, hold = 2.0, mergeGap = 1.0 } = {}) {
  const sorted = clicks.filter((c) => c.nx >= 0 && c.nx <= 1 && c.ny >= 0 && c.ny <= 1).sort((a, b) => a.t - b.t);
  const segs = [];
  for (const c of sorted) {
    const start = Math.max(0, c.t - pre);
    const end = Math.min(duration, c.t + hold);
    const last = segs[segs.length - 1];
    if (last && start - last.end < mergeGap) {
      last.end = Math.max(last.end, end);
    } else {
      segs.push({ id: uid(), start, end, scale, x: c.nx, y: c.ny, follow: true, auto: true });
    }
  }
  return segs.filter((z) => z.end - z.start >= 0.8);
}

/** Insert/replace keeping zooms sorted and non-overlapping (later one is shortened). */
export function normalizeZooms(zooms) {
  const sorted = zooms.slice().sort((a, b) => a.start - b.start);
  const out = [];
  for (const z of sorted) {
    const prev = out[out.length - 1];
    const seg = { ...z };
    if (prev && seg.start < prev.end) seg.start = prev.end;
    if (seg.end - seg.start >= 0.3) out.push(seg);
  }
  return out;
}
