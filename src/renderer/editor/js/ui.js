// DOM helpers and two-way bound inspector controls.
export function el(tag, attrs = {}, children = []) {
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
}

export function formatTime(sec, withTenths = false) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  const ss = withTenths ? r.toFixed(1).padStart(4, '0') : String(Math.floor(r)).padStart(2, '0');
  return `${m}:${ss}`;
}

export function toast(message, kind = 'info') {
  const host = document.getElementById('toasts');
  const t = el('div', { class: `toast toast-${kind}`, text: message });
  host.append(t);
  setTimeout(() => t.remove(), 4500);
}

/**
 * Binder: builds inspector controls whose values are pulled from state via get()
 * and pushed with set(value, key). Call binder.sync() after every state change.
 */
export class Binder {
  constructor() {
    this.syncers = [];
  }

  sync() {
    for (const s of this.syncers) s();
  }

  _add(fn) {
    this.syncers.push(fn);
    fn();
  }

  section(title, children, extraClass = '') {
    return el('div', { class: `insp-section ${extraClass}` }, [title ? el('h3', { text: title }) : null, ...children]);
  }

  row(label, control) {
    return el('label', { class: 'insp-row' }, [el('span', { class: 'insp-label', text: label }), control]);
  }

  slider({ label, min, max, step = 0.01, get, set, format = (v) => v.toFixed(2) }) {
    const input = el('input', { type: 'range', min, max, step });
    const value = el('span', { class: 'insp-value' });
    const key = `slider-${label}-${Math.random()}`;
    input.addEventListener('input', () => set(Number(input.value), key));
    this._add(() => {
      const v = get();
      if (document.activeElement !== input) input.value = String(v);
      value.textContent = format(v);
    });
    return el('div', { class: 'insp-row' }, [el('span', { class: 'insp-label', text: label }), el('div', { class: 'insp-slider' }, [input, value])]);
  }

  toggle({ label, get, set }) {
    const input = el('input', { type: 'checkbox' });
    input.addEventListener('change', () => set(input.checked));
    this._add(() => (input.checked = Boolean(get())));
    return el('label', { class: 'insp-row insp-toggle' }, [el('span', { class: 'insp-label', text: label }), el('span', { class: 'switch' }, [input, el('span', { class: 'switch-track' })])]);
  }

  segmented({ label, options, get, set }) {
    const buttons = options.map((o) => el('button', { class: 'seg-btn', text: o.label, title: o.title || o.label, onclick: () => set(o.id) }));
    this._add(() => {
      const v = get();
      buttons.forEach((b, i) => b.classList.toggle('active', options[i].id === v));
    });
    const seg = el('div', { class: 'seg' }, buttons);
    return label ? el('div', { class: 'insp-row insp-col' }, [el('span', { class: 'insp-label', text: label }), seg]) : seg;
  }

  color({ label, get, set }) {
    const input = el('input', { type: 'color' });
    const key = `color-${label}-${Math.random()}`;
    input.addEventListener('input', () => set(input.value, key));
    this._add(() => (input.value = get()));
    return this.row(label, input);
  }

  swatches({ items, get, set }) {
    const nodes = items.map((it) => el('button', { class: 'swatch', style: `background:${it.css}`, title: it.title || it.id, onclick: () => set(it.id) }));
    this._add(() => {
      const v = get();
      nodes.forEach((n, i) => n.classList.toggle('active', items[i].id === v));
    });
    return el('div', { class: 'swatches' }, nodes);
  }

  /** Arbitrary node whose content is re-rendered on sync. */
  dynamic(render) {
    const host = el('div');
    this._add(() => host.replaceChildren(...[].concat(render() || [])));
    return host;
  }
}
