// Right-hand inspector: Background, Frame, Camera, Cursor, Zoom, Clip, Overlays, Audio, Captions, Presets.
import { el, Binder, toast, formatTime } from './ui.js';
import { ASPECTS, GRADIENTS, WALLPAPERS, SOLIDS, CAMERA_SHAPES, CAMERA_POSITIONS, mergeStyle, uid } from './defaults.js';
import { generateAutoZooms, normalizeZooms, cutSourceRange, sourceToOutput, outputToSource, clipSpeed, clipOutputLength, setClipSpeed, setClipAudio, MIN_SPEED, MAX_SPEED } from './timeline-model.js';
import { OVERLAY_TYPES, CAMERA_MODES } from './overlays.js';
import { transcribeLocal } from './local-asr.js';
import { extractAudio, buildPhrases, rewritePhrase, toSrt, findFillerWords } from './captions.js';

const pct = (v) => `${Math.round(v * 100)}%`;

function wallpaperCss(wp) {
  const blobs = wp.blobs.map(([x, y, r, c]) => `radial-gradient(circle at ${x * 100}% ${y * 100}%, ${c}cc 0, ${c}00 ${r * 100}%)`);
  return `${blobs.join(',')}, ${wp.base}`;
}

export class Inspector {
  /**
   * @param {HTMLElement} root
   * @param {object} ctx { store, api, project, cursor, getSelection(), setSelection(sel), getSourceTime(), onBackgroundImage(file) }
   */
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    this.binder = new Binder();
    this.tabs = [
      { id: 'background', label: 'Background', build: () => this.buildBackground() },
      { id: 'frame', label: 'Frame', build: () => this.buildFrame() },
      { id: 'camera', label: 'Camera', build: () => this.buildCamera() },
      { id: 'cursor', label: 'Cursor', build: () => this.buildCursor() },
      { id: 'zoom', label: 'Zoom', build: () => this.buildZoom() },
      { id: 'clip', label: 'Clip', build: () => this.buildClip() },
      { id: 'overlays', label: 'Overlays', build: () => this.buildOverlays() },
      { id: 'audio', label: 'Audio', build: () => this.buildAudio() },
      { id: 'captions', label: 'Captions', build: () => this.buildCaptions() },
      { id: 'presets', label: 'Presets', build: () => this.buildPresets() },
    ];
    this.tabBar = el('div', { class: 'insp-tabs' });
    this.body = el('div', { class: 'insp-body' });
    this.panels = {};
    for (const t of this.tabs) {
      const btn = el('button', { class: 'insp-tab', text: t.label, onclick: () => this.show(t.id) });
      t.btn = btn;
      this.tabBar.append(btn);
      const panel = el('div', { class: 'insp-panel hidden' }, t.build());
      this.panels[t.id] = panel;
      this.body.append(panel);
    }
    root.append(this.tabBar, this.body);
    this.show('background');
  }

  show(id) {
    for (const t of this.tabs) {
      t.btn.classList.toggle('active', t.id === id);
      this.panels[t.id].classList.toggle('hidden', t.id !== id);
    }
    this.current = id;
  }

  sync() {
    this.binder.sync();
  }

  // ---- helpers ----
  get style() {
    return this.ctx.store.get().style;
  }

  setStyle(mutator, key) {
    this.ctx.store.update((d) => mutator(d.style), { key });
  }

  // ---- tabs ----
  buildBackground() {
    const b = this.binder;
    const bg = () => this.style.background;
    return [
      b.section('Type', [
        b.segmented({
          options: [
            { id: 'wallpaper', label: 'Wallpaper' },
            { id: 'gradient', label: 'Gradient' },
            { id: 'solid', label: 'Color' },
            { id: 'image', label: 'Image' },
          ],
          get: () => bg().type,
          set: (v) => {
            if (v === 'image' && !bg().image) return this.pickImage();
            this.setStyle((s) => (s.background.type = v));
          },
        }),
      ]),
      b.section('Wallpapers', [
        b.swatches({
          items: WALLPAPERS.map((w) => ({ id: w.id, css: wallpaperCss(w) })),
          get: () => (bg().type === 'wallpaper' ? bg().wallpaper : null),
          set: (id) => this.setStyle((s) => Object.assign(s.background, { type: 'wallpaper', wallpaper: id })),
        }),
      ]),
      b.section('Gradients', [
        b.swatches({
          items: GRADIENTS.map((g) => ({ id: g.id, css: `linear-gradient(${g.angle}deg, ${g.colors[0]}, ${g.colors[1]})` })),
          get: () => (bg().type === 'gradient' ? bg().gradient : null),
          set: (id) => this.setStyle((s) => Object.assign(s.background, { type: 'gradient', gradient: id })),
        }),
      ]),
      b.section('Colors', [
        b.swatches({
          items: SOLIDS.map((c) => ({ id: c, css: c })),
          get: () => (bg().type === 'solid' ? bg().color : null),
          set: (c) => this.setStyle((s) => Object.assign(s.background, { type: 'solid', color: c })),
        }),
        b.color({ label: 'Custom color', get: () => bg().color, set: (c, k) => this.setStyle((s) => Object.assign(s.background, { type: 'solid', color: c }), k) }),
      ]),
      b.section('Your image', [
        el('button', { class: 'btn', text: 'Choose image…', onclick: () => this.pickImage() }),
        b.slider({ label: 'Blur', min: 0, max: 1, get: () => bg().blur, set: (v, k) => this.setStyle((s) => (s.background.blur = v), k), format: pct }),
      ]),
    ];
  }

  async pickImage() {
    const res = await this.ctx.api.project.importImage(this.ctx.project.id);
    if (!res) return;
    await this.ctx.onBackgroundImage(res.file);
    this.setStyle((s) => Object.assign(s.background, { type: 'image', image: res.file }));
  }

  buildFrame() {
    const b = this.binder;
    const crop = () => this.ctx.store.get().crop || { x: 0, y: 0, w: 1, h: 1 };
    const setCrop = (fn, key) =>
      this.ctx.store.update((d) => {
        const c = { ...(d.crop || { x: 0, y: 0, w: 1, h: 1 }) };
        fn(c);
        c.w = Math.max(0.1, Math.min(1 - c.x, c.w));
        c.h = Math.max(0.1, Math.min(1 - c.y, c.h));
        d.crop = c.x === 0 && c.y === 0 && c.w === 1 && c.h === 1 ? null : c;
      }, { key });
    // P2-14: drag the crop on the preview; the button label follows the mode
    const cropBtn = () => {
      const btn = el('button', { class: 'btn btn-primary', title: 'Drag the crop on the preview (C)', onclick: () => this.ctx.toggleCrop() });
      b._add(() => (btn.textContent = this.ctx.isCropping() ? '✓ Done cropping' : '⛶ Crop on preview'));
      return btn;
    };
    // crop edges as insets
    const inset = {
      left: () => crop().x,
      right: () => 1 - crop().x - crop().w,
      top: () => crop().y,
      bottom: () => 1 - crop().y - crop().h,
    };
    return [
      b.section('Aspect ratio', [
        b.segmented({ options: ASPECTS.map((a) => ({ id: a.id, label: a.label })), get: () => this.style.aspect, set: (v) => this.setStyle((s) => (s.aspect = v)) }),
      ]),
      b.section('Frame', [
        b.slider({ label: 'Padding', min: 0, max: 0.25, step: 0.005, get: () => this.style.frame.padding, set: (v, k) => this.setStyle((s) => (s.frame.padding = v), k), format: pct }),
        b.slider({ label: 'Corner radius', min: 0, max: 0.08, step: 0.002, get: () => this.style.frame.radius, set: (v, k) => this.setStyle((s) => (s.frame.radius = v), k), format: pct }),
        b.slider({ label: 'Shadow', min: 0, max: 1, get: () => this.style.frame.shadow, set: (v, k) => this.setStyle((s) => (s.frame.shadow = v), k), format: pct }),
      ]),
      b.section('Crop', [
        b.slider({ label: 'Left', min: 0, max: 0.45, step: 0.005, get: inset.left, set: (v, k) => setCrop((c) => { const r = 1 - c.x - c.w; c.x = v; c.w = 1 - v - r; }, k), format: pct }),
        b.slider({ label: 'Right', min: 0, max: 0.45, step: 0.005, get: inset.right, set: (v, k) => setCrop((c) => (c.w = 1 - c.x - v), k), format: pct }),
        b.slider({ label: 'Top', min: 0, max: 0.45, step: 0.005, get: inset.top, set: (v, k) => setCrop((c) => { const bt = 1 - c.y - c.h; c.y = v; c.h = 1 - v - bt; }, k), format: pct }),
        b.slider({ label: 'Bottom', min: 0, max: 0.45, step: 0.005, get: inset.bottom, set: (v, k) => setCrop((c) => (c.h = 1 - c.y - v), k), format: pct }),
        el('div', { class: 'btn-row' }, [
          cropBtn(),
          el('button', { class: 'btn', text: 'Reset crop', onclick: () => this.ctx.store.update((d) => (d.crop = null)) }),
        ]),
      ]),
    ];
  }

  buildCamera() {
    if (!this.ctx.project.urls.camera) {
      return [el('p', { class: 'muted', text: 'This recording has no webcam track. Turn on "Webcam" in the Record tab to record one.' })];
    }
    const b = this.binder;
    const cam = () => this.style.camera;
    const set = (fn) => (v, k) => this.setStyle((s) => fn(s.camera, v), k);
    return [
      b.section('', [b.toggle({ label: 'Show webcam', get: () => cam().visible, set: set((c, v) => (c.visible = v)) })]),
      b.section('Shape', [b.segmented({ options: CAMERA_SHAPES, get: () => cam().shape, set: set((c, v) => (c.shape = v)) })]),
      b.section('Size & style', [
        b.slider({ label: 'Size', min: 0.1, max: 0.55, get: () => cam().size, set: set((c, v) => (c.size = v)), format: pct }),
        b.slider({ label: 'Roundness', min: 0, max: 0.5, get: () => cam().roundness, set: set((c, v) => (c.roundness = v)), format: pct }),
        b.slider({ label: 'Border', min: 0, max: 0.08, step: 0.002, get: () => cam().border, set: set((c, v) => (c.border = v)), format: pct }),
        b.color({ label: 'Border color', get: () => cam().borderColor, set: set((c, v) => (c.borderColor = v)) }),
        b.toggle({ label: 'Mirror', get: () => cam().mirror, set: set((c, v) => (c.mirror = v)) }),
        b.toggle({ label: 'Shrink while zoomed', get: () => cam().shrinkOnZoom, set: set((c, v) => (c.shrinkOnZoom = v)) }),
      ]),
      b.section('Background', [
        b.segmented({
          options: [
            { id: 'none', label: 'Original' },
            { id: 'blur', label: 'Blur' },
            { id: 'color', label: 'Color' },
          ],
          get: () => cam().background,
          set: set((c, v) => (c.background = v)),
        }),
        b.slider({ label: 'Blur strength', min: 0.1, max: 1, get: () => cam().backgroundBlur, set: set((c, v) => (c.backgroundBlur = v)), format: pct }),
        b.color({ label: 'Background color', get: () => cam().backgroundColor, set: set((c, v) => (c.backgroundColor = v)) }),
        el('p', { class: 'muted small', text: 'Finds you in the webcam with on-device AI and blurs or replaces what is behind you. Runs locally.' }),
      ]),
      b.section('Position', [
        b.segmented({
          options: CAMERA_POSITIONS.map((p) => ({ id: p, label: { 'top-left': '↖', 'top-right': '↗', 'bottom-left': '↙', 'bottom-right': '↘' }[p], title: p })),
          get: () => cam().position,
          set: set((c, v) => Object.assign(c, { position: v, offsetX: 0, offsetY: 0 })),
        }),
        b.slider({ label: 'Margin', min: 0, max: 0.12, step: 0.002, get: () => cam().margin, set: set((c, v) => (c.margin = v)), format: pct }),
        b.slider({ label: 'Offset X', min: -0.3, max: 0.3, step: 0.002, get: () => cam().offsetX, set: set((c, v) => (c.offsetX = v)), format: pct }),
        b.slider({ label: 'Offset Y', min: -0.3, max: 0.3, step: 0.002, get: () => cam().offsetY, set: set((c, v) => (c.offsetY = v)), format: pct }),
      ]),
    ];
  }

  buildCursor() {
    const b = this.binder;
    const cur = () => this.style.cursor;
    const set = (fn) => (v, k) => this.setStyle((s) => fn(s.cursor, v), k);
    const note = this.ctx.cursor.available
      ? el('p', { class: 'muted small', text: 'The real cursor is part of the recording. These effects are drawn on top of it.' })
      : el('p', { class: 'muted', text: 'No cursor data for this recording (window recordings are not supported yet), so cursor effects and follow-zoom are off.' });
    return [
      note,
      b.section('Highlight', [
        b.toggle({ label: 'Highlight cursor', get: () => cur().highlight, set: set((c, v) => (c.highlight = v)) }),
        b.slider({ label: 'Size', min: 0.5, max: 3, get: () => cur().highlightSize, set: set((c, v) => (c.highlightSize = v)), format: (v) => `${v.toFixed(1)}x` }),
        b.color({ label: 'Color', get: () => cur().highlightColor, set: set((c, v) => (c.highlightColor = v)) }),
      ]),
      b.section('Clicks', [
        b.toggle({ label: 'Click ripple', get: () => cur().clickEffect, set: set((c, v) => (c.clickEffect = v)) }),
        b.color({ label: 'Ripple color', get: () => cur().clickColor, set: set((c, v) => (c.clickColor = v)) }),
        el('p', { class: 'muted small', text: `${this.ctx.cursor.clicks.length} clicks recorded.` }),
      ]),
    ];
  }

  buildAudio() {
    const b = this.binder;
    const a = () => this.ctx.store.get().audio;
    const set = (fn) => (v, k) => this.ctx.store.update((d) => fn(d.audio, v), { key: k });
    const hasAudio = Boolean(this.ctx.project.audio && (this.ctx.project.audio.system || this.ctx.project.audio.mic));
    if (!hasAudio) return [el('p', { class: 'muted', text: 'This recording has no audio track.' })];
    const split = Boolean(this.ctx.project.urls.mic); // P2-16a: separate mic track
    const sources = split
      ? [
          b.slider({ label: 'Microphone', min: 0, max: 2, get: () => a().micVolume ?? 1, set: set((d, v) => (d.micVolume = v)), format: pct }),
          ...(this.ctx.project.audio.system ? [b.slider({ label: 'System audio', min: 0, max: 2, get: () => a().systemVolume ?? 1, set: set((d, v) => (d.systemVolume = v)), format: pct })] : []),
        ]
      : [];
    return [
      b.section('Voice clarity', [
        b.toggle({ label: 'Enhance voice', get: () => a().enhance, set: set((d, v) => (d.enhance = v)) }),
        el('p', {
          class: 'muted small',
          text:
            (split ? 'Applies to the microphone only, so music and other system audio stay untouched. ' : '') +
            'Removes background noise (fans, keyboard, hum) with on-device AI (RNNoise), then cleans up rumble and evens out loudness. Runs locally; nothing is uploaded. Press play to hear it.',
        }),
      ]),
      b.section('Volume', [
        b.slider({ label: split ? 'Master' : 'Volume', min: 0, max: 2, get: () => a().volume, set: set((d, v) => (d.volume = v)), format: pct }),
        ...sources,
      ]),
      b.section('Fade', [
        b.slider({ label: 'Fade in', min: 0, max: 3, step: 0.1, get: () => a().fadeIn || 0, set: set((d, v) => (d.fadeIn = v)), format: (v) => (v ? `${v.toFixed(1)}s` : 'Off') }),
        b.slider({ label: 'Fade out', min: 0, max: 3, step: 0.1, get: () => a().fadeOut || 0, set: set((d, v) => (d.fadeOut = v)), format: (v) => (v ? `${v.toFixed(1)}s` : 'Off') }),
        el('p', { class: 'muted small', text: 'Audio fades at the start and end of the video. Per-clip volume and mute are in the Clip tab.' }),
      ]),
    ];
  }

  buildZoom() {
    const b = this.binder;
    const z = () => this.style.zoom;
    const store = this.ctx.store;
    const selected = () => {
      const sel = this.ctx.getSelection();
      return sel && sel.type === 'zoom' ? store.get().zooms.find((x) => x.id === sel.id) : null;
    };
    const setSel = (fn) => (v, k) =>
      store.update((d) => {
        const sel = this.ctx.getSelection();
        const zz = d.zooms.find((x) => x.id === sel.id);
        if (zz) fn(zz, v);
      }, { key: k });

    return [
      b.section('Auto zoom', [
        el('p', { class: 'muted small', text: 'Creates a zoom around every burst of clicks and follows your cursor.' }),
        el('div', { class: 'btn-row' }, [
          el('button', {
            class: 'btn btn-primary',
            text: 'Generate from clicks',
            onclick: () => {
              const { cursor } = this.ctx;
              if (!cursor.available || !cursor.clicks.length) return toast('No clicks recorded for this video.', 'error');
              const autos = generateAutoZooms(cursor.clicks, this.ctx.mediaDuration, { scale: z().defaultScale });
              store.update((d) => (d.zooms = normalizeZooms([...d.zooms.filter((x) => !x.auto), ...autos])));
              toast(`Added ${autos.length} zooms.`);
            },
          }),
          el('button', { class: 'btn', text: 'Clear all', onclick: () => store.update((d) => (d.zooms = [])) }),
        ]),
      ]),
      b.section('Defaults', [
        b.slider({ label: 'Zoom level', min: 1.2, max: 4, step: 0.1, get: () => z().defaultScale, set: (v, k) => this.setStyle((s) => (s.zoom.defaultScale = v), k), format: (v) => `${v.toFixed(1)}x` }),
        b.slider({ label: 'Transition', min: 0.15, max: 1.2, step: 0.05, get: () => z().ease, set: (v, k) => this.setStyle((s) => (s.zoom.ease = v), k), format: (v) => `${v.toFixed(2)}s` }),
        b.slider({ label: 'Follow smoothness', min: 0, max: 1, get: () => z().follow, set: (v, k) => this.setStyle((s) => (s.zoom.follow = v), k), format: pct }),
      ]),
      this.selectedZoomPanel(selected, setSel),
    ];
  }

  // Rebuilt only when the selected zoom changes (rebuilding on every update would break slider drags).
  selectedZoomPanel(selected, setSel) {
    const host = el('div');
    let shownId;
    let inner = null;
    this.binder._add(() => {
      const zz = selected();
      const id = zz ? zz.id : null;
      if (id === shownId) return inner && inner.sync();
      shownId = id;
      inner = null;
      if (!zz) {
        host.replaceChildren(el('p', { class: 'muted small', text: 'Select a zoom on the timeline to edit it. Double-click the zoom track or press Z to add one.' }));
        return;
      }
      inner = new Binder();
      host.replaceChildren(
        inner.section('Selected zoom', [
          inner.slider({ label: 'Zoom level', min: 1.1, max: 5, step: 0.1, get: () => (selected() || zz).scale, set: setSel((x, v) => (x.scale = v)), format: (v) => `${v.toFixed(1)}x` }),
          inner.toggle({ label: 'Follow cursor', get: () => (selected() || zz).follow, set: setSel((x, v) => (x.follow = v)) }),
          el('p', { class: 'muted small', text: 'Tip: with "Follow cursor" off, click the preview to set the zoom focus.' }),
          el('button', {
            class: 'btn btn-danger',
            text: 'Delete zoom',
            onclick: () => {
              this.ctx.store.update((d) => (d.zooms = d.zooms.filter((x) => x.id !== zz.id)));
              this.ctx.setSelection(null);
            },
          }),
        ], 'insp-selected')
      );
    });
    return host;
  }

  // Clip tab (P2-13): speed of the selected clip, or of the clip under the playhead.
  buildClip() {
    const b = this.binder;
    const store = this.ctx.store;
    const target = () => {
      const clips = store.get().clips;
      const sel = this.ctx.getSelection();
      let i = sel && sel.type === 'clip' ? clips.findIndex((c) => c.id === sel.id) : -1;
      if (i < 0) i = outputToSource(clips, this.ctx.getOutputTime ? this.ctx.getOutputTime() : 0).index;
      return { index: i, clip: clips[i] };
    };
    const setSpeed = (v, k) =>
      store.update((d) => {
        const { clip } = target();
        const i = d.clips.findIndex((c) => c.id === clip.id);
        if (i >= 0) d.clips = setClipSpeed(d.clips, i, v);
      }, { key: k });
    const setAudio = (fn) => (v, k) =>
      store.update((d) => {
        const { clip } = target();
        const i = d.clips.findIndex((c) => c.id === clip.id);
        if (i >= 0) d.clips = setClipAudio(d.clips, i, fn(v));
      }, { key: k });
    const info = el('p', { class: 'muted small' });
    b._add(() => {
      const { index, clip } = target();
      if (!clip) return (info.textContent = '');
      info.textContent = `Clip ${index + 1} of ${store.get().clips.length}: ${formatTime(clip.end - clip.start, true)} of recording plays in ${formatTime(clipOutputLength(clip), true)}.`;
    });
    const presets = [0.5, 1, 1.5, 2, 3, 4];
    return [
      b.section('Speed', [
        info,
        b.segmented({
          options: presets.map((v) => ({ id: v, label: `${v}x`, title: v === 1 ? 'Normal speed' : `${v}x speed` })),
          get: () => (target().clip ? clipSpeed(target().clip) : 1),
          set: (v) => setSpeed(v),
        }),
        b.slider({ label: 'Custom', min: MIN_SPEED, max: MAX_SPEED, step: 0.05, get: () => (target().clip ? clipSpeed(target().clip) : 1), set: setSpeed, format: (v) => `${v.toFixed(2)}x` }),
        el('p', { class: 'muted small', text: 'Speed up slow parts (installs, typing, loading) or slow down a detail. Voice keeps its pitch. Split the clip first (S) to change the speed of just one part. Zooms and captions stay with the content.' }),
      ]),
      b.section('Clip audio', [
        b.toggle({ label: 'Mute this clip', get: () => Boolean(target().clip && target().clip.muted), set: setAudio((v) => ({ muted: v })) }),
        b.slider({ label: 'Clip volume', min: 0, max: 2, get: () => (target().clip && Number.isFinite(target().clip.volume) ? target().clip.volume : 1), set: setAudio((v) => ({ volume: v })), format: pct }),
        el('p', { class: 'muted small', text: 'On top of the overall volume in the Audio tab. Mute a cough or a noisy part: split around it, then mute that clip.' }),
      ]),
    ];
  }

  // Overlays tab (P2-17): add text / arrow / box / blur at the playhead; edit the selected one.
  buildOverlays() {
    const store = this.ctx.store;
    const selected = () => {
      const sel = this.ctx.getSelection();
      return sel && sel.type === 'overlay' ? (store.get().overlays || []).find((x) => x.id === sel.id) : null;
    };
    const setSel = (fn) => (v, k) =>
      store.update((d) => {
        const sel = this.ctx.getSelection();
        const o = sel && d.overlays.find((x) => x.id === sel.id);
        if (o) fn(o, v);
      }, { key: k });
    const host = el('div');
    let shownId;
    let inner = null;
    this.binder._add(() => {
      const o = selected();
      const id = o ? o.id : null;
      if (id === shownId) return inner && inner.sync();
      shownId = id;
      inner = null;
      if (!o) {
        host.replaceChildren(el('p', { class: 'muted small', text: 'Select an overlay on the timeline to edit it. Drag it on the preview to move it.' }));
        return;
      }
      inner = new Binder();
      const cur = () => selected() || o;
      const type = OVERLAY_TYPES.find((t) => t.id === o.type);
      const rows = [];
      if (o.type === 'text') {
        const ta = el('textarea', { class: 'insp-textarea', rows: 3, maxlength: 500 });
        ta.value = o.text;
        const key = `ov-text-${o.id}-${Date.now()}`;
        ta.addEventListener('input', () => setSel((x, v) => (x.text = v))(ta.value, key));
        inner._add(() => {
          if (document.activeElement !== ta) ta.value = cur().text;
        });
        rows.push(
          ta,
          inner.slider({ label: 'Size', min: 0.02, max: 0.2, step: 0.005, get: () => cur().size, set: setSel((x, v) => (x.size = v)), format: pct }),
          inner.toggle({ label: 'Bold', get: () => cur().bold, set: setSel((x, v) => (x.bold = v)) }),
          inner.color({ label: 'Text color', get: () => cur().color, set: setSel((x, v) => (x.color = v)) }),
          inner.slider({ label: 'Background', min: 0, max: 1, get: () => cur().background, set: setSel((x, v) => (x.background = v)), format: pct }),
          inner.color({ label: 'Background color', get: () => cur().bgColor, set: setSel((x, v) => (x.bgColor = v)) }),
          inner.slider({ label: 'Horizontal', min: 0, max: 1, get: () => cur().x, set: setSel((x, v) => (x.x = v)), format: pct }),
          inner.slider({ label: 'Vertical', min: 0, max: 1, get: () => cur().y, set: setSel((x, v) => (x.y = v)), format: pct })
        );
      } else if (o.type === 'title') {
        const field = (prop, placeholder) => {
          const input = el('input', { type: 'text', class: 'insp-textarea', placeholder, maxlength: prop === 'title' ? 200 : 300 });
          input.value = o[prop];
          const key = `ov-${prop}-${o.id}-${Date.now()}`;
          input.addEventListener('input', () => setSel((x, v) => (x[prop] = v))(input.value, key));
          inner._add(() => {
            if (document.activeElement !== input) input.value = cur()[prop];
          });
          return input;
        };
        rows.push(
          field('title', 'Title'),
          field('subtitle', 'Subtitle (optional)'),
          inner.color({ label: 'Text color', get: () => cur().color, set: setSel((x, v) => (x.color = v)) }),
          inner.color({ label: 'Background', get: () => cur().bg, set: setSel((x, v) => (x.bg = v)) }),
          inner.color({ label: 'Gradient to', get: () => cur().bg2, set: setSel((x, v) => (x.bg2 = v)) }),
          el('p', { class: 'muted small', text: 'Covers the whole frame for its duration: an intro, a chapter title or an outro. Drag its edges on the timeline to change how long it shows.' })
        );
      } else if (o.type === 'camera') {
        rows.push(
          inner.segmented({ options: CAMERA_MODES, get: () => cur().mode, set: (v) => setSel((x, val) => (x.mode = val))(v) }),
          el('p', { class: 'muted small', text: 'For this stretch of time the webcam goes fullscreen (talking-head part) or disappears, with a smooth transition. Outside it, the Camera tab style applies.' })
        );
      } else if (o.type === 'arrow') {
        rows.push(
          inner.color({ label: 'Color', get: () => cur().color, set: setSel((x, v) => (x.color = v)) }),
          inner.slider({ label: 'Thickness', min: 0.002, max: 0.03, step: 0.001, get: () => cur().width, set: setSel((x, v) => (x.width = v)), format: (v) => (v * 1000).toFixed(0) }),
          el('p', { class: 'muted small', text: 'Drag the arrow on the preview to move it; drag near its tip or tail to aim it.' })
        );
      } else {
        rows.push(
          inner.slider({ label: 'Width', min: 0.01, max: 1, get: () => cur().w, set: setSel((x, v) => (x.w = Math.min(v, 1 - x.x))), format: pct }),
          inner.slider({ label: 'Height', min: 0.01, max: 1, get: () => cur().h, set: setSel((x, v) => (x.h = Math.min(v, 1 - x.y))), format: pct })
        );
        if (o.type === 'box') {
          rows.push(
            inner.color({ label: 'Color', get: () => cur().color, set: setSel((x, v) => (x.color = v)) }),
            inner.slider({ label: 'Thickness', min: 0.001, max: 0.03, step: 0.001, get: () => cur().width, set: setSel((x, v) => (x.width = v)), format: (v) => (v * 1000).toFixed(0) })
          );
        } else {
          rows.push(
            inner.slider({ label: 'Strength', min: 0, max: 1, get: () => cur().amount, set: setSel((x, v) => (x.amount = v)), format: pct }),
            el('p', { class: 'muted small', text: 'Hides passwords, emails or keys. The detail is averaged away in the export and cannot be recovered from the video.' })
          );
        }
        rows.push(el('p', { class: 'muted small', text: 'Drag on the preview to move it; drag its bottom-right corner to resize.' }));
      }
      rows.push(
        el('button', {
          class: 'btn btn-danger',
          text: `Delete ${type.label.toLowerCase()}`,
          onclick: () => {
            store.update((d) => (d.overlays = d.overlays.filter((x) => x.id !== o.id)));
            this.ctx.setSelection(null);
          },
        })
      );
      host.replaceChildren(inner.section(`Selected ${type.label.toLowerCase()}`, rows, 'insp-selected'));
    });
    return [
      this.binder.section('Add at playhead', [
        el(
          'div',
          { class: 'btn-row' },
          OVERLAY_TYPES.filter((t) => t.id !== 'camera' || this.ctx.project.urls.camera).map((t) => el('button', { class: 'btn', text: `${t.icon} ${t.label}`, title: `Add ${t.label.toLowerCase()} for 3 s at the playhead`, onclick: () => this.ctx.addOverlay(t.id) }))
        ),
        el('p', { class: 'muted small', text: 'Titles and notes (Text), point at things (Arrow, Box), hide sensitive info (Blur), show a full-frame Title card, or switch the webcam to fullscreen / hidden for a while (Camera). They stay with the content when you cut or speed up clips.' }),
      ]),
      host,
    ];
  }

  buildCaptions() {
    const b = this.binder;
    const { api, project, store } = this.ctx;
    const cap = () => store.get().captions;
    const setStyle = (fn) => (v, k) => store.update((d) => fn(d.captions.style, v), { key: k });
    const status = el('p', { class: 'muted small', text: 'Checking caption engines…' });
    const genBtn = el('button', { class: 'btn btn-primary', text: 'Generate captions' });
    const lang = el('input', { type: 'text', placeholder: 'Language, e.g. en', maxlength: 2, style: 'width:120px' });
    // P4-06: two engines. On-device Whisper (default; no key, nothing uploaded, one-time model
    // download) and the cloud provider from .env (Gemini/OpenAI) when a key is configured.
    const engineBtns = { local: el('button', { class: 'seg-btn', text: 'On this PC' }), cloud: el('button', { class: 'seg-btn', text: 'Cloud AI' }) };
    const modelBtn = el('button', { class: 'btn' });
    const modelRow = el('div', { class: 'btn-row' }, [modelBtn]);
    let ai = null;
    let busy = false;
    const engine = () => this.captionEngine || (ai && !ai.local.installed && ai.transcription ? 'cloud' : 'local');
    const mb = (n) => `${Math.round(n / 1e6)} MB`;
    const refresh = () => {
      if (!ai) return;
      const e = engine();
      engineBtns.local.classList.toggle('active', e === 'local');
      engineBtns.cloud.classList.toggle('active', e === 'cloud');
      engineBtns.cloud.disabled = !ai.transcription;
      engineBtns.cloud.title = ai.transcription ? `${ai.providerLabel} speech-to-text` : 'Add GEMINI_API_KEY to your .env file to enable cloud captions';
      modelRow.hidden = e !== 'local';
      if (e === 'local') {
        const m = ai.local;
        status.textContent = m.installed
          ? `Runs privately on this PC with ${m.label}; nothing is uploaded. Set the spoken language (default en).`
          : `Runs privately on this PC; nothing is uploaded. Needs a one-time ${mb(m.bytes)} download of the speech model.`;
        if (!busy) {
          modelBtn.textContent = m.installed ? 'Remove speech model' : `Download speech model (${mb(m.bytes)})`;
          modelBtn.disabled = false;
        }
        genBtn.disabled = busy || !m.installed;
      } else {
        status.textContent = `Uses ${ai.providerLabel} speech-to-text. The audio of this recording is uploaded to ${ai.providerLabel} when you click Generate.`;
        genBtn.disabled = busy;
      }
    };
    for (const [id, btn] of Object.entries(engineBtns))
      btn.addEventListener('click', () => {
        this.captionEngine = id;
        refresh();
      });
    api.ai.status().then((s) => {
      ai = s;
      refresh();
    });

    modelBtn.addEventListener('click', async () => {
      if (!ai) return;
      if (ai.local.installed) {
        ai.local = await api.ai.removeModel();
        toast('Speech model removed.');
        return refresh();
      }
      busy = true;
      modelBtn.disabled = true;
      genBtn.disabled = true;
      const off = api.ai.onModelProgress((p) => (modelBtn.textContent = `Downloading… ${Math.round((100 * p.received) / p.total)}%`));
      try {
        ai.local = await api.ai.downloadModel();
        toast('Speech model ready. Captions now work offline.');
      } catch (err) {
        console.error(err);
        toast(`Download failed: ${err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'error');
      } finally {
        off();
        busy = false;
        refresh();
      }
    });

    let abort = null;
    genBtn.addEventListener('click', async () => {
      if (abort) return abort.abort(); // P4-06a: the button doubles as Cancel while transcribing on-device
      if (!project.audio || !(project.audio.system || project.audio.mic)) return toast('This recording has no audio.', 'error');
      busy = true;
      genBtn.disabled = true;
      const language = lang.value.trim().toLowerCase() || undefined;
      try {
        let t;
        if (engine() === 'local') {
          abort = new AbortController();
          genBtn.disabled = false;
          const res = await transcribeLocal(project, { language, modelId: ai.local.id, signal: abort.signal, onProgress: (f, label) => (genBtn.textContent = `${label} ${Math.round(f * 100)}% · Cancel`) });
          if (!res.words.length) throw new Error('No speech was detected.');
          t = await api.ai.saveTranscript(project.id, res);
        } else {
          genBtn.textContent = 'Extracting audio…';
          const file = await extractAudio(api, project, (p) => (genBtn.textContent = `Extracting audio… ${Math.round(p * 100)}%`));
          genBtn.textContent = 'Transcribing…';
          t = await api.ai.transcribe(project.id, file, { language, duration: this.ctx.mediaDuration });
        }
        if (!t.words.length) throw new Error('No speech was detected.');
        store.update((d) => {
          d.captions.words = t.words;
          d.captions.language = t.language;
          d.captions.enabled = true;
        });
        toast(`Captions ready: ${t.words.length} words.`);
      } catch (err) {
        if (err && err.name === 'AbortError') toast('Transcription cancelled.');
        else {
          console.error(err);
          toast(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
        }
      } finally {
        abort = null;
        busy = false;
        genBtn.textContent = 'Generate captions';
        refresh();
      }
    });

    const exportSrt = async () => {
      const c = cap();
      if (!c.words.length) return toast('Generate captions first.', 'error');
      const job = await api.exporter.begin({ title: project.title, format: 'srt' });
      if (!job) return;
      await api.exporter.write(job.token, new TextEncoder().encode(toSrt(c, store.get().clips)), 0);
      await api.exporter.finish(job.token);
      toast(`Saved ${job.name}`);
    };

    return [
      b.section('Generate', [el('div', { class: 'seg' }, [engineBtns.local, engineBtns.cloud]), status, modelRow, el('div', { class: 'btn-row' }, [genBtn, lang])]),
      b.section('Display', [
        b.toggle({ label: 'Show captions', get: () => cap().enabled, set: (v) => store.update((d) => (d.captions.enabled = v)) }),
        b.segmented({ label: 'Position', options: [{ id: 'top', label: 'Top' }, { id: 'middle', label: 'Middle' }, { id: 'bottom', label: 'Bottom' }], get: () => cap().style.position, set: setStyle((s, v) => (s.position = v)) }),
        b.slider({ label: 'Size', min: 0.025, max: 0.1, step: 0.001, get: () => cap().style.size, set: setStyle((s, v) => (s.size = v)), format: pct }),
        b.slider({ label: 'Words per line', min: 2, max: 12, step: 1, get: () => cap().style.maxWords, set: setStyle((s, v) => (s.maxWords = v)), format: (v) => String(v) }),
        b.slider({ label: 'Background', min: 0, max: 0.9, get: () => cap().style.background, set: setStyle((s, v) => (s.background = v)), format: pct }),
        b.color({ label: 'Text color', get: () => cap().style.color, set: setStyle((s, v) => (s.color = v)) }),
        b.color({ label: 'Active word', get: () => cap().style.highlight, set: setStyle((s, v) => (s.highlight = v)) }),
        el('button', { class: 'btn', text: 'Export subtitles (.srt)…', onclick: exportSrt }),
      ]),
      b.section('Transcript', [
        el('p', { class: 'muted small', text: 'Fix words by editing the text. ✂ cuts that sentence out of the video.' }),
        el('button', {
          class: 'btn',
          text: 'Remove filler words (um, uh…)',
          onclick: () => {
            const fillers = findFillerWords(cap().words);
            if (!fillers.length) return toast('No filler words found.');
            store.update((d) => {
              for (const w of fillers) d.clips = cutSourceRange(d.clips, w.start, w.end);
            });
            toast(`Cut ${fillers.length} filler word${fillers.length > 1 ? 's' : ''}.`);
          },
        }),
        this.transcriptPanel(),
      ]),
    ];
  }

  // Rebuilt only when the caption words change (keeps text inputs stable while typing).
  transcriptPanel() {
    const host = el('div', { class: 'transcript' });
    const { store } = this.ctx;
    let shownWords = null;
    let shownClips = null;
    this.binder._add(() => {
      const { captions, clips } = store.get();
      if (captions.words === shownWords && clips === shownClips) return;
      shownWords = captions.words;
      shownClips = clips;
      if (!captions.words.length) {
        host.replaceChildren(el('p', { class: 'muted small', text: 'No transcript yet.' }));
        return;
      }
      const phrases = buildPhrases(captions.words, captions.style.maxWords);
      host.replaceChildren(
        ...phrases.map((p) => {
          const out = sourceToOutput(clips, (p.start + p.end) / 2);
          const input = el('input', { type: 'text', value: p.text, class: out === null ? 'cut' : '' });
          input.addEventListener('change', () => {
            const words = rewritePhrase(store.get().captions.words, p, input.value);
            store.update((d) => (d.captions.words = words));
          });
          return el('div', { class: `transcript-row${out === null ? ' is-cut' : ''}` }, [
            el('button', { class: 'ts', text: out === null ? 'cut' : formatTime(out, true), title: 'Jump here', onclick: () => out !== null && this.ctx.seekOutput(out) }),
            input,
            el('button', {
              class: 'icon-btn',
              text: '✂',
              title: 'Cut this sentence from the video',
              disabled: out === null,
              onclick: () => store.update((d) => (d.clips = cutSourceRange(d.clips, Math.max(0, p.start - 0.05), p.end + 0.05))),
            }),
          ]);
        })
      );
    });
    return host;
  }

  buildPresets() {
    const b = this.binder;
    const { api } = this.ctx;
    const name = el('input', { type: 'text', placeholder: 'Preset name', maxlength: 40 });
    let settings = null;
    const list = el('div', { class: 'preset-list' });

    const renderList = () => {
      list.replaceChildren();
      const presets = (settings && settings.presets) || [];
      if (!presets.length) list.append(el('p', { class: 'muted small', text: 'No presets yet.' }));
      for (const p of presets) {
        const isDefault = settings.defaultPresetId === p.id;
        list.append(
          el('div', { class: 'preset' }, [
            el('span', { class: 'preset-name', text: p.name + (isDefault ? ' (default)' : '') }),
            el('button', { class: 'btn', text: 'Apply', onclick: () => this.ctx.store.update((d) => (d.style = mergeStyle(p.style))) }),
            el('button', {
              class: 'btn',
              text: isDefault ? 'Unset default' : 'Default',
              title: 'Apply automatically to new recordings',
              onclick: async () => {
                settings = await api.settings.update({ defaultPresetId: isDefault ? null : p.id });
                renderList();
              },
            }),
            el('button', {
              class: 'btn btn-danger',
              text: '✕',
              title: 'Delete preset',
              onclick: async () => {
                settings = await api.settings.update({
                  presets: settings.presets.filter((x) => x.id !== p.id),
                  defaultPresetId: settings.defaultPresetId === p.id ? null : settings.defaultPresetId,
                });
                renderList();
              },
            }),
          ])
        );
      }
    };

    api.settings.get().then((s) => {
      settings = s;
      renderList();
    });

    return [
      b.section('Save current style', [
        el('p', { class: 'muted small', text: 'Saves background, frame, camera, cursor and zoom settings.' }),
        el('div', { class: 'btn-row' }, [
          name,
          el('button', {
            class: 'btn btn-primary',
            text: 'Save',
            onclick: async () => {
              const n = name.value.trim() || `Preset ${((settings && settings.presets.length) || 0) + 1}`;
              const style = structuredClone(this.style);
              if (style.background.type === 'image') style.background = { ...style.background, type: 'wallpaper', image: null }; // images are per-project
              settings = await api.settings.update({ presets: [...settings.presets, { id: uid(), name: n, style }] });
              name.value = '';
              renderList();
              toast(`Preset "${n}" saved.`);
            },
          }),
        ]),
      ]),
      b.section('Your presets', [list]),
    ];
  }
}
