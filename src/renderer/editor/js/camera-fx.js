// Webcam background effects (blur / solid color) using on-device person segmentation
// (MediaPipe selfie segmenter, WebAssembly, no network). Used by BOTH preview (main.js draw)
// and export (export.js renderFrames) right before the compositor, with the same mask/compose code.
// IMAGE mode on purpose: no temporal state, so a frame looks the same however you got to it.
// Segmentation always runs in a module worker (segment-worker.js), so the UI never blocks:
//   - export: awaits the exact mask for every frame (ensureMask), then composes
//   - preview: never waits; while playing the newest mask is used (a frame or two old), paused = exact
// (Only the ES-module WASM loader is vendored; it works in workers but not as a page <script>.)
import { FilesetResolver, ImageSegmenter } from '../../vendor/tasks-vision.mjs';

export const WASM_DIR = new URL('../../vendor/mediapipe', import.meta.url).href;
export const MODEL = new URL('../../../assets/models/selfie_segmenter.tflite', import.meta.url).href;
const MODEL_SIZE = 256; // the model's square input; frames are letterboxed into this

/** Segmenter options shared by the page and the worker. */
export async function createSegmenter() {
  // useModule=true: the ES-module WASM loader works in windows AND module workers (the classic one
  // needs importScripts). CPU (XNNPACK) is predictable everywhere; the GPU delegate was only ~2x
  // faster here and its first call can stall for seconds while shaders compile.
  const fileset = await FilesetResolver.forVisionTasks(WASM_DIR, true);
  return ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' },
    runningMode: 'IMAGE',
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
}

/** Run the segmenter on model-sized ImageData → { data: Float32Array, w, h } or null. */
export function segmentImage(seg, image) {
  let conf = null;
  seg.segment(image, (result) => {
    const m = result.confidenceMasks && result.confidenceMasks[result.confidenceMasks.length - 1];
    if (m) conf = { data: m.getAsFloat32Array().slice(), w: m.width, h: m.height };
    result.close && result.close();
  });
  return conf;
}

/** True when the camera style asks for any background processing. */
export function wantsCameraFx(cam) {
  return Boolean(cam && cam.visible && cam.background && cam.background !== 'none');
}

/** Preview helper: segmentation in a module worker, one request in flight at a time. */
export class WorkerMasker {
  constructor() {
    this.worker = new Worker(new URL('./segment-worker.js', import.meta.url), { type: 'module' });
    this.nextId = 1;
    this.pending = new Map();
    this.worker.onmessage = (e) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.error) p.reject(new Error(e.data.error));
      else p.resolve(e.data.mask);
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'segmentation worker failed'));
      this.pending.clear();
    };
  }

  segment(image) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, image }, [image.data.buffer]);
    });
  }

  dispose() {
    this.worker.terminate();
  }
}

/**
 * Per-consumer processor (preview and each export own one, so their caches never mix).
 * new CameraFx({ masker, onUpdate }). process() returns a canvas with the effect applied (camera
 * size, capped), or null before the first mask exists (caller then draws the original frame).
 * Export calls `await ensureMask(...)` first so process() uses the exact mask for that frame.
 */
export class CameraFx {
  constructor({ masker, onUpdate = null }) {
    this.masker = masker;
    this.onUpdate = onUpdate;
    this.input = new OffscreenCanvas(MODEL_SIZE, MODEL_SIZE);
    this.maskCanvas = new OffscreenCanvas(MODEL_SIZE, MODEL_SIZE);
    this.out = null;
    this.person = null;
    this.cacheKey = null;
    this.maskKey = undefined; // frame key the current mask was computed from
    this.busy = false;
    this.box = null;
  }

  /**
   * @param {CanvasImageSource} src  camera frame
   * @param {number} w @param {number} h  its size
   * @param {object} cam  style.camera
   * @param {*} key  frame key (e.g. media time); same key + same settings => cached result
   */
  process(src, w, h, cam, key) {
    if (this.maskKey !== key && !this.busy) this._requestAsync(src, w, h, key);
    if (!this.box) return null;

    const scale = Math.min(1, 960 / Math.max(w, h)); // the bubble is rarely larger on screen
    const ow = Math.max(2, Math.round(w * scale));
    const oh = Math.max(2, Math.round(h * scale));
    const settingsKey = `${key}|${String(this.maskKey)}|${cam.background}|${cam.backgroundBlur}|${cam.backgroundColor}|${ow}x${oh}`;
    if (key != null && settingsKey === this.cacheKey && this.out) return this.out;
    if (!this.out || this.out.width !== ow || this.out.height !== oh) {
      this.out = new OffscreenCanvas(ow, oh);
      this.person = new OffscreenCanvas(ow, oh);
    }

    // person layer = frame * mask (soft edges from the upscaled confidence mask)
    const pc = this.person.getContext('2d');
    pc.globalCompositeOperation = 'copy';
    pc.drawImage(src, 0, 0, w, h, 0, 0, ow, oh);
    pc.globalCompositeOperation = 'destination-in';
    pc.imageSmoothingEnabled = true;
    pc.imageSmoothingQuality = 'high';
    const { sx, sy, sw, sh } = this.box;
    pc.drawImage(this.maskCanvas, sx, sy, sw, sh, 0, 0, ow, oh);
    pc.globalCompositeOperation = 'source-over';

    const oc = this.out.getContext('2d');
    oc.globalCompositeOperation = 'source-over';
    if (cam.background === 'color') {
      oc.fillStyle = cam.backgroundColor || '#111827';
      oc.fillRect(0, 0, ow, oh);
    } else {
      // Blur at quarter size and scale up: same look for a blur, ~10x cheaper. Radius is relative
      // to the frame so it looks the same at any export resolution.
      const q = 4;
      const qw = Math.ceil(ow / q);
      const qh = Math.ceil(oh / q);
      if (!this.small || this.small.width !== qw || this.small.height !== qh) this.small = new OffscreenCanvas(qw, qh);
      const sc = this.small.getContext('2d');
      const px = Math.max(0.5, ((cam.backgroundBlur ?? 0.5) * 0.04 * Math.max(ow, oh)) / q);
      const pad = px * 2; // overscan so the blur doesn't pull in transparent edges
      sc.filter = `blur(${px.toFixed(2)}px)`;
      sc.drawImage(src, 0, 0, w, h, -pad, -pad, qw + 2 * pad, qh + 2 * pad);
      sc.filter = 'none';
      oc.imageSmoothingEnabled = true;
      oc.imageSmoothingQuality = 'high';
      oc.drawImage(this.small, 0, 0, ow, oh);
    }
    oc.drawImage(this.person, 0, 0);
    this.cacheKey = settingsKey;
    return this.out;
  }

  /** Compute the exact mask for this frame (export). */
  async ensureMask(src, w, h, key) {
    if (this.maskKey === key) return;
    const { image, box } = this._prepareInput(src, w, h);
    this._applyMask(await this.masker.segment(image), box);
    this.maskKey = key;
  }

  _requestAsync(src, w, h, key) {
    this.busy = true;
    const { image, box } = this._prepareInput(src, w, h);
    this.masker
      .segment(image)
      .then((conf) => {
        this._applyMask(conf, box);
        this.maskKey = key;
      })
      .catch((err) => console.warn('[camera-fx] segmentation failed:', err.message))
      .finally(() => {
        this.busy = false;
        if (this.onUpdate) this.onUpdate(); // redraw; also requests the next frame's mask if it changed
      });
  }

  // Letterbox the frame into the model's square input.
  _prepareInput(src, w, h) {
    const s = MODEL_SIZE / Math.max(w, h);
    const sw = Math.round(w * s);
    const sh = Math.round(h * s);
    const sx = Math.floor((MODEL_SIZE - sw) / 2);
    const sy = Math.floor((MODEL_SIZE - sh) / 2);
    const ic = this.input.getContext('2d', { willReadFrequently: true });
    ic.fillStyle = '#000';
    ic.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE);
    ic.drawImage(src, 0, 0, w, h, sx, sy, sw, sh);
    return { image: ic.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE), box: { sx, sy, sw, sh } };
  }

  // Render a confidence mask (or "everything is person" if none) as the alpha of maskCanvas.
  _applyMask(conf, box) {
    const mc = this.maskCanvas.getContext('2d');
    if (!conf) {
      this.maskCanvas.width = MODEL_SIZE;
      this.maskCanvas.height = MODEL_SIZE;
      mc.fillStyle = '#fff';
      mc.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE);
      this.box = box;
      return;
    }
    if (this.maskCanvas.width !== conf.w || this.maskCanvas.height !== conf.h) {
      this.maskCanvas.width = conf.w;
      this.maskCanvas.height = conf.h;
    }
    const k = conf.w / MODEL_SIZE;
    this.box = { sx: box.sx * k, sy: box.sy * k, sw: box.sw * k, sh: box.sh * k };
    const img = mc.createImageData(conf.w, conf.h);
    for (let i = 0; i < conf.data.length; i++) {
      // smoothstep sharpens the soft mask a little without aliasing the edge
      const v = conf.data[i];
      const t = (v - 0.25) / 0.5;
      const a = v <= 0.25 ? 0 : v >= 0.75 ? 1 : t * t * (3 - 2 * t);
      img.data[i * 4 + 3] = Math.round(a * 255);
    }
    mc.putImageData(img, 0, 0);
  }
}
