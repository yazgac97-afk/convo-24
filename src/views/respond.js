// Respond: incoming message → (optional intent) → replies you can use as-is, tweak, copy, or practise.
// Reply settings live in a collapsible panel; on the cover screen the result replaces the form.
import { h, clear, chips, seg, toast, spinner } from '../util.js';
import { t } from '../i18n.js';
import { app, activePersona, logGen, persist, addMessages, recentPersonas, setActive, addTwinSample } from '../state.js';
import { pasteText } from '../native.js';
import { generateResponses, analyze, personaContext, BUDGET } from '../ai/agents.js';
import { responseCard, errBox, CAT_KEYS, pipeline, langSel, addToCards } from './common.js';
import { sampleReplies } from '../sample.js';

export const PREF_DEFAULTS = { cats: ['effortless', 'witty', 'warm', 'confident', 'curious', 'direct'], count: 3, lengths: ['short', 'medium'], lang: 'auto', ultra: true, hideWhy: false, firstMe: false };
const INTENTS = ['accept', 'clarify', 'decline', 'continue'];

/** Session state: survives fold/unfold, rotation and route changes (not persisted). */
const S = {
  incoming: '', thread: '', intent: '', extra: '', depth: 'medium', tab: 'replies',
  results: null, analysis: null, ctrl: null, seq: 0, aseq: 0, editing: false, settingsOpen: false,
  needConfirm: false, exclude: new Set(), myAnswer: '',
};
export const respondState = S;

/** Existing users keep their old choices (migrated from v1.1 session values); new users get 3 short/medium replies. */
export function prefs() {
  app.settings.respondPrefs ||= structuredClone(PREF_DEFAULTS);
  for (const [k, v] of Object.entries(PREF_DEFAULTS)) if (app.settings.respondPrefs[k] === undefined) app.settings.respondPrefs[k] = structuredClone(v);
  return app.settings.respondPrefs;
}
const savePrefs = () => persist('settings');

/** A message arrived from the share sheet: ask who it is from instead of binding the last persona. */
export function receiveShared(text) {
  S.incoming = text.trim(); S.results = null; S.analysis = null; S.intent = ''; S.myAnswer = '';
  S.editing = true; S.needConfirm = app.personas.length > 0; S.exclude = new Set();
}

export async function render(main, ui) {
  const P = prefs();
  if (ui.params.text) { S.incoming = ui.params.text; ui.params.text = undefined; }
  if (ui.scenario?.incomingForRespond) { S.incoming = ui.scenario.incomingForRespond; ui.scenario = null; S.results = null; }
  const p = activePersona();
  // results generated for another persona never show under this one
  if (S.results && S.results.personaId !== (p?.id || null)) { S.results = null; S.analysis = null; }
  const narrow = window.innerWidth < 760;
  const compact = narrow && S.results && !S.editing;

  const form = h('section.panel.form-panel' + (compact ? '.hidden' : ''));
  const out = h('section.panel.out-panel');
  main.append(h('div.split.respond', form, out));
  drawForm(form, ui, P);
  drawOut(out, ui, compact);
  if (S.autoGen) { S.autoGen = false; runGen(ui); }
  main.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); if (!S.ctrl) runGen(ui); }
  };
}

function personaLine(ui) {
  const p = activePersona();
  const pick = (id) => { setActive(id); S.needConfirm = false; S.results = null; ui.refresh(); };
  if (S.needConfirm) {
    const list = [p, ...recentPersonas(), ...app.personas].filter((x, i, a) => x && a.findIndex((y) => y?.id === x.id) === i).slice(0, 6);
    return h('div.confirm-who', { role: 'group', 'aria-label': t('who_sent_this') }, h('b', t('who_sent_this')),
      h('div.chips', list.map((x) => h('button.chip', { onclick: () => pick(x.id) }, x.name)),
        h('button.chip', { onclick: () => pick('none') }, t('no_persona_continue'))));
  }
  return h('div.who-line.small', t('persona') + ': ', h('b', p ? p.name : t('no_persona')), ' ',
    h('button.link', { onclick: () => { S.needConfirm = true; ui.refresh(); } }, t('change')));
}

function drawForm(form, ui, P) {
  const inc = h('textarea.inp.big', { rows: 3, placeholder: t('incoming_ph'), 'aria-label': t('incoming'), oninput: (e) => { S.incoming = e.target.value; } });
  inc.value = S.incoming;
  const intentInp = h('input.inp', { placeholder: t('intent_ph'), value: S.intent, 'aria-label': t('intent_q'), oninput: (e) => { S.intent = e.target.value; syncIntentChips(); } });
  const intentChips = h('div.chips.intents');
  const syncIntentChips = () => clear(intentChips).append(...INTENTS.map((k) => h('button.chip' + (S.intent === t('int_' + k) ? '.on' : ''), {
    type: 'button', 'aria-pressed': String(S.intent === t('int_' + k)),
    onclick: () => { S.intent = S.intent === t('int_' + k) ? '' : t('int_' + k); intentInp.value = S.intent; syncIntentChips(); },
  }, t('int_' + k))));
  syncIntentChips();

  const summary = () => [`${P.count} ${t('replies_s')}`, P.lengths.map((l) => t('len_' + l)).join('+'), t('lang_' + P.lang), app.settings.mode, P.ultra ? t('ultra_short') : null, P.firstMe ? t('first_me_short') : null].filter(Boolean).join(' · ');
  const sumEl = h('span.set-sum', summary());
  const refreshSum = () => { sumEl.textContent = summary(); savePrefs(); };

  const countNum = h('input.inp.sm.num', { type: 'number', min: 1, max: 20, value: P.count, 'aria-label': t('count'),
    oninput: (e) => { const v = Math.max(1, Math.min(20, Math.round(+e.target.value) || 1)); P.count = v; range.value = v; refreshSum(); } });
  const range = h('input', { type: 'range', min: 1, max: 20, value: P.count, 'aria-label': t('count'), oninput: (e) => { P.count = +e.target.value; countNum.value = P.count; refreshSum(); } });
  const thr = h('textarea.inp', { rows: 3, placeholder: t('thread_ph'), oninput: (e) => { S.thread = e.target.value; } }); thr.value = S.thread;
  const catBox = h('div');
  const drawCats = () => clear(catBox).append(chips(CAT_KEYS.map((k) => ({ value: k, label: t('cat_' + k), title: t('catd_' + k) })), P.cats, (v) => { P.cats = v; refreshSum(); }));
  drawCats();

  const settings = h('details.reply-settings', S.settingsOpen ? { open: true } : {},
    h('summary', h('span.rs-t', t('reply_settings')), sumEl),
    h('div.rs-body',
      h('div.lbl', t('categories'), h('button.link', { onclick: () => { P.cats = P.cats.length === CAT_KEYS.length ? [] : [...CAT_KEYS]; drawCats(); refreshSum(); } }, t('all_none'))),
      catBox,
      h('div.row', h('label.fld.grow', h('span', t('count')), h('div.row.tight', range, countNum)),
        h('label.fld', h('span', t('gen_lang')), langSel(P.lang, (v) => { P.lang = v; refreshSum(); }))),
      h('div.lbl', t('lengths')),
      chips(['short', 'medium', 'long', 'xl'].map((l) => ({ value: l, label: t('len_' + l) })), P.lengths, (v) => { P.lengths = v.length ? v : ['medium']; refreshSum(); }),
      h('label.switch', h('input', { type: 'checkbox', checked: P.ultra, onchange: (e) => { P.ultra = e.target.checked; refreshSum(); } }), h('span', t('ultra_human')), h('small.muted', t('ultra_human_d'))),
      h('label.switch', h('input', { type: 'checkbox', checked: P.firstMe, onchange: (e) => { P.firstMe = e.target.checked; refreshSum(); } }), h('span', t('first_me')), h('small.muted', t('first_me_d'))),
      h('label.switch', h('input', { type: 'checkbox', checked: P.hideWhy, onchange: (e) => { P.hideWhy = e.target.checked; refreshSum(); } }), h('span', t('hide_why'))),
      h('details.thread', S.thread ? { open: true } : {}, h('summary', t('thread_ctx')), thr),
      h('input.inp', { placeholder: t('extra_ph'), value: S.extra, oninput: (e) => { S.extra = e.target.value; } })));
  settings.addEventListener('toggle', () => { S.settingsOpen = settings.open; });

  const p = activePersona();
  form.append(
    h('div.panel-h', t('incoming')),
    h('div.panel-b',
      personaLine(ui),
      inc,
      h('div.row.small.inc-tools',
        h('button.ib', { onclick: async () => { const v = await pasteText(); if (v) { inc.value = S.incoming = v; inc.focus(); } } }, '⎘ ' + t('paste')),
        h('button.ib', { onclick: () => { inc.value = S.incoming = ''; S.results = null; S.analysis = null; inc.focus(); } }, '✕ ' + t('clear')),
        recentSel(inc)),
      h('div.lbl', t('intent_q'), h('small.muted', ' ' + t('optional'))),
      intentChips, intentInp,
      settings,
      h('div.row.btns',
        h('button.btn.pri.grow.gen-btn' + (S.ctrl ? '.danger' : ''), { title: 'Ctrl+Enter', onclick: () => (S.ctrl ? S.ctrl.abort() : runGen(ui)) }, S.ctrl ? '■ ' + t('stop') : '↩ ' + t('generate')),
        h('button.btn', { onclick: () => runAnalysis() }, '⌕ ' + t('analyze')),
        h('select.inp.sm', { title: t('analysis_depth'), 'aria-label': t('analysis_depth'), onchange: (e) => { S.depth = e.target.value; } }, ['short', 'medium', 'long', 'xl'].map((d) => h('option', { value: d, selected: S.depth === d }, t('len_' + d))))),
      p ? h('div.row.small',
        h('button.link', { onclick: () => contextPanel(form, p) }, '☰ ' + t('ctx_used') + (S.exclude.size ? ` (−${S.exclude.size})` : '')),
        h('button.link', { onclick: async () => { if (!S.incoming.trim()) return; const n = await addMessages(p.id, [{ ts: Date.now(), sender: 'them', text: S.incoming.trim(), source: 'manual', seq: 0 }]); toast(n ? t('logged_incoming') : t('already_logged')); } }, '+ ' + t('log_incoming'))) : null,
      h('div.ctx-box')));
}

/** "Used in this reply": the memories, traits and messages that will be sent; untick to leave one out for the next generation. */
async function contextPanel(form, p) {
  const box = form.querySelector('.ctx-box');
  if (box.childElementCount) { clear(box); return; }
  const items = [];
  await personaContext(p, S.incoming + ' ' + S.thread, BUDGET[app.settings.mode] || BUDGET.FAST, null, { collect: items, exclude: new Set() });
  const label = { trait: t('ctx_trait'), memory: t('ctx_memory'), message: t('ctx_message') };
  clear(box).append(h('div.lbl', t('ctx_used'), h('small.muted', ' ' + t('ctx_used_d'))),
    items.length ? h('div.ctx-list', items.map((it) => h('label.ctx-i',
      h('input', { type: 'checkbox', checked: !S.exclude.has(it.id), onchange: (e) => { if (e.target.checked) S.exclude.delete(it.id); else S.exclude.add(it.id); } }),
      h('span.tag.dim', label[it.kind] || it.kind), ' ', it.text.length > 140 ? it.text.slice(0, 140) + '…' : it.text))) : h('p.small.muted', t('ctx_empty')));
}

function drawOut(out, ui, compact) {
  const tabs = h('div.tabs.only-narrow', seg([{ value: 'replies', label: t('replies') }, { value: 'analysis', label: t('analysis') }], S.tab, (v) => { S.tab = v; out.dataset.tab = v; }));
  const repl = h('div.out-replies'), anl = h('div.out-analysis');
  const bar = compact ? h('div.msgbar', h('div.msg-prev', { title: S.results.incoming }, '“', trunc(S.results.incoming, 140), '”'),
    h('button.btn.sm', { onclick: () => { S.editing = true; ui.refresh(); setTimeout(() => document.querySelector('.form-panel textarea')?.focus(), 50); } }, '✎ ' + t('change'))) : null;
  out.append(bar, tabs, h('div.out-cols', repl, anl));
  out.dataset.tab = S.tab;
  S._repl = repl; S._anl = anl; S._out = out;
  drawReplies(repl, ui); drawAnalysis(anl);
}
const trunc = (s, n) => (s && s.length > n ? s.slice(0, n) + '…' : s || '');

function drawReplies(box, ui) {
  clear(box).append(h('div.panel-h', t('replies'), S.results?.mode ? h('small.muted', ' · ' + S.results.mode) : null));
  const R = S.results;
  if (!R) { box.append(h('p.muted.pad', t('replies_empty'))); return; }
  if (R.error) box.append(errBox(R.error), h('button.btn.sm', { onclick: () => runGen(ui) }, '⟳ ' + t('retry')));
  if (R.pipe && (R.loading || R.mode === 'DEEP')) box.append(R.pipe);
  if (R.loading) { box.append(spinner(t('thinking'))); return; }
  if (!R.items?.length) return;
  // "Me first": write your own answer before the suggestions are revealed
  if (R.firstMe && !R.revealed) {
    const ta = h('textarea.inp.big', { rows: 3, placeholder: t('first_me_ph'), 'aria-label': t('first_me_title') }); ta.value = S.myAnswer;
    ta.addEventListener('input', () => { S.myAnswer = ta.value; });
    box.append(h('div.firstme', h('div.lbl', t('first_me_title')), h('p.small.muted', t('first_me_hint', { n: R.items.length })), ta,
      h('div.row.btns',
        h('button.btn.pri', { onclick: () => { if (S.myAnswer.trim()) addTwinSample(S.myAnswer.trim(), 'written'); R.revealed = true; drawReplies(box, ui); } }, t('first_me_compare')),
        h('button.btn', { onclick: () => { R.revealed = true; drawReplies(box, ui); } }, t('first_me_skip')))));
    return;
  }
  if (R.firstMe && S.myAnswer.trim()) {
    box.append(h('div.mine-card', h('div.lbl', t('your_answer')), h('div.rc-text', S.myAnswer),
      h('div.rc-act', h('button.ib', { onclick: () => addToCards({ front: S.myAnswer, scenario: R.incoming, type: 'sentence' }) }, '◎ ' + t('to_card')))));
  }
  if (R.notes) box.append(h('div.note', R.notes));
  if (R.partial) box.append(h('div.note.warn', t('partial_results')));
  const list = h('div.rc-list');
  for (const { r, gen } of R.items) list.append(card(r, gen, ui));
  box.append(list);
  if (R.used?.length) box.append(h('details.used', h('summary', t('ctx_used') + ` (${R.used.length})`),
    h('ul.small', R.used.map((u) => h('li', h('span.tag.dim', t('ctx_' + u.kind)), ' ', trunc(u.text, 120))))));
  if (R.brief) {
    const b = R.brief;
    box.append(h('details.brief', h('summary', t('ag_context')), h('p', b.situation || ''), (b.invites || []).map((x) => h('p.small', '• ', x.text, ' ', h('span.badge.unc-' + (x.uncertainty || 'medium'), t('unc_' + (x.uncertainty || 'medium')))))));
  }
}

function card(r, gen, ui) {
  return responseCard(r, gen, ui, { incoming: S.results.incoming, personaId: S.results.personaId, onMore: (a, b, c) => moreLike(ui, a, b, c), onRefresh: (a, c) => refreshOne(ui, a, c) });
}

function baseOpts(p) {
  const P = prefs();
  return { persona: p, incoming: S.incoming, thread: S.thread, intent: S.intent, categories: P.cats, count: P.count, lengths: P.lengths, lang: P.lang, ultra: P.ultra, extra: S.extra, exclude: S.exclude };
}

export async function runGen(ui) {
  const p = activePersona();
  if (!S.incoming.trim()) { toast(t('need_incoming'), 'warn'); return; }
  if (S.ctrl) return; // exactly one request in flight, even across fold/rotate re-renders
  const mode = app.settings.mode;
  const pipe = pipeline(mode);
  const seq = ++S.seq;
  const pid = p?.id || null;
  const incoming = S.incoming;
  S.results = { loading: true, pipe, mode, personaId: pid, incoming };
  S.ctrl = new AbortController(); S.editing = false; S.tab = 'replies';
  const ctrl = S.ctrl;
  if (window.innerWidth < 760) ui.refresh(); else { setGenBtn(); S._out.dataset.tab = 'replies'; drawReplies(S._repl, ui); }
  try {
    const res = p?.sample ? { responses: sampleReplies(), notes: t('sample_note') }
      : await generateResponses({ ...baseOpts(p), mode, onStage: (s, st) => pipe.set(s, st), signal: ctrl.signal });
    if (seq !== S.seq || (activePersona()?.id || null) !== pid) return; // stale: user moved on
    const items = res.responses.map((r) => ({ r, gen: logGen({ personaId: pid, incoming, text: r.text, category: r.category, length: r.length, mode }) }));
    S.results = { items, notes: res.notes, brief: res.brief, used: res.used, partial: res.partial, pipe, mode, incoming, personaId: pid, firstMe: prefs().firstMe, revealed: false };
    if (!items.length) S.results.error = new Error('empty');
  } catch (e) {
    if (seq !== S.seq) return;
    S.results = { error: e, pipe, mode, personaId: pid, incoming };
  } finally {
    if (S.ctrl === ctrl) S.ctrl = null;
  }
  setGenBtn();
  if (S._repl?.isConnected) drawReplies(S._repl, ui); else ui.refresh();
}

function setGenBtn() {
  const b = document.querySelector('.gen-btn'); if (!b) return;
  b.textContent = S.ctrl ? '■ ' + t('stop') : '↩ ' + t('generate');
  b.classList.toggle('danger', !!S.ctrl);
}

function recentSel(inc) {
  const seen = new Set(); const items = [];
  for (const g of app.gens) { const k = (g.incoming || '').trim(); if (k && !seen.has(k)) { seen.add(k); items.push(k); } if (items.length >= 15) break; }
  if (!items.length) return null;
  return h('select.inp.sm.recent', { 'aria-label': t('recent'), onchange: (e) => { if (e.target.value) { inc.value = S.incoming = e.target.value; e.target.value = ''; } } },
    h('option', { value: '' }, '⟲ ' + t('recent')), items.map((x) => h('option', { value: x }, trunc(x, 60))));
}

const lighter = () => (app.settings.mode === 'DEEP' ? 'ADVANCED' : app.settings.mode);

async function moreLike(ui, r, text, cardEl) {
  const p = activePersona(); const R = S.results;
  const box = h('div.more-box'); cardEl.after(box);
  box.append(spinner(t('thinking')));
  try {
    const res = await generateResponses({ ...baseOpts(p), incoming: R.incoming, categories: [r.category].filter(Boolean), count: 3, lengths: [r.length || 'short'],
      extra: `Three fresh variations of this reply's move, each worded differently: "${text}"`, mode: lighter() });
    if (S.results !== R) { box.remove(); return; } // stale
    clear(box);
    for (const x of res.responses) {
      const gen = logGen({ personaId: R.personaId, incoming: R.incoming, text: x.text, category: x.category, length: x.length, mode: 'more' });
      R.items.push({ r: x, gen });
      box.append(card(x, gen, ui));
    }
  } catch (e) { clear(box).append(errBox(e)); }
}

/** Regenerate only this card, in place; the others stay where they are. */
async function refreshOne(ui, r, cardEl) {
  const p = activePersona(); const R = S.results;
  cardEl.classList.add('busy');
  try {
    const res = await generateResponses({ ...baseOpts(p), incoming: R.incoming, categories: [r.category].filter(Boolean), count: 1, lengths: [r.length || 'short'],
      extra: `Must differ from these already shown: ${R.items.map((x) => '"' + x.r.text + '"').join(' ')}`, mode: lighter() });
    if (S.results !== R || !res.responses[0]) { cardEl.classList.remove('busy'); return; }
    const x = res.responses[0];
    const gen = logGen({ personaId: R.personaId, incoming: R.incoming, text: x.text, category: x.category, length: x.length, mode: 'refresh' });
    const i = R.items.findIndex((it) => it.r === r);
    if (i >= 0) R.items[i] = { r: x, gen };
    if (cardEl.isConnected) cardEl.replaceWith(card(x, gen, ui));
  } catch (e) { cardEl.classList.remove('busy'); cardEl.append(errBox(e)); }
}

async function runAnalysis() {
  const p = activePersona();
  const text = (S.thread ? S.thread + '\n' : '') + S.incoming;
  if (!text.trim()) { toast(t('need_incoming'), 'warn'); return; }
  const seq = ++S.aseq; const pid = p?.id || null;
  S.analysis = { loading: true }; S.tab = 'analysis'; if (S._out) S._out.dataset.tab = 'analysis'; drawAnalysis(S._anl);
  try {
    const d = await analyze({ persona: p, text, depth: S.depth, mode: app.settings.mode });
    if (seq === S.aseq && (activePersona()?.id || null) === pid) S.analysis = { data: d, depth: S.depth };
  } catch (e) { if (seq === S.aseq) S.analysis = { error: e }; }
  if (S._anl?.isConnected) drawAnalysis(S._anl);
}

const unc = (u) => u ? h('span.badge.unc-' + u, t('unc_' + u)) : null;
const ev = (e) => e ? h('q.ev', e) : null;

/** Quick answer first (what was said / what's unclear / how to continue), then the full sections. */
export function analysisView(d) {
  const sec = (key, items, fn) => (items && items.length) ? h('div.an-sec', h('h3', t('an_' + key)), h('ul', items.map((x) => h('li', fn(x))))) : null;
  const said = d.summary || (d.explicit || []).map((x) => x.point).join('; ');
  const unclear = [...(d.alternative_interpretations || []), ...(d.misunderstandings || [])].map((x) => x.text).slice(0, 2).join(' · ');
  const next = (d.follow_ups || []).map((x) => x.topic).slice(0, 3).join(' · ');
  return h('div.analysis',
    h('div.an-quick',
      h('div', h('b', t('an_q_said')), ' ', said || '—'),
      h('div', h('b', t('an_q_unclear')), ' ', unclear || t('an_nothing_unclear')),
      h('div', h('b', t('an_q_next')), ' ', next || '—')),
    sec('explicit', d.explicit, (x) => [x.point, ev(x.evidence)]),
    sec('interpretations', d.interpretations, (x) => [unc(x.uncertainty), ' ', x.text, ev(x.evidence)]),
    sec('alternatives', d.alternative_interpretations, (x) => [unc(x.uncertainty), ' ', x.text, ev(x.evidence)]),
    sec('themes', d.themes, (x) => x),
    sec('humor', d.humor_opportunities, (x) => [x.text, ev(x.evidence)]),
    sec('shared', d.shared_interests, (x) => [x.text, ev(x.evidence)]),
    sec('continuity', d.continuity, (x) => x),
    sec('unanswered', d.unanswered_questions, (x) => [h('span.tag.dim', x.who === 'me' ? t('me') : t('them')), ' ', x.text]),
    sec('misunderstandings', d.misunderstandings, (x) => [unc(x.uncertainty), ' ', x.text, ev(x.evidence)]),
    sec('boundaries', d.boundaries, (x) => [x.text, ev(x.evidence)]),
    sec('followups', d.follow_ups, (x) => [h('b', x.topic), ' — ', x.why]),
    h('p.small.muted', t('an_disclaimer')));
}

function drawAnalysis(box) {
  if (!box) return;
  clear(box).append(h('div.panel-h', t('analysis'), S.analysis?.depth ? h('small.muted', ' · ' + t('len_' + S.analysis.depth)) : null));
  if (!S.analysis) { box.append(h('p.muted.pad', t('analysis_empty'))); return; }
  if (S.analysis.loading) { box.append(spinner(t('analyzing'))); return; }
  if (S.analysis.error) { box.append(errBox(S.analysis.error)); return; }
  box.append(analysisView(S.analysis.data));
}
