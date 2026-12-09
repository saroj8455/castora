// Interactive crop on the preview (P2-14). While active, the preview shows the WHOLE recording with
// the crop rectangle on top (dimmed outside, thirds grid, 8 handles); drag edges/corners to resize,
// inside to move. This is an editing view, not a visual effect, so it doesn't go through the compositor.
// Crop is stored as edits.crop {x,y,w,h} normalized to the recording (null = full frame).
const MIN = 0.1; // smallest crop, as a fraction of the recording
const FULL = { x: 0, y: 0, w: 1, h: 1 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Pure: apply a drag (dx, dy in normalized units) to a crop for a grabbed part. */
export function dragCrop(c0, part, dx, dy) {
  let { x, y, w, h } = c0;
  let r = x + w;
  let b = y + h;
  if (part === 'move') {
    x = clamp(x + dx, 0, 1 - w);
    y = clamp(y + dy, 0, 1 - h);
    return { x, y, w, h };
  }
  if (part.includes('w')) x = clamp(x + dx, 0, r - MIN);
  if (part.includes('e')) r = clamp(r + dx, x + MIN, 1);
  if (part.includes('n')) y = clamp(y + dy, 0, b - MIN);
  if (part.includes('s')) b = clamp(b + dy, y + MIN, 1);
  return { x, y, w: r - x, h: b - y };
}

/** Store form: full frame is null; values rounded so tiny float noise doesn't create a crop. */
export function cleanCrop(c) {
  const r = (v) => Math.round(v * 10000) / 10000;
  const out = { x: r(c.x), y: r(c.y), w: r(c.w), h: r(c.h) };
  return out.x === 0 && out.y === 0 && out.w === 1 && out.h === 1 ? null : out;
}

export class CropTool {
  /**
   * @param {object} o { canvas, store, getMedia(): {w,h}, requestDraw(), onToggle(active) }
   */
  constructor(o) {
    Object.assign(this, o);
    this.active = false;
  }

  toggle(on = !this.active) {
    this.active = on;
    this.onToggle(on);
    this.requestDraw();
  }

  // Where the whole recording sits on the canvas (contain-fit with a margin for the handles).
  _layout() {
    const { w, h } = this.getMedia();
    const W = this.canvas.width;
    const H = this.canvas.height;
    const pad = Math.min(W, H) * 0.04;
    const s = Math.min((W - 2 * pad) / w, (H - 2 * pad) / h);
    return { x: (W - w * s) / 2, y: (H - h * s) / 2, w: w * s, h: h * s };
  }

  _rect(L, c) {
    return { x: L.x + c.x * L.w, y: L.y + c.y * L.h, w: c.w * L.w, h: c.h * L.h };
  }

  /** @param {CanvasRenderingContext2D} ctx @param {CanvasImageSource|null} src */
  draw(ctx, src) {
    const W = this.canvas.width;
    const H = this.canvas.height;
    const L = this._layout();
    const c = this.store.get().crop || FULL;
    const R = this._rect(L, c);
    const m = Math.min(W, H);
    ctx.save();
    ctx.fillStyle = '#0b0b0f';
    ctx.fillRect(0, 0, W, H);
    if (src) ctx.drawImage(src, L.x, L.y, L.w, L.h);
    // dim outside the crop
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.rect(L.x, L.y, L.w, L.h);
    ctx.rect(R.x, R.y, R.w, R.h);
    ctx.fill('evenodd');
    // thirds + outline
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const k of [1 / 3, 2 / 3]) {
      ctx.moveTo(R.x + R.w * k, R.y);
      ctx.lineTo(R.x + R.w * k, R.y + R.h);
      ctx.moveTo(R.x, R.y + R.h * k);
      ctx.lineTo(R.x + R.w, R.y + R.h * k);
    }
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1.5, m * 0.003);
    ctx.strokeRect(R.x, R.y, R.w, R.h);
    // handles
    const hs = Math.max(8, m * 0.018);
    ctx.fillStyle = '#fff';
    for (const [hx, hy] of this._handles(R)) ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
    // size label
    const { w: mw, h: mh } = this.getMedia();
    const label = `${Math.round(c.w * mw)} × ${Math.round(c.h * mh)}`;
    ctx.font = `600 ${Math.max(11, m * 0.024)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(R.x + 6, R.y + 6, tw + 12, m * 0.024 + 10);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, R.x + 12, R.y + 11);
    ctx.restore();
  }

  _handles(R) {
    const xs = { w: R.x, c: R.x + R.w / 2, e: R.x + R.w };
    const ys = { n: R.y, c: R.y + R.h / 2, s: R.y + R.h };
    return [[xs.w, ys.n, 'nw'], [xs.c, ys.n, 'n'], [xs.e, ys.n, 'ne'], [xs.e, ys.c, 'e'], [xs.e, ys.s, 'se'], [xs.c, ys.s, 's'], [xs.w, ys.s, 'sw'], [xs.w, ys.c, 'w']];
  }

  /** Part of the crop under canvas point p ({x,y,k} with k = canvas px per css px), or null. */
  hit(p) {
    const L = this._layout();
    const R = this._rect(L, this.store.get().crop || FULL);
    const tol = 12 * p.k;
    for (const [hx, hy, part] of this._handles(R)) if (Math.abs(p.x - hx) < tol && Math.abs(p.y - hy) < tol) return part;
    // edges
    const inY = p.y > R.y && p.y < R.y + R.h;
    const inX = p.x > R.x && p.x < R.x + R.w;
    if (inY && Math.abs(p.x - R.x) < tol) return 'w';
    if (inY && Math.abs(p.x - R.x - R.w) < tol) return 'e';
    if (inX && Math.abs(p.y - R.y) < tol) return 'n';
    if (inX && Math.abs(p.y - R.y - R.h) < tol) return 's';
    return inX && inY ? 'move' : null;
  }

  static cursorFor(part) {
    return { move: 'move', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' }[part] || 'default';
  }

  /** Begin a drag at canvas point p; follow with pointer moves (canvas points). */
  startDrag(p, toCanvasPoint) {
    const part = this.hit(p);
    if (!part) return false;
    const L = this._layout();
    const c0 = { ...(this.store.get().crop || FULL) };
    const key = `crop-drag-${Date.now()}`;
    const move = (ev) => {
      const q = toCanvasPoint(ev);
      const next = dragCrop(c0, part, (q.x - p.x) / L.w, (q.y - p.y) / L.h);
      this.store.update((d) => (d.crop = cleanCrop(next)), { key });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return true;
  }
}
