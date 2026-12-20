// Universal AI copilot, reachable from every screen. Knows the active module, persona,
// scenario, focused text and language, and can turn results into flashcards or simulations.
import { h, clear, toast, copyText, spinner } from '../util.js';
import { t } from '../i18n.js';
import { app, activePersona, addTwinSample, memoriesOf, TRAITS } from '../state.js';
import { chat } from '../ai/providers.js';
import { SYS } from '../ai/prompts.js';
import { anonymizerFor, twinText } from '../ai/agents.js';
import { errBox, addToCards } from './common.js';
import { respondState } from './respond.js';

export const COMMANDS = ['intelligent', 'unpredictable', 'natural', 'different', 'british', 'istanbul', 'explain', 'teach', 'flashcard', 'simulate', 'challenge', 'derehearse'];
const PROMPTS = {
  intelligent: 'Give me something more intelligent than this, still natural.',
  unpredictable: 'Make this less predictable.',
  natural: 'Make it more natural.',
  different: 'Give me a completely different approach.',
  british: 'Make it sound British (dry, understated).',
  istanbul: 'Make it sound like a sophisticated Istanbul native would text it (in Turkish).',
  explain: 'Explain why this works (or why it does not). Be concise and specific.',
  teach: 'Teach me how to improvise this kind of line myself: the principle, a 3-step method and two quick practice prompts.',
  derehearse: 'Remove anything that sounds rehearsed, scripted or like a pickup line; keep the meaning and the certainty exactly as they are.',
  challenge: 'Create one difficult but realistic conversation scenario for me to practise with this persona. Output only the scenario in 2-3 sentences, written as a setup (what just happened and what they texted).',
};

/** Commands grouped by what they do; the last few used float to the top. */
export const GROUPS = { edit: ['natural', 'intelligent', 'unpredictable', 'different', 'british', 'istanbul', 'derehearse'], explain: ['explain', 'teach'], practice: ['flashcard', 'simulate', 'challenge'] };

let panel = null, history = [];

function contextText(ui) {
  const p = activePersona();
  const lines = [`Module: ${ui.route}`, `UI language: ${app.settings.uiLang}`, `Processing mode: ${app.settings.mode}`];
  if (p) {
    lines.push(`Persona: ${p.name}${p.relation ? ' (' + p.relation + ')' : ''}`);
    const obs = TRAITS.filter((k) => p.traits[k]).slice(0, 8).map((k) => `${k} [${p.traits[k].kind}]: ${p.traits[k].value}`);
    if (obs.length) lines.push('Persona model: ' + obs.join(' | '));
    const mems = memoriesOf(p.id).slice(-6).map((m) => m.text);
    if (mems.length) lines.push('Some memories: ' + mems.join(' | '));
  }
  if (respondState.incoming) lines.push(`Incoming message being answered: "${respondState.incoming}"`);
  if (ui.focus?.text) lines.push(`FOCUSED TEXT (what the user is working on): "${ui.focus.text}"`);
  if (ui.focus?.meta?.category) lines.push(`Focused reply category: ${ui.focus.meta.category}`);
  const tw = twinText(); if (tw) lines.push('User style:\n' + tw.split('\n').slice(0, 6).join('\n'));
  lines.push(`Saved learning materials: ${app.cards.length} flashcards.`);
  return lines.join('\n');
}

export function openCopilot(ui) {
  if (!panel) build(ui);
  panel.classList.add('open');
  panel._sync(ui);
  setTimeout(() => panel.querySelector('textarea.cp-in')?.focus(), 80);
}

function build(ui) {
  const focus = h('textarea.inp.cp-focus', { rows: 2, placeholder: t('cp_focus_ph') });
  const out = h('div.cp-out');
  const input = h('textarea.inp.cp-in', { rows: 1, placeholder: t('cp_ask') });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input.value); } });
  const ctxLine = h('div.cp-ctx');
  const cmds = h('div.cp-cmds');
  const drawCmds = () => {
    const rec = (app.settings.cpRecent || []).filter((c) => COMMANDS.includes(c)).slice(0, 3);
    const chip = (c) => h('button.chip', { onclick: () => { app.settings.cpRecent = [c, ...(app.settings.cpRecent || []).filter((x) => x !== c)].slice(0, 5); drawCmds(); command(c); } }, t('cmd_' + c));
    clear(cmds).append(
      rec.length ? h('div.cp-grp', h('span.cp-g', t('recent')), rec.map(chip)) : null,
      Object.entries(GROUPS).map(([g, list]) => h('div.cp-grp', h('span.cp-g', t('cpg_' + g)), list.map(chip))));
  };
  drawCmds();
  panel = h('aside.copilot',
    h('div.cp-h', h('b', '✦ ' + t('copilot')), ctxLine, h('button.ib', { onclick: () => { history = []; clear(out); } }, t('clear')), h('button.ib', { onclick: () => panel.classList.remove('open') }, '✕')),
    h('div.cp-lbl', t('cp_working_on')), focus,
    cmds,
    out,
    h('div.cp-foot', input, h('button.btn.pri', { onclick: () => send(input.value) }, '➤')));
  document.body.append(panel);

  panel._sync = (u) => {
    ui = u;
    // never carry one person's copilot thread over to another
    const pid = activePersona()?.id || null;
    if (panel._pid !== undefined && panel._pid !== pid) { history = []; clear(out); }
    panel._pid = pid;
    focus.value = ui.focus?.text || respondState.incoming || '';
    const p = activePersona();
    ctxLine.textContent = `${t('nav_' + ui.route)}${p ? ' · ' + p.name : ''} · ${app.settings.mode}`;
  };

  async function command(c) {
    const f = focus.value.trim();
    if (c === 'flashcard') { if (!f) return toast(t('cp_need_focus'), 'warn'); await addToCards({ front: f, scenario: respondState.incoming || '' }); return; }
    if (c === 'simulate') { if (!f) return toast(t('cp_need_focus'), 'warn'); ui.scenario = { incoming: respondState.incoming && respondState.incoming !== f ? respondState.incoming : '', reply: f }; panel.classList.remove('open'); ui.go('branches'); return; }
    if (c === 'challenge') {
      const text = await run(PROMPTS.challenge, true, t('cmd_challenge'));
      if (text) out.append(h('button.btn.pri', { onclick: () => { ui.scenario = { challenge: text.trim() }; panel.classList.remove('open'); ui.go('simulate'); } }, '◌ ' + t('practise_this')));
      return;
    }
    if (!f && c !== 'teach') return toast(t('cp_need_focus'), 'warn');
    await run(PROMPTS[c] + (f ? `\n\nTEXT:\n"${f}"` : ''), false, t('cmd_' + c));
  }
  async function send(text) {
    if (!text.trim()) return;
    input.value = '';
    await run(text + (focus.value.trim() ? `\n\n(Focused text: "${focus.value.trim()}")` : ''));
  }
  async function run(prompt, oneShot = false, label) {
    const p = activePersona(); const pid = p?.id || null;
    const an = anonymizerFor(p);
    const A = (s) => (an ? an.anon(s) : s);
    const q = h('div.cp-q', label || prompt.split('\n\n')[0]);
    const a = h('div.cp-a');
    out.append(q, a); a.append(spinner(''));
    out.scrollTop = out.scrollHeight;
    const msgs = oneShot ? [] : history.slice(-8);
    msgs.push({ role: 'user', content: A(prompt) });
    try {
      const text = await chat({
        task: oneShot ? 'quick' : 'deep', system: SYS.copilot(A(contextText(ui)), app.settings.uiLang), messages: msgs, maxTokens: 1500,
        onText: (_, full) => { a.textContent = an ? an.deanon(full) : full; out.scrollTop = out.scrollHeight; },
      });
      const final = an ? an.deanon(text) : text;
      if ((activePersona()?.id || null) !== pid) { q.remove(); a.remove(); return null; } // late answer for another person
      if (!oneShot) history.push({ role: 'user', content: A(prompt) }, { role: 'assistant', content: text });
      renderAnswer(a, final);
      return final;
    } catch (e) { clear(a).append(errBox(e)); return null; }
  }
  function renderAnswer(a, text) {
    clear(a);
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*(?:→|->|•\s*→)\s*(.+)$/);
      if (m) {
        const opt = m[1].replace(/^["“]|["”]$/g, '');
        a.append(h('div.cp-opt', h('div', opt), h('div.rc-act',
          h('button.ib', { onclick: () => { copyText(opt); focus.value = opt; ui.setFocus({ kind: 'draft', text: opt }); } }, '⧉ ' + t('use')),
          h('button.ib', { onclick: () => { addTwinSample(opt, 'saved'); toast(t('saved')); } }, '★'),
          h('button.ib', { onclick: () => addToCards({ front: opt, scenario: respondState.incoming || '' }) }, '◎'))));
      } else if (line.trim()) a.append(h('p', line.replace(/\*\*(.+?)\*\*/g, '$1')));
    }
  }
}

export function resetCopilot() { panel?.remove(); panel = null; history = []; }
