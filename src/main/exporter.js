// Export file sink. The renderer encodes (WebCodecs via mediabunny) and streams bytes here.
// The output path is chosen by a native save dialog in main; the renderer only holds a token.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { app, clipboard, dialog, shell } = require('electron');
const settings = require('./settings');

const jobs = new Map(); // token -> { path, handle }

const FORMATS = {
  mp4: { name: 'MP4 video', extensions: ['mp4'] },
  webm: { name: 'WebM video', extensions: ['webm'] },
  gif: { name: 'GIF animation', extensions: ['gif'] },
  srt: { name: 'SubRip subtitles', extensions: ['srt'] },
};

function safeName(title) {
  return String(title || 'Castora export').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim().slice(0, 120) || 'Castora export';
}

/**
 * @returns {{token:string, path:string, name:string}|null} null if the user cancelled
 */
/** "<name>.ext", or "<name> (2).ext", "<name> (3).ext"… so quick export never overwrites. */
function uniquePath(dir, name, ext) {
  let p = path.join(dir, `${name}.${ext}`);
  for (let n = 2; fs.existsSync(p); n++) p = path.join(dir, `${name} (${n}).${ext}`);
  return p;
}

async function begin(win, { title, format, projectId, projectFile, quick }) {
  if (!FORMATS[format] && !projectFile) throw new Error('Unknown export format');
  const fileName = `${safeName(title)}.${format}`;
  let target;
  if (projectId && projectFile) {
    // Post-processing writes (e.g. remuxed screen.mp4) go straight into the project folder.
    if (!/^[\w-]+\.(mp4|jpg|ogg)$/.test(projectFile)) throw new Error('Invalid project file');
    target = path.join(require('./library').projectDir(projectId), projectFile);
  } else if (process.argv.includes('--selftest')) {
    target = path.join(app.getPath('temp'), `castora-selftest-${Date.now()}.${format}`);
  } else if (quick === true) {
    // Quick export (P3-10): no dialog, straight into <outputDir>/Exports with a unique name.
    const dir = path.join(settings.getOutputDir(), 'Exports');
    fs.mkdirSync(dir, { recursive: true });
    target = uniquePath(dir, safeName(title), format);
  } else {
    const dir = path.join(settings.getOutputDir(), 'Exports');
    fs.mkdirSync(dir, { recursive: true });
    const res = await dialog.showSaveDialog(win, {
      title: 'Export video',
      defaultPath: path.join(dir, fileName),
      filters: [FORMATS[format]],
    });
    if (res.canceled || !res.filePath) return null;
    target = res.filePath;
  }
  const handle = await fs.promises.open(target, 'w');
  const token = crypto.randomUUID();
  jobs.set(token, { path: target, handle });
  return { token, path: target, name: path.basename(target) };
}

function job(token) {
  const j = jobs.get(token);
  if (!j) throw new Error('Unknown export job');
  return j;
}

async function write(token, data, position) {
  const j = job(token);
  const buf = Buffer.from(data);
  await j.handle.write(buf, 0, buf.length, typeof position === 'number' ? position : null);
}

async function finish(token) {
  const j = job(token);
  await j.handle.close();
  j.handle = null;
  const { size } = await fs.promises.stat(j.path);
  return { path: j.path, size };
}

async function abort(token) {
  const j = jobs.get(token);
  if (!j) return;
  if (j.handle) await j.handle.close().catch(() => {});
  await fs.promises.rm(j.path, { force: true });
  jobs.delete(token);
}

function reveal(token) {
  shell.showItemInFolder(job(token).path);
}

function open(token) {
  return shell.openPath(job(token).path);
}

/**
 * Put the exported FILE (not its path) on the clipboard so it can be pasted into Explorer,
 * chat apps or an email. Windows: .NET Clipboard.SetFileDropList (CF_HDROP) in an STA PowerShell
 * (Set-Clipboard -LiteralPath reported success but left the clipboard empty in testing). The path
 * is passed through an environment variable, never interpolated into the command.
 */
function copyFile(token) {
  const p = job(token).path;
  if (process.platform !== 'win32') {
    clipboard.writeText(p);
    return Promise.resolve({ mode: 'path' });
  }
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command',
        'Add-Type -AssemblyName System.Windows.Forms; $c = New-Object System.Collections.Specialized.StringCollection; [void]$c.Add($env:CASTORA_CLIP_PATH); [System.Windows.Forms.Clipboard]::SetFileDropList($c)',
      ],
      { env: { ...process.env, CASTORA_CLIP_PATH: p }, windowsHide: true, timeout: 15000 },
      (err) => (err ? reject(new Error('Could not copy the file to the clipboard.')) : resolve({ mode: 'file' })),
    );
  });
}

module.exports = { begin, write, finish, abort, reveal, open, copyFile, uniquePath };
