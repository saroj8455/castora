// Helpers shared by transcription providers (pure functions, no Electron).

/** Split timed segments into words, spreading each segment's time by character length. */
function segmentsToWords(segments) {
  const words = [];
  for (const seg of segments) {
    const tokens = String(seg.text || '').split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const start = Number(seg.start);
    const end = Math.max(Number(seg.end), start + 0.05 * tokens.length);
    const total = tokens.reduce((n, t) => n + t.length + 1, 0);
    let t = start;
    for (const text of tokens) {
      const d = ((end - start) * (text.length + 1)) / total;
      words.push({ start: round(t), end: round(t + d), text });
      t += d;
    }
  }
  return words;
}

/** Make segments sane: numeric, sorted, non-overlapping, inside [0, duration]. */
function cleanSegments(segments, duration) {
  const out = [];
  const sorted = (segments || [])
    .map((s) => ({ start: Number(s.start), end: Number(s.end), text: String(s.text || '').trim() }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.text)
    .sort((a, b) => a.start - b.start);
  for (const s of sorted) {
    const prev = out[out.length - 1];
    let start = Math.max(0, s.start);
    if (prev && start < prev.end) start = prev.end;
    let end = Math.max(s.end, start + 0.2);
    if (duration) end = Math.min(end, duration);
    if (end > start) out.push({ start: round(start), end: round(end), text: s.text });
  }
  return out;
}

const round = (x) => Math.round(x * 1000) / 1000;

module.exports = { segmentsToWords, cleanSegments };
