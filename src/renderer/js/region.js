// Area-selection overlay logic: drag a rectangle, then confirm (button / Enter / double-click)
// or cancel (Esc / right-click). Sends a rect normalized to this display to main (region:done).
(() => {
  const box = document.getElementById('box');
  const size = document.getElementById('size');
  const actions = document.getElementById('actions');
  let start = null;
  let rect = null;

  function draw() {
    if (!rect) return;
    box.classList.add('show');
    document.body.classList.add('has-box');
    Object.assign(box.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
    const dpr = window.devicePixelRatio || 1;
    size.textContent = `${Math.round(rect.w * dpr)} × ${Math.round(rect.h * dpr)}`;
    size.style.top = rect.y < 32 ? '6px' : '-28px';
    size.style.left = rect.y < 32 ? '6px' : '0';
    actions.style.bottom = rect.y + rect.h > window.innerHeight - 52 ? '6px' : '-46px';
    actions.style.right = rect.y + rect.h > window.innerHeight - 52 ? '6px' : '0';
  }

  function confirm() {
    if (!rect || rect.w < 16 || rect.h < 16) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    window.api.region.done({ x: rect.x / W, y: rect.y / H, w: rect.w / W, h: rect.h / H });
  }

  const cancel = () => window.close();

  window.addEventListener('mousedown', (e) => {
    if (e.button === 2) return cancel();
    if (e.button !== 0 || actions.contains(e.target)) return;
    start = { x: e.clientX, y: e.clientY };
    rect = { x: start.x, y: start.y, w: 0, h: 0 };
    actions.classList.add('hidden');
    draw();
  });
  window.addEventListener('mousemove', (e) => {
    if (!start) return;
    const x = Math.max(0, Math.min(e.clientX, window.innerWidth));
    const y = Math.max(0, Math.min(e.clientY, window.innerHeight));
    rect = { x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) };
    draw();
  });
  window.addEventListener('mouseup', () => {
    if (!start) return;
    start = null;
    if (rect && rect.w >= 16 && rect.h >= 16) actions.classList.remove('hidden');
  });
  window.addEventListener('dblclick', confirm);
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') cancel();
    if (e.key === 'Enter') confirm();
  });
  document.getElementById('btn-ok').addEventListener('click', confirm);
  document.getElementById('btn-cancel').addEventListener('click', cancel);
})();
