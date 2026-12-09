// Recorder engine (runs in the main window renderer).
//
// Produces up to two independent files per recording so the editor can composite
// them later (webcam shape/position, backgrounds, zoom):
//   screen.webm  = display video + system audio (loopback)
//   mic.webm     = microphone only (P2-16a: separate so it gets its own volume and voice clarity)
//   camera.webm  = webcam video only
// Chunks are streamed to the main process every second (crash-safe).
// See docs/ARCHITECTURE.md "Recording pipeline".
(function () {
  const VIDEO_MIME_CANDIDATES = [
    // H.264 first: hardware-accelerated on most Windows GPUs -> fewer dropped frames.
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const MIC_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm'];
  const CAMERA_MIME_CANDIDATES = ['video/webm;codecs=h264', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

  const pickMime = (list) => list.find((m) => MediaRecorder.isTypeSupported(m)) || '';

  /** Resolve once `track` has produced a frame (or after timeoutMs, so a static source can't hang). */
  function waitForFirstFrame(track, timeoutMs) {
    if (!track) return Promise.resolve(false);
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = new MediaStream([track]);
    return new Promise((resolve) => {
      const done = (got) => {
        clearTimeout(timer);
        video.srcObject = null;
        resolve(got);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      video.requestVideoFrameCallback(() => done(true));
      video.play().catch(() => done(false));
    });
  }

  class Recorder {
    constructor(api) {
      this.api = api;
      this.state = 'idle'; // idle | starting | recording | paused | stopping
      this.id = null;
      this.streams = [];
      this.recorders = [];
      this.writeChains = {};
      this.writeError = null;
      this.audioCtx = null;
      this.onAutoStop = null; // set by UI: called when capture ends by itself (e.g. window closed)
      this.onWarning = null; // set by UI: (message) for non-fatal problems such as an unplugged mic
    }

    /**
     * @param {object} o
     * @param {{id,name,type,displayId}} o.source
     * @param {boolean} o.systemAudio
     * @param {boolean} o.mic
     * @param {string|null} o.micDeviceId
     * @param {boolean} o.camera
     * @param {string|null} o.cameraDeviceId
     * @param {number} o.fps
     * @param {number} o.videoBitsPerSecond
     */
    async start(o) {
      if (this.state !== 'idle') throw new Error('Recorder is busy');
      this.state = 'starting';
      try {
        // 1) Screen/window (+ system audio via Windows loopback)
        await this.api.capture.prepare(o.source.id, { systemAudio: o.systemAudio });
        const display = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: o.fps, max: o.fps } },
          audio: o.systemAudio,
        });
        this.streams.push(display);

        // 2) Microphone
        let micStream = null;
        if (o.mic) {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              deviceId: o.micDeviceId ? { exact: o.micDeviceId } : undefined,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          this.streams.push(micStream);
        }

        // 3) System audio stays with the screen video; the mic is recorded as its own file
        const screenStream = new MediaStream([...display.getVideoTracks(), ...display.getAudioTracks()]);
        const micOut = micStream ? this._micTrack(micStream.getAudioTracks()) : null;

        // 4) Webcam (separate file)
        let camStream = null;
        if (o.camera) {
          camStream = await navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: o.cameraDeviceId ? { exact: o.cameraDeviceId } : undefined,
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            },
            audio: false,
          });
          this.streams.push(camStream);
        }

        const screenMime = pickMime(VIDEO_MIME_CANDIDATES);
        const cameraMime = camStream ? pickMime(CAMERA_MIME_CANDIDATES) : null;
        const micMime = micOut ? pickMime(MIC_MIME_CANDIDATES) : null;

        // 5) Create the project on disk
        const { id } = await this.api.recording.create({
          source: o.source,
          region: o.region || null,
          audio: { system: display.getAudioTracks().length > 0, mic: Boolean(micStream) },
          camera: Boolean(camStream),
          mimeTypes: { screen: screenMime, camera: cameraMime, mic: micMime },
        });
        this.id = id;

        // Windows capture can take a moment to deliver its first frame (and only sends frames when
        // the screen changes). Start recording once a frame exists so video and audio both begin at
        // frame one instead of a black lead-in.
        await waitForFirstFrame(display.getVideoTracks()[0], 3000);

        // 6) Start recorders together, then start the main-process clock
        this.recorders.push(this._makeRecorder(screenStream, 'screen', screenMime, o.videoBitsPerSecond));
        if (camStream) this.recorders.push(this._makeRecorder(camStream, 'camera', cameraMime, 4_000_000));
        if (micOut) this.recorders.push(this._makeRecorder(micOut, 'mic', micMime, undefined, 128_000));
        for (const { rec } of this.recorders) rec.start(1000);
        await this.api.recording.began(id);
        this.state = 'recording';

        // If the captured window closes / screen goes away, stop gracefully.
        display.getVideoTracks()[0].addEventListener('ended', () => {
          if (this.state === 'recording' || this.state === 'paused') this.onAutoStop && this.onAutoStop();
        });
        // P1-16: an unplugged mic or webcam must not end the recording. The mic goes through an
        // AudioContext (silence from then on); the webcam file simply ends where the camera went away.
        const lost = (what) => () => {
          if (this.state === 'recording' || this.state === 'paused') this.onWarning && this.onWarning(`${what} disconnected. Recording continues without it.`);
        };
        if (micStream) micStream.getAudioTracks().forEach((t) => t.addEventListener('ended', lost('Microphone')));
        if (camStream) camStream.getVideoTracks().forEach((t) => t.addEventListener('ended', lost('Webcam')));
      } catch (err) {
        await this._teardown({ discard: true });
        throw err;
      }
    }

    pause() {
      if (this.state !== 'recording') return;
      for (const { rec } of this.recorders) if (rec.state === 'recording') rec.pause();
      this.state = 'paused';
      return this.api.recording.pause(this.id);
    }

    resume() {
      if (this.state !== 'paused') return;
      for (const { rec } of this.recorders) if (rec.state === 'paused') rec.resume();
      this.state = 'recording';
      return this.api.recording.resume(this.id);
    }

    togglePause() {
      return this.state === 'paused' ? this.resume() : this.pause();
    }

    /** Stop and keep the recording. Resolves to the project manifest. */
    async stop() {
      if (this.state !== 'recording' && this.state !== 'paused') return null;
      this.state = 'stopping';
      await this._stopRecorders();
      const id = this.id;
      await this._teardown({ discard: false });
      if (this.writeError) {
        await this.api.recording.discard(id).catch(() => {});
        throw this.writeError;
      }
      return this.api.recording.finish(id);
    }

    /** Stop and delete the recording. */
    async cancel() {
      if (this.state !== 'recording' && this.state !== 'paused') return;
      this.state = 'stopping';
      await this._stopRecorders();
      await this._teardown({ discard: true });
    }

    // ---- internals ----

    _micTrack(micTracks) {
      // The mic goes through an AudioContext: if it's unplugged the output keeps running (silence),
      // whereas a raw ended track would stall the MediaRecorder.
      this.audioCtx = new AudioContext({ sampleRate: 48000 });
      const dest = this.audioCtx.createMediaStreamDestination();
      dest.channelCount = 1;
      this.audioCtx.createMediaStreamSource(new MediaStream(micTracks)).connect(dest);
      return dest.stream;
    }

    _makeRecorder(stream, track, mimeType, videoBitsPerSecond, audioBitsPerSecond = 192_000) {
      const rec = new MediaRecorder(stream, {
        mimeType: mimeType || undefined,
        videoBitsPerSecond,
        audioBitsPerSecond,
      });
      this.writeChains[track] = Promise.resolve();
      rec.addEventListener('dataavailable', (e) => {
        if (!e.data || !e.data.size) return;
        const blob = e.data;
        // Chain writes per track so chunks reach disk in order.
        this.writeChains[track] = this.writeChains[track]
          .then(() => blob.arrayBuffer())
          .then((buf) => this.api.recording.writeChunk(this.id, track, buf))
          .catch((err) => {
            console.error(`[recorder] chunk write failed (${track})`, err);
            this.writeError = this.writeError || err;
          });
      });
      return { rec, track };
    }

    async _stopRecorders() {
      await Promise.all(
        this.recorders.map(
          ({ rec }) =>
            new Promise((resolve) => {
              if (rec.state === 'inactive') return resolve();
              rec.addEventListener('stop', resolve, { once: true });
              rec.stop();
            })
        )
      );
      await Promise.all(Object.values(this.writeChains));
    }

    async _teardown({ discard }) {
      for (const s of this.streams) s.getTracks().forEach((t) => t.stop());
      if (this.audioCtx) await this.audioCtx.close().catch(() => {});
      if (discard && this.id) await this.api.recording.discard(this.id).catch(() => {});
      this.streams = [];
      this.recorders = [];
      this.writeChains = {};
      this.audioCtx = null;
      if (discard) this.id = null;
      this.state = 'idle';
    }
  }

  App.Recorder = Recorder;
})();
