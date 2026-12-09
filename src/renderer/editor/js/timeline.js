// Timeline UI (DOM): ruler, clip track, zoom track, playhead. Everything is drawn in OUTPUT time.
import { el, formatTime } from './ui.js';
import {
  outputDuration,
  clipOutputStart,
  clipOutputLength,
  clipSpeed,
  trimClip,
  sourceRangeToOutputPieces,
  outputToSource,
  normalizeZooms,
  clamp,
} from './timeline-model.js';

import { OVERLAY_TYPES } from './overlays.js';

const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

export class Timeline {
  /**
   * @param {HTMLElement} root
   * @param {object} o { store, mediaDuration, onSeek(t), onSelect(sel), onAddZoom(outputT), getTime() }
   */
  constructor(root, o) {
    Object.assign(this, o);
    this.root = root;
    this.pps = 60; // pixels per second
    this.selection = null; // { type: 'clip'|'zoom', id }
    this.scroll = el('div', { class: 'tl-scroll' });
    this.content = el('div', { class: 'tl-content' });
    this.ruler = el('div', { class: 'tl-ruler' });
    this.clipRow = el('div', { class: 'tl-row tl-clips' });
    this.zoomRow = el('div', { class: 'tl-row tl-zooms' });
    this.overlayRow = el('div', { class: 'tl-row tl-overlays' });
    this.playhead = el('div', { class: 'tl-playhead' }, [el('div', { class: 'tl-playhead-knob' })]);
    this.content.append(this.ruler, this.clipRow, this.zoomRow, this.overlayRow, this.playhead);
    this.scroll.append(this.content);
    const labels = el('div', { class: 'tl-labels' }, [
      el('div', { class: 'tl-label-ruler' }),
      el('div', { class: 'tl-label', text: 'Clip' }),
      el('div', { class: 'tl-label', text: 'Zoom' }),
      (this.overlayLabel = el('div', { class: 'tl-label', text: 'Overlay' })),
    ]);
    root.append(labels, this.scroll);

    this._bindScrub(this.ruler);
    this._bindScrub(this.playhead);
    this.clipRow.addEventListener('pointerdown', (e) => {
      if (e.target === this.clipRow) {
        this.select(null);
        this.onSeek(this._timeAt(e));
      }
    });
    this.zoomRow.addEventListener('pointerdown', (e) => {
      if (e.target === this.zoomRow) {
        this.select(null);
        this.onSeek(this._timeAt(e));
      }
    });
    this.zoomRow.addEventListener('dblclick', (e) => {
      if (e.target === this.zoomRow) this.onAddZoom(this._timeAt(e));
    });
    this.zoomRow.title = 'Double-click to add a zoom';
    this.overlayRow.addEventListener('pointerdown', (e) => {
      if (e.target === this.overlayRow) {
        this.select(null);
        this.onSeek(this._timeAt(e));
      }
    });
    this.overlayRow.addEventListener('dblclick', (e) => {
      if (e.target === this.overlayRow && this.onAddOverlay) this.onAddOverlay('text', this._timeAt(e));
    });
    this.overlayRow.title = 'Double-click to add text (T). More overlay types in the Overlays tab';
    this.scroll.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.setZoom(this.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    }, { passive: false });
  }

  get edits() {
    return this.store.get();
  }

  _timeAt(e) {
    const rect = this.content.getBoundingClientRect();
    return clamp((e.clientX - rect.left) / this.pps, 0, outputDuration(this.edits.clips));
  }

  // Drag listeners live on window: the timeline DOM is rebuilt on every state change,
  // so the element that started a drag may be replaced mid-drag.
  _track(onMove, onEnd) {
    const move = (ev) => onMove(ev);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onEnd && onEnd();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  _bindScrub(node) {
    node.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onSeek(this._timeAt(e));
      this._track((ev) => this.onSeek(this._timeAt(ev)));
    });
  }

  /** Generic horizontal drag helper: calls onMove(deltaSeconds), onEnd(). */
  _drag(_node, e, onMove, onEnd) {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    this._track((ev) => onMove((ev.clientX - x0) / this.pps), onEnd);
  }

  select(sel) {
    this.selection = sel;
    this.onSelect(sel);
    this.render();
  }

  setZoom(pps) {
    const t = this.getTime();
    this.pps = clamp(pps, 8, 400);
    this.render();
    // keep the playhead in view after zooming
    this.scroll.scrollLeft = Math.max(0, t * this.pps - this.scroll.clientWidth / 2);
  }

  fit() {
    const dur = outputDuration(this.edits.clips) || 1;
    this.setZoom((this.scroll.clientWidth - 40) / dur);
  }

  setTime(t, follow) {
    const x = t * this.pps;
    this.playhead.style.transform = `translateX(${x}px)`;
    if (follow) {
      const { scrollLeft, clientWidth } = this.scroll;
      if (x < scrollLeft || x > scrollLeft + clientWidth - 40) this.scroll.scrollLeft = x - 40;
    }
  }

  render() {
    const { clips, zooms } = this.edits;
    const dur = outputDuration(clips);
    const width = Math.max(this.scroll.clientWidth, dur * this.pps + 120);
    this.content.style.width = `${width}px`;

    // ruler
    this.ruler.replaceChildren();
    const step = TICK_STEPS.find((s) => s * this.pps >= 70) || 600;
    for (let t = 0; t <= dur + 1e-6; t += step) {
      this.ruler.append(el('div', { class: 'tl-tick', style: `left:${t * this.pps}px` }, [formatTime(t, step < 1)]));
    }

    // clips
    this.clipRow.replaceChildren();
    clips.forEach((c, i) => {
      const start = clipOutputStart(clips, i);
      const len = clipOutputLength(c);
      const speed = clipSpeed(c);
      const speedText = speed !== 1 ? ` · ${speed}x` : '';
      const audioText = c.muted ? ' · 🔇' : Number.isFinite(c.volume) && c.volume !== 1 ? ` · 🔊${Math.round(c.volume * 100)}%` : '';
      const selected = this.selection && this.selection.type === 'clip' && this.selection.id === c.id;
      const node = el('div', {
        class: `tl-clip${selected ? ' selected' : ''}${speed !== 1 ? ' speed' : ''}`,
        style: `left:${start * this.pps}px;width:${Math.max(2, len * this.pps)}px`,
        title: `${formatTime(len, true)}${speedText} (source ${formatTime(c.start, true)}–${formatTime(c.end, true)})`,
      });
      const label = el('span', { class: 'tl-clip-label', text: formatTime(len, true) + speedText + audioText });
      const hl = el('div', { class: 'tl-handle left' });
      const hr = el('div', { class: 'tl-handle right' });
      node.append(hl, label, hr);
      node.addEventListener('pointerdown', (e) => {
        if (e.target === hl || e.target === hr) return;
        this.select({ type: 'clip', id: c.id });
        this.onSeek(this._timeAt(e));
      });
      for (const [h, edge] of [[hl, 'start'], [hr, 'end']]) {
        h.addEventListener('pointerdown', (e) => {
          this.select({ type: 'clip', id: c.id });
          const init = edge === 'start' ? c.start : c.end;
          const key = `trim-${c.id}-${edge}-${Date.now()}`;
          this._drag(h, e, (dt) => {
            this.store.update((d) => {
              const idx = d.clips.findIndex((x) => x.id === c.id);
              d.clips = trimClip(d.clips, idx, edge, init + dt * speed, this.mediaDuration); // dt is output time
            }, { key });
          });
        });
      }
      this.clipRow.append(node);
    });

    // zooms (source time -> output pieces)
    this.zoomRow.replaceChildren();
    for (const z of zooms) {
      const pieces = sourceRangeToOutputPieces(clips, z.start, z.end);
      const selected = this.selection && this.selection.type === 'zoom' && this.selection.id === z.id;
      pieces.forEach((p, pi) => {
        const node = el('div', {
          class: `tl-zoom${selected ? ' selected' : ''}${z.auto ? ' auto' : ''}`,
          style: `left:${p.start * this.pps}px;width:${Math.max(4, (p.end - p.start) * this.pps)}px`,
          title: `Zoom ${z.scale.toFixed(1)}x${z.follow ? ' · follows cursor' : ''}`,
        });
        const label = el('span', { class: 'tl-zoom-label', text: `${z.scale.toFixed(1)}x` });
        const hl = pi === 0 ? el('div', { class: 'tl-handle left' }) : null;
        const hr = pi === pieces.length - 1 ? el('div', { class: 'tl-handle right' }) : null;
        node.append(...[hl, label, hr].filter(Boolean));

        const key = () => `zoom-${z.id}-${Date.now()}`;
        node.addEventListener('pointerdown', (e) => {
          if (e.target === hl || e.target === hr) return;
          this.select({ type: 'zoom', id: z.id });
          const init = { start: z.start, end: z.end };
          const k = key();
          this._drag(node, e, (dt) => {
            this.store.update((d) => {
              const zz = d.zooms.find((x) => x.id === z.id);
              const len = init.end - init.start;
              zz.start = clamp(init.start + dt, 0, this.mediaDuration - len);
              zz.end = zz.start + len;
            }, { key: k });
          }, () => this.store.update((d) => (d.zooms = normalizeZooms(d.zooms)), { key: k }));
        });
        for (const [h, edge] of [[hl, 'start'], [hr, 'end']]) {
          if (!h) continue;
          h.addEventListener('pointerdown', (e) => {
            this.select({ type: 'zoom', id: z.id });
            const init = { start: z.start, end: z.end };
            const k = key();
            this._drag(h, e, (dt) => {
              this.store.update((d) => {
                const zz = d.zooms.find((x) => x.id === z.id);
                if (edge === 'start') zz.start = clamp(init.start + dt, 0, init.end - 0.5);
                else zz.end = clamp(init.end + dt, init.start + 0.5, this.mediaDuration);
              }, { key: k });
            }, () => this.store.update((d) => (d.zooms = normalizeZooms(d.zooms)), { key: k }));
          });
        }
        this.zoomRow.append(node);
      });
    }
    this._renderOverlays(clips);
    this.setTime(this.getTime(), false);
  }

  // Overlays (P2-17): source-time ranges like zooms, but they may overlap, so they stack in lanes.
  _renderOverlays(clips) {
    this.overlayRow.replaceChildren();
    const list = (this.edits.overlays || []).slice().sort((a, b) => a.start - b.start);
    const laneEnds = [];
    const lanes = new Map();
    for (const o of list) {
      let lane = laneEnds.findIndex((end) => end <= o.start);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = o.end;
      lanes.set(o.id, lane);
    }
    // up to 6 lanes; the row (and its label) grows instead of squeezing labels unreadably
    const n = Math.max(1, Math.min(6, laneEnds.length));
    const laneH = n === 1 ? 36 : 20;
    const rowH = `${Math.max(48, n * laneH + 10)}px`;
    this.overlayRow.style.height = rowH;
    this.overlayLabel.style.height = rowH;
    for (const o of list) {
      const lane = Math.min(lanes.get(o.id), n - 1);
      const pieces = sourceRangeToOutputPieces(clips, o.start, o.end);
      const selected = this.selection && this.selection.type === 'overlay' && this.selection.id === o.id;
      const type = OVERLAY_TYPES.find((t) => t.id === o.type);
      const name = o.type === 'title' ? o.title || 'Title card' : o.type === 'camera' ? (o.mode === 'hidden' ? 'Camera hidden' : 'Camera fullscreen') : o.type === 'text' ? (o.text || '').split('\n')[0].slice(0, 40) || 'Text' : type.label;
      pieces.forEach((p, pi) => {
        const node = el('div', {
          class: `tl-overlay ${o.type}${selected ? ' selected' : ''}`,
          style: `left:${p.start * this.pps}px;width:${Math.max(4, (p.end - p.start) * this.pps)}px;top:${6 + lane * laneH}px;height:${laneH - 2}px`,
          title: `${type.label}: ${name}`,
        });
        const label = el('span', { class: 'tl-overlay-label', text: `${type.icon} ${name}` });
        const hl = pi === 0 ? el('div', { class: 'tl-handle left' }) : null;
        const hr = pi === pieces.length - 1 ? el('div', { class: 'tl-handle right' }) : null;
        node.append(...[hl, label, hr].filter(Boolean));
        const k = () => `overlay-${o.id}-${Date.now()}`;
        node.addEventListener('pointerdown', (e) => {
          if (e.target === hl || e.target === hr) return;
          this.select({ type: 'overlay', id: o.id });
          const init = { start: o.start, end: o.end };
          const key = k();
          this._drag(node, e, (dt) => {
            this.store.update((d) => {
              const oo = d.overlays.find((x) => x.id === o.id);
              const len = init.end - init.start;
              oo.start = clamp(init.start + dt, 0, this.mediaDuration - len);
              oo.end = oo.start + len;
            }, { key });
          });
        });
        for (const [h, edge] of [[hl, 'start'], [hr, 'end']]) {
          if (!h) continue;
          h.addEventListener('pointerdown', (e) => {
            this.select({ type: 'overlay', id: o.id });
            const init = { start: o.start, end: o.end };
            const key = k();
            this._drag(h, e, (dt) => {
              this.store.update((d) => {
                const oo = d.overlays.find((x) => x.id === o.id);
                if (edge === 'start') oo.start = clamp(init.start + dt, 0, init.end - 0.2);
                else oo.end = clamp(init.end + dt, init.start + 0.2, this.mediaDuration);
              }, { key });
            });
          });
        }
        this.overlayRow.append(node);
      });
    }
  }

  /** Output time -> source time helper for callers. */
  sourceAt(t) {
    return outputToSource(this.edits.clips, t).source;
  }
}
