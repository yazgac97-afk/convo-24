// Personal Communication Digital Twin + "Write like me, but better".
import { h, clear, chips, toast, spinner, copyText, seg } from '../util.js';
import { t } from '../i18n.js';
import { app, persist, addTwinSample, messages } from '../state.js';
import { twinProfile, twinRewrite, newCommitments } from '../ai/agents.js';
import { tokens } from '../retrieval.js';
import { errBox, langSel, addToCards } from './common.js';
import { listen, voiceAvailable } from '../voice.js';

export const STYLES = ['sophisticated', 'understated', 'intellectual', 'witty', 'cosmopolitan', 'confident', 'concise', 'philosophical', 'playful', 'flirtatious'];
const S = { draft: '', lang: 'auto', result: null, tab: 'rewrite' };

/** Local, model-free statistics over the user's own lines. */
export function computeLearned() {
  const mine = app.twin.samples.filter((s) => s.kind !== 'rejected').map((s) => s.text);
  if (!mine.length) { app.twin.learned = null; return null; }
  const words = mine.map((s) => s.split(/\s+/).filter(Boolean).length);
  const emoji = mine.filter((s) => /\p{Extended_Pictographic}/u.test(s)).length / mine.length;
  const lower = mine.filter((s) => s.trim() && s.trim()[0] === s.trim()[0].toLocaleLowerCase('tr') && /\p{L}/u.test(s.trim()[0])).length / mine.length;
  const q = mine.filter((s) => s.includes('?')).length / mine.length;
  const ell = mine.filter((s) => s.includes('...') || s.includes('…')).length / mine.length;
  const excl = mine.filter((s) => s.includes('!')).length / mine.length;
  const tr = mine.filter((s) => /[çğışöüÇĞİŞÖÜ]/.test(s)).length / mine.length;
  const freq = new Map(); for (const s of mine) for (const w of tokens(s)) freq.set(w, (freq.get(w) || 0) + 1);
  const rejFreq = new Map(); for (const s of app.twin.samples.filter((x) => x.kind === 'rejected')) for (const w of tokens(s.text)) rejFreq.set(w, (rejFreq.get(w) || 0) + 1);
  const top = [...freq.entries()].filter(([w, c]) => c > 1 && w.length > 2).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([w]) => w);
  const avoid = [...rejFreq.entries()].filter(([w, c]) => c > 1 && !freq.has(w)).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w]) => w);
  const L = { n: mine.length, avgWords: Math.round(words.reduce((a, b) => a + b, 0) / words.length), emojiRate: emoji, lowerRate: lower, questionRate: q, ellipsisRate: ell, exclRate: excl, trRate: tr, top, avoid, at: Date.now() };
  app.twin.learned = L; persist('twin');
  return L;
}

export async function render(main, ui) {
  const tw = app.twin;
  const L = computeLearned();
  main.append(h('h1.title', t('nav_twin')));
  const left = h('section.panel'), right = h('section.panel');
  main.append(h('div.split', left, right));

  // style + learned profile
  const counts = { saved: 0, edited: 0, rejected: 0, written: 0 };
  for (const s of tw.samples) counts[s.kind] = (counts[s.kind] || 0) + 1;
  left.append(h('div.panel-h', t('my_style')), h('div.panel-b',
    h('p.small.muted', t('twin_intro')),
    h('div.lbl', t('configure_style')),
    chips(STYLES.map((s) => ({ value: s, label: t('st_' + s) })), tw.styles, (v) => { tw.styles = v; persist('twin'); }),
    h('div.stats',
      stat(t('saved_n'), counts.saved), stat(t('edited_n'), counts.edited), stat(t('rejected_n'), counts.rejected), stat(t('written_n'), counts.written)),
    L ? h('div.learned',
      h('div.lbl', t('observed_habits')),
      h('ul.small', h('li', t('h_avg', { n: L.avgWords })), h('li', t('h_emoji', { p: pct(L.emojiRate) })), h('li', t('h_lower', { p: pct(L.lowerRate) })), h('li', t('h_q', { p: pct(L.questionRate) })), h('li', t('h_ell', { p: pct(L.ellipsisRate) })), h('li', t('h_tr', { p: pct(L.trRate) }))),
      L.top.length ? h('div.small', h('b', t('your_words') + ': '), L.top.join(', ')) : null,
      L.avoid.length ? h('div.small', h('b', t('words_you_reject') + ': '), L.avoid.join(', ')) : null) : h('p.small.muted', t('twin_nodata')),
    h('div.row.btns',
      h('button.btn', { onclick: async (e) => { const b = e.target; b.disabled = true; const n = await importMine(); toast(t('twin_imported', { n })); ui.refresh(); } }, '⇣ ' + t('learn_from_my_msgs')),
      h('button.btn.pri', { onclick: async (e) => { const b = e.target; b.disabled = true; b.textContent = t('learning_run'); try { await twinProfile(); ui.refresh(); } catch (err) { b.replaceWith(errBox(err)); } } }, '⟳ ' + t('synthesize_profile'))),
    tw.profile ? profileView(tw.profile) : null,
    addOwn(ui)));

  // write like me, but better
  const inp = h('textarea.inp.big', { rows: 5, placeholder: t('draft_ph'), oninput: (e) => { S.draft = e.target.value; } });
  inp.value = S.draft;
  const out = h('div.twin-out');
  const drawOut = () => {
    clear(out);
    if (!S.result) return;
    if (S.result.loading) { out.append(spinner(t('thinking'))); return; }
    if (S.result.error) { out.append(errBox(S.result.error)); return; }
    const r = S.result.data;
    // show which words changed, and warn if certainty or details were added to the draft
    const before = new Set((S.result.draft || '').toLocaleLowerCase(app.settings.uiLang).split(/\s+/).map((w) => w.replace(/[.,!?;:…"“”'’]/g, '')));
    const marked = h('div.diffline', (r.text || '').split(/(\s+)/).map((w) => (/^\s+$/.test(w) || before.has(w.toLocaleLowerCase(app.settings.uiLang).replace(/[.,!?;:…"“”'’]/g, '')) ? w : h('mark', w))));
    const added = newCommitments(r.text || '', S.result.draft || '', S.result.draft || '');
    out.append(h('div.lbl', t('minimal_edit')), marked, resultLine(r.text, ui),
      added.length ? h('div.commit', '⚠ ', t('commit_warn', { x: added.join(', ') })) : null,
      (r.alternatives || []).length ? [h('div.lbl', t('bolder_option')), r.alternatives.map((a) => resultLine(a, ui))] : null,
      (r.changes || []).length ? h('div.changes', h('div.lbl', t('what_changed')), h('ul.small', r.changes.map((c) => h('li', h('b', c.what), ' — ', c.why)))) : null);
  };
  right.append(h('div.panel-h', t('write_like_me')), h('div.panel-b',
    h('p.small.muted', t('wlm_intro')), inp,
    h('div.row.btns',
      langSel(S.lang, (v) => { S.lang = v; }, { noBoth: true }),
      voiceAvailable() ? h('button.ib', { onclick: async () => { try { const s = await listen(S.lang); if (s) { inp.value = S.draft = (inp.value ? inp.value + ' ' : '') + s; } } catch { toast(t('voice_unavailable'), 'warn'); } } }, '🎙') : null,
      h('button.btn.pri.grow', { onclick: async () => {
        if (!S.draft.trim()) return;
        addTwinSample(S.draft.trim(), 'written');
        S.result = { loading: true }; drawOut();
        try { S.result = { data: await twinRewrite(S.draft, S.lang), draft: S.draft }; } catch (e) { S.result = { error: e }; }
        drawOut();
      } }, '✦ ' + t('make_it_better'))),
    out));
  drawOut();
}

function resultLine(text, ui) {
  return h('div.rline', h('div', text), h('div.rc-act',
    h('button.ib', { onclick: () => copyText(text) }, '⧉ ' + t('copy')),
    h('button.ib', { onclick: () => { addTwinSample(text, 'saved'); toast(t('saved')); } }, '★ ' + t('save')),
    h('button.ib', { onclick: () => addToCards({ front: text }) }, '◎ ' + t('to_card')),
    h('button.ib', { onclick: () => ui.setFocus({ kind: 'draft', text }) }, '✦ ' + t('copilot'))));
}

const pct = (x) => Math.round(x * 100);
const stat = (label, n) => h('div.stat', h('b', String(n)), h('small', label));

function profileView(p) {
  return h('div.twin-profile',
    h('div.lbl', t('learned_profile')),
    h('p', p.summary),
    h('div.small', h('b', t('humor') + ': '), p.humor || '—'),
    h('div.small', h('b', t('length') + ': '), p.length || '—', ' · ', h('b', t('depth') + ': '), p.depth || '—'),
    p.signature_moves?.length ? h('div.small', h('b', t('signature_moves') + ': '), p.signature_moves.join(' · ')) : null,
    p.dos?.length ? h('div.small', h('b', '+ '), p.dos.join(' · ')) : null,
    p.donts?.length ? h('div.small.risk', h('b', '− '), p.donts.join(' · ')) : null);
}

function addOwn(ui) {
  const ta = h('textarea.inp', { rows: 3, placeholder: t('add_own_ph') });
  const list = h('div.samples');
  const draw = () => clear(list).append(app.twin.samples.slice(0, 40).map((s, i) => h('div.sample.' + s.kind,
    h('span.tag.dim', t('sk_' + s.kind)), ' ', s.original ? h('span.muted', h('s', s.original), ' → ') : null, s.text,
    h('button.x', { onclick: () => { app.twin.samples.splice(i, 1); persist('twin'); computeLearned(); draw(); } }, '✕'))));
  draw();
  return h('details.own', h('summary', t('my_samples') + ` (${app.twin.samples.length})`),
    ta, h('button.btn.sm', { onclick: () => { ta.value.split('\n').map((x) => x.trim()).filter(Boolean).forEach((x) => addTwinSample(x, 'written')); ta.value = ''; computeLearned(); draw(); } }, t('add')), list);
}

async function importMine() {
  const have = new Set(app.twin.samples.map((s) => s.text));
  let n = 0;
  for (const p of app.personas) {
    const msgs = await messages(p.id);
    for (const m of msgs.filter((x) => x.sender === 'me' && x.text.length > 3 && x.text !== '[media]').slice(-150)) {
      if (have.has(m.text)) continue; have.add(m.text);
      app.twin.samples.push({ text: m.text, kind: 'written', at: m.ts }); n++;
    }
  }
  app.twin.samples.sort((a, b) => b.at - a.at);
  if (app.twin.samples.length > 600) app.twin.samples.length = 600;
  persist('twin'); computeLearned();
  return n;
}
export { seg };
