// Settings view: output folder, countdown, quality, hotkeys, about.
(function () {
  const { $, toast } = App.util;

  function fill(s) {
    $('#set-output-dir').textContent = s.resolvedOutputDir;
    $('#set-countdown').value = String(s.countdownSeconds);
    $('#set-max-length').value = String(s.maxRecordingMinutes || 0);
    $('#set-fps').value = String(s.fps);
    $('#set-bitrate').value = String(s.videoBitsPerSecond);
    current = s;
    $('#set-hk-record').textContent = App.hotkeys.display(s.hotkeys.toggleRecording);
    $('#set-hk-pause').textContent = App.hotkeys.display(s.hotkeys.togglePause);
    $('#set-open-editor').checked = s.openEditorAfterRecording;
    $('#set-border').checked = s.showRecordingBorder !== false;
  }

  let current = null; // last settings shown

  // P1-14: click a shortcut button, press keys; saved immediately when valid.
  async function captureHotkey(btn) {
    if (btn.classList.contains('capturing')) return;
    const action = btn.dataset.action;
    const msg = $('#hk-msg');
    const hk = App.hotkeys;
    btn.textContent = 'Press keys…';
    btn.classList.add('capturing');
    msg.textContent = 'Esc cancels · Backspace turns this shortcut off';
    await window.api.settings.suspendHotkeys(true);
    const finish = async (accel) => {
      window.removeEventListener('keydown', onKey, true);
      btn.removeEventListener('blur', onBlur);
      btn.classList.remove('capturing');
      if (accel !== undefined) {
        const s = await save({ hotkeys: { [action]: accel } });
        fill(s);
        if (!(s.failedHotkeys || []).includes(accel)) msg.textContent = accel ? `Saved: ${hk.display(accel)}` : 'Shortcut turned off.';
        else msg.textContent = '';
      } else {
        await window.api.settings.suspendHotkeys(false);
        fill(current);
        msg.textContent = '';
      }
    };
    const onBlur = () => finish(undefined);
    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) return finish(undefined);
      if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.shiftKey) return finish('');
      const r = hk.fromKeyEvent(e);
      if (r.pending) return;
      if (r.error) return (msg.textContent = r.error);
      const clash = hk.conflict(current.hotkeys, action, r.accel);
      if (clash) return (msg.textContent = clash);
      finish(r.accel);
    };
    window.addEventListener('keydown', onKey, true);
    btn.addEventListener('blur', onBlur);
  }

  async function save(patch) {
    const s = await window.api.settings.update(patch);
    App.controller.onSettingsChanged(s);
    if (s.failedHotkeys && s.failedHotkeys.length) {
      toast(`Hotkey not available (used by another app?): ${s.failedHotkeys.join(', ')}`, 'error');
    }
    return s;
  }

  function renderLicense(st) {
    const t = $('#license-text');
    t.textContent = '';
    const strong = (s) => Object.assign(document.createElement('strong'), { textContent: s });
    if (st.state === 'licensed' || st.state === 'expired') {
      const who = [st.name, st.email].filter(Boolean).join(' · ');
      t.append(strong(st.state === 'licensed' ? `Castora ${st.plan[0].toUpperCase()}${st.plan.slice(1)}` : 'License expired'));
      t.append(` · licensed to ${who || 'you'} · ${st.expires ? (st.state === 'licensed' ? `valid until ${st.expires}` : `expired ${st.expires}`) : 'lifetime'} · key …${st.keyHint}`);
    } else if (st.state === 'trial') {
      t.append(strong(`Free trial: ${st.trialDaysLeft} day${st.trialDaysLeft === 1 ? '' : 's'} left`), ' · Everything is unlocked.');
    } else {
      t.append(strong('Trial ended'));
      t.append(st.enforced ? ' · Exports get a small "Made with Castora" watermark until you activate a license.' : ' · Everything keeps working.');
    }
    $('#btn-license-remove').classList.toggle('hidden', !(st.state === 'licensed' || st.state === 'expired'));
  }

  async function init(settings) {
    fill(settings);
    const info = await window.api.app.getInfo();
    $('#about-text').textContent =
      `${info.name} ${info.version} · Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}`;

    $('#btn-choose-output').addEventListener('click', async () => {
      const dir = await window.api.settings.chooseOutputDir();
      if (dir) {
        const s = await window.api.settings.get();
        fill(s);
        App.controller.onSettingsChanged(s);
      }
    });
    $('#set-open-editor').addEventListener('change', (e) => save({ openEditorAfterRecording: e.target.checked }));
    $('#set-border').addEventListener('change', (e) => save({ showRecordingBorder: e.target.checked }));
    $('#link-website').addEventListener('click', (e) => {
      e.preventDefault();
      window.api.app.openWebsite();
    });
    // ---- license (P6-04) ----
    renderLicense(await window.api.license.status());
    const activate = async () => {
      const key = $('#license-key').value.trim();
      if (!key) return toast('Paste your license key first.', 'error');
      const r = await window.api.license.activate(key);
      if (!r.ok) return toast(r.reason, 'error');
      $('#license-key').value = '';
      renderLicense(r.status);
      toast('License activated. Thank you for supporting Castora!');
    };
    $('#btn-license-activate').addEventListener('click', activate);
    $('#license-key').addEventListener('keydown', (e) => e.key === 'Enter' && activate());
    $('#btn-license-remove').addEventListener('click', async () => {
      if (!confirm('Remove the license from this computer? You can activate it again with the same key.')) return;
      renderLicense(await window.api.license.remove());
    });

    $('#link-notices').addEventListener('click', (e) => {
      e.preventDefault();
      window.api.app.openNotices();
    });
    $('#link-logs').addEventListener('click', (e) => {
      e.preventDefault();
      window.api.app.openLogs();
    });
    $('#set-countdown').addEventListener('change', (e) => save({ countdownSeconds: Number(e.target.value) }));
    $('#set-max-length').addEventListener('change', (e) => save({ maxRecordingMinutes: Number(e.target.value) }));
    $('#set-fps').addEventListener('change', (e) => save({ fps: Number(e.target.value) }));
    $('#set-bitrate').addEventListener('change', (e) => save({ videoBitsPerSecond: Number(e.target.value) }));
    for (const btn of document.querySelectorAll('.hk-btn')) btn.addEventListener('click', () => captureHotkey(btn));
  }

  App.views = App.views || {};
  App.views.settings = { init };
})();
