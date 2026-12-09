// OpenAI transcription (optional provider; pure module). Real word timestamps via whisper-1.
async function transcribe({ key, model = 'whisper-1', bytes, mimeType, fileName, language, fetchImpl = fetch }) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mimeType }), fileName || 'audio.ogg');
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'word');
  form.append('timestamp_granularities[]', 'segment');
  if (language) form.append('language', language);
  const res = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).error.message;
    } catch {
      /* not JSON */
    }
    throw new Error(`OpenAI transcription failed (${res.status}): ${detail}`);
  }
  const json = await res.json();
  return {
    provider: 'openai',
    model,
    language: json.language || null,
    text: json.text || '',
    words: (json.words || []).map((w) => ({ start: w.start, end: w.end, text: String(w.word).trim() })),
    segments: (json.segments || []).map((s) => ({ start: s.start, end: s.end, text: String(s.text).trim() })),
    wordTimingsEstimated: false,
  };
}

module.exports = { transcribe };
