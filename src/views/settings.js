// Settings: language, themes, AI providers & model routing, privacy/encryption, usage.
import { h, clear, toast, seg, confirmBox, modal, download, readFile, spinner } from '../util.js';
import { t } from '../i18n.js';
import { app, persist } from '../state.js';
import * as store from '../store.js';
import { PROVIDERS, TASKS, listModels, testProvider, explain } from '../ai/providers.js';
import { resetCopilot } from './copilot.js';

export async function render(main, ui) {
  const st = app.settings;
  main.append(h('h1.title', t('nav_settings')));
  const col1 = h('div.col'), col2 = h('div.col');
  main.append(h('div.split.settings', col1, col2));

  // --- appearance
  col1.append(panel(t('appearance'),
    row(t('ui_lang'), seg([{ value: 'en', label: 'English' }, { value: 'tr', label: 'Türkçe' }], st.uiLang, (v) => { st.uiLang = v; persist('settings'); ui.applyPrefs(); resetCopilot(); ui.refresh(); })),
    row(t('theme'), seg(['dark', 'light', 'hybrid', 'oled'].map((x) => ({ value: x, label: t('th_' + x) })), st.theme, (v) => { st.theme = v; persist('settings'); ui.applyPrefs(); })),
    row(t('default_mode'), seg(['FAST', 'ADVANCED', 'DEEP'].map((m) => ({ value: m, label: m })), st.mode, (v) => { st.mode = v; persist('settings'); ui.refresh(); })),
    h('p.small.muted', t('modes_explained')),
    h('label.switch', h('input', { type: 'checkbox', checked: st.stream !== false, onchange: (e) => { st.stream = e.target.checked; persist('settings'); } }), h('span', t('streaming')))));

  // --- providers
  const prov = h('div');
  for (const [id, P] of Object.entries(PROVIDERS)) prov.append(await providerBox(id, P));
  col1.append(panel(t('ai_providers'), h('p.small.muted', t('providers_intro')), prov));

  // --- routing
  const rt = h('div.routing');
  const drawRouting = () => clear(rt).append(TASKS.map((task) => {
    const r = st.routing[task];
    const models = [...new Set([...(PROVIDERS[r.provider].suggested || []), ...(st.providers[r.provider].models || [])])];
    const listId = 'ml_' + task;
    return h('div.rt-row',
      h('div', h('b', t('task_' + task)), h('small.muted', t('task_' + task + '_d'))),
      h('select.inp.sm', { onchange: (e) => { r.provider = e.target.value; r.model = PROVIDERS[r.provider].suggested[0] || st.providers[r.provider].models[0] || ''; persist('settings'); drawRouting(); } },
        Object.entries(PROVIDERS).map(([k, P]) => h('option', { value: k, selected: r.provider === k }, P.label))),
      h('input.inp.sm', { list: listId, value: r.model, placeholder: t('model_id'), onchange: (e) => { r.model = e.target.value.trim(); persist('settings'); } }),
      h('datalist', { id: listId }, models.map((m) => h('option', { value: m }))));
  }));
  drawRouting();
  col1.append(panel(t('model_routing'), h('p.small.muted', t('routing_intro')), rt));

  // --- privacy
  const locked = await store.lockEnabled();
  const names = h('input.inp', { value: (st.anonNames || []).join(', '), placeholder: t('anon_names_ph'), onchange: (e) => { st.anonNames = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); persist('settings'); } });
  col2.append(panel(t('privacy'),
    h('p.small.muted', t('privacy_intro')),
    h('label.switch', h('input', { type: 'checkbox', checked: st.anonymize, onchange: (e) => { st.anonymize = e.target.checked; persist('settings'); } }), h('span', t('anonymize')), h('small.muted', t('anonymize_d'))),
    h('label.fld', h('span', t('anon_names')), names),
    h('label.switch', h('input', { type: 'checkbox', checked: !!st.hidePreviews, onchange: (e) => { st.hidePreviews = e.target.checked; persist('settings'); } }), h('span', t('hide_previews')), h('small.muted', t('hide_previews_d'))),
    h('div.lbl', t('encryption')),
    h('p.small', locked ? t('enc_pass_on') : store.isNative() ? t('enc_android') : t('enc_web')),
    h('div.row.btns',
      h('button.btn', { onclick: () => setPass(ui, locked) }, locked ? t('change_or_remove_pass') : t('set_pass')),
      h('button.btn', { onclick: exportBackup }, '⇡ ' + t('export_backup')),
      h('button.btn', { onclick: () => importBackup(ui) }, '⇣ ' + t('import_backup'))),
    h('div.row.btns', h('button.btn.danger', { onclick: () => wipe() }, t('delete_all')))));

  // --- training
  const tmin = h('input.inp.sm', { type: 'number', min: 2, max: 30, value: st.timed?.min ?? 3, onchange: (e) => { st.timed.min = +e.target.value; persist('settings'); } });
  const tmax = h('input.inp.sm', { type: 'number', min: 3, max: 60, value: st.timed?.max ?? 15, onchange: (e) => { st.timed.max = +e.target.value; persist('settings'); } });
  const goal = h('input.inp.sm', { type: 'number', min: 1, max: 200, value: st.dailyGoal ?? 10, onchange: (e) => { st.dailyGoal = Math.max(1, +e.target.value || 10); persist('settings'); } });
  col2.append(panel(t('training'), row(t('timed_window'), h('span.row', tmin, '–', tmax, ' s')), row(t('daily_goal'), goal)));

  // --- usage
  const u = app.usage;
  const days = Object.keys(u.byDay).sort().slice(-7);
  col2.append(panel(t('usage'),
    h('p.small.muted', t('usage_intro')),
    h('div.stats', h('div.stat', h('b', fmtK(u.total.in)), h('small', t('tok_in'))), h('div.stat', h('b', fmtK(u.total.out)), h('small', t('tok_out'))), h('div.stat', h('b', String(u.total.calls)), h('small', t('calls')))),
    h('table.tbl', h('tr', h('th', t('day')), h('th', t('tok_in')), h('th', t('tok_out')), h('th', t('calls'))), days.map((d) => h('tr', h('td', d), h('td', fmtK(u.byDay[d].in)), h('td', fmtK(u.byDay[d].out)), h('td', u.byDay[d].calls)))),
    u.byTask ? h('table.tbl', h('tr', h('th', t('task')), h('th', t('tok_in')), h('th', t('tok_out')), h('th', t('calls'))), Object.entries(u.byTask).filter(([k]) => !k.startsWith('_')).map(([k, v]) => h('tr', h('td', t('task_' + k)), h('td', fmtK(v.in)), h('td', fmtK(v.out)), h('td', v.calls)))) : null,
    u.byModel ? h('table.tbl', h('tr', h('th', t('model')), h('th', t('tok_in')), h('th', t('tok_out')), h('th', t('calls'))), Object.entries(u.byModel).map(([k, v]) => h('tr', h('td', k, v.est ? h('small.muted', ' *') : null), h('td', fmtK(v.in)), h('td', fmtK(v.out)), h('td', v.calls)))) : null,
    u.byModel && Object.values(u.byModel).some((v) => v.est) ? h('p.small.muted', '* ' + t('usage_est_note')) : null,
    h('button.btn.sm', { onclick: async () => { if (await confirmBox(t('reset_usage'), t('reset_usage_q'))) { app.usage = { byDay: {}, total: { in: 0, out: 0, calls: 0 } }; persist('usage'); ui.refresh(); } } }, t('reset_usage'))));

  col2.append(h('p.small.muted.center', 'Convo 24 · v' + (import.meta.env.VITE_APP_VERSION || '1.0.0')));
}

const fmtK = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
const panel = (title, ...kids) => h('section.panel', h('div.panel-h', title), h('div.panel-b', ...kids));
const row = (label, ctl) => h('div.set-row', h('span', label), ctl);

async function providerBox(id, P) {
  const cfg = app.settings.providers[id];
  const has = !!(await store.getSecret(id));
  const key = h('input.inp', { type: 'password', autocomplete: 'off', placeholder: has ? '•••••••• ' + t('key_saved') : (P.needsKey ? t('api_key') : t('api_key_optional')) });
  const base = h('input.inp.sm', { value: cfg.base, onchange: (e) => { cfg.base = e.target.value.trim(); persist('settings'); } });
  const status = h('div.small');
  const models = h('div.small.muted', cfg.models?.length ? `${cfg.models.length} ${t('models_loaded')}` : '');
  return h('details.prov' + (has ? '.ok' : ''), has || id === 'anthropic' ? { open: id === 'anthropic' } : {},
    h('summary', h('b', P.label), h('span.badge.' + (has ? 'observed' : 'dim'), has ? t('configured') : t('not_set'))),
    h('div.form',
      h('label.fld', h('span', t('api_key')), key),
      h('label.fld', h('span', t('base_url')), base),
      id === 'local' ? h('p.small.muted', t('local_help')) : null,
      h('div.row.btns',
        h('button.btn.sm.pri', { onclick: async () => { await store.setSecret(id, key.value.trim()); const ok = !!key.value.trim(); key.value = ''; toast(t('key_stored')); status.textContent = t('key_stored'); const b = key.closest('details').querySelector('summary .badge'); if (b && ok) { b.className = 'badge observed'; b.textContent = t('configured'); } } }, t('save_key')),
        has ? h('button.btn.sm', { onclick: async () => { await store.setSecret(id, ''); toast(t('key_removed')); status.textContent = t('key_removed'); } }, t('remove_key')) : null,
        h('button.btn.sm', { onclick: async () => {
          clear(status).append(spinner(''));
          try { const ids = await listModels(id); clear(status).append(t('models_n', { n: ids.length })); models.textContent = ids.slice(0, 30).join(', ') + (ids.length > 30 ? ' …' : ''); } catch (e) { clear(status).append(h('span.risk', explain(e, t))); }
        } }, t('load_models')),
        h('button.btn.sm', { onclick: async () => {
          const r = app.settings.routing;
          const model = Object.values(r).find((x) => x.provider === id)?.model || P.suggested[0] || cfg.models?.[0];
          if (!model) { status.textContent = t('pick_model_first'); return; }
          clear(status).append(spinner(t('testing') + ' ' + model));
          try { const res = await testProvider(id, model); clear(status).append(h('span.ok', `✓ ${model} · ${res.ms} ms · “${res.text}”`)); } catch (e) { clear(status).append(h('span.risk', explain(e, t))); }
        } }, t('test'))),
      status, models));
}

async function setPass(ui, locked) {
  const p1 = h('input.inp', { type: 'password', placeholder: t('new_pass'), autocomplete: 'new-password' });
  const p2 = h('input.inp', { type: 'password', placeholder: t('repeat_pass'), autocomplete: 'new-password' });
  const actions = [{ label: t('cancel'), value: null }];
  if (locked) actions.push({ label: t('remove_pass'), value: 'remove', danger: true });
  actions.push({ label: t('save'), value: 'set', primary: true });
  const v = await modal(t('set_pass'), h('div.form', h('p.small.muted', t('pass_warning')), p1, p2), actions);
  if (v === 'remove') { await store.setPassphrase(null); toast(t('pass_removed')); ui.refresh(); return; }
  if (v !== 'set') return;
  if (p1.value.length < 6 || p1.value !== p2.value) { toast(t('pass_mismatch'), 'warn'); return; }
  await store.flush();
  await store.setPassphrase(p1.value);
  toast(t('pass_set')); ui.refresh();
}

async function exportBackup() {
  const p = h('input.inp', { type: 'password', placeholder: t('backup_pass'), autocomplete: 'new-password' });
  const v = await modal(t('export_backup'), h('div.form', h('p.small.muted', t('backup_info')), p), [{ label: t('cancel'), value: null }, { label: t('export'), value: () => p.value, primary: true }]);
  if (!v) return;
  download(`convo24-backup-${new Date().toISOString().slice(0, 10)}.c24`, await store.backupBlob(v), 'application/octet-stream');
}

async function importBackup(ui) {
  const f = h('input', { type: 'file', accept: '.c24,application/octet-stream,application/json,*/*' });
  f.onchange = async () => {
    const file = f.files[0]; if (!file) return;
    const p = h('input.inp', { type: 'password', placeholder: t('backup_pass') });
    const pass = await modal(t('import_backup'), h('div.form', h('p.small', file.name), p), [{ label: t('cancel'), value: null }, { label: t('import'), value: () => p.value, primary: true }]);
    if (!pass) return;
    try { await store.restoreBlob(await readFile(file), pass); toast(t('backup_restored')); setTimeout(() => location.reload(), 600); } catch { toast(t('backup_failed'), 'err'); }
  };
  f.click();
}

async function wipe() {
  if (!(await confirmBox(t('delete_all'), t('delete_all_q'), true))) return;
  if (!(await confirmBox(t('delete_all'), t('delete_all_q2'), true))) return;
  await store.wipeAll();
  location.hash = '#/home'; location.reload();
}
