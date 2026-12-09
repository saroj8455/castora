// Pitch-preserving audio time-stretch for clip speed (P2-13) in the export: streaming WSOLA
// (waveform-similarity overlap-add). The preview gets the same effect from the media element
// (playbackRate + preservesPitch); this produces an equivalent result offline, sample-exact in length.
// Pure (no DOM/WebAudio), so the self-test can check it directly.

/**
 * new TimeStretcher(speed, sampleRate, channels, emit)
 *   push(planes)  Float32Array per channel, any length
 *   flush()       pads the tail; total output = round(totalInput / speed) frames exactly
 * emit(planes) receives finished output in order (Float32Array per channel).
 */
export class TimeStretcher {
  constructor(speed, sampleRate, channels, emit) {
    this.speed = speed;
    this.channels = channels;
    this.emit = emit;
    this.N = 2 * Math.round(sampleRate * 0.015); // 30 ms frames, even
    this.Hs = this.N / 2; // output hop (50% overlap, periodic Hann sums to 1)
    this.tol = Math.round(sampleRate * 0.008); // ±8 ms search for the best-matching segment
    this.win = new Float32Array(this.N);
    for (let i = 0; i < this.N; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.N);
    this.cap = sampleRate * 4;
    this.buf = Array.from({ length: channels }, () => new Float32Array(this.cap));
    this.bufStart = 0; // absolute input index of buf[*][0]
    this.bufLen = 0;
    this.totalIn = 0;
    this.acc = Array.from({ length: channels }, () => new Float32Array(this.N));
    this.k = 0;
    this.prevPos = 0;
    this.emitted = 0;
    this.limit = Infinity;
  }

  push(planes) {
    const n = planes[0].length;
    this._append(planes, n);
    this.totalIn += n;
    this._process(false);
  }

  flush() {
    this.limit = Math.round(this.totalIn / this.speed);
    // Pad with silence so the last frames can be built, then stop exactly at the target length.
    const pad = this.N + 2 * this.tol + Math.ceil(this.Hs * this.speed) + 8;
    const zeros = Array.from({ length: this.channels }, () => new Float32Array(pad));
    while (this.emitted < this.limit) {
      this._append(zeros, pad);
      this._process(true);
    }
  }

  _append(planes, n) {
    if (this.bufLen + n > this.cap) {
      // drop input that no future frame can reach
      const keepFrom = Math.max(this.bufStart, Math.min(this._nominal(this.k) - this.tol, this.prevPos + this.Hs) - 1);
      const drop = keepFrom - this.bufStart;
      if (drop > 0) {
        for (const b of this.buf) b.copyWithin(0, drop, this.bufLen);
        this.bufStart += drop;
        this.bufLen -= drop;
      }
      if (this.bufLen + n > this.cap) {
        this.cap = Math.max(this.cap * 2, this.bufLen + n);
        this.buf = this.buf.map((b) => {
          const nb = new Float32Array(this.cap);
          nb.set(b.subarray(0, this.bufLen));
          return nb;
        });
      }
    }
    for (let ch = 0; ch < this.channels; ch++) this.buf[ch].set(planes[Math.min(ch, planes.length - 1)].subarray(0, n), this.bufLen);
    this.bufLen += n;
  }

  _nominal(k) {
    return Math.round(k * this.Hs * this.speed);
  }

  _process() {
    const { N, Hs, tol } = this;
    const end = this.bufStart + this.bufLen;
    while (this.emitted < this.limit) {
      const nominal = this._nominal(this.k);
      const target = this.prevPos + Hs; // natural continuation of the previous segment
      if (Math.max(nominal + tol, target) + N > end) return;
      const pos = this.k === 0 ? 0 : this._bestMatch(Math.max(0, nominal - tol), nominal + tol, target);
      const off = pos - this.bufStart;
      for (let ch = 0; ch < this.channels; ch++) {
        const a = this.acc[ch];
        const src = this.buf[ch];
        for (let i = 0; i < N; i++) a[i] += src[off + i] * (this.k === 0 && i < Hs ? 1 : this.win[i]);
      }
      // the first Hs samples are now final
      const n = Math.min(Hs, this.limit - this.emitted);
      this.emit(this.acc.map((a) => a.slice(0, n)));
      this.emitted += n;
      for (const a of this.acc) {
        a.copyWithin(0, Hs, N);
        a.fill(0, N - Hs);
      }
      this.prevPos = pos;
      this.k++;
    }
  }

  // Candidate start in [lo, hi] whose waveform best matches the natural continuation (normalized
  // cross-correlation on a decimated mono mix; plenty to keep phase coherent, ~4x cheaper).
  _bestMatch(lo, hi, target) {
    const { N, buf, bufStart } = this;
    const last = this.channels - 1;
    const b0 = buf[0];
    const b1 = buf[last];
    const t0 = target - bufStart;
    let best = lo;
    let bestScore = -Infinity;
    for (let p = lo; p <= hi; p++) {
      const o = p - bufStart;
      let dot = 0;
      let energy = 1e-9;
      for (let i = 0; i < N; i += 4) {
        const x = b0[o + i] + b1[o + i];
        dot += x * (b0[t0 + i] + b1[t0 + i]);
        energy += x * x;
      }
      const score = dot / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }
}
