// Advanced Response Intelligence + Deep Conversation Analysis.
import { h, clear, chips, seg, toast, spinner } from '../util.js';
import { t } from '../i18n.js';
import { app, activePersona, logGen, persist, addMessages } from '../state.js';
import { pasteText } from '../native.js';
import { generateResponses, analyze } from '../ai/agents.js';
import { responseCard, errBox, needPersona, CAT_KEYS, pipeline, langSel } from './common.js';

const S = { incoming: '', thread: '', cats: ['witty', 'british', 'confident', 'curious', 'effortless', 'warm'], count: 6, lengths: ['short', 'medium'], lang: 'auto', ultra: true, extra: '', depth: 'medium', tab: 'replies', results: null, analysis: null };

export async function render(main, ui) {
  const p = activePersona();
  if (ui.params.text) { S.incoming = ui.params.text; ui.params.text = undefined; }
  if (ui.scenario?.incomingForRespond) { S.incoming = ui.scenario.incomingForRespond; ui.scenario = null; }
  const wrap = h('div.split');
  const form = h('section.panel.form-panel');
  const out = h('section.panel.out-panel');
  wrap.append(form, out);
  main.append(h('h1.title', t('nav_respond'), p ? h('small', ' · ' + p.name) : null), wrap);
  if (!p) form.append(h('p.muted', t('respond_no_persona')), h('a.btn', { href: '#/personas' }, t('new_persona')));

  const inc = h('textarea.inp.big', { rows: 4, placeholder: t('incoming_ph'), oninput: (e) => { S.incoming = e.target.value; } });
  inc.value = S.incoming;
  const thr = h('textarea.inp', { rows: 3, placeholder: t('thread_ph'), oninput: (e) => { S.thread = e.target.value; } });
  thr.value = S.thread;
  const countLbl = h('b', String(S.count));
  const count = h('input', { type: 'range', min: 1, max: 20, value: S.count, oninput: (e) => { S.count = +e.target.value; countLbl.textContent = e.target.value; } });

  form.append(
    h('div.panel-h', t('incoming')),
    h('div.panel-b',
      inc,
      h('div.row.small.inc-tools',
        h('button.ib', { onclick: async () => { const v = await pasteText(); if (v) { inc.value = S.incoming = v; inc.focus(); } } }, '⎘ ' + t('paste')),
        h('button.ib', { onclick: () => { inc.value = S.incoming = ''; S.results = null; inc.focus(); } }, '✕ ' + t('clear')),
        recentSel(inc)),
      h('details.thread', S.thread ? { open: true } : {}, h('summary', t('thread_ctx')), thr),
      h('div.lbl', t('categories'), h('button.link', { onclick: () => { S.cats = S.cats.length === CAT_KEYS.length ? [] : [...CAT_KEYS]; render2(); } }, t('all_none'))),
      h('div#cats'),
      h('div.row',
        h('label.fld.grow', h('span', t('count'), ' ', countLbl), count),
        h('label.fld', h('span', t('gen_lang')), langSel(S.lang, (v) => { S.lang = v; }))),
      h('div.lbl', t('lengths')),
      chips(['short', 'medium', 'long', 'xl'].map((l) => ({ value: l, label: t('len_' + l) })), S.lengths, (v) => { S.lengths = v.length ? v : ['medium']; }),
      h('label.switch', h('input', { type: 'checkbox', checked: S.ultra, onchange: (e) => { S.ultra = e.target.checked; } }), h('span', t('ultra_human')), h('small.muted', t('ultra_human_d'))),
      h('input.inp', { placeholder: t('extra_ph'), value: S.extra, oninput: (e) => { S.extra = e.target.value; } }),
      h('div.row.btns',
        h('button.btn.pri.grow.gen-btn', { onclick: () => (S.ctrl ? S.ctrl.abort() : runGen(ui)) }, S.ctrl ? '■ ' + t('stop') : '↩ ' + t('generate')),
        h('button.btn', { onclick: () => runAnalysis(ui) }, '⌕ ' + t('analyze')),
        h('select.inp.sm', { title: t('analysis_depth'), onchange: (e) => { S.depth = e.target.value; } }, ['short', 'medium', 'long', 'xl'].map((d) => h('option', { value: d, selected: S.depth === d }, t('len_' + d))))),
      p ? h('div.row.small', h('button.link', { onclick: async () => { if (!S.incoming.trim()) return; const n = await addMessages(p.id, [{ ts: Date.now(), sender: 'them', text: S.incoming.trim(), source: 'manual', seq: 0 }]); toast(n ? t('logged_incoming') : t('already_logged')); } }, '+ ' + t('log_incoming'))) : null));
  const render2 = () => { const c = form.querySelector('#cats'); clear(c).append(chips(CAT_KEYS.map((k) => ({ value: k, label: t('cat_' + k), title: t('catd_' + k) })), S.cats, (v) => { S.cats = v; })); };
  render2();

  // output
  const tabs = h('div.tabs.only-narrow', seg([{ value: 'replies', label: t('replies') }, { value: 'analysis', label: t('analysis') }], S.tab, (v) => { S.tab = v; showTab(); }));
  const repl = h('div.out-replies'), anl = h('div.out-analysis');
  out.append(tabs, h('div.out-cols', repl, anl));
  const showTab = () => { out.dataset.tab = S.tab; };
  showTab();
  drawReplies(repl, ui); drawAnalysis(anl);
  S._repl = repl; S._anl = anl; S._out = out; S._showTab = showTab;
}

function drawReplies(box, ui) {
  clear(box).append(h('div.panel-h', t('replies'), S.results?.mode ? h('small.muted', ' · ' + S.results.mode) : null));
  if (!S.results) { box.append(h('p.muted.pad', t('replies_empty'))); return; }
  if (S.results.error) { box.append(errBox(S.results.error)); return; }
  if (S.results.pipe) box.append(S.results.pipe);
  if (S.results.loading) { box.append(spinner(t('thinking'))); return; }
  if (S.results.notes) box.append(h('div.note', S.results.notes));
  const list = h('div.rc-list');
  S.results.items.forEach(({ r, gen }) => list.append(responseCard(r, gen, ui, { incoming: S.results.incoming, onMore: (a, b, c) => moreLike(ui, a, b, c) })));
  box.append(list);
  if (S.results.brief) {
    const b = S.results.brief;
    box.append(h('details.brief', h('summary', t('ag_context')), h('p', b.situation || ''), (b.invites || []).map((x) => h('p.small', '• ', x.text, ' ', h('span.badge.unc-' + (x.uncertainty || 'medium'), t('unc_' + (x.uncertainty || 'medium')))))));
  }
}

async function runGen(ui) {
  const p = activePersona();
  if (!S.incoming.trim()) { toast(t('need_incoming'), 'warn'); return; }
  const mode = app.settings.mode;
  const pipe = pipeline(mode);
  S.results = { loading: true, pipe, mode };
  S.ctrl = new AbortController(); setGenBtn();
  S.tab = 'replies'; S._showTab?.(); drawReplies(S._repl, ui);
  try {
    const res = await generateResponses({
      persona: p, incoming: S.incoming, thread: S.thread, categories: S.cats, count: S.count, lengths: S.lengths,
      lang: S.lang, ultra: S.ultra, extra: S.extra, mode, onStage: (s, st) => pipe.set(s, st), signal: S.ctrl.signal,
    });
    const items = res.responses.map((r) => ({ r, gen: logGen({ personaId: p?.id, incoming: S.incoming, text: r.text, category: r.category, length: r.length, mode }) }));
    S.results = { items, notes: res.notes, brief: res.brief, pipe, mode, incoming: S.incoming };
  } catch (e) { S.results = { error: e, pipe, mode }; }
  S.ctrl = null; setGenBtn();
  drawReplies(S._repl, ui);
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
  return h('select.inp.sm.recent', { onchange: (e) => { if (e.target.value) { inc.value = S.incoming = e.target.value; e.target.value = ''; } } },
    h('option', { value: '' }, '⟲ ' + t('recent')), items.map((x) => h('option', { value: x }, x.length > 60 ? x.slice(0, 60) + '…' : x)));
}

async function moreLike(ui, r, text, card) {
  const p = activePersona();
  const box = h('div.more-box'); card.after(box);
  box.append(spinner(t('thinking')));
  try {
    const res = await generateResponses({ persona: p, incoming: S.results.incoming, thread: S.thread, categories: [r.category].filter(Boolean), count: 3, lengths: [r.length || 'short'], lang: S.lang, ultra: S.ultra,
      extra: `Three fresh variations of this reply's move, each worded differently: "${text}"`, mode: app.settings.mode === 'DEEP' ? 'ADVANCED' : app.settings.mode });
    clear(box);
    for (const x of res.responses) {
      const gen = logGen({ personaId: p?.id, incoming: S.results.incoming, text: x.text, category: x.category, length: x.length, mode: 'more' });
      S.results.items.push({ r: x, gen });
      box.append(responseCard(x, gen, ui, { incoming: S.results.incoming, onMore: (a, b, c) => moreLike(ui, a, b, c) }));
    }
  } catch (e) { clear(box).append(errBox(e)); }
}

async function runAnalysis() {
  const p = activePersona();
  const text = (S.thread ? S.thread + '\n' : '') + S.incoming;
  if (!text.trim()) { toast(t('need_incoming'), 'warn'); return; }
  S.analysis = { loading: true }; S.tab = 'analysis'; S._showTab?.(); drawAnalysis(S._anl);
  try { S.analysis = { data: await analyze({ persona: p, text, depth: S.depth, mode: app.settings.mode }), depth: S.depth }; } catch (e) { S.analysis = { error: e }; }
  drawAnalysis(S._anl);
}

const unc = (u) => u ? h('span.badge.unc-' + u, t('unc_' + u)) : null;
const ev = (e) => e ? h('q.ev', e) : null;

export function analysisView(d) {
  const sec = (key, items, fn) => (items && items.length) ? h('div.an-sec', h('h3', t('an_' + key)), h('ul', items.map((x) => h('li', fn(x))))) : null;
  return h('div.analysis',
    d.summary ? h('p.an-sum', d.summary) : null,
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
  clear(box).append(h('div.panel-h', t('analysis'), S.analysis?.depth ? h('small.muted', ' · ' + t('len_' + S.analysis.depth)) : null));
  if (!S.analysis) { box.append(h('p.muted.pad', t('analysis_empty'))); return; }
  if (S.analysis.loading) { box.append(spinner(t('analyzing'))); return; }
  if (S.analysis.error) { box.append(errBox(S.analysis.error)); return; }
  box.append(analysisView(S.analysis.data));
}

export const respondState = S;
