// Preview playback over the edited timeline. Plays the source <video> elements and jumps
// over cut regions; the editor draws every animation frame through the compositor.
import { outputDuration, outputToSource, sourceToOutput, clipSpeed, audioEnvelopeAt, clamp } from './timeline-model.js';
import { createChain, SAMPLE_RATE } from './audio-fx.js';
import { mixGains } from './audio-mix.js';

export class Player {
  /**
   * @param {object} o
   * @param {HTMLVideoElement} o.screen
   * @param {HTMLVideoElement} o.camera
   * @param {() => object} o.getEdits
   * @param {(outputTime:number) => void} o.onTime
   * @param {() => void} o.onFrame   draw request
   * @param {(playing:boolean) => void} o.onPlayState
   */
  constructor(o) {
    Object.assign(this, o);
    this.time = 0;
    this.playing = false;
    this.hasCamera = false;
    this.mic = null; // <audio> for a separate mic track (P2-16a)
    this._raf = 0;
    this._loop = this._loop.bind(this);
    const redraw = () => !this.playing && this.onFrame();
    this.screen.addEventListener('seeked', redraw);
    this.screen.addEventListener('loadeddata', redraw);
    this.camera.addEventListener('seeked', redraw);
    this.screen.addEventListener('ended', () => this.pause());
  }

  static waitFor(el, event) {
    return new Promise((resolve, reject) => {
      el.addEventListener(event, resolve, { once: true });
      el.addEventListener('error', () => reject(el.error || new Error('Media failed to load')), { once: true });
    });
  }

  async load(screenUrl, cameraUrl, micUrl) {
    this.screen.crossOrigin = 'anonymous';
    this.screen.src = screenUrl;
    const waits = [Player.waitFor(this.screen, 'loadeddata')];
    if (cameraUrl) {
      this.hasCamera = true;
      this.camera.crossOrigin = 'anonymous';
      this.camera.muted = true;
      this.camera.src = cameraUrl;
      waits.push(Player.waitFor(this.camera, 'loadeddata'));
    }
    if (micUrl) {
      this.mic = document.createElement('audio');
      this.mic.crossOrigin = 'anonymous';
      this.mic.preload = 'auto';
      this.mic.src = micUrl;
      waits.push(Player.waitFor(this.mic, 'loadeddata'));
    }
    await Promise.all(waits);
    await this._setupAudio();
  }

  // Screen audio plays through the same effect chain the export uses (audio-fx.js).
  async _setupAudio() {
    try {
      this.audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'playback' });
      const src = this.audioCtx.createMediaElementSource(this.screen);
      this.audioChain = await createChain(this.audioCtx, 2);
      // per-clip volume/mute + fades (P2-16): same envelope function as the export
      this.envGain = this.audioCtx.createGain();
      this.envGain.connect(this.audioCtx.destination);
      if (this.mic) {
        // P2-16a: system audio -> sysGain, mic -> voice clarity -> micGain (as audio-mix.js exports it)
        this.sysGain = this.audioCtx.createGain();
        this.micGain = this.audioCtx.createGain();
        src.connect(this.sysGain).connect(this.envGain);
        this.audioCtx.createMediaElementSource(this.mic).connect(this.audioChain.input);
        this.audioChain.output.connect(this.micGain).connect(this.envGain);
      } else {
        src.connect(this.audioChain.input);
        this.audioChain.output.connect(this.envGain);
      }
      this._setChain(this.getEdits().audio, true);
    } catch (err) {
      // Fall back to the element's own output; effects are then export-only.
      console.warn('[player] audio effects unavailable:', err);
      this.audioChain = null;
    }
  }

  setAudio(audio) {
    if (this.audioChain) this._setChain(audio, false);
    this._applyEnvelope();
  }

  _setChain(audio, now) {
    if (!this.mic) return now ? this.audioChain.setNow(audio) : this.audioChain.set(audio);
    const g = mixGains(audio);
    const chainAudio = { ...audio, volume: 1 };
    if (now) {
      this.audioChain.setNow(chainAudio);
      this.sysGain.gain.value = g.system;
      this.micGain.gain.value = g.mic;
    } else {
      this.audioChain.set(chainAudio);
      this.sysGain.gain.setTargetAtTime(g.system, this.audioCtx.currentTime, 0.02);
      this.micGain.gain.setTargetAtTime(g.mic, this.audioCtx.currentTime, 0.02);
    }
  }

  _applyEnvelope() {
    const edits = this.getEdits();
    const g = audioEnvelopeAt(edits.clips, edits.audio, this.time);
    if (this.envGain) this.envGain.gain.setTargetAtTime(g, this.audioCtx.currentTime, 0.008);
    else {
      // no WebAudio: best effort
      this.screen.volume = clamp(g, 0, 1);
      if (this.mic) this.mic.volume = clamp(g, 0, 1);
    }
  }

  get duration() {
    return outputDuration(this.getEdits().clips);
  }

  /** Current position in source seconds (what is on screen). */
  get sourceTime() {
    return this.screen.currentTime;
  }

  _syncCamera(force) {
    this._syncMic(force);
    if (!this.hasCamera) return;
    const target = Math.min(this.screen.currentTime, (this.camera.duration || Infinity) - 0.05);
    if (force || Math.abs(this.camera.currentTime - target) > 0.12) this.camera.currentTime = Math.max(0, target);
  }

  // The mic follows the screen video; only re-seeked on real drift (each seek is an audible glitch).
  _syncMic(force) {
    if (!this.mic) return;
    const target = this.screen.currentTime;
    const end = (this.mic.duration || Infinity) - 0.02;
    if (target >= end) {
      if (!this.mic.paused) this.mic.pause();
      return;
    }
    if (force || Math.abs(this.mic.currentTime - target) > 0.08) this.mic.currentTime = Math.max(0, target);
    if (this.playing && this.mic.paused) this.mic.play().catch(() => {});
  }

  // Clip speed (P2-13): the media elements play at the clip's rate; pitch is preserved
  // (the export time-stretches audio the same way, see time-stretch.js).
  _applyRate(clip) {
    const rate = clip ? clipSpeed(clip) : 1;
    for (const m of [this.screen, this.hasCamera ? this.camera : null, this.mic]) {
      if (!m || m.playbackRate === rate) continue;
      m.preservesPitch = true;
      m.playbackRate = rate;
    }
  }

  seek(t) {
    this.time = clamp(t, 0, this.duration);
    const clips = this.getEdits().clips;
    const { index, source } = outputToSource(clips, this.time);
    this._applyRate(clips[index]);
    this.screen.currentTime = source;
    this._syncCamera(true);
    this._applyEnvelope();
    this.onTime(this.time);
  }

  async play() {
    if (this.playing) return;
    if (this.time >= this.duration - 0.05) this.seek(0);
    else this.seek(this.time);
    this.playing = true;
    this.onPlayState(true);
    try {
      if (this.audioCtx && this.audioCtx.state !== 'running') await this.audioCtx.resume();
      await this.screen.play();
      if (this.hasCamera) this.camera.play().catch(() => {});
      this._syncMic(true);
    } catch (err) {
      console.warn('[player] play failed', err);
      this.playing = false;
      this.onPlayState(false);
      return;
    }
    cancelAnimationFrame(this._raf);
    this._raf = requestAnimationFrame(this._loop);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.screen.pause();
    if (this.hasCamera) this.camera.pause();
    if (this.mic) this.mic.pause();
    cancelAnimationFrame(this._raf);
    this.onPlayState(false);
    this.onFrame();
  }

  toggle() {
    return this.playing ? this.pause() : this.play();
  }

  _loop() {
    if (!this.playing) return;
    const clips = this.getEdits().clips;
    const s = this.screen.currentTime;
    const out = sourceToOutput(clips, s);
    // find the clip we're in (or the next one if we drifted into a cut)
    const idx = clips.findIndex((c) => s >= c.start - 0.02 && s < c.end - 0.02);
    if (idx === -1 || out === null) {
      const next = clips.find((c) => c.start > s);
      if (next) {
        this._applyRate(next);
        this.screen.currentTime = next.start;
        this._syncCamera(true);
      } else {
        this.time = this.duration;
        this.onTime(this.time);
        this.pause();
        return;
      }
    } else {
      this._applyRate(clips[idx]);
      this.time = out;
      this._applyEnvelope();
      this._syncCamera(false);
      this.onTime(this.time);
    }
    this.onFrame();
    this._raf = requestAnimationFrame(this._loop);
  }
}
