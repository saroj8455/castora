// Google Gemini transcription (pure module: no Electron imports, testable with plain Node).
// Gemini returns timed phrase segments through structured JSON output; word timings are
// interpolated inside each segment (words.js). Small files are sent inline; larger ones
// go through the Files API (resumable upload).
const { segmentsToWords, cleanSegments } = require('./words');

const API = 'https://generativelanguage.googleapis.com';
const INLINE_LIMIT = 14 * 1024 * 1024; // request limit is 20 MB incl. base64 overhead

const PROMPT = `You are a precise transcription engine for screen-recording voiceovers.
Transcribe ALL speech in the audio verbatim, including filler words such as "um", "uh", "erm", "you know".
Split the transcript into short consecutive segments of at most 8 words (break at natural pauses and sentence ends).
For every segment give "start" and "end" as seconds from the beginning of the audio (decimal, 0.1 s precision).
Timestamps must be accurate, increasing and never overlap. Do not add any text that was not spoken.
If there is no speech, return an empty "segments" array. Also return the ISO 639-1 code of the main language.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    language: { type: 'STRING' },
    segments: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { start: { type: 'NUMBER' }, end: { type: 'NUMBER' }, text: { type: 'STRING' } },
        required: ['start', 'end', 'text'],
      },
    },
  },
  required: ['segments'],
};

async function apiError(res) {
  let msg = res.statusText;
  try {
    const j = await res.json();
    msg = (j.error && j.error.message) || msg;
  } catch {
    /* not JSON */
  }
  return new Error(`Gemini request failed (${res.status}): ${msg}`);
}

async function uploadFile(key, bytes, mimeType, fetchImpl) {
  const start = await fetchImpl(`${API}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': key,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.length),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'castora-audio' } }),
  });
  if (!start.ok) throw await apiError(start);
  const uploadUrl = start.headers.get('x-goog-upload-url');
  const done = await fetchImpl(uploadUrl, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize', 'Content-Length': String(bytes.length) },
    body: bytes,
  });
  if (!done.ok) throw await apiError(done);
  let file = (await done.json()).file;
  // Audio is usually ACTIVE immediately; poll briefly if not.
  for (let i = 0; i < 30 && file.state === 'PROCESSING'; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const r = await fetchImpl(`${API}/v1beta/${file.name}`, { headers: { 'x-goog-api-key': key } });
    if (!r.ok) throw await apiError(r);
    file = await r.json();
  }
  if (file.state === 'FAILED') throw new Error('Gemini could not process the audio file.');
  return file;
}

/**
 * @param {object} o
 * @param {string} o.key
 * @param {string} [o.model]
 * @param {Buffer} o.bytes audio file bytes
 * @param {string} o.mimeType e.g. audio/ogg
 * @param {number} [o.duration] audio duration (s), used to clamp timestamps
 * @param {string} [o.language] ISO 639-1 hint
 */
async function transcribe({ key, model = 'gemini-flash-latest', bytes, mimeType, duration, language, fetchImpl = fetch, inlineLimit = INLINE_LIMIT }) {
  let audioPart;
  let uploaded = null;
  if (bytes.length <= inlineLimit) {
    audioPart = { inline_data: { mime_type: mimeType, data: Buffer.from(bytes).toString('base64') } };
  } else {
    uploaded = await uploadFile(key, bytes, mimeType, fetchImpl);
    audioPart = { file_data: { mime_type: mimeType, file_uri: uploaded.uri } };
  }
  const prompt = language ? `${PROMPT}\nThe spoken language is "${language}".` : PROMPT;

  try {
    const res = await fetchImpl(`${API}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [audioPart, { text: prompt }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
      }),
    });
    if (!res.ok) throw await apiError(res);
    const json = await res.json();
    const text = json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts.map((p) => p.text || '').join('');
    if (!text) throw new Error(`Gemini returned no transcript (${(json.promptFeedback && json.promptFeedback.blockReason) || 'empty response'}).`);
    const parsed = JSON.parse(text);
    const segments = cleanSegments(parsed.segments, duration);
    return {
      provider: 'gemini',
      model,
      language: parsed.language || language || null,
      text: segments.map((s) => s.text).join(' '),
      segments,
      words: segmentsToWords(segments),
      wordTimingsEstimated: true,
    };
  } finally {
    if (uploaded) {
      fetchImpl(`${API}/v1beta/${uploaded.name}`, { method: 'DELETE', headers: { 'x-goog-api-key': key } }).catch(() => {});
    }
  }
}

module.exports = { transcribe };
