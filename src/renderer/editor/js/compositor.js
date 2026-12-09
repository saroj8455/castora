// Canvas2D compositor: background -> framed screen (crop + zoom) -> blur/box/arrow overlays -> cursor
// effects -> webcam -> text overlays -> title cards -> captions -> watermark.
// Resolution independent: every size is relative to the canvas, so the 640px preview and a
// 4K export produce the same picture. The static layer (background + frame shadow) is cached.
import { GRADIENTS, WALLPAPERS } from './defaults.js';
import { drawContentOverlays, drawTextOverlays, drawTitleCards } from './overlays.js';

function superellipsePath(ctx, x, y, w, h, n = 4.5) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const a = w / 2;
  const b = h / 2;
  const steps = 72;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const px = cx + a * Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
    const py = cy + b * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function shapePath(ctx, shape, x, y, w, h, roundness) {
  if (shape === 'circle') {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (shape === 'squircle') {
    superellipsePath(ctx, x, y, w, h, 3 + (1 - roundness) * 6);
  } else {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(w, h) * roundness);
  }
}

function drawBackground(ctx, W, H, bg, image) {
  if (bg.type === 'solid') {
    ctx.fillStyle = bg.color;
    ctx.fillRect(0, 0, W, H);
  } else if (bg.type === 'gradient') {
    const g = GRADIENTS.find((x) => x.id === bg.gradient) || GRADIENTS[0];
    const ang = (g.angle * Math.PI) / 180;
    const r = Math.hypot(W, H) / 2;
    const dx = Math.cos(ang) * r;
    const dy = Math.sin(ang) * r;
    const grad = ctx.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy);
    grad.addColorStop(0, g.colors[0]);
    grad.addColorStop(1, g.colors[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  } else if (bg.type === 'image' && image) {
    const s = Math.max(W / image.width, H / image.height);
    const w = image.width * s;
    const h = image.height * s;
    if (bg.blur > 0) ctx.filter = `blur(${Math.round(bg.blur * Math.min(W, H) * 0.03)}px)`;
    // overdraw edges a bit so blur doesn't reveal transparent borders
    const pad = bg.blur > 0 ? Math.min(W, H) * 0.05 : 0;
    ctx.drawImage(image, (W - w) / 2 - pad, (H - h) / 2 - pad, w + 2 * pad, h + 2 * pad);
    ctx.filter = 'none';
  } else {
    const wp = WALLPAPERS.find((x) => x.id === bg.wallpaper) || WALLPAPERS[0];
    ctx.fillStyle = wp.base;
    ctx.fillRect(0, 0, W, H);
    const m = Math.max(W, H);
    for (const [bx, by, br, color] of wp.blobs) {
      const grad = ctx.createRadialGradient(bx * W, by * H, 0, bx * W, by * H, br * m);
      grad.addColorStop(0, color + 'CC');
      grad.addColorStop(1, color + '00');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }
  }
}

export class Compositor {
  constructor() {
    this.cache = null;
    this.cacheKey = '';
  }

  /** Frame rectangle (where the screen recording is drawn) on a W x H canvas. */
  frameRect(W, H, style, srcW, srcH, crop) {
    const m = Math.min(W, H);
    const pad = style.frame.padding * m;
    const availW = W - 2 * pad;
    const availH = H - 2 * pad;
    const aspect = (srcW * crop.w) / (srcH * crop.h);
    let w;
    let h;
    if (availW / availH > aspect) {
      h = availH;
      w = h * aspect;
    } else {
      w = availW;
      h = w / aspect;
    }
    return { x: (W - w) / 2, y: (H - h) / 2, w, h, r: style.frame.radius * m };
  }

  _staticLayer(W, H, style, frame, bgImage) {
    const key = JSON.stringify([W, H, style.background, style.frame.shadow, frame, bgImage ? bgImage.__id : 0]);
    if (this.cache && this.cacheKey === key) return this.cache;
    const canvas = this.cache && this.cache.width === W && this.cache.height === H ? this.cache : new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    drawBackground(ctx, W, H, style.background, bgImage);
    if (style.frame.shadow > 0) {
      const m = Math.min(W, H);
      ctx.save();
      ctx.shadowColor = `rgba(0,0,0,${0.25 + 0.35 * style.frame.shadow})`;
      ctx.shadowBlur = m * 0.06 * style.frame.shadow;
      ctx.shadowOffsetY = m * 0.015 * style.frame.shadow;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.roundRect(frame.x, frame.y, frame.w, frame.h, frame.r);
      ctx.fill();
      ctx.restore();
    }
    this.cache = canvas;
    this.cacheKey = key;
    return canvas;
  }

  /**
   * @param {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D} ctx
   * @param {number} W @param {number} H
   * @param {object} f { style, scene, screen:{src,w,h}, camera?:{src,w,h}, bgImage? }
   */
  render(ctx, W, H, f) {
    const { style, scene, screen, camera } = f;
    const { crop, view } = scene;
    const frame = this.frameRect(W, H, style, screen.w, screen.h, crop);
    const m = Math.min(W, H);

    ctx.drawImage(this._staticLayer(W, H, style, frame, f.bgImage), 0, 0);

    // --- screen (crop + zoom viewport) ---
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(frame.x, frame.y, frame.w, frame.h, frame.r);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    if (screen.src) {
      const sx = (crop.x + view.x * crop.w) * screen.w;
      const sy = (crop.y + view.y * crop.h) * screen.h;
      const sw = view.w * crop.w * screen.w;
      const sh = view.h * crop.h * screen.h;
      // P1-15a: a window resized while recording changes the video's frame size mid-stream. Every frame
      // is fitted (centred, aspect kept) into the first frame's size (screen.w/h), so the layout never
      // jumps; letterboxFit() is the same mapping the cursor model applies to window recordings.
      const fw = screen.src.videoWidth || screen.src.displayWidth || screen.src.width || screen.w;
      const fh = screen.src.videoHeight || screen.src.displayHeight || screen.src.height || screen.h;
      const k = Math.min(screen.w / fw, screen.h / fh);
      const ox = (screen.w - fw * k) / 2;
      const oy = (screen.h - fh * k) / 2;
      if (ox > 0.5 || oy > 0.5) {
        ctx.fillStyle = '#000';
        ctx.fillRect(frame.x, frame.y, frame.w, frame.h);
      }
      ctx.drawImage(screen.src, (sx - ox) / k, (sy - oy) / k, sw / k, sh / k, frame.x, frame.y, frame.w, frame.h);
    } else {
      ctx.fillStyle = '#111';
      ctx.fillRect(frame.x, frame.y, frame.w, frame.h);
    }

    // --- cursor effects (drawn over the cursor baked into the video) ---
    const toCanvas = (p) => {
      const cx = (p.x - crop.x) / crop.w;
      const cy = (p.y - crop.y) / crop.h;
      return { x: frame.x + ((cx - view.x) / view.w) * frame.w, y: frame.y + ((cy - view.y) / view.h) * frame.h };
    };
    const zoomFactor = 1 / view.w;
    if (scene.overlays && scene.overlays.length) drawContentOverlays(ctx, scene.overlays, { screen, toCanvas, m, zoomFactor });
    const cs = style.cursor;
    if (scene.cursor) {
      const p = toCanvas(scene.cursor);
      const r = m * 0.03 * cs.highlightSize * (1 + (zoomFactor - 1) * 0.6);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, cs.highlightColor + '73');
      g.addColorStop(0.7, cs.highlightColor + '40');
      g.addColorStop(1, cs.highlightColor + '00');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const c of scene.clicks) {
      const p = toCanvas({ x: c.nx, y: c.ny });
      const k = c.age / 0.6;
      const r = m * 0.012 * (1 + k * 2.2) * (1 + (zoomFactor - 1) * 0.6);
      ctx.strokeStyle = cs.clickColor;
      ctx.globalAlpha = (1 - k) * 0.9;
      ctx.lineWidth = Math.max(1.5, m * 0.004);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // --- webcam ---
    const cam = style.camera;
    const layout = scene.cameraLayout; // P2-15: { mode: fullscreen|hidden, amount 0..1 } or null
    const hiddenFully = layout && layout.mode === 'hidden' && layout.amount >= 0.999;
    if (camera && camera.src && cam.visible && !hiddenFully) {
      const shrink = cam.shrinkOnZoom ? 1 - 0.3 * scene.zoomAmount * (layout && layout.mode === 'fullscreen' ? 1 - layout.amount : 1) : 1;
      const size = cam.size * m * shrink;
      let w = cam.shape === 'landscape' ? size * (16 / 9) : size;
      let h = size;
      const margin = cam.margin * m;
      const left = cam.position.endsWith('left');
      const top = cam.position.startsWith('top');
      let x = (left ? margin : W - margin - w) + cam.offsetX * W;
      let y = (top ? margin : H - margin - h) + cam.offsetY * H;
      // Layout transitions. While one runs (or holds) the bubble is drawn as a rounded rect whose
      // radius eases to 0 (fullscreen) or scales/fades away (hidden); amount 0 = the exact normal shape.
      let path = (c) => shapePath(c, cam.shape, x, y, w, h, cam.roundness);
      let alpha = 1;
      if (layout && layout.amount > 0) {
        const a = layout.amount;
        const r0 = cam.shape === 'circle' ? Math.min(w, h) / 2 : cam.shape === 'squircle' ? Math.min(w, h) * 0.3 : Math.min(w, h) * cam.roundness;
        let r = r0;
        if (layout.mode === 'fullscreen') {
          const lerp = (p, q) => p + (q - p) * a;
          [x, y, w, h] = [lerp(x, 0), lerp(y, 0), lerp(w, W), lerp(h, H)];
          r = lerp(r0, 0);
        } else {
          const k = 1 - 0.25 * a;
          [x, y, w, h, r] = [x + (w * (1 - k)) / 2, y + (h * (1 - k)) / 2, w * k, h * k, r0 * k];
          alpha = 1 - a;
        }
        path = (c) => {
          c.beginPath();
          c.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
        };
      }
      ctx.save();
      ctx.globalAlpha = alpha;

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = m * 0.03;
      ctx.shadowOffsetY = m * 0.008;
      path(ctx);
      ctx.fillStyle = '#000';
      ctx.fill();
      ctx.restore();

      ctx.save();
      path(ctx);
      ctx.clip();
      // cover-fit the camera frame into the shape
      const s = Math.max(w / camera.w, h / camera.h);
      const sw = w / s;
      const sh = h / s;
      const sx = (camera.w - sw) / 2;
      const sy = (camera.h - sh) / 2;
      if (cam.mirror) {
        ctx.translate(x + w, y);
        ctx.scale(-1, 1);
        ctx.drawImage(camera.src, sx, sy, sw, sh, 0, 0, w, h);
      } else {
        ctx.drawImage(camera.src, sx, sy, sw, sh, x, y, w, h);
      }
      ctx.restore();

      if (cam.border > 0) {
        ctx.save();
        path(ctx);
        ctx.lineWidth = cam.border * size * (layout && layout.mode === 'fullscreen' ? 1 - layout.amount : 1);
        ctx.strokeStyle = cam.borderColor;
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore(); // globalAlpha
    }

    if (scene.overlays && scene.overlays.length) {
      drawTextOverlays(ctx, scene.overlays, W, H);
      drawTitleCards(ctx, scene.overlays, W, H);
    }
    if (scene.caption && f.captionStyle) this.drawCaption(ctx, W, H, scene.caption, f.captionStyle);
    if (f.watermark) this.drawWatermark(ctx, W, H);
  }

  /** "Made with Castora" badge, only when licensing is enforced and the trial/key has run out (P6-04). */
  drawWatermark(ctx, W, H) {
    const m = Math.min(W, H);
    const fontSize = Math.max(9, m * 0.026);
    const pad = fontSize * 0.6;
    ctx.save();
    ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    const text = 'Made with Castora';
    const dot = fontSize * 0.7;
    const w = ctx.measureText(text).width + dot + pad * 3;
    const h = fontSize + pad * 1.4;
    const x = W - w - m * 0.025;
    const y = H - h - m * 0.025;
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = 'rgba(17, 17, 24, 0.72)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
    ctx.fill();
    const g = ctx.createLinearGradient(x + pad, y, x + pad + dot, y + h);
    g.addColorStop(0, '#4F46E5');
    g.addColorStop(1, '#9333EA');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x + pad + dot / 2, y + h / 2, dot / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(text, x + pad * 2 + dot, y + h / 2 + 0.5);
    ctx.restore();
  }

  /** Caption phrase with the currently spoken word highlighted; wraps to max 2 lines. */
  drawCaption(ctx, W, H, caption, cs) {
    const m = Math.min(W, H);
    const fontSize = Math.max(10, cs.size * m);
    ctx.save();
    ctx.font = `700 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    const space = ctx.measureText(' ').width;
    const maxW = W * 0.84;
    const lines = [[]];
    let lineW = 0;
    caption.words.forEach((text, i) => {
      const w = ctx.measureText(text).width;
      if (lineW > 0 && lineW + space + w > maxW && lines.length < 2) {
        lines.push([]);
        lineW = 0;
      }
      lines[lines.length - 1].push({ text, w, i });
      lineW += (lineW > 0 ? space : 0) + w;
    });
    const lineH = fontSize * 1.3;
    const widths = lines.map((l) => l.reduce((s, x) => s + x.w, 0) + space * Math.max(0, l.length - 1));
    const boxW = Math.max(...widths) + fontSize * 1.1;
    const boxH = lines.length * lineH + fontSize * 0.5;
    const cx = W / 2;
    const top = cs.position === 'top' ? m * 0.06 : cs.position === 'middle' ? (H - boxH) / 2 : H - m * 0.06 - boxH;
    if (cs.background > 0) {
      ctx.fillStyle = `rgba(0,0,0,${cs.background})`;
      ctx.beginPath();
      ctx.roundRect(cx - boxW / 2, top, boxW, boxH, fontSize * 0.35);
      ctx.fill();
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = fontSize * 0.25;
    }
    lines.forEach((line, li) => {
      let x = cx - widths[li] / 2;
      const y = top + fontSize * 0.25 + lineH * (li + 0.5);
      for (const word of line) {
        ctx.fillStyle = word.i === caption.active ? cs.highlight : cs.color;
        ctx.fillText(word.text, x, y);
        x += word.w + space;
      }
    });
    ctx.restore();
  }
}
