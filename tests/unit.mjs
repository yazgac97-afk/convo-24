// Unit tests that run in plain Node (also in CI before the APK is built).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

globalThis.window ||= globalThis; // @capacitor/core expects a window
globalThis.document ||= { documentElement: {}, addEventListener() {}, hidden: false };
globalThis.addEventListener ||= () => {};

const { parseWhatsApp, parseJSONExport, parseLabeled, parseAny, Anonymizer, senders, stampUndated } = await import('../src/parse.js');
const { BM25, retrieveMessages, similarity, tokens } = await import('../src/retrieval.js');
const { extractJSON } = await import('../src/ai/providers.js');
const { DICT } = await import('../src/i18n.js');
const { fsrs, generatorParameters, createEmptyCard, Rating } = await import('ts-fsrs');

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('✓', name); };

test('WhatsApp Android TR (dd.mm.yyyy HH:MM - Name: text) with continuation lines', () => {
  const m = parseWhatsApp('11.12.2026 20:22 - Ayşe: selam\n11.12.2026 20:23 - Eray: naber\nikinci satır\n12.12.2026 09:01 - Ayşe: <Medya dahil edilmedi>');
  assert.equal(m.length, 3);
  assert.equal(m[1].text, 'naber\nikinci satır');
  assert.equal(new Date(m[0].ts).getMonth(), 11);
  assert.equal(new Date(m[0].ts).getDate(), 11);
  assert.equal(m[2].text, '[media]');
});
test('WhatsApp Android EN (m/d/yy, h:mm PM)', () => {
  const m = parseWhatsApp('12/11/26, 8:22 PM - John: Hi\n12/13/26, 12:05 AM - Me: hey');
  assert.equal(m.length, 2);
  assert.equal(new Date(m[0].ts).getHours(), 20);
  assert.equal(new Date(m[1].ts).getHours(), 0);
  assert.equal(new Date(m[1].ts).getDate(), 13);
});
test('WhatsApp iOS ([dd.mm.yyyy HH:MM:SS] Name: text)', () => {
  const m = parseWhatsApp('‎[11.12.2026 20:22:05] Ayşe: merhaba\n[11.12.2026 20:22:40] Eray: selam');
  assert.equal(m.length, 2); assert.equal(m[0].sender, 'Ayşe'); assert.equal(new Date(m[0].ts).getSeconds(), 5);
});
test('Instagram JSON export with mojibake fix', () => {
  const j = JSON.stringify({ participants: [{ name: 'AyÅ\u009fe' }], messages: [{ sender_name: 'AyÅ\u009fe', timestamp_ms: 2000, content: 'gÃ¼zel' }, { sender_name: 'Eray', timestamp_ms: 1000, content: 'hi' }] });
  const m = parseJSONExport(j);
  assert.equal(m[0].text, 'hi'); assert.equal(m[1].sender, 'Ayşe'); assert.equal(m[1].text, 'güzel');
});
test('Telegram JSON export', () => {
  const m = parseJSONExport(JSON.stringify({ messages: [{ type: 'message', from: 'A', date: '2026-12-11T20:00:00', text: ['x', { type: 'bold', text: 'y' }] }] }));
  assert.equal(m[0].text, 'xy');
});
test('Labeled dialogue + unlabeled modes', () => {
  assert.equal(parseLabeled('Me: a\nAyşe: b\nmore').length, 2);
  const alt = parseLabeled('one\ntwo\nthree', 'alternate');
  assert.deepEqual(alt.map((x) => x.sender), ['them', 'me', 'them']);
  assert.equal(parseAny('Ben: selam\nAyşe: hey').format, 'labeled');
  assert.equal(senders(parseLabeled('A: 1\nB: 2\nA: 3'))[0][0], 'A');
  const s = stampUndated([{ ts: null }, { ts: null }], 1000); assert.deepEqual(s.map((x) => x.ts), [1000, 2000]);
});
test('Anonymizer round-trip incl. Turkish suffixes, phones, emails', () => {
  const a = new Anonymizer(['Ayşe', 'Eray']);
  const src = "Ayşe'nin numarası +90 532 123 45 67, mail ayse@ornek.com. Eray dedi ki";
  const x = a.anon(src);
  assert.ok(!x.includes('Ayşe') && !x.includes('532') && !x.includes('ornek'));
  assert.ok(x.includes("[PERSON_A]'nin"));
  assert.equal(a.deanon(x), src);
  assert.deepEqual(a.deanonDeep({ r: [x] }), { r: [src] });
});
test('BM25 retrieval + windows', () => {
  const docs = [{ text: 'we talked about jazz concerts' }, { text: 'coffee tomorrow?' }, { text: 'kahve sever misin' }, { text: 'football' }];
  assert.equal(new BM25(docs).search('jazz', 1)[0].doc, docs[0]);
  const w = retrieveMessages(docs.map((d, i) => ({ ...d, id: i })), 'kahve', 1, 1);
  assert.deepEqual(w.map((x) => x.id), [1, 2, 3]);
  assert.ok(tokens('Kahveyi SEVİYORUM').includes('seviyorum'));
  assert.ok(similarity('the same sentence here', 'the same sentence here') > 0.95);
  assert.ok(similarity('completely different', 'zebra quantum') < 0.2);
});
test('JSON extraction from fenced / chatty model output', () => {
  assert.deepEqual(extractJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJSON('Sure! Here it is: {"r":[{"t":"a } b"}]} hope it helps'), { r: [{ t: 'a } b' }] });
  assert.equal(extractJSON('no json'), null);
});
test('FSRS scheduling via ts-fsrs (preview + next)', () => {
  const F = fsrs(generatorParameters({ enable_fuzz: false }));
  const c = createEmptyCard(new Date('2026-12-11T10:00:00Z'));
  const pv = F.repeat(c, new Date('2026-12-11T10:00:00Z'));
  assert.ok(pv[Rating.Easy].card.due > pv[Rating.Again].card.due);
  const nx = F.next(c, new Date('2026-12-11T10:00:00Z'), Rating.Good);
  assert.ok(nx.card.stability > 0 && nx.card.reps === 1);
});
test('i18n: every key used in the code exists in EN and TR', () => {
  const files = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') && files.push(p); } };
  walk(new URL('../src', import.meta.url).pathname);
  const src = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  const keys = new Set([...src.matchAll(/\bt\('([a-zA-Z0-9_]+)'[,)]/g)].map((m) => m[1]));
  const fam = {
    ag_: ['memory', 'context', 'alternatives', 'wit', 'social', 'natural', 'language', 'editor'],
    an_: ['explicit', 'interpretations', 'alternatives', 'themes', 'humor', 'shared', 'continuity', 'unanswered', 'misunderstandings', 'boundaries', 'followups'],
    bt_: ['enthusiastic', 'playful', 'intellectual', 'neutral', 'unexpected', 'brief', 'misunderstanding', 'disinterest'],
    cat_: ['witty', 'intellectual', 'british', 'flirt', 'confident', 'curious', 'irony', 'direct', 'unexpected', 'philosophical', 'effortless', 'warm', 'minimal'],
    cmd_: ['intelligent', 'unpredictable', 'natural', 'different', 'british', 'istanbul', 'explain', 'teach', 'flashcard', 'simulate', 'challenge', 'derehearse'],
    conf_: ['low', 'medium', 'high'], ctype_: ['sentence', 'technique', 'framework', 'opener'],
    dq_: ['recall', 'cloze', 'alternatives', 'timed', 'explain', 'adapt', 'paraphrase', 'speak', 'continue'],
    dr_: ['mixed', 'recall', 'cloze', 'alternatives', 'timed', 'explain', 'adapt', 'paraphrase', 'speak', 'continue'],
    fmt_: ['whatsapp', 'json', 'labeled'], lang_: ['auto', 'tr', 'en', 'mixed', 'both'], diff_: ['easy', 'realistic', 'hard'], len_: ['short', 'medium', 'long', 'xl'],
    mk_: ['fact', 'topic', 'joke', 'preference', 'boundary', 'observation'], mode_: ['fast_d', 'advanced_d', 'deep_d'],
    nav_: ['home', 'respond', 'simulate', 'branches', 'train', 'personas', 'twin', 'settings'], ptab_: ['profile', 'learn', 'memory', 'history', 'edit'],
    r_: ['again', 'hard', 'good', 'easy'], sk_: ['saved', 'edited', 'rejected', 'written'], src_: ['paste', 'txt', 'shots', 'manual', 'obs'],
    st_: ['sophisticated', 'understated', 'intellectual', 'witty', 'cosmopolitan', 'confident', 'concise', 'philosophical', 'playful', 'flirtatious'],
    task_: ['quick', 'deep', 'persona', 'memo', 'quick_d', 'deep_d', 'persona_d', 'memo_d'], th_: ['dark', 'light', 'hybrid', 'oled'],
    trait_: ['style', 'vocabulary', 'interests', 'humor', 'rhythm', 'formality', 'expressiveness', 'playfulness', 'sarcasm', 'topics', 'culture', 'directness', 'boundaries', 'length', 'discussed', 'preferences'],
    unc_: ['low', 'medium', 'high'], unl_: ['continue', 'them', 'me', 'alternate'], who_: ['me', 'them', 'other'],
    cpg_: ['edit', 'explain', 'practice'], int_: ['accept', 'clarify', 'decline', 'continue'], rr_: ['too_ai', 'not_me', 'too_long', 'misread'], ctx_: ['trait', 'memory', 'message'],
    catd_: ['witty', 'intellectual', 'british', 'flirt', 'confident', 'curious', 'irony', 'direct', 'unexpected', 'philosophical', 'effortless', 'warm', 'minimal'],
  };
  for (const [p, ks] of Object.entries(fam)) for (const k of ks) keys.add(p + k);
  for (const k of ['sc_first', 'sc_cafe', 'sc_distant', 'sc_debate', 'sc_callback', 'sc_cold']) { keys.add(k); keys.add(k + '_l'); }
  ['observed', 'hypothesis'].forEach((k) => keys.add(k));
  const fams = Object.keys(fam);
  const missing = [];
  for (const k of keys) {
    if (fams.includes(k)) continue;
    for (const L of ['en', 'tr']) if (!(k in DICT[L])) missing.push(`${L}:${k}`);
  }
  assert.deepEqual(missing, []);
});

console.log(`\n${n} unit tests passed`);
