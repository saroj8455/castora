// Post-processing after a recording (also run by the editor for unprocessed projects):
//  1. Remux screen.webm / camera.webm / mic.webm -> .mp4 WITHOUT re-encoding (mediabunny Conversion).
//     MediaRecorder WebM has no duration/cues; MP4 seeks precisely and plays everywhere.
//  2. Read media info (duration, dimensions) into project.json "media".
//  3. Write a thumbnail.jpg for the Library.
// The raw .webm files are deleted only after a successful remux.
import * as mb from '../vendor/mediabunny.mjs';
import { fileWritable } from './io.mjs';

async function remux(api, project, track, onProgress) {
  const file = project.files[track];
  if (!file || !file.endsWith('.webm')) return { file, remuxed: false };
  const outFile = `${track}.mp4`;
  const job = await api.exporter.begin({ projectId: project.id, projectFile: outFile });
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.UrlSource(project.urls[track]) });
  const output = new mb.Output({
    format: new mb.Mp4OutputFormat(),
    target: new mb.StreamTarget(fileWritable(api, job.token), { chunked: true, chunkSize: 8 * 1024 * 1024 }),
  });
  try {
    const conversion = await mb.Conversion.init({ input, output, showWarnings: false });
    if (!conversion.isValid) throw new Error('Remux not possible: ' + JSON.stringify(conversion.discardedTracks.map((d) => d.reason)));
    conversion.onProgress = (p) => onProgress && onProgress(p);
    await conversion.execute();
    await api.exporter.finish(job.token);
    return { file: outFile, remuxed: true };
  } catch (err) {
    await api.exporter.abort(job.token);
    console.warn(`[postprocess] remux of ${track} failed, keeping WebM:`, err);
    return { file, remuxed: false };
  }
}

async function readMedia(url) {
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.UrlSource(url) });
  const track = await input.getPrimaryVideoTrack();
  const duration = await input.computeDuration();
  return { input, track, duration, width: track.displayWidth, height: track.displayHeight };
}

async function makeThumbnail(api, project, info) {
  const sink = new mb.VideoSampleSink(info.track);
  // Relative to the first frame: capture may start delivering frames slightly after t=0.
  const first = await info.track.getFirstTimestamp();
  const t = first + Math.min(1, Math.max(0, info.duration - first) / 2);
  const sample = (await sink.getSample(t)) || (await sink.getSample(first));
  if (!sample) return null;
  const w = 480;
  const h = Math.round((w * info.height) / info.width);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  sample.draw(ctx, 0, 0, w, h);
  sample.close();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  await api.project.writeFile(project.id, 'thumbnail.jpg', new Uint8Array(await blob.arrayBuffer()));
  return 'thumbnail.jpg';
}

/**
 * @param {object} api window.api
 * @param {string} id project id
 * @param {(fraction:number, label:string)=>void} [onProgress]
 * @returns {Promise<object>} the updated project (api.project.get shape)
 */
export async function postprocess(api, id, onProgress) {
  let project = await api.project.get(id);
  if (project.processed) return project;
  const progress = (f, label) => onProgress && onProgress(Math.max(0, Math.min(1, f)), label);

  const files = { ...project.files };
  const deleteFiles = [];
  const tracks = ['screen', 'camera', 'mic'].filter((t) => files[t]);
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    const res = await remux(api, project, t, (p) => progress((i + p) / (tracks.length + 1), 'Optimizing video…'));
    if (res.remuxed) deleteFiles.push(files[t]);
    files[t] = res.file;
  }
  // Point the manifest at the new files first, then delete the old ones.
  project = await api.project.update(id, { patch: { files } });

  progress(tracks.length / (tracks.length + 1), 'Reading media…');
  const screen = await readMedia(project.urls.screen);
  const media = { duration: screen.duration, width: screen.width, height: screen.height };
  if (project.urls.camera) {
    const cam = await readMedia(project.urls.camera);
    Object.assign(media, { cameraWidth: cam.width, cameraHeight: cam.height, cameraDuration: cam.duration });
  }
  if (project.urls.mic) {
    // separate mic track (P2-16a): audio only
    const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.UrlSource(project.urls.mic) });
    media.micDuration = await input.computeDuration();
  }
  const thumbnail = await makeThumbnail(api, project, screen).catch((err) => {
    console.warn('[postprocess] thumbnail failed', err);
    return null;
  });

  await api.project.update(id, { patch: { processed: true, media, thumbnail }, deleteFiles });
  progress(1, 'Done');
  return api.project.get(id);
}
