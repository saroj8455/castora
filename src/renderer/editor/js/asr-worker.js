// On-device speech recognition worker (P4-06): Whisper via transformers.js + ONNX Runtime (WASM),
// off the editor thread. Model files come from castora-media://models/ (downloaded and verified by
// main); remote model loading is disabled, so this never touches the network.
import * as T from '../../vendor/transformers.mjs';

let asr = null;
let loading = null;

async function load(modelBase, modelId) {
  if (asr) return asr;
  loading ||= (async () => {
    T.env.allowRemoteModels = false;
    T.env.allowLocalModels = true;
    T.env.localModelPath = modelBase;
    T.env.useBrowserCache = false;
    T.env.backends.onnx.wasm.wasmPaths = new URL('../../vendor/ort/', import.meta.url).href;
    asr = await T.pipeline('automatic-speech-recognition', modelId, { dtype: 'q8', device: 'wasm' });
    return asr;
  })();
  return loading;
}

self.onmessage = async (e) => {
  const { id, modelBase, modelId, pcm, language } = e.data;
  try {
    const pipe = await load(modelBase, modelId);
    const res = await pipe(pcm, {
      return_timestamps: 'word',
      chunk_length_s: 30,
      stride_length_s: 5,
      language: language || 'en',
      task: 'transcribe',
    });
    const words = (res.chunks || []).map((c) => ({ text: String(c.text || '').trim(), start: c.timestamp[0], end: c.timestamp[1] })).filter((w) => w.text && Number.isFinite(w.start));
    self.postMessage({ id, ok: true, words });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
