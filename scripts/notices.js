// Generates src/assets/THIRD_PARTY_NOTICES.txt: every third-party component shipped inside
// Castora, its license, and the full license texts. Run `npm run notices` after adding or
// updating a shipped dependency (docs/LEGAL-AND-BRANDING.md). Chromium's own notices ship
// next to the exe as LICENSES.chromium.html (added by electron-builder).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').trim();
const pkg = (name) => JSON.parse(read(`node_modules/${name}/package.json`));

const components = [
  { name: 'Electron', npm: 'electron', license: 'MIT', url: 'https://www.electronjs.org', text: 'node_modules/electron/LICENSE' },
  { name: 'Mediabunny', npm: 'mediabunny', license: 'MPL-2.0 (unmodified; source: https://github.com/Vanilagy/mediabunny)', url: 'https://mediabunny.dev', text: 'node_modules/mediabunny/LICENSE' },
  { name: 'gifenc', npm: 'gifenc', license: 'MIT', url: 'https://github.com/mattdesl/gifenc', text: 'node_modules/gifenc/LICENSE.md' },
  { name: 'uiohook-napi', npm: 'uiohook-napi', license: 'MIT', url: 'https://github.com/SnosMe/uiohook-napi', text: 'node_modules/uiohook-napi/LICENSE' },
  {
    name: 'libuiohook (inside uiohook-napi.node)',
    license: 'LGPL-3.0-or-later',
    url: 'https://github.com/kwhat/libuiohook',
    note:
      'libuiohook is compiled into the separately loaded native module\n' +
      'resources/app.asar.unpacked/node_modules/uiohook-napi/prebuilds/win32-x64/uiohook-napi.node.\n' +
      'You may replace that file with your own build of uiohook-napi/libuiohook. The corresponding source\n' +
      'code is available at https://github.com/SnosMe/uiohook-napi (which includes libuiohook) and from\n' +
      'DevAPIHub on request (https://devapihub.cloud). License texts: see LGPL-3.0 and GPL-3.0 below.',
  },
  { name: 'web-noise-suppressor', npm: '@sapphi-red/web-noise-suppressor', license: 'MIT', url: 'https://github.com/sapphi-red/web-noise-suppressor', text: 'node_modules/@sapphi-red/web-noise-suppressor/LICENSE' },
  { name: 'RNNoise (inside web-noise-suppressor)', license: 'BSD-3-Clause', url: 'https://github.com/xiph/rnnoise', text: 'scripts/licenses/rnnoise-COPYING.txt' },
  {
    name: 'rnnoise-wasm (WebAssembly build of RNNoise, inside web-noise-suppressor)',
    license: 'Apache-2.0',
    url: 'https://github.com/shiguredo/rnnoise-wasm',
    note: 'Copyright Shiguredo Inc. Apache-2.0 text: see MediaPipe Tasks Vision below.',
  },
  {
    name: 'MediaPipe Tasks Vision',
    npm: '@mediapipe/tasks-vision',
    license: 'Apache-2.0',
    url: 'https://github.com/google-ai-edge/mediapipe',
    text: 'node_modules/@mediapipe/tasks-vision/LICENSE',
    note: 'Castora blocks all network access from its windows, so MediaPipe usage metrics are never sent.',
  },
  { name: 'Transformers.js', npm: '@huggingface/transformers', license: 'Apache-2.0', url: 'https://github.com/huggingface/transformers.js', text: 'node_modules/@huggingface/transformers/LICENSE' },
  {
    name: 'ONNX Runtime Web (inside Transformers.js, plus ort-wasm-simd-threaded.asyncify.wasm)',
    npm: 'onnxruntime-web',
    license: 'MIT',
    url: 'https://github.com/microsoft/onnxruntime',
    note: 'Copyright (c) Microsoft Corporation. Licensed under the MIT License.',
  },
  { name: '@huggingface/jinja and @huggingface/tokenizers (inside Transformers.js)', license: 'MIT / Apache-2.0', url: 'https://github.com/huggingface' },
  {
    name: 'Whisper base model (onnx-community/whisper-base_timestamped), downloaded on request',
    license: 'Apache-2.0',
    url: 'https://huggingface.co/openai/whisper-base',
    note: 'Not included in the installer. Downloaded unmodified from Hugging Face only when the user enables on-device captions.',
  },
  {
    name: 'MediaPipe Selfie Segmenter model (selfie_segmenter.tflite)',
    license: 'Apache-2.0',
    url: 'https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter',
    note: 'Copyright Google LLC. Unmodified. Apache-2.0 text: see MediaPipe Tasks Vision above.',
  },
];

const out = [];
out.push('Castora by DevAPIHub - third-party notices');
out.push('==========================================');
out.push('');
out.push('Castora includes the following third-party software. Each component is used under its own');
out.push('license, reproduced below. Chromium and its dependencies are listed in LICENSES.chromium.html');
out.push('in the installation folder.');
out.push('');
for (const c of components) {
  const version = c.npm ? ` ${pkg(c.npm).version}` : '';
  out.push(`- ${c.name}${version} - ${c.license} - ${c.url}`);
}
for (const c of components) {
  out.push('', '', '-'.repeat(78));
  out.push(`${c.name}${c.npm ? ` ${pkg(c.npm).version}` : ''} (${c.license})`);
  out.push('-'.repeat(78));
  if (c.note) out.push(c.note);
  if (c.text) out.push('', read(c.text));
  // MediaPipe's NOTICE is ~1.3 MB of dependency notices; ship the relevant header part.
  if (c.npm === '@mediapipe/tasks-vision') out.push('', 'NOTICE (excerpt):', read('node_modules/@mediapipe/tasks-vision/NOTICE').split('\n').slice(0, 40).join('\n'));
}
for (const [title, file] of [
  ['GNU LESSER GENERAL PUBLIC LICENSE v3', 'scripts/licenses/lgpl-3.0.txt'],
  ['GNU GENERAL PUBLIC LICENSE v3 (referenced by the LGPL)', 'scripts/licenses/gpl-3.0.txt'],
]) {
  out.push('', '', '='.repeat(78), title, '='.repeat(78), '', read(file));
}
const target = path.join(root, 'src/assets/THIRD_PARTY_NOTICES.txt');
fs.writeFileSync(target, out.join('\n') + '\n');
console.log(`[notices] wrote ${path.relative(root, target)} (${components.length} components)`);
