// Adaptive memorisation & internalisation: FSRS scheduling, nine drill types, semantic grading,
// voice answers, adaptive difficulty, and separate retention vs improvisation tracking.
import { fsrs, generatorParameters, createEmptyCard, Rating, State } from 'ts-fsrs';
import { h, clear, uid, toast, spinner, seg, confirmBox, clamp, fmtDate, promptBox } from '../util.js';
import { t } from '../i18n.js';
import { app, persist, activePersona } from '../state.js';
import { grade, makeExercise, simulateTurn } from '../ai/agents.js';
import { similarity, tokens } from '../retrieval.js';
import { errBox } from './common.js';
import { listen, voiceAvailable } from '../voice.js';

const F = fsrs(generatorParameters({ request_retention: 0.9, enable_fuzz: true, enable_short_term: true }));
export const DRILLS = ['recall', 'cloze', 'alternatives', 'timed', 'explain', 'adapt', 'paraphrase', 'speak', 'continue'];
const RETENTION = new Set(['recall', 'cloze', 'timed', 'speak']);
const S = { tab: 'session', drill: 'mixed', q: '', session: null };

const toFsrs = (c) => ({ ...c, due: new Date(c.due), last_review: c.last_review ? new Date(c.last_review) : undefined });
const fromFsrs = (c) => ({ ...c, due: c.due.toISOString(), last_review: c.last_review ? c.last_review.toISOString() : null });

export function newCard({ front, technique = '', why = '', scenario = '', category = '', type = 'sentence', personaId = null }) {
  const c = { id: uid('c_'), type, front, technique, why, scenario, category, personaId, createdAt: Date.now(), fsrs: fromFsrs(createEmptyCard(new Date())), stats: { retention: [], improv: [] }, timedWindow: app.settings.timed?.max || 15, seen: 0 };
  app.cards.unshift(c); persist('cards'); return c;
}
const isDue = (c, now = Date.now()) => new Date(c.fsrs.due).getTime() <= now;
const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);

export function trainStats() {
  const now = Date.now();
  const due = app.cards.filter((c) => isDue(c, now));
  const ret = app.reviews.filter((r) => r.track === 'retention').slice(-40).map((r) => r.score);
  const imp = app.reviews.filter((r) => r.track === 'improv').slice(-40).map((r) => r.score);
  const recent = app.reviews.slice(-40);
  const secs = recent.map((r) => r.secs).filter((x) => x > 0);
  return { total: app.cards.length, due: due.length, newCount: app.cards.filter((c) => c.fsrs.state === State.New).length, retention: avg(ret), improv: avg(imp), retN: ret.length, impN: imp.length,
    reviews: app.reviews.length, noHint: recent.filter((r) => !r.hint).length, recentN: recent.length, secs: secs.length ? Math.round(secs.reduce((a, b) => a + b, 0) / secs.length) : null };
}
/** With fewer than 5 attempts a percentage is noise: show the attempt count instead. */
const pct = (v, n) => (v == null || !n ? '—' : n < 5 ? t('n_attempts', { n }) : v + '%');

function statsBar(st) {
  return h('div.stats.wide.train-stats',
    h('div.stat', h('b', String(st.due)), h('small', t('due_now'))),
    h('div.stat', h('b', String(st.total)), h('small', t('cards'))),
    h('div.stat', h('b', pct(st.retention, st.retN)), h('small', t('retention'))),
    h('div.stat', h('b', pct(st.improv, st.impN)), h('small', t('improvisation'))),
    st.recentN ? h('div.stat', h('b', `${st.noHint}/${st.recentN}`), h('small', t('no_hint'))) : null,
    st.secs != null ? h('div.stat', h('b', st.secs + 's'), h('small', t('avg_time'))) : null);
}

export async function render(main, ui) {
  main.append(h('h1.title', t('nav_train')));
  const st = trainStats();
  main.append(statsBar(st));
  const body = h('div');
  main.append(h('div.tabs', seg([{ value: 'session', label: t('session') }, { value: 'cards', label: t('cards') }, { value: 'progress', label: t('progress') }], S.tab, (v) => { S.tab = v; draw(); })), body);
  const draw = () => { clear(body); if (S.tab === 'session') sessionView(body, ui); else if (S.tab === 'cards') cardsView(body, ui); else progressView(body); };
  draw();
}

// ---------------- session ----------------
function sessionView(body, ui) {
  if (!app.cards.length) { body.append(h('div.empty', h('p', t('train_empty')), h('a.btn.pri', { href: '#/respond' }, t('nav_respond')))); return; }
  const drillSel = h('select.inp.sm', { onchange: (e) => { S.drill = e.target.value; } }, h('option', { value: 'mixed' }, t('dr_mixed')), DRILLS.map((d) => h('option', { value: d, selected: S.drill === d }, t('dr_' + d))));
  const stage = h('div.drill');
  body.append(h('div.row', h('label.fld', h('span', t('drill_type')), drillSel),
    h('button.btn.pri', { onclick: () => { S.session = buildQueue(); next(stage, ui); } }, '▶ ' + t('start_session')),
    h('button.btn', { onclick: () => { S.session = buildQueue(true); next(stage, ui); } }, t('practice_any'))), stage);
  if (S.session?.current) showDrill(stage, ui);
}

function buildQueue(any = false) {
  const now = Date.now();
  let due = app.cards.filter((c) => isDue(c, now)).sort((a, b) => new Date(a.fsrs.due) - new Date(b.fsrs.due));
  const news = due.filter((c) => c.fsrs.state === State.New).slice(0, 15);
  due = [...due.filter((c) => c.fsrs.state !== State.New), ...news];
  if (any && !due.length) due = [...app.cards].sort(() => Math.random() - 0.5).slice(0, 10);
  return { queue: due, done: 0, current: null, results: [] };
}

function pickDrill(c) {
  if (S.drill !== 'mixed') return S.drill;
  const st = c.fsrs.state;
  if (st === State.New || st === State.Learning) return c.seen % 2 ? 'cloze' : 'recall';
  const pool = c.fsrs.stability > 10 ? ['adapt', 'paraphrase', 'alternatives', 'continue', 'timed', 'explain', 'speak'] : ['recall', 'cloze', 'timed', 'paraphrase', 'explain', 'speak'];
  const opts = pool.filter((d) => d !== 'speak' || voiceAvailable()).filter((d) => d !== 'explain' || c.technique);
  return opts[Math.floor(Math.random() * opts.length)];
}

function next(stage, ui) {
  const s = S.session;
  if (!s.queue.length) { s.current = null; clear(stage).append(sessionDone(s)); return; }
  const c = s.queue.shift();
  s.current = { card: c, drill: pickDrill(c), t0: Date.now() };
  showDrill(stage, ui);
}

function sessionDone(s) {
  const r = s.results;
  return h('div.empty', h('h3', t('session_done')),
    r.length ? h('p', t('session_summary', { n: r.length, ret: avg(r.filter((x) => x.track === 'retention').map((x) => x.score)) ?? '—', imp: avg(r.filter((x) => x.track === 'improv').map((x) => x.score)) ?? '—' })) : h('p.muted', t('nothing_due')));
}

const clozeOf = (text, ratio) => {
  const words = text.split(/(\s+)/);
  const idx = words.map((w, i) => (/\p{L}{3,}/u.test(w) ? i : -1)).filter((i) => i >= 0);
  const n = Math.max(1, Math.round(idx.length * ratio));
  const pick = new Set([...idx].sort(() => Math.random() - 0.5).slice(0, n));
  return words.map((w, i) => (pick.has(i) ? '_'.repeat(Math.min(10, w.length)) : w)).join('');
};

async function showDrill(stage, ui) {
  const { card: c, drill } = S.session.current;
  clear(stage);
  const cue = h('div.cue');
  const ans = h('textarea.inp.big', { rows: 3, placeholder: t('your_answer') });
  const area = h('div.drill-area');
  const submitBtn = h('button.btn.pri', {}, t('check'));
  let extra = '';
  const head = h('div.drill-h', h('span.tag', t('dr_' + drill)), h('span.tag.dim', t('ctype_' + c.type)), h('small.muted', ` ${S.session.done + 1} / ${S.session.done + S.session.queue.length + 1}`));
  stage.append(head, cue, area);
  const scen = c.scenario ? h('div.scenario', '◌ ', c.scenario) : null;
  const techLine = c.technique ? h('div.small', '◇ ', c.technique) : null;

  if (drill === 'recall') cue.append(h('p', t('dq_recall')), scen || h('p.muted', t('no_scenario')), c.category ? h('div.small', t('cat_' + c.category)) : null, techLine);
  else if (drill === 'cloze') { const ratio = clamp(0.25 + (c.fsrs.stability || 0) / 40, 0.25, 0.85); cue.append(h('p', t('dq_cloze')), h('div.quote.cloze', clozeOf(c.front, ratio)), scen); }
  else if (drill === 'alternatives') cue.append(h('p', t('dq_alternatives')), h('div.quote', c.front), scen);
  else if (drill === 'explain') cue.append(h('p', t('dq_explain')), h('div.quote', c.front), scen);
  else if (drill === 'paraphrase') cue.append(h('p', t('dq_paraphrase')), h('div.quote.fade', c.front), scen);
  else if (drill === 'speak') cue.append(h('p', t('dq_speak')), scen || h('div.quote.fade', c.front), techLine);
  else if (drill === 'timed') {
    const win = clamp(c.timedWindow || 15, app.settings.timed?.min || 3, app.settings.timed?.max || 15);
    const bar = h('div.timer', h('i'));
    cue.append(h('p', t('dq_timed', { s: win })), scen || h('div.quote.fade', c.front), bar);
    // the clock only runs while the app is visible; it pauses in the background and survives folding
    let used = 0, last = Date.now();
    bar.firstChild.style.animationDuration = win + 's';
    const cur = S.session.current;
    const timer = setInterval(() => {
      if (!stage.isConnected || S.session?.current !== cur || cur.revealed) return clearInterval(timer);
      const now = Date.now();
      if (document.hidden || cur.paused) { last = now; bar.firstChild.style.animationPlayState = 'paused'; return; }
      bar.firstChild.style.animationPlayState = 'running';
      used += (now - last) / 1000; last = now;
      if (used >= win) { clearInterval(timer); ans.readOnly = true; cur.timedOut = true; submitBtn.click(); }
    }, 200);
    cue.append(h('div.row.small', h('button.ib', { onclick: (e) => { cur.paused = !cur.paused; e.target.textContent = cur.paused ? '▶ ' + t('resume') : '❚❚ ' + t('pause'); if (!cur.paused) ans.focus(); } }, '❚❚ ' + t('pause'))));
    S.session.current.window = win;
  } else if (drill === 'adapt' || drill === 'continue') {
    cue.append(spinner(t('preparing')));
    try {
      const ex = await makeExercise(c, drill);
      S.session.current.ex = ex;
      clear(cue).append(h('p', t('dq_' + drill)), drill === 'adapt' ? h('div.quote', c.front) : null, h('div.scenario', '◌ ', ex.environment), h('div.bub.them', drill === 'continue' ? (ex.opener || ex.cue) : ex.cue));
      extra = `NEW ENVIRONMENT: ${ex.environment}\nCUE: ${ex.cue}`;
      if (drill === 'continue') S.session.current.convo = [{ role: 'them', text: ex.opener || ex.cue }];
    } catch (e) { clear(cue).append(errBox(e), h('p.small', t('drill_fallback'))); S.session.current.drill = 'recall'; return showDrill(stage, ui); }
  }

  const mic = voiceAvailable() ? h('button.ib.mic', { onclick: async () => { try { const s = await listen(/[çğışöüÇĞİŞÖÜ]/.test(c.front) ? 'tr' : 'auto'); if (s) ans.value = (ans.value ? ans.value + ' ' : '') + s; } catch { toast(t('voice_unavailable'), 'warn'); } } }, '🎙 ' + t('speak')) : null;
  if (drill === 'speak' && !voiceAvailable()) area.append(h('p.small.muted', t('use_keyboard_mic')));
  area.append(ans, h('div.row.btns', mic, submitBtn, h('button.btn', { onclick: () => reveal(stage, c, drill, '', ui, { skipped: true }) }, t('show_answer'))));
  if (drill === 'speak' && mic) setTimeout(() => mic.click(), 300);
  else setTimeout(() => ans.focus(), 50);

  submitBtn.onclick = async () => {
    const a = ans.value.trim();
    if (drill === 'continue' && a && (S.session.current.convo?.length || 0) < 3) {
      // one more exchange before grading
      S.session.current.convo.push({ role: 'me', text: a });
      ans.value = ''; cue.append(h('div.bub.me', a));
      const typing = h('div.bub.them.typing', h('span'), h('span'), h('span')); cue.append(typing);
      try {
        const sim = { turns: S.session.current.convo, scenario: S.session.current.ex.environment };
        const r = await simulateTurn(activePersona(), sim);
        typing.replaceWith(h('div.bub.them', r)); S.session.current.convo.push({ role: 'them', text: r });
        submitBtn.textContent = t('finish_and_grade');
      } catch (e) { typing.replaceWith(errBox(e)); }
      return;
    }
    if (drill === 'continue') extra += '\nCONVERSATION:\n' + S.session.current.convo.map((x) => `${x.role}: ${x.text}`).join('\n');
    reveal(stage, c, drill, a || (drill === 'continue' ? S.session.current.convo.filter((x) => x.role === 'me').map((x) => x.text).join(' / ') : ''), ui, { extra });
  };
}

async function reveal(stage, c, drill, answer, ui, { extra = '', skipped = false } = {}) {
  const cur = S.session.current;
  if (cur.revealed) return; // timer expiry and a Check press at the same moment → one result, one FSRS update
  cur.revealed = true;
  const elapsed = (Date.now() - cur.t0) / 1000;
  const res = h('div.result');
  stage.querySelector('.drill-area')?.replaceWith(res);
  res.append(h('div.lbl', t('original')), h('div.quote', c.front), c.why ? h('div.small.muted', c.why) : null, c.technique ? h('div.small', '◇ ', c.technique) : null);
  if (answer) res.append(h('div.lbl', t('your_answer')), h('div.quote.mine', answer));
  let score = 0, local = similarity(answer, c.front), g = null;
  const track = RETENTION.has(drill) ? 'retention' : 'improv';
  if (skipped || !answer) score = 0;
  else {
    const sp = spinner(t('grading')); res.append(sp);
    try {
      g = await grade(c, drill, answer, extra);
      score = clamp(Math.round(+g.score || 0), 0, 100);
      // adapting or paraphrasing means new words: a verbatim copy cannot earn full marks
      if ((drill === 'adapt' || drill === 'paraphrase') && local > 0.85) score = Math.min(score, 50);
      sp.replaceWith(h('div.grade', h('b.score', score), h('div', h('b', g.verdict), h('p.small', g.feedback), g.better ? h('div.small', '→ ', g.better) : null)));
    } catch (e) {
      // offline estimate when no model is reachable
      if (drill === 'paraphrase') score = Math.round(clamp(local * 140, 0, 100) * (local > 0.85 ? 0.5 : 1));
      else if (RETENTION.has(drill)) score = Math.round(clamp(local * 120, 0, 100));
      else score = null;
      sp.replaceWith(h('div.grade.offline', h('b.score', score == null ? '?' : score), h('div', h('small.muted', t('offline_grade')), errBox(e))));
    }
    if (drill === 'timed' && cur.timedOut && !answer) score = 0;
  }
  // map to FSRS rating; user can override
  const suggested = score == null ? null : score >= 90 ? Rating.Easy : score >= 70 ? Rating.Good : score >= 45 ? Rating.Hard : Rating.Again;
  const preview = F.repeat(toFsrs(c.fsrs), new Date());
  const ivl = (r) => { const d = preview[r].card.due - Date.now(); return d < 3600e3 ? Math.max(1, Math.round(d / 60e3)) + 'm' : d < 86400e3 ? Math.round(d / 3600e3) + 'h' : Math.round(d / 86400e3) + 'd'; };
  const rate = (r) => {
    if (cur.rated) return; cur.rated = true;
    const out = F.next(toFsrs(c.fsrs), new Date(), r);
    c.fsrs = fromFsrs(out.card); c.seen = (c.seen || 0) + 1; c.lastDrill = drill;
    const finalScore = score == null ? { 1: 20, 2: 55, 3: 80, 4: 95 }[r] : score;
    c.stats[track].push(finalScore); if (c.stats[track].length > 30) c.stats[track].shift();
    if (drill === 'timed') c.timedWindow = clamp((c.timedWindow || 15) + (finalScore >= 70 ? -2 : 3), app.settings.timed?.min || 3, app.settings.timed?.max || 15);
    app.reviews.push({ cardId: c.id, at: Date.now(), drill, track, score: finalScore, rating: r, secs: Math.round(elapsed), hint: !!skipped, local: !g });
    if (app.reviews.length > 5000) app.reviews.splice(0, app.reviews.length - 5000);
    persist('cards'); persist('reviews');
    document.querySelector('.stats.train-stats')?.replaceWith(statsBar(trainStats()));
    S.session.results.push({ track, score: finalScore }); S.session.done++;
    next(stage, ui);
  };
  res.append(h('div.lbl', t('rate')), h('div.ratings',
    [[Rating.Again, 'again'], [Rating.Hard, 'hard'], [Rating.Good, 'good'], [Rating.Easy, 'easy']].map(([r, k]) =>
      h('button.rate.' + k + (suggested === r ? '.sug' : ''), { onclick: () => rate(r) }, h('b', t('r_' + k)), h('small', ivl(r))))),
  suggested ? h('p.small.muted', t('suggested_rating')) : null);
}

// ---------------- cards ----------------
function cardsView(body, ui) {
  const q = h('input.inp', { placeholder: t('search'), value: S.q });
  const list = h('div.cards');
  const draw = () => {
    const needle = S.q.toLocaleLowerCase('tr');
    const cards = app.cards.filter((c) => !needle || (c.front + ' ' + c.technique + ' ' + c.scenario).toLocaleLowerCase('tr').includes(needle));
    clear(list).append(cards.length ? cards.map((c) => h('div.cardrow',
      h('div.grow', h('div', c.front), h('small.muted', `${t('ctype_' + c.type)} · ${c.technique || ''} · ${t('due')}: ${fmtDate(new Date(c.fsrs.due).getTime())} · S ${(+c.fsrs.stability || 0).toFixed(1)}`),
        h('small.muted', ` · R ${avg(c.stats.retention) ?? '—'} · I ${avg(c.stats.improv) ?? '—'}`)),
      h('button.ib', { onclick: async () => { const v = await promptBox(t('edit'), t('line'), c.front, true); if (v != null && v.trim()) { c.front = v.trim(); persist('cards'); draw(); } } }, '✎'),
      h('button.ib', { onclick: async () => { if (await confirmBox(t('delete'), t('delete_card_q'), true)) { app.cards = app.cards.filter((x) => x.id !== c.id); persist('cards'); draw(); } } }, '✕'))) : h('p.muted.pad', t('no_cards')));
  };
  q.addEventListener('input', () => { S.q = q.value; draw(); });
  const add = async () => {
    const v = await promptBox(t('new_card'), t('line'), '', true);
    if (v?.trim()) { newCard({ front: v.trim(), type: 'sentence' }); draw(); }
  };
  body.append(h('div.row', q, h('button.btn', { onclick: add }, '+ ' + t('new_card'))), list);
  draw();
}

function progressView(body) {
  const days = []; const now = new Date();
  for (let i = 29; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i); days.push(d.toISOString().slice(0, 10)); }
  const by = Object.fromEntries(days.map((d) => [d, { n: 0, r: [], i: [] }]));
  for (const r of app.reviews) { const d = new Date(r.at).toISOString().slice(0, 10); if (by[d]) { by[d].n++; (r.track === 'retention' ? by[d].r : by[d].i).push(r.score); } }
  const max = Math.max(1, ...days.map((d) => by[d].n));
  const perDrill = Object.fromEntries(DRILLS.map((d) => [d, app.reviews.filter((r) => r.drill === d).map((r) => r.score)]));
  body.append(
    h('div.panel', h('div.panel-h', t('last_30_days')), h('div.bars', days.map((d) => h('div.bar', { title: `${d}: ${by[d].n}` }, h('i', { style: { height: (by[d].n / max * 100) + '%' } }))))),
    h('div.panel', h('div.panel-h', t('two_tracks')), h('div.panel-b',
      h('p.small.muted', t('two_tracks_d')),
      h('table.tbl', h('tr', h('th', t('drill_type')), h('th', t('track')), h('th', '#'), h('th', t('avg'))),
        DRILLS.map((d) => h('tr', h('td', t('dr_' + d)), h('td', RETENTION.has(d) ? t('retention') : t('improvisation')), h('td', perDrill[d].length), h('td', avg(perDrill[d].slice(-20)) ?? '—')))))));
}

export { tokens };
