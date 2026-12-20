// End-to-end test of every module in a real Chromium, at Galaxy Z Fold cover-screen and unfolded sizes,
// against the local provider mock (tests/mock-ai.mjs). Screenshots go to test-results/.
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import assert from 'node:assert/strict';
import { start as startMock, log as mockLog, ctl as mockCtl } from './mock-ai.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_PATH || '/home/claude/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const OUT = join(ROOT, 'test-results'); mkdirSync(OUT, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff' };

const web = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  const f = join(DIST, p);
  if (!existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f));
}).listen(4173, '127.0.0.1');
await startMock(8787);

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome' });
const errors = [];
let step = 0;
const results = [];
async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push(['✓', name]); console.log('✓', name, `(${Date.now() - t0} ms)`); }
  catch (e) { results.push(['✗', name, e.message]); console.log('✗', name, '\n   ', e.message.split('\n')[0]); await page.screenshot({ path: join(OUT, `FAIL-${++step}.png`) }).catch(() => {}); throw e; }
}

const ctx = await browser.newContext({ viewport: { width: 384, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, acceptDownloads: true });
let page = await ctx.newPage();
const hook = (p) => {
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
};
hook(page);
const shot = (n) => page.screenshot({ path: join(OUT, n + '.png') });
const go = async (r) => { await page.evaluate((x) => { location.hash = '#/' + x; }, r); await page.waitForTimeout(250); };
const btn = (text) => page.locator('button', { hasText: text }).first();
const modalOk = async (label) => { await page.locator('.modal-f button', { hasText: label }).click(); await page.waitForTimeout(150); };
const setMode = async (m) => { await page.locator('select.mode-sel').selectOption(m === 'ADV' ? 'ADVANCED' : m); await page.waitForTimeout(100); };
const setLangTop = async (l) => { const b = page.locator('button.lang-btn'); if ((await b.textContent()).trim() === l.toUpperCase()) await b.click(); await page.waitForTimeout(150); };
const personaName = async () => (await page.locator('.persona-btn .pb-name').textContent()).trim();
const waitNoSpin = (scope = page, ms = 8000) => scope.locator('.spin').first().waitFor({ state: 'detached', timeout: ms }).catch(() => {});

await page.goto('http://127.0.0.1:4173/');

await check('First run: language choice + welcome steps', async () => {
  await page.locator('.welcome button', { hasText: 'Türkçe' }).waitFor();
  await shot('00-welcome-lang');
  await page.locator('.welcome button', { hasText: 'English' }).click();
  await page.locator('.welcome h2', { hasText: 'Welcome to Convo 24' }).waitFor();
  await shot('00-welcome-steps');
  await page.locator('.welcome button', { hasText: 'Look around first' }).click();
  await page.waitForSelector('.top');
});

await check('Desk renders with onboarding checklist (cover screen)', async () => {
  await go('home');
  assert.ok(await page.locator('.checklist .chk').count() >= 5);
  assert.ok(await page.locator('nav.bottom').isVisible());
  assert.ok(!(await page.locator('nav.rail').isVisible()));
  await shot('01-desk-cover');
});

await check('Settings: store keys, point providers at the mock, test all three wire formats', async () => {
  await go('settings');
  const prov = page.locator('details.prov');
  // Anthropic (open by default)
  const a = prov.nth(0);
  await a.locator('input[type=password]').fill('sk-ant-test');
  await a.locator('input.inp.sm').fill('http://127.0.0.1:8787'); await a.locator('input.inp.sm').dispatchEvent('change');
  await a.locator('button', { hasText: 'Save key' }).click();
  await a.locator('button', { hasText: 'Test' }).click();
  await a.locator('.ok', { hasText: '✓' }).waitFor({ timeout: 8000 });
  await a.locator('button', { hasText: 'Load models' }).click();
  await a.locator('text=2 models available').waitFor({ timeout: 8000 });
  const last = mockLog.filter((x) => x.provider === 'anthropic' && x.path === '/v1/messages').pop();
  assert.equal(last.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(last.headers['anthropic-version'], '2023-06-01');
  // OpenAI
  const o = prov.nth(1); await o.locator('summary').click();
  await o.locator('input[type=password]').fill('sk-openai-test');
  await o.locator('input.inp.sm').fill('http://127.0.0.1:8787/v1'); await o.locator('input.inp.sm').dispatchEvent('change');
  await o.locator('button', { hasText: 'Save key' }).click();
  // Gemini
  const g = prov.nth(2); await g.locator('summary').click();
  await g.locator('input[type=password]').fill('gm-test');
  await g.locator('input.inp.sm').fill('http://127.0.0.1:8787/v1beta'); await g.locator('input.inp.sm').dispatchEvent('change');
  await g.locator('button', { hasText: 'Save key' }).click();
  await g.locator('button', { hasText: 'Load models' }).click();
  await g.locator('text=1 models available').waitFor({ timeout: 8000 });
  // routing: memo → OpenAI, persona → Gemini (exercises their SSE parsers later)
  const rows = page.locator('.rt-row');
  await rows.nth(3).locator('select').selectOption('openai'); await page.waitForTimeout(100);
  await page.locator('.rt-row').nth(3).locator('input').fill('gpt-mock-1'); await page.locator('.rt-row').nth(3).locator('input').dispatchEvent('change');
  await page.locator('.rt-row').nth(2).locator('select').selectOption('gemini'); await page.waitForTimeout(100);
  await page.locator('.rt-row').nth(2).locator('input').fill('gemini-mock'); await page.locator('.rt-row').nth(2).locator('input').dispatchEvent('change');
  await o.locator('button', { hasText: 'Test' }).click();
  await o.locator('.ok', { hasText: '✓' }).waitFor({ timeout: 8000 });
  await g.locator('button', { hasText: 'Test' }).click();
  await g.locator('.ok', { hasText: '✓' }).waitFor({ timeout: 8000 });
  const oreq = JSON.parse(mockLog.filter((x) => x.provider === 'openai' && x.path.endsWith('/chat/completions')).pop().body);
  assert.ok(oreq.max_completion_tokens && oreq.stream_options?.include_usage);
  assert.ok(mockLog.some((x) => x.provider === 'gemini' && x.path.includes(':streamGenerateContent')));
  await shot('02-settings-cover');
});

await check('Themes: dark, light, hybrid, OLED + Turkish UI', async () => {
  for (const th of ['Light', 'Hybrid', 'OLED', 'Dark']) {
    await page.locator('.set-row', { hasText: 'Theme' }).locator('button', { hasText: th }).click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), th.toLowerCase());
    if (th !== 'Dark') await shot('03-theme-' + th.toLowerCase());
  }
  await page.locator('.set-row', { hasText: 'App language' }).locator('button', { hasText: 'Türkçe' }).click();
  await page.waitForTimeout(200);
  assert.ok(await page.locator('h1.title', { hasText: 'Ayarlar' }).isVisible());
  await shot('03-settings-tr');
  await page.locator('.set-row', { hasText: 'Uygulama dili' }).locator('button', { hasText: 'English' }).click();
  await page.waitForTimeout(200);
});

await check('Top-bar TR / EN switch translates the whole UI', async () => {
  await setLangTop('tr');
  await page.locator('nav.bottom', { hasText: 'Pratik' }).waitFor();
  assert.ok(await page.locator('nav.bottom', { hasText: 'Kişiler' }).isVisible());
  await setLangTop('en');
  await page.locator('nav.bottom', { hasText: 'Practice' }).waitFor();
});

await check('Persona: create from the top bar', async () => {
  await page.locator('.persona-btn').click();
  await page.locator('.picker .pick-i', { hasText: 'New persona' }).click();
  await page.locator('.modal input').fill('Ayşe');
  await modalOk('OK');
  await page.locator('.panel-h b', { hasText: 'Ayşe' }).waitFor();
});

const WA = `10.12.2026 19:02 - Ayşe: hey, you survived the gallery opening?
10.12.2026 19:05 - Eray: barely. the wine was braver than the art
10.12.2026 19:06 - Ayşe: haha your coffee taste is worse than your wine taste
10.12.2026 19:30 - Eray: unfair but accurate
11.12.2026 09:12 - Ayşe: work is crazy today, text later
11.12.2026 21:40 - Ayşe: jazz this weekend? Saturday?
11.12.2026 21:41 - Eray: depends, do they serve coffee
11.12.2026 21:42 - Ayşe: ok`;

await check('Learning engine: paste WhatsApp export → sender mapping → import', async () => {
  await page.locator('.tabs .chip', { hasText: 'Learn' }).click();
  await page.locator('.src', { hasText: 'Paste chat' }).click();
  assert.ok(await page.locator('.toast', { hasText: 'authorised' }).isVisible());
  await page.locator('label.consent input').check();
  await page.locator('.src', { hasText: 'Paste chat' }).click();
  await page.locator('.import-stage textarea').fill(WA);
  await page.locator('.import-stage button', { hasText: 'Read' }).click();
  await page.locator('text=Format: WhatsApp').waitFor();
  const sel = page.locator('table.map tr', { hasText: 'Eray' }).locator('select');
  assert.equal(await sel.inputValue(), 'me');
  await shot('04-import-preview');
  await page.locator('.import-stage button', { hasText: 'Import 8 messages' }).click();
  await page.locator('.toast', { hasText: 'Imported 8 new messages' }).waitFor();
});

await check('Learning engine: TXT file, PDF file, manual dialogue and observation', async () => {
  await page.locator('input[type=file][accept*=".txt"]').setInputFiles({ name: 'chat.txt', mimeType: 'text/plain', buffer: Buffer.from('12.12.2026 10:00 - Ayşe: did you pick a café?\n12.12.2026 10:05 - Eray: working on it') });
  await page.locator('.import-stage button', { hasText: 'Import 2 messages' }).click();
  await page.locator('.toast', { hasText: 'Imported 2' }).waitFor();
  // minimal valid PDF with two text lines
  const lines = ['Ayşe: pdf line one', 'Eray: pdf line two'].map((s) => s.replace('ş', 's'));
  const stream = `BT /F1 12 Tf 50 750 Td (${lines[0]}) Tj 0 -20 Td (${lines[1]}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdf = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  await page.locator('input[type=file][accept*="pdf"]').setInputFiles({ name: 'chat.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
  await page.locator('.import-stage button', { hasText: 'Import 2 messages' }).waitFor({ timeout: 10000 });
  await page.locator('.import-stage button', { hasText: 'Import 2 messages' }).click();
  await page.locator('.toast', { hasText: 'Imported 2' }).last().waitFor();
  await page.locator('.src', { hasText: 'Write dialogue' }).click();
  await page.locator('.import-stage textarea').fill('Me: manual one\nAyşe: manual two');
  await page.locator('.import-stage button', { hasText: 'Read' }).click();
  await page.locator('.import-stage button', { hasText: 'Import 2 messages' }).click();
  await page.locator('.src', { hasText: 'Observation' }).click();
  await page.locator('.import-stage textarea').fill('She is training for a half marathon in April.');
  await page.locator('.import-stage button', { hasText: 'Add' }).click();
  await page.locator('.toast', { hasText: 'Added to memory' }).waitFor();
});

await check('Learning engine: screenshots read by vision OCR → review → import', async () => {
  const img = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } });
  const before = mockLog.length;
  await page.locator('input[type=file][accept="image/*"]').setInputFiles([{ name: 's1.png', mimeType: 'image/png', buffer: img }, { name: 's2.png', mimeType: 'image/png', buffer: img }]);
  // consent first: nothing leaves the device until the user agrees
  await page.locator('.modal', { hasText: 'Send screenshots to the provider?' }).waitFor();
  assert.equal(mockLog.length, before, 'no request before consent');
  await page.locator('.modal button', { hasText: 'Send images' }).click();
  await page.locator('text=Check the transcription').waitFor({ timeout: 10000 });
  const req = JSON.parse(mockLog.filter((x) => x.path === '/v1/messages').pop().body);
  assert.equal(req.messages[0].content.filter((c) => c.type === 'image').length, 2);
  assert.equal(await page.locator('.ocr-row').count(), 3);
  assert.equal(await page.locator('.ocr-row').nth(1).locator('select').inputValue(), 'me');
  await shot('05-ocr-review');
  await page.locator('.import-stage button', { hasText: 'Import 3 messages' }).click();
  await page.locator('.toast', { hasText: 'Imported 3' }).waitFor();
});

await check('Learn from new material → traits with observed/hypothesis + memories', async () => {
  const before = mockLog.length;
  await page.locator('.learnbar button').click();
  await page.locator('.toast', { hasText: 'Updated' }).waitFor({ timeout: 10000 });
  const lreq = mockLog.slice(before).find((x) => x.provider === 'gemini');
  assert.ok(lreq, 'persona learning routed to Gemini');
  assert.ok(!lreq.body.includes('Ayşe') && lreq.body.includes('[PERSON_A]'), 'material anonymised before sending');
  await page.locator('.tabs .chip', { hasText: 'Profile' }).click();
  assert.ok(await page.locator('.trait .badge.observed').count() >= 2);
  assert.ok(await page.locator('.trait .badge.hypothesis').count() >= 1);
  assert.ok(await page.locator('.trait', { hasText: 'Ayşe teases dryly' }).count() === 1, 'placeholders restored in stored traits');
  await shot('06-profile');
  await page.locator('.tabs .chip', { hasText: 'Memory' }).click();
  assert.ok(await page.locator('.mem').count() >= 3);
  const n = await page.locator('.mem').count();
  await page.locator('.mem').first().locator('button').click();
  assert.equal(await page.locator('.mem').count(), n - 1);
  await page.locator('.tabs .chip', { hasText: 'History' }).click();
  assert.ok(await page.locator('.hist .bub').count() >= 15);
  await shot('07-history');
});

await check('Manual trait edit is kept and labelled', async () => {
  await page.locator('.tabs .chip', { hasText: 'Profile' }).click();
  await page.evaluate(() => document.querySelectorAll('details.unknown').forEach((d) => { d.open = true; }));
  await page.locator('.trait', { hasText: 'Directness' }).locator('button').first().click();
  await page.locator('.modal textarea').fill('Says what she means, kindly');
  await modalOk('Save');
  assert.ok(await page.locator('.trait', { hasText: 'Says what she means' }).locator('.badge', { hasText: 'My note' }).isVisible());
});

// On the cover screen the result replaces the form; "Change" brings the form back.
async function openForm() {
  if (await page.locator('.msgbar').isVisible().catch(() => false)) await page.locator('.msgbar button').click();
  await page.locator('.form-panel textarea.inp.big').waitFor();
}
async function openSettings() {
  if (!(await page.locator('.reply-settings').evaluate((d) => d.open))) await page.locator('.reply-settings > summary').click();
}
async function cardMenu(i, label) {
  await page.locator('.rc').nth(i).locator('button.more').click();
  await page.locator('.menu .menu-i', { hasText: label }).click();
}

await check('Respond: new users start with 3 replies; settings summary; number input', async () => {
  await go('respond');
  await page.locator('textarea.inp.big').fill('jazz this weekend? Saturday? Ayşe here btw');
  assert.ok((await page.locator('.reply-settings .set-sum').textContent()).startsWith('3 replies'));
  await btn('Generate').click();
  await page.locator('.rc').first().waitFor({ timeout: 15000 });
  assert.equal(await page.locator('.rc').count(), 3);
  // cover screen: compact message bar + first reply visible without scrolling, primary actions on the card
  assert.ok(await page.locator('.msgbar').isVisible());
  const box = await page.locator('.rc').first().locator('button', { hasText: 'Copy' }).boundingBox();
  assert.ok(box && box.y + box.height < 844, 'first reply copyable without scrolling');
  for (const l of ['Copy', 'Edit', 'Share']) assert.ok(await page.locator('.rc').first().locator('button', { hasText: l }).isVisible());
  await shot('08a-respond-cover-first');
  await openForm();
  await openSettings();
  await page.locator('.reply-settings input.num').fill('6');
  assert.equal(await page.locator('.reply-settings input[type=range]').inputValue(), '6');
});

for (const mode of ['FAST', 'ADV', 'DEEP']) {
  await check(`Respond: ${mode} mode generates distinct replies`, async () => {
    await setMode(mode);
    await go('respond'); await openForm();
    await page.locator('textarea.inp.big').fill('jazz this weekend? Saturday? Ayşe here btw');
    await btn('Generate').click();
    await page.locator('.rc').first().waitFor({ timeout: 15000 });
    assert.equal(await page.locator('.rc').count(), 6);
    assert.ok(await page.locator('.rc-text').first().textContent().then((t) => t.includes('Ayşe') && !t.includes('[PERSON')), 'reply de-anonymised');
    if (mode === 'DEEP') {
      assert.equal(await page.locator('.pipeline .ag.done').count(), 8);
      assert.ok(await page.locator('.rc-text').first().textContent().then((t) => t.startsWith('FINAL')));
      await shot('08-respond-deep-cover');
    }
  });
}

await check('Intent chip is sent with the request; commitment guard is in the prompt', async () => {
  await setMode('FAST');
  await go('respond'); await openForm();
  await page.locator('.intents .chip', { hasText: 'Decline politely' }).click();
  await btn('Generate').click();
  await page.locator('.rc').first().waitFor({ timeout: 15000 });
  const body = mockLog.filter((x) => x.path === '/v1/messages').pop().body;
  assert.ok(body.includes('Decline politely'), 'intent sent');
  assert.ok(/Do not add facts, times, places, prices or promises/.test(body), 'no-invention rule sent');
  await openForm();
  await page.locator('.intents .chip', { hasText: 'Decline politely' }).click(); // off again
});

await check('Bilingual replies (TR + EN) edited, copied and flagged separately', async () => {
  await setMode('ADV');
  await go('respond'); await openForm();
  await openSettings();
  await page.locator('label.fld', { hasText: 'Reply language' }).locator('select').selectOption('both');
  await btn('Generate').click();
  await page.locator('.rc .rc-line.alt').first().waitFor({ timeout: 15000 });
  const c = page.locator('.rc').first();
  assert.ok((await c.locator('.rc-line').first().locator('.rc-text').textContent()).includes('kahveye'));
  assert.ok((await c.locator('.rc-line.alt .rc-text').textContent()).includes('depends on the coffee, Ayşe'));
  await shot('08b-bilingual');
  // copy takes only that language's final text
  await page.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = async (x) => { window.__copied.push(x); }; });
  await c.locator('.rc-line.alt button', { hasText: 'Copy' }).click();
  // edit TR → EN is marked as belonging to an older version
  await c.locator('.rc-line').first().locator('button', { hasText: 'Edit' }).click();
  await c.locator('textarea').fill('cumartesi olur, kafeyi sen seç');
  await c.locator('button', { hasText: 'Save' }).click();
  assert.ok(await c.locator('.rc-line.alt .risk').isVisible(), 'EN flagged stale');
  await c.locator('.rc-line').first().locator('button', { hasText: 'Copy' }).click();
  const copied = await page.evaluate(() => window.__copied);
  assert.ok(copied.length === 0 || (copied.at(-1) === 'cumartesi olur, kafeyi sen seç' && !copied.at(-1).includes('coffee')), 'TR copy only: ' + JSON.stringify(copied));
  // "I sent this" twice → exactly one record, in the right language
  await cardMenu(0, 'I sent this (TR)');
  await page.locator('.toast', { hasText: 'conversation history' }).waitFor();
  await cardMenu(0, 'I sent this (TR)');
  await page.locator('.toast', { hasText: 'Already logged' }).waitFor();
  const hist = await page.evaluate(async () => (await window.__debug.messages(window.__debug.app.settings.activePersona)).filter((m) => m.source === 'respond' && m.sender === 'me').map((m) => m.text));
  assert.deepEqual(hist.filter((x) => x === 'cumartesi olur, kafeyi sen seç'), ['cumartesi olur, kafeyi sen seç']);
  // undo removes it again
  await page.locator('.toast .toast-act', { hasText: 'Undo' }).last().click();
  await page.locator('.toast', { hasText: 'Undone' }).waitFor();
  const after = await page.evaluate(async () => (await window.__debug.messages(window.__debug.app.settings.activePersona)).filter((m) => m.text === 'cumartesi olur, kafeyi sen seç').length);
  assert.equal(after, 0);
  await setLangTop('tr');
  await openForm();
  await page.locator('button.gen-btn').click();
  await page.locator('.rc').first().waitFor({ timeout: 15000 });
  const sys = JSON.parse(mockLog.filter((x) => x.path === '/v1/messages').pop().body);
  assert.ok(JSON.stringify(sys).includes('in natural Turkish'), 'explanations requested in Turkish');
  await setLangTop('en');
  await openForm();
  await openSettings();
  await page.locator('label.fld', { hasText: 'Reply language' }).locator('select').selectOption('auto');
  await btn('Generate').click();
  await page.locator('.rc').first().waitFor({ timeout: 15000 });
});

await check('Reply card: I sent this → history, Three like this → 3 variants, regenerate one', async () => {
  await cardMenu(0, 'I sent this');
  await page.locator('.toast', { hasText: 'conversation history' }).waitFor();
  const n = await page.locator('.rc').count();
  await cardMenu(0, 'Three like this');
  await page.waitForFunction((k) => document.querySelectorAll('.rc').length === k + 3, n, { timeout: 15000 });
  const second = await page.locator('.rc').nth(1).locator('.rc-text').first().textContent();
  await cardMenu(2, 'Regenerate this one');
  await page.waitForFunction(() => !document.querySelector('.rc.busy'), null, { timeout: 15000 });
  assert.equal(await page.locator('.rc').count(), n + 3, 'card count unchanged');
  assert.equal(await page.locator('.rc').nth(1).locator('.rc-text').first().textContent(), second, 'other cards untouched');
});

await check('Reply feedback: save, edit+save, reject with reason, flashcard', async () => {
  const cards = page.locator('.rc');
  await cardMenu(0, 'Save');
  await cards.nth(1).locator('button', { hasText: 'Edit' }).first().click();
  await cards.nth(1).locator('textarea').fill('saturday works. you pick the café');
  await cards.nth(1).locator('button', { hasText: 'Save' }).click();
  await page.locator('.toast', { hasText: 'twin learns' }).waitFor();
  await cardMenu(2, 'Reject');
  assert.ok(await cards.nth(2).evaluate((n) => n.classList.contains('rejected')));
  await cards.nth(2).locator('.reasons .chip', { hasText: 'Too artificial' }).click();
  const rej = await page.evaluate(() => window.__debug.app.twin.samples.find((s) => s.kind === 'rejected'));
  assert.equal(rej.reason, 'too_ai');
  await cardMenu(0, 'Flashcard');
  await page.locator('.modal select').selectOption('opener');
  await modalOk('Add');
  await page.locator('.toast', { hasText: 'Flashcard added' }).waitFor();
});

await check('Stale result guard: switching person mid-generation never shows the old reply', async () => {
  await openForm();
  mockCtl.delay = 1500;
  await btn('Generate').click();
  await page.evaluate(() => { window.__debug.setActive('none'); window.__ui.refresh(); });
  await page.waitForTimeout(2500);
  mockCtl.delay = 0;
  assert.equal(await page.locator('.rc').count(), 0, 'no replies from the other person');
  const pid = await page.evaluate(() => window.__debug.app.personas[0].id);
  await page.evaluate((id) => { window.__debug.setActive(id); window.__ui.refresh(); }, pid);
});

await check('Deep analysis panel with uncertainty + evidence', async () => {
  await page.locator('select[title="Analysis depth"]').selectOption('long');
  await btn('Analyse').click();
  await page.locator('.analysis').waitFor({ timeout: 10000 });
  assert.ok(await page.locator('.an-sec h3', { hasText: 'Possible interpretations' }).isVisible());
  assert.ok(await page.locator('.analysis .badge.unc-high').count() >= 1);
  assert.ok(await page.locator('.analysis q.ev').count() >= 3);
  await shot('09-analysis');
});

await check('Copilot: focus a reply, transform, flashcard, challenge → simulation', async () => {
  await page.locator('.tabs .chip', { hasText: 'Replies' }).click();
  if (!(await page.locator('.rc').count())) { await openForm(); await btn('Generate').click(); await page.locator('.rc').nth(3).waitFor({ timeout: 15000 }); }
  await page.locator('.rc-text').nth(3).click();
  await page.locator('.cp-btn').click();
  await page.locator('.copilot.open').waitFor();
  assert.ok((await page.locator('.cp-focus').inputValue()).length > 5);
  await page.locator('.cp-cmds .chip', { hasText: 'More natural' }).click();
  await page.locator('.cp-opt').first().waitFor({ timeout: 8000 });
  assert.equal(await page.locator('.cp-opt').count(), 2);
  await shot('10-copilot');
  await page.locator('.cp-cmds .chip', { hasText: 'Turn into flashcard' }).click();
  await modalOk('Add');
  await page.locator('.cp-cmds .chip', { hasText: 'Challenge me' }).click();
  await page.locator('.copilot button', { hasText: 'Practise this scenario' }).click();
  await page.locator('.chat-panel .bub.them').first().waitFor({ timeout: 10000 });
  assert.ok(await page.locator('.scenario').isVisible());
});

await check('Simulation: send, streamed in-character reply, coach, suggestions', async () => {
  await page.locator('.composer textarea').fill('ok you win, coffee is on me saturday');
  await page.locator('.composer button.btn.pri').click();
  await page.waitForFunction(() => document.querySelectorAll('.chatlog .bub.them').length >= 3, null, { timeout: 10000 });
  assert.ok(await page.locator('.sim-note').first().isVisible());
  await page.locator('.bub.me').first().locator('button', { hasText: 'Coach me' }).click();
  await page.locator('.coach').first().waitFor({ timeout: 10000 });
  await page.locator('.composer button[title="Suggest replies"]').click();
  await page.locator('.sugg .rc').first().waitFor({ timeout: 10000 });
  await page.locator('.sugg button', { hasText: 'Use' }).first().click();
  assert.ok((await page.locator('.composer textarea').inputValue()).length > 3);
  await shot('11-simulation');
  await page.locator('.composer textarea').fill('bye');
  await page.locator('.composer button.btn.pri').click();
  await page.locator('.sim-note', { hasText: 'ended' }).waitFor({ timeout: 10000 });
});

await check('Simulation difficulty is chosen and sent to the model', async () => {
  await go('simulate');
  await page.locator('.list-panel .panel-h button').click();
  await page.locator('.modal label.fld', { hasText: 'Difficulty' }).locator('select').selectOption('hard');
  await modalOk('Start simulation');
  await page.locator('.composer textarea').fill('hey');
  await page.locator('.composer button.btn.pri').click();
  await page.waitForFunction(() => document.querySelectorAll('.chatlog .bub.them:not(.typing)').length >= 1, null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const g = mockLog.filter((x) => x.provider === 'gemini').pop();
  if (!g.body.includes('PRACTICE LEVEL — HARD')) console.log('DBG', g.path, g.body.slice(0, 300), (g.body.match(/PRACTICE LEVEL[^.]*/) || [])[0]);
  assert.ok(g.body.includes('PRACTICE LEVEL — HARD'));
});

await check('Branching simulator: 8 branch types, explore, respond, coaching', async () => {
  await go('respond');
  await openForm(); await btn('Generate').click(); await page.locator('.rc').nth(4).waitFor({ timeout: 15000 });
  await cardMenu(4, 'Branch');
  await page.waitForFunction(() => document.querySelectorAll('.kids .kid').length === 8, null, { timeout: 10000 });
  assert.ok(await page.locator('.tnode .btype', { hasText: 'Disinterest' }).count() === 1);
  await shot('12-branches');
  await page.locator('.kid', { hasText: 'misunderstanding' }).click();
  await page.locator('.node-panel textarea').fill('ha, no — I meant the jazz place, not the café');
  await page.locator('.node-panel button', { hasText: 'Reply & get coaching' }).click();
  await page.locator('.ncard .coach').waitFor({ timeout: 10000 });
  await page.locator('.node-panel button', { hasText: 'Simulate branches' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.kids .kid').length === 8, null, { timeout: 10000 });
  assert.ok(await page.locator('.tnode').count() >= 19);
});

await check('Digital twin: learn from my messages, profile, Write Like Me But Better', async () => {
  await go('twin');
  await btn('Learn from my messages in chats').click();
  await page.locator('.toast', { hasText: 'of your messages' }).waitFor();
  await page.waitForTimeout(300);
  assert.ok(await page.locator('.learned').isVisible());
  await btn('Build my style profile').click();
  await page.locator('.twin-profile').waitFor({ timeout: 10000 });
  await page.locator('textarea.inp.big').fill('saturday is fine i guess, if you want, we could maybe get coffee?');
  await btn('Make it better').click();
  await page.locator('.twin-out .rline').first().waitFor({ timeout: 10000 });
  assert.ok(await page.locator('.changes li').count() >= 1);
  await shot('13-twin');
});

await check('Training: FSRS session with recall / cloze, semantic grading via OpenAI route, ratings', async () => {
  await go('train');
  assert.ok(await page.locator('.stat b').first().textContent().then((t) => +t >= 2));
  await page.locator('select').filter({ hasText: 'Mixed' }).selectOption('recall');
  await btn('Start session').click();
  await page.locator('.drill textarea').fill('that depends on the coffee');
  const before = mockLog.length;
  await page.locator('.drill button', { hasText: 'Check' }).click();
  await page.locator('.grade .score').waitFor({ timeout: 10000 });
  assert.ok(mockLog.slice(before).some((x) => x.provider === 'openai'), 'memorisation assessment routed to OpenAI');
  assert.ok(await page.locator('.rate.sug').isVisible());
  await shot('14-train-grade');
  await page.locator('.rate.good').click();
  await page.waitForTimeout(200);
});

await check('Training: timed, adapt, continue, paraphrase, explain, alternatives drills', async () => {
  for (const d of ['timed', 'adapt', 'continue', 'paraphrase', 'alternatives', 'explain', 'speak', 'cloze']) {
    await page.locator('select').filter({ hasText: 'Mixed' }).selectOption(d);
    await btn('Practise anyway').click();
    await page.locator('.drill textarea').waitFor({ timeout: 10000 });
    if (d === 'speak') await page.waitForTimeout(400);
    await page.locator('.drill textarea').fill('a fresh version about coffee and saturday');
    if (d === 'continue') {
      await page.locator('.drill button', { hasText: 'Check' }).click();
      await page.locator('.drill button', { hasText: 'Finish & grade' }).waitFor({ timeout: 10000 });
      await page.locator('.drill textarea').fill('second reply');
      await page.locator('.drill button', { hasText: 'Finish & grade' }).click();
    } else await page.locator('.drill button', { hasText: 'Check' }).click();
    await page.locator('.grade .score').waitFor({ timeout: 20000 });
    await page.locator('.rate.easy').click();
    await page.waitForTimeout(150);
  }
  await page.locator('.tabs .chip', { hasText: 'Progress' }).click();
  assert.ok(await page.locator('.tbl tr', { hasText: 'Against the clock' }).isVisible());
  await shot('15-train-progress');
  await page.locator('.tabs .chip', { hasText: 'Cards' }).click();
  assert.ok(await page.locator('.cardrow').count() >= 2);
});

await check('Usage accounting recorded per task and provider', async () => {
  await go('settings');
  assert.ok(await page.locator('.tbl tr', { hasText: 'Persona simulation' }).isVisible());
  assert.ok(await page.locator('.tbl tr', { hasText: 'Memorisation assessment' }).isVisible());
});

await check('Errors are explained (bad key → auth message)', async () => {
  const a = page.locator('details.prov').nth(0);
  await a.locator('input[type=password]').fill('wrong'); await a.locator('button', { hasText: 'Save key' }).click();
  await a.locator('button', { hasText: 'Test' }).click();
  await a.locator('.risk', { hasText: 'rejected the key' }).waitFor({ timeout: 8000 });
  await a.locator('input[type=password]').fill('sk-ant-test'); await a.locator('button', { hasText: 'Save key' }).click();
});

await check('Persistence: everything survives a reload (encrypted IndexedDB)', async () => {
  const raw = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('convo24'); r.onsuccess = () => { const tx = r.result.transaction('kv'); const g = tx.objectStore('kv').get('personas'); g.onsuccess = () => res(JSON.stringify(g.result)); }; }));
  assert.ok(raw.includes('"ct"') && !raw.includes('Ayşe'), 'stored ciphertext only');
  await page.waitForTimeout(600);
  await page.reload(); await page.waitForSelector('.top');
  assert.equal(await personaName(), 'Ayşe');
});

// ---- unfolded inner screen ----
await check('Unfolded Z Fold layout: rail + split panels on every screen', async () => {
  await page.setViewportSize({ width: 884, height: 1004 });
  await page.waitForTimeout(200);
  assert.ok(await page.locator('nav.rail').isVisible());
  assert.ok(!(await page.locator('nav.bottom').isVisible()));
  for (const r of ['home', 'respond', 'personas', 'simulate', 'branches', 'train', 'twin', 'settings']) {
    await go(r); await waitNoSpin();
    await shot('20-unfolded-' + r);
  }
  await go('respond');
  const boxes = await page.locator('.split > .panel').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
  assert.ok(boxes.length === 2 && boxes[1] > boxes[0] + 200, 'two panels side by side');
});

await check('Passphrase lock: set, lock screen on reload, wrong/right passphrase, remove', async () => {
  await go('settings');
  await btn('Set passphrase lock').click();
  await page.locator('.modal input').nth(0).fill('correct horse');
  await page.locator('.modal input').nth(1).fill('correct horse');
  await modalOk('Save');
  await page.locator('.toast', { hasText: 'enabled' }).waitFor({ timeout: 15000 });
  await page.reload();
  await page.locator('.lock input').fill('nope'); await page.locator('.lock button').click();
  await page.locator('.lock', { hasText: 'Wrong passphrase' }).waitFor({ timeout: 10000 });
  await page.locator('.lock input').fill('correct horse'); await page.locator('.lock button').click();
  await page.waitForSelector('.top', { timeout: 15000 });
  assert.equal(await personaName(), 'Ayşe');
  await go('settings');
  await btn('Change / remove passphrase').click();
  await modalOk('Remove lock');
  await page.locator('.toast', { hasText: 'removed' }).waitFor({ timeout: 15000 });
});

await check('Encrypted backup: export then restore', async () => {
  const dl = page.waitForEvent('download');
  await btn('Export encrypted backup').click();
  await page.locator('.modal input').fill('backup-pass');
  await modalOk('Export');
  const file = await dl; const path = join(OUT, 'backup.c24'); await file.saveAs(path);
  const txt = readFileSync(path, 'utf8'); assert.ok(txt.includes('"ct"') && !txt.includes('Ayşe'));
  // decrypt it here: the backup must not contain API keys
  const o = JSON.parse(txt); const { webcrypto: wc } = await import('node:crypto');
  const base = await wc.subtle.importKey('raw', new TextEncoder().encode('backup-pass'), 'PBKDF2', false, ['deriveKey']);
  const k = await wc.subtle.deriveKey({ name: 'PBKDF2', salt: Buffer.from(o.salt, 'base64'), iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plain = new TextDecoder().decode(await wc.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(o.iv, 'base64') }, k, Buffer.from(o.ct, 'base64')));
  assert.ok(plain.includes('Ayşe') && !plain.includes('sk-ant-test') && !plain.includes('"secrets"'), 'backup has data but no API keys');
  const chooser = page.waitForEvent('filechooser');
  await btn('Restore backup').click();
  await (await chooser).setFiles(path);
  await page.locator('.modal input').fill('backup-pass');
  await modalOk('Import');
  await page.locator('.toast', { hasText: 'Backup restored' }).waitFor();
  await page.waitForSelector('.top', { timeout: 10000 });
});

await check('No console errors during the whole run', async () => {
  const real = errors.filter((e) => !/Failed to load resource.*401/.test(e));
  writeFileSync(join(OUT, 'console-errors.txt'), errors.join('\n'));
  assert.deepEqual(real, []);
});

console.log(`\n${results.filter((r) => r[0] === '✓').length}/${results.length} end-to-end checks passed · ${mockLog.length} provider requests`);
await browser.close(); web.close(); process.exit(0);
