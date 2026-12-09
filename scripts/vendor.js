// Copies browser ESM builds of renderer libraries into src/renderer/vendor so the
// renderer can import them without a bundler (docs/DECISIONS.md ADR-007).
// Runs automatically on `npm install` (postinstall).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'src', 'renderer', 'vendor');

const files = [
  { from: 'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs', to: 'mediabunny.mjs' },
  { from: 'node_modules/mediabunny/LICENSE', to: 'mediabunny.LICENSE.txt', optional: true },
  { from: 'node_modules/gifenc/dist/gifenc.esm.js', to: 'gifenc.mjs' },
  { from: 'node_modules/gifenc/LICENSE.md', to: 'gifenc.LICENSE.txt', optional: true },
  // RNNoise voice clarity (MIT wrapper; RNNoise BSD-3; emscripten build Apache-2.0)
  { from: 'node_modules/@sapphi-red/web-noise-suppressor/dist/index.js', to: 'noise-suppressor.mjs' },
  { from: 'node_modules/@sapphi-red/web-noise-suppressor/dist/rnnoise/workletProcessor.js', to: 'rnnoise-worklet.js' },
  { from: 'node_modules/@sapphi-red/web-noise-suppressor/dist/rnnoise.wasm', to: 'rnnoise.wasm' },
  { from: 'node_modules/@sapphi-red/web-noise-suppressor/dist/rnnoise_simd.wasm', to: 'rnnoise_simd.wasm' },
  { from: 'node_modules/@sapphi-red/web-noise-suppressor/LICENSE', to: 'noise-suppressor.LICENSE.txt', optional: true },
  // Webcam background blur: MediaPipe Tasks Vision (Apache-2.0), ES-module WASM loader (works in workers). Model: src/assets/models.
  { from: 'node_modules/@mediapipe/tasks-vision/vision_bundle.mjs', to: 'tasks-vision.mjs' },
  { from: 'node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.js', to: 'mediapipe/vision_wasm_module_internal.js' },
  { from: 'node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm', to: 'mediapipe/vision_wasm_module_internal.wasm' },
  { from: 'node_modules/@mediapipe/tasks-vision/LICENSE', to: 'tasks-vision.LICENSE.txt', optional: true },
  // On-device captions (P4-06): transformers.js browser bundle (Apache-2.0; onnxruntime-web MIT inlined)
  // + the ONNX Runtime WebAssembly build it loads (asyncify = the variant used when WebGPU exists).
  // The Whisper model itself is downloaded on request (src/main/ai/localModel.js), not shipped.
  { from: 'node_modules/@huggingface/transformers/dist/transformers.min.js', to: 'transformers.mjs' },
  { from: 'node_modules/@huggingface/transformers/LICENSE', to: 'transformers.LICENSE.txt', optional: true },
  { from: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs', to: 'ort/ort-wasm-simd-threaded.asyncify.mjs' },
  { from: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm', to: 'ort/ort-wasm-simd-threaded.asyncify.wasm' },
];

fs.mkdirSync(path.join(outDir, 'mediapipe'), { recursive: true });
fs.mkdirSync(path.join(outDir, 'ort'), { recursive: true });
for (const f of files) {
  const src = path.join(root, f.from);
  if (!fs.existsSync(src)) {
    if (f.optional) continue;
    console.error(`[vendor] missing ${f.from} - run npm install`);
    process.exit(1);
  }
  fs.copyFileSync(src, path.join(outDir, f.to));
}
console.log(`[vendor] copied ${files.length} files to src/renderer/vendor`);
