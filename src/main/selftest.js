// `npm run selftest`: end-to-end pipeline check without a human.
//   1. records ~3 s of the primary screen (system audio, pause in the middle) via the real renderer code
//   2. post-processes it (remux WebM -> MP4, media info, thumbnail)
//   3. opens the editor (hidden), adds a split + a zoom, exports a 720p MP4
//   4. validates every artifact, prints one SELFTEST {json} line, exits 0 (pass) / 1 (fail)
//   0. area selection through the real overlay window (becomes the editor's initial crop)
//   5. crash recovery: a mid-recording snapshot (truncated WebM, no project.json) is recovered + remuxed
// Flags: --keep  keep the test project and export instead of deleting them.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const RECORD = (region) => `
(async () => {
  const sources = await window.api.capture.listSources();
  const src = sources.find((s) => s.type === 'screen');
  if (!src) throw new Error('no screen source');
  const rec = new App.Recorder(window.api);
  await rec.start({
    source: { id: src.id, name: src.name, type: src.type, displayId: src.displayId },
    region: ${JSON.stringify(region)},
    systemAudio: true, mic: true, micDeviceId: null, camera: true, cameraDeviceId: null,
    fps: 30, videoBitsPerSecond: 8000000,
  });
  // P1-16: simulate unplugging the mic (before the pause) and the webcam (after it); recording must go on
  const warnings = [];
  rec.onWarning = (m) => warnings.push(m);
  // rec.streams = [display, mic, camera] (recorder.js start order)
  const unplug = (kind) => {
    const t = kind === 'audio' ? rec.streams[1].getAudioTracks()[0] : rec.streams[2].getVideoTracks()[0];
    t.stop(); // what the OS does on unplug...
    t.dispatchEvent(new Event('ended')); // ...plus the event a real unplug fires
  };
  await new Promise((r) => setTimeout(r, 600));
  unplug('audio');
  await new Promise((r) => setTimeout(r, 600));
  await rec.pause();
  await new Promise((r) => setTimeout(r, 800));
  await rec.resume();
  await new Promise((r) => setTimeout(r, 900));
  unplug('video');
  await new Promise((r) => setTimeout(r, 900));
  const manifest = await rec.stop();
  manifest.__warnings = warnings;
  const { postprocess } = await import('./shared/postprocess.mjs'); // relative to index.html
  const project = await postprocess(window.api, manifest.id);
  return { manifest, project };
})()
`;

const EDIT_AND_EXPORT = `
(async () => {
  const s = window.__castora;
  await s.ready;
  // a split + a manual zoom so the export exercises clips and zoom rendering
  s.store.update((d) => {
    const dur = d.clips[0].end;
    d.clips = [{ id: 'a', start: 0, end: dur * 0.4 }, { id: 'b', start: dur * 0.6, end: dur, speed: 2 }];
    d.zooms = [{ id: 'z', start: 0.2, end: dur * 0.9, scale: 2, x: 0.5, y: 0.5, follow: false, auto: false }];
  });
  // captions without an API key: synthetic words, SRT generation, audio extraction for upload
  const cap = await import('./js/captions.js'); // relative to editor.html
  s.store.update((d) => {
    d.captions.enabled = true;
    d.captions.words = [
      { start: 0.1, end: 0.5, text: 'Hello' }, { start: 0.5, end: 0.9, text: 'from' },
      { start: 0.9, end: 1.4, text: 'Castora' }, { start: 2.0, end: 2.6, text: 'selftest.' },
    ];
  });
  const srt = cap.toSrt(s.store.get().captions, s.store.get().clips);
  // voice clarity: RNNoise must strongly attenuate pure noise; export then runs through the fx chain
  const fx = await import('./js/audio-fx.js');
  // low-passed (fan-like) noise; RNNoise is trained on real-world noise, not flat white noise
  const noise = new Float32Array(48000 * 2);
  for (let i = 0, b = 0; i < noise.length; i++) noise[i] = b = 0.98 * b + (Math.random() * 2 - 1) * 0.05;
  const rms = (a, from = 0) => Math.sqrt(a.subarray(from).reduce((n, v) => n + v * v, 0) / (a.length - from));
  const [den] = await fx.renderOffline([noise], 48000, { volume: 1, enhance: true });
  const denoise = { inRms: rms(noise), outRms: rms(den, 24000), frames: den.length };
  s.store.update((d) => (d.audio = { volume: 1.2, enhance: true, fadeIn: 0.3, fadeOut: 0.3 }));
  s.store.update((d) => (d.clips[0].volume = 0.5)); // export goes through the envelope path
  // webcam background effect: segmenter loads under the editor CSP and processes a frame
  // (a frame with no person must come back fully replaced by the background color)
  const cfx = await import('./js/camera-fx.js');
  const t0 = performance.now();
  const exactMasker = new cfx.WorkerMasker();
  const camFx = new cfx.CameraFx({ masker: exactMasker });
  const frame = new OffscreenCanvas(640, 360);
  const fctx = frame.getContext('2d');
  fctx.fillStyle = '#ffffff';
  fctx.fillRect(0, 0, 640, 360);
  await camFx.ensureMask(frame, 640, 360, 0); // export path: exact mask, computed in the worker
  const outCanvas = camFx.process(frame, 640, 360, { visible: true, background: 'color', backgroundColor: '#ff0000' }, 0);
  exactMasker.dispose();
  const px = outCanvas.getContext('2d').getImageData(320, 180, 1, 1).data;
  // licensing watermark: drawn by the shared compositor when asked (bottom-right corner changes)
  const { Compositor } = await import('./js/compositor.js');
  const { sceneAt } = await import('./js/scene.js');
  const wm = new OffscreenCanvas(640, 360);
  const wctx = wm.getContext('2d', { willReadFrequently: true });
  const comp = new Compositor();
  const frameArgs = (watermark) => ({ style: s.store.get().style, scene: sceneAt(0, s.store.get(), s.cursor), screen: { src: null, w: 1920, h: 1080 }, camera: null, watermark });
  const sum = () => wctx.getImageData(480, 300, 160, 60).data.reduce((n, v) => n + v, 0);
  comp.render(wctx, 640, 360, frameArgs(false));
  const plain = sum();
  comp.render(wctx, 640, 360, frameArgs(true));
  const watermarkDiff = Math.abs(sum() - plain);
  // local-only: renderer network access must be blocked
  const network = await fetch('https://example.com/').then(() => 'reached', () => 'blocked');
  // preview path: non-blocking (process() returns null until the worker's first mask arrives)
  const masker = new cfx.WorkerMasker();
  const workerT0 = performance.now();
  const asyncPx = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('segmentation worker timed out')), 20000);
    const fxw = new cfx.CameraFx({
      masker,
      onUpdate: () => {
        const c2 = fxw.process(frame, 640, 360, { visible: true, background: 'color', backgroundColor: '#ff0000' }, 0);
        if (!c2) return;
        clearTimeout(timer);
        resolve(Array.from(c2.getContext('2d').getImageData(320, 180, 1, 1).data.slice(0, 3)));
      },
    });
    if (fxw.process(frame, 640, 360, { visible: true, background: 'color', backgroundColor: '#ff0000' }, 0) !== null) reject(new Error('async mode must return null before the first mask'));
  });
  masker.dispose();
  const cameraFx = { worker: { ms: Math.round(performance.now() - workerT0), center: asyncPx }, watermarkDiff, network, ms: Math.round(performance.now() - t0), w: outCanvas.width, h: outCanvas.height, center: [px[0], px[1], px[2]] };
  // clip speed (P2-13): timeline math + pitch-preserving stretch (exact length, same frequency)
  const tm = await import('./js/timeline-model.js');
  const { TimeStretcher } = await import('./js/time-stretch.js');
  const sc = s.store.get().clips;
  const want = (sc[0].end - sc[0].start) + (sc[1].end - sc[1].start) / 2;
  const mid = sc[1].start + 1;
  const stretch = (speed) => {
    const sine = new Float32Array(48000);
    for (let i = 0; i < sine.length; i++) sine[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
    const parts = [];
    const st = new TimeStretcher(speed, 48000, 1, (p) => parts.push(p[0]));
    for (let i = 0; i < sine.length; i += 4800) st.push([sine.subarray(i, i + 4800)]);
    st.flush();
    const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((pos, p) => (out.set(p, pos), pos + p.length), 0);
    let zc = 0;
    for (let i = 2400; i < out.length - 2400; i++) if ((out[i - 1] < 0) !== (out[i] < 0)) zc++;
    return { frames: out.length, hz: Math.round(zc / 2 / ((out.length - 4800) / 48000)) };
  };
  // per-clip audio (P2-16): envelope = clip volume/mute (ramped) x fades, same function in preview + export
  const env = (() => {
    const cl = [{ id: 'x', start: 0, end: 2 }, { id: 'y', start: 3, end: 5, muted: true }];
    const e = (t, au = {}) => tm.audioEnvelopeAt(cl, au, t);
    return {
      inA: e(1), inMuted: e(3), ramp: Math.round(e(2.01) * 100) / 100, fadeIn: e(0.5, { fadeIn: 1 }), fadeOutEnd: e(4, { fadeOut: 1 }),
      flatNeedsNoPcm: !tm.hasAudioEnvelope([{ id: 'z', start: 0, end: 1 }], { fadeIn: 0, fadeOut: 0 }),
    };
  })();
  env.ok = env.inA === 1 && env.inMuted === 0 && env.ramp === 0.5 && env.fadeIn === 0.5 && env.fadeOutEnd === 0 && env.flatNeedsNoPcm;
  const speed = {
    env,
    durationOk: Math.abs(tm.outputDuration(sc) - want) < 1e-6,
    roundTrip: Math.abs(tm.outputToSource(sc, tm.sourceToOutput(sc, mid)).source - mid) < 1e-6,
    fast: stretch(2),
    slow: stretch(0.5),
  };
  // overlays (P2-17): blur must wipe out detail, text must draw, invalid entries are dropped
  const ov = await import('./js/overlays.js');
  const stripes = new OffscreenCanvas(400, 200);
  const sg = stripes.getContext('2d');
  for (let x = 0; x < 400; x += 4) {
    sg.fillStyle = (x / 4) % 2 ? '#000' : '#fff';
    sg.fillRect(x, 0, 4, 200);
  }
  const oc = new OffscreenCanvas(400, 200);
  const octx = oc.getContext('2d', { willReadFrequently: true });
  const variance = () => {
    const d = octx.getImageData(150, 75, 100, 50).data;
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < d.length; i += 4) {
      sum += d[i];
      sq += d[i] * d[i];
    }
    const n = d.length / 4;
    return sq / n - (sum / n) ** 2;
  };
  const ident = (p) => ({ x: p.x * 400, y: p.y * 200 });
  octx.drawImage(stripes, 0, 0);
  const before = variance();
  ov.drawContentOverlays(octx, [{ o: { type: 'blur', x: 0.25, y: 0.25, w: 0.5, h: 0.5, amount: 0.6 }, alpha: 1 }], { screen: { src: stripes, w: 400, h: 200 }, toCanvas: ident, m: 1080, zoomFactor: 1 }); // m as in a 1080p export
  const after = variance();
  octx.fillStyle = '#000';
  octx.fillRect(0, 0, 400, 200);
  ov.drawTextOverlays(octx, [{ o: ov.normalizeOverlays([{ type: 'text', start: 0, end: 1, text: 'Hi' }], 5)[0], alpha: 1 }], 400, 200);
  const textPixels = octx.getImageData(0, 0, 400, 200).data.reduce((n, v, i) => n + (i % 4 === 0 && v > 128 ? 1 : 0), 0);
  const cleaned = ov.normalizeOverlays([{ type: 'bogus', start: 0, end: 1 }, { type: 'box', start: 0, end: 0.01 }, { type: 'arrow', start: -5, end: 99, color: 'red' }], 3);
  // webcam layout segments (P2-15): fullscreen fills the canvas, hidden removes the bubble, eased
  const red = new OffscreenCanvas(64, 36);
  const rg = red.getContext('2d');
  rg.fillStyle = '#ff0000';
  rg.fillRect(0, 0, 64, 36);
  const camShot = (layout) => {
    const cv = new OffscreenCanvas(640, 360);
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const st = structuredClone(s.store.get().style);
    st.camera = { ...st.camera, visible: true, position: 'bottom-right', offsetX: 0, offsetY: 0, border: 0 };
    new Compositor().render(cx, 640, 360, { style: st, scene: { ...sceneAt(0, s.store.get(), s.cursor), overlays: [], caption: null, cameraLayout: layout }, screen: { src: null, w: 1920, h: 1080 }, camera: { src: red, w: 64, h: 36 }, watermark: false });
    const px = (x, y) => Array.from(cx.getImageData(x, y, 1, 1).data.slice(0, 3));
    return { center: px(320, 180), corner: px(590, 320) };
  };
  const camSeg = [{ id: 'c1', type: 'camera', start: 1, end: 3, mode: 'fullscreen' }];
  const cameraLayout = {
    normal: camShot(null),
    fullscreen: camShot({ mode: 'fullscreen', amount: 1 }),
    hidden: camShot({ mode: 'hidden', amount: 1 }),
    easeMid: Math.round(ov.cameraLayoutAt(camSeg, 1 + 0.175).amount * 100) / 100,
    outside: ov.cameraLayoutAt(camSeg, 0.5) === null,
  };
  const isRed = (p) => p[0] > 200 && p[1] < 60 && p[2] < 60;
  cameraLayout.ok = isRed(cameraLayout.normal.corner) && !isRed(cameraLayout.normal.center) && isRed(cameraLayout.fullscreen.center) && !isRed(cameraLayout.hidden.corner) && cameraLayout.easeMid === 0.5 && cameraLayout.outside;
  // interactive crop (P2-14): drag math + handle hit-testing on a real canvas layout
  const ct = await import('./js/crop-tool.js');
  const cropCheck = (() => {
    const se = ct.dragCrop({ x: 0, y: 0, w: 1, h: 1 }, 'se', -0.3, -0.2);
    const tooSmall = ct.dragCrop({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 'w', 0.9, 0);
    const moved = ct.dragCrop({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, 'move', 0.9, -0.9);
    const fake = { width: 1000, height: 600 };
    const tool = new ct.CropTool({ canvas: fake, store: { get: () => ({ crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }) }, getMedia: () => ({ w: 1920, h: 1080 }), requestDraw() {}, onToggle() {} });
    const L = tool._layout();
    const at = (nx, ny) => tool.hit({ x: L.x + nx * L.w, y: L.y + ny * L.h, k: 1 });
    // drawing: inside the crop shows the source as-is, outside is dimmed
    const cv = new OffscreenCanvas(1000, 600);
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const gray = new OffscreenCanvas(192, 108);
    const gg = gray.getContext('2d');
    gg.fillStyle = 'rgb(128,128,128)';
    gg.fillRect(0, 0, 192, 108);
    const drawTool = new ct.CropTool({ canvas: cv, store: { get: () => ({ crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }) }, getMedia: () => ({ w: 1920, h: 1080 }), requestDraw() {}, onToggle() {} });
    drawTool.draw(cx, gray);
    const DL = drawTool._layout();
    const pix = (nx, ny) => cx.getImageData(Math.round(DL.x + nx * DL.w), Math.round(DL.y + ny * DL.h), 1, 1).data[0];
    const r = {
      inside: pix(0.4, 0.6), outside: pix(0.1, 0.9),
      se: [se.w, se.h].map((v) => Math.round(v * 100) / 100), minSize: Math.round(tooSmall.w * 100) / 100, moved: [moved.x, moved.y],
      full: ct.cleanCrop({ x: 0, y: 0, w: 1.000001, h: 0.99999999 }), hits: [at(0.25, 0.25), at(0.75, 0.5), at(0.5, 0.5), at(0.05, 0.05)],
    };
    r.ok = Math.abs(r.inside - 128) < 4 && r.outside < 70 && r.se.join() === '0.7,0.8' && r.minSize === 0.1 && r.moved.join() === '0.5,0' && r.full === null && r.hits.join() === 'nw,e,move,';
    return r;
  })();
  // title card (P2-17a): fills the frame with its gradient and draws the title
  const titleCheck = (() => {
    const tc = new OffscreenCanvas(640, 360);
    const tx = tc.getContext('2d', { willReadFrequently: true });
    tx.fillStyle = '#000';
    tx.fillRect(0, 0, 640, 360);
    const card = ov.normalizeOverlays([{ type: 'title', start: 0, end: 2, title: 'Chapter 1', subtitle: 'Setup', bg: '#ff0000', bg2: '#ff0000', color: '#ffffff' }], 5)[0];
    ov.drawTitleCards(tx, [{ o: card, alpha: 1 }], 640, 360);
    const d = tx.getImageData(0, 0, 640, 360).data;
    let white = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240) white++;
    const corner = Array.from(tx.getImageData(5, 5, 1, 1).data.slice(0, 3));
    const fadeIn = ov.overlaysAt([card], 0.1)[0].alpha;
    return { corner, white, fadeIn: Math.round(fadeIn * 100) / 100, ok: corner[0] > 240 && corner[1] < 20 && white > 500 && fadeIn > 0 && fadeIn < 1 };
  })();
  const overlays = { titleCheck, cropCheck, cameraLayout, blurVarianceBefore: Math.round(before), blurVarianceAfter: Math.round(after), textPixels, cleaned: cleaned.length === 1 && cleaned[0].end === 3 && cleaned[0].color === '#FF3B5C' };
  s.store.update((d) => {
    d.overlays = [
      { ...ov.createOverlay('text', 0.2, s.project.media.duration), text: 'Selftest' },
      ov.createOverlay('blur', 0.2, s.project.media.duration),
      ov.createOverlay('arrow', 0.2, s.project.media.duration),
      ov.createOverlay('box', 0.2, s.project.media.duration),
      { ...ov.createOverlay('camera', 0.4, s.project.media.duration), mode: 'fullscreen' },
      { ...ov.createOverlay('title', s.project.media.duration * 0.7, s.project.media.duration), title: 'Thanks for watching', subtitle: 'Made in the Castora self-test' },
    ];
  });
  const audioFile = await cap.extractAudio(window.api, s.project);
  await s.store.flush();
  // P3-08 measurement: main-thread blocking (long tasks) during a 1080p export
  const longTasks = [];
  const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => longTasks.push(Math.round(e.duration))));
  po.observe({ entryTypes: ['longtask'] });
  const exT0 = performance.now();
  const res = await window.__castoraSelftestExport();
  const exportMs = Math.round(performance.now() - exT0);
  po.disconnect();
  // P2-16a: separate mic track -> windows read sample-aligned, and the mix math is exact
  const am = await import('./js/audio-mix.js');
  const micSrc = await am.openAudio(s.project.urls.mic);
  const micMix = { hasMicUrl: Boolean(s.project.urls.mic), micTrack: Boolean(micSrc) };
  if (micSrc) {
    const whole = await am.readPcm(micSrc, 0, 2, 48000, 1);
    const a = await am.readPcm(micSrc, 0, 1, 48000, 1);
    const b = await am.readPcm(micSrc, 1, 2, 48000, 1);
    let maxDiff = 0;
    for (let i = 0; i < whole[0].length; i++) maxDiff = Math.max(maxDiff, Math.abs(whole[0][i] - (i < a[0].length ? a[0][i] : b[0][i - a[0].length])));
    const head = whole[0].subarray(0, 24000);
    Object.assign(micMix, { frames: whole[0].length, split: a[0].length + b[0].length, maxDiff, rmsFirstHalfSec: Math.sqrt(head.reduce((n, v) => n + v * v, 0) / head.length) });
  }
  const mixed = am.mixInto([new Float32Array(4), new Float32Array(4)], [Float32Array.of(1, 1, 1, 1)], 0.5, [Float32Array.of(0, 1, 2, 3)], 2);
  micMix.math = Array.from(mixed[1]).join(',') === '0.5,2.5,4.5,6.5';
  const gains = am.mixGains({ volume: 0.5, micVolume: 2, systemVolume: 0 });
  micMix.gains = gains.mic === 1 && gains.system === 0;
  // P4-06b: pieces end in the quietest 100 ms (a silent gap at 2.3-2.5 s inside loud noise)
  const la = await import('./js/local-asr.js');
  const noisy = new Float32Array(16000 * 3).map((_, i) => (i >= 36800 && i < 40000 ? 0 : Math.sin(i * 0.37) * 0.5));
  const cutAt = la.quietestCut(noisy, 16000, noisy.length) / 16000;
  micMix.quietCut = cutAt;
  micMix.ok = cutAt >= 2.3 && cutAt <= 2.5 && micMix.hasMicUrl && micMix.micTrack && micMix.frames === 96000 && micMix.split === 96000 && micMix.maxDiff < 1e-6 && micMix.math && micMix.gains;
  window.__micMix = micMix;
  window.__longTasks = { exportMs, count: longTasks.length, max: Math.max(0, ...longTasks), total: longTasks.reduce((a, b) => a + b, 0) };
  // second export: synthetic 1 s webcam track with background blur (camera-fx in the export path)
  const mb = await import('../vendor/mediabunny.mjs');
  const camCanvas = new OffscreenCanvas(320, 180);
  const cg = camCanvas.getContext('2d');
  const target = new mb.BufferTarget();
  const camOut = new mb.Output({ format: new mb.Mp4OutputFormat(), target });
  const camSrc = new mb.CanvasSource(camCanvas, { codec: 'avc', bitrate: 1e6 });
  camOut.addVideoTrack(camSrc, { frameRate: 30 });
  await camOut.start();
  for (let i = 0; i < 30; i++) {
    cg.fillStyle = i % 2 ? '#f59e0b' : '#334155';
    cg.fillRect(0, 0, 320, 180);
    await camSrc.add(i / 30, 1 / 30);
  }
  camSrc.close();
  await camOut.finalize();
  const camUrl = await window.api.project.writeFile(s.project.id, 'selftest-camera.mp4', new Uint8Array(target.buffer));
  const ex = await import('./js/export.js');
  const camEdits = structuredClone(s.store.get());
  camEdits.clips = [{ id: 'c', start: 0, end: 1 }];
  camEdits.audio = { volume: 1, enhance: false };
  camEdits.style.camera = { ...camEdits.style.camera, visible: true, background: 'blur' };
  const camRes = await ex.runExport({
    api: window.api, project: { ...s.project, urls: { ...s.project.urls, camera: camUrl } }, edits: camEdits, cursor: s.cursor, bgImage: null,
    options: { format: 'mp4', resolution: 720, fps: 30, quality: 'medium' }, onProgress() {}, signal: new AbortController().signal,
  });
  // P3-09: WebM (VP9) and, where the machine has an encoder, MP4 with HEVC
  const fmtEdits = structuredClone(s.store.get());
  fmtEdits.clips = [{ id: 'f', start: 0, end: 1 }];
  fmtEdits.overlays = [];
  const support = await ex.codecSupport(1280, 720);
  const quickExport = (options) => ex.runExport({ api: window.api, project: s.project, edits: fmtEdits, cursor: s.cursor, bgImage: null, options: { resolution: 720, fps: 30, quality: 'medium', ...options }, onProgress() {}, signal: new AbortController().signal });
  const webm = support.vp9 ? await quickExport({ format: 'webm' }) : null;
  const hevc = support.hevc ? await quickExport({ format: 'mp4', codec: 'hevc' }) : null;
  const formats = { support, webm: webm && { path: webm.path, size: webm.size, codec: webm.codec }, hevc: hevc && { path: hevc.path, size: hevc.size, codec: hevc.codec } };
  return { formats, res, camRes: { path: camRes.path, size: camRes.size }, clips: s.store.get().clips.length, srt, audioFile, denoise, cameraFx, speed, overlays, longTasks: window.__longTasks, micMix: window.__micMix };
})()
`;

// P1-14: key events -> accelerators (with the rules), and suspending global shortcuts while recording one.
async function checkHotkeys(win) {
  const { globalShortcut } = require('electron');
  const accel = require('./settings').get().hotkeys.toggleRecording;
  const before = accel ? globalShortcut.isRegistered(accel) : false;
  const r = await win.webContents.executeJavaScript(`(async () => {
    const h = App.hotkeys;
    const k = (code, m = {}) => h.fromKeyEvent({ code, ctrlKey: !!m.c, altKey: !!m.a, shiftKey: !!m.s, metaKey: false });
    const out = {
      ctrlShiftR: k('KeyR', { c: 1, s: 1 }).accel,
      altF9: k('F9', { a: 1 }).accel,
      bareF8: k('F8').accel,
      plainLetterRejected: Boolean(k('KeyR').error),
      shiftLetterRejected: Boolean(k('KeyR', { s: 1 }).error),
      reservedRejected: Boolean(k('KeyC', { c: 1 }).error),
      modifierPending: k('ControlLeft', { c: 1 }).pending === true,
      conflict: Boolean(h.conflict({ toggleRecording: 'Alt+F9', togglePause: 'Alt+F10' }, 'togglePause', 'Alt+F9')),
      display: h.display('CommandOrControl+Shift+R'),
    };
    await window.api.settings.suspendHotkeys(true);
    return out;
  })()`, true);
  r.suspended = accel ? !globalShortcut.isRegistered(accel) : true;
  await win.webContents.executeJavaScript('window.api.settings.suspendHotkeys(false)', true);
  r.restored = accel ? globalShortcut.isRegistered(accel) === before : true;
  r.ok = r.ctrlShiftR === 'CommandOrControl+Shift+R' && r.altF9 === 'Alt+F9' && r.bareF8 === 'F8' && r.plainLetterRejected && r.shiftLetterRejected &&
    r.reservedRejected && r.modifierPending && r.conflict && r.display === 'Ctrl + Shift + R' && r.suspended && r.restored;
  return r;
}

// P1-15: window recordings track the window's on-screen bounds (PowerShell helper) and the cursor
// model maps samples against the bounds active at their time.
async function checkWindowTracker(mainWindow) {
  const { WindowTracker, hwndFromSourceId } = require('./recording/windowTracker');
  const r = { parsed: hwndFromSourceId('window:197642:0') === '197642' && hwndFromSourceId('screen:0:0') === null };
  const win = new BrowserWindow({ x: 160, y: 140, width: 420, height: 260, frame: false, show: false, skipTaskbar: true, focusable: false, webPreferences: { sandbox: true, contextIsolation: true } });
  win.showInactive();
  const buf = win.getNativeWindowHandle();
  const hwnd = String(buf.length >= 8 ? buf.readBigUInt64LE(0) : buf.readUInt32LE(0));
  const t0 = Date.now();
  const clock = { paused: false, elapsed: () => Date.now() - t0 };
  // P1-15a: with a pre-started helper, tracking must begin almost at once (no ~1 s blind spot)
  require('./recording/windowTracker').prewarm();
  await new Promise((res) => setTimeout(res, 2500));
  const tracker = new WindowTracker(hwnd);
  const tReady = Date.now();
  tracker.prepare();
  r.ready = await tracker.ready;
  r.readyMs = Date.now() - tReady;
  tracker.start(clock);
  const until = async (pred, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end && !pred()) await new Promise((res) => setTimeout(res, 50));
    return pred();
  };
  const near = (s, b) => s && Math.abs(s.x - b.x) <= 2 && Math.abs(s.y - b.y) <= 2 && Math.abs(s.w - b.width) <= 2 && Math.abs(s.h - b.height) <= 2;
  const b1 = win.getBounds();
  r.first = await until(() => near(tracker.samples[0], b1), 3000);
  win.setBounds({ x: 300, y: 220, width: 500, height: 300 });
  const b2 = win.getBounds();
  r.moved = await until(() => near(tracker.samples[tracker.samples.length - 1], b2), 3000);
  const samples = tracker.stop();
  win.destroy();
  r.samples = samples.length;
  r.firstAtZero = samples.length > 0 && samples[0].t === 0;
  // pure mapping: a cursor at the window centre stays at 0.5,0.5 across the move
  r.mapping = await mainWindow.webContents.executeJavaScript(`import('./editor/js/cursor-model.js').then(({ CursorModel }) => {
    const wb = [{ t: 0, x: 100, y: 100, w: 400, h: 200 }, { t: 1000, x: 500, y: 300, w: 800, h: 400 }];
    const project = { source: { type: 'window' }, media: { duration: 2 }, cursor: { windowBounds: wb, samples: [{ t: 0, x: 300, y: 200 }, { t: 1000, x: 900, y: 500 }], clicks: [{ t: 1500, x: 500, y: 300, button: 'left' }] } };
    const m = new CursorModel(project);
    const a = m.rawAt(0.5), b = m.rawAt(1.5), c = m.clicks[0];
    const legacy = new CursorModel({ source: { type: 'window' }, media: { duration: 2 }, cursor: { samples: [{ t: 0, x: 1, y: 1 }] } });
    return { available: m.available, a, b, click: c && [c.nx, c.ny], legacyOff: legacy.available === false };
  })`, true);
  const mp = r.mapping;
  r.mappingOk = mp.available && mp.a.x === 0.5 && mp.a.y === 0.5 && mp.b.x === 0.5 && mp.b.y === 0.5 && mp.click[0] === 0 && mp.click[1] === 0 && mp.legacyOff;
  r.ok = r.parsed && r.ready && r.readyMs < 400 && r.first && r.moved && r.firstAtZero && r.mappingOk;
  return r;
}

// P1-15a: record a real window (title bar, magenta client area), resize it mid-recording, then find
// where its content sits in the video and check the cursor model maps window bounds to the same place.
const WINDOW_REC_START = (sourceId) => `
(async () => {
  const sources = await window.api.capture.listSources();
  const src = sources.find((s) => s.id.startsWith(${JSON.stringify(sourceId)}));
  if (!src) throw new Error('test window not in the source list: ' + sources.filter((s) => s.type === 'window').map((s) => s.id + ' ' + s.name).join(' | '));
  const rec = new App.Recorder(window.api);
  await rec.start({ source: { id: src.id, name: src.name, type: src.type, displayId: null }, region: null, systemAudio: false, mic: false, micDeviceId: null, camera: false, cameraDeviceId: null, fps: 30, videoBitsPerSecond: 4000000 });
  window.__wrec = rec;
  return true;
})()`;

const WINDOW_REC_STOP = `
(async () => {
  const manifest = await window.__wrec.stop();
  window.__wrec = null;
  const { postprocess } = await import('./shared/postprocess.mjs');
  const project = await postprocess(window.api, manifest.id);
  const mb = await import('./vendor/mediabunny.mjs');
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.UrlSource(project.urls.screen) });
  const track = await input.getPrimaryVideoTrack();
  const sink = new mb.VideoSampleSink(track);
  const first = await track.getFirstTimestamp();
  const dur = await input.computeDuration();
  const frameAt = async (t) => {
    const sample = await sink.getSample(t);
    const w = sample.displayWidth, h = sample.displayHeight;
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d', { willReadFrequently: true });
    sample.draw(g, 0, 0, w, h);
    sample.close();
    const d = g.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i] > 200 && d[i + 1] < 80 && d[i + 2] > 200) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    return { t, w, h, magenta: x1 < 0 ? null : { x0, y0, x1, y1 } };
  };
  const frames = [await frameAt(first + 0.4), await frameAt(dur - 0.3)];
  // render the post-resize frame through the real compositor (first-frame size, letterboxed) and map
  // the window's client top-left through the cursor model: both must land on the content's corner
  const { Compositor } = await import('./editor/js/compositor.js');
  const { sceneAt } = await import('./editor/js/scene.js');
  const { defaultEdits } = await import('./editor/js/defaults.js');
  const { CursorModel, sourceBoundsFor } = await import('./editor/js/cursor-model.js');
  const late = await sink.getSample(dur - 0.3);
  const lateCanvas = new OffscreenCanvas(late.displayWidth, late.displayHeight);
  late.draw(lateCanvas.getContext('2d'), 0, 0, late.displayWidth, late.displayHeight);
  late.close();
  const edits = defaultEdits(dur);
  const cursor = new CursorModel(project);
  const W = 1280, H = 720;
  const out = new OffscreenCanvas(W, H);
  const og = out.getContext('2d', { willReadFrequently: true });
  const comp = new Compositor();
  const sw = project.media.width, sh = project.media.height;
  comp.render(og, W, H, { style: edits.style, scene: { ...sceneAt(dur - 0.3, edits, cursor), overlays: [], caption: null }, screen: { src: lateCanvas, w: sw, h: sh }, camera: null, watermark: false });
  const frame = comp.frameRect(W, H, edits.style, sw, sh, { x: 0, y: 0, w: 1, h: 1 });
  const d = og.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (d[i] > 230 && d[i + 1] < 40 && d[i + 2] > 230) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const wb = project.cursor.windowBounds;
  const lastB = wb[wb.length - 1];
  const b = sourceBoundsFor(project)(lastB.t + 1);
  const nx = (lastB.x - b.x) / b.width, ny = (lastB.y - b.y) / b.height;
  const mapped = { x: frame.x + nx * frame.w, y: frame.y + ny * frame.h, x2: frame.x + ((lastB.x + lastB.w - b.x) / b.width) * frame.w, y2: frame.y + ((lastB.y + lastB.h - b.y) / b.height) * frame.h };
  const composite = { frame, magenta: x1 < 0 ? null : { x0, y0, x1, y1 }, mapped, cursorAvailable: cursor.available };
  return { id: manifest.id, frames, media: project.media, cursor: project.cursor, composite };
})()`;

async function checkWindowRecording(mainWindow) {
  const win = new BrowserWindow({ x: 200, y: 160, width: 640, height: 400, title: 'Castora selftest window', backgroundColor: '#ff00ff', show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  win.showInactive();
  await new Promise((r) => setTimeout(r, 500));
  const buf = win.getNativeWindowHandle();
  const hwnd = String(buf.length >= 8 ? buf.readBigUInt64LE(0) : buf.readUInt32LE(0));
  const r = {};
  try {
    r.content0 = win.getContentBounds();
    await mainWindow.webContents.executeJavaScript(WINDOW_REC_START(`window:${hwnd}:`), true);
    await new Promise((res) => setTimeout(res, 1500));
    win.setBounds({ x: 260, y: 200, width: 900, height: 380 }); // wider aspect + moved
    r.content1 = win.getContentBounds();
    await new Promise((res) => setTimeout(res, 1500));
    const out = await mainWindow.webContents.executeJavaScript(WINDOW_REC_STOP, true);
    r.projectId = out.id;
    r.frames = out.frames;
    r.windowBounds = out.cursor && out.cursor.windowBounds;
    r.media = out.media;
    r.composite = out.composite;
  } finally {
    win.destroy();
  }
  const near = (b, c, tol = 2) => b && Math.abs(b.x - c.x) <= tol && Math.abs(b.y - c.y) <= tol && Math.abs(b.w - c.width) <= tol && Math.abs(b.h - c.height) <= tol;
  const wb = r.windowBounds || [];
  const [f0, f1] = r.frames || [];
  const aspect = (f) => f.w / f.h;
  r.checks = {
    // tracked from frame one, and it's the client area (what window capture records), not the outer frame
    clientTracked: near(wb[0], r.content0) && wb[0].t === 0 && near(wb[wb.length - 1], r.content1),
    videoIsClientArea: Boolean(f0 && Math.abs(aspect(f0) - r.content0.width / r.content0.height) < 0.03 && f0.magenta && f0.magenta.y0 <= 1),
    resizeChangesFrame: Boolean(f1 && Math.abs(aspect(f1) - r.content1.width / r.content1.height) < 0.03),
  };
  const cp = r.composite;
  // the late (wider) frame is letterboxed: top/bottom bars, full width; mapping of the client rect matches it
  r.checks.letterboxed = Boolean(cp && cp.magenta && cp.magenta.y0 > cp.frame.y + 10 && Math.abs(cp.magenta.x0 - cp.frame.x) <= 3);
  r.checks.cursorMatchesContent = Boolean(cp && cp.magenta && cp.cursorAvailable !== undefined && Math.abs(cp.mapped.x - cp.magenta.x0) <= 4 && Math.abs(cp.mapped.y - cp.magenta.y0) <= 4 && Math.abs(cp.mapped.x2 - cp.magenta.x1) <= 4 && Math.abs(cp.mapped.y2 - cp.magenta.y1) <= 4);
  r.ok = Object.values(r.checks).every(Boolean);
  if (r.projectId) fs.rmSync(path.join(require('./settings').getOutputDir(), r.projectId), { recursive: true, force: true });
  return r;
}

// P4-06: on-device captions through the editor's real code (worker + model over castora-media://models).
// Runs when the model is installed (`npm run selftest:asr` downloads it first); skipped otherwise.
async function checkLocalAsr(editor, dir) {
  const lm = require('./ai/localModel');
  if (!lm.status().installed) return { skipped: true, ok: true };
  // test fixtures aren't packaged: the packaged self-test (run from the repo folder) uses the working copy
  const fixture = [path.join(__dirname, '../../test/fixtures/speech.wav'), path.join(process.cwd(), 'test/fixtures/speech.wav')].find((f) => fs.existsSync(f));
  if (!fixture) return { skipped: 'no fixture', ok: true };
  fs.copyFileSync(fixture, path.join(dir, 'speech.wav'));
  const id = path.basename(dir);
  const url = `castora-media://project/${encodeURIComponent(id)}/speech.wav`;
  const t0 = Date.now();
  const res = await editor.webContents.executeJavaScript(
    `import('./js/local-asr.js').then(async (m) => {
      const r = await m.transcribeLocal({ urls: { screen: ${JSON.stringify(url)} }, media: { duration: 9.73 } }, { modelId: ${JSON.stringify(lm.MODEL.id)}, language: 'en' });
      const saved = await window.api.ai.saveTranscript(${JSON.stringify(id)}, r);
      // P4-06a: cancelling mid-run rejects with AbortError and stops the worker
      const ctl = new AbortController();
      setTimeout(() => ctl.abort(), 300);
      const cancel = await m.transcribeLocal({ urls: { screen: ${JSON.stringify(url)} }, media: { duration: 9.73 } }, { modelId: ${JSON.stringify(lm.MODEL.id)}, signal: ctl.signal }).then(() => 'finished', (e) => e.name);
      // multi-piece path: ~4 s pieces cut at pauses must still give the whole text in order
      const multi = await m.transcribeLocal({ urls: { screen: ${JSON.stringify(url)} }, media: { duration: 9.73 } }, { modelId: ${JSON.stringify(lm.MODEL.id)}, pieceSeconds: 4 });
      return { ...saved, cancel, multi: multi.words };
    })`,
    true
  );
  fs.rmSync(path.join(dir, 'speech.wav'), { force: true });
  const text = res.words.map((w) => w.text.toLowerCase().replace(/[^a-z]/g, '')).join(' ');
  const r = {
    ms: Date.now() - t0,
    words: res.words.length,
    keywords: ['welcome', 'demo', 'record', 'button', 'screen', 'talking'].filter((k) => text.includes(k)).length,
    monotonic: res.words.every((w, i) => w.end >= w.start && (i === 0 || w.start >= res.words[i - 1].start - 1e-6)),
    lastWordEnd: res.words.length ? res.words[res.words.length - 1].end : 0,
    provider: res.provider,
    saved: fs.existsSync(path.join(dir, 'transcript.json')),
    cancel: res.cancel,
  };
  const mt = res.multi.map((w) => w.text.toLowerCase().replace(/[^a-z]/g, '')).join(' ');
  r.multiPiece = {
    words: res.multi.length,
    keywords: ['welcome', 'demo', 'record', 'button', 'screen', 'talking'].filter((k) => mt.includes(k)).length,
    monotonic: res.multi.every((w, i) => i === 0 || w.start >= res.multi[i - 1].start - 1e-6),
  };
  r.ok = r.words >= 20 && r.keywords >= 5 && r.monotonic && r.lastWordEnd <= 10.5 && r.provider === 'local' && r.saved && r.cancel === 'AbortError' && r.multiPiece.keywords >= 5 && r.multiPiece.monotonic;
  return r;
}

// P1-16: disk/length guard decisions, and the free-space probe works on the recordings drive.
function checkGuard() {
  const g = require('./recording/guard');
  const GB = 1024 ** 3;
  const free = g.freeBytes(require('./settings').getOutputDir());
  const r = {
    freeGb: free === null ? null : Math.round(free / GB),
    lowDiskStops: Boolean(g.reasonToStop({ free: 100 * 1024 ** 2, elapsedMs: 1000, state: 'recording', maxMin: 0 })),
    plentyContinues: g.reasonToStop({ free: 50 * GB, elapsedMs: 3600000, state: 'recording', maxMin: 0 }) === null,
    capStops: Boolean(g.reasonToStop({ free: 50 * GB, elapsedMs: 10 * 60000, state: 'recording', maxMin: 10 })),
    capWaitsWhilePaused: g.reasonToStop({ free: 50 * GB, elapsedMs: 10 * 60000, state: 'paused', maxMin: 10 }) === null,
    underCap: g.reasonToStop({ free: 50 * GB, elapsedMs: 9 * 60000, state: 'recording', maxMin: 10 }) === null,
  };
  r.ok = free !== null && free > 0 && r.lowDiskStops && r.plentyContinues && r.capStops && r.capWaitsWhilePaused && r.underCap;
  return r;
}

// Quick export never overwrites: "<name>.mp4" -> "<name> (2).mp4" -> "<name> (3).mp4".
function checkUniqueNames() {
  const { uniquePath } = require('./exporter');
  const tmp = fs.mkdtempSync(path.join(app.getPath('temp'), 'castora-selftest-names-'));
  const a = uniquePath(tmp, 'Demo', 'mp4');
  fs.writeFileSync(a, '');
  const b = uniquePath(tmp, 'Demo', 'mp4');
  fs.writeFileSync(b, '');
  const c = uniquePath(tmp, 'Demo', 'mp4');
  fs.rmSync(tmp, { recursive: true, force: true });
  return [a, b, c].map((p) => path.basename(p)).join(' | ') === 'Demo.mp4 | Demo (2).mp4 | Demo (3).mp4';
}

// Offline license keys: sign with a throwaway key pair, check verify/tamper/expiry, and that the
// app's status/activate path works with its shipped public key (garbage keys are rejected).
function checkLicense() {
  const crypto = require('crypto');
  const lk = require('./license/licenseKey');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const key = lk.issue({ lid: 't', name: 'Selftest', plan: 'pro', iat: '2026-01-01', exp: '2030-01-01' }, priv);
  const good = lk.verify(`  ${key.slice(0, 20)}
${key.slice(20)} `, pub); // pasted with line break + spaces
  const body = key.split('.')[0];
  const forged = lk.verify(`${body.slice(0, -2)}${body.slice(-2) === 'AA' ? 'BB' : 'AA'}.${key.split('.')[1]}`, pub);
  const otherPub = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  const r = {
    verifies: good.ok && good.payload.name === 'Selftest',
    forgedRejected: !forged.ok,
    wrongKeyRejected: !lk.verify(key, otherPub).ok,
    expiry: lk.isExpired({ exp: '2020-01-01' }, Date.now()) && !lk.isExpired({ exp: null }, Date.now()),
    appRejectsForeignKey: require('./license').activate(key).ok === false, // signed by a key the app doesn't trust
    status: require('./license').status().state,
  };
  r.ok = r.verifies && r.forgedRejected && r.wrongKeyRejected && r.expiry && r.appRejectsForeignKey && ['trial', 'trial-ended', 'licensed', 'expired'].includes(r.status);
  return r;
}

function waitLoad(win) {
  return new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));
}

async function run(mainWindow, ctx) {
  const report = { ok: false, checks: {} };
  let dir = null;
  let exportPath = null;
  let recoveryDir = null;
  try {
    await waitLoad(mainWindow);
    // Area selection: open the real overlay, "drag" via its API, get the normalized rect back.
    const picking = mainWindow.webContents.executeJavaScript(
      "window.api.capture.listSources().then((s) => window.api.capture.selectRegion(s.find((x) => x.type === 'screen').displayId))",
      true
    );
    let overlay = null;
    for (let i = 0; i < 100 && !overlay; i++) {
      await new Promise((r) => setTimeout(r, 100));
      overlay = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('region.html'));
    }
    if (!overlay) throw new Error('area overlay did not open');
    await waitLoad(overlay);
    // not awaited: confirming closes the overlay, so its page can't send the script result back
    overlay.webContents.executeJavaScript('window.api.region.done({ x: 0.1, y: 0.2, w: 0.5, h: 0.4 })', true).catch(() => {});
    const region = await picking;
    // Crash simulation: mid-recording, snapshot the half-written WebM + pending file into a new
    // folder (exactly what a crash leaves behind), cut a few KB off the end, recover it later.
    const outputDir = require('./settings').getOutputDir();
    recoveryDir = path.join(outputDir, `selftest-recovery-${Date.now()}`);
    // Hook the session's finish(): at that moment every chunk is on disk but project.json is not.
    let indicatorSeen = null;
    const snapshot = setInterval(() => {
      const sess = ctx.recording.session;
      if (!sess) return;
      clearInterval(snapshot);
      const finish = sess.finish.bind(sess);
      sess.finish = async () => {
        indicatorSeen = { now: require('./recordingIndicator').current(), want: require('./recordingIndicator').boundsFor(sess.meta.source, sess.meta.region) };
        await Promise.all(Object.values(sess.streams).map((st) => new Promise((r) => (st.writableNeedDrain ? st.once('drain', r) : r()))));
        fs.mkdirSync(recoveryDir, { recursive: true });
        fs.copyFileSync(path.join(sess.dir, 'recording.json'), path.join(recoveryDir, 'recording.json'));
        const webm = fs.readFileSync(path.join(sess.dir, 'screen.webm'));
        fs.writeFileSync(path.join(recoveryDir, 'screen.webm'), webm.subarray(0, Math.max(0, webm.length - 3000)));
        return finish();
      };
    }, 20);
    const { manifest, project } = await mainWindow.webContents.executeJavaScript(RECORD(region), true);
    clearInterval(snapshot);
    dir = path.join(require('./settings').getOutputDir(), manifest.id);
    const cursor = JSON.parse(fs.readFileSync(path.join(dir, 'cursor.json'), 'utf8'));
    const c = report.checks;
    // P1-17: the border window existed around the picked area while recording, and is gone after
    const ib = indicatorSeen && indicatorSeen.now && indicatorSeen.now.bounds;
    c.indicator = { bounds: ib, want: indicatorSeen && indicatorSeen.want, hiddenAfter: require('./recordingIndicator').current() === null };
    c.indicator.ok = Boolean(ib && c.indicator.want && Math.abs(ib.width - c.indicator.want.width) <= 2 && Math.abs(ib.x - c.indicator.want.x) <= 2 && c.indicator.hiddenAfter);
    c.durationMs = manifest.durationMs;
    c.durationExcludesPause = manifest.durationMs > 2500 && manifest.durationMs < 3600;
    c.devices = {
      warnings: manifest.__warnings,
      mic: manifest.audio && manifest.audio.mic,
      camera: manifest.camera,
      cameraFile: fs.existsSync(path.join(dir, 'camera.mp4')) || fs.existsSync(path.join(dir, 'camera.webm')),
    };
    c.devices.ok = c.devices.warnings.length === 2 && c.devices.mic === true && c.devices.camera === true && c.devices.cameraFile;
    c.recordMime = manifest.mimeTypes.screen;
    c.systemAudio = manifest.audio.system;
    c.cursorSamples = cursor.samples.length;
    c.clicksArray = Array.isArray(cursor.clicks);
    c.region = { picked: region, saved: manifest.region };
    c.processed = project.processed === true;
    c.remuxedToMp4 = project.files.screen === 'screen.mp4' && fs.existsSync(path.join(dir, 'screen.mp4'));
    c.rawWebmRemoved = !fs.existsSync(path.join(dir, 'screen.webm'));
    c.media = project.media;
    c.thumbnail = Boolean(project.thumbnail) && fs.existsSync(path.join(dir, 'thumbnail.jpg'));

    const editor = ctx.openEditor(manifest.id);
    await waitLoad(editor);
    const { formats, res, camRes, clips, srt, audioFile, denoise, cameraFx, speed, overlays, longTasks, micMix } = await editor.webContents.executeJavaScript(EDIT_AND_EXPORT, true);
    const audioPath = path.join(dir, audioFile);
    c.captions = {
      srtCues: (srt.match(/-->/g) || []).length,
      audioForTranscriptionBytes: fs.existsSync(audioPath) ? fs.statSync(audioPath).size : 0,
      // Opus compresses silence to almost nothing, so check the container header rather than the size.
      audioIsOgg: fs.existsSync(audioPath) && fs.readFileSync(audioPath).subarray(0, 4).toString('ascii') === 'OggS',
    };
    c.denoise = { ...denoise, reductionDb: Math.round(20 * Math.log10(denoise.inRms / Math.max(denoise.outRms, 1e-9))) };
    c.cameraFx = { ...cameraFx, exportBytes: camRes.size };
    c.speed = { ...speed, ok: speed.env.ok && speed.durationOk && speed.roundTrip && speed.fast.frames === 24000 && speed.slow.frames === 96000 && Math.abs(speed.fast.hz - 440) <= 6 && Math.abs(speed.slow.hz - 440) <= 6 };
    c.overlays = { ...overlays, ok: overlays.blurVarianceBefore > 10000 && overlays.blurVarianceAfter < 200 && overlays.textPixels > 50 && overlays.cleaned && overlays.cameraLayout.ok && overlays.cropCheck.ok && overlays.titleCheck.ok };
    c.exportMainThread = longTasks; // informational (P3-08)
    c.micMix = { ...micMix, file: project.files.mic, remuxed: project.files.mic === 'mic.mp4' && fs.existsSync(path.join(dir, 'mic.mp4')) && !fs.existsSync(path.join(dir, 'mic.webm')) };
    c.micMix.ok = c.micMix.ok && c.micMix.remuxed;
    c.formats = { support: formats.support };
    for (const k of ['webm', 'hevc']) {
      const f = formats[k];
      if (!f) continue;
      const buf = fs.readFileSync(f.path);
      c.formats[k] = { bytes: f.size, codec: f.codec, header: k === 'webm' ? buf.subarray(0, 4).toString('hex') : buf.subarray(4, 8).toString('ascii'), hevcBox: k === 'hevc' ? buf.includes('hvc1') || buf.includes('hev1') : undefined };
      fs.rmSync(f.path, { force: true });
    }
    c.formats.ok = Boolean(c.formats.webm && c.formats.webm.header === '1a45dfa3' && c.formats.webm.bytes > 5000) && (!formats.support.hevc || Boolean(c.formats.hevc && c.formats.hevc.header === 'ftyp' && c.formats.hevc.hevcBox));
    c.guard = checkGuard();
    c.windowTracker = await checkWindowTracker(mainWindow);
    c.windowRecording = await checkWindowRecording(mainWindow);
    c.hotkeys = await checkHotkeys(mainWindow);
    c.license = checkLicense();
    c.quickExportNames = checkUniqueNames();
    fs.rmSync(camRes.path, { force: true });
    exportPath = res.path;
    const head = fs.readFileSync(res.path).subarray(4, 8).toString('ascii');
    c.export = { bytes: res.size, width: res.width, height: res.height, clips, mp4Header: head };
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
    c.editsSaved = Boolean(saved.edits && saved.edits.clips.length === 2 && saved.edits.clips[1].speed === 2 && saved.edits.clips[0].volume === 0.5 && saved.edits.audio.fadeIn === 0.3 && saved.edits.zooms.length === 1 && saved.edits.overlays && saved.edits.overlays.length === 6 && saved.edits.audio && saved.edits.audio.enhance === true);
    c.region.cropApplied = Boolean(saved.edits && saved.edits.crop && Math.abs(saved.edits.crop.w - 0.5) < 1e-9 && Math.abs(saved.edits.crop.y - 0.2) < 1e-9);
    c.localAsr = await checkLocalAsr(editor, dir);
    editor.destroy();

    // crash recovery: the snapshot folder must come back as a playable, processed project
    const recovered = require('./recording/recovery').scan(path.dirname(dir));
    const recId = path.basename(recoveryDir);
    c.recovery = { found: recovered.includes(recId), snapshotBytes: fs.existsSync(path.join(recoveryDir, 'screen.webm')) ? fs.statSync(path.join(recoveryDir, 'screen.webm')).size : 0 };
    if (c.recovery.found) {
      const rp = await mainWindow.webContents.executeJavaScript(`import('./shared/postprocess.mjs').then((m) => m.postprocess(window.api, ${JSON.stringify(recId)}))`, true);
      Object.assign(c.recovery, { processed: rp.processed, duration: rp.media && rp.media.duration, recoveredFlag: rp.recovered === true });
    }

    report.dir = dir;
    report.ok =
      c.durationExcludesPause && c.processed && c.remuxedToMp4 && c.rawWebmRemoved && c.thumbnail &&
      c.editsSaved && c.formats.ok && c.devices.ok && c.hotkeys.ok && c.speed.ok && c.guard.ok && c.windowTracker.ok && c.windowRecording.ok && c.micMix.ok && c.localAsr.ok && c.indicator.ok && c.overlays.ok && c.region.cropApplied && manifest.region && manifest.region.h === 0.4 && c.recovery.processed && c.recovery.duration > 0.5 && c.denoise.reductionDb >= 15 && cameraFx.w === 640 && camRes.size > 10_000 && cameraFx.network === 'blocked' && cameraFx.watermarkDiff > 10000 && c.license.ok && c.quickExportNames && cameraFx.center[0] > 200 && cameraFx.center[1] < 60 && cameraFx.worker.center[0] > 200 && cameraFx.worker.center[1] < 60 && c.denoise.frames === 96000 && head === 'ftyp' && c.captions.srtCues >= 1 && c.captions.audioIsOgg && res.size > 10_000 && res.width === 1280 && res.height === 720;
  } catch (err) {
    report.error = String(err && err.stack ? err.stack : err);
  }
  if (!process.argv.includes('--keep')) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    if (exportPath) fs.rmSync(exportPath, { force: true });
    if (recoveryDir) fs.rmSync(recoveryDir, { recursive: true, force: true });
  } else {
    report.exportPath = exportPath;
  }
  console.log('SELFTEST ' + JSON.stringify(report, null, 2));
  app.exit(report.ok ? 0 : 1);
}

// `npm run selftest:ai`: transcribes test/fixtures/speech.wav (generated speech with known text,
// including the fillers "um" and "uh") through the real main-process provider code.
// Needs GEMINI_API_KEY or OPENAI_API_KEY; prints SELFTEST_AI {json}; exit 0 = pass.
async function runAi() {
  const ai = require('./ai');
  const settings = require('./settings');
  const report = { ok: false, checks: {} };
  const id = `selftest-ai-${Date.now()}`;
  const dir = path.join(settings.getOutputDir(), id);
  try {
    const st = ai.status();
    report.provider = st.provider;
    if (!st.transcription) throw new Error('No AI key configured');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(__dirname, '../../test/fixtures/speech.wav'), path.join(dir, 'speech.wav'));
    const t0 = Date.now();
    const t = await ai.transcribe(id, 'speech.wav', { duration: 9.73 });
    const text = t.words.map((w) => w.text.toLowerCase().replace(/[^a-z]/g, '')).join(' ');
    const fillers = t.words.filter((w) => /^(u+m+|u+h+)[,.!?]*$/i.test(w.text.trim()));
    const monotonic = t.words.every((w, i) => w.end >= w.start && (i === 0 || w.start >= t.words[i - 1].start - 1e-6));
    Object.assign(report.checks, {
      ms: Date.now() - t0,
      words: t.words.length,
      keywords: ['welcome', 'demo', 'record', 'button', 'screen', 'talking'].filter((k) => text.includes(k)).length,
      fillers: fillers.length,
      monotonic,
      lastWordEnd: t.words.length ? t.words[t.words.length - 1].end : 0,
      transcriptSaved: fs.existsSync(path.join(dir, 'transcript.json')),
    });
    const c = report.checks;
    report.ok = c.words >= 20 && c.keywords >= 5 && c.fillers >= 1 && c.monotonic && c.lastWordEnd <= 10.5 && c.transcriptSaved;
  } catch (err) {
    report.error = String(err && err.message ? err.message : err);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('SELFTEST_AI ' + JSON.stringify(report, null, 2));
  app.exit(report.ok ? 0 : 1);
}

module.exports = { run, runAi };
