// Export dialog: options -> progress -> done. Options are remembered in settings.exportOptions.
// Quick export (P3-10): same pipeline with the remembered options, no save dialog, then copies the file.
import { runExport, codecSupport, RESOLUTIONS, QUALITIES, Cancelled } from './export.js';
import { outputSize } from './scene.js';
import { outputDuration } from './timeline-model.js';
import { el, toast, formatTime } from './ui.js';

const $ = (id) => document.getElementById(id);

const DEFAULTS = { format: 'mp4', codec: 'avc', resolution: 1080, fps: 60, quality: 'high', gifWidth: 640, gifFps: 15 };

function formatBytes(n) {
  const mb = n / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}

export function setupExport({ api, state, getEdits, pausePlayer }) {
  let opts = { ...DEFAULTS };
  let support = { avc: true, hevc: false, vp9: false }; // refreshed for the chosen output size
  let supportKey = '';
  let controller = null;
  let lastJob = null;

  api.settings.get().then((s) => (opts = { ...DEFAULTS, ...(s.exportOptions || {}) }));

  function seg(hostId, options, key) {
    const host = $(hostId);
    host.replaceChildren(
      ...options.map((o) =>
        el('button', {
          class: `seg-btn${opts[key] === o.id ? ' active' : ''}`,
          text: o.label,
          onclick: () => {
            opts[key] = o.id;
            renderForm();
          },
        })
      )
    );
  }

  function renderForm() {
    const isGif = opts.format === 'gif';
    seg('ex-format', [{ id: 'mp4', label: 'MP4' }, ...(support.vp9 ? [{ id: 'webm', label: 'WebM' }] : []), { id: 'gif', label: 'GIF' }], 'format');
    // P3-09: HEVC only where this machine has an encoder for it (checked at the chosen size)
    if (opts.format === 'mp4' && !support.hevc && opts.codec === 'hevc') opts.codec = 'avc';
    seg('ex-codec', [{ id: 'avc', label: 'H.264 (plays everywhere)' }, ...(support.hevc ? [{ id: 'hevc', label: 'HEVC (smaller files)' }] : [])], 'codec');
    $('ex-codec-field').classList.toggle('hidden', opts.format !== 'mp4' || !support.hevc);
    seg('ex-resolution', RESOLUTIONS, 'resolution');
    seg('ex-gif-width', [480, 640, 800, 1024].map((w) => ({ id: w, label: `${w}px` })), 'gifWidth');
    seg('ex-fps', isGif ? [10, 15, 20, 25].map((f) => ({ id: f, label: `${f} fps` })) : [24, 30, 60].map((f) => ({ id: f, label: `${f} fps` })), isGif ? 'gifFps' : 'fps');
    seg('ex-quality', QUALITIES, 'quality');
    document.querySelectorAll('.mp4-only').forEach((n) => n !== $('ex-codec-field') && n.classList.toggle('hidden', isGif));
    document.querySelectorAll('.gif-only').forEach((n) => n.classList.toggle('hidden', !isGif));

    const edits = getEdits();
    const dur = outputDuration(edits.clips);
    const size = isGif
      ? (() => {
          const r = outputSize(edits.style, state.project.media, edits.crop, 1000);
          return { width: opts.gifWidth, height: Math.round((opts.gifWidth * r.height) / r.width) };
        })()
      : outputSize(edits.style, state.project.media, edits.crop, opts.resolution);
    const key = `${size.width}x${size.height}`;
    if (!isGif && supportKey !== key) {
      supportKey = key;
      codecSupport(size.width, size.height).then((s) => {
        support = s;
        if (supportKey === key) renderForm();
      });
    }
    $('ex-summary').textContent = `${size.width}×${size.height} · ${isGif ? opts.gifFps : opts.fps} fps · ${formatTime(dur, true)} long${isGif && dur > 30 ? ' · long GIFs get very large' : ''}`;
  }

  function show(view) {
    $('export-form').classList.toggle('hidden', view !== 'form');
    $('export-progress').classList.toggle('hidden', view !== 'progress');
    $('export-done').classList.toggle('hidden', view !== 'done');
  }

  function open() {
    pausePlayer();
    renderForm();
    show('form');
    $('export-modal').classList.remove('hidden');
  }

  function close() {
    if (controller) return; // exporting: use Cancel
    $('export-modal').classList.add('hidden');
  }

  async function start(overrides, { quick = false } = {}) {
    const options = { ...opts, ...overrides };
    const exportOptions = { format: options.format, codec: options.codec, resolution: options.resolution, fps: options.format === 'gif' ? options.gifFps : options.fps, quality: options.quality, gifWidth: options.gifWidth };
    api.settings.update({ exportOptions: opts });
    await state.store.flush();
    controller = new AbortController();
    show('progress');
    $('ex-bar').style.width = '0%';
    $('ex-stage').textContent = 'Preparing…';
    $('ex-eta').textContent = '';
    try {
      const res = await runExport({
        api,
        project: state.project,
        edits: getEdits(),
        cursor: state.cursor,
        bgImage: getEdits().style.background.type === 'image' ? state.bgImage : null,
        options: exportOptions,
        quick,
        watermark: (await api.license.status()).watermark,
        signal: controller.signal,
        onProgress: (f, info) => {
          $('ex-bar').style.width = `${(f * 100).toFixed(1)}%`;
          if (info.stage) $('ex-stage').textContent = info.stage;
          $('ex-eta').textContent = info.eta != null ? `About ${Math.ceil(info.eta)} s left · ${Math.round(f * 100)}%` : `${Math.round(f * 100)}%`;
        },
      });
      controller = null;
      if (!res) {
        show('form');
        return null;
      }
      lastJob = res;
      $('ex-done-text').textContent = `Saved ${res.name} (${formatBytes(res.size)}, ${res.width}×${res.height})`;
      if (quick) {
        const copied = await api.exporter.copyFile(res.token).then((r) => r.mode === 'file', () => false);
        $('ex-done-text').textContent += copied ? ' and copied it. Paste it into a chat, an email or a folder.' : '.';
      }
      show('done');
      return res;
    } catch (err) {
      controller = null;
      show('form');
      if (err instanceof Cancelled || err.name === 'Cancelled') {
        toast('Export cancelled.');
        return null;
      }
      console.error(err);
      toast(`Export failed: ${err.message}`, 'error');
      throw err;
    }
  }

  async function quickExport() {
    if (controller) return;
    pausePlayer();
    $('export-modal').classList.remove('hidden');
    await start({}, { quick: true }).catch(() => {});
  }

  $('btn-export').addEventListener('click', open);
  $('btn-quick-export').addEventListener('click', quickExport);
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'e' || !$('export-modal').classList.contains('hidden')) return;
    e.preventDefault();
    if (e.shiftKey) quickExport();
    else open();
  });
  $('export-close').addEventListener('click', close);
  $('ex-start').addEventListener('click', () => start().catch(() => {}));
  $('ex-cancel').addEventListener('click', () => controller && controller.abort());
  $('ex-reveal').addEventListener('click', () => lastJob && api.exporter.reveal(lastJob.token));
  $('ex-open').addEventListener('click', () => lastJob && api.exporter.open(lastJob.token));
  $('ex-copy').addEventListener('click', async () => {
    if (!lastJob) return;
    try {
      const r = await api.exporter.copyFile(lastJob.token);
      toast(r.mode === 'file' ? 'Video copied. Paste it into a chat, an email or a folder.' : 'File path copied.');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $('ex-again').addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  // Used by `npm run selftest` to verify the export pipeline end to end.
  window.__castoraSelftestExport = (overrides) => start({ format: 'mp4', resolution: 720, fps: 30, quality: 'medium', ...overrides });
}
