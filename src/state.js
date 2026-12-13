// App data model on top of the encrypted store.
import * as S from './store.js';
import { uid } from './util.js';

export const TRAITS = [
  'style', 'vocabulary', 'interests', 'humor', 'rhythm', 'formality', 'expressiveness', 'playfulness',
  'sarcasm', 'topics', 'culture', 'directness', 'boundaries', 'length', 'discussed', 'preferences',
];

export const DEFAULT_SETTINGS = {
  uiLang: (typeof navigator !== 'undefined' && navigator.language?.startsWith('tr')) ? 'tr' : 'en',
  genLang: 'auto',
  theme: 'dark',
  mode: 'ADVANCED',
  anonymize: true,
  anonNames: [],
  providers: {
    anthropic: { base: 'https://api.anthropic.com', models: [] },
    openai: { base: 'https://api.openai.com/v1', models: [] },
    gemini: { base: 'https://generativelanguage.googleapis.com/v1beta', models: [] },
    local: { base: 'http://192.168.1.10:11434/v1', models: [] },
  },
  routing: {
    quick: { provider: 'anthropic', model: 'claude-haiku-5-5' },
    deep: { provider: 'anthropic', model: 'claude-opus-5-5' },
    persona: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
    memo: { provider: 'anthropic', model: 'claude-haiku-5-5' },
  },
  stream: true,
  timed: { min: 3, max: 15 },
  activePersona: null,
};

export const app = {
  settings: null, personas: null, memories: null, gens: null, cards: null, reviews: null, twin: null,
  trees: null, sims: null, usage: null,
};

export async function loadAll() {
  app.settings = await S.load('settings', DEFAULT_SETTINGS);
  // fill keys added in later versions
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) if (app.settings[k] === undefined) app.settings[k] = structuredClone(v);
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS.providers)) if (!app.settings.providers[k]) app.settings.providers[k] = structuredClone(v);
  app.personas = await S.load('personas', []);
  app.memories = await S.load('memories', []);
  app.gens = await S.load('gens', []);
  app.cards = await S.load('cards', []);
  app.reviews = await S.load('reviews', []);
  app.twin = await S.load('twin', { styles: ['understated', 'witty', 'concise'], samples: [], profile: null, learned: null });
  app.trees = await S.load('trees', []);
  app.sims = await S.load('sims', []);
  app.usage = await S.load('usage', { byDay: {}, total: { in: 0, out: 0, calls: 0 } });
}
export const persist = (name) => S.save(name, app[name]);

// ---- personas ---------------------------------------------------------------
export function newPersona(name) {
  const p = {
    id: uid('p_'), name, createdAt: Date.now(), updatedAt: Date.now(),
    language: 'tr', relation: '', notes: '', myName: '', theirNames: [name],
    traits: Object.fromEntries(TRAITS.map((k) => [k, null])),
    summary: '', lastLearnedAt: 0, learnedCount: 0, history: [],
  };
  app.personas.push(p); persist('personas');
  return p;
}
export const persona = (id) => app.personas.find((p) => p.id === id) || null;
export const activePersona = () => persona(app.settings.activePersona) || app.personas[0] || null;
export function setActive(id) { app.settings.activePersona = id; persist('settings'); }

export async function deletePersona(id) {
  app.personas = app.personas.filter((p) => p.id !== id);
  app.memories = app.memories.filter((m) => m.personaId !== id);
  app.sims = app.sims.filter((s) => s.personaId !== id);
  app.trees = app.trees.filter((s) => s.personaId !== id);
  ['personas', 'memories', 'sims', 'trees'].forEach(persist);
  await S.remove('msgs:' + id);
  if (app.settings.activePersona === id) { app.settings.activePersona = app.personas[0]?.id || null; persist('settings'); }
}

/** A trait entry: { value, kind: 'observed' | 'hypothesis', confidence: 'low'|'medium'|'high', evidence: [..], updatedAt, manual } */
export function setTrait(p, key, entry) {
  const prev = p.traits[key];
  if (prev && prev.value !== entry.value) p.history.push({ key, from: prev.value, to: entry.value, at: Date.now() });
  if (p.history.length > 300) p.history.splice(0, p.history.length - 300);
  p.traits[key] = { ...entry, updatedAt: Date.now() };
  p.updatedAt = Date.now(); persist('personas');
}

// ---- conversation messages (one encrypted collection per persona) ------------
export async function messages(pid) { return S.load('msgs:' + pid, []); }
export async function addMessages(pid, list) {
  const arr = await messages(pid);
  const seen = new Set(arr.map((m) => m.h));
  let added = 0;
  for (const m of list) {
    const hsh = hash(`${m.ts || ''}|${m.sender}|${m.text}`);
    if (seen.has(hsh)) continue;
    seen.add(hsh);
    arr.push({ id: uid('m_'), h: hsh, ...m }); added++;
  }
  arr.sort((a, b) => (a.ts || 0) - (b.ts || 0) || a.seq - b.seq);
  S.save('msgs:' + pid, arr);
  return added;
}
export async function deleteMessage(pid, id) {
  const arr = await messages(pid); const i = arr.findIndex((m) => m.id === id);
  if (i >= 0) { arr.splice(i, 1); S.save('msgs:' + pid, arr); }
}
export async function deleteImport(pid, importId) {
  const arr = (await messages(pid)).filter((m) => m.importId !== importId);
  S.save('msgs:' + pid, arr);
  const p = persona(pid); if (p) { p.imports = (p.imports || []).filter((x) => x.id !== importId); persist('personas'); }
}
function hash(s) { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(36); }

// ---- memories -----------------------------------------------------------------
export function addMemory(pid, text, kind = 'fact', origin = 'observed', evidence = '') {
  const t = text.trim(); if (!t) return null;
  if (app.memories.some((m) => m.personaId === pid && m.text.toLowerCase() === t.toLowerCase())) return null;
  const m = { id: uid('mem_'), personaId: pid, text: t, kind, origin, evidence, createdAt: Date.now() };
  app.memories.push(m); persist('memories'); return m;
}
export function deleteMemory(id) { app.memories = app.memories.filter((m) => m.id !== id); persist('memories'); }
export const memoriesOf = (pid) => app.memories.filter((m) => m.personaId === pid);

// ---- generated responses + feedback (feeds the digital twin) --------------------
export function logGen(entry) {
  const g = { id: uid('g_'), createdAt: Date.now(), status: 'new', ...entry };
  app.gens.unshift(g); if (app.gens.length > 2000) app.gens.length = 2000;
  persist('gens'); return g;
}
export function markGen(id, status, edited) {
  const g = app.gens.find((x) => x.id === id); if (!g) return;
  g.status = status; if (edited != null) g.edited = edited; g.at = Date.now();
  persist('gens');
  if (status === 'saved' || status === 'edited') addTwinSample(edited || g.text, status, g.text);
  if (status === 'rejected') addTwinSample(g.text, 'rejected');
}
export function addTwinSample(text, kind, original) {
  app.twin.samples.unshift({ text, kind, original: original && original !== text ? original : undefined, at: Date.now() });
  if (app.twin.samples.length > 600) app.twin.samples.length = 600;
  persist('twin');
}

// ---- usage -----------------------------------------------------------------
export function addUsage(task, provider, inTok, outTok) {
  const day = new Date().toISOString().slice(0, 10);
  const u = app.usage;
  u.byDay[day] ||= { in: 0, out: 0, calls: 0 };
  u.byDay[day].in += inTok; u.byDay[day].out += outTok; u.byDay[day].calls++;
  u.total.in += inTok; u.total.out += outTok; u.total.calls++;
  u.byTask ||= {}; u.byTask[task] ||= { in: 0, out: 0, calls: 0 };
  u.byTask[task].in += inTok; u.byTask[task].out += outTok; u.byTask[task].calls++;
  u.byProvider ||= {}; u.byProvider[provider] ||= { in: 0, out: 0, calls: 0 };
  u.byProvider[provider].in += inTok; u.byProvider[provider].out += outTok; u.byProvider[provider].calls++;
  persist('usage');
}
