// Human-like conversation simulation with a persona (practice partner, not a prediction).
import { h, clear, toast, sleep, uid, spinner, confirmBox, modal } from '../util.js';
import { t } from '../i18n.js';
import { app, activePersona, persist, logGen } from '../state.js';
import { simulateTurn, coach, generateResponses } from '../ai/agents.js';
import { errBox, addToCards, responseCard } from './common.js';
import { listen, voiceAvailable } from '../voice.js';

const PRESETS = ['sc_first', 'sc_cafe', 'sc_distant', 'sc_debate', 'sc_callback', 'sc_cold'];

export async function render(main, ui) {
  const p = activePersona();
  main.append(h('h1.title', t('nav_simulate'), p ? h('small', ' · ' + p.name) : null));
  if (!p) { main.append(h('div.empty', h('p', t('need_persona')), h('a.btn.pri', { href: '#/personas' }, t('new_persona')))); return; }
  let fresh = null;
  if (ui.scenario?.challenge) { fresh = newSim(p, ui.scenario.challenge); fresh.title = t('challenge'); fresh.themStarts = true; persist('sims'); ui.scenario = null; }
  if (ui.scenario?.opener) { fresh = newSim(p, ''); fresh.title = ui.scenario.opener.slice(0, 32); fresh.turns.push({ role: 'them', text: ui.scenario.opener, at: Date.now() }); persist('sims'); ui.scenario = null; }
  if (fresh) ui.params.sim = fresh.id;
  const sims = app.sims.filter((s) => s.personaId === p.id).sort((a, b) => b.updatedAt - a.updatedAt);
  let sim = sims.find((s) => s.id === ui.params.sim) || sims[0];
  const side = h('section.panel.list-panel',
    h('div.panel-h', t('sessions'), h('button.btn.sm', { onclick: () => startDialog(p, ui) }, '+ ' + t('new'))),
    h('div.plist', sims.length ? sims.map((s) => h('a.pitem' + (sim && s.id === sim.id ? '.on' : ''), { onclick: () => { ui.params.sim = s.id; ui.refresh(); } },
      h('div', h('b', s.title || t('session')), h('small.muted', `${s.turns.length} · ${t('diff_' + (s.difficulty || 'realistic'))} · ${s.scenario ? s.scenario.slice(0, 40) : t('free_chat')}`)))) : h('p.muted.pad', t('no_sessions'))));
  const chatBox = h('section.panel.chat-panel');
  main.append(h('div.split.list-detail', side, chatBox));
  if (!sim) { chatBox.append(h('div.empty', h('p', t('sim_intro')), h('button.btn.pri', { onclick: () => startDialog(p, ui) }, '◌ ' + t('start_sim')))); return; }
  drawChat(chatBox, p, sim, ui);
}

function newSim(p, scenario = '') {
  const s = { id: uid('s_'), personaId: p.id, title: '', scenario, turns: [], createdAt: Date.now(), updatedAt: Date.now() };
  app.sims.push(s); persist('sims'); return s;
}

async function startDialog(p, ui) {
  const ta = h('textarea.inp', { rows: 3, placeholder: t('scenario_ph2') });
  const who = h('select.inp.sm', h('option', { value: 'me' }, t('i_start')), h('option', { value: 'them' }, t('they_start', { n: p.name })));
  const diff = h('select.inp.sm', ['easy', 'realistic', 'hard'].map((d) => h('option', { value: d, selected: d === 'realistic' }, t('diff_' + d))));
  const presets = h('div.chips', PRESETS.map((k) => h('button.chip', { type: 'button', onclick: () => { ta.value = t(k); } }, t(k + '_l'))));
  const ok = await modal(t('new_sim'), h('div.form', h('div.lbl', t('scenario')), presets, ta, h('label.fld', h('span', t('who_starts')), who), h('label.fld', h('span', t('difficulty')), diff), h('p.small.muted', t('difficulty_d')), h('p.small.muted', t('sim_disclaimer'))),
    [{ label: t('cancel'), value: false }, { label: t('start_sim'), value: true, primary: true }]);
  if (!ok) return;
  const s = newSim(p, ta.value.trim());
  s.title = ta.value.trim() ? ta.value.trim().slice(0, 32) : t('free_chat');
  s.themStarts = who.value === 'them';
  s.difficulty = diff.value;
  persist('sims');
  ui.params.sim = s.id; ui.refresh();
}

function drawChat(box, p, sim, ui) {
  clear(box);
  const log = h('div.chatlog');
  const input = h('textarea.inp.chat-in', { rows: 1, placeholder: t('type_msg') });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight) + 'px'; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 700) { e.preventDefault(); send(); } });
  const sugg = h('div.sugg');
  let busy = false, ctrl = null;

  const bubble = (turn, i) => {
    const b = h('div.bub.' + (turn.role === 'me' ? 'me' : 'them'), { 'data-turn': turn.at }, turn.text);
    if (turn.role === 'me') b.append(h('div.bub-act', h('button.ib', { onclick: () => coachTurn(i) }, '✓ ' + t('coach_me')),
      turn.coach ? h('button.ib', { onclick: () => retryTurn(i) }, '↺ ' + t('retry_turn')) : null,
      h('button.ib', { 'aria-label': t('to_card'), onclick: () => addToCards({ front: turn.text, scenario: sim.turns[i - 1]?.text || sim.scenario }) }, '◎')));
    else b.append(h('div.bub-act', h('button.ib', { onclick: () => { ui.scenario = { incomingForRespond: turn.text }; ui.go('respond'); } }, '↩ ' + t('nav_respond')), h('button.ib', { onclick: () => addToCards({ front: turn.text, type: 'sentence', scenario: t('their_line') }) }, '◎')));
    if (turn.coach && (!turn.coach.forText || turn.coach.forText === turn.text)) b.append(coachView(turn.coach));
    return b;
  };
  const drawLog = () => {
    clear(log);
    if (sim.scenario) log.append(h('div.scenario', '◌ ', sim.scenario));
    log.append(h('div.sim-note', t('sim_disclaimer')));
    sim.turns.forEach((tu, i) => log.append(bubble(tu, i)));
    if (sim.ended) log.append(h('div.sim-note', t('sim_ended')));
    log.scrollTop = log.scrollHeight;
  };

  let pending = false;
  async function reply() {
    busy = true; ctrl = new AbortController();
    const at = sim.turns.length; // their reply belongs here even if I send more while they type
    const typing = h('div.bub.them.typing', h('span'), h('span'), h('span'));
    log.append(typing); log.scrollTop = log.scrollHeight;
    try {
      await sleep(400 + Math.random() * 700);
      let live = null;
      const text = await simulateTurn(p, sim, (full) => {
        if (!live) { live = h('div.bub.them'); typing.replaceWith(live); }
        live.textContent = full; log.scrollTop = log.scrollHeight;
      }, ctrl.signal);
      const parts = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean).map((part) => ({ role: 'them', text: part, at: Date.now() }));
      sim.turns.splice(at, 0, ...parts);
      if (/\b(gotta go|talk later|good ?night|iyi geceler|sonra konuşuruz|görüşürüz|kaçtım)\b/i.test(text)) sim.ended = true;
    } catch (e) { typing.remove(); log.append(errBox(e)); }
    sim.updatedAt = Date.now(); persist('sims'); busy = false; drawLog();
    if (pending) { pending = false; reply(); }
  }
  async function send(textOverride) {
    const text = (textOverride ?? input.value).trim();
    if (!text) return;
    input.value = ''; input.style.height = ''; clear(sugg);
    sim.turns.push({ role: 'me', text, at: Date.now() }); sim.ended = false;
    if (busy) { pending = true; log.append(bubble(sim.turns[sim.turns.length - 1], sim.turns.length - 1)); log.scrollTop = log.scrollHeight; return; }
    drawLog(); await reply();
  }
  async function coachTurn(i) {
    // bind to the turn object and its exact text: indices can shift while a reply is pending
    const turn = sim.turns[i]; const text = turn.text; const simId = sim.id;
    const path = sim.turns.slice(0, i).map((x) => ({ speaker: x.role, text: x.text }));
    const b = log.querySelector(`[data-turn="${turn.at}"]`);
    const sp = spinner(t('coaching')); b?.append(sp);
    try {
      const c = await coach(p, path, text);
      if (turn.text !== text) { sp.remove(); return; }
      turn.coach = { ...c, forText: text }; persist('sims');
      if (ui.params.sim === simId || (!ui.params.sim && log.isConnected)) drawLog(); else sp.remove();
    } catch (e) { sp.replaceWith(errBox(e)); }
  }
  /** Retry a turn in a fresh copy of the session up to that point; the original stays untouched. */
  function retryTurn(i) {
    const s = newSim(p, sim.scenario);
    s.title = (sim.title || t('session')) + ' · ' + t('retry_turn_s');
    s.difficulty = sim.difficulty; s.turns = structuredClone(sim.turns.slice(0, i)).map((x) => { delete x.coach; return x; });
    persist('sims'); ui.params.sim = s.id; ui.refresh();
  }
  async function suggest() {
    const lastThem = [...sim.turns].reverse().find((x) => x.role === 'them');
    if (!lastThem) { toast(t('no_their_msg'), 'warn'); return; }
    clear(sugg).append(spinner(t('thinking')));
    try {
      const thread = sim.turns.slice(-10, -1).map((x) => `${x.role}: ${x.text}`).join('\n');
      const r = await generateResponses({ persona: p, incoming: lastThem.text, thread, categories: ['witty', 'curious', 'effortless', 'confident'], count: 4, lengths: ['short', 'medium'], lang: 'auto', ultra: true, mode: app.settings.mode === 'DEEP' ? 'ADVANCED' : app.settings.mode });
      clear(sugg).append(h('div.sugg-h', t('suggestions'), h('button.ib', { onclick: () => clear(sugg) }, '✕')),
        r.responses.map((x) => { const g = logGen({ personaId: p.id, incoming: lastThem.text, text: x.text, category: x.category, mode: 'sim' }); const c = responseCard(x, g, ui, { incoming: lastThem.text, noBranch: true, sim: true }); c.append(h('button.btn.sm.pri', { onclick: () => { input.value = x.text; input.focus(); clear(sugg); } }, t('use'))); return c; }));
    } catch (e) { clear(sugg).append(errBox(e)); }
  }
  const mic = voiceAvailable() ? h('button.ib.mic', { title: t('speak'), onclick: async () => { try { const s = await listen(p.language === 'en' ? 'en' : 'tr', t('speak')); if (s) { input.value = (input.value ? input.value + ' ' : '') + s; input.focus(); } } catch { toast(t('voice_unavailable'), 'warn'); } } }, '🎙') : null;

  box.append(
    h('div.panel-h', h('b', sim.title || t('session')),
      h('span.grow'),
      h('button.ib', { title: t('restart'), onclick: async () => { if (await confirmBox(t('restart'), t('restart_q'))) { sim.turns = []; sim.summary = ''; sim.summaryUpTo = 0; sim.ended = false; persist('sims'); drawChat(box, p, sim, ui); if (sim.themStarts) reply(); } } }, '↺'),
      h('button.ib', { title: t('delete'), onclick: async () => { if (await confirmBox(t('delete'), t('delete_sim_q'), true)) { app.sims = app.sims.filter((x) => x.id !== sim.id); persist('sims'); ui.params.sim = null; ui.refresh(); } } }, '✕')),
    log, sugg,
    h('div.composer', h('button.ib', { title: t('suggest'), onclick: suggest }, '✦'), mic, input, h('button.btn.pri', { onclick: () => send() }, '➤')));
  drawLog();
  if (!sim.turns.length && sim.themStarts) reply();
}

export function coachView(c) {
  return h('div.coach',
    c.quote ? h('q.ev', c.quote) : null,
    h('div.cv', h('b', '✓ '), c.verdict),
    c.strengths?.length ? h('div.small', h('b', '+ '), c.strengths.join(' · ')) : null,
    c.risks?.length ? h('div.small.risk', h('b', '− '), c.risks.join(' · ')) : null,
    (c.better || []).map((b) => h('div.better', '→ ', b.text, h('small.muted', ' — ' + b.why))),
    c.improv_tip ? h('div.small.tip', '◇ ', c.improv_tip) : null);
}
