// v1.2 acceptance checks (brief sections 01–09) in a real Chromium against the local mock provider.
// Synthetic data only; no live or paid calls. Screenshots → test-results/v12/.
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
const OUT = join(ROOT, 'test-results', 'v12'); mkdirSync(OUT, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mjs': 'text/javascript' };
const web = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  const f = join(DIST, p);
  if (!existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f));
}).listen(4175, '127.0.0.1');
await startMock(8788);
const URL0 = 'http://127.0.0.1:4175/';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome' });
const results = []; const errors = [];
let page, ctx;
async function fresh(w = 384, hgt = 844) {
  if (ctx) await ctx.close();
  ctx = await browser.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: 2, hasTouch: true, isMobile: w < 700 });
  page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404|ERR_|Failed to load|429/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(URL0);
}
async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push(['✓', name]); console.log('✓', name, `(${Date.now() - t0} ms)`); }
  catch (e) { results.push(['✗', name, e.message.split('\n')[0]]); console.log('✗', name, '\n   ', e.message.split('\n')[0]); await page?.screenshot({ path: join(OUT, `FAIL-${results.length}.png`) }).catch(() => {}); }
}
const shot = (n) => page.screenshot({ path: join(OUT, n + '.png') });
const go = async (r) => { await page.evaluate((x) => { location.hash = '#/' + x; }, r); await page.waitForTimeout(250); };
const btn = (text) => page.locator('button', { hasText: text }).first();
const dbg = (fn, arg) => page.evaluate(fn, arg);

async function skipWelcome(lang = 'English') {
  await page.locator('.welcome button', { hasText: lang }).click();
  await page.locator('.welcome button', { hasText: lang === 'English' ? 'Look around first' : 'Önce bir bakayım' }).click().catch(async () => { await page.locator('.welcome button').last().click(); });
  await page.waitForSelector('.top');
  await page.waitForFunction(() => !!window.__debug);
}
async function connectMock() {
  await go('settings');
  const a = page.locator('details.prov').nth(0);
  await a.locator('input[type=password]').fill('sk-ant-test');
  await a.locator('input.inp.sm').fill('http://127.0.0.1:8788'); await a.locator('input.inp.sm').dispatchEvent('change');
  await a.locator('button', { hasText: /Save key|Anahtarı kaydet/ }).click();
  await page.waitForTimeout(200);
}
async function makePersona(name, wa) {
  await page.locator('.persona-btn').click();
  await page.locator('.picker .pick-i').last().click();
  await page.locator('.modal input').fill(name);
  await page.locator('.modal-f button').last().click();
  await page.locator('.panel-h b', { hasText: name }).waitFor();
  if (!wa) return;
  await page.locator('.tabs .chip', { hasText: 'Learn' }).click();
  await page.locator('label.consent input').check();
  await page.locator('.src', { hasText: 'Paste chat' }).click();
  await page.locator('.import-stage textarea').fill(wa);
  await page.locator('.import-stage button', { hasText: 'Read' }).click();
  await page.locator('.import-stage button', { hasText: /^Import \d+ messages/ }).click();
  await page.locator('.toast', { hasText: 'Imported' }).last().waitFor();
}
const msgs = (pid) => dbg(async (id) => (await window.__debug.messages(id)).map((m) => ({ id: m.id, sender: m.sender, text: m.text, source: m.source })), pid);
const activeId = () => dbg(() => window.__debug.app.settings.activePersona);

const WA = `10.12.2026 19:02 - Deniz: galeri açılışından sağ çıktın mı?
10.12.2026 19:05 - Eray: zar zor. şarap sanattan cesurdu
11.12.2026 09:12 - Deniz: bugün iş çok yoğun, sonra yazarım
11.12.2026 21:40 - Deniz: bu hafta sonu caz? cumartesi?
11.12.2026 21:41 - Eray: kahve var mı orada
11.12.2026 21:42 - Deniz: ok
11.12.2026 21:43 - Deniz: ok`;

// ---------------------------------------------------------------- 01 first use
await fresh();
await check('01 First use: sample conversation works fully offline and is cleared in one tap', async () => {
  await page.locator('.welcome button', { hasText: 'Türkçe' }).click();
  await page.locator('.welcome button', { hasText: 'Örnek konuşmayla dene' }).click();
  await page.locator('.sample-banner').waitFor();
  const before = mockLog.length;
  assert.ok((await page.locator('textarea.inp.big').inputValue()).length > 5, 'sample message prefilled');
  await btn('Yanıt üret').click();
  await page.locator('.rc').first().waitFor({ timeout: 5000 });
  assert.equal(await page.locator('.rc').count(), 3);
  assert.equal(mockLog.length, before, 'no network calls in sample mode');
  await shot('01-sample-respond-tr');
  await page.locator('.sample-banner button').click();
  await page.locator('.toast', { hasText: 'Örnek kaldırıldı' }).waitFor();
  assert.equal(await dbg(() => window.__debug.app.personas.length), 0);
  assert.equal(await dbg(() => window.__debug.app.gens.length), 0);
  assert.equal(await page.locator('.sample-banner').count(), 0);
});

// ---------------------------------------------------------------- share flow + quality guard
await fresh();
await skipWelcome();
await connectMock();
await makePersona('Deniz', WA);
await makePersona('Mert', `10.12.2026 10:00 - Mert: toplantı yarın 10'da mı?\n10.12.2026 10:01 - Eray: evet`);
const ids = await dbg(() => window.__debug.app.personas.map((p) => p.id));

await check('02 Share → confirm person (no auto-bind) → one-tap generate → copy, all on the cover screen', async () => {
  await dbg(() => window.__debug.share({ text: 'cumartesi caza gidiyor muyuz?' }));
  await page.locator('.confirm-who').waitFor();
  assert.equal(await page.locator('textarea.inp.big').inputValue(), 'cumartesi caza gidiyor muyuz?', 'shared text not typed twice');
  await shot('02-share-confirm-person');
  await page.locator('.confirm-who .chip', { hasText: 'Deniz' }).click();
  assert.equal(await activeId(), ids[0]);
  await btn('Generate').click();
  await page.locator('.rc').first().waitFor({ timeout: 15000 });
  const copy = await page.locator('.rc').first().locator('button', { hasText: 'Copy' }).boundingBox();
  assert.ok(copy.y + copy.height <= 844, 'Copy reachable without scrolling');
  await shot('02-share-result-cover');
});

await check('02b "Continue without a person" sends no person context', async () => {
  await dbg(() => window.__debug.share({ text: 'merhaba, müsait misin?' }));
  await page.locator('.confirm-who .chip', { hasText: 'Continue without a person' }).click();
  assert.equal(await activeId(), 'none');
  const n = mockLog.length;
  await btn('Generate').click();
  await page.locator('.rc').first().waitFor({ timeout: 15000 });
  const bodies = mockLog.slice(n).map((x) => x.body).join('\n');
  assert.ok(!bodies.includes('galeri') && !bodies.includes('Deniz') && !bodies.includes('toplantı'), 'no other person leaks in');
  await dbg((id) => { window.__debug.setActive(id); window.__ui.refresh(); }, ids[0]);
});

await check('03 Fold during generation keeps a single request and the typed text', async () => {
  await go('respond');
  if (await page.locator('.msgbar').isVisible()) await page.locator('.msgbar button').click();
  await page.locator('textarea.inp.big').fill('cumartesi müsait misin?');
  mockCtl.delay = 900;
  const n = mockLog.filter((x) => x.path === '/v1/messages').length;
  await btn('Generate').click();
  await page.setViewportSize({ width: 884, height: 1004 }); await page.waitForTimeout(150);
  await page.setViewportSize({ width: 384, height: 844 }); await page.waitForTimeout(150);
  await page.locator('.rc').first().waitFor({ timeout: 15000 });
  mockCtl.delay = 0;
  assert.equal(mockLog.filter((x) => x.path === '/v1/messages').length - n, 1, 'exactly one request');
});

await check('03b Copilot history and late answers never cross to another person', async () => {
  await page.locator('.cp-btn').click();
  await page.locator('.copilot.open').waitFor();
  await page.locator('.cp-in').fill('bu kişi hakkında ne biliyorsun?');
  mockCtl.delay = 900;
  await page.locator('.cp-foot button').click();
  await dbg((id) => window.__debug.setActive(id), ids[1]);
  await page.locator('.copilot .ib').last().click();
  await page.locator('.cp-btn').click();
  await page.waitForTimeout(1400);
  mockCtl.delay = 0;
  assert.equal(await page.locator('.cp-q').count(), 0, 'old thread not shown for the new person');
  await page.locator('.copilot .ib').last().click();
  await dbg((id) => { window.__debug.setActive(id); window.__ui.refresh(); }, ids[0]);
});

await check('04 Re-import does not duplicate; genuinely repeated "ok" lines are kept', async () => {
  const m0 = await msgs(ids[0]);
  assert.equal(m0.filter((m) => m.text === 'ok').length, 2, 'two different "ok" messages kept');
  await go('personas');
  await page.locator('.tabs .chip', { hasText: 'Learn' }).click();
  await page.locator('.src', { hasText: 'Paste chat' }).click();
  await page.locator('.import-stage textarea').fill(WA);
  await page.locator('.import-stage button', { hasText: 'Read' }).click();
  await page.locator('.import-stage', { hasText: '0 new messages · 7 already imported' }).waitFor();
  await shot('04-reimport-preview');
  const imp = page.locator('.import-stage button', { hasText: /^Import/ });
  if (await imp.count()) await imp.first().click();
  await page.waitForTimeout(300);
  assert.equal((await msgs(ids[0])).length, m0.length, 'no duplicates');
});

await check('04b Learning: temporary "busy today" is not a lasting boundary; evidence is linked to real messages', async () => {
  await page.locator('.tabs .chip', { hasText: 'Learn' }).click();
  await btn('Learn from new material').click();
  await page.locator('.toast', { hasText: /learned|öğren|Learned/i }).waitFor({ timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(500);
  const req = mockLog.filter((x) => x.path === '/v1/messages').map((x) => x.body).find((b) => /evidence/i.test(b) && /temporary/i.test(b)) || '';
  assert.ok(req && /\bok\b/.test(req), 'evidence discipline rules sent to the model');
  const p = await dbg((id) => window.__debug.app.personas.find((x) => x.id === id), ids[0]);
  for (const [k, tr] of Object.entries(p.traits)) {
    if (!tr || tr.manual) continue;
    for (const e of tr.evidenceRefs || []) assert.ok(e.id, `trait ${k}: evidence "${e.q}" linked to a message`);
    if (!(tr.evidenceRefs || []).length) assert.ok(tr.kind === 'hypothesis' && tr.confidence === 'low', `trait ${k} without real evidence is a low hypothesis`);
  }
  await go('personas'); await page.locator('.tabs .chip', { hasText: 'Profile' }).click();
  await shot('04b-profile-evidence');
});

await check('05 Deleting the source import removes what depended on it but keeps manual notes', async () => {
  const pid = ids[0];
  await dbg((id) => { const p = window.__debug.app.personas.find((x) => x.id === id); p.traits.preferences = { value: 'My own note', kind: 'observed', confidence: 'high', evidence: [], manual: true }; window.__debug.persist('personas'); }, pid);
  await go('personas');
  await page.locator('.tabs .chip', { hasText: 'Learn' }).click();
  const del = page.locator('.imports button[title="Delete"], .import-row button', { hasText: '✕' });
  const n = await del.count();
  for (let i = n - 1; i >= 0; i--) { await del.nth(i).click(); const ok = page.locator('.modal-f button.danger, .modal-f button.pri'); if (await ok.count()) await ok.first().click(); await page.waitForTimeout(200); }
  await page.waitForTimeout(300);
  const p = await dbg((id) => window.__debug.app.personas.find((x) => x.id === id), pid);
  assert.equal(p.traits.preferences?.value, 'My own note', 'manual note kept');
  const auto = Object.values(p.traits).filter((x) => x && !x.manual && (x.sourceMsgIds || []).length);
  assert.equal(auto.length, 0, 'derived traits removed with their source');
});

await check('06 Simulation history stays separate from the real conversation', async () => {
  const pid = ids[1];
  await dbg((id) => { window.__debug.setActive(id); window.__ui.refresh(); }, pid);
  const before = (await msgs(pid)).length;
  await go('simulate');
  await page.locator('.list-panel .panel-h button').click();
  await page.locator('.modal-f button').last().click();
  await page.locator('.composer textarea').fill('selam, yarın uygun musun?');
  await page.locator('.composer button.btn.pri').click();
  await page.waitForFunction(() => document.querySelectorAll('.chatlog .bub.them:not(.typing)').length >= 1, null, { timeout: 10000 });
  await page.locator('.composer button[title="Suggest replies"]').click();
  await page.locator('.sugg .rc').first().waitFor({ timeout: 10000 });
  await page.locator('.sugg .rc').first().locator('button.more').click();
  assert.equal(await page.locator('.menu .menu-i', { hasText: 'I sent this' }).count(), 0, 'no "I sent this" in simulation');
  await page.keyboard.press('Escape');
  assert.equal((await msgs(pid)).length, before, 'real history unchanged');
  assert.ok(await page.locator('.practice-seg').isVisible(), 'practice switcher on cover screen');
  await shot('06-simulation-cover');
});

await check('07 Timed drill: expiry while pressing Check gives one result and one FSRS update', async () => {
  await go('train');
  const r0 = await dbg(() => window.__debug.app.reviews.length);
  if (!(await dbg(() => window.__debug.app.cards.length))) {
    await dbg(() => { window.__debug.app.cards.push({ id: 'c_t', type: 'sentence', front: 'cumartesi olur', fsrs: { due: Date.now() - 1000, stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0, reps: 0, lapses: 0, state: 0, last_review: null, learning_steps: 0 }, stats: { retention: [], improv: [] }, timedWindow: 3, createdAt: Date.now() }); window.__debug.persist('cards'); window.__ui.refresh(); });
  }
  await page.locator('select').filter({ hasText: 'Mixed' }).selectOption('timed');
  await page.locator('button', { hasText: /Start session|Practise anyway/ }).first().click();
  await page.locator('.drill textarea').fill('cumartesi uyar');
  await page.waitForTimeout(2950);
  await page.locator('.drill button', { hasText: 'Check' }).click().catch(() => {});
  await page.locator('.grade .score').first().waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.result').count(), 1, 'one result');
  await page.locator('.rate.good').click();
  await page.locator('.rate.good').click({ timeout: 500 }).catch(() => {});
  await page.waitForTimeout(200);
  assert.equal(await dbg(() => window.__debug.app.reviews.length) - r0, 1, 'one FSRS update');
});

await check('07b "Me first" hides suggestions until you write your own', async () => {
  await go('respond');
  if (await page.locator('.msgbar').isVisible()) await page.locator('.msgbar button').click();
  await page.locator('textarea.inp.big').fill('pazar kahvaltı?');
  if (!(await page.locator('.reply-settings').evaluate((d) => d.open))) await page.locator('.reply-settings > summary').click();
  await page.locator('.reply-settings label.switch', { hasText: 'Me first' }).locator('input').check();
  await btn('Generate').click();
  await page.locator('.firstme').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('.rc').count(), 0, 'suggestions hidden');
  await shot('07b-me-first');
  await page.locator('.firstme textarea').fill('olur, 11 gibi?');
  await page.locator('.firstme button', { hasText: 'Compare' }).click();
  assert.ok(await page.locator('.mine-card').isVisible());
  assert.ok(await page.locator('.rc').count() >= 1);
  await page.locator('.msgbar button').click().catch(() => {});
  await page.locator('.reply-settings label.switch', { hasText: 'Me first' }).locator('input').uncheck();
});

await check('08 Errors: quota, broken output and a cut stream are explained, no stale cards', async () => {
  await go('respond');
  for (const [mode, rx] of [['quota', /Rate limited|quota/i], ['broken', /.+/], ['cut', /.+/]]) {
    if (await page.locator('.msgbar').isVisible()) await page.locator('.msgbar button').click();
    await page.locator('textarea.inp.big').fill('test ' + mode);
    mockCtl.fail = mode;
    await btn('Generate').click();
    await page.locator('.out-replies .err').first().waitFor({ timeout: 30000 });
    assert.match(await page.locator('.out-replies .err').first().textContent(), rx);
    assert.equal(await page.locator('.rc').count(), 0, 'no stale cards with the error');
    mockCtl.fail = null;
  }
  await page.locator('.out-replies button', { hasText: 'Retry' }).click();
  await page.locator('.rc').first().waitFor({ timeout: 15000 });
});

await check('08b Opening panels, switching language or folding starts no paid calls', async () => {
  const n = mockLog.length;
  await go('home'); await go('personas'); await go('train'); await go('branches'); await go('twin'); await go('settings');
  await page.locator('button.lang-btn').click(); await page.waitForTimeout(150); await page.locator('button.lang-btn').click();
  await page.setViewportSize({ width: 884, height: 1004 }); await page.waitForTimeout(150); await page.setViewportSize({ width: 384, height: 844 });
  await page.locator('.cp-btn').click(); await page.waitForTimeout(150); await page.locator('.copilot .ib').last().click();
  assert.equal(mockLog.filter((x, i) => i >= n && x.path === '/v1/messages').length, 0);
});

// ---------------------------------------------------------------- 09 layout matrix
const SCREENS = ['home', 'respond', 'personas', 'simulate', 'branches', 'train', 'twin', 'settings'];
for (const [w, hh, label] of [[320, 700, '320'], [360, 780, '360'], [384, 844, '384'], [768, 1024, '768'], [884, 1004, '884'], [844, 384, 'landscape']]) {
  await check(`09 Layout ${label}px: no horizontal overflow, top bar fits, TR + EN`, async () => {
    await page.setViewportSize({ width: w, height: hh });
    for (const L of ['tr', 'en']) {
      const cur = await dbg(() => window.__debug.app.settings.uiLang);
      if (cur !== L) { await page.locator('button.lang-btn').click(); await page.waitForTimeout(150); }
      for (const r of SCREENS) {
        await go(r);
        const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, top: (() => { const t = document.querySelector('.top'); return t.scrollWidth - t.clientWidth; })() }));
        assert.ok(o.sw <= o.cw + 1, `${L} ${r}: page overflows (${o.sw} > ${o.cw})`);
        assert.ok(o.top <= 1, `${L} ${r}: top bar overflows by ${o.top}px`);
        if (w === 320 || label === 'landscape' || w === 884) await shot(`09-${label}-${L}-${r}`);
      }
    }
  });
}

await check('09b Large text (130%), long names and OLED theme still fit at 320px', async () => {
  await page.setViewportSize({ width: 320, height: 700 });
  await dbg(() => { const p = window.__debug.app.personas[0]; p.name = 'Konstantinopolitanizmus Çağlayangil-Ertuğrul'; window.__debug.app.settings.theme = 'oled'; window.__debug.persist('personas'); window.__debug.persist('settings'); });
  await page.addStyleTag({ content: 'html { font-size: 130% !important; } body { zoom: 1.3; }' });
  for (const r of ['home', 'respond', 'personas']) {
    await go(r);
    const top = await page.evaluate(() => { const t = document.querySelector('.top'); return t.scrollWidth - t.clientWidth; });
    assert.ok(top <= 1, `${r}: top bar overflows by ${top}px`);
  }
  await shot('09b-320-largetext-longname');
});

await check('No console errors', async () => { assert.deepEqual(errors, []); });

const pass = results.filter((r) => r[0] === '✓').length;
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
console.log(`\n${pass}/${results.length} v1.2 checks passed`);
await browser.close(); web.close();
process.exit(pass === results.length ? 0 : 1);
