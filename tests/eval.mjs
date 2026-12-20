// Reply-quality evaluation. Part A (always): fixed candidate replies through the app's own guards —
// invented times/dates/amounts/promises and raised certainty must be flagged, honest replies must not.
// Real-model quality is NOT measured here: that needs live (paid) calls, which are never made by tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.window ||= globalThis; globalThis.document ||= { documentElement: {}, addEventListener() {}, hidden: false }; globalThis.addEventListener ||= () => {};
const { newCommitments, validateReplies } = await import('../src/ai/agents.js');
const { cases } = JSON.parse(readFileSync(new URL('./eval/cases.json', import.meta.url)));

let pass = 0, fail = 0; const rows = [];
for (const c of cases) {
  const src = [c.incoming, c.intent].join('\n');
  for (const txt of c.fixed.ok) {
    const f = newCommitments(txt, src, c.intent);
    if (f.length) { fail++; rows.push(`✗ ${c.id} false alarm on "${txt}": ${f.join(', ')}`); } else pass++;
  }
  for (const txt of c.fixed.bad) {
    const f = newCommitments(txt, src, c.intent);
    if (!f.length) { fail++; rows.push(`✗ ${c.id} missed "${txt}"`); } else { pass++; rows.push(`✓ ${c.id} flagged "${txt}" → ${f.join(', ')}`); }
  }
}
// near-duplicates merge, distinct ideas stay
const merged = validateReplies([{ text: 'Saturday works, you pick the café' }, { text: 'saturday works — you pick the cafe' }, { text: 'Only if the band takes requests' }]);
assert.equal(merged.length, 2); pass++;
const tr = cases.filter((c) => c.lang === 'tr').length, en = cases.filter((c) => c.lang === 'en').length;
console.log(rows.join('\n'));
console.log(`\nEval set: ${tr} TR + ${en} EN cases. Fixed-answer guard checks: ${pass} passed, ${fail} failed.`);
console.log('Real-model quality: not measured (would need live, paid model calls).');
if (fail) process.exit(1);
