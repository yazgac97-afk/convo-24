// Persistent personas: communication model (observed vs hypothesis), learning engine, memory, history.
import { h, clear, toast, modal, confirmBox, promptBox, readFile, imageToJpeg, fmtDate, dayKey, spinner, seg } from '../util.js';
import { t } from '../i18n.js';
import { countNew, app, TRAITS, newPersona, persona, setActive, activePersona, deletePersona, setTrait, persist, messages, addMessages, deleteMessage, deleteImport, memoriesOf, addMemory, deleteMemory } from '../state.js';
import { parseAny, senders, stampUndated, pdfText } from '../parse.js';
import { learnPersona, ocrScreenshots } from '../ai/agents.js';
import { errBox, badge } from './common.js';
import { uid } from '../util.js';

const S = { tab: 'profile', histQ: '' };

export async function render(main, ui) {
  if (ui.params.new) { ui.params.new = undefined; const name = await promptBox(t('new_persona'), t('name')); if (name?.trim()) { const p = newPersona(name.trim()); setActive(p.id); ui.params.id = p.id; S.tab = 'learn'; ui.refresh(); return; } }
  if (ui.params.tab) { S.tab = ui.params.tab; ui.params.tab = undefined; }
  const cur = persona(ui.params.id) || activePersona();
  const list = h('section.panel.list-panel',
    h('div.panel-h', t('nav_personas'), h('button.btn.sm', { onclick: async () => { const name = await promptBox(t('new_persona'), t('name')); if (name?.trim()) { const p = newPersona(name.trim()); setActive(p.id); ui.params.id = p.id; S.tab = 'learn'; ui.refresh(); } } }, '+ ' + t('new'))),
    h('div.plist', app.personas.length ? app.personas.map((p) => h('a.pitem' + (cur && p.id === cur.id ? '.on' : ''), { onclick: () => { setActive(p.id); ui.params.id = p.id; ui.refresh(); } },
      h('div.av', p.name.slice(0, 1).toUpperCase()),
      h('div', h('b', p.name), h('small.muted', `${Object.values(p.traits).filter(Boolean).length}/16 · ${memoriesOf(p.id).length} ${t('memories_s')}`)))) : h('p.muted.pad', t('no_personas_yet'))));
  const detail = h('section.panel.detail-panel');
  main.append(h('h1.title', t('nav_personas')), h('div.split.list-detail', list, detail));
  if (cur) await drawDetail(detail, cur, ui);
  else detail.append(h('div.empty', h('p', t('personas_intro')), h('button.btn.pri', { onclick: () => list.querySelector('.panel-h button').click() }, '+ ' + t('new_persona'))));
}

async function drawDetail(box, p, ui) {
  clear(box);
  const tabs = ['profile', 'learn', 'memory', 'history', 'edit'];
  const body = h('div.panel-b');
  box.append(h('div.panel-h', h('b', p.name), p.relation ? h('small.muted', ' · ' + p.relation) : null),
    h('div.tabs', seg(tabs.map((k) => ({ value: k, label: t('ptab_' + k) })), S.tab, (v) => { S.tab = v; drawDetail(box, p, ui); })), body);
  if (S.tab === 'profile') profileTab(body, p, ui);
  else if (S.tab === 'learn') learnTab(body, p, ui, () => drawDetail(box, p, ui));
  else if (S.tab === 'memory') memoryTab(body, p);
  else if (S.tab === 'history') await historyTab(body, p);
  else editTab(body, p, ui);
}

function profileTab(body, p, ui) {
  const n = Object.values(p.traits).filter(Boolean).length;
  body.append(
    h('p.small.muted', t('profile_intro')),
    h('div.legend', badge('observed'), ' ', t('observed_d'), '  ', badge('hypothesis'), ' ', t('hypothesis_d')),
    p.summary ? h('div.note', h('b', t('summary') + ': '), p.summary) : null,
    p.summaryStale ? h('div.note.warn', t('summary_stale')) : null,
    n === 0 ? h('div.empty.small', h('p', t('profile_empty')), h('button.btn.pri', { onclick: () => { S.tab = 'learn'; ui.refresh(); } }, t('ptab_learn'))) : null,
    diffBox(p),
    n ? h('div.traits', TRAITS.filter((k) => p.traits[k]).sort((a, b) => rankTrait(p.traits[b]) - rankTrait(p.traits[a])).map((k) => traitRow(p, k, ui))) : null,
    TRAITS.some((k) => !p.traits[k]) ? h('details.unknown', h('summary', t('not_enough_data') + ` (${TRAITS.filter((k) => !p.traits[k]).length})`), h('div.traits', TRAITS.filter((k) => !p.traits[k]).map((k) => traitRow(p, k, ui)))) : null,
    h('div.row', h('button.btn', { onclick: () => ui.go('simulate') }, '◌ ' + t('simulate_with')), h('button.btn', { onclick: () => ui.go('respond') }, '↩ ' + t('nav_respond'))));
}

const rankTrait = (tr) => (tr.manual ? 4 : 0) + (tr.kind === 'observed' ? 2 : 0) + ({ high: 2, medium: 1 }[tr.confidence] || 0);

function diffBox(p) {
  const d = p.lastDiff;
  if (!d || Date.now() - d.at > 7 * 864e5 || !(d.added.length + d.updated.length + d.conflicts.length + d.memories.length)) return null;
  return h('details.diff', h('summary', t('what_changed_learn')),
    d.added.length ? h('div.small', h('b', '+ ' + t('diff_added') + ': '), d.added.map((x) => t('trait_' + x.k)).join(', ')) : null,
    d.updated.length ? h('div.small', h('b', '↻ ' + t('diff_updated') + ': '), d.updated.map((x) => t('trait_' + x.k)).join(', ')) : null,
    d.conflicts.length ? h('div.small.risk', h('b', '⚠ ' + t('diff_conflicts') + ': '), d.conflicts.map((x) => `${t('trait_' + x.k)} (“${x.from}” → “${x.v}”)`).join(' · ')) : null,
    d.memories.length ? h('div.small', h('b', '+ ' + t('ptab_memory') + ': '), d.memories.join(' · ')) : null);
}

function traitRow(p, k, ui) {
  const tr = p.traits[k];
  const src = tr ? (tr.manual ? h('span.badge.dim', t('my_note')) : badge(tr.kind)) : null;
  const refs = tr?.evidenceRefs?.length ? tr.evidenceRefs : (tr?.evidence || []).map((q) => ({ q }));
  const row = h('div.trait' + (tr ? '' : '.empty'),
    h('div.tk', t('trait_' + k)),
    h('div.tv', tr ? [src, tr.confidence && !tr.manual ? h('span.badge.dim', t('conf_' + tr.confidence)) : null, h('div', tr.value),
      refs.length ? h('div.evs', refs.map((e) => h('q.ev' + (e.id ? '.link' : ''), { title: e.ts ? fmtDate(e.ts) : '', onclick: () => { if (e.id && ui) { S.tab = 'history'; S.focusMsg = e.id; ui.refresh(); } } }, e.q, e.ts ? h('small.muted', ' · ' + fmtDate(e.ts, false)) : null))) : (!tr.manual ? h('div.small.muted', t('no_evidence')) : null)] : h('span.muted', '—')),
    h('div.ta', h('button.ib', { title: t('edit'), 'aria-label': t('edit'), onclick: () => editTrait(p, k, row, ui) }, '✎'),
      tr ? h('button.ib', { title: t('delete'), 'aria-label': t('delete'), onclick: () => { p.traits[k] = null; persist('personas'); row.replaceWith(traitRow(p, k, ui)); } }, '✕') : null));
  return row;
}

async function editTrait(p, k, row, ui) {
  const tr = p.traits[k] || {};
  const val = h('textarea.inp', { rows: 3 }); val.value = tr.value || '';
  const kind = h('select.inp', ['observed', 'hypothesis'].map((x) => h('option', { value: x, selected: (tr.kind || 'observed') === x }, t(x))));
  const ok = await modal(t('trait_' + k), h('div.form', val, h('label.fld', h('span', t('kind')), kind), h('p.small.muted', t('manual_trait_note'))),
    [{ label: t('cancel'), value: false }, { label: t('save'), value: true, primary: true }]);
  if (!ok) return;
  if (!val.value.trim()) p.traits[k] = null;
  else setTrait(p, k, { value: val.value.trim(), kind: kind.value, confidence: 'high', evidence: tr.evidence || [], manual: true });
  persist('personas');
  row.replaceWith(traitRow(p, k, ui));
}

// ---------------- learning engine ----------------
function learnTab(body, p, ui, redraw) {
  const consent = h('input', { type: 'checkbox', checked: !!p.consent, onchange: (e) => { p.consent = e.target.checked; persist('personas'); } });
  const stage = h('div.import-stage');
  const fileTxt = h('input', { type: 'file', accept: '.txt,.json,text/plain,application/json', multiple: true, hidden: true, onchange: async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    let text = ''; for (const f of files) text += (await readFile(f)) + '\n';
    preview(stage, p, text, files.map((f) => f.name).join(', '), redraw);
  } });
  const filePdf = h('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    clear(stage).append(spinner(t('reading_pdf')));
    try { preview(stage, p, await pdfText(await readFile(f, 'buffer')), f.name, redraw); } catch (err) { clear(stage).append(errBox(err)); }
  } });
  const fileImg = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async (e) => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
    screenshots(stage, p, files, redraw);
  } });
  const guard = (fn) => () => { if (!p.consent) { toast(t('consent_needed'), 'warn'); consent.parentElement.classList.add('flash'); setTimeout(() => consent.parentElement.classList.remove('flash'), 900); return; } fn(); };
  const msgsCountEl = h('span', '…');
  messages(p.id).then((m) => { const fresh = m.filter((x) => !x.learnedAt).length; msgsCountEl.textContent = t('msg_counts', { n: m.length, f: fresh }); });

  body.append(
    h('p.small.muted', t('learn_intro')),
    h('label.switch.consent', consent, h('span', t('consent_label'))),
    h('div.src-grid',
      h('button.src', { onclick: guard(() => pasteBox(stage, p, redraw)) }, h('i', '⎘'), h('b', t('src_paste')), h('small', t('src_paste_d'))),
      h('button.src', { onclick: guard(() => fileTxt.click()) }, h('i', '▤'), h('b', t('src_txt')), h('small', t('src_txt_d'))),
      h('button.src', { onclick: guard(() => filePdf.click()) }, h('i', '▥'), h('b', 'PDF'), h('small', t('src_pdf_d'))),
      h('button.src', { onclick: guard(() => fileImg.click()) }, h('i', '▣'), h('b', t('src_shots')), h('small', t('src_shots_d'))),
      h('button.src', { onclick: guard(() => manualBox(stage, p, redraw)) }, h('i', '✎'), h('b', t('src_manual')), h('small', t('src_manual_d'))),
      h('button.src', { onclick: () => observationBox(stage, p, redraw) }, h('i', '◉'), h('b', t('src_obs')), h('small', t('src_obs_d')))),
    fileTxt, filePdf, fileImg, stage,
    h('div.learnbar', h('div', h('b', t('learning')), ' ', msgsCountEl, p.lastLearnedAt ? h('small.muted', ' · ' + t('last_learned') + ' ' + fmtDate(p.lastLearnedAt)) : null),
      h('button.btn.pri', { onclick: (e) => runLearn(e.target, p, stage, redraw) }, '⟳ ' + t('learn_now'))),
    importsList(p, redraw));
  if (ui.sharedImages?.length) {
    const files = ui.sharedImages;
    const go = () => { ui.sharedImages = null; screenshots(stage, p, files, redraw); };
    if (p.consent) go();
    else clear(stage).append(h('div.box', h('p', t('shared_images', { n: files.length })), h('p.small.muted', t('consent_needed')),
      h('button.btn.pri', { onclick: () => { p.consent = true; consent.checked = true; persist('personas'); go(); } }, t('consent_and_read'))));
  }
}

function importsList(p, redraw) {
  const im = p.imports || [];
  if (!im.length) return null;
  return h('div.imports', h('div.lbl', t('imports')), im.slice().reverse().map((x) => h('div.imp',
    h('span', `${fmtDate(x.at)} · ${t('src_' + x.kind) !== 'src_' + x.kind ? t('src_' + x.kind) : x.kind} · ${x.n} ${t('msgs_s')}`, x.name ? h('small.muted', ' · ' + x.name) : null),
    h('button.ib', { title: t('delete'), onclick: async () => { if (await confirmBox(t('delete_import'), t('delete_import_q'), true)) { const r = await deleteImport(p.id, x.id); toast(t('import_deleted', r)); redraw(); } } }, '✕'))));
}

async function runLearn(btn, p, stage, redraw) {
  btn.disabled = true;
  const ctrl = new AbortController();
  clear(stage).append(spinner(t('learning_run')), h('button.btn.sm', { onclick: () => ctrl.abort() }, t('cancel')));
  try {
    const r = await learnPersona(p, (i, n) => { const s = stage.querySelector('.spin'); if (s) s.lastChild.textContent = `${t('learning_run')} ${i}/${n}`; }, ctrl.signal);
    toast(r.batches ? t('learn_done', r) : t('learn_nothing'));
    window.__ui ? window.__ui.refresh() : redraw();
  } catch (e) { clear(stage).append(errBox(e)); btn.disabled = false; }
}

function pasteBox(stage, p, redraw) {
  const ta = h('textarea.inp.big', { rows: 8, placeholder: t('paste_ph') });
  const unl = h('select.inp.sm', ['continue', 'them', 'me', 'alternate'].map((x) => h('option', { value: x }, t('unl_' + x))));
  clear(stage).append(h('div.box', h('div.lbl', t('src_paste')), ta, h('div.row', h('label.fld', h('span', t('unlabeled_lines')), unl),
    h('button.btn.pri', { onclick: () => { if (ta.value.trim()) preview(stage, p, ta.value, t('src_paste'), redraw, unl.value, 'paste'); } }, t('parse')))));
  ta.focus();
}

function manualBox(stage, p, redraw) {
  const ta = h('textarea.inp.big', { rows: 8, placeholder: t('manual_ph') });
  clear(stage).append(h('div.box', h('div.lbl', t('src_manual')), h('p.small.muted', t('manual_help')), ta,
    h('button.btn.pri', { onclick: () => { if (ta.value.trim()) preview(stage, p, ta.value, t('src_manual'), redraw, 'continue', 'manual'); } }, t('parse'))));
}

function observationBox(stage, p, redraw) {
  const ta = h('textarea.inp', { rows: 4, placeholder: t('obs_ph') });
  const kind = h('select.inp.sm', ['observation', 'fact', 'topic', 'joke', 'preference', 'boundary'].map((x) => h('option', { value: x }, t('mk_' + x))));
  clear(stage).append(h('div.box', h('div.lbl', t('src_obs')), ta, h('div.row', kind,
    h('button.btn.pri', { onclick: () => { if (addMemory(p.id, ta.value, kind.value, 'observed', t('my_observation'))) { toast(t('memory_added')); ta.value = ''; } } }, t('add')))));
}

/** Parse + sender mapping + import. */
function preview(stage, p, text, name, redraw, unlabeled = 'continue', kind = 'txt') {
  const { format, messages: msgs } = parseAny(text, unlabeled);
  clear(stage);
  if (!msgs.length) { stage.append(h('div.err', t('parse_none'))); return; }
  const snd = senders(msgs);
  const guess = (s) => {
    const l = s.toLocaleLowerCase('tr');
    if (['me', 'ben', 'you', 'sen'].includes(l) || (p.myName && l === p.myName.toLocaleLowerCase('tr'))) return 'me';
    if (l === 'them' || (p.theirNames || [p.name]).some((n) => n && (l === n.toLocaleLowerCase('tr') || l.startsWith(n.toLocaleLowerCase('tr'))))) return 'them';
    return snd.length === 2 ? (snd[0][0] === s ? 'them' : 'me') : 'other';
  };
  const map = Object.fromEntries(snd.map(([s]) => [s, guess(s)]));
  const dated = msgs.filter((m) => m.ts);
  const range = dated.length ? `${fmtDate(dated[0].ts, false)} → ${fmtDate(dated[dated.length - 1].ts, false)}` : t('undated');
  const sample = h('div.chatprev');
  const drawSample = () => clear(sample).append(msgs.slice(-12).map((m) => h('div.bub.' + (map[m.sender] === 'me' ? 'me' : map[m.sender] === 'them' ? 'them' : 'oth'), h('small', m.sender), m.text)));
  drawSample();
  const tbl = h('div');
  const drawMap = () => clear(tbl).append(h('table.map', h('tr', h('th', t('sender')), h('th', '#'), h('th', t('is'))),
    snd.slice(0, 12).map(([s, c]) => h('tr', h('td', s), h('td', c), h('td', h('select.inp.sm', { onchange: (e) => { map[s] = e.target.value; drawSample(); } },
      ['me', 'them', 'other'].map((x) => h('option', { value: x, selected: map[s] === x }, t('who_' + x)))))))));
  drawMap();
  const newInfo = h('span.small');
  countNew(p.id, stampUndated(msgs.map((m) => ({ ...m, sender: map[m.sender] || m.sender })), Date.now())).then((n) => { newInfo.textContent = t('new_vs_dup', { n, d: msgs.length - n }); });
  const unsure = msgs.filter((m) => !m.ts && format === 'labeled' && !/^(me|ben|them)$/i.test(m.sender) && !map[m.sender]).length;
  stage.append(h('div.box',
    h('div.lbl', t('preview')), h('p.small', `${t('format')}: ${t('fmt_' + format)} · ${msgs.length} ${t('msgs_s')} · ${range} · `, newInfo),
    snd.length > 2 ? h('p.small.risk', t('group_chat_note')) : null,
    unsure ? h('p.small.risk', t('unsure_lines', { n: unsure })) : null,
    tbl,
    h('button.ib', { onclick: () => { for (const k of Object.keys(map)) map[k] = map[k] === 'me' ? 'them' : map[k] === 'them' ? 'me' : map[k]; drawMap(); drawSample(); } }, '⇄ ' + t('swap_me_them')),
    sample,
    h('div.row', h('button.btn', { onclick: () => clear(stage) }, t('cancel')),
      h('button.btn.pri', { onclick: async () => {
        const importId = uid('imp_');
        const meName = Object.keys(map).find((s) => map[s] === 'me');
        if (meName && !p.myName && !['me', 'ben'].includes(meName.toLowerCase())) p.myName = meName;
        for (const s of Object.keys(map)) if (map[s] === 'them' && !(p.theirNames || []).includes(s) && s !== 'them') (p.theirNames ||= []).push(s);
        const list = stampUndated(msgs.map((m) => ({ ts: m.ts, sender: map[m.sender] === 'other' ? m.sender : map[m.sender], text: m.text, source: format, importId, seq: m.seq })));
        const n = await addMessages(p.id, list);
        (p.imports ||= []).push({ id: importId, at: Date.now(), kind, name, n, format });
        persist('personas');
        toast(t('imported_n', { n }));
        redraw();
      } }, t('import_n', { n: msgs.length })))));
}

async function screenshots(stage, p, files, redraw) {
  const prov = app.settings.routing.deep.provider;
  if (prov !== 'local') {
    const ok = await modal(t('ocr_send_title'), t('ocr_send_q', { n: files.length, p: prov }), [{ label: t('cancel'), value: false }, { label: t('send_images'), value: true, primary: true }]);
    if (!ok) { clear(stage); return; }
  }
  clear(stage).append(spinner(t('ocr_run', { n: files.length })));
  try {
    files.sort((a, b) => (a.lastModified - b.lastModified) || a.name.localeCompare(b.name));
    const imgs = []; for (const f of files) imgs.push(await imageToJpeg(f));
    const thumbs = h('div.thumbs', imgs.map((i) => h('img', { src: i.preview })));
    const out = [];
    for (let i = 0; i < imgs.length; i += 4) out.push(...await ocrScreenshots(imgs.slice(i, i + 4)));
    const msgs = out.filter((m) => m.text);
    if (!msgs.length) { clear(stage).append(h('div.err', t('ocr_none'))); return; }
    const sideMap = { right: 'me', left: 'them' };
    const rows = h('div.ocr-rows');
    const draw = () => clear(rows).append(msgs.map((m, i) => h('div.ocr-row',
      h('select.inp.sm', { onchange: (e) => { m.who = e.target.value; } }, ['me', 'them'].map((x) => h('option', { value: x, selected: (m.who || sideMap[m.side] || 'them') === x }, t('who_' + x)))),
      h('textarea.inp', { rows: 2, oninput: (e) => { m.text = e.target.value; } }, m.text),
      h('button.ib', { onclick: () => { msgs.splice(i, 1); draw(); } }, '✕'))));
    draw();
    clear(stage).append(h('div.box', h('div.lbl', t('ocr_review')), thumbs, h('p.small.muted', t('ocr_help')), rows,
      h('div.row', h('button.btn', { onclick: () => clear(stage) }, t('cancel')),
        h('button.btn.pri', { onclick: async () => {
          const importId = uid('imp_');
          const list = stampUndated(msgs.map((m, i) => ({ ts: null, sender: m.who || sideMap[m.side] || 'them', text: m.text, time: m.time, source: 'screenshot', importId, seq: i })));
          const n = await addMessages(p.id, list);
          (p.imports ||= []).push({ id: importId, at: Date.now(), kind: 'shots', name: files.length + ' img', n, format: 'ocr' });
          persist('personas'); toast(t('imported_n', { n })); redraw();
        } }, t('import_n', { n: msgs.length })))));
  } catch (e) { clear(stage).append(errBox(e)); }
}

// ---------------- memory ----------------
function memoryTab(body, p) {
  const list = h('div.mems');
  const draw = () => {
    const mems = memoriesOf(p.id).sort((a, b) => b.createdAt - a.createdAt);
    clear(list).append(mems.length ? mems.map((m) => h('div.mem',
      h('div', badge(m.origin), h('span.tag.dim', t('mk_' + m.kind) !== 'mk_' + m.kind ? t('mk_' + m.kind) : m.kind), ' ', m.text, m.evidence ? h('q.ev', m.evidence) : null),
      h('button.ib', { title: t('delete'), onclick: () => { deleteMemory(m.id); draw(); } }, '✕'))) : h('p.muted.pad', t('memory_empty')));
  };
  const inp = h('input.inp', { placeholder: t('add_memory_ph') });
  const kind = h('select.inp.sm', ['fact', 'topic', 'joke', 'preference', 'boundary', 'observation'].map((x) => h('option', { value: x }, t('mk_' + x))));
  body.append(h('p.small.muted', t('memory_intro')),
    h('div.row', inp, kind, h('button.btn', { onclick: () => { if (addMemory(p.id, inp.value, kind.value, 'observed', t('my_observation'))) { inp.value = ''; draw(); } } }, t('add'))),
    list);
  draw();
}

// ---------------- history ----------------
async function historyTab(body, p) {
  const all = await messages(p.id);
  const q = h('input.inp', { placeholder: t('search'), value: S.histQ });
  const list = h('div.hist');
  const draw = () => {
    const needle = S.histQ.toLocaleLowerCase('tr');
    const shown = needle ? all.filter((m) => m.text.toLocaleLowerCase('tr').includes(needle)) : S.focusMsg ? all : all.slice(-400);
    clear(list);
    if (!shown.length) { list.append(h('p.muted.pad', t('history_empty'))); return; }
    let lastDay = null;
    for (const m of shown) {
      const dk = dayKey(m.ts);
      if (dk !== lastDay) { list.append(h('div.day', fmtDate(m.ts, false))); lastDay = dk; }
      list.append(h('div.bub.' + (m.sender === 'me' ? 'me' : m.sender === 'them' ? 'them' : 'oth') + (S.focusMsg === m.id ? '.hl' : ''), { 'data-id': m.id },
        h('small', (m.sender === 'me' ? t('me') : m.sender === 'them' ? p.name : m.sender) + ' · ' + fmtDate(m.ts).slice(11)),
        m.text,
        h('button.x', { title: t('delete'), onclick: async () => { await deleteMessage(p.id, m.id); const i = all.indexOf(m); if (i >= 0) all.splice(i, 1); draw(); } }, '✕')));
    }
    const f = S.focusMsg && list.querySelector(`[data-id="${S.focusMsg}"]`);
    if (f) { setTimeout(() => f.scrollIntoView({ block: 'center' }), 50); S.focusMsg = null; } else list.scrollTop = list.scrollHeight;
  };
  q.addEventListener('input', () => { S.histQ = q.value; draw(); });
  body.append(h('div.row', q, h('small.muted', `${all.length} ${t('msgs_s')}`)), list);
  draw();
}

// ---------------- edit ----------------
function editTab(body, p, ui) {
  const f = (key, label, ph = '') => { const i = h('input.inp', { value: p[key] || '', placeholder: ph, oninput: (e) => { p[key] = e.target.value; persist('personas'); } }); return h('label.fld', h('span', label), i); };
  const names = h('input.inp', { value: (p.theirNames || []).join(', '), oninput: (e) => { p.theirNames = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); persist('personas'); } });
  const notes = h('textarea.inp', { rows: 4, oninput: (e) => { p.notes = e.target.value; persist('personas'); } }); notes.value = p.notes || '';
  const lang = h('select.inp', { onchange: (e) => { p.language = e.target.value; persist('personas'); } }, ['tr', 'en', 'mixed'].map((l) => h('option', { value: l, selected: p.language === l }, t('lang_' + l))));
  body.append(h('div.form',
    f('name', t('name')), f('relation', t('relation'), t('relation_ph')),
    h('label.fld', h('span', t('their_names')), names),
    f('myName', t('my_name_in_chats'), t('my_name_ph')),
    h('label.fld', h('span', t('usual_lang')), lang),
    h('label.fld', h('span', t('notes')), notes),
    p.history?.length ? h('details', h('summary', t('trait_history') + ` (${p.history.length})`), h('ul.small', p.history.slice(-30).reverse().map((x) => h('li', `${fmtDate(x.at)} · ${t('trait_' + x.key)}: “${x.from}” → “${x.to}”`)))) : null,
    h('div.row', h('button.btn.danger', { onclick: async () => { if (await confirmBox(t('delete_persona'), t('delete_persona_q', { n: p.name }), true)) { await deletePersona(p.id); ui.params.id = null; ui.refresh(); } } }, t('delete_persona')))));
}
