// `npm run icons`: renders src/assets/logo.svg to PNGs and a multi-size Windows .ico.
// Outputs: build/icon.ico (installer/exe), build/icon.png (256), src/assets/icon.png (window),
// src/assets/tray.png (16/32 tray). Re-run whenever the logo changes.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const root = path.join(__dirname, '..');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

function buildIco(pngs) {
  // ICO with embedded PNG images (supported since Windows Vista).
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, data }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...pngs.map((p) => p.data)]);
}

app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(root, 'src/assets/logo.svg'), 'utf8');
  const win = new BrowserWindow({ show: false });
  await win.loadURL('data:text/html,<html><body></body></html>');
  const script = `
    (async () => {
      const img = new Image();
      img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))};
      await img.decode();
      const out = {};
      for (const s of ${JSON.stringify(SIZES)}) {
        const c = document.createElement('canvas');
        c.width = c.height = s;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, s, s);
        out[s] = c.toDataURL('image/png').split(',')[1];
      }
      return out;
    })()`;
  const result = await win.webContents.executeJavaScript(script);
  const pngs = SIZES.map((size) => ({ size, data: Buffer.from(result[size], 'base64') }));

  fs.mkdirSync(path.join(root, 'build'), { recursive: true });
  fs.writeFileSync(path.join(root, 'build/icon.ico'), buildIco(pngs));
  fs.writeFileSync(path.join(root, 'build/icon.png'), pngs.find((p) => p.size === 256).data);
  fs.writeFileSync(path.join(root, 'src/assets/icon.png'), pngs.find((p) => p.size === 256).data);
  fs.writeFileSync(path.join(root, 'src/assets/tray.png'), pngs.find((p) => p.size === 32).data);
  console.log('[icons] wrote build/icon.ico, build/icon.png, src/assets/icon.png, src/assets/tray.png');
  app.exit(0);
});
