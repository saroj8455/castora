// Editor entry point: loads the project, wires store <-> preview <-> timeline <-> inspector <-> export.
import { postprocess } from '../../shared/postprocess.mjs';
import { defaultEdits, normalizeEdits, mergeStyle, uid } from './defaults.js';
import { createStore } from './store.js';
import { CursorModel } from './cursor-model.js';
import { Compositor } from './compositor.js';
import { sceneAt, outputSize } from './scene.js';
import { Player } from './player.js';
import { Timeline } from './timeline.js';
import { Inspector } from './inspector.js';
import { splitAt, removeClip, outputDuration, outputToSource, generateAutoZooms, normalizeZooms, zoomAt, clamp } from './timeline-model.js';
import { formatTime, toast } from './ui.js';
import { setupExport } from './export-ui.js';
import { CameraFx, WorkerMasker, wantsCameraFx } from './camera-fx.js';
import { createOverlay, textLayout } from './overlays.js';
import { CropTool } from './crop-tool.js';

const api = window.api;
const $ = (id) => document.getElementById(id);
const projectId = new URLSearchParams(location.search).get('id');

const state = {
  project: null,
  store: null,
  cursor: null,
  player: null,
  timeline: null,
  inspector: null,
  compositor: new Compositor(),
  bgImage: null,
  selection: null,
  ready: null,
};

function setLoading(text, fraction) {
  $('loading-text').textContent = text;
  if (fraction !== undefined) $('loading-bar').style.width = `${Math.round(fraction * 100)}%`;
}

function mediaUrl(file) {
  return state.project.urls.screen.replace(/[^/]+$/, encodeURIComponent(file));
}

async function loadBackgroundImage(file) {
  if (!file) {
    state.bgImage = null;
    return;
  }
  try {
    const blob = await (await fetch(mediaUrl(file))).blob();
    const bmp = await createImageBitmap(blob);
    bmp.__id = file;
    state.bgImage = bmp;
  } catch (err) {
    console.warn('[editor] background image failed', err);
    state.bgImage = null;
  }
}

// ---------------- preview ----------------
const canvas = $('preview');
const ctx = canvas.getContext('2d');
let drawQueued = false;

function fitCanvas() {
  const edits = state.store.get();
  const media = state.project.media;
  // crop mode shows the whole recording, so the canvas takes the recording's shape
  const { width, height } = state.crop && state.crop.active ? { width: media.width, height: media.height } : outputSize(edits.style, media, edits.crop, 1000);
  const wrap = $('preview-wrap');
  const availW = wrap.clientWidth - 36;
  const availH = wrap.clientHeight - 36;
  const s = Math.min(availW / width, availH / height);
  const cssW = Math.max(50, Math.floor(width * s));
  const cssH = Math.max(50, Math.floor(height * s));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  const pxW = Math.round(cssW * dpr);
  const pxH = Math.round(cssH * dpr);
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }
  requestDraw();
}

function draw() {
  drawQueued = false;
  const edits = state.store.get();
  const v = $('v-screen');
  const c = $('v-camera');
  const s = state.player.sourceTime;
  if (state.crop && state.crop.active) return state.crop.draw(ctx, v.readyState >= 2 ? v : null);
  const scene = sceneAt(s, edits, state.cursor);
  state.compositor.render(ctx, canvas.width, canvas.height, {
    style: edits.style,
    scene,
    captionStyle: edits.captions && edits.captions.style,
    bgImage: edits.style.background.type === 'image' ? state.bgImage : null,
    screen: { src: v.readyState >= 2 ? v : null, w: state.project.media.width || v.videoWidth, h: state.project.media.height || v.videoHeight }, // first-frame size (P1-15a)
    camera: state.player.hasCamera && c.readyState >= 2 ? previewCamera(c, edits.style.camera) : null,
    watermark: state.watermark,
  });
}

// Webcam frame for the compositor, with background blur/replace applied when enabled (camera-fx.js).
// Segmentation runs in a worker; until the first mask arrives the original frame is shown.
function previewCamera(c, cam) {
  const frame = { src: c, w: c.videoWidth, h: c.videoHeight };
  if (!wantsCameraFx(cam)) return frame;
  if (!state.camFx) {
    try {
      state.camFx = new CameraFx({ masker: new WorkerMasker(), onUpdate: requestDraw });
    } catch (err) {
      console.error(err);
      toast(`Webcam background effect unavailable: ${err.message}`, 'error');
      return frame;
    }
  }
  const src = state.camFx.process(c, c.videoWidth, c.videoHeight, cam, c.currentTime);
  return src ? { src, w: src.width, h: src.height } : frame;
}

function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(draw);
}

/** Mapping between canvas pixels and normalized screen-recording coords at the current frame. */
function previewMapping() {
  const edits = state.store.get();
  const media = state.project.media;
  const crop = edits.crop || { x: 0, y: 0, w: 1, h: 1 };
  const frame = state.compositor.frameRect(canvas.width, canvas.height, edits.style, media.width, media.height, crop);
  const { view } = sceneAt(state.player.sourceTime, edits, state.cursor);
  return {
    toCanvas: (p) => ({ x: frame.x + (((p.x - crop.x) / crop.w - view.x) / view.w) * frame.w, y: frame.y + (((p.y - crop.y) / crop.h - view.y) / view.h) * frame.h }),
    // canvas pixel delta -> normalized source delta
    scale: { x: (view.w * crop.w) / frame.w, y: (view.h * crop.h) / frame.h },
  };
}

function canvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: ((e.clientX - rect.left) / rect.width) * canvas.width, y: ((e.clientY - rect.top) / rect.height) * canvas.height, k: canvas.width / rect.width };
}

// Which part of overlay `o` is under canvas point p: 'move' | 'resize' | 'tip' | 'tail' | null.
function overlayHit(o, p, map) {
  if (o.type === 'camera' || o.type === 'title') return null; // time segments, nothing to drag on the preview
  const tol = 10 * p.k;
  if (o.type === 'text') {
    const L = textLayout(ctx, o, canvas.width, canvas.height);
    return p.x >= L.x && p.x <= L.x + L.w && p.y >= L.y && p.y <= L.y + L.h ? 'move' : null;
  }
  if (o.type === 'arrow') {
    const a = map.toCanvas({ x: o.x1, y: o.y1 });
    const b = map.toCanvas({ x: o.x2, y: o.y2 });
    if (Math.hypot(p.x - b.x, p.y - b.y) < tol * 1.5) return 'tip';
    if (Math.hypot(p.x - a.x, p.y - a.y) < tol * 1.5) return 'tail';
    const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
    const t = clamp(((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2, 0, 1);
    return Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y))) < tol ? 'move' : null;
  }
  const a = map.toCanvas({ x: o.x, y: o.y });
  const b = map.toCanvas({ x: o.x + o.w, y: o.y + o.h });
  if (Math.hypot(p.x - b.x, p.y - b.y) < tol * 1.5) return 'resize';
  return p.x >= a.x - tol && p.x <= b.x + tol && p.y >= a.y - tol && p.y <= b.y + tol ? 'move' : null;
}

// Drag overlays directly on the preview. Returns true when the pointer grabbed one.
function startOverlayDrag(e) {
  const edits = state.store.get();
  const s = state.player.sourceTime;
  const visible = (edits.overlays || []).filter((o) => s >= o.start && s <= o.end);
  if (!visible.length) return false;
  const p = canvasPoint(e);
  const map = previewMapping();
  const sel = state.selection && state.selection.type === 'overlay' ? visible.find((o) => o.id === state.selection.id) : null;
  // the selected overlay wins, then the topmost (last drawn) one
  let target = null;
  let part = null;
  for (const o of [sel, ...visible.slice().reverse()].filter(Boolean)) {
    part = overlayHit(o, p, map);
    if (part) {
      target = o;
      break;
    }
  }
  if (!target) return false;
  e.preventDefault();
  state.player.pause();
  if (!sel || sel.id !== target.id) setSelection({ type: 'overlay', id: target.id });
  const init = structuredClone(target);
  const key = `ov-drag-${target.id}-${Date.now()}`;
  const move = (ev) => {
    const q = canvasPoint(ev);
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    state.store.update((d) => {
      const o = d.overlays.find((x) => x.id === init.id);
      if (!o) return;
      if (o.type === 'text') {
        o.x = clamp(init.x + dx / canvas.width, 0, 1);
        o.y = clamp(init.y + dy / canvas.height, 0, 1);
        return;
      }
      const sx = dx * map.scale.x;
      const sy = dy * map.scale.y;
      if (o.type === 'arrow') {
        if (part !== 'tail') Object.assign(o, { x2: clamp(init.x2 + sx, 0, 1), y2: clamp(init.y2 + sy, 0, 1) });
        if (part !== 'tip') Object.assign(o, { x1: clamp(init.x1 + sx, 0, 1), y1: clamp(init.y1 + sy, 0, 1) });
      } else if (part === 'resize') {
        o.w = clamp(init.w + sx, 0.01, 1 - init.x);
        o.h = clamp(init.h + sy, 0.01, 1 - init.y);
      } else {
        o.x = clamp(init.x + sx, 0, 1 - init.w);
        o.y = clamp(init.y + sy, 0, 1 - init.h);
      }
    }, { key });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  return true;
}

/** Canvas click -> normalized source point (for setting a manual zoom focus). */
function previewPointToSource(e) {
  const edits = state.store.get();
  const rect = canvas.getBoundingClientRect();
  const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
  const py = ((e.clientY - rect.top) / rect.height) * canvas.height;
  const media = state.project.media;
  const crop = edits.crop || { x: 0, y: 0, w: 1, h: 1 };
  const frame = state.compositor.frameRect(canvas.width, canvas.height, edits.style, media.width, media.height, crop);
  const fx = (px - frame.x) / frame.w;
  const fy = (py - frame.y) / frame.h;
  if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return null;
  const { view } = sceneAt(state.player.sourceTime, edits, state.cursor);
  return { x: crop.x + (view.x + fx * view.w) * crop.w, y: crop.y + (view.y + fy * view.h) * crop.h };
}

// ---------------- actions ----------------
function selectedZoom() {
  const sel = state.selection;
  return sel && sel.type === 'zoom' ? state.store.get().zooms.find((z) => z.id === sel.id) : null;
}

function setSelection(sel) {
  state.timeline.select(sel);
}

function onSelectionChanged(sel) {
  state.selection = sel;
  const z = selectedZoom();
  canvas.classList.toggle('focus-pick', Boolean(z && !z.follow));
  if (z) state.inspector.show('zoom');
  if (sel && sel.type === 'overlay') state.inspector.show('overlays');
  state.inspector.sync();
}

function split() {
  state.store.update((d) => (d.clips = splitAt(d.clips, state.player.time)));
}

function deleteSelected() {
  const sel = state.selection;
  if (!sel) return toast('Select a clip, zoom or overlay on the timeline first.');
  if (sel.type === 'overlay') {
    state.store.update((d) => (d.overlays = d.overlays.filter((o) => o.id !== sel.id)));
  } else if (sel.type === 'clip') {
    const edits = state.store.get();
    if (edits.clips.length <= 1) return toast('The last clip cannot be deleted. Trim it instead.', 'error');
    const idx = edits.clips.findIndex((c) => c.id === sel.id);
    state.store.update((d) => (d.clips = removeClip(d.clips, idx)));
  } else {
    state.store.update((d) => (d.zooms = d.zooms.filter((z) => z.id !== sel.id)));
  }
  setSelection(null);
}

function addOverlayAt(type, outputT = state.player.time) {
  const edits = state.store.get();
  const s = outputToSource(edits.clips, outputT).source;
  const focus = (state.cursor.available && state.cursor.cameraAt(s)) || { x: 0.5, y: 0.5 };
  const o = createOverlay(type, s, state.project.media.duration, focus);
  state.store.update((d) => (d.overlays = [...(d.overlays || []), o]));
  setSelection({ type: 'overlay', id: o.id });
}

function addZoomAt(outputT) {
  const edits = state.store.get();
  const s = outputToSource(edits.clips, outputT).source;
  if (zoomAt(edits.zooms, s, 0)) return toast('There is already a zoom here.');
  const dur = state.project.media.duration;
  const focus = (state.cursor.available && state.cursor.cameraAt(s)) || { x: 0.5, y: 0.5 };
  const z = {
    id: uid(),
    start: s,
    end: Math.min(dur, s + 3),
    scale: edits.style.zoom.defaultScale,
    x: clamp(focus.x, 0, 1),
    y: clamp(focus.y, 0, 1),
    follow: state.cursor.available,
    auto: false,
  };
  state.store.update((d) => (d.zooms = normalizeZooms([...d.zooms, z])));
  const added = state.store.get().zooms.find((x) => x.id === z.id);
  if (added) setSelection({ type: 'zoom', id: z.id });
}

function updateTime(t) {
  const dur = outputDuration(state.store.get().clips);
  $('time').textContent = `${formatTime(t, true)} / ${formatTime(dur, true)}`;
  state.timeline.setTime(t, state.player.playing);
  // The Clip tab follows the clip under the playhead when no clip is selected.
  const ci = outputToSource(state.store.get().clips, t).index;
  if (ci !== state.lastClipIndex && state.inspector) {
    state.lastClipIndex = ci;
    state.inspector.sync();
  }
}

function updateUndoButtons() {
  $('btn-undo').disabled = !state.store.canUndo();
  $('btn-redo').disabled = !state.store.canRedo();
}

function bindUi() {
  const { player, store, timeline } = state;
  $('btn-play').addEventListener('click', () => player.toggle());
  $('btn-split').addEventListener('click', split);
  $('btn-delete').addEventListener('click', deleteSelected);
  $('btn-add-zoom').addEventListener('click', () => addZoomAt(player.time));
  $('btn-add-text').addEventListener('click', () => addOverlayAt('text'));
  $('btn-undo').addEventListener('click', () => store.undo());
  $('btn-redo').addEventListener('click', () => store.redo());
  $('btn-tl-in').addEventListener('click', () => timeline.setZoom(timeline.pps * 1.4));
  $('btn-tl-out').addEventListener('click', () => timeline.setZoom(timeline.pps / 1.4));
  $('btn-tl-fit').addEventListener('click', () => timeline.fit());

  let overlayDragged = false;
  canvas.addEventListener('pointerdown', (e) => {
    if (state.crop.active) {
      overlayDragged = true; // swallow the click
      if (state.crop.startDrag(canvasPoint(e), canvasPoint)) e.preventDefault();
      return;
    }
    overlayDragged = startOverlayDrag(e);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (state.crop.active && !e.buttons) canvas.style.cursor = CropTool.cursorFor(state.crop.hit(canvasPoint(e)));
    else if (!state.crop.active && canvas.style.cursor) canvas.style.cursor = '';
  });
  $('crop-done').addEventListener('click', () => state.crop.toggle(false));
  canvas.addEventListener('click', (e) => {
    if (overlayDragged) return;
    const z = selectedZoom();
    if (!z || z.follow) return;
    const p = previewPointToSource(e);
    if (!p) return;
    store.update((d) => {
      const zz = d.zooms.find((x) => x.id === z.id);
      zz.x = p.x;
      zz.y = p.y;
    });
  });

  let titleTimer = null;
  $('title').addEventListener('input', () => {
    clearTimeout(titleTimer);
    titleTimer = setTimeout(() => {
      const title = $('title').value.trim() || state.project.title;
      state.project.title = title;
      document.title = `${title} - Castora`;
      api.project.update(projectId, { patch: { title } });
    }, 500);
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input[type="text"], textarea')) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'z' && !e.shiftKey) {
      e.preventDefault();
      store.undo();
    } else if ((e.ctrlKey && k === 'y') || (e.ctrlKey && e.shiftKey && k === 'z')) {
      e.preventDefault();
      store.redo();
    } else if (k === ' ') {
      e.preventDefault();
      player.toggle();
    } else if (k === 's' && !e.ctrlKey) {
      split();
    } else if (k === 'z' && !e.ctrlKey) {
      addZoomAt(player.time);
    } else if (k === 'c' && !e.ctrlKey) {
      state.crop.toggle();
    } else if ((k === 'escape' || k === 'enter') && state.crop.active) {
      state.crop.toggle(false);
    } else if (k === 't' && !e.ctrlKey) {
      addOverlayAt('text');
    } else if (k === 'delete' || k === 'backspace') {
      deleteSelected();
    } else if (k === 'arrowleft' || k === 'arrowright') {
      e.preventDefault();
      const step = e.shiftKey ? 1 : 1 / 30;
      player.pause();
      player.seek(player.time + (k === 'arrowleft' ? -step : step));
    } else if (k === 'home') {
      player.seek(0);
    } else if (k === 'end') {
      player.seek(player.duration);
    }
  });

  new ResizeObserver(fitCanvas).observe($('preview-wrap'));
  window.addEventListener('beforeunload', () => store.flush());
}

// ---------------- boot ----------------
async function boot() {
  if (!projectId) throw new Error('No project id');
  setLoading('Opening project…', 0);
  let project = await api.project.get(projectId);
  if (!project.processed) {
    project = await postprocess(api, projectId, (f, label) => setLoading(label, f));
  }
  if (!project.media || !project.media.duration) throw new Error('Could not read the recording.');
  state.project = project;
  document.title = `${project.title} - Castora`;
  $('title').value = project.title;

  const duration = project.media.duration;
  state.cursor = new CursorModel(project);

  // Edits: existing, or fresh (default preset + auto zooms)
  let edits = normalizeEdits(project.edits, duration);
  const isNew = !edits;
  if (isNew) {
    const settings = await api.settings.get();
    const preset = (settings.presets || []).find((p) => p.id === settings.defaultPresetId);
    edits = defaultEdits(duration, preset ? preset.style : null);
    if (!project.urls.camera) edits.style.camera.visible = false;
    if (project.region) edits.crop = { ...project.region }; // area chosen before recording (P1-11)
    if (state.cursor.available && state.cursor.clicks.length) {
      edits.zooms = normalizeZooms(generateAutoZooms(state.cursor.clicks, duration, { scale: edits.style.zoom.defaultScale }));
    }
  }
  edits.style = mergeStyle(edits.style);
  state.store = createStore(edits, { save: (e) => api.project.saveEdits(projectId, e) });
  if (isNew) await api.project.saveEdits(projectId, edits);
  state.store.onSaveStatus((s) => ($('save-status').textContent = { saved: 'All changes saved', saving: 'Saving…', unsaved: 'Unsaved changes', error: 'Save failed!' }[s]));

  await loadBackgroundImage(edits.style.background.image);

  setLoading('Loading media…', 1);
  state.player = new Player({
    screen: $('v-screen'),
    camera: $('v-camera'),
    getEdits: () => state.store.get(),
    onTime: updateTime,
    onFrame: requestDraw,
    onPlayState: (playing) => ($('btn-play').textContent = playing ? '❚❚' : '▶'),
  });
  await state.player.load(project.urls.screen, project.urls.camera, project.urls.mic);

  state.timeline = new Timeline($('timeline'), {
    store: state.store,
    mediaDuration: duration,
    getTime: () => state.player.time,
    onSeek: (t) => {
      state.player.pause();
      state.player.seek(t);
    },
    onSelect: onSelectionChanged,
    onAddZoom: addZoomAt,
    onAddOverlay: addOverlayAt,
  });

  state.crop = new CropTool({
    canvas,
    store: state.store,
    getMedia: () => {
      const v = $('v-screen');
      return { w: project.media.width || v.videoWidth, h: project.media.height || v.videoHeight };
    },
    requestDraw,
    onToggle: (on) => {
      if (on) state.player.pause();
      $('crop-done').classList.toggle('hidden', !on);
      canvas.style.cursor = '';
      fitCanvas();
      state.inspector && state.inspector.sync();
    },
  });

  state.inspector = new Inspector($('inspector'), {
    toggleCrop: () => state.crop.toggle(),
    isCropping: () => state.crop.active,
    store: state.store,
    api,
    project,
    cursor: state.cursor,
    mediaDuration: duration,
    getSelection: () => state.selection,
    getOutputTime: () => state.player.time,
    addOverlay: (type) => addOverlayAt(type),
    setSelection,
    seekOutput: (t) => {
      state.player.pause();
      state.player.seek(t);
    },
    onBackgroundImage: loadBackgroundImage,
  });

  let lastAspectKey = '';
  state.store.subscribe((edits) => {
    state.timeline.render();
    state.inspector.sync();
    state.player.setAudio(edits.audio);
    updateUndoButtons();
    // keep the playhead inside the (possibly shorter) timeline
    const dur = outputDuration(edits.clips);
    if (state.player.time > dur) state.player.seek(dur);
    else updateTime(state.player.time);
    const aspectKey = JSON.stringify([edits.style.aspect, edits.crop]);
    if (aspectKey !== lastAspectKey) {
      lastAspectKey = aspectKey;
      fitCanvas();
    }
    if (edits.style.background.type === 'image' && edits.style.background.image !== (state.bgImage && state.bgImage.__id)) {
      loadBackgroundImage(edits.style.background.image).then(requestDraw);
    }
    const exists = (list) => (list || []).some((x) => x.id === state.selection.id);
    if (state.selection && !exists(edits.zooms) && !exists(edits.clips) && !exists(edits.overlays)) {
      setSelection(null);
    }
    canvas.classList.toggle('focus-pick', Boolean(selectedZoom() && !selectedZoom().follow));
    requestDraw();
  });

  // Licensing: the preview shows the same watermark the export would get (refreshed on focus,
  // e.g. after activating a key in Settings).
  const refreshLicense = async () => {
    state.watermark = Boolean((await api.license.status()).watermark);
    requestDraw();
  };
  await refreshLicense();
  window.addEventListener('focus', refreshLicense);

  setupExport({ api, state, getEdits: () => state.store.get(), pausePlayer: () => state.player.pause() });

  bindUi();
  state.timeline.render();
  state.timeline.fit();
  updateUndoButtons();
  lastAspectKey = JSON.stringify([edits.style.aspect, edits.crop]);
  fitCanvas();
  state.player.seek(0);
  $('loading').classList.add('hidden');
  if (isNew && edits.zooms.length) toast(`Added ${edits.zooms.length} auto zooms from your clicks.`);
}

state.ready = boot().catch((err) => {
  console.error(err);
  setLoading(`Could not open this project: ${err.message}`, 0);
  throw err;
});
window.__castora = state;
