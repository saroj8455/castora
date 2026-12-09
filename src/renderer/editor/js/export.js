// Offline export: decode source frames (WebCodecs via mediabunny) -> composite -> encode.
// Deterministic and frame-accurate (not a screen capture of the preview), so it can render
// 4K60 faster than real time on most machines. Output bytes stream to main (export:write).
import * as mb from '../../vendor/mediabunny.mjs';
import { GIFEncoder, quantize, applyPalette } from '../../vendor/gifenc.mjs';
import { fileWritable } from '../../shared/io.mjs';
import { Compositor } from './compositor.js';
import { sceneAt, outputSize } from './scene.js';
import { outputDuration, outputToSource, clipSpeed, clipOutputLength, hasAudioEnvelope, audioEnvelopeAt } from './timeline-model.js';
import { TimeStretcher } from './time-stretch.js';
import { CameraFx, WorkerMasker, wantsCameraFx } from './camera-fx.js';
import { normalizeAudio, needsProcessing, renderOffline, PREROLL, SAMPLE_RATE } from './audio-fx.js';
import { MIX_WINDOW, mixGains, openAudio, readPcm, mixInto } from './audio-mix.js';

export const RESOLUTIONS = [
  { id: 720, label: '720p' },
  { id: 1080, label: '1080p' },
  { id: 1440, label: '1440p' },
  { id: 2160, label: '4K' },
];
export const QUALITIES = [
  { id: 'medium', label: 'Standard', value: () => mb.QUALITY_MEDIUM },
  { id: 'high', label: 'High', value: () => mb.QUALITY_HIGH },
  { id: 'very-high', label: 'Very high', value: () => mb.QUALITY_VERY_HIGH },
];

class Cancelled extends Error {
  constructor() {
    super('Export cancelled');
    this.name = 'Cancelled';
  }
}

async function openVideo(url) {
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.UrlSource(url) });
  const track = await input.getPrimaryVideoTrack();
  return { input, track, sink: new mb.VideoSampleSink(track), w: track.displayWidth, h: track.displayHeight };
}

/**
 * Iterates over output frames, yielding after each one is drawn on `canvas`.
 * Holds the last decoded sample when the decoder has nothing at a timestamp (VFR sources).
 */
async function* renderFrames({ project, edits, cursor, bgImage, canvas, fps, signal, watermark }) {
  const ctx = canvas.getContext('2d');
  const compositor = new Compositor();
  const duration = outputDuration(edits.clips);
  const count = Math.max(1, Math.round(duration * fps));
  const times = [];
  for (let i = 0; i < count; i++) times.push(outputToSource(edits.clips, i / fps).source);

  const screen = await openVideo(project.urls.screen);
  const useCam = project.urls.camera && edits.style.camera.visible;
  const camera = useCam ? await openVideo(project.urls.camera) : null;
  const masker = camera && wantsCameraFx(edits.style.camera) ? new WorkerMasker() : null;
  const camFx = masker ? new CameraFx({ masker }) : null;
  const cameraFrame = async (sample) => {
    const src = sample.toCanvasImageSource();
    if (!camFx) return { src, w: camera.w, h: camera.h };
    await camFx.ensureMask(src, camera.w, camera.h, sample.timestamp); // exact mask, computed off-thread
    const out = camFx.process(src, camera.w, camera.h, edits.style.camera, sample.timestamp);
    return { src: out, w: out.width, h: out.height };
  };

  const screenIt = screen.sink.samplesAtTimestamps(times)[Symbol.asyncIterator]();
  const camIt = camera ? camera.sink.samplesAtTimestamps(times)[Symbol.asyncIterator]() : null;
  let lastScreen = null;
  let lastCam = null;
  const keep = (prev, next) => {
    if (!next) return prev;
    if (prev && prev !== next) prev.close();
    return next;
  };

  try {
    for (let i = 0; i < count; i++) {
      if (signal.aborted) throw new Cancelled();
      const [s, c] = await Promise.all([screenIt.next(), camIt ? camIt.next() : Promise.resolve({ value: null })]);
      lastScreen = keep(lastScreen, s.value);
      if (camIt) lastCam = keep(lastCam, c.value);

      const scene = sceneAt(times[i], edits, cursor);
      compositor.render(ctx, canvas.width, canvas.height, {
        style: edits.style,
        scene,
        captionStyle: edits.captions && edits.captions.style,
        bgImage,
        screen: { src: lastScreen ? lastScreen.toCanvasImageSource() : null, w: screen.w, h: screen.h },
        camera: lastCam ? await cameraFrame(lastCam) : null,
        watermark: Boolean(watermark),
      });
      yield { index: i, count, time: i / fps };
    }
  } finally {
    if (lastScreen) lastScreen.close();
    if (lastCam) lastCam.close();
    await screenIt.return?.();
    if (camIt) await camIt.return?.();
    if (masker) masker.dispose();
  }
}

async function addAudio(project, edits, audioSource, signal) {
  if (project.urls && project.urls.mic) return addMixedAudio(project, edits, audioSource, signal);
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.UrlSource(project.urls.screen) });
  const track = await input.getPrimaryAudioTrack();
  if (!track) return;
  const sink = new mb.AudioSampleSink(track);
  const fx = normalizeAudio(edits.audio);
  const processed = needsProcessing(fx);
  // per-clip volume/mute + fades (P2-16), applied on the output timeline by the writer
  const envelope = hasAudioEnvelope(edits.clips, fx) ? (t) => audioEnvelopeAt(edits.clips, fx, t) : null;
  let offset = 0;
  for (const clip of edits.clips) {
    const speed = clipSpeed(clip);
    // PCM pipeline only when needed: [voice clarity] -> [time-stretch] -> writer
    let pipe = null;
    if (processed || speed !== 1 || envelope) {
      const writer = new PcmWriter(audioSource, offset, envelope);
      pipe = speed !== 1 ? new StretchStage(speed, writer) : writer;
      if (processed) pipe = new FxChunker(fx, pipe);
    }
    for await (const sample of sink.samples(clip.start, clip.end)) {
      if (signal.aborted) {
        sample.close();
        throw new Cancelled();
      }
      const sr = sample.sampleRate;
      const ts = sample.timestamp;
      const startFrame = Math.max(0, Math.round((clip.start - ts) * sr));
      const endFrame = Math.min(sample.numberOfFrames, Math.round((clip.end - ts) * sr));
      if (endFrame <= startFrame) {
        sample.close();
        continue;
      }
      const piece = startFrame > 0 || endFrame < sample.numberOfFrames ? sample.trim(startFrame, endFrame) : sample;
      if (pipe) await pipe.push(toPlanes(piece), piece.sampleRate);
      else {
        piece.setTimestamp(offset + (ts + startFrame / sr - clip.start));
        await audioSource.add(piece);
      }
      if (piece !== sample) piece.close();
      sample.close();
    }
    if (pipe) await pipe.flush();
    offset += clipOutputLength(clip);
  }
}

/**
 * P2-16a: recordings with a separate mic track. Per clip and per 10 s window: read both sources as
 * aligned PCM, run voice clarity on the mic only, mix with the per-source gains, then the same
 * [time-stretch] -> writer(envelope) stages as single-source audio.
 */
async function addMixedAudio(project, edits, audioSource, signal) {
  const [sys, mic] = await Promise.all([openAudio(project.urls.screen), openAudio(project.urls.mic)]);
  if (!sys && !mic) return;
  const fx = normalizeAudio(edits.audio);
  const gains = mixGains(fx);
  const envelope = hasAudioEnvelope(edits.clips, fx) ? (t) => audioEnvelopeAt(edits.clips, fx, t) : null;
  const sr = SAMPLE_RATE;
  const micCh = mic ? Math.min(2, mic.channels) : 1;
  let offset = 0;
  for (const clip of edits.clips) {
    const speed = clipSpeed(clip);
    const writer = new PcmWriter(audioSource, offset, envelope);
    const pipe = speed !== 1 ? new StretchStage(speed, writer) : writer;
    let preroll = null;
    for (let k = 0; clip.start + k * MIX_WINDOW < clip.end - 1e-6; k++) {
      if (signal.aborted) throw new Cancelled();
      const a = clip.start + k * MIX_WINDOW;
      const b = Math.min(clip.end, a + MIX_WINDOW);
      const [sp, mpRaw] = await Promise.all([sys ? readPcm(sys, a, b, sr, 2) : null, mic ? readPcm(mic, a, b, sr, micCh) : null]);
      let mp = mpRaw;
      if (mp && fx.enhance) {
        mp = await renderOffline(mpRaw, sr, { volume: 1, enhance: true }, preroll);
        const pre = Math.round(PREROLL * sr);
        preroll = mpRaw.map((p) => p.slice(Math.max(0, p.length - pre)));
      }
      const n = Math.round(b * sr) - Math.round(a * sr);
      if (n <= 0) continue;
      const out = mixInto([new Float32Array(n), new Float32Array(n)], sp, gains.system, mp, gains.mic);
      await pipe.push(out, sr);
    }
    await pipe.flush();
    offset += clipOutputLength(clip);
  }
}

function toPlanes(sample) {
  const planes = [];
  for (let ch = 0; ch < sample.numberOfChannels; ch++) {
    const plane = new Float32Array(sample.numberOfFrames);
    sample.copyTo(plane, { planeIndex: ch, format: 'f32-planar' });
    planes.push(plane);
  }
  return planes;
}

/** Last pipeline stage: PCM planes -> AudioSamples with a running timestamp. */
class PcmWriter {
  constructor(audioSource, timestamp, envelope = null) {
    Object.assign(this, { audioSource, timestamp, envelope });
  }

  async push(planes, sampleRate) {
    const n = planes[0].length;
    if (!n) return;
    if (this.envelope) {
      // gain evaluated every 64 samples, linear in between (the envelope only has ms-scale ramps)
      const B = 64;
      let g0 = this.envelope(this.timestamp);
      for (let i = 0; i < n; i += B) {
        const end = Math.min(n, i + B);
        const g1 = this.envelope(this.timestamp + end / sampleRate);
        for (const p of planes) for (let j = i; j < end; j++) p[j] *= g0 + ((g1 - g0) * (j - i)) / (end - i);
        g0 = g1;
      }
    }
    const data = new Float32Array(n * planes.length);
    planes.forEach((p, ch) => data.set(p, ch * n));
    const sample = new mb.AudioSample({ data, format: 'f32-planar', numberOfChannels: planes.length, sampleRate, timestamp: this.timestamp });
    await this.audioSource.add(sample);
    sample.close();
    this.timestamp += n / sampleRate;
  }

  async flush() {}
}

/** Clip speed: pitch-preserving time-stretch (time-stretch.js) between the effects and the writer. */
class StretchStage {
  constructor(speed, next) {
    Object.assign(this, { speed, next });
    this.st = null;
    this.out = [];
  }

  async push(planes, sampleRate) {
    this.sampleRate = sampleRate;
    this.st ||= new TimeStretcher(this.speed, sampleRate, planes.length, (p) => this.out.push(p));
    this.st.push(planes);
    await this._drain();
  }

  async flush() {
    if (this.st) {
      this.st.flush();
      await this._drain(true);
    }
    await this.next.flush();
  }

  // Batch the small WSOLA hops into ~0.5 s samples for the encoder.
  async _drain(force) {
    const total = this.out.reduce((n, p) => n + p[0].length, 0);
    if (!total || (!force && total < this.sampleRate / 2)) return;
    const merged = this.out[0].map((_, ch) => {
      const all = new Float32Array(total);
      let pos = 0;
      for (const p of this.out) {
        all.set(p[ch], pos);
        pos += p[ch].length;
      }
      return all;
    });
    this.out = [];
    await this.next.push(merged, this.sampleRate);
  }
}

/** Collects a clip's PCM into ~20 s chunks and renders each through the shared effect chain. */
class FxChunker {
  constructor(fx, next) {
    Object.assign(this, { fx, next });
    this.parts = [];
    this.frames = 0;
    this.sampleRate = 0;
    this.channels = 0;
    this.preroll = null;
  }

  async push(planesIn, sampleRate) {
    this.sampleRate ||= sampleRate;
    this.channels ||= planesIn.length;
    const planes = [];
    for (let ch = 0; ch < this.channels; ch++) planes.push(planesIn[Math.min(ch, planesIn.length - 1)]);
    this.parts.push(planes);
    this.frames += planes[0].length;
    if (this.frames >= this.sampleRate * 20) await this._render();
  }

  async flush() {
    await this._render();
    await this.next.flush();
  }

  async _render() {
    if (!this.frames) return;
    const planes = [];
    for (let ch = 0; ch < this.channels; ch++) {
      const all = new Float32Array(this.frames);
      let pos = 0;
      for (const p of this.parts) {
        all.set(p[ch], pos);
        pos += p[ch].length;
      }
      planes.push(all);
    }
    this.parts = [];
    this.frames = 0;
    const out = await renderOffline(planes, this.sampleRate, this.fx, this.preroll);
    const pre = Math.min(planes[0].length, Math.round(PREROLL * this.sampleRate));
    this.preroll = planes.map((p) => p.slice(p.length - pre));
    await this.next.push(out, SAMPLE_RATE);
  }
}

/**
 * @param {object} o
 * @param {object} o.api, o.project, o.edits, o.cursor, o.bgImage
 * @param {{format:'mp4'|'gif', resolution:number, fps:number, quality:string, gifWidth:number}} o.options
 * @param {(fraction:number, info:object)=>void} o.onProgress
 * @param {AbortSignal} o.signal
 * @returns {Promise<{token:string, path:string, size:number}|null>} null if the save dialog was cancelled
 */
export async function runExport(o) {
  const { api, project, edits, options } = o;
  const job = await api.exporter.begin({ title: project.title, format: options.format, quick: Boolean(o.quick) });
  if (!job) return null;
  try {
    const result = options.format === 'gif' ? await exportGif(o, job) : await exportMp4(o, job);
    return { ...job, ...result };
  } catch (err) {
    await api.exporter.abort(job.token);
    throw err;
  }
}

/**
 * Codecs this machine can encode at a size (P3-09). H.264 is always offered; HEVC needs a hardware
 * encoder (most GPUs since ~2016), VP9 is in Chromium's software encoder.
 */
export async function codecSupport(width, height) {
  const ok = (codec) => mb.canEncodeVideo(codec, { width, height, bitrate: 8e6 }).catch(() => false);
  const [hevc, vp9] = await Promise.all([ok('hevc'), ok('vp9')]);
  return { avc: true, hevc, vp9 };
}

// container + codecs per export format; MP4 may use HEVC instead of H.264 (options.codec)
function videoFormat(options) {
  if (options.format === 'webm') return { container: () => new mb.WebMOutputFormat(), video: 'vp9', audio: async () => 'opus' };
  return {
    container: () => new mb.Mp4OutputFormat({ fastStart: false }),
    video: options.codec === 'hevc' ? 'hevc' : 'avc',
    audio: async () => ((await mb.canEncode('aac')) ? 'aac' : 'opus'),
  };
}

async function exportMp4(o, job) {
  const { api, project, edits, options, signal } = o;
  const media = project.media;
  const { width, height } = outputSize(edits.style, media, edits.crop, options.resolution);
  const canvas = new OffscreenCanvas(width, height);
  const fmt = videoFormat(options);
  if (fmt.video !== 'avc' && !(await mb.canEncodeVideo(fmt.video, { width, height }).catch(() => false))) {
    throw new Error(`This computer can't encode ${fmt.video.toUpperCase()} at ${width}×${height}. Choose MP4 (H.264).`);
  }

  const output = new mb.Output({
    format: fmt.container(),
    target: new mb.StreamTarget(fileWritable(api, job.token), { chunked: true, chunkSize: 8 * 1024 * 1024 }),
  });
  const quality = (QUALITIES.find((q) => q.id === options.quality) || QUALITIES[1]).value();
  const videoSource = new mb.CanvasSource(canvas, { codec: fmt.video, bitrate: quality, keyFrameInterval: 2 });
  output.addVideoTrack(videoSource, { frameRate: options.fps });

  const hasAudio = Boolean(project.audio && (project.audio.system || project.audio.mic));
  let audioSource = null;
  if (hasAudio) {
    const codec = await fmt.audio();
    audioSource = new mb.AudioSampleSource({ codec, bitrate: mb.QUALITY_HIGH });
    output.addAudioTrack(audioSource);
  }
  await output.start();

  // Audio is small: write it first so the muxer only has to buffer audio, never video.
  if (audioSource) {
    o.onProgress(0, { stage: 'Processing audio…' });
    await addAudio(project, edits, audioSource, signal);
    audioSource.close();
  }

  const t0 = performance.now();
  for await (const f of renderFrames({ ...o, canvas, fps: options.fps })) {
    await videoSource.add(f.time, 1 / options.fps);
    if (f.index % 5 === 0) {
      const done = (f.index + 1) / f.count;
      const elapsed = (performance.now() - t0) / 1000;
      o.onProgress(done * 0.98, { stage: `Rendering ${width}×${height}…`, eta: done > 0.02 ? (elapsed / done) * (1 - done) : null });
    }
  }
  videoSource.close();
  o.onProgress(0.99, { stage: 'Finalizing…' });
  await output.finalize();
  const res = await api.exporter.finish(job.token);
  o.onProgress(1, { stage: 'Done' });
  return { size: res.size, width, height, codec: fmt.video };
}

async function exportGif(o, job) {
  const { api, project, edits, options, signal } = o;
  const media = project.media;
  // GIF size is defined by width; derive height from the export aspect.
  const ref = outputSize(edits.style, media, edits.crop, 1000);
  const width = options.gifWidth;
  const height = Math.max(2, Math.round((width * ref.height) / ref.width / 2) * 2);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const gif = GIFEncoder();
  const delay = Math.round(1000 / options.fps);

  const t0 = performance.now();
  for await (const f of renderFrames({ ...o, canvas, fps: options.fps })) {
    const { data } = ctx.getImageData(0, 0, width, height);
    const palette = quantize(data, 256, { format: 'rgb565' });
    const index = applyPalette(data, palette, 'rgb565');
    gif.writeFrame(index, width, height, { palette, delay });
    const done = (f.index + 1) / f.count;
    const elapsed = (performance.now() - t0) / 1000;
    o.onProgress(done * 0.95, { stage: `Rendering GIF ${width}×${height}…`, eta: done > 0.02 ? (elapsed / done) * (1 - done) : null });
    if (f.index % 10 === 0) await new Promise((r) => setTimeout(r, 0)); // keep UI responsive
  }
  if (signal.aborted) throw new Cancelled();
  gif.finish();
  const bytes = gif.bytes();
  const CHUNK = 8 * 1024 * 1024;
  for (let pos = 0; pos < bytes.length; pos += CHUNK) {
    await api.exporter.write(job.token, bytes.slice(pos, pos + CHUNK), pos);
  }
  const res = await api.exporter.finish(job.token);
  o.onProgress(1, { stage: 'Done' });
  return { size: res.size, width, height };
}

export { Cancelled };
