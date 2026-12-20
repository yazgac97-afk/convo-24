import './styles.css';
import { h, clear, modal, toast, promptBox } from './util.js';
import { t, setLang } from './i18n.js';
import * as store from './store.js';
import { app, loadAll, persist, activePersona, setActive, newPersona, recentPersonas } from './state.js';
import { openCopilot, resetCopilot } from './views/copilot.js';
import { App as CapApp } from '@capacitor/app';
import { listenForShares, b64ToFile } from './native.js';
import { receiveShared, respondState } from './views/respond.js';
import { isSample, startSample, clearSample, sampleIncoming } from './sample.js';

import * as home from './views/home.js';
import * as personas from './views/personas.js';
import * as respond from './views/respond.js';
import * as simulate from './views/simulate.js';
import * as branchesV from './views/branches.js';
import * as twin from './views/twin.js';
import * as train from './views/train.js';
import * as settings from './views/settings.js';

export const ROUTES = {
  home: { view: home, icon: '◧' },
  respond: { view: respond, icon: '↩' },
  simulate: { view: simulate, icon: '◌' },
  branches: { view: branchesV, icon: '⑂' },
  train: { view: train, icon: '◎' },
  personas: { view: personas, icon: '☰' },
  twin: { view: twin, icon: '◐' },
  settings: { view: settings, icon: '⚙' },
};
const BOTTOM = ['home', 'respond', 'practice', 'personas'];
export const PRACTICE = ['simulate', 'branches', 'train'];
const MORE = ['twin', 'settings'];

/** Pratik = one bottom tab for Simulation / Branches / Training; it reopens the last one used. */
const practiceRoute = () => (PRACTICE.includes(app.settings.lastPractice) ? app.settings.lastPractice : 'simulate');

/** Shared UI context. `focus` is what the copilot works on (selected reply, draft…). */
export const ui = {
  route: 'home', params: {}, focus: null, scenario: null,
  setFocus(f) { ui.focus = f; document.body.classList.toggle('has-focus', !!f); },
  go(route, params = {}) { ui.params = params; if (location.hash !== '#/' + route) location.hash = '#/' + route; else render(); },
  refresh() { render(); },
};
window.__ui = ui;
// test hook, only on the local test server (never on device: Capacitor serves from https://localhost)
if (location.hostname === '127.0.0.1') import('./state.js').then((m) => { window.__debug = { app: m.app, messages: m.messages, setActive: m.setActive, share: (x) => onShared(x), persist: m.persist }; });

function applyTheme() {
  document.documentElement.dataset.theme = app.settings.theme;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = app.settings.theme === 'light' ? '#babab9' : app.settings.theme === 'hybrid' ? '#f3f5f5' : '#000000';
}
export function applyPrefs() { setLang(app.settings.uiLang); applyTheme(); }
ui.applyPrefs = applyPrefs;

let root, mainEl;

function personaPicker() {
  const p = activePersona();
  const q = h('input.inp', { type: 'search', placeholder: t('search_person'), 'aria-label': t('search_person') });
  const list = h('div.pick-list');
  const close = () => wrap.remove();
  const choose = (id) => { setActive(id); close(); shell(); render(); };
  const draw = () => {
    const f = q.value.trim().toLocaleLowerCase(app.settings.uiLang);
    const rec = recentPersonas().filter((x) => x.id !== p?.id);
    const all = app.personas.filter((x) => !f || x.name.toLocaleLowerCase(app.settings.uiLang).includes(f));
    const row = (x) => h('button.pick-i' + (p && x.id === p.id ? '.on' : ''), { onclick: () => choose(x.id) }, h('span.av', x.name.slice(0, 1).toLocaleUpperCase(app.settings.uiLang)), x.name);
    clear(list).append(
      !f && rec.length ? h('div.lbl', t('recent')) : null, !f ? rec.slice(0, 3).map(row) : null,
      h('div.lbl', t('nav_personas')), all.length ? all.map(row) : h('p.small.muted', t('no_match')),
      h('button.pick-i' + (!p ? '.on' : ''), { onclick: () => choose('none') }, h('span.av.dim', '∅'), t('no_persona_continue')),
      h('button.pick-i', { onclick: async () => { close(); const name = await promptBox(t('new_persona'), t('name')); if (name && name.trim()) { const np = newPersona(name.trim()); setActive(np.id); ui.go('personas', { id: np.id }); shell(); render(); } } }, h('span.av', '+'), t('new_persona')));
  };
  q.addEventListener('input', draw);
  const wrap = h('div.sheet-wrap', { onclick: (e) => { if (e.target === wrap) close(); } }, h('div.sheet.picker', { role: 'dialog', 'aria-label': t('persona') }, q, list));
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  draw(); document.body.append(wrap);
  if (app.personas.length > 6) setTimeout(() => q.focus(), 30);
}

function shell() {
  root = document.getElementById('app');
  clear(root);
  const p = activePersona();
  const pbtn = h('button.persona-btn', { 'aria-label': t('persona') + ': ' + (p ? p.name : t('no_persona')), onclick: personaPicker },
    h('span.pb-name', p ? p.name : t('no_persona')), h('i', '▾'));
  const modeSel = h('select.mode-sel', { 'aria-label': t('default_mode'), title: t('mode_' + app.settings.mode.toLowerCase() + '_d'),
    onchange: (e) => { app.settings.mode = e.target.value; persist('settings'); shell(); render(); } },
  ['FAST', 'ADVANCED', 'DEEP'].map((m) => h('option', { value: m, selected: app.settings.mode === m }, m === 'ADVANCED' ? 'ADV' : m)));
  const other = app.settings.uiLang === 'tr' ? 'en' : 'tr';
  const langBtn = h('button.lang-btn', { title: other === 'tr' ? 'Türkçe' : 'English', 'aria-label': other === 'tr' ? 'Türkçe' : 'English', onclick: () => setUiLang(other) }, other.toUpperCase());
  const cpBtn = h('button.cp-btn', { 'aria-label': t('copilot'), title: t('copilot'), onclick: () => openCopilot(ui) }, h('i', '✦'), h('span', t('copilot')));
  const top = h('header.top',
    h('div.brand', { onclick: () => ui.go('home') }, h('b', 'CONVO'), h('span', '24')),
    pbtn, modeSel, langBtn, cpBtn);

  const isOn = (k) => ui.route === k || (k === 'practice' && PRACTICE.includes(ui.route)) || (k === 'more' && MORE.includes(ui.route));
  const railKeys = ['home', 'respond', ...PRACTICE, 'personas', ...MORE];
  const rail = h('nav.rail', railKeys.map((k) =>
    h('a' + (ui.route === k ? '.on' : ''), { href: '#/' + k }, h('i', ROUTES[k].icon), h('span', t('nav_' + k)))));

  const more = h('button' + (isOn('more') ? '.on' : ''), { onclick: openMore, 'aria-label': t('nav_more') }, h('i', '⋯'), h('span', t('nav_more')));
  const bottom = h('nav.bottom', BOTTOM.map((k) => k === 'practice'
    ? h('a' + (isOn(k) ? '.on' : ''), { href: '#/' + practiceRoute() }, h('i', '◎'), h('span', t('nav_practice')))
    : h('a' + (isOn(k) ? '.on' : ''), { href: '#/' + k }, h('i', ROUTES[k].icon), h('span', t('nav_' + k)))), more);

  mainEl = h('main.main');
  const banner = isSample() ? h('div.sample-banner', { role: 'status' }, h('b', t('sample_mode')), h('span', t('sample_mode_d')),
    h('button.btn.sm', { onclick: async () => { await clearSample(); toast(t('sample_cleared')); shell(); ui.go('home'); } }, t('sample_clear'))) : null;
  root.append(top, banner, h('div.body', rail, mainEl), bottom);
}

function openMore() {
  const sheet = h('div.sheet-wrap', { onclick: (e) => { if (e.target === sheet) sheet.remove(); } },
    h('div.sheet', MORE.map((k) => h('a.sheet-item', { href: '#/' + k, onclick: () => sheet.remove() }, h('i', ROUTES[k].icon), t('nav_' + k))),
      h('button.sheet-item', { onclick: () => { sheet.remove(); openCopilot(ui); } }, h('i', '✦'), t('copilot'))));
  document.body.append(sheet);
}

/** Simulation / Branches / Training switcher shown at the top of each practice screen. */
function practiceSeg() {
  return h('div.practice-seg', { role: 'tablist' }, PRACTICE.map((k) =>
    h('a' + (ui.route === k ? '.on' : ''), { role: 'tab', 'aria-selected': String(ui.route === k), href: '#/' + k }, h('i', ROUTES[k].icon), t('nav_' + k))));
}

async function render() {
  const [r, q] = location.hash.replace(/^#\/?/, '').split('?');
  const route = ROUTES[r] ? r : 'home';
  if (q) ui.params = Object.fromEntries(new URLSearchParams(q));
  const changed = route !== ui.route;
  ui.route = route;
  if (changed) ui.setFocus(null);
  if (PRACTICE.includes(route) && app.settings.lastPractice !== route) { app.settings.lastPractice = route; persist('settings'); }
  shell();
  clear(mainEl);
  mainEl.dataset.route = route;
  if (PRACTICE.includes(route)) mainEl.append(practiceSeg());
  try { await ROUTES[route].view.render(mainEl, ui); } catch (e) { console.error(e); mainEl.append(h('div.err', String(e.message || e))); }
}

async function lockScreen() {
  const root = document.getElementById('app'); clear(root);
  const inp = h('input.inp', { type: 'password', placeholder: t('passphrase'), autocomplete: 'current-password' });
  const msg = h('div.muted');
  const go = async () => {
    msg.textContent = t('unlocking');
    if (await store.unlock(inp.value)) { inp.value = ''; start(); } else msg.textContent = t('wrong_pass');
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  root.append(h('div.lock', h('div.brand.big', h('b', 'CONVO'), h('span', '24')), h('p.muted', t('locked_info')), inp, h('button.btn.pri', { onclick: go }, t('unlock')), msg));
  setTimeout(() => inp.focus(), 50);
}

export function setUiLang(l) {
  if (app.settings.uiLang === l) return;
  app.settings.uiLang = l; persist('settings'); applyPrefs(); resetCopilot(); render();
}
ui.setUiLang = setUiLang;

function welcome() {
  const root = document.getElementById('app'); clear(root);
  const pick = (l) => { app.settings.uiLang = l; applyPrefs(); welcome2(); };
  root.append(h('div.lock.welcome',
    h('div.brand.big', h('b', 'CONVO'), h('span', '24')),
    h('p', 'Dil seçin · Choose your language'),
    h('button.btn.pri.big', { onclick: () => pick('tr') }, 'Türkçe'),
    h('button.btn.big', { onclick: () => pick('en') }, 'English'),
    h('p.small.muted', 'Değiştirmek için üst çubuktaki TR / EN · Switch any time with TR / EN in the top bar')));
}
function welcome2() {
  const root = document.getElementById('app'); clear(root);
  const done = (hash) => { app.settings.welcomed = true; app.settings.onboarded = true; persist('settings'); location.hash = hash; render(); };
  root.append(h('div.lock.welcome',
    h('div.brand.big', h('b', 'CONVO'), h('span', '24')),
    h('h2', t('welcome_title')),
    h('ol.welcome-steps', h('li', t('welcome_s1')), h('li', t('welcome_s2')), h('li', t('welcome_s3')), h('li', t('welcome_s4'))),
    h('p.small.muted', t('welcome_privacy')),
    h('button.btn.pri.big', { onclick: () => done('#/settings') }, t('welcome_go_key')),
    h('button.btn.big', { onclick: async () => { await startSample(); respondState.incoming = sampleIncoming(); done('#/respond'); } }, '▶ ' + t('welcome_sample')),
    h('button.btn.big', { onclick: () => done('#/home') }, t('welcome_skip'))));
}

/** Something was shared to Convo 24 from another app. */
function onShared({ text, images }) {
  if (images?.length) {
    ui.sharedImages = images.map(b64ToFile);
    toast(t('shared_images', { n: images.length }));
    ui.go('personas', { tab: 'learn' });
    return;
  }
  if (text) {
    receiveShared(text);
    toast(t('shared_text'));
    ui.go('respond');
  }
}

async function start() {
  await loadAll();
  applyPrefs();
  window.addEventListener('hashchange', render);
  listenForShares(onShared);
  if (!app.settings.welcomed && !app.personas.length) return welcome();
  render();
}

async function boot() {
  setLang(navigator.language?.startsWith('tr') ? 'tr' : 'en');
  try {
    const st = await store.openStore();
    if (st === 'locked') return lockScreen();
    await start();
  } catch (e) {
    console.error(e);
    document.getElementById('app').append(h('div.err', 'Storage error: ' + (e.message || e)));
  }
}

// Android back button: close overlays first, then go back, then leave the app.
try {
  CapApp.addListener('backButton', ({ canGoBack }) => {
    const overlay = document.querySelector('.modal-wrap, .sheet-wrap, .copilot.open');
    if (overlay) { overlay.classList.contains('copilot') ? overlay.classList.remove('open') : overlay.remove(); return; }
    if (canGoBack && ui.route !== 'home') history.back(); else CapApp.exitApp();
  });
  CapApp.addListener('pause', () => store.flush());
} catch { /* web */ }

window.addEventListener('error', (e) => { if (e.message && !/ResizeObserver/.test(e.message)) toast(e.message, 'err'); });
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });

boot();
export { modal };
