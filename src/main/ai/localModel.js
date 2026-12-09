// On-device captions (P4-06): the Whisper model files, downloaded once on the user's request into
// <userData>/models/<id>/ and served read-only to the editor as castora-media://models/<id>/<file>.
// Pinned to one Hugging Face revision; every file is checked by size and SHA-256 before it is used,
// so a tampered or truncated download never loads. No user data is sent: it is a plain file GET.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');

const MODEL = {
  id: 'whisper-base_timestamped',
  label: 'Whisper base (multilingual, word timestamps)',
  repo: 'onnx-community/whisper-base_timestamped',
  revision: '608c49e61301901684bc36cac8f74b95ff6b5a8e',
  files: [
    { name: 'config.json', size: 2243, sha256: 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b' },
    { name: 'generation_config.json', size: 3832, sha256: '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0' },
    { name: 'preprocessor_config.json', size: 339, sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d' },
    { name: 'tokenizer.json', size: 2480466, sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566' },
    { name: 'tokenizer_config.json', size: 282682, sha256: '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573' },
    { name: 'onnx/encoder_model_quantized.onnx', size: 23159167, sha256: '2714484ebe1bae7c1646e8eadb768bb9d415cf11763466d21f23039a29c62e6f' },
    { name: 'onnx/decoder_model_merged_quantized.onnx', size: 53712708, sha256: 'cf9a8d5bcddc0917a0078135b484cedcaf44f28909cd91910abd29dced9171db' },
  ],
};
const TOTAL = MODEL.files.reduce((n, f) => n + f.size, 0);

function modelsRoot() {
  return path.join(app.getPath('userData'), 'models');
}

function modelDir() {
  return path.join(modelsRoot(), MODEL.id);
}

/** Absolute path of a model file, or null when `rel` is not one of the pinned files. */
function filePath(modelId, rel) {
  if (modelId !== MODEL.id || !MODEL.files.some((f) => f.name === rel)) return null;
  return path.join(modelDir(), ...rel.split('/'));
}

function installed() {
  return MODEL.files.every((f) => {
    const st = fs.statSync(path.join(modelDir(), ...f.name.split('/')), { throwIfNoEntry: false });
    return st && st.size === f.size;
  });
}

function status() {
  return { id: MODEL.id, label: MODEL.label, installed: installed(), bytes: TOTAL, downloading: Boolean(current) };
}

let current = null; // the running download (one at a time)

async function downloadFile(f, onBytes, signal) {
  const dest = path.join(modelDir(), ...f.name.split('/'));
  const st = fs.statSync(dest, { throwIfNoEntry: false });
  if (st && st.size === f.size) return onBytes(f.size); // already there (verified when written)
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const url = `https://huggingface.co/${MODEL.repo}/resolve/${MODEL.revision}/${f.name}`;
  // Node fetch in main, like the caption API call: the windows' session stays fully blocked (ADR-015)
  const res = await fetch(url, { signal, redirect: 'follow' });
  if (!res.ok) throw new Error(`Model download failed (${res.status}) for ${f.name}`);
  const part = dest + '.part';
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(part);
  let size = 0;
  try {
    for await (const chunk of res.body) {
      const buf = Buffer.from(chunk);
      hash.update(buf);
      size += buf.length;
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
      onBytes(buf.length);
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw err;
  }
  if (size !== f.size || hash.digest('hex') !== f.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error(`Model file ${f.name} failed its integrity check. Try again.`);
  }
  fs.renameSync(part, dest);
}

/**
 * Download (or finish downloading) the model. Progress: onProgress({ received, total }).
 * Resolves to status(). A second call while one runs joins the first.
 */
function download(onProgress) {
  if (current) return current.promise;
  const ctrl = new AbortController();
  let received = 0;
  const report = (n) => {
    received += n;
    if (onProgress) onProgress({ received, total: TOTAL });
  };
  const promise = (async () => {
    try {
      for (const f of MODEL.files) await downloadFile(f, report, ctrl.signal);
      return status();
    } finally {
      current = null;
    }
  })();
  current = { promise, ctrl };
  return promise;
}

function cancel() {
  if (current) current.ctrl.abort();
}

function remove() {
  cancel();
  fs.rmSync(modelDir(), { recursive: true, force: true });
  return status();
}

module.exports = { MODEL, status, download, cancel, remove, filePath, modelDir };
