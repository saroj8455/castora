// Main window bootstrap + recording controller (ties views, recorder and main-process commands).
(function () {
  const { $, $all, toast } = App.util;
  const recorder = new App.Recorder(window.api);
  let settings = null;

  function showView(name) {
    $all('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    $all('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${name}`));
    if (name === 'library') App.views.library.refresh();
    if (name === 'record') App.views.record.loadSources();
  }

  const controller = {
    async start() {
      if (recorder.state !== 'idle') return;
      const opts = App.views.record.getRecordingOptions();
      if (!opts) {
        showView('record');
        toast('Pick a screen or window to record first.', 'error');
        return;
      }
      $('#btn-record').disabled = true;
      try {
        App.views.record.releasePreviews();
        if (settings.countdownSeconds > 0) await App.views.record.countdown(settings.countdownSeconds);
        await window.api.window.enterRecordingMode();
        await App.util.sleep(300); // let the window finish minimizing
        await recorder.start(opts);
      } catch (err) {
        console.error(err);
        await window.api.window.exitRecordingMode();
        App.views.record.restorePreviews();
        toast(`Could not start recording: ${err.message}`, 'error');
      } finally {
        $('#btn-record').disabled = false;
      }
    },

    async stop() {
      try {
        const manifest = await recorder.stop();
        await window.api.window.exitRecordingMode();
        App.views.record.restorePreviews();
        if (manifest) {
          await controller.process(manifest.id);
          if (settings.openEditorAfterRecording) {
            await window.api.editor.open(manifest.id);
          }
          showView('library');
          toast('Recording saved.');
        }
      } catch (err) {
        console.error(err);
        await window.api.window.exitRecordingMode();
        toast(`Recording failed: ${err.message}`, 'error');
      }
    },

    /** Remux to MP4 + thumbnail (src/renderer/shared/postprocess.mjs). Failures are non-fatal. */
    async process(id) {
      const overlay = $('#processing');
      const text = $('#processing-text');
      overlay.classList.remove('hidden');
      try {
        // Dynamic import works from classic scripts; path is relative to this file.
        const { postprocess } = await import('../shared/postprocess.mjs');
        await postprocess(window.api, id, (f, label) => (text.textContent = `${label} ${Math.round(f * 100)}%`));
      } catch (err) {
        console.error(err);
        toast(`Post-processing failed (the editor will retry): ${err.message}`, 'error');
      } finally {
        overlay.classList.add('hidden');
        text.textContent = 'Processing recording…';
      }
    },

    async cancel() {
      await recorder.cancel();
      await window.api.window.exitRecordingMode();
      App.views.record.restorePreviews();
      toast('Recording discarded.');
    },

    onSettingsChanged(s) {
      settings = s;
      App.views.record.setSettings(s);
    },
  };
  App.controller = controller;
  recorder.onAutoStop = () => controller.stop();
  recorder.onWarning = (msg) => {
    console.warn(`[recorder] ${msg}`);
    toast(msg, 'error');
    // the window is minimized while recording, so also show a system notification
    try {
      new Notification('Castora', { body: msg });
    } catch {}
  };

  // Commands from the control bar and global hotkeys (via main process).
  window.api.commands.onCommand(({ command }) => {
    switch (command) {
      case 'start':
        return controller.start();
      case 'stop':
        return controller.stop();
      case 'pause':
        return recorder.pause();
      case 'resume':
        return recorder.resume();
      case 'togglePause':
        return recorder.togglePause();
      case 'cancel':
        return controller.cancel();
    }
  });

  async function boot() {
    settings = await window.api.settings.get();
    $all('.nav-item').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
    App.views.library.init();
    await App.views.settings.init(settings);
    await App.views.record.init(settings);
    $('#hk-hint').textContent = settings.hotkeys.toggleRecording.replace('CommandOrControl', 'Ctrl');
  }

  boot().catch((err) => {
    console.error(err);
    toast(`Startup error: ${err.message}`, 'error');
  });
})();
