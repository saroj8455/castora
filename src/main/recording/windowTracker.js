// Window geometry while recording a window (ROADMAP P1-15/P1-15a), so cursor effects and auto-zoom
// work for window recordings too. Windows only, without a native addon: a PowerShell helper polls the
// window's CLIENT area (GetClientRect + ClientToScreen, per-monitor DPI aware) every 50 ms and prints a
// line when it changes. Window capture records the client area only (measured: the native title bar is
// not in the video), so that is the rectangle the cursor must be mapped against.
// The helper needs ~1 s to compile its interop type, so one is pre-started ("warm") when the source
// picker lists sources; a recording then hands it the HWND and tracking starts at once.
const { spawn } = require('child_process');
const { screen } = require('electron');

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class CastoraWin {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref P p);
}
'@
[void][CastoraWin]::SetProcessDpiAwarenessContext([IntPtr](-4))
$line = [Console]::In.ReadLine()
if (-not $line) { exit }
$h = [IntPtr][Int64]$line
$last = ''
[Console]::Out.WriteLine('ready')
while ([CastoraWin]::IsWindow($h)) {
  $r = New-Object CastoraWin+R
  $p = New-Object CastoraWin+P
  [void][CastoraWin]::GetClientRect($h, [ref]$r)
  [void][CastoraWin]::ClientToScreen($h, [ref]$p)
  $s = "$($p.X) $($p.Y) $($r.Ri - $r.L) $($r.B - $r.T) $([int][CastoraWin]::IsIconic($h))"
  if ($s -ne $last) { [Console]::Out.WriteLine($s); $last = $s }
  Start-Sleep -Milliseconds 50
}
`;

const WARM_IDLE_MS = 3 * 60 * 1000; // an unused warm helper is stopped after this
let warm = null; // { proc, timer }

function spawnHelper() {
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], { windowsHide: true });
}

/** Start a helper in the background so the next window recording can track from its first frame. */
function prewarm() {
  if (process.platform !== 'win32') return;
  if (warm) {
    clearTimeout(warm.timer);
  } else {
    try {
      const proc = spawnHelper();
      proc.on('error', () => (warm = null));
      proc.on('exit', () => {
        if (warm && warm.proc === proc) warm = null;
      });
      warm = { proc };
    } catch {
      return;
    }
  }
  const w = warm;
  w.timer = setTimeout(() => {
    if (warm === w) {
      warm = null;
      try {
        w.proc.kill();
      } catch {}
    }
  }, WARM_IDLE_MS);
}

function takeHelper() {
  if (warm && warm.proc.exitCode === null) {
    const { proc, timer } = warm;
    clearTimeout(timer);
    warm = null;
    return proc;
  }
  return spawnHelper();
}

/** "window:197642:0" -> "197642" (desktopCapturer window ids carry the HWND), else null. */
function hwndFromSourceId(id) {
  const m = /^window:(\d+):/.exec(String(id || ''));
  return m ? m[1] : null;
}

class WindowTracker {
  constructor(hwnd) {
    this.hwnd = hwnd;
    this.samples = []; // { t, x, y, w, h } DIPs, client area, step function (only when it changes)
    this.proc = null;
    this.latest = null;
    this.clock = null;
  }

  /** Hand the HWND to a (warm) helper; resolves `ready` once it is tracking. Call before recording begins. */
  prepare() {
    if (process.platform !== 'win32' || !this.hwnd) return;
    this.ready = new Promise((resolve) => {
      let buf = '';
      try {
        this.proc = takeHelper();
        this.proc.stdin.write(`${this.hwnd}\n`);
      } catch (err) {
        console.warn('[window] tracker unavailable:', err.message);
        return resolve(false);
      }
      const timer = setTimeout(() => resolve(false), 8000);
      this.proc.stdout.on('data', (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line === 'ready') {
            clearTimeout(timer);
            resolve(true);
          } else if (line) this._onLine(line);
        }
      });
      this.proc.stderr.on('data', (d) => console.warn('[window] tracker:', d.toString().trim().slice(0, 300)));
      this.proc.on('error', (err) => {
        console.warn('[window] tracker failed:', err.message);
        clearTimeout(timer);
        resolve(false);
      });
      this.proc.on('exit', () => {
        clearTimeout(timer);
        resolve(false);
        this.proc = null;
      });
    });
  }

  _onLine(line) {
    const [px, py, pw, ph, minimized] = line.split(' ').map(Number);
    if (![px, py, pw, ph].every(Number.isFinite) || minimized || pw <= 0 || ph <= 0) return;
    // physical pixels -> DIPs (same space as getCursorScreenPoint)
    const d = typeof screen.screenToDipRect === 'function' ? screen.screenToDipRect(null, { x: px, y: py, width: pw, height: ph }) : { x: px, y: py, width: pw, height: ph };
    this.latest = { x: Math.round(d.x), y: Math.round(d.y), w: Math.round(d.width), h: Math.round(d.height) };
    this._record();
  }

  _record() {
    if (!this.clock || !this.latest || this.clock.paused) return;
    const last = this.samples[this.samples.length - 1];
    const b = this.latest;
    if (last && last.x === b.x && last.y === b.y && last.w === b.w && last.h === b.h) return;
    this.samples.push({ t: this.samples.length ? Math.round(this.clock.elapsed()) : 0, ...b });
  }

  /** Recording clock started: from now on, changes are timestamped. */
  start(clock) {
    this.clock = clock;
    this._record(); // the position at t = 0
  }

  stop() {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
    this.clock = null;
    return this.samples;
  }
}

module.exports = { WindowTracker, hwndFromSourceId, prewarm };
