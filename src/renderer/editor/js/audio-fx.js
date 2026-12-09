// Audio effects shared by preview (live AudioContext) and export (OfflineAudioContext), so what
// you hear is what you export: volume + "voice clarity" (RNNoise denoise -> high-pass -> compressor).
// Everything runs locally (RNNoise compiled to WebAssembly, vendored in src/renderer/vendor).
import { RnnoiseWorkletNode, loadRnnoise } from '../../vendor/noise-suppressor.mjs';

export const SAMPLE_RATE = 48000; // RNNoise only works at 48 kHz
const vendor = (f) => new URL(`../../vendor/${f}`, import.meta.url).href;

export function defaultAudio() {
  // fades in seconds (P2-16), whole video. micVolume/systemVolume (P2-16a) only apply to
  // recordings with a separate mic track; older recordings have the mic mixed into the screen audio.
  return { volume: 1, enhance: false, fadeIn: 0, fadeOut: 0, micVolume: 1, systemVolume: 1 };
}

export function normalizeAudio(a) {
  const d = defaultAudio();
  if (!a) return d;
  const fade = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(5, v)) : 0);
  const vol = (v, def) => (Number.isFinite(v) ? Math.max(0, Math.min(2, v)) : def);
  return { volume: vol(a.volume, d.volume), enhance: Boolean(a.enhance), fadeIn: fade(a.fadeIn), fadeOut: fade(a.fadeOut), micVolume: vol(a.micVolume, 1), systemVolume: vol(a.systemVolume, 1) };
}

/** True when the audio needs processing at all (export can copy samples straight through otherwise). */
export function needsProcessing(a) {
  return Boolean(a && (a.enhance || Math.abs(a.volume - 1) > 1e-3));
}

// Fixed delay of the clarity path (RNNoise ring buffer + its frame look-ahead + compressor
// look-ahead), in frames at 48 kHz. Offline renders shift it back out so A/V stays in sync.
export const WET_LATENCY = 1280; // measured with test/fixtures/speech.wav (cross-correlation)

async function addWorklet(ctx) {
  await ctx.audioWorklet.addModule(new URL('./rnnoise-ready-shim.js', import.meta.url).href);
  await ctx.audioWorklet.addModule(vendor('rnnoise-worklet.js'));
}

let wasmPromise = null;
function rnnoiseWasm() {
  wasmPromise ||= loadRnnoise({ url: vendor('rnnoise.wasm'), simdUrl: vendor('rnnoise_simd.wasm') });
  return wasmPromise;
}

/**
 * Build the effect graph in `ctx`. Returns { input, output, set(audio), dispose() }.
 * The voice path always exists; enhance just cross-fades between the dry and the clarity path,
 * so toggling during playback never rebuilds the graph.
 */
export async function createChain(ctx, channels = 2) {
  const [wasmBinary] = await Promise.all([rnnoiseWasm(), addWorklet(ctx)]);
  const input = ctx.createGain();
  const output = ctx.createGain(); // volume
  const dry = ctx.createGain();
  const wet = ctx.createGain();

  const denoise = new RnnoiseWorkletNode(ctx, { maxChannels: channels, wasmBinary });
  const ready = new Promise((resolve) => {
    denoise.port.onmessage = (e) => e.data === 'castora:ready' && resolve();
  });
  const highpass = ctx.createBiquadFilter(); // rumble, desk bumps, fan hum
  highpass.type = 'highpass';
  highpass.frequency.value = 85;
  highpass.Q.value = 0.7;
  const presence = ctx.createBiquadFilter(); // gentle lift where speech intelligibility lives
  presence.type = 'peaking';
  presence.frequency.value = 3000;
  presence.Q.value = 0.9;
  presence.gain.value = 2.5;
  // Even out loud/quiet words. Chromium's compressor applies its own automatic makeup gain,
  // so no extra gain stage (one would lift the residual noise floor).
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -26;
  comp.knee.value = 8;
  comp.ratio.value = 3.5;
  comp.attack.value = 0.005;
  comp.release.value = 0.18;

  input.connect(dry).connect(output);
  input.connect(denoise).connect(highpass).connect(presence).connect(comp).connect(wet).connect(output);

  const set = (audio) => {
    const a = normalizeAudio(audio);
    const t = ctx.currentTime;
    output.gain.setTargetAtTime(a.volume, t, 0.02);
    dry.gain.setTargetAtTime(a.enhance ? 0 : 1, t, 0.02);
    wet.gain.setTargetAtTime(a.enhance ? 1 : 0, t, 0.02);
  };
  // initial values without a ramp (offline rendering starts at t=0)
  dry.gain.value = 1;
  wet.gain.value = 0;
  return {
    input,
    output,
    ready,
    set,
    setNow(audio) {
      const a = normalizeAudio(audio);
      output.gain.value = a.volume;
      dry.gain.value = a.enhance ? 0 : 1;
      wet.gain.value = a.enhance ? 1 : 0;
    },
    dispose() {
      try {
        input.disconnect();
        denoise.disconnect();
        denoise.destroy();
      } catch {
        /* already gone */
      }
    },
  };
}

const PREROLL = 0.5; // s of previous audio fed first so RNNoise/compressor state is warm at chunk edges

/**
 * Offline-render planar float audio through the chain.
 * @param {Float32Array[]} planes  one array per channel at `sampleRate`
 * @param {Float32Array[]|null} preroll  audio that precedes `planes` (output for it is discarded)
 * @returns {Promise<Float32Array[]>} processed planes at SAMPLE_RATE
 */
export async function renderOffline(planes, sampleRate, audio, preroll = null) {
  const channels = planes.length;
  const preFrames = preroll ? preroll[0].length : 0;
  const inFrames = preFrames + planes[0].length;
  const a = normalizeAudio(audio);
  const latency = a.enhance ? WET_LATENCY : 0; // output frames (SAMPLE_RATE)
  const outLen = Math.ceil((inFrames / sampleRate) * SAMPLE_RATE) + latency;
  const ctx = new OfflineAudioContext({ numberOfChannels: channels, length: outLen, sampleRate: SAMPLE_RATE });
  const buf = ctx.createBuffer(channels, inFrames, sampleRate);
  for (let ch = 0; ch < channels; ch++) {
    const data = buf.getChannelData(ch);
    if (preroll) data.set(preroll[ch], 0);
    data.set(planes[ch], preFrames);
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const chain = await createChain(ctx, channels);
  chain.setNow(a);
  src.connect(chain.input);
  chain.output.connect(ctx.destination);
  src.start();
  if (a.enhance) await withTimeout(chain.ready, 10000, 'Voice clarity engine did not start.');
  const rendered = await ctx.startRendering();
  chain.dispose();
  const skip = Math.round((preFrames / sampleRate) * SAMPLE_RATE) + latency;
  const keep = outLen - latency - Math.round((preFrames / sampleRate) * SAMPLE_RATE);
  const out = [];
  for (let ch = 0; ch < channels; ch++) out.push(rendered.getChannelData(ch).slice(skip, skip + keep));
  return out;
}

function withTimeout(p, ms, message) {
  let t;
  return Promise.race([p, new Promise((_, reject) => (t = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(t));
}

export { PREROLL };
