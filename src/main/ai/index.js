// AI services (main process only; keys come from env.js and never reach renderers).
// Transcription providers, in order of preference:
//   gemini  (GEMINI_API_KEY, model GEMINI_MODEL, default gemini-flash-latest)
//   openai  (OPENAI_API_KEY, model OPENAI_TRANSCRIBE_MODEL, default whisper-1)
// Override the choice with CASTORA_TRANSCRIBE_PROVIDER=gemini|openai.
const fs = require('fs');
const path = require('path');
const env = require('../env');
const library = require('../library');
const gemini = require('./gemini');
const openai = require('./openai');
const localModel = require('./localModel');

const MIME = { '.ogg': 'audio/ogg', '.webm': 'audio/webm', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };

function pickProvider() {
  const forced = (env.get('CASTORA_TRANSCRIBE_PROVIDER') || '').toLowerCase();
  const available = { gemini: Boolean(env.get('GEMINI_API_KEY')), openai: Boolean(env.get('OPENAI_API_KEY')) };
  if (forced && available[forced]) return forced;
  if (available.gemini) return 'gemini';
  if (available.openai) return 'openai';
  return null;
}

function status() {
  const provider = pickProvider();
  return {
    local: localModel.status(), // P4-06 on-device Whisper (no key needed)
    transcription: Boolean(provider),
    provider,
    providerLabel: provider === 'gemini' ? 'Google Gemini' : provider === 'openai' ? 'OpenAI' : null,
    envFiles: env.envFileLocations(),
  };
}

/**
 * @param {string} projectId
 * @param {string} audioFile file inside the project (extracted by the renderer)
 * @param {{language?:string, duration?:number}} opts
 */
async function transcribe(projectId, audioFile, opts = {}) {
  const provider = pickProvider();
  if (!provider) throw new Error('No AI key configured. Add GEMINI_API_KEY (or OPENAI_API_KEY) to your .env file and restart Castora.');
  if (!/^[\w-]+\.(ogg|webm|m4a|mp3|wav)$/.test(audioFile)) throw new Error('Invalid audio file');
  const filePath = path.join(library.projectDir(projectId), audioFile);
  const bytes = await fs.promises.readFile(filePath);
  const mimeType = MIME[path.extname(audioFile)] || 'application/octet-stream';
  const language = opts.language && /^[a-z]{2}$/.test(opts.language) ? opts.language : undefined;
  const duration = Number(opts.duration) > 0 ? Number(opts.duration) : undefined;

  let result;
  if (provider === 'gemini') {
    result = await gemini.transcribe({ key: env.get('GEMINI_API_KEY'), model: env.get('GEMINI_MODEL') || undefined, bytes, mimeType, duration, language });
  } else {
    if (bytes.length > 25 * 1024 * 1024) throw new Error('Audio is too long for OpenAI (25 MB limit). Use a Gemini key instead.');
    result = await openai.transcribe({ key: env.get('OPENAI_API_KEY'), model: env.get('OPENAI_TRANSCRIBE_MODEL') || undefined, bytes, mimeType, fileName: audioFile, language });
  }
  const transcript = { ...result, createdAt: new Date().toISOString() };
  fs.writeFileSync(path.join(library.projectDir(projectId), 'transcript.json'), JSON.stringify(transcript, null, 2));
  await fs.promises.rm(filePath, { force: true }); // temporary upload file
  return transcript;
}

/**
 * P4-06: the editor transcribed on-device; validate and store the result like a cloud transcript.
 * Returns the cleaned transcript (what the editor should use).
 */
function saveLocalTranscript(projectId, t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.words)) throw new Error('Invalid transcript');
  if (t.words.length > 200000) throw new Error('Transcript is too long');
  const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v) * 1000) / 1000) : null);
  const words = [];
  for (const w of t.words) {
    const start = num(w && w.start);
    const end = num(w && w.end);
    const text = String((w && w.text) || '').trim().slice(0, 200);
    if (start === null || end === null || !text) continue;
    words.push({ start, end: Math.max(start, end), text });
  }
  words.sort((a, b) => a.start - b.start);
  const language = typeof t.language === 'string' && /^[a-z]{2}$/.test(t.language) ? t.language : null;
  const transcript = {
    provider: 'local',
    model: localModel.MODEL.id,
    createdAt: new Date().toISOString(),
    language,
    text: words.map((w) => w.text).join(' '),
    words,
    wordTimingsEstimated: false,
  };
  fs.writeFileSync(path.join(library.projectDir(projectId), 'transcript.json'), JSON.stringify(transcript, null, 2));
  return transcript;
}

module.exports = { status, transcribe, pickProvider, saveLocalTranscript };
