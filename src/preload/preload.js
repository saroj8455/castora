// Sandboxed preload: the ONLY bridge between renderer pages and the main process.
// Sandboxed preloads cannot require() local files, so channel names are repeated
// here. Keep them in sync with src/shared/channels.js (docs/IPC.md).
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

function subscribe(channel, cb) {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  app: {
    getInfo: () => invoke('app:getInfo'),
    openWebsite: () => invoke('app:openWebsite'),
    openNotices: () => invoke('app:openNotices'),
    openLogs: () => invoke('app:openLogs'),
  },
  license: {
    status: () => invoke('license:status'),
    activate: (key) => invoke('license:activate', key),
    remove: () => invoke('license:remove'),
  },
  capture: {
    listSources: () => invoke('sources:list'),
    prepare: (sourceId, opts) => invoke('capture:prepare', sourceId, opts),
    selectRegion: (displayId) => invoke('region:select', displayId),
  },
  region: {
    // used by the area-selection overlay (region.html)
    done: (rect) => invoke('region:done', rect),
  },
  recording: {
    create: (meta) => invoke('recording:create', meta),
    began: (id) => invoke('recording:began', id),
    writeChunk: (id, track, arrayBuffer) => invoke('recording:chunk', id, track, arrayBuffer),
    pause: (id) => invoke('recording:pause', id),
    resume: (id) => invoke('recording:resume', id),
    finish: (id) => invoke('recording:finish', id),
    discard: (id) => invoke('recording:discard', id),
    onState: (cb) => subscribe('evt:recState', cb),
  },
  window: {
    enterRecordingMode: () => invoke('window:enterRecording'),
    exitRecordingMode: () => invoke('window:exitRecording'),
  },
  commands: {
    onCommand: (cb) => subscribe('evt:command', cb),
    send: (command) => ipcRenderer.send('control:command', command),
  },
  library: {
    list: () => invoke('library:list'),
    reveal: (id) => invoke('library:reveal', id),
    remove: (id) => invoke('library:delete', id),
    openFolder: () => invoke('library:openFolder'),
    onChanged: (cb) => subscribe('evt:libraryChanged', cb),
  },
  project: {
    get: (id) => invoke('project:get', id),
    update: (id, change) => invoke('project:update', id, change),
    saveEdits: (id, edits) => invoke('project:saveEdits', id, edits),
    writeFile: (id, file, data) => invoke('project:writeFile', id, file, data),
    importImage: (id) => invoke('project:importImage', id),
  },
  editor: {
    open: (id) => invoke('editor:open', id),
  },
  ai: {
    status: () => invoke('ai:status'),
    transcribe: (id, audioFile, opts) => invoke('ai:transcribe', id, audioFile, opts),
    modelStatus: () => invoke('ai:modelStatus'),
    downloadModel: () => invoke('ai:modelDownload'),
    removeModel: () => invoke('ai:modelRemove'),
    onModelProgress: (cb) => subscribe('evt:modelProgress', cb),
    saveTranscript: (id, transcript) => invoke('ai:saveTranscript', id, transcript),
  },
  exporter: {
    begin: (opts) => invoke('export:begin', opts),
    write: (token, data, position) => invoke('export:write', token, data, position),
    finish: (token) => invoke('export:finish', token),
    abort: (token) => invoke('export:abort', token),
    reveal: (token) => invoke('export:reveal', token),
    open: (token) => invoke('export:open', token),
    copyFile: (token) => invoke('export:copyFile', token),
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (patch) => invoke('settings:update', patch),
    chooseOutputDir: () => invoke('settings:chooseOutputDir'),
    // P1-14: pause global shortcuts while the user presses a new one (so the old one doesn't fire)
    suspendHotkeys: (suspend) => invoke('hotkeys:suspend', suspend),
  },
});
