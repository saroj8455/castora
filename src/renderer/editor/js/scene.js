// Per-frame scene state at a SOURCE time: crop, zoom viewport, cursor, clicks.
// Shared by the live preview and the exporter so both render identically.
import { zoomAt, viewRect } from './timeline-model.js';
import { ASPECTS } from './defaults.js';
import { captionAt } from './captions.js';
import { overlaysAt, cameraLayoutAt } from './overlays.js';

const FULL = { x: 0, y: 0, w: 1, h: 1 };

export function sceneAt(s, edits, cursor) {
  const crop = edits.crop || FULL;
  const st = edits.style;
  let view = FULL;
  let zoomAmount = 0;

  const z = zoomAt(edits.zooms, s, st.zoom.ease);
  if (z) {
    let center = { x: z.seg.x, y: z.seg.y };
    if (z.seg.follow && cursor && cursor.available) {
      cursor.cameraTrackFor(st.zoom.follow);
      center = cursor.cameraAt(s) || center;
    }
    const inCrop = { x: (center.x - crop.x) / crop.w, y: (center.y - crop.y) / crop.h };
    view = viewRect(z.seg.scale, inCrop, z.amount);
    zoomAmount = z.amount;
  }

  const hasCursor = cursor && cursor.available;
  return {
    crop,
    view,
    zoomAmount,
    caption: captionAt(edits.captions, s),
    overlays: overlaysAt(edits.overlays, s),
    cameraLayout: cameraLayoutAt(edits.overlays, s),
    cursor: hasCursor && st.cursor.highlight ? cursor.rawAt(s) : null,
    clicks: hasCursor && st.cursor.clickEffect ? cursor.recentClicks(s) : [],
  };
}

/** Output canvas size for a given shorter side (e.g. 1080), always even numbers. */
export function outputSize(style, media, crop, shortSide) {
  const c = crop || FULL;
  const preset = ASPECTS.find((a) => a.id === style.aspect);
  const ratio = (preset && preset.ratio) || (media.width * c.w) / (media.height * c.h);
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  return ratio >= 1 ? { width: even(shortSide * ratio), height: even(shortSide) } : { width: even(shortSide), height: even(shortSide / ratio) };
}
