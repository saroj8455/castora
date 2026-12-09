// Text and annotation overlays (P2-17): model helpers + drawing. Drawn by the compositor, so the
// preview and the export are identical. Times are SOURCE seconds (like zooms), so overlays stay
// with the content when clips are cut, trimmed or sped up.
//   text   canvas-relative: x,y = center as a fraction of the output canvas; size = fraction of its shorter side
//   arrow  content-attached: x1,y1 -> x2,y2 normalized to the full screen recording (like cursor positions)
//   box    content-attached highlight rectangle: x,y,w,h normalized to the screen recording
//   blur   content-attached redaction: the region is pixel-averaged (not reversible), never faded
//   camera webcam layout segment (P2-15): mode 'fullscreen' | 'hidden', eased in/out by cameraLayoutAt()
//   title  full-frame title card (P2-17a): title + subtitle on a gradient, covers the video, fades in/out
import { uid } from './defaults.js';

export const OVERLAY_TYPES = [
  { id: 'title', label: 'Title card', icon: '▣' },
  { id: 'text', label: 'Text', icon: 'T' },
  { id: 'arrow', label: 'Arrow', icon: '➚' },
  { id: 'box', label: 'Box', icon: '▭' },
  { id: 'blur', label: 'Blur', icon: '▦' },
  { id: 'camera', label: 'Camera', icon: '🎥' },
];
export const CAMERA_MODES = [
  { id: 'fullscreen', label: 'Fullscreen' },
  { id: 'hidden', label: 'Hidden' },
];
const CAMERA_EASE = 0.35; // s, layout transition
export const FADE = 0.2; // seconds, text/arrow/box only
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d, a, b) => (Number.isFinite(Number(v)) ? clamp(Number(v), a, b) : d);
const color = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);

/** New overlay of a type at source time `s` (content-attached ones centered on `focus`). */
export function createOverlay(type, s, duration, focus = { x: 0.5, y: 0.5 }) {
  const base = { id: uid(), type, start: s, end: Math.min(duration, s + 3) };
  const fx = clamp(focus.x, 0.15, 0.85);
  const fy = clamp(focus.y, 0.15, 0.85);
  if (type === 'text') return { ...base, text: 'Your text', x: 0.5, y: 0.14, size: 0.06, color: '#FFFFFF', background: 0.55, bgColor: '#111118', bold: true };
  if (type === 'arrow') return { ...base, x1: fx - 0.12, y1: fy - 0.12, x2: fx, y2: fy, color: '#FF3B5C', width: 0.008 };
  if (type === 'camera') return { ...base, mode: 'fullscreen' };
  if (type === 'title') return { ...base, title: 'Title', subtitle: 'Subtitle', color: '#FFFFFF', bg: '#4F46E5', bg2: '#9333EA' };
  if (type === 'box') return { ...base, x: fx - 0.1, y: fy - 0.06, w: 0.2, h: 0.12, color: '#FFC531', width: 0.005 };
  return { ...base, x: fx - 0.1, y: fy - 0.04, w: 0.2, h: 0.08, amount: 0.6 };
}

/** Validate stored overlays (project.json is user-editable); drops anything unknown. */
export function normalizeOverlays(list, duration) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const o of list) {
    if (!o || !OVERLAY_TYPES.some((t) => t.id === o.type)) continue;
    const start = num(o.start, 0, 0, duration);
    const end = num(o.end, start + 1, 0, duration);
    if (end - start < 0.1) continue;
    const b = { id: typeof o.id === 'string' ? o.id : uid(), type: o.type, start, end };
    if (o.type === 'text') {
      out.push({ ...b, text: String(o.text ?? '').slice(0, 500), x: num(o.x, 0.5, 0, 1), y: num(o.y, 0.14, 0, 1), size: num(o.size, 0.06, 0.02, 0.2), color: color(o.color, '#FFFFFF'), background: num(o.background, 0.55, 0, 1), bgColor: color(o.bgColor, '#111118'), bold: o.bold !== false });
    } else if (o.type === 'title') {
      out.push({ ...b, title: String(o.title ?? '').slice(0, 200), subtitle: String(o.subtitle ?? '').slice(0, 300), color: color(o.color, '#FFFFFF'), bg: color(o.bg, '#4F46E5'), bg2: color(o.bg2, '#9333EA') });
    } else if (o.type === 'camera') {
      out.push({ ...b, mode: CAMERA_MODES.some((m) => m.id === o.mode) ? o.mode : 'fullscreen' });
    } else if (o.type === 'arrow') {
      out.push({ ...b, x1: num(o.x1, 0.4, 0, 1), y1: num(o.y1, 0.4, 0, 1), x2: num(o.x2, 0.5, 0, 1), y2: num(o.y2, 0.5, 0, 1), color: color(o.color, '#FF3B5C'), width: num(o.width, 0.008, 0.002, 0.03) });
    } else {
      const r = { x: num(o.x, 0.4, 0, 1), y: num(o.y, 0.4, 0, 1), w: num(o.w, 0.2, 0.01, 1), h: num(o.h, 0.1, 0.01, 1) };
      if (o.type === 'box') out.push({ ...b, ...r, color: color(o.color, '#FFC531'), width: num(o.width, 0.005, 0.001, 0.03) });
      else out.push({ ...b, ...r, amount: num(o.amount, 0.6, 0, 1) });
    }
  }
  return out;
}

/** Overlays visible at source time s, with their fade alpha. */
export function overlaysAt(list, s) {
  const out = [];
  for (const o of list || []) {
    if (s < o.start || s > o.end) continue;
    const fade = o.type === 'title' ? FADE * 1.75 : FADE;
    const alpha = o.type === 'blur' ? 1 : clamp(Math.min((s - o.start) / fade, (o.end - s) / fade, 1), 0, 1);
    out.push({ o, alpha });
  }
  return out;
}

const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/** Webcam layout at source time s: { mode, amount 0..1 } or null (= the normal corner bubble). */
export function cameraLayoutAt(list, s) {
  for (const o of list || []) {
    if (o.type !== 'camera' || s < o.start || s > o.end) continue;
    const ease = Math.min(CAMERA_EASE, (o.end - o.start) / 2);
    const k = ease > 0 ? Math.min((s - o.start) / ease, (o.end - s) / ease, 1) : 1;
    return { mode: o.mode, amount: easeInOut(clamp(k, 0, 1)) };
  }
  return null;
}

let scratch = null;

/**
 * Content-attached overlays, drawn inside the screen frame's clip (after the screen, before cursor effects).
 * @param {(p:{x,y})=>{x,y}} toCanvas  screen-normalized point -> canvas pixels (crop + zoom applied)
 */
export function drawContentOverlays(ctx, active, { screen, toCanvas, m, zoomFactor }) {
  const scaleW = 1 + (zoomFactor - 1) * 0.6;
  for (const { o, alpha } of active) {
    if (o.type === 'blur') {
      const a = toCanvas({ x: o.x, y: o.y });
      const b = toCanvas({ x: o.x + o.w, y: o.y + o.h });
      const w = b.x - a.x;
      const h = b.y - a.y;
      if (w < 1 || h < 1) continue;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(a.x, a.y, w, h, Math.min(w, h) * 0.12);
      ctx.clip();
      if (screen.src) {
        // Average into big cells, then scale up smoothly: soft look, and the detail is gone for good.
        const cell = Math.max(4, m * (0.01 + 0.035 * o.amount) * zoomFactor);
        const cw = Math.max(1, Math.round(w / cell));
        const ch = Math.max(1, Math.round(h / cell));
        if (!scratch) scratch = new OffscreenCanvas(cw, ch);
        if (scratch.width < cw || scratch.height < ch) {
          scratch.width = Math.max(scratch.width, cw);
          scratch.height = Math.max(scratch.height, ch);
        }
        const sc = scratch.getContext('2d');
        sc.imageSmoothingEnabled = true;
        sc.imageSmoothingQuality = 'high';
        sc.clearRect(0, 0, cw, ch);
        sc.drawImage(screen.src, o.x * screen.w, o.y * screen.h, o.w * screen.w, o.h * screen.h, 0, 0, cw, ch);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(scratch, 0, 0, cw, ch, a.x, a.y, w, h);
      } else {
        ctx.fillStyle = '#555';
        ctx.fillRect(a.x, a.y, w, h);
      }
      ctx.restore();
    }
  }
  for (const { o, alpha } of active) {
    if (o.type !== 'box' && o.type !== 'arrow') continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = m * 0.01;
    ctx.strokeStyle = o.color;
    ctx.fillStyle = o.color;
    const lw = Math.max(1.5, o.width * m * scaleW);
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (o.type === 'box') {
      const a = toCanvas({ x: o.x, y: o.y });
      const b = toCanvas({ x: o.x + o.w, y: o.y + o.h });
      ctx.beginPath();
      ctx.roundRect(a.x, a.y, b.x - a.x, b.y - a.y, Math.min(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 0.1);
      ctx.stroke();
    } else {
      const p1 = toCanvas({ x: o.x1, y: o.y1 });
      const p2 = toCanvas({ x: o.x2, y: o.y2 });
      const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const head = Math.min(len * 0.6, lw * 4.5);
      const back = { x: p2.x - Math.cos(ang) * head * 0.8, y: p2.y - Math.sin(ang) * head * 0.8 };
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(back.x, back.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p2.x, p2.y);
      ctx.lineTo(p2.x - Math.cos(ang - 0.45) * head, p2.y - Math.sin(ang - 0.45) * head);
      ctx.lineTo(p2.x - Math.cos(ang + 0.45) * head, p2.y - Math.sin(ang + 0.45) * head);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

/** Layout of a text overlay on a W x H canvas (shared by drawing and preview hit-testing). */
export function textLayout(ctx, o, W, H) {
  const m = Math.min(W, H);
  const fontSize = Math.max(8, o.size * m);
  ctx.font = `${o.bold ? 700 : 500} ${fontSize}px "Segoe UI", system-ui, sans-serif`;
  const lines = String(o.text || ' ').split('\n');
  const widths = lines.map((l) => ctx.measureText(l).width);
  const lineH = fontSize * 1.25;
  const padX = fontSize * 0.55;
  const padY = fontSize * 0.3;
  const w = Math.max(...widths) + padX * 2;
  const h = lines.length * lineH + padY * 2;
  return { fontSize, lines, widths, lineH, padY, x: o.x * W - w / 2, y: o.y * H - h / 2, w, h };
}

/** Canvas-relative text overlays, drawn above the webcam and below captions. */
export function drawTextOverlays(ctx, active, W, H) {
  for (const { o, alpha } of active) {
    if (o.type !== 'text' || !o.text) continue;
    ctx.save();
    const L = textLayout(ctx, o, W, H);
    ctx.globalAlpha = alpha;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    if (o.background > 0) {
      ctx.globalAlpha = alpha * o.background;
      ctx.fillStyle = o.bgColor;
      ctx.beginPath();
      ctx.roundRect(L.x, L.y, L.w, L.h, L.fontSize * 0.35);
      ctx.fill();
      ctx.globalAlpha = alpha;
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = L.fontSize * 0.25;
    }
    ctx.fillStyle = o.color;
    L.lines.forEach((line, i) => ctx.fillText(line, L.x + L.w / 2, L.y + L.padY + L.lineH * (i + 0.5)));
    ctx.restore();
  }
}

/** Full-frame title cards (P2-17a), drawn over everything except captions and the watermark. */
export function drawTitleCards(ctx, active, W, H) {
  for (const { o, alpha } of active) {
    if (o.type !== 'title') continue;
    const m = Math.min(W, H);
    ctx.save();
    ctx.globalAlpha = alpha;
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, o.bg);
    g.addColorStop(1, o.bg2 || o.bg);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // gentle rise as it fades in
    const rise = (1 - alpha) * m * 0.02;
    ctx.fillStyle = o.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fit = (text, weight, size) => {
      let fs = size;
      ctx.font = `${weight} ${fs}px "Segoe UI", system-ui, sans-serif`;
      const w = ctx.measureText(text).width;
      if (w > W * 0.86) fs *= (W * 0.86) / w; // shrink long lines to fit
      ctx.font = `${weight} ${fs}px "Segoe UI", system-ui, sans-serif`;
      return fs;
    };
    const titleSize = o.title ? fit(o.title, 800, m * 0.11) : 0;
    const subSize = o.subtitle ? m * 0.045 : 0;
    const gap = o.title && o.subtitle ? m * 0.035 : 0;
    const top = H / 2 - (titleSize + gap + subSize) / 2 + rise;
    if (o.title) {
      fit(o.title, 800, m * 0.11);
      ctx.fillText(o.title, W / 2, top + titleSize / 2);
    }
    if (o.subtitle) {
      const fs = fit(o.subtitle, 500, subSize);
      ctx.globalAlpha = alpha * 0.85;
      ctx.fillText(o.subtitle, W / 2, top + titleSize + gap + fs / 2);
    }
    ctx.restore();
  }
}
