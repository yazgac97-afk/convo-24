import { h, clear } from '../util.js';
import { t } from '../i18n.js';
import { app, activePersona, memoriesOf } from '../state.js';
import { getSecret } from '../store.js';
import { trainStats } from './train.js';
import { respondState } from './respond.js';

export async function render(main, ui) {
  const p = activePersona();
  const st = trainStats();
  const quick = h('textarea.inp.big', { rows: 3, placeholder: t('quick_ph') });
  main.append(h('h1.title', t('home_title')),
    h('section.panel.hero', h('div.panel-b',
      h('div.lbl', t('quick_reply')), quick,
      h('div.row.btns',
        h('button.btn.pri.grow', { onclick: () => { if (quick.value.trim()) { respondState.incoming = quick.value.trim(); respondState.results = null; ui.go('respond'); } } }, '↩ ' + t('generate_replies')),
        h('button.btn', { onclick: () => { if (quick.value.trim()) ui.scenario = { opener: quick.value.trim() }; ui.go('simulate'); } }, '◌ ' + t('nav_simulate'))))));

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
  if (saved.length) main.append(h('section.panel', h('div.panel-h', t('recent_saved')), h('div.panel-b', saved.map((g) => h('div.rline', h('div', g.edited || g.text), h('small.muted', g.incoming ? '↳ ' + g.incoming.slice(0, 60) : ''))))));
  main.append(h('p.small.muted.center', t('mode_now', { m: app.settings.mode }), ' · ', t('mode_' + app.settings.mode.toLowerCase() + '_d')));
}

function tile(icon, title, sub, href, cls = '') {
  return h('a.tile' + (cls ? '.' + cls : ''), { href }, h('i', icon), h('b', title), h('small', sub));
}
export { clear };
