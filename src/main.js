import './styles.css';
import { h, clear, modal, toast, promptBox } from './util.js';
import { t, setLang } from './i18n.js';
import * as store from './store.js';
import { app, loadAll, persist, activePersona, setActive, newPersona } from './state.js';
import { openCopilot, resetCopilot } from './views/copilot.js';
import { App as CapApp } from '@capacitor/app';
import { listenForShares, b64ToFile } from './native.js';
import { receiveShared } from './views/respond.js';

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
const BOTTOM = ['home', 'respond', 'simulate', 'train'];

/** Shared UI context. `focus` is what the copilot works on (selected reply, draft…). */
export const ui = {
  route: 'home', params: {}, focus: null, scenario: null,
  setFocus(f) { ui.focus = f; document.body.classList.toggle('has-focus', !!f); },
  go(route, params = {}) { ui.params = params; if (location.hash !== '#/' + route) location.hash = '#/' + route; else render(); },
  refresh() { render(); },
};
window.__ui = ui;
// test hook, only on the local test server (never on device: Capacitor serves from https://localhost)
if (location.hostname === '127.0.0.1') import('./state.js').then((m) => { window.__debug = { app: m.app, messages: m.messages, setActive: m.setActive }; });

function applyTheme() {
  document.documentElement.dataset.theme = app.settings.theme;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = app.settings.theme === 'light' ? '#babab9' : app.settings.theme === 'hybrid' ? '#f3f5f5' : '#000000';
}
export function applyPrefs() { setLang(app.settings.uiLang); applyTheme(); }
ui.applyPrefs = applyPrefs;

let root, mainEl;
function shell() {
  root = document.getElementById('app');
  clear(root);
  const p = activePersona();
  const sel = h('select.persona-sel', { 'aria-label': t('persona'), onchange: async (e) => {
    if (e.target.value === '__new') {
      const name = await promptBox(t('new_persona'), t('name'));
      if (name && name.trim()) { const np = newPersona(name.trim()); setActive(np.id); ui.go('personas', { id: np.id }); }
      else e.target.value = activePersona()?.id || '';
      shell(); render(); return;
    }
    setActive(e.target.value); shell(); render();
  } },
  app.personas.length ? null : h('option', { value: '' }, t('no_persona')),
  app.personas.map((x) => h('option', { value: x.id, selected: p && x.id === p.id }, x.name)),
  h('option', { value: '__new' }, '+ ' + t('new_persona')));

  const modeSeg = h('div.mode', ['FAST', 'ADVANCED', 'DEEP'].map((m) =>
    h('button' + (app.settings.mode === m ? '.on' : ''), { title: t('mode_' + m.toLowerCase() + '_d'), onclick: () => { app.settings.mode = m; persist('settings'); shell(); render(); } }, m === 'ADVANCED' ? 'ADV' : m)));

  const langSeg = h('div.mode.lang', ['tr', 'en'].map((l) =>
    h('button' + (app.settings.uiLang === l ? '.on' : ''), { title: l === 'tr' ? 'Türkçe' : 'English', onclick: () => setUiLang(l) }, l.toUpperCase())));
  const top = h('header.top',
    h('div.brand', { onclick: () => ui.go('home') }, h('b', 'CONVO'), h('span', '24')),
    sel, modeSeg, langSeg);

  const rail = h('nav.rail', Object.entries(ROUTES).map(([k, r]) =>
    h('a' + (ui.route === k ? '.on' : ''), { href: '#/' + k }, h('i', r.icon), h('span', t('nav_' + k)))));

  const more = h('button' + (!BOTTOM.includes(ui.route) ? '.on' : ''), { onclick: openMore }, h('i', '⋯'), h('span', t('more')));
  const bottom = h('nav.bottom', BOTTOM.map((k) =>
    h('a' + (ui.route === k ? '.on' : ''), { href: '#/' + k }, h('i', ROUTES[k].icon), h('span', t('nav_' + k)))), more);

  mainEl = h('main.main');
  const fab = h('button.fab', { title: t('copilot'), 'aria-label': t('copilot'), onclick: () => openCopilot(ui) }, '✦');
  root.append(top, h('div.body', rail, mainEl), bottom, fab);
}

function openMore() {
  const items = Object.keys(ROUTES).filter((k) => !BOTTOM.includes(k));
  const sheet = h('div.sheet-wrap', { onclick: (e) => { if (e.target === sheet) sheet.remove(); } },
    h('div.sheet', items.map((k) => h('a.sheet-item', { href: '#/' + k, onclick: () => sheet.remove() }, h('i', ROUTES[k].icon), t('nav_' + k)))));
  document.body.append(sheet);
}

async function render() {
  const [r, q] = location.hash.replace(/^#\/?/, '').split('?');
  const route = ROUTES[r] ? r : 'home';
  if (q) ui.params = Object.fromEntries(new URLSearchParams(q));
  const changed = route !== ui.route;
  ui.route = route;
  if (changed) ui.setFocus(null);
  shell();
  clear(mainEl);
  mainEl.dataset.route = route;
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
