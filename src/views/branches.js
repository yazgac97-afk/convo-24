// Conversation Branching Simulator: an explorable tree of plausible replies with coaching at every step.
import { h, clear, uid, toast, spinner, chips, confirmBox, modal } from '../util.js';
import { t } from '../i18n.js';
import { app, activePersona, persist, logGen } from '../state.js';
import { branches as genBranches, coach, generateResponses } from '../ai/agents.js';
import { errBox, addToCards } from './common.js';
import { coachView } from './simulate.js';
import { listen, voiceAvailable } from '../voice.js';

export const BRANCH_TYPES = ['enthusiastic', 'playful', 'intellectual', 'neutral', 'unexpected', 'brief', 'misunderstanding', 'disinterest'];
const S = { types: [...BRANCH_TYPES] };

function newTree(p, title) {
  const tr = { id: uid('t_'), personaId: p?.id || null, title, nodes: {}, root: null, cur: null, createdAt: Date.now(), updatedAt: Date.now() };
  app.trees.unshift(tr); persist('trees'); return tr;
}
function addNode(tr, parent, node) {
  const n = { id: uid('n_'), parent: parent || null, kids: [], ...node };
  tr.nodes[n.id] = n;
  if (parent) tr.nodes[parent].kids.push(n.id); else tr.root = n.id;
  tr.updatedAt = Date.now(); persist('trees');
  return n;
}
const pathTo = (tr, id) => { const out = []; let n = tr.nodes[id]; while (n) { out.unshift(n); n = tr.nodes[n.parent]; } return out; };

export async function render(main, ui) {
  const p = activePersona();
  main.append(h('h1.title', t('nav_branches'), p ? h('small', ' · ' + p.name) : null));
  let tr = app.trees.find((x) => x.id === ui.params.tree);
  if (ui.scenario?.reply) {
    const sc = ui.scenario; ui.scenario = null;
    tr = newTree(p, (sc.incoming || sc.reply).slice(0, 40));
    const root = sc.incoming ? addNode(tr, null, { speaker: 'them', text: sc.incoming }) : null;
    const mine = addNode(tr, root?.id, { speaker: 'me', text: sc.reply });
    tr.cur = mine.id; persist('trees');
    ui.params.tree = tr.id;
    setTimeout(() => simulateBranches(tr, mine, p, ui), 50);
  }
  if (!tr) tr = app.trees.find((x) => x.personaId === (p?.id || null)) || null;

  const trees = app.trees.filter((x) => x.personaId === (p?.id || null));
  const head = h('div.row.tree-head',
    h('select.inp.sm', { onchange: (e) => { ui.params.tree = e.target.value; ui.refresh(); } },
      trees.length ? trees.map((x) => h('option', { value: x.id, selected: tr && x.id === tr.id }, x.title || t('tree'))) : h('option', t('no_trees'))),
    h('button.btn.sm', { onclick: () => startTree(p, ui) }, '+ ' + t('new_tree')),
    tr ? h('button.ib', { title: t('delete'), onclick: async () => { if (await confirmBox(t('delete'), t('delete_tree_q'), true)) { app.trees = app.trees.filter((x) => x.id !== tr.id); persist('trees'); ui.params.tree = null; ui.refresh(); } } }, '✕') : null);
  main.append(head);
  if (!tr) { main.append(h('div.empty', h('p', t('branches_intro')), h('button.btn.pri', { onclick: () => startTree(p, ui) }, '⑂ ' + t('new_tree')))); return; }
  const treeBox = h('section.panel.tree-panel'), nodeBox = h('section.panel.node-panel');
  main.append(h('div.split.tree-split', treeBox, nodeBox));
  const redraw = () => { drawTree(treeBox, tr, ui, redraw); drawNode(nodeBox, tr, p, ui, redraw); };
  ui._branchRedraw = redraw;
  redraw();
}

async function startTree(p, ui) {
  const inc = h('textarea.inp', { rows: 3, placeholder: t('their_msg_ph') });
  const mine = h('textarea.inp', { rows: 2, placeholder: t('my_reply_ph') });
  const ok = await modal(t('new_tree'), h('div.form', h('label.fld', h('span', t('their_message')), inc), h('label.fld', h('span', t('my_reply_opt')), mine), h('p.small.muted', t('tree_help'))),
    [{ label: t('cancel'), value: false }, { label: t('start'), value: true, primary: true }]);
  if (!ok || (!inc.value.trim() && !mine.value.trim())) return;
  const tr = newTree(p, (inc.value || mine.value).trim().slice(0, 40));
  let cur = null;
  if (inc.value.trim()) cur = addNode(tr, null, { speaker: 'them', text: inc.value.trim() });
  if (mine.value.trim()) cur = addNode(tr, cur?.id, { speaker: 'me', text: mine.value.trim() });
  tr.cur = cur.id; persist('trees');
  ui.params.tree = tr.id; ui.refresh();
  if (cur.speaker === 'me') setTimeout(() => simulateBranches(tr, cur, p, ui), 50);
}

function drawTree(box, tr, ui, redraw) {
  // cover screen: the tree is collapsed so the 8 branches are not listed twice (tree + node panel)
  const narrow = window.innerWidth < 760;
  const n = Object.keys(tr.nodes).length;
  const ul = h('div.tree');
  if (narrow) {
    const d = h('details.tree-fold', S.treeOpen ? { open: true } : {}, h('summary.panel-h', t('tree') + ` (${n})`), ul);
    d.addEventListener('toggle', () => { S.treeOpen = d.open; });
    clear(box).append(d);
  } else clear(box).append(h('div.panel-h', t('tree')), ul);
  const walk = (id, depth) => {
    const n = tr.nodes[id]; if (!n) return;
    ul.append(h('a.tnode.' + n.speaker + (tr.cur === id ? '.on' : '') + (onPath(tr, id) ? '.path' : ''), { style: { paddingLeft: 8 + depth * 14 + 'px' }, onclick: () => { tr.cur = id; persist('trees'); redraw(); } },
      n.type ? h('span.btype.' + n.type, t('bt_' + n.type)) : h('span.who', n.speaker === 'me' ? t('me') : t('them')),
      h('span.tt', n.text)));
    for (const k of n.kids) walk(k, depth + 1);
  };
  if (tr.root) walk(tr.root, 0);
}
const onPath = (tr, id) => pathTo(tr, tr.cur).some((n) => n.id === id);

function drawNode(box, tr, p, ui, redraw) {
  clear(box);
  const n = tr.nodes[tr.cur] || tr.nodes[tr.root];
  if (!n) return;
  const path = pathTo(tr, n.id);
  box.append(h('div.panel-h', t('node')),
    h('div.crumbs', path.map((x, i) => h('a.crumb.' + x.speaker + (x.id === n.id ? '.on' : ''), { onclick: () => { tr.cur = x.id; persist('trees'); redraw(); } }, (i ? '› ' : '') + (x.type ? t('bt_' + x.type) : x.speaker === 'me' ? t('me') : t('them'))))));
  const card = h('div.ncard.' + n.speaker,
    h('div.nh', n.type ? h('span.btype.' + n.type, t('bt_' + n.type)) : null, h('b', n.speaker === 'me' ? t('me') : (p?.name || t('them')))),
    h('div.nt', n.text),
    n.signal ? h('div.small', h('b', t('signal') + ': '), n.signal) : null,
    n.tip ? h('div.small.tip', '◇ ', n.tip) : null,
    n.coach && (!n.coach.nodeId || n.coach.nodeId === n.id) && (!n.coach.forText || n.coach.forText === n.text) ? coachView(n.coach) : null);
  box.append(card);
  const kids = n.kids.map((k) => tr.nodes[k]);

  if (n.speaker === 'me') {
    box.append(h('div.lbl', t('branch_types')), chips(BRANCH_TYPES.map((b) => ({ value: b, label: t('bt_' + b) })), S.types, (v) => { S.types = v; }),
      h('div.row.btns',
        h('button.btn.pri', { onclick: () => simulateBranches(tr, n, p, ui) }, '⑂ ' + (kids.length ? t('more_branches') : t('simulate_branches'))),
        n.coach ? null : h('button.btn', { onclick: (e) => coachNode(e.target, tr, n, p, redraw) }, '✓ ' + t('coach_me')),
        h('button.ib', { onclick: () => addToCards({ front: n.text, scenario: tr.nodes[n.parent]?.text || '' }) }, '◎ ' + t('to_card'))));
  } else {
    const inp = h('textarea.inp', { rows: 2, placeholder: t('your_reply') });
    const sugg = h('div.sugg');
    const submit = async () => {
      const text = inp.value.trim(); if (!text) return;
      const m = addNode(tr, n.id, { speaker: 'me', text });
      tr.cur = m.id; persist('trees'); redraw();
      const pb = ui._branchRedraw;
      try { m.coach = { ...(await coach(p, pathTo(tr, n.id).map((x) => ({ speaker: x.speaker, text: x.text })), text)), forText: text, nodeId: m.id }; persist('trees'); } catch (e) { toast(e.message, 'err'); }
      if (ui.params.tree === tr.id || !ui.params.tree) pb?.(); // only redraw if this tree is still on screen
    };
    box.append(h('div.lbl', t('respond_independently')), inp,
      h('div.row.btns',
        h('button.btn.pri', { onclick: submit }, '➤ ' + t('reply_and_coach')),
        voiceAvailable() ? h('button.ib', { onclick: async () => { try { const s = await listen(p?.language === 'en' ? 'en' : 'tr'); if (s) inp.value = s; } catch { toast(t('voice_unavailable'), 'warn'); } } }, '🎙') : null,
        h('button.ib', { onclick: async () => {
          clear(sugg).append(spinner(t('thinking')));
          try {
            const r = await generateResponses({ persona: p, incoming: n.text, thread: pathTo(tr, n.id).slice(0, -1).map((x) => `${x.speaker}: ${x.text}`).join('\n'), categories: ['witty', 'curious', 'warm', 'confident'], count: 3, lengths: ['short', 'medium'], lang: 'auto', ultra: true, mode: 'FAST' });
            clear(sugg).append(h('p.small.muted', t('try_own_first')), r.responses.map((x) => { logGen({ personaId: p?.id, incoming: n.text, text: x.text, category: x.category, mode: 'branch' }); return h('button.sugg-item', { onclick: () => { inp.value = x.text; clear(sugg); } }, x.text); }));
          } catch (e) { clear(sugg).append(errBox(e)); }
        } }, '✦ ' + t('hint'))),
      sugg);
  }
  if (kids.length) box.append(h('div.lbl', n.speaker === 'me' ? t('their_possible') : t('your_replies')),
    h('div.kids', kids.map((k) => h('a.kid.' + k.speaker, { onclick: () => { tr.cur = k.id; persist('trees'); redraw(); } },
      k.type ? h('span.btype.' + k.type, t('bt_' + k.type)) : null, h('span', k.text)))));
}

async function coachNode(btn, tr, n, p, redraw) {
  btn.disabled = true; btn.textContent = t('coaching');
  const text = n.text;
  try { const c = await coach(p, pathTo(tr, n.parent || n.id).filter((x) => x.id !== n.id).map((x) => ({ speaker: x.speaker, text: x.text })), text); if (n.text === text) { n.coach = { ...c, forText: text, nodeId: n.id }; persist('trees'); } } catch (e) { toast(e.message, 'err'); }
  redraw();
}

async function simulateBranches(tr, n, p, ui) {
  const box = document.querySelector('.node-panel');
  const sp = spinner(t('simulating_branches')); box?.append(sp);
  try {
    const path = pathTo(tr, n.id).map((x) => ({ speaker: x.speaker, text: x.text }));
    const res = await genBranches(p, path, S.types.length ? S.types : BRANCH_TYPES, 'auto');
    for (const b of res) addNode(tr, n.id, { speaker: 'them', text: b.reply, type: BRANCH_TYPES.includes(b.type) ? b.type : 'unexpected', signal: b.signal, tip: b.tip });
    persist('trees');
  } catch (e) { sp.replaceWith(errBox(e)); return; }
  ui._branchRedraw?.();
}
