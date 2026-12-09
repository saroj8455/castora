// Recording clock: elapsed time that excludes paused intervals.
// All timestamps stored with a recording (cursor samples, events) use this clock,
// so they line up with the recorded media timeline.
class RecordingClock {
  constructor() {
    this.startedAt = null;
    this.pausedAt = null;
    this.pausedTotal = 0;
  }

  start() {
    this.startedAt = Date.now();
    this.pausedAt = null;
    this.pausedTotal = 0;
  }

  get running() {
    return this.startedAt !== null;
  }

  get paused() {
    return this.pausedAt !== null;
  }

  pause() {
    if (this.running && !this.paused) this.pausedAt = Date.now();
  }

  resume() {
    if (this.paused) {
      this.pausedTotal += Date.now() - this.pausedAt;
      this.pausedAt = null;
    }
  }

  elapsed() {
    if (!this.running) return 0;
    const now = this.paused ? this.pausedAt : Date.now();
    return now - this.startedAt - this.pausedTotal;
  }
}

module.exports = { RecordingClock };
