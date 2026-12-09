// Library view: lists recordings with thumbnails; Edit opens the editor, Play is a quick preview.
(function () {
  const { $, el, formatDuration, formatBytes, toast } = App.util;

  async function refresh() {
    const list = $('#library-list');
    let items = [];
    try {
      items = await window.api.library.list();
    } catch (err) {
      toast(`Could not load library: ${err.message}`, 'error');
    }
    list.replaceChildren();
    if (!items.length) {
      list.append(el('p', { class: 'muted', text: 'No recordings yet. Make one from the Record tab.' }));
      return;
    }
    for (const item of items) list.append(renderItem(item));
  }

  function renderItem(item) {
    const created = new Date(item.createdAt);
    const duration = item.media && item.media.duration ? item.media.duration * 1000 : item.durationMs;
    const badges = [
      item.source?.type === 'window' ? 'Window' : 'Screen',
      item.audio?.system ? 'System audio' : null,
      item.audio?.mic ? 'Mic' : null,
      item.camera ? 'Webcam' : null,
      item.edits ? 'Edited' : null,
      item.recovered && !item.processed ? 'Recovered' : null,
    ].filter(Boolean);

    const thumb = item.urls.thumbnail
      ? el('img', { class: 'library-thumb', src: item.urls.thumbnail, alt: '' })
      : el('div', { class: 'library-thumb', text: item.processed ? 'No preview' : 'Not processed' });

    return el('div', { class: 'library-item' }, [
      thumb,
      el('div', { class: 'library-main' }, [
        el('div', { class: 'library-title', text: item.title || item.source?.name }),
        el('div', { class: 'muted small', text: `${created.toLocaleString()} · ${formatDuration(duration)} · ${formatBytes(item.sizeBytes)}` }),
        el('div', { class: 'badges' }, badges.map((b) => el('span', { class: 'badge', text: b }))),
      ]),
      el('div', { class: 'library-actions' }, [
        el('button', { class: 'btn btn-primary', text: 'Edit', onclick: () => window.api.editor.open(item.id) }),
        el('button', { class: 'btn', text: 'Play', onclick: () => openPlayer(item) }),
        el('button', { class: 'btn', text: 'Folder', title: 'Show in folder', onclick: () => window.api.library.reveal(item.id) }),
        el('button', {
          class: 'btn btn-danger',
          text: 'Delete',
          onclick: async () => {
            if (!confirm(`Delete this recording permanently?\n\n${item.dir}`)) return;
            await window.api.library.remove(item.id);
          },
        }),
      ]),
    ]);
  }

  // Raw (unprocessed) WebM has no duration header; seeking to the end once makes Chromium compute it.
  function fixWebmDuration(video) {
    return new Promise((resolve) => {
      if (Number.isFinite(video.duration)) return resolve();
      const onUpdate = () => {
        video.removeEventListener('timeupdate', onUpdate);
        video.currentTime = 0;
        resolve();
      };
      video.addEventListener('timeupdate', onUpdate);
      video.currentTime = 1e101;
    });
  }

  async function openPlayer(item) {
    const modal = $('#player-modal');
    const screen = $('#player-screen');
    const cam = $('#player-camera');
    $('#player-title').textContent = item.title || item.source?.name;

    screen.src = item.urls.screen || '';
    // separate mic track (P2-16a) plays alongside the screen video
    const mic = $('#player-mic');
    if (item.urls.mic) mic.src = item.urls.mic;
    else mic.removeAttribute('src');
    if (item.urls.camera) {
      cam.src = item.urls.camera;
      cam.classList.remove('hidden');
    } else {
      cam.removeAttribute('src');
      cam.classList.add('hidden');
    }
    modal.classList.remove('hidden');

    await new Promise((r) => screen.addEventListener('loadedmetadata', r, { once: true }));
    await fixWebmDuration(screen);
    if (item.urls.camera) {
      if (cam.readyState < 1) await new Promise((r) => cam.addEventListener('loadedmetadata', r, { once: true }));
      await fixWebmDuration(cam);
    }
    screen.play().catch(() => {});
  }

  function closePlayer() {
    const screen = $('#player-screen');
    const cam = $('#player-camera');
    const mic = $('#player-mic');
    screen.pause();
    cam.pause();
    mic.pause();
    screen.removeAttribute('src');
    cam.removeAttribute('src');
    mic.removeAttribute('src');
    screen.load();
    cam.load();
    mic.load();
    $('#player-modal').classList.add('hidden');
  }

  function init() {
    $('#btn-open-folder').addEventListener('click', () => window.api.library.openFolder());
    $('#btn-refresh-library').addEventListener('click', refresh);
    $('#player-close').addEventListener('click', closePlayer);
    $('#player-modal').addEventListener('click', (e) => {
      if (e.target.id === 'player-modal') closePlayer();
    });
    window.api.library.onChanged(() => {
      if (!$('#view-library').classList.contains('hidden')) refresh();
    });

    // Keep the webcam overlay in sync with the screen video.
    const screen = $('#player-screen');
    const cam = $('#player-camera');
    const mic = $('#player-mic');
    const sync = () => {
      if (mic.src && Math.abs(mic.currentTime - screen.currentTime) > 0.12) mic.currentTime = screen.currentTime;
      if (!cam.src || cam.classList.contains('hidden')) return;
      if (Math.abs(cam.currentTime - screen.currentTime) > 0.15) cam.currentTime = screen.currentTime;
    };
    screen.addEventListener('play', () => {
      sync();
      if (cam.src) cam.play().catch(() => {});
      if (mic.src) mic.play().catch(() => {});
    });
    screen.addEventListener('pause', () => {
      cam.pause();
      mic.pause();
    });
    // the video's own volume/mute controls drive the mic too
    screen.addEventListener('volumechange', () => {
      mic.volume = screen.volume;
      mic.muted = screen.muted;
    });
    screen.addEventListener('seeked', sync);
    screen.addEventListener('timeupdate', sync);
  }

  App.views = App.views || {};
  App.views.library = { init, refresh, openPlayer };
})();
