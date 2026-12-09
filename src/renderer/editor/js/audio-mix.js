// Separate mic + system-audio tracks (P2-16a). Reads audio files window by window as
// sample-aligned PCM, so the export and caption extraction can mix them exactly.
// The preview mixes the same way live (player.js); the gains come from mixGains().
import * as mb from '../../vendor/mediabunny.mjs';
import { normalizeAudio } from './audio-fx.js';

export const MIX_WINDOW = 10; // seconds of PCM held per source at a time

/** Per-source gains for a recording with a separate mic track (master volume included). */
export function mixGains(audio) {
  const a = normalizeAudio(audio);
  return { mic: a.volume * a.micVolume, system: a.volume * a.systemVolume };
}

/** Open the first audio track of a file, or null when there is none. */
export async function openAudio(url) {
  if (!url) return null;
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.UrlSource(url) });
  const track = await input.getPrimaryAudioTrack();
  if (!track) return null;
  return { input, track, sink: new mb.AudioSampleSink(track), channels: track.numberOfChannels };
}

/**
 * PCM for [a, b) seconds at `sr` Hz with `channels` channels. Silence where the file has no
 * audio (gaps, before its start, after its end). Frame k of the result is at time round(a*sr)+k,
 * so consecutive windows line up exactly.
 */
export async function readPcm(src, a, b, sr, channels) {
  const start = Math.round(a * sr);
  const n = Math.max(0, Math.round(b * sr) - start);
  const planes = Array.from({ length: channels }, () => new Float32Array(n));
  if (!src || !n) return planes;
  let tmp = new Float32Array(0);
  for await (const s of src.sink.samples(a, b)) {
    try {
      const frames = s.numberOfFrames;
      if (tmp.length < frames) tmp = new Float32Array(frames);
      const ratio = s.sampleRate / sr; // source frames per output frame
      const off = Math.round(s.timestamp * sr) - start;
      const outFrames = Math.round(frames / ratio);
      const i0 = Math.max(0, -off);
      const i1 = Math.min(outFrames, n - off);
      if (i1 <= i0) continue;
      for (let ch = 0; ch < channels; ch++) {
        s.copyTo(tmp, { planeIndex: Math.min(ch, s.numberOfChannels - 1), format: 'f32-planar' });
        const dst = planes[ch];
        if (ratio === 1) dst.set(tmp.subarray(i0, i1), off + i0);
        else
          for (let i = i0; i < i1; i++) {
            const x = i * ratio;
            const j = Math.min(frames - 1, Math.floor(x));
            const k = Math.min(frames - 1, j + 1);
            dst[off + i] = tmp[j] + (tmp[k] - tmp[j]) * (x - j);
          }
      }
    } finally {
      s.close();
    }
  }
  return planes;
}

/** out[ch] = gs * sys[ch] + gm * mic[ch] (mono sources are spread to every channel). */
export function mixInto(out, sys, gs, mic, gm) {
  for (let ch = 0; ch < out.length; ch++) {
    const o = out[ch];
    const s = sys && sys.length ? sys[Math.min(ch, sys.length - 1)] : null;
    const m = mic && mic.length ? mic[Math.min(ch, mic.length - 1)] : null;
    for (let i = 0; i < o.length; i++) o[i] = (s && i < s.length ? gs * s[i] : 0) + (m && i < m.length ? gm * m[i] : 0);
  }
  return out;
}
