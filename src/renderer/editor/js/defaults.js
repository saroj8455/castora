// Editor defaults and built-in style catalog. All visuals here are original (procedural, no image assets).
// Edits schema: docs/RECORDING-FORMAT.md "edits".
import { defaultCaptions } from './captions.js';
import { defaultAudio, normalizeAudio } from './audio-fx.js';
import { normalizeOverlays } from './overlays.js';

export const EDITS_VERSION = 1;

export const ASPECTS = [
  { id: 'auto', label: 'Auto', ratio: null },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
];

export const GRADIENTS = [
  { id: 'indigo', colors: ['#4F46E5', '#9333EA'], angle: 135 },
  { id: 'sunset', colors: ['#FF7A59', '#FF3D71'], angle: 135 },
  { id: 'ocean', colors: ['#0EA5E9', '#6366F1'], angle: 135 },
  { id: 'mint', colors: ['#34D399', '#3B82F6'], angle: 135 },
  { id: 'peach', colors: ['#FBBF24', '#F472B6'], angle: 135 },
  { id: 'rose', colors: ['#F43F5E', '#A855F7'], angle: 160 },
  { id: 'forest', colors: ['#065F46', '#10B981'], angle: 135 },
  { id: 'graphite', colors: ['#111827', '#4B5563'], angle: 135 },
  { id: 'midnight', colors: ['#0F172A', '#4338CA'], angle: 160 },
  { id: 'sand', colors: ['#FDE68A', '#FDBA74'], angle: 135 },
];

// Procedural "wallpapers": a base color plus soft radial blobs (positions are 0..1 of the canvas).
export const WALLPAPERS = [
  { id: 'aurora', base: '#0B1026', blobs: [[0.15, 0.2, 0.7, '#4F46E5'], [0.85, 0.3, 0.6, '#06B6D4'], [0.5, 0.95, 0.7, '#9333EA']] },
  { id: 'dawn', base: '#FFF1E6', blobs: [[0.1, 0.1, 0.6, '#FDBA74'], [0.9, 0.2, 0.55, '#F9A8D4'], [0.6, 0.9, 0.7, '#C4B5FD']] },
  { id: 'lagoon', base: '#022C43', blobs: [[0.2, 0.8, 0.7, '#14B8A6'], [0.8, 0.1, 0.6, '#3B82F6'], [0.9, 0.9, 0.5, '#22D3EE']] },
  { id: 'ember', base: '#1C0A0A', blobs: [[0.2, 0.3, 0.6, '#EF4444'], [0.8, 0.7, 0.7, '#F59E0B'], [0.5, 0.1, 0.4, '#BE185D']] },
  { id: 'meadow', base: '#ECFDF5', blobs: [[0.15, 0.85, 0.7, '#86EFAC'], [0.85, 0.15, 0.6, '#67E8F9'], [0.6, 0.5, 0.5, '#BEF264']] },
  { id: 'nebula', base: '#09090B', blobs: [[0.3, 0.3, 0.6, '#7C3AED'], [0.75, 0.65, 0.6, '#DB2777'], [0.1, 0.9, 0.4, '#2563EB']] },
];

export const SOLIDS = ['#FFFFFF', '#F4F4F5', '#E4E4E7', '#18181B', '#000000', '#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EF4444'];

export const CAMERA_SHAPES = [
  { id: 'circle', label: 'Circle' },
  { id: 'squircle', label: 'Squircle' },
  { id: 'rounded', label: 'Rounded' },
  { id: 'landscape', label: 'Landscape' },
];

export const CAMERA_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

export function defaultStyle() {
  return {
    aspect: '16:9',
    background: { type: 'wallpaper', gradient: 'indigo', color: '#4F46E5', wallpaper: 'aurora', image: null, blur: 0 },
    frame: { padding: 0.07, radius: 0.022, shadow: 0.6 },
    camera: {
      visible: true,
      shape: 'circle',
      size: 0.24, // fraction of the canvas' shorter side
      roundness: 0.28, // corner radius for squircle/rounded/landscape (fraction of size)
      position: 'bottom-right',
      offsetX: 0, // fine offset, fraction of canvas width
      offsetY: 0,
      margin: 0.035,
      border: 0.0, // fraction of camera size
      borderColor: '#FFFFFF',
      mirror: true,
      shrinkOnZoom: true,
      background: 'none', // none | blur | color (person segmentation, camera-fx.js)
      backgroundBlur: 0.5,
      backgroundColor: '#1E293B',
    },
    cursor: {
      highlight: false,
      highlightSize: 1,
      highlightColor: '#FFD60A',
      clickEffect: true,
      clickColor: '#FFFFFF',
    },
    zoom: { defaultScale: 2, ease: 0.45, follow: 0.5 },
  };
}

export const uid = () => Math.random().toString(36).slice(2, 10);

/** Fresh edits for a project. `style` may come from the default preset. */
export function defaultEdits(duration, style) {
  return {
    version: EDITS_VERSION,
    clips: [{ id: uid(), start: 0, end: duration }],
    zooms: [],
    overlays: [], // text/arrow/box/blur annotations (overlays.js), source time
    crop: null, // { x, y, w, h } normalized 0..1 of the source, null = full frame
    style: mergeStyle(style),
    captions: defaultCaptions(),
    audio: defaultAudio(), // { volume 0..2, enhance: voice clarity }
  };
}

/** Deep-merge a (possibly older/partial) style over the defaults so new fields always exist. */
export function mergeStyle(style) {
  const base = defaultStyle();
  if (!style) return base;
  const out = { ...base, ...style };
  for (const k of ['background', 'frame', 'camera', 'cursor', 'zoom']) out[k] = { ...base[k], ...(style[k] || {}) };
  return out;
}

// Clamp a stored clip; speed (P2-13) is optional and only kept when it isn't 1.
const normalizeClip = (duration) => (c) => {
  const out = { ...c, start: Math.max(0, c.start), end: Math.min(duration, c.end) };
  const sp = Number(c.speed);
  if (Number.isFinite(sp) && sp > 0 && sp !== 1) out.speed = Math.min(4, Math.max(0.25, sp));
  else delete out.speed;
  // per-clip audio (P2-16), only stored when not the default
  const vol = Number(c.volume);
  if (Number.isFinite(vol) && vol !== 1) out.volume = Math.min(2, Math.max(0, vol));
  else delete out.volume;
  if (c.muted === true) out.muted = true;
  else delete out.muted;
  return out;
};

export function normalizeEdits(edits, duration) {
  if (!edits || !Array.isArray(edits.clips) || !edits.clips.length) return null;
  return {
    version: EDITS_VERSION,
    clips: edits.clips.map(normalizeClip(duration)).filter((c) => c.end - c.start > 0.01),
    zooms: Array.isArray(edits.zooms) ? edits.zooms : [],
    overlays: normalizeOverlays(edits.overlays, duration),
    crop: edits.crop || null,
    style: mergeStyle(edits.style),
    audio: normalizeAudio(edits.audio),
    captions: { ...defaultCaptions(), ...(edits.captions || {}), style: { ...defaultCaptions().style, ...((edits.captions && edits.captions.style) || {}) } },
  };
}
