// castora-media://project/<id>/<file> serves project files to renderers with HTTP Range support.
// castora-media://models/<modelId>/<file> serves the pinned on-device caption model files (P4-06).
// <video> needs ranges to seek, and mediabunny's UrlSource reads files lazily instead of loading
// multi-GB recordings into memory. The renderer never sends raw paths: only (id, file name) pairs,
// both validated in library.js.
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { protocol } = require('electron');
const { MEDIA_SCHEME } = require('../shared/constants');
const library = require('./library');
const localModel = require('./ai/localModel');

const FILE_RE = /^[\w.-]+$/;
const MIME = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** Must run before app 'ready'. */
function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
    },
  ]);
}

const notFound = () => new Response('Not found', { status: 404 });

function handle() {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      let filePath;
      let file;
      if (url.host === 'project') {
        const [id, name] = url.pathname.slice(1).split('/').map(decodeURIComponent);
        if (!name || !FILE_RE.test(name)) return notFound();
        file = name;
        filePath = path.join(library.projectDir(id), file);
      } else if (url.host === 'models') {
        // only the pinned files of the known model (localModel.filePath whitelists them)
        const [modelId, ...rest] = url.pathname.slice(1).split('/').map(decodeURIComponent);
        file = rest.join('/');
        filePath = localModel.filePath(modelId, file);
        if (!filePath) return notFound();
      } else return notFound();
      const stat = await fs.promises.stat(filePath).catch(() => null);
      if (!stat || !stat.isFile()) return notFound();

      const size = stat.size;
      const headers = {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
        'Cache-Control': 'no-cache',
      };

      let start = 0;
      let end = size - 1;
      let status = 200;
      const range = request.headers.get('Range');
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        if (m) {
          if (m[1] === '' && m[2] !== '') {
            start = Math.max(0, size - Number(m[2])); // suffix range
          } else {
            start = Number(m[1] || 0);
            if (m[2] !== '') end = Math.min(Number(m[2]), size - 1);
          }
          if (start > end || start >= size) {
            return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
          }
          status = 206;
          headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
        }
      }
      headers['Content-Length'] = String(end - start + 1);

      if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers });
      const body = Readable.toWeb(fs.createReadStream(filePath, { start, end }));
      return new Response(body, { status, headers });
    } catch (err) {
      console.error('[media] request failed', err);
      return new Response('Error', { status: 500 });
    }
  });
}

module.exports = { registerScheme, handle };
