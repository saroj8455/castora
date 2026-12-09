// Capture source listing and the getDisplayMedia() bridge.
//
// Flow: renderer shows our own source picker (sources:list) -> user picks one ->
// renderer calls capture:prepare(sourceId, { systemAudio }) -> renderer calls
// navigator.mediaDevices.getDisplayMedia() -> the handler below answers with the
// prepared source (and Windows loopback audio when requested).
const { desktopCapturer, session } = require('electron');

let pending = null; // { sourceId, systemAudio }

async function listSources() {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 180 },
    fetchWindowIcons: true,
  });
  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    type: s.id.startsWith('screen:') ? 'screen' : 'window',
    displayId: s.display_id || null,
    thumbnail: s.thumbnail.toDataURL(),
    appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
  }));
}

function prepare(sourceId, { systemAudio = false } = {}) {
  if (typeof sourceId !== 'string') throw new Error('sourceId must be a string');
  pending = { sourceId, systemAudio: Boolean(systemAudio) };
}

function installDisplayMediaHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      const req = pending;
      pending = null;
      try {
        if (!req) return callback({});
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
        const source = sources.find((s) => s.id === req.sourceId);
        if (!source) return callback({});
        const result = { video: source };
        // 'loopback' = system audio. Supported on Windows (our base target).
        if (req.systemAudio && process.platform === 'win32') result.audio = 'loopback';
        callback(result);
      } catch (err) {
        console.error('[capture] display media handler failed', err);
        callback({});
      }
    },
    { useSystemPicker: false }
  );
}

module.exports = { listSources, prepare, installDisplayMediaHandler };
