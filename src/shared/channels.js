// IPC channel names. Documented in docs/IPC.md.
// NOTE: the sandboxed preload cannot require() local files, so src/preload/preload.js
// repeats these strings. Keep both files in sync.
module.exports = {
  APP_INFO: 'app:getInfo',
  APP_OPEN_WEBSITE: 'app:openWebsite',
  APP_OPEN_NOTICES: 'app:openNotices',
  APP_OPEN_LOGS: 'app:openLogs',
  LICENSE_STATUS: 'license:status',
  LICENSE_ACTIVATE: 'license:activate',
  LICENSE_REMOVE: 'license:remove',

  REGION_SELECT: 'region:select',
  REGION_DONE: 'region:done',
  SOURCES_LIST: 'sources:list',
  CAPTURE_PREPARE: 'capture:prepare',

  REC_CREATE: 'recording:create',
  REC_BEGAN: 'recording:began',
  REC_CHUNK: 'recording:chunk',
  REC_PAUSE: 'recording:pause',
  REC_RESUME: 'recording:resume',
  REC_FINISH: 'recording:finish',
  REC_DISCARD: 'recording:discard',

  LIBRARY_LIST: 'library:list',
  LIBRARY_REVEAL: 'library:reveal',
  LIBRARY_DELETE: 'library:delete',
  LIBRARY_OPEN_FOLDER: 'library:openFolder',

  PROJECT_GET: 'project:get',
  PROJECT_UPDATE: 'project:update',
  PROJECT_SAVE_EDITS: 'project:saveEdits',
  PROJECT_WRITE_FILE: 'project:writeFile',
  PROJECT_IMPORT_IMAGE: 'project:importImage',

  EDITOR_OPEN: 'editor:open',

  AI_STATUS: 'ai:status',
  AI_TRANSCRIBE: 'ai:transcribe',
  AI_MODEL_STATUS: 'ai:modelStatus',
  AI_MODEL_DOWNLOAD: 'ai:modelDownload',
  AI_MODEL_REMOVE: 'ai:modelRemove',
  AI_SAVE_TRANSCRIPT: 'ai:saveTranscript',

  EXPORT_BEGIN: 'export:begin',
  EXPORT_WRITE: 'export:write',
  EXPORT_FINISH: 'export:finish',
  EXPORT_ABORT: 'export:abort',
  EXPORT_REVEAL: 'export:reveal',
  EXPORT_OPEN: 'export:open',
  EXPORT_COPY_FILE: 'export:copyFile',

  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_CHOOSE_OUTPUT_DIR: 'settings:chooseOutputDir',
  HOTKEYS_SUSPEND: 'hotkeys:suspend',

  WINDOW_ENTER_RECORDING: 'window:enterRecording',
  WINDOW_EXIT_RECORDING: 'window:exitRecording',

  // main -> renderer events
  EVT_COMMAND: 'evt:command', // { command: 'start'|'stop'|'pause'|'resume'|'togglePause'|'cancel' }
  EVT_REC_STATE: 'evt:recState', // { state: 'idle'|'recording'|'paused', elapsedMs, at }
  EVT_LIBRARY_CHANGED: 'evt:libraryChanged', // {} - a project was created/edited/deleted
  EVT_MODEL_PROGRESS: 'evt:modelProgress', // { received, total } - on-device caption model download

  // control bar -> main
  CONTROL_COMMAND: 'control:command',
};
