// On-device captions (P4-06): decodes the recording's audio (screen + separate mic, mixed) to 16 kHz
// mono one ~1 minute piece at a time, ending each piece at a quiet moment (progress, bounded memory), and runs
// each through Whisper in asr-worker.js. Returns words in source seconds, like the cloud providers.
import { openAudio, readPcm } from './audio-mix.js';

export const ASR_RATE = 16000; // Whisper's input rate
const PIECE = 60; // target piece length (s)
const SEARCH = 6; // look this far back from a piece end for the quietest 100 ms

/** Mono 16 kHz PCM of [a, b) seconds: screen audio (stereo averaged) + mic track if separate. */
export async function decodeRange(src, a, b) {
  const [sp, mp] = await Promise.all([src.sys ? readPcm(src.sys, a, b, ASR_RATE, 2) : null, src.mic ? readPcm(src.mic, a, b, ASR_RATE, 1) : null]);
  const n = Math.max(0, Math.round(b * ASR_RATE) - Math.round(a * ASR_RATE));
  const pcm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = sp ? (sp[0][i] + sp[1][i]) / 2 : 0;
    if (mp) v += mp[0][i];
    pcm[i] = Math.max(-1, Math.min(1, v));
  }
  return pcm;
}

/** Frame index (in [from, to)) at the middle of the quietest 100 ms: where a piece can end without splitting a word. */
export function quietestCut(pcm, from, to, rate = ASR_RATE) {
  const hop = Math.round(rate * 0.1);
  let best = to;
  let bestE = Infinity;
  for (let s = Math.max(0, from); s + hop <= to; s += hop) {
    let e = 0;
    for (let i = s; i < s + hop; i++) e += pcm[i] * pcm[i];
    if (e < bestE) {
      bestE = e;
      best = s + (hop >> 1);
    }
  }
  return best;
}

/**
 * @param {object} project api.project.get shape
 * @param {{language?:string, modelId:string, signal?:AbortSignal, onProgress?:(fraction:number,label:string)=>void}} o
 * @returns {Promise<{words:{start:number,end:number,text:string}[], language:string}>}
 */
export async function transcribeLocal(project, o) {
  const report = (f, label) => o.onProgress && o.onProgress(Math.max(0, Math.min(1, f)), label);
  const src = { sys: await openAudio(project.urls.screen), mic: await openAudio(project.urls.mic) };
  if (!src.sys && !src.mic) throw new Error('This recording has no audio track to transcribe.');
  const duration = (project.media && project.media.duration) || 0;
  const worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
  const modelBase = 'castora-media://models/';
  const language = o.language && /^[a-z]{2}$/.test(o.language) ? o.language : 'en';
  let seq = 0;
  const cancelled = () => new DOMException('Transcription cancelled.', 'AbortError');
  const run = (piece) =>
    new Promise((resolve, reject) => {
      if (o.signal && o.signal.aborted) return reject(cancelled());
      // cancelling terminates the worker (Whisper can't be interrupted mid-piece otherwise)
      if (o.signal) o.signal.addEventListener('abort', () => (worker.terminate(), reject(cancelled())), { once: true });
      const id = ++seq;
      const onMsg = (e) => {
        if (e.data.id !== id) return;
        worker.removeEventListener('message', onMsg);
        e.data.ok ? resolve(e.data.words) : reject(new Error(e.data.error));
      };
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', (e) => reject(new Error(e.message || 'Speech recognition failed to start.')), { once: true });
      worker.postMessage({ id, modelBase, modelId: o.modelId, pcm: piece, language }, [piece.buffer]);
    });
  const words = [];
  try {
    // Piece by piece (P4-06b): decode ~60 s, end it at the quietest moment of its last 6 s, transcribe,
    // continue from the cut. Memory stays at one piece however long the recording is.
    let start = 0;
    let first = true;
    while (start < duration - 0.05) {
      if (o.signal && o.signal.aborted) throw cancelled();
      report(start / duration, first ? 'Loading speech model…' : 'Transcribing on this PC…');
      first = false;
      const end = Math.min(duration, start + (o.pieceSeconds || PIECE)); // pieceSeconds: self-test hook
      let pcm = await decodeRange(src, start, end);
      let pieceEnd = end;
      const search = Math.min(SEARCH, (o.pieceSeconds || PIECE) / 2);
      if (end < duration - search) {
        const cut = quietestCut(pcm, pcm.length - search * ASR_RATE, pcm.length);
        pcm = pcm.slice(0, cut);
        pieceEnd = start + cut / ASR_RATE;
      }
      const offset = start;
      const got = await run(pcm);
      for (const w of got) {
        const ws = offset + w.start;
        const we = Math.min(pieceEnd, offset + (Number.isFinite(w.end) ? w.end : w.start + 0.3));
        words.push({ start: Math.round(ws * 1000) / 1000, end: Math.round(Math.max(ws, we) * 1000) / 1000, text: w.text });
      }
      start = pieceEnd;
    }
  } finally {
    worker.terminate();
  }
  report(1, 'Done');
  return { words, language };
}
