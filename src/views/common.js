// Components shared across modules.
import { h, copyText, toast, modal } from '../util.js';
import { t } from '../i18n.js';
import { app, markGen, persist, activePersona, addMessages } from '../state.js';
import { shareText } from '../native.js';
import { explain } from '../ai/providers.js';
import { newCard } from './train.js';

export function errBox(e) {
  const msg = explain(e, t);
  const box = h('div.err', msg);
  if (/no-key|no-model/.test(String(e?.message))) box.append(' ', h('a', { href: '#/settings' }, t('open_settings')));
  return box;
}

export function needPersona(ui) {
  return h('div.empty', h('p', t('need_persona')), h('button.btn.pri', { onclick: () => ui.go('personas', { new: 1 }) }, t('new_persona')));
}

export function section(title, ...kids) { return h('section.panel', h('div.panel-h', title), h('div.panel-b', ...kids)); }

export const CAT_KEYS = ['witty', 'intellectual', 'british', 'flirt', 'confident', 'curious', 'irony', 'direct', 'unexpected', 'philosophical', 'effortless', 'warm', 'minimal'];

/** One generated reply with feedback actions. gen = logged entry from state.logGen. */
export function responseCard(r, gen, ui, opts = {}) {
  const textEl = h('div.rc-text', r.text);
  const card = h('article.rc' + (gen?.status === 'saved' ? '.saved' : gen?.status === 'rejected' ? '.rejected' : ''),
    { onclick: (e) => { if (!e.target.closest('button,textarea')) { document.querySelectorAll('.rc.focus').forEach((x) => x.classList.remove('focus')); card.classList.add('focus'); ui.setFocus({ kind: 'reply', text: currentText(), meta: r, gen }); } } },
    h('div.rc-h',
      h('span.tag', t('cat_' + r.category) !== 'cat_' + r.category ? t('cat_' + r.category) : r.category || '—'),
      r.length ? h('span.tag.dim', t('len_' + r.length)) : null,
      r.approach ? h('span.rc-ap', r.approach) : null),
    textEl,
    r.text_alt ? h('div.rc-alt', h('span.tag.dim', r.text && /[çğışöüÇĞİŞÖÜ]/.test(r.text) ? 'EN' : 'TR'), h('span.alt-t', r.text_alt), h('button.ib', { title: t('copy'), onclick: (e) => { e.stopPropagation(); copyText(r.text_alt); } }, '⧉')) : null,
    (r.why || r.technique) ? h('div.rc-why', r.why ? h('span', r.why) : null, r.technique ? h('span.tech', '◇ ' + r.technique) : null) : null);
  let editing = null;
  const currentText = () => (editing ? editing.value : textEl.textContent);
  const acts = h('div.rc-act',
    h('button.ib.send', { title: t('send'), onclick: () => shareText(currentText()) }, '➤ ' + t('send')),
    h('button.ib', { title: t('copy'), onclick: () => copyText(currentText()) }, '⧉ ' + t('copy')),
    opts.incoming && activePersona() ? h('button.ib', { title: t('i_sent_d'), onclick: async () => {
      const p = activePersona(); const txt = currentText(); const now = Date.now();
      await addMessages(p.id, [{ ts: now - 1000, sender: 'them', text: opts.incoming.trim(), source: 'respond', seq: 0 }, { ts: now, sender: 'me', text: txt, source: 'respond', seq: 1 }]);
      if (gen) markGen(gen.id, txt !== r.text ? 'edited' : 'saved', txt !== r.text ? txt : undefined);
      card.classList.add('saved'); toast(t('i_sent_done'));
    } }, '✓ ' + t('i_sent')) : null,
    opts.onMore ? h('button.ib', { title: t('more_like'), onclick: () => opts.onMore(r, currentText(), card) }, '↻ ' + t('more_like')) : null,
    h('button.ib', { title: t('save'), onclick: () => {
      const txt = currentText();
      if (editing) { textEl.textContent = txt; editing.replaceWith(textEl); editing = null; }
      const edited = txt !== r.text;
      if (gen) markGen(gen.id, edited ? 'edited' : 'saved', edited ? txt : undefined);
      card.classList.add('saved'); card.classList.remove('rejected');
      toast(edited ? t('saved_edit') : t('saved'));
    } }, '★ ' + t('save')),
    h('button.ib', { title: t('edit'), onclick: () => {
      if (editing) return;
      editing = h('textarea.inp.rc-edit', { rows: 3 }); editing.value = textEl.textContent;
      textEl.replaceWith(editing); editing.focus();
    } }, '✎ ' + t('edit')),
    h('button.ib', { title: t('reject'), onclick: () => { if (gen) markGen(gen.id, 'rejected'); card.classList.add('rejected'); card.classList.remove('saved'); } }, '✕ ' + t('reject')),
    h('button.ib', { title: t('to_card'), onclick: () => addToCards({ front: currentText(), technique: r.technique, why: r.why, scenario: opts.incoming || '', category: r.category }) }, '◎ ' + t('to_card')),
    opts.noBranch ? null : h('button.ib', { title: t('branch_it'), onclick: () => { ui.scenario = { incoming: opts.incoming, reply: currentText() }; ui.go('branches', { from: 'reply' }); } }, '⑂ ' + t('branch_it')));
  card.append(acts);
  return card;
}

export async function addToCards({ front, technique, why, scenario, category, type }) {
  const typeSel = h('select.inp', ['sentence', 'technique', 'framework', 'opener'].map((x) => h('option', { value: x, selected: x === (type || 'sentence') }, t('ctype_' + x))));
  const sc = h('input.inp', { value: scenario || '', placeholder: t('scenario_ph') });
  const tech = h('input.inp', { value: technique || '' });
  const ok = await modal(t('to_card'), h('div.form',
    h('div.quote', front),
    h('label.fld', h('span', t('card_type')), typeSel),
    h('label.fld', h('span', t('technique')), tech),
    h('label.fld', h('span', t('scenario')), sc)),
  [{ label: t('cancel'), value: false }, { label: t('add'), value: true, primary: true }]);
  if (!ok) return null;
  const c = newCard({ front, technique: tech.value, why, scenario: sc.value, category, type: typeSel.value, personaId: activePersona()?.id });
  toast(t('card_added'));
  return c;
}

/** Agent pipeline indicator (DEEP mode shows each agent). */
export function pipeline(mode) {
  const stages = mode === 'DEEP' ? ['memory', 'context', 'alternatives', 'wit', 'social', 'natural', 'language', 'editor']
    : mode === 'ADVANCED' ? ['memory', 'alternatives'] : ['memory', 'alternatives'];
  const nodes = Object.fromEntries(stages.map((s) => [s, h('span.ag', t('ag_' + s))]));
  const el = h('div.pipeline', Object.values(nodes));
  el.set = (s, status) => { const n = nodes[s]; if (!n) return; n.className = 'ag ' + status; };
  return el;
}

export function badge(kind) { return h('span.badge.' + kind, t(kind)); }

export function langSel(value, onChange, opts) {
  return h('select.inp.sm', { onchange: (e) => onChange(e.target.value) },
    (opts?.noBoth ? ['auto', 'tr', 'en'] : ['auto', 'tr', 'en', 'both']).map((l) => h('option', { value: l, selected: value === l }, t('lang_' + l))));
}

export function rememberSettings() { persist('settings'); }
export { app };
