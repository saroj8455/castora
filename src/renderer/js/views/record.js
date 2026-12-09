// Record view: source picker, audio/camera options, countdown, start.
(function () {
  const { $, $all, el, sleep, toast } = App.util;

  const state = {
    sources: [],
    filter: 'screen',
    selectedId: null,
    settings: null,
    camPreview: null,
    micMeter: null, // { stream, ctx, raf }
  };

  async function init(settings) {
    state.settings = settings;
    $('#opt-system-audio').checked = settings.captureSystemAudio;
    $('#opt-mic').checked = settings.captureMic;
    $('#opt-camera').checked = settings.captureCamera;

    $all('[data-source-filter]').forEach((b) =>
      b.addEventListener('click', () => {
        state.filter = b.dataset.sourceFilter;
        $all('[data-source-filter]').forEach((x) => x.classList.toggle('active', x === b));
        renderSources();
      })
    );
    $('#btn-refresh-sources').addEventListener('click', loadSources);
    $('#btn-area').addEventListener('click', selectArea);
    $('#btn-area-clear').addEventListener('click', () => setRegion(null));
    $('#btn-record').addEventListener('click', () => App.controller.start());

    $('#opt-system-audio').addEventListener('change', saveOptions);
    $('#opt-mic').addEventListener('change', () => {
      saveOptions();
      updateMicMeter();
    });
    $('#opt-camera').addEventListener('change', () => {
      saveOptions();
      updateCameraPreview();
    });
    $('#sel-mic').addEventListener('change', () => {
      saveOptions();
      updateMicMeter();
    });
    $('#sel-camera').addEventListener('change', () => {
      saveOptions();
      updateCameraPreview();
    });
    navigator.mediaDevices.addEventListener('devicechange', loadDevices);

    await Promise.all([loadSources(), loadDevices()]);
    updateCameraPreview();
    updateMicMeter();
  }

  async function saveOptions() {
    state.settings = await window.api.settings.update({
      captureSystemAudio: $('#opt-system-audio').checked,
      captureMic: $('#opt-mic').checked,
      captureCamera: $('#opt-camera').checked,
      micDeviceId: $('#sel-mic').value || null,
      cameraDeviceId: $('#sel-camera').value || null,
    });
  }

  // ---- sources ----
  async function loadSources() {
    try {
      state.sources = await window.api.capture.listSources();
    } catch (err) {
      toast(`Could not list sources: ${err.message}`, 'error');
      state.sources = [];
    }
    if (!state.sources.some((s) => s.id === state.selectedId)) {
      const firstScreen = state.sources.find((s) => s.type === 'screen');
      state.selectedId = firstScreen ? firstScreen.id : null;
    }
    renderSources();
  }

  function renderSources() {
    const grid = $('#source-grid');
    grid.replaceChildren();
    const items = state.sources.filter((s) => s.type === state.filter);
    if (!items.length) {
      grid.append(el('p', { class: 'muted', text: 'No sources found.' }));
      return;
    }
    for (const s of items) {
      const card = el(
        'button',
        {
          class: `source-card${s.id === state.selectedId ? ' selected' : ''}`,
          title: s.name,
          onclick: () => {
            if (state.selectedId !== s.id) setRegion(null);
            state.selectedId = s.id;
            renderSources();
          },
        },
        [
          el('img', { src: s.thumbnail, alt: '' }),
          el('span', { class: 'source-name' }, [
            s.appIcon ? el('img', { class: 'source-icon', src: s.appIcon, alt: '' }) : null,
            s.name,
          ]),
        ]
      );
      grid.append(card);
    }
    renderArea();
  }

  // ---- area (P1-11): the whole screen is still recorded; the area becomes the editor's crop ----
  async function selectArea() {
    const source = selectedSource();
    if (!source || source.type !== 'screen') return toast('Choose a screen first, then select an area on it.', 'error');
    const rect = await window.api.capture.selectRegion(source.displayId);
    if (rect) setRegion(rect);
  }

  function setRegion(rect) {
    state.region = rect;
    $('#btn-area-clear').classList.toggle('hidden', !rect);
    $('#area-text').textContent = rect
      ? `Area: ${Math.round(rect.w * 100)}% × ${Math.round(rect.h * 100)}% of the screen. You can still change it later with Crop in the editor.`
      : 'Full screen';
  }

  function renderArea() {
    const source = selectedSource();
    $('#area-section').classList.toggle('hidden', state.filter !== 'screen' && !(source && source.type === 'screen'));
  }

  function selectedSource() {
    const s = state.sources.find((x) => x.id === state.selectedId);
    return s ? { id: s.id, name: s.name, type: s.type, displayId: s.displayId } : null;
  }

  // ---- devices ----
  async function ensureDeviceLabels() {
    // Device labels are empty until a media permission was granted once.
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (devices.some((d) => d.label)) return devices;
    for (const constraints of [{ audio: true }, { video: true }]) {
      try {
        const s = await navigator.mediaDevices.getUserMedia(constraints);
        s.getTracks().forEach((t) => t.stop());
      } catch {
        /* device type not present */
      }
    }
    return navigator.mediaDevices.enumerateDevices();
  }

  async function loadDevices() {
    const devices = await ensureDeviceLabels();
    fillSelect('#sel-mic', devices.filter((d) => d.kind === 'audioinput'), state.settings.micDeviceId, 'No microphone');
    fillSelect('#sel-camera', devices.filter((d) => d.kind === 'videoinput'), state.settings.cameraDeviceId, 'No camera');
  }

  function fillSelect(sel, devices, preferredId, emptyLabel) {
    const select = $(sel);
    select.replaceChildren();
    if (!devices.length) {
      select.append(el('option', { value: '', text: emptyLabel }));
      select.disabled = true;
      return;
    }
    select.disabled = false;
    for (const d of devices) {
      select.append(el('option', { value: d.deviceId, text: d.label || 'Unnamed device' }));
    }
    if (preferredId && devices.some((d) => d.deviceId === preferredId)) select.value = preferredId;
  }

  // ---- previews ----
  async function updateCameraPreview() {
    stopCameraPreview();
    const video = $('#camera-preview');
    if (!$('#opt-camera').checked || $('#sel-camera').disabled) {
      video.classList.add('hidden');
      return;
    }
    try {
      const id = $('#sel-camera').value;
      state.camPreview = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: id ? { exact: id } : undefined, width: 640, height: 360 },
      });
      video.srcObject = state.camPreview;
      video.classList.remove('hidden');
    } catch (err) {
      toast(`Camera unavailable: ${err.message}`, 'error');
      video.classList.add('hidden');
    }
  }

  function stopCameraPreview() {
    if (state.camPreview) state.camPreview.getTracks().forEach((t) => t.stop());
    state.camPreview = null;
    $('#camera-preview').srcObject = null;
  }

  async function updateMicMeter() {
    stopMicMeter();
    const bar = $('#mic-level');
    bar.style.width = '0%';
    if (!$('#opt-mic').checked || $('#sel-mic').disabled) return;
    try {
      const id = $('#sel-mic').value;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: id ? { exact: id } : undefined } });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
        bar.style.width = `${Math.min(100, (peak / 128) * 160)}%`;
        state.micMeter.raf = requestAnimationFrame(tick);
      };
      state.micMeter = { stream, ctx, raf: 0 };
      tick();
    } catch (err) {
      toast(`Microphone unavailable: ${err.message}`, 'error');
    }
  }

  function stopMicMeter() {
    if (!state.micMeter) return;
    cancelAnimationFrame(state.micMeter.raf);
    state.micMeter.stream.getTracks().forEach((t) => t.stop());
    state.micMeter.ctx.close();
    state.micMeter = null;
  }

  // Release devices before recording (Windows may not share a camera between two streams).
  function releasePreviews() {
    stopCameraPreview();
    stopMicMeter();
  }

  function restorePreviews() {
    updateCameraPreview();
    updateMicMeter();
  }

  /** Options for Recorder.start(), or null if nothing is selected. */
  function getRecordingOptions() {
    const source = selectedSource();
    if (!source) return null;
    const s = state.settings;
    return {
      source,
      region: source.type === 'screen' ? state.region || null : null,
      systemAudio: $('#opt-system-audio').checked,
      mic: $('#opt-mic').checked && !$('#sel-mic').disabled,
      micDeviceId: $('#sel-mic').value || null,
      camera: $('#opt-camera').checked && !$('#sel-camera').disabled,
      cameraDeviceId: $('#sel-camera').value || null,
      fps: s.fps,
      videoBitsPerSecond: s.videoBitsPerSecond,
    };
  }

  async function countdown(seconds) {
    const overlay = $('#countdown');
    overlay.classList.remove('hidden');
    for (let i = seconds; i > 0; i--) {
      overlay.textContent = String(i);
      await sleep(1000);
    }
    overlay.classList.add('hidden');
  }

  App.views = App.views || {};
  App.views.record = {
    init,
    loadSources,
    getRecordingOptions,
    releasePreviews,
    restorePreviews,
    countdown,
    setSettings: (s) => (state.settings = s),
  };
})();
