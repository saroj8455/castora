// Small DOM/format helpers shared by renderer scripts (classic scripts, global App namespace).
window.App = window.App || {};

App.util = {
  $(sel, root = document) {
    return root.querySelector(sel);
  },

  $all(sel, root = document) {
    return Array.from(root.querySelectorAll(sel));
  },

  /** el('button', { class: 'btn', onclick: fn }, ['Text', childNode]) */
  el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of [].concat(children)) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  },

  formatDuration(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  },

  formatBytes(n) {
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB'];
    let i = -1;
    do {
      n /= 1024;
      i++;
    } while (n >= 1024 && i < units.length - 1);
    return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
  },

  sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  },

  toast(message, kind = 'info') {
    const host = document.getElementById('toasts');
    if (!host) return;
    const t = App.util.el('div', { class: `toast toast-${kind}`, text: message });
    host.append(t);
    setTimeout(() => t.remove(), 4500);
  },
};
