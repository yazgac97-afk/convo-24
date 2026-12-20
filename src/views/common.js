// Components shared across modules.
import { h, clear, copyText, toast, modal } from '../util.js';
import { t } from '../i18n.js';
import { app, markGen, persist, activePersona, persona, addMessages, messages, deleteMessage } from '../state.js';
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

/** One generated reply. Text first; Copy / Edit / Share up front; everything else in one menu.
 *  opts: { incoming, personaId, noBranch, onMore, onRefresh, lang } */
export function responseCard(r, gen, ui, opts = {}) {
  const st = { main: r.text, alt: r.text_alt, mainV: 0, altV: 0, sent: gen?.sentMsgIds || null };
  const card = h('article.rc' + (gen?.status === 'saved' ? '.saved' : gen?.status === 'rejected' ? '.rejected' : ''), { tabindex: '0' });
  const focusMe = () => { document.querySelectorAll('.rc.focus').forEach((x) => x.classList.remove('focus')); card.classList.add('focus'); ui.setFocus({ kind: 'reply', text: st.main, meta: r, gen }); };
  card.addEventListener('click', (e) => { if (!e.target.closest('button,textarea,.menu')) focusMe(); });

  const block = (which) => {
    const isAlt = which === 'alt';
    const wrap = h('div.rc-line' + (isAlt ? '.alt' : ''));
    const draw = () => {
      clear(wrap);
      const stale = isAlt ? st.mainV > st.altV : st.altV > st.mainV && st.alt;
      wrap.append(
        isAlt ? h('span.tag.dim', 'EN') : (st.alt ? h('span.tag.dim', 'TR') : null),
        h('div.rc-text', { lang: isAlt ? 'en' : undefined }, isAlt ? st.alt : st.main),
        stale ? h('div.small.risk', '⚠ ' + t('other_lang_stale')) : null,
        h('div.rc-act',
          h('button.ib.pri-act', { 'aria-label': t('copy'), onclick: () => copyText(isAlt ? st.alt : st.main) }, '⧉ ' + t('copy')),
          h('button.ib.pri-act', { 'aria-label': t('edit'), onclick: () => edit() }, '✎ ' + t('edit')),
          h('button.ib.pri-act', { 'aria-label': t('share'), onclick: () => shareText(isAlt ? st.alt : st.main) }, '➤ ' + t('share')),
          isAlt ? null : menuBtn()));
    };
    const edit = () => {
      const ta = h('textarea.inp.rc-edit', { rows: 3 }); ta.value = isAlt ? st.alt : st.main;
      const done = (save) => {
        if (save && ta.value.trim() && ta.value !== (isAlt ? st.alt : st.main)) {
          if (isAlt) { st.alt = ta.value.trim(); st.altV = Math.max(st.mainV, st.altV) + 1; } else { st.main = ta.value.trim(); st.mainV = Math.max(st.mainV, st.altV) + 1; }
          if (gen && !isAlt) { markGen(gen.id, 'edited', st.main); card.classList.add('saved'); toast(t('saved_edit')); }
          ui.setFocus({ kind: 'reply', text: st.main, meta: r, gen });
          all();
        } else draw();
      };
      ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) done(true); });
      clear(wrap).append(ta, h('div.rc-act', h('button.btn.sm.pri', { onclick: () => done(true) }, t('save_edit')), h('button.btn.sm', { onclick: () => done(false) }, t('cancel'))));
      ta.focus();
    };
    wrap._draw = draw; draw();
    return wrap;
  };

  const markSent = async (lang) => {
    const p = opts.personaId ? persona(opts.personaId) : activePersona();
    if (!p) { toast(t('need_persona'), 'warn'); return; }
    if (st.sent) { toast(t('already_sent'), 'info', 5000, { label: t('undo'), run: undoSent }); return; }
    const txt = lang === 'alt' ? st.alt : st.main;
    const now = Date.now();
    const list = [{ ts: now, sender: 'me', text: txt, source: 'respond', seq: 1 }];
    if (opts.incoming) list.unshift({ ts: now - 1000, sender: 'them', text: opts.incoming.trim(), source: 'respond', seq: 0 });
    const before = new Set((await messages(p.id)).map((m) => m.id));
    await addMessages(p.id, list);
    const added = (await messages(p.id)).filter((m) => !before.has(m.id)).map((m) => m.id);
    st.sent = added; st.sentPid = p.id;
    if (gen) { gen.sentMsgIds = added; gen.sentPid = p.id; markGen(gen.id, txt !== r.text ? 'edited' : 'saved', txt !== r.text ? txt : undefined); }
    card.classList.add('saved', 'sent');
    toast(t('i_sent_done'), 'info', 6000, { label: t('undo'), run: undoSent });
  };
  const undoSent = async () => {
    const pid = st.sentPid || gen?.sentPid; const ids = st.sent || [];
    for (const id of ids) await deleteMessage(pid, id);
    st.sent = null; if (gen) { gen.sentMsgIds = null; persist('gens'); }
    card.classList.remove('sent'); toast(t('undone'));
  };

  const menuBtn = () => {
    const btn = h('button.ib.more', { 'aria-haspopup': 'menu', 'aria-label': t('more_actions'), title: t('more_actions') }, '⋯');
    btn.onclick = (e) => {
      e.stopPropagation();
      document.querySelectorAll('.menu').forEach((m) => m.remove());
      const item = (label, fn) => h('button.menu-i', { role: 'menuitem', onclick: () => { menu.remove(); fn(); } }, label);
      const menu = h('div.menu', { role: 'menu' },
        opts.sim ? null : item('✓ ' + t('i_sent') + (st.alt ? ' (TR)' : ''), () => markSent('main')),
        !opts.sim && st.alt ? item('✓ ' + t('i_sent') + ' (EN)', () => markSent('alt')) : null,
        opts.onMore ? item('↻ ' + t('more_like3'), () => opts.onMore(r, st.main, card)) : null,
        opts.onRefresh ? item('⟳ ' + t('refresh_this'), () => opts.onRefresh(r, card)) : null,
        item('★ ' + t('save'), () => { if (gen) markGen(gen.id, st.main !== r.text ? 'edited' : 'saved', st.main !== r.text ? st.main : undefined); card.classList.add('saved'); card.classList.remove('rejected'); toast(st.main !== r.text ? t('saved_edit') : t('saved')); }),
        item('✕ ' + t('reject'), () => reject()),
        item('◎ ' + t('to_card'), () => addToCards({ front: st.main, technique: r.technique, why: r.why, scenario: opts.incoming || '', category: r.category })),
        opts.noBranch ? null : item('⑂ ' + t('branch_it'), () => { ui.scenario = { incoming: opts.incoming, reply: st.main }; ui.go('branches', { from: 'reply' }); }));
      btn.after(menu);
      const close = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('click', close, true); } };
      setTimeout(() => document.addEventListener('click', close, true), 0);
      menu.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { menu.remove(); btn.focus(); } });
      menu.querySelector('button')?.focus();
    };
    return btn;
  };
  const reject = () => {
    card.classList.add('rejected'); card.classList.remove('saved');
    if (gen) markGen(gen.id, 'rejected');
    const why = h('div.reasons', h('span.small.muted', t('reject_why')),
      ['too_ai', 'not_me', 'too_long', 'misread'].map((k) => h('button.chip', { onclick: () => { if (gen) markGen(gen.id, 'rejected', undefined, k); why.remove(); toast(t('noted')); } }, t('rr_' + k))));
    card.append(why);
  };

  const mainB = block('main');
  const altB = r.text_alt ? block('alt') : null;
  const all = () => { mainB._draw(); altB?._draw(); };
  const hideWhy = app.settings.respondPrefs?.hideWhy;
  const catLabel = r.category && t('cat_' + r.category) !== 'cat_' + r.category ? t('cat_' + r.category) : (r.category || '');
  const meta = h('div.rc-meta', [catLabel, r.intent].filter(Boolean).join(' · '));
  const why = (!hideWhy && (r.why || r.technique || r.risk)) ? h('details.rc-why', h('summary', t('why_q')),
    r.technique ? h('div', h('b', t('technique') + ': '), r.technique) : null,
    r.why ? h('div', r.why) : null,
    r.risk ? h('div.risk', '⚠ ' + r.risk) : null) : null;
  card.append(meta, mainB, altB,
    r.commit?.length ? h('div.commit', '⚠ ', t('commit_warn', { x: r.commit.join(', ') })) : null,
    why);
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
