// Multi-agent orchestration. FAST = one quick call; ADVANCED = retrieval + one deep call;
// DEEP = Context → (Alternatives ‖ Wit) → (Social ‖ Naturalness ‖ Language) → Final Editor.
import { chat, chatJSON } from './providers.js';
import { SYS, CATEGORIES, LENGTHS, ULTRA_HUMAN, langRule, explainRule, personaBlock, twinBlock } from './prompts.js';
const XL = () => '\n' + explainRule(app.settings.uiLang);
import { app, messages, memoriesOf, TRAITS, persist, setTrait, addMemory } from '../state.js';
import { retrieveMessages, retrieveMemories, similarity } from '../retrieval.js';
import { Anonymizer } from '../parse.js';
import { fmtDate, estTokens } from '../util.js';
import { save as saveColl } from '../store.js';

export const BUDGET = { FAST: 2500, ADVANCED: 8000, DEEP: 20000 };

export function anonymizerFor(p) {
  if (!app.settings.anonymize || !p) return null;
  return new Anonymizer([p.name, ...(p.theirNames || []), p.myName, ...(app.settings.anonNames || [])].filter(Boolean));
}
const A = (an, s) => (an ? an.anon(s) : s);

export function fmtMsg(m, p) {
  const who = m.sender === 'me' ? 'me' : m.sender === 'them' ? 'them' : m.sender;
  return `[${m.ts ? fmtDate(m.ts) : ''}] ${who}: ${m.text}`;
}

/** Persona context for a query, trimmed to a token budget (context compression). */
export async function personaContext(p, query, budget, an, co = {}) {
  if (!p) return '(no persona selected — answer generically)';
  const ex = co.exclude || new Set(); const col = co.collect;
  const use = (kind, id, txt) => { if (col) col.push({ kind, id, text: txt }); };
  const parts = [];
  parts.push(`Name: ${p.name}${p.relation ? ` · relation: ${p.relation}` : ''} · usual language: ${p.language || 'tr'}`);
  if (p.notes) parts.push('User notes: ' + p.notes);
  const tl = TRAITS.filter((k) => p.traits[k] && !ex.has('trait:' + k)).map((k) => { use('trait', 'trait:' + k, `${k}: ${p.traits[k].value}`); return `- ${k} [${p.traits[k].kind}${p.traits[k].confidence ? ', ' + p.traits[k].confidence : ''}]: ${p.traits[k].value}`; });
  if (tl.length) parts.push('Communication model:\n' + tl.join('\n'));
  if (p.summary) parts.push('Running summary: ' + p.summary);
  const mems = memoriesOf(p.id).filter((m) => !ex.has(m.id));
  const pinned = mems.filter((m) => m.kind === 'boundary');
  const rel = retrieveMemories(mems.filter((m) => m.kind !== 'boundary'), query, budget > 5000 ? 14 : 6);
  const ml = [...pinned, ...rel].map((m) => { use('memory', m.id, m.text); return `- (${m.origin}${m.kind ? ', ' + m.kind : ''}) ${m.text}`; });
  if (ml.length) parts.push('Relevant memories:\n' + ml.join('\n'));
  let text = parts.join('\n\n');
  const msgs = (await messages(p.id)).filter((m) => !ex.has(m.id));
  if (msgs.length) {
    const left = budget - estTokens(text);
    const tailN = budget > 5000 ? 30 : 12;
    const tail = msgs.slice(-tailN);
    const tailIds = new Set(tail.map((m) => m.id));
    const hits = retrieveMessages(msgs, query, budget > 5000 ? 8 : 3).filter((m) => !tailIds.has(m.id));
    let hitText = hits.map((m) => fmtMsg(m, p)).join('\n');
    let tailText = tail.map((m) => fmtMsg(m, p)).join('\n');
    // trim oldest lines first until it fits
    while (estTokens(hitText + tailText) > left && hitText) hitText = hitText.split('\n').slice(1).join('\n');
    while (estTokens(tailText) > left && tailText.includes('\n')) tailText = tailText.split('\n').slice(1).join('\n');
    const kept = new Set([...hitText.split('\n'), ...tailText.split('\n')]);
    for (const m of [...hits, ...tail]) if (kept.has(fmtMsg(m, p))) use('message', m.id, `${m.sender === 'me' ? 'me' : 'them'}: ${m.text}`);
    if (hitText) text += '\n\nRetrieved earlier messages:\n' + hitText;
    text += '\n\nMost recent messages:\n' + tailText;
  }
  return A(an, text);
}

export function twinText() {
  const tw = app.twin; if (!tw) return '';
  const lines = [];
  if (tw.styles?.length) lines.push('Configured style: ' + tw.styles.join(', '));
  if (tw.profile) {
    const pr = tw.profile;
    lines.push('Learned profile: ' + (pr.summary || ''));
    if (pr.vocabulary?.length) lines.push('Typical words: ' + pr.vocabulary.slice(0, 15).join(', '));
    if (pr.dos?.length) lines.push('Do: ' + pr.dos.join('; '));
    if (pr.donts?.length) lines.push('Avoid: ' + pr.donts.join('; '));
  }
  if (tw.learned) lines.push(`Observed habits: ~${tw.learned.avgWords} words per message; ${tw.learned.emojiRate > 0.15 ? 'uses emojis' : 'rarely uses emojis'}; ${tw.learned.lowerRate > 0.5 ? 'often lowercase' : 'normal capitalisation'}; ${tw.learned.questionRate > 0.3 ? 'asks questions often' : 'asks few questions'}.`);
  const own = tw.samples.filter((s) => s.kind === 'written' || s.kind === 'edited').slice(0, 8).map((s) => '• ' + s.text);
  if (own.length) lines.push('The user\'s own writing (strongest evidence of their voice):\n' + own.join('\n'));
  const liked = tw.samples.filter((s) => s.kind === 'saved').slice(0, 3).map((s) => '• ' + s.text);
  if (liked.length) lines.push('AI replies the user liked (taste only, not their voice):\n' + liked.join('\n'));
  const rej = tw.samples.filter((s) => s.kind === 'rejected').slice(0, 4).map((s) => '• ' + s.text + (s.reason ? ` (reason: ${s.reason})` : ''));
  if (rej.length) lines.push('Replies the user rejected (avoid this feel):\n' + rej.join('\n'));
  return lines.join('\n');
}

function requestSpec({ categories, count, lengths, lang, ultra, extra, intent }) {
  const cats = categories.length ? categories : Object.keys(CATEGORIES);
  const it = intent ? `THE USER'S INTENT (follow it exactly, including its level of certainty): ${intent}` : 'The user gave no intent. Cover genuinely different plausible intents and name the assumed intent of each reply in "intent".';
  return `${it}
Produce ${count} replies. Spread them across these categories (cycle if count exceeds them): ${cats.map((c) => `${c} (${CATEGORIES[c]})`).join('; ')}.
Lengths to use (spread across replies): ${lengths.map((l) => LENGTHS[l]).join('; ')}.
${langRule(lang)}
${ultra ? ULTRA_HUMAN : ''}
${extra ? 'Extra instruction from the user: ' + extra : ''}
${explainRule(app.settings.uiLang)}
Every reply must be a different approach. No two replies may share an opening word. Do not add facts, times, places, prices or promises that the user did not give.`;
}

/**
 * Generate replies to an incoming message.
 * opts: { persona, incoming, thread, categories, count, lengths, lang, ultra, mode, extra, onStage(stage, status, info) }
 */
export async function generateResponses(opts) {
  const { persona: p, incoming, mode = 'ADVANCED' } = opts;
  const stage = opts.onStage || (() => {});
  const J = (o) => chatJSON({ ...o, signal: opts.signal });
  const an = anonymizerFor(p);
  const budget = BUDGET[mode];
  stage('memory', 'run');
  const used = [];
  const ctx = await personaContext(p, incoming + ' ' + (opts.thread || ''), budget, an, { exclude: opts.exclude, collect: used });
  stage('memory', 'done');
  const srcText = [incoming, opts.thread, opts.intent, opts.extra].filter(Boolean).join('\n');
  const mine = opts.intent || '';
  const twin = twinText();
  const userMsg = `${opts.thread ? 'Thread so far (oldest first):\n' + A(an, opts.thread) + '\n\n' : ''}INCOMING MESSAGE from them:\n"""${A(an, incoming)}"""\n\n${requestSpec(opts)}`;
  const maxTok = Math.min(8000, 700 + opts.count * 260);

  if (mode === 'FAST') {
    stage('alternatives', 'run');
    const r = await J({ task: 'quick', system: SYS.alternatives + '\n\n' + personaBlock(ctx) + twinBlock(twin), messages: [{ role: 'user', content: userMsg }], maxTokens: maxTok, temperature: 0.9 });
    stage('alternatives', 'done'); stage('editor', 'skip');
    return { ...finish(r, an, srcText, mine), used };
  }
  if (mode === 'ADVANCED') {
    stage('alternatives', 'run');
    const r = await J({
      task: 'deep',
      system: SYS.alternatives + '\n\n' + personaBlock(ctx) + twinBlock(twin) +
        '\n\nBefore answering, silently check each reply for robotic phrasing, clichés, forced humour, over-explaining and boundary issues, and fix them. Do not output that check.',
      messages: [{ role: 'user', content: userMsg }], maxTokens: maxTok, temperature: 0.9,
    });
    stage('alternatives', 'done');
    return { ...finish(r, an, srcText, mine), used };
  }
  // DEEP
  stage('context', 'run');
  const brief = await J({ task: 'quick', system: SYS.context + XL() + '\n\n' + personaBlock(ctx), messages: [{ role: 'user', content: userMsg }], maxTokens: 1200 });
  stage('context', 'done', brief);
  const briefText = 'SITUATION BRIEF from the Context Agent:\n' + JSON.stringify(brief);
  stage('alternatives', 'run'); stage('wit', 'run');
  const witCats = (opts.categories.length ? opts.categories : Object.keys(CATEGORIES)).filter((c) => ['witty', 'british', 'irony', 'unexpected', 'curious', 'flirt'].includes(c));
  const nWit = Math.max(2, Math.ceil(opts.count / 2));
  const [alt, wit] = await Promise.all([
    J({ task: 'deep', system: SYS.alternatives + '\n\n' + personaBlock(ctx) + twinBlock(twin), messages: [{ role: 'user', content: briefText + '\n\n' + userMsg }], maxTokens: maxTok, temperature: 0.95 })
      .finally(() => stage('alternatives', 'done')),
    J({ task: 'deep', system: SYS.wit + '\n\n' + personaBlock(ctx) + twinBlock(twin), messages: [{ role: 'user', content: briefText + '\n\n' + userMsg.replace(/Produce \d+ replies[\s\S]*?\./, `Produce ${nWit} humorous replies. Use categories: ${(witCats.length ? witCats : ['witty', 'british', 'irony']).join(', ')}.`) }], maxTokens: Math.min(5000, 600 + nWit * 260), temperature: 1 })
      .catch(() => ({ responses: [] })).finally(() => stage('wit', 'done')),
  ]);
  const cands = [...(alt.responses || []), ...(wit.responses || [])].map((r, i) => ({ i, ...r }));
  const candText = 'INCOMING: ' + A(an, incoming) + '\n\nCANDIDATES:\n' + cands.map((c) => `#${c.i} [${c.category}/${c.length}] ${c.text}`).join('\n');
  stage('social', 'run'); stage('natural', 'run'); stage('language', 'run');
  const [soc, nat, lng] = await Promise.all([
    J({ task: 'quick', system: SYS.social + XL() + '\n\n' + personaBlock(ctx), messages: [{ role: 'user', content: candText }], maxTokens: 2500 }).catch(() => ({ reviews: [] })).finally(() => stage('social', 'done')),
    J({ task: 'quick', system: SYS.natural + XL(), messages: [{ role: 'user', content: candText }], maxTokens: 2500 }).catch(() => ({ reviews: [] })).finally(() => stage('natural', 'done')),
    J({ task: 'quick', system: SYS.language + XL() + '\n' + langRule(opts.lang), messages: [{ role: 'user', content: candText }], maxTokens: 2500 }).catch(() => ({ reviews: [] })).finally(() => stage('language', 'done')),
  ]);
  stage('editor', 'run');
  let final, partial = false;
  try {
    final = await J({
      task: 'deep', system: SYS.editor + XL() + twinBlock(twin),
      messages: [{ role: 'user', content: `${briefText}\n\n${candText}\n\nSOCIAL REVIEW: ${JSON.stringify(soc)}\n\nNATURALNESS REVIEW: ${JSON.stringify(nat)}\n\nLANGUAGE REVIEW: ${JSON.stringify(lng)}\n\n${requestSpec(opts)}` }],
      maxTokens: maxTok,
    });
    stage('editor', 'done');
  } catch (e) {
    // keep the work already done: if the editor fails, show the reviewed candidates instead of nothing
    if (e?.code === 'aborted' || opts.signal?.aborted || !cands.length) throw e;
    final = { responses: cands.slice(0, opts.count) }; partial = true; stage('editor', 'skip');
  }
  const out = finish(final, an, srcText, mine);
  out.partial = partial;
  out.brief = an ? an.deanonDeep(brief) : brief;
  out.used = used;
  return out;
}
function finish(r, an, sources = '', mine = '') {
  const o0 = an ? an.deanonDeep(r) : r;
  return { responses: validateReplies(o0.responses || [], sources, mine), notes: typeof o0.notes === 'string' ? o0.notes : '' };
}

/** Code-side checks on model output: shape, near-duplicates, and added commitments. */
export function validateReplies(list, sources = '', mine = '') {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || typeof x.text !== 'string' || !x.text.trim()) continue;
    const r = {
      id: 'r_' + Math.random().toString(36).slice(2, 10),
      category: String(x.category || ''), length: String(x.length || ''), intent: String(x.intent || ''),
      text: x.text.trim(), text_alt: typeof x.text_alt === 'string' && x.text_alt.trim() ? x.text_alt.trim() : undefined,
      approach: String(x.approach || ''), why: String(x.why || ''), technique: String(x.technique || ''), risk: String(x.risk || ''),
    };
    if (out.some((o) => similarity(o.text, r.text) > 0.72)) continue; // merge near-duplicates
    const added = newCommitments(r.text, sources, mine);
    if (added.length) r.commit = added;
    out.push(r);
  }
  return out;
}

const COMMIT_RX = [
  /\b\d{1,2}[:.]\d{2}\b/g, /\bsaat\s*\d{1,2}\b/gi, /(?<![:.\d])\b\d{1,2}\s?(?:am|pm)\b/gi,
  /\b\d{1,2}\s+(?:ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık|january|february|march|april|may|june|july|august|september|october|november|december)\b/gi,
  /\b\d{1,2}(?:st|nd|rd|th)?\s+of\s+[a-z]+\b/gi,
  /(?:₺|\$|€|£)\s?\d[\d.,]*|\b\d[\d.,]*\s?(?:tl|try|lira|usd|eur|euro|dolar|dollars?|pounds?)\b/gi,
];
// promise-like words: flagged only when nothing the user or the other person wrote contains the same stem
const PROMISE = ['rezervasyon', 'ayırt', 'ödeme', 'öderim', 'ödeyeceğim', 'ısmarla', 'fatura', 'garanti', 'yarın', 'bu akşam', 'haftaya', 'bilet',
  'book', 'reserv', 'i\'ll pay', 'i will pay', 'my treat', 'invoice', 'guarantee', 'tomorrow', 'tonight', 'next week', 'ticket', 'payment'];
const UNSURE = /(emin değil|sanırım|belki|bakarız|bilmiyorum|not sure|maybe|might|perhaps|i think|unsure|not certain)/i;
const FIRM = /(kesin(likle)?|geliyorum|oradayım|tabii ki geliyorum|definitely|i'?ll be there|i'?m coming|count me in|for sure|absolutely|i will come)/i;
/** Times, dates, amounts and promises in a reply that appear nowhere in what was said — plus certainty that was raised. */
export function newCommitments(text, sources, mine = '') {
  const src = (sources || '').toLocaleLowerCase('tr');
  const low = text.toLocaleLowerCase('tr');
  const found = new Set();
  for (const rx of COMMIT_RX) for (const m of text.matchAll(rx)) {
    const v = m[0].toLocaleLowerCase('tr');
    const digits = v.replace(/\D/g, '');
    if (!src.includes(v) && !(digits && src.includes(digits))) found.add(m[0]);
  }
  for (const w of PROMISE) if (low.includes(w) && !src.includes(w)) found.add(w);
  if (UNSURE.test(mine) && !UNSURE.test(low)) { const m = low.match(FIRM); if (m) found.add(m[0]); }
  return [...found];
}

export async function analyze({ persona: p, text, depth = 'medium', lang, mode = 'ADVANCED' }) {
  const an = anonymizerFor(p);
  const ctx = await personaContext(p, text, BUDGET[mode], an);
  const depthRule = { short: 'Be brief: at most 2 items per list, one line each.', medium: 'Moderate detail: up to 4 items per list.', long: 'Detailed: up to 6 items per list with clear evidence.', xl: 'Exhaustive: cover every relevant point with evidence and nuance.' }[depth];
  const outLang = (lang || app.settings.uiLang) === 'tr' ? 'Write the analysis in Turkish.' : 'Write the analysis in English.';
  const r = await chatJSON({
    task: mode === 'FAST' ? 'quick' : 'deep', system: SYS.analysis + '\n\n' + personaBlock(ctx),
    messages: [{ role: 'user', content: `CONVERSATION / MESSAGE TO ANALYSE:\n"""${A(an, text)}"""\n\n${depthRule} ${outLang}` }],
    maxTokens: { short: 1500, medium: 3000, long: 5000, xl: 8000 }[depth],
  });
  return an ? an.deanonDeep(r) : r;
}

/** Persona learning over messages not yet learned (chunked). */
export async function learnPersona(p, onProgress = () => {}, signal) {
  const msgs = await messages(p.id);
  const fresh = msgs.filter((m) => (m.learnedAt || 0) === 0);
  if (!fresh.length) return { traits: 0, memories: 0, batches: 0 };
  const an = anonymizerFor(p);
  const batches = []; let cur = [];
  for (const m of fresh) { cur.push(m); if (estTokens(cur.map((x) => x.text).join('\n')) > 6000) { batches.push(cur); cur = []; } }
  if (cur.length) batches.push(cur);
  let nT = 0, nM = 0;
  const diff = { added: [], updated: [], conflicts: [], memories: [] };
  for (let b = 0; b < batches.length; b++) {
    onProgress(b + 1, batches.length);
    const existing = Object.fromEntries(TRAITS.filter((k) => p.traits[k]).map((k) => [k, { value: p.traits[k].value, kind: p.traits[k].kind }]));
    const material = batches[b].map((m) => fmtMsg(m, p)).join('\n');
    const r = await chatJSON({
      task: 'persona', system: SYS.learn + XL(),
      messages: [{ role: 'user', content: A(an, `PERSONA: ${p.name}\nEXISTING MODEL: ${JSON.stringify(existing)}\nEXISTING SUMMARY: ${p.summary || '(none)'}\n\nNEW MATERIAL ("me" is the user, "them" is ${p.name}):\n${material}`) }],
      maxTokens: 4000, signal,
    });
    const o = an ? an.deanonDeep(r) : r;
    // Every quote must exist in the real messages; unverifiable claims are downgraded.
    const verify = (quotes) => {
      const ok = [], ids = [];
      for (const q of (Array.isArray(quotes) ? quotes : [quotes]).filter((x) => typeof x === 'string' && x.trim())) {
        const needle = q.replace(/^["“”']|["“”']$/g, '').trim().toLocaleLowerCase('tr');
        const hit = needle.length >= 2 && msgs.find((m) => m.text.toLocaleLowerCase('tr').includes(needle));
        if (hit) { ok.push({ q: q.replace(/^["“”']|["“”']$/g, '').trim(), id: hit.id, ts: hit.ts }); ids.push(hit.id); }
      }
      return { ok, ids };
    };
    for (const [k, v] of Object.entries(o.traits || {})) {
      if (!TRAITS.includes(k) || !v?.value) continue;
      if (p.traits[k]?.manual) continue; // never overwrite what the user set by hand
      const ev = verify(v.evidence || []);
      let kind = v.kind === 'observed' ? 'observed' : 'hypothesis';
      let conf = ['low', 'medium', 'high'].includes(v.confidence) ? v.confidence : 'low';
      if (!ev.ok.length) { kind = 'hypothesis'; conf = 'low'; }
      if (ev.ok.length === 1 && conf === 'high') conf = 'medium';
      const prev = p.traits[k];
      const entry = { value: v.value, kind, confidence: conf, evidence: ev.ok.map((x) => x.q).slice(0, 3), evidenceRefs: ev.ok.slice(0, 3), sourceMsgIds: [...new Set(ev.ids)], batchIds: batches[b].map((m) => m.id) };
      if (!prev) diff.added.push({ k, v: v.value });
      else if (prev.value !== v.value) (prev.kind === 'observed' && kind === 'observed' ? diff.conflicts : diff.updated).push({ k, from: prev.value, v: v.value });
      if (prev && prev.value === v.value && ev.ids.every((id) => (prev.sourceMsgIds || []).includes(id))) continue; // same evidence again: no extra confidence
      setTrait(p, k, entry);
      nT++;
    }
    for (const m of o.memories || []) {
      if (!m?.text) continue;
      const ev = verify(m.evidence || '');
      const origin = m.origin === 'observed' && ev.ok.length ? 'observed' : 'hypothesis';
      const mem = addMemory(p.id, m.text, m.kind || 'fact', origin, ev.ok[0]?.q || '');
      if (mem) { mem.auto = true; mem.batchIds = batches[b].map((x) => x.id); mem.sourceMsgIds = [...new Set(ev.ids)]; mem.evidenceTs = ev.ok[0]?.ts || null; nM++; diff.memories.push(m.text); }
    }
    if (o.summary) p.summary = o.summary;
    const now = Date.now(); for (const m of batches[b]) m.learnedAt = now;
  }
  p.lastLearnedAt = Date.now(); p.learnedCount = (p.learnedCount || 0) + fresh.length;
  p.lastDiff = { at: Date.now(), ...diff };
  persist('personas'); persist('memories');
  saveColl('msgs:' + p.id);
  return { traits: nT, memories: nM, batches: batches.length, diff };
}

/** Simulation turn, streamed. sim = { turns:[{role:'me'|'them', text}], scenario, summary } */
export async function simulateTurn(p, sim, onText, signal) {
  const an = anonymizerFor(p);
  const last = sim.turns.slice(-1)[0]?.text || '';
  const ctx = await personaContext(p, last, BUDGET.ADVANCED, an);
  // context compression: summarise old turns once the conversation grows
  if (sim.turns.length > 40 && (!sim.summaryUpTo || sim.turns.length - sim.summaryUpTo > 30)) {
    const old = sim.turns.slice(0, -16).map((x) => `${x.role}: ${x.text}`).join('\n');
    sim.summary = await chat({ task: 'quick', system: SYS.compress, messages: [{ role: 'user', content: A(an, old) }], maxTokens: 400 });
    sim.summaryUpTo = sim.turns.length - 16;
  }
  const recent = sim.summary ? sim.turns.slice(sim.summaryUpTo) : sim.turns;
  const msgs = [];
  if (sim.summary) msgs.push({ role: 'user', content: '(Earlier in this chat: ' + A(an, sim.summary) + ')' }, { role: 'assistant', content: '…' });
  for (const t of recent) {
    const role = t.role === 'me' ? 'user' : 'assistant';
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += '\n\n' + A(an, t.text);
    else msgs.push({ role, content: A(an, t.text) });
  }
  if (!msgs.length || msgs[0].role !== 'user') msgs.unshift({ role: 'user', content: '(The chat starts. Send the first message.)' });
  let shown = '';
  const text = await chat({
    task: 'persona', system: SYS.simulate(ctx, sim.scenario ? A(an, sim.scenario) : '', sim.difficulty), messages: msgs, maxTokens: 600, temperature: 0.95, signal,
    onText: onText ? (_, full) => { shown = an ? an.deanon(full) : full; onText(shown); } : undefined,
  });
  return an ? an.deanon(text) : text;
}

export async function branches(p, path, types, lang) {
  const an = anonymizerFor(p);
  const ctx = await personaContext(p, path.map((x) => x.text).join(' '), BUDGET.ADVANCED, an);
  const conv = path.map((x) => `${x.speaker}: ${x.text}`).join('\n');
  const r = await chatJSON({
    task: 'persona', system: SYS.branches + XL() + '\n\n' + personaBlock(ctx) + '\n' + langRule(lang),
    messages: [{ role: 'user', content: A(an, `CONVERSATION PATH:\n${conv}\n\nWrite one reply from "them" for each branch type: ${types.join(', ')}.`) }],
    maxTokens: 2500, temperature: 0.95,
  });
  return (an ? an.deanonDeep(r) : r).branches || [];
}

export async function coach(p, path, myReply) {
  const an = anonymizerFor(p);
  const ctx = await personaContext(p, myReply, BUDGET.FAST, an);
  const conv = path.map((x) => `${x.speaker}: ${x.text}`).join('\n');
  const outLang = app.settings.uiLang === 'tr' ? 'Write the feedback in Turkish; keep suggested replies in the conversation language.' : 'Write the feedback in English; keep suggested replies in the conversation language.';
  const r = await chatJSON({
    task: 'deep', system: SYS.coach + '\n\n' + personaBlock(ctx) + twinBlock(twinText()),
    messages: [{ role: 'user', content: A(an, `CONVERSATION:\n${conv}\n\nMY REPLY:\n${myReply}\n\n${outLang}`) }], maxTokens: 1500,
  });
  return an ? an.deanonDeep(r) : r;
}

export async function twinProfile() {
  const s = app.twin.samples.slice(0, 120);
  const lines = s.map((x) => x.kind === 'rejected' ? `REJECTED: ${x.text}` : x.original ? `EDITED: ${x.original} → ${x.text}` : `${x.kind.toUpperCase()}: ${x.text}`).join('\n');
  const r = await chatJSON({ task: 'deep', system: SYS.twinProfile + XL(), messages: [{ role: 'user', content: `Configured styles: ${app.twin.styles.join(', ')}\n\n${lines}` }], maxTokens: 1500 });
  app.twin.profile = r; app.twin.profileAt = Date.now(); persist('twin');
  return r;
}

export async function twinRewrite(draft, lang) {
  return chatJSON({ task: 'deep', system: SYS.twinRewrite + XL() + twinBlock(twinText()) + '\n' + langRule(lang), messages: [{ role: 'user', content: 'DRAFT:\n' + draft }], maxTokens: 1200 });
}

export async function ocrScreenshots(images) {
  const r = await chatJSON({
    task: 'deep', system: SYS.ocr,
    messages: [{ role: 'user', content: [...images.map((im) => ({ type: 'image', mime: im.mime, data: im.data })), { type: 'text', text: `Transcribe these ${images.length} screenshot(s) in order. If consecutive screenshots overlap, do not repeat the overlapping messages.` }] }],
    maxTokens: 8000,
  });
  return r.messages || [];
}

export async function grade(card, exercise, answer, extra = '') {
  const outLang = app.settings.uiLang === 'tr' ? 'Write verdict and feedback in Turkish.' : 'Write verdict and feedback in English.';
  return chatJSON({
    task: 'memo', system: SYS.grade + twinBlock(twinText()),
    messages: [{ role: 'user', content: `EXERCISE TYPE: ${exercise}\nORIGINAL LINE: ${card.front}\nTECHNIQUE: ${card.technique || '-'}\nCONTEXT/SCENARIO: ${card.scenario || '-'}\n${extra}\n\nUSER ANSWER: ${answer}\n\n${outLang}` }],
    maxTokens: 900,
  });
}

export async function makeExercise(card, kind) {
  return chatJSON({ task: 'memo', system: SYS.exercise + XL(), messages: [{ role: 'user', content: `Kind: ${kind}\nOriginal line: ${card.front}\nOriginal scenario: ${card.scenario || '-'}\nLanguage of the line: ${/[çğışöüÇĞİŞÖÜ]/.test(card.front) ? 'Turkish' : 'as the line'}` }], maxTokens: 500, temperature: 1 });
}
