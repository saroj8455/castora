// AudioWorklet shim, loaded before the vendored RNNoise processor (audio-fx.js).
// The processor initialises WebAssembly asynchronously and outputs silence until it is ready;
// offline (export) rendering would finish before that. This wraps the class so it posts
// 'castora:ready' the moment its `processor` is assigned, and the export waits for it.
const register = globalThis.registerProcessor;
globalThis.registerProcessor = (name, Base) => {
  class Ready extends Base {}
  Object.defineProperty(Ready.prototype, 'processor', {
    configurable: true,
    get() {
      return this.__castoraProcessor;
    },
    set(v) {
      this.__castoraProcessor = v;
      if (v && !this.__castoraReady) {
        this.__castoraReady = true;
        this.port.postMessage('castora:ready');
      }
    },
  });
  register(name, Ready);
};
