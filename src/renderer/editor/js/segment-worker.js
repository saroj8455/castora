// Module worker for the editor preview (camera-fx.js WorkerMasker): runs the person segmenter off
// the UI thread. Receives { id, image: ImageData 256x256 }, replies { id, mask } or { id, error }.
import { createSegmenter, segmentImage } from './camera-fx.js';

let segPromise = null;

self.onmessage = async (e) => {
  const { id, image } = e.data;
  try {
    segPromise ||= createSegmenter();
    const mask = segmentImage(await segPromise, image);
    self.postMessage({ id, mask }, mask ? [mask.data.buffer] : []);
  } catch (err) {
    segPromise = null;
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
