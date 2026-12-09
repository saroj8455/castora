// Floating recording control bar (separate window, excluded from capture).
(function () {
  const { $, formatDuration } = App.util;
  let rec = { state: 'idle', elapsedMs: 0, at: Date.now() };

  function render() {
    const elapsed = rec.state === 'recording' ? rec.elapsedMs + (Date.now() - rec.at) : rec.elapsedMs;
    $('#cb-time').textContent = formatDuration(elapsed);
    $('#cb-dot').classList.toggle('paused', rec.state === 'paused');
    $('#cb-pause').textContent = rec.state === 'paused' ? 'Resume' : 'Pause';
  }

  window.api.recording.onState((s) => {
    rec = s;
    render();
  });

  $('#cb-pause').addEventListener('click', () => window.api.commands.send('togglePause'));
  $('#cb-stop').addEventListener('click', () => window.api.commands.send('stop'));
  $('#cb-cancel').addEventListener('click', () => {
    if (confirm('Discard this recording?')) window.api.commands.send('cancel');
  });

  setInterval(render, 250);
  render();
})();
