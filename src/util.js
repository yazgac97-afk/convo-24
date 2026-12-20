// Small DOM + misc helpers shared by every module.
import { t } from './i18n.js';

// Everywhere in this app, append() takes nested arrays and skips null/false (the native one would
// stringify them). Patched once, before any view renders.
if (typeof Element !== 'undefined') for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  const native = proto.append;
  proto.append = function (...kids) {
    native.apply(this, kids.flat(Infinity).filter((k) => k != null && k !== false));
  };
}

export const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Hyperscript: h('div.cls#id', {onclick, ...attrs}, ...children) */
export function h(sel, attrs, ...kids) {
  if (attrs == null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) {
    if (attrs != null) kids.unshift(attrs);
    attrs = {};
  }
  const m = sel.match(/^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i);
  const node = document.createElement((m && m[1]) || 'div');
  if (m && m[2]) for (const part of m[2].match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') node.classList.add(part.slice(1)); else node.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'value') node.value = v;
    else if (k === 'checked') node.checked = !!v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  append(node, kids);
  return node;
}
function append(node, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    node.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export const clear = (n) => { while (n.firstChild) n.firstChild.remove(); return n; };

export function debounce(fn, ms) {
  let tm;
  const d = (...a) => { clearTimeout(tm); tm = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(tm); fn(...a); };
  return d;
}

export function fmtDate(ts, withTime = true) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  const s = `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
  return withTime ? `${s} ${p(d.getHours())}:${p(d.getMinutes())}` : s;
}
export function dayKey(ts) { const d = new Date(ts); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }

// ---- toasts ---------------------------------------------------------------
export function toast(msg, kind = 'info', ms = 3200, action) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div#toasts'); document.body.append(box); }
  const n = h('div.toast.' + kind, { role: 'status' }, msg,
    action ? h('button.toast-act', { onclick: () => { n.remove(); action.run(); } }, action.label) : null);
  if (action) ms = Math.max(ms, 6000);
  box.append(n);
  while (box.children.length > 2) box.firstChild.remove();
  setTimeout(() => { n.classList.add('out'); setTimeout(() => n.remove(), 300); }, ms);
}

// ---- modal (no native alert/confirm: they are unreliable inside WebViews) -----
export function modal(title, body, actions = [{ label: t('ok'), value: true, primary: true }], opts = {}) {
  return new Promise((resolve) => {
    const close = (v) => { wrap.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    const bodyNode = typeof body === 'string' ? h('p', body) : body;
    const wrap = h('div.modal-wrap', { onclick: (e) => { if (e.target === wrap && !opts.sticky) close(null); } },
      h('div.modal' + (opts.wide ? '.wide' : ''), { role: 'dialog', 'aria-modal': 'true' },
        h('div.modal-h', title),
        h('div.modal-b', bodyNode),
        h('div.modal-f', actions.map((a) => h('button.btn' + (a.primary ? '.pri' : '') + (a.danger ? '.danger' : ''),
          { onclick: () => close(typeof a.value === 'function' ? a.value() : a.value) }, a.label)))));
    document.body.append(wrap);
    document.addEventListener('keydown', onKey);
    const f = wrap.querySelector('input,textarea,select');
    if (f) setTimeout(() => f.focus(), 30);
  });
}
export const confirmBox = (title, text, danger = false) =>
  modal(title, text, [{ label: t('cancel'), value: false }, { label: danger ? t('delete') : t('ok'), value: true, primary: !danger, danger }]);

export async function promptBox(title, label, value = '', multiline = false) {
  const inp = multiline ? h('textarea.inp', { rows: 6, value }) : h('input.inp', { value });
  const v = await modal(title, h('label.fld', h('span', label), inp),
    [{ label: t('cancel'), value: null }, { label: t('ok'), value: () => inp.value, primary: true }]);
  return v;
}

// ---- files ----------------------------------------------------------------
export function readFile(file, as = 'text') {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    if (as === 'dataURL') r.readAsDataURL(file);
    else if (as === 'buffer') r.readAsArrayBuffer(file);
    else r.readAsText(file);
  });
}
/** Downscale an image file to a JPEG data URL (keeps vision requests small). */
export async function imageToJpeg(file, maxSide = 1600) {
  const url = await readFile(file, 'dataURL');
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const s = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const data = c.toDataURL('image/jpeg', 0.86);
  return { mime: 'image/jpeg', data: data.split(',')[1], preview: data };
}
export function download(name, text, mime = 'application/json') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: mime })), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

export function copyText(s) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(s).then(() => toast(t('copied')), () => fallbackCopy(s));
  fallbackCopy(s);
}
function fallbackCopy(s) {
  const ta = h('textarea', { style: { position: 'fixed', opacity: 0 } }); ta.value = s; document.body.append(ta); ta.select();
  try { document.execCommand('copy'); toast(t('copied')); } catch { /* ignore */ } ta.remove();
}

/** Tokens are estimated (≈3.6 chars per token for mixed TR/EN text). */
export const estTokens = (s) => Math.ceil((s || '').length / 3.6);

export function chips(options, selected, onChange, multi = true) {
  const wrap = h('div.chips');
  const sel = new Set(Array.isArray(selected) ? selected : [selected]);
  for (const o of options) {
    const val = typeof o === 'string' ? o : o.value;
    const lab = typeof o === 'string' ? o : o.label;
    const b = h('button.chip' + (sel.has(val) ? '.on' : ''), { type: 'button', title: o.title || '' }, lab);
    b.onclick = () => {
      if (multi) { sel.has(val) ? sel.delete(val) : sel.add(val); b.classList.toggle('on'); onChange([...sel]); }
      else { wrap.querySelectorAll('.chip').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onChange(val); }
    };
    wrap.append(b);
  }
  return wrap;
}

export function seg(options, value, onChange) { return chips(options, value, onChange, false); }

export function spinner(text = '') { return h('div.spin', h('i'), text); }
