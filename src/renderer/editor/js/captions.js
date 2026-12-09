// Captions: audio extraction for transcription, word -> phrase grouping, SRT, transcript edits.
// Caption words live in edits.captions.words in SOURCE time, so cuts hide them automatically.
import * as mb from '../../vendor/mediabunny.mjs';
import { fileWritable } from '../../shared/io.mjs';
import { sourceToOutput } from './timeline-model.js';
import { MIX_WINDOW, openAudio, readPcm, mixInto } from './audio-mix.js';

export const UPLOAD_FILE = 'transcribe-audio.ogg';

export function defaultCaptions() {
  return {
    enabled: false,
    words: [], // [{ start, end, text }] source seconds
    language: null,
    style: { size: 0.05, position: 'bottom', color: '#FFFFFF', highlight: '#FACC15', background: 0.55, maxWords: 6 },
  };
}

/** Extract mono 32 kbps Opus audio into the project folder (small upload: ~100 min < 25 MB). */
export async function extractAudio(api, project, onProgress) {
  if (project.urls && project.urls.mic) return extractMixedAudio(api, project, onProgress);
  const job = await api.exporter.begin({ projectId: project.id, projectFile: UPLOAD_FILE });
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.UrlSource(project.urls.screen) });
  const output = new mb.Output({ format: new mb.OggOutputFormat(), target: new mb.StreamTarget(fileWritable(api, job.token)) });
  try {
    const conversion = await mb.Conversion.init({
      input,
      output,
      video: { discard: true },
      audio: { codec: 'opus', bitrate: 32000, numberOfChannels: 1, sampleRate: 48000, forceTranscode: true },
      showWarnings: false,
    });
    if (!conversion.isValid) throw new Error('This recording has no audio track to transcribe.');
    conversion.onProgress = (p) => onProgress && onProgress(p);
    await conversion.execute();
    await api.exporter.finish(job.token);
    return UPLOAD_FILE;
  } catch (err) {
    await api.exporter.abort(job.token);
    throw err;
  }
}

/** P2-16a: separate mic track -> transcribe a mono mix of mic + system audio (both speak). */
async function extractMixedAudio(api, project, onProgress) {
  const [sys, mic] = await Promise.all([openAudio(project.urls.screen), openAudio(project.urls.mic)]);
  if (!sys && !mic) throw new Error('This recording has no audio track to transcribe.');
  const duration = (project.media && project.media.duration) || 0;
  const job = await api.exporter.begin({ projectId: project.id, projectFile: UPLOAD_FILE });
  const output = new mb.Output({ format: new mb.OggOutputFormat(), target: new mb.StreamTarget(fileWritable(api, job.token)) });
  const source = new mb.AudioSampleSource({ codec: 'opus', bitrate: 32000 });
  output.addAudioTrack(source);
  try {
    await output.start();
    const sr = 48000;
    for (let a = 0, k = 0; a < duration - 1e-6; k++, a = k * MIX_WINDOW) {
      const b = Math.min(duration, a + MIX_WINDOW);
      const [sp, mp] = await Promise.all([readPcm(sys, a, b, sr, 1), readPcm(mic, a, b, sr, 1)]);
      const out = mixInto([new Float32Array(sp[0].length)], sys ? sp : null, 1, mic ? mp : null, 1);
      for (let i = 0; i < out[0].length; i++) out[0][i] = Math.max(-1, Math.min(1, out[0][i]));
      const sample = new mb.AudioSample({ data: out[0], format: 'f32-planar', numberOfChannels: 1, sampleRate: sr, timestamp: a });
      await source.add(sample);
      sample.close();
      onProgress && onProgress(b / duration);
    }
    source.close();
    await output.finalize();
    await api.exporter.finish(job.token);
    return UPLOAD_FILE;
  } catch (err) {
    await api.exporter.abort(job.token);
    throw err;
  }
}

const phraseCache = new WeakMap();

/** Group words into short on-screen phrases (break on gaps, punctuation, max words). */
export function buildPhrases(words, maxWords = 6) {
  const cacheKey = words;
  const cached = phraseCache.get(cacheKey);
  if (cached && cached.maxWords === maxWords) return cached.phrases;
  const phrases = [];
  let cur = null;
  for (const w of words) {
    const gap = cur ? w.start - cur.end : 0;
    const prevText = cur ? cur.words[cur.words.length - 1].text : '';
    if (!cur || cur.words.length >= maxWords || gap > 0.7 || /[.!?]$/.test(prevText)) {
      cur = { start: w.start, end: w.end, words: [] };
      phrases.push(cur);
    }
    cur.words.push(w);
    cur.end = w.end;
  }
  for (const p of phrases) p.text = p.words.map((w) => w.text).join(' ');
  phraseCache.set(cacheKey, { maxWords, phrases });
  return phrases;
}

/** Caption to show at source time s: { words:[text], active:index } or null. */
export function captionAt(captions, s) {
  if (!captions || !captions.enabled || !captions.words.length) return null;
  const phrases = buildPhrases(captions.words, captions.style.maxWords);
  // binary search for the phrase containing s (small hold after the end for readability)
  let lo = 0;
  let hi = phrases.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = phrases[mid];
    if (s < p.start) hi = mid - 1;
    else if (s > p.end + 0.25) lo = mid + 1;
    else {
      let active = -1;
      p.words.forEach((w, i) => {
        if (s >= w.start) active = i;
      });
      return { words: p.words.map((w) => w.text), active };
    }
  }
  return null;
}

/** Replace a phrase's words with new text, spreading the phrase's time span over the new words. */
export function rewritePhrase(words, phrase, newText) {
  const tokens = newText.split(/\s+/).filter(Boolean);
  const before = words.filter((w) => w.end <= phrase.start + 1e-6 && !phrase.words.includes(w));
  const after = words.filter((w) => w.start >= phrase.end - 1e-6 && !phrase.words.includes(w));
  const totalChars = tokens.reduce((n, t) => n + t.length, 0) || 1;
  const span = phrase.end - phrase.start;
  let t = phrase.start;
  const replaced = tokens.map((text) => {
    const d = (span * text.length) / totalChars;
    const w = { start: t, end: t + d, text };
    t += d;
    return w;
  });
  return [...before, ...replaced, ...after];
}

const FILLER_RE = /^(u+m+|u+h+|e+r+m*|a+h+|h+m+|m+h*m+)[,.!?…]*$/i;

/** Filler words ("um", "uh", "erm", "hmm"…) in the transcript. */
export function findFillerWords(words) {
  return words.filter((w) => FILLER_RE.test(w.text.trim()));
}

function srtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

/** SRT in OUTPUT time; words that were cut out are dropped. */
export function toSrt(captions, clips) {
  const phrases = buildPhrases(captions.words, captions.style.maxWords);
  const lines = [];
  let n = 1;
  for (const p of phrases) {
    const kept = p.words.filter((w) => sourceToOutput(clips, (w.start + w.end) / 2) !== null);
    if (!kept.length) continue;
    const start = sourceToOutput(clips, Math.max(kept[0].start, 0)) ?? sourceToOutput(clips, (kept[0].start + kept[0].end) / 2);
    const end = sourceToOutput(clips, kept[kept.length - 1].end) ?? sourceToOutput(clips, (kept[kept.length - 1].start + kept[kept.length - 1].end) / 2);
    lines.push(`${n++}\n${srtTime(start)} --> ${srtTime(Math.max(end, start + 0.3))}\n${kept.map((w) => w.text).join(' ')}\n`);
  }
  return lines.join('\n');
}
