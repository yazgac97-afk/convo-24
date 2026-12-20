import { h, clear } from '../util.js';
import { t } from '../i18n.js';
import { app, activePersona, memoriesOf } from '../state.js';
import { getSecret } from '../store.js';
import { trainStats } from './train.js';
import { respondState } from './respond.js';
import { pasteText } from '../native.js';

export async function render(main, ui) {
  const p = activePersona();
  const st = trainStats();
  const hide = !!app.settings.hidePreviews;
  const mask = (x, n = 80) => (hide ? '•••' : x.length > n ? x.slice(0, n) + '…' : x);
  const quick = h('textarea.inp.big', { rows: 3, placeholder: t('quick_ph'), 'aria-label': t('incoming') });
  const goRespond = () => { if (!quick.value.trim()) { quick.focus(); return; } respondState.incoming = quick.value.trim(); respondState.results = null; respondState.needConfirm = false; respondState.autoGen = true; ui.go('respond'); };
  quick.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); goRespond(); } });
  main.append(h('section.panel.hero', h('div.panel-h', t('incoming')), h('div.panel-b',
    quick,
    h('div.row.small.inc-tools',
      h('button.ib', { onclick: async () => { const v = await pasteText(); if (v) { quick.value = v; quick.focus(); } } }, '⎘ ' + t('paste')),
      h('span.muted', t('persona') + ': '), h('b', p ? p.name : t('no_persona'))),
    h('div.row.btns',
      h('button.btn.pri.grow', { title: 'Ctrl+Enter', onclick: goRespond }, '↩ ' + t('generate_replies')),
      h('button.btn', { onclick: () => { if (quick.value.trim()) ui.scenario = { opener: quick.value.trim() }; ui.go('simulate'); } }, '◌ ' + t('nav_simulate'))))));
  // an unfinished reply in progress
  if (respondState.incoming && !app.settings.hidePreviews) main.append(h('a.rline.link-row.draft-row', { href: '#/respond' }, h('b', '✎ ' + t('last_draft')), h('small.muted', ' · ' + mask(respondState.incoming, 60))));

  // daily rhythm: streak + today's training goal
  const goal = app.settings.dailyGoal || 10;
  const dayStr = (ts) => new Date(ts).toISOString().slice(0, 10);
  const days = new Set(app.reviews.map((r) => dayStr(r.at)));
  const today = dayStr(Date.now());
  let streak = 0; const d = new Date();
  if (!days.has(today)) d.setDate(d.getDate() - 1);
  while (days.has(d.toISOString().slice(0, 10))) { streak++; d.setDate(d.getDate() - 1); }
  const doneToday = app.reviews.filter((r) => dayStr(r.at) === today).length;
  main.append(h('section.panel.today', h('div.panel-b.today-b',
    h('div.stat', h('b', String(streak)), h('small', t('streak_days'))),
    h('div.goal', h('div.small', t('today_goal', { n: doneToday, g: goal })), h('div.goalbar', h('i', { style: { width: Math.min(100, doneToday / goal * 100) + '%' } }))),
    h('a.btn' + (st.due ? '.pri' : ''), { href: '#/train' }, '◎ ' + (st.due ? t('train_now', { n: st.due }) : t('nav_train'))))));

  const lastSim = app.sims.filter((x) => !p || x.personaId === p.id).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const recent = []; const seen = new Set();
  for (const g of app.gens) { const k = (g.incoming || '').trim(); if (k && !seen.has(k)) { seen.add(k); recent.push(k); } if (recent.length >= 4) break; }
  if (lastSim || recent.length) main.append(h('section.panel', h('div.panel-h', t('pick_up')), h('div.panel-b',
    lastSim ? h('a.rline.link-row', { href: '#/simulate?sim=' + lastSim.id }, h('b', '◌ ' + (lastSim.title || t('session'))), h('small.muted', ' · ' + mask(lastSim.turns.slice(-1)[0]?.text || '', 60))) : null,
    recent.map((x) => h('a.rline.link-row', { onclick: () => { respondState.incoming = x; respondState.results = null; ui.go('respond'); } }, '↩ ', mask(x))))));

  const grid = h('div.tiles');
  main.append(grid);
  grid.append(
    tile('◎', t('nav_train'), st.due ? t('due_cards', { n: st.due }) : t('no_due'), '#/train', st.due ? 'hot' : ''),
    p ? tile('☰', p.name, `${Object.values(p.traits).filter(Boolean).length}/16 ${t('traits_s')} · ${memoriesOf(p.id).length} ${t('memories_s')}`, '#/personas') : tile('☰', t('new_persona'), t('personas_intro_short'), '#/personas?new=1', 'hot'),
    tile('⑂', t('nav_branches'), t('branches_short'), '#/branches'),
    tile('◐', t('nav_twin'), t('twin_short', { n: app.twin.samples.length }), '#/twin'));

  // setup checklist (only what is still missing)
  const r = app.settings.routing;
  const keyOk = await getSecret(r.deep.provider) || r.deep.provider === 'local';
  const steps = [
    [keyOk, t('chk_key'), '#/settings'],
    [!!p, t('chk_persona'), '#/personas?new=1'],
    [!!(p && p.imports?.length), t('chk_import'), '#/personas?tab=learn'],
    [!!(p && p.lastLearnedAt), t('chk_learn'), '#/personas?tab=learn'],
    [app.twin.samples.length >= 5, t('chk_twin'), '#/twin'],
    [app.cards.length > 0, t('chk_cards'), '#/respond'],
  ];
  const todo = steps.filter((s) => !s[0]);
  if (todo.length) main.append(h('section.panel', h('div.panel-h', t('getting_started')), h('div.panel-b.checklist',
    steps.map(([ok, label, href]) => h('a.chk' + (ok ? '.ok' : ''), { href }, h('i', ok ? '✓' : '○'), label)))));

  const saved = app.gens.filter((g) => g.status === 'saved' || g.status === 'edited').slice(0, 5);
  if (saved.length) main.append(h('section.panel', h('div.panel-h', t('recent_saved')), h('div.panel-b', saved.map((g) => h('div.rline', h('div', mask(g.edited || g.text, 200)), h('small.muted', g.incoming ? '↳ ' + mask(g.incoming, 60) : ''))))));
  main.append(h('p.small.muted.center', t('mode_now', { m: app.settings.mode }), ' · ', t('mode_' + app.settings.mode.toLowerCase() + '_d')));
}

function tile(icon, title, sub, href, cls = '') {
  return h('a.tile' + (cls ? '.' + cls : ''), { href }, h('i', icon), h('b', title), h('small', sub));
}
export { clear };
