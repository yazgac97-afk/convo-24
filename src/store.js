// Persistent, encrypted local storage.
//
// Everything the app keeps (personas, messages, memories, cards, settings…) is stored in IndexedDB
// as AES-GCM ciphertext. The 256-bit data key is protected in one of three ways:
//   • passphrase lock on  → key wrapped with a PBKDF2(SHA-256, 310k) key derived from the passphrase
//   • Android (no lock)   → key wrapped by the Android Keystore (SecureStore plugin, hardware-backed where available)
//   • browser (no lock)   → non-extractable CryptoKey kept in IndexedDB
// API keys never live in the data collections on Android: they go straight to the SecureStore plugin.
import { Capacitor, registerPlugin } from '@capacitor/core';

const SecureStore = registerPlugin('SecureStore');
export const isNative = () => Capacitor.isNativePlatform();

const DB_NAME = 'convo24';
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('meta'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(store, mode);
    const s = tx.objectStore(store);
    const out = fn(s);
    tx.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    tx.onerror = () => rej(tx.error);
  });
}
const metaGet = (k) => idb('meta', 'readonly', (s) => s.get(k));
const metaSet = (k, v) => idb('meta', 'readwrite', (s) => s.put(v, k));
const kvGet = (k) => idb('kv', 'readonly', (s) => s.get(k));
const kvSet = (k, v) => idb('kv', 'readwrite', (s) => s.put(v, k));
const kvDel = (k) => idb('kv', 'readwrite', (s) => s.delete(k));
const kvKeys = () => idb('kv', 'readonly', (s) => s.getAllKeys());

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let dataKey = null; // CryptoKey (AES-GCM)

async function encryptJSON(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dataKey, enc.encode(JSON.stringify(obj)));
  return { v: 1, iv: b64(iv), ct: b64(ct) };
}
async function decryptJSON(rec) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, dataKey, unb64(rec.ct));
  return JSON.parse(dec.decode(pt));
}
async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const importRaw = (raw) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

/** Returns 'ready' | 'locked'. */
export async function openStore() {
  const mode = await metaGet('keyMode');
  if (mode === 'pass') return 'locked';
  if (mode === 'android') {
    const r = await SecureStore.get({ key: 'dataKey' }).catch(() => null);
    if (r?.value) { dataKey = await importRaw(unb64(r.value)); return 'ready'; }
    throw new Error('Android Keystore could not unwrap the data key');
  }
  if (mode === 'web') { dataKey = await metaGet('webKey'); return 'ready'; }
  // first run
  const raw = crypto.getRandomValues(new Uint8Array(32));
  if (isNative()) {
    await SecureStore.set({ key: 'dataKey', value: b64(raw) });
    await metaSet('keyMode', 'android');
  } else {
    await metaSet('webKey', await importRaw(raw));
    await metaSet('keyMode', 'web');
  }
  dataKey = await importRaw(raw);
  return 'ready';
}

export async function unlock(pass) {
  const w = await metaGet('wrapped');
  const k = await deriveKey(pass, unb64(w.salt));
  try {
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.iv) }, k, unb64(w.ct));
    dataKey = await importRaw(raw);
    return true;
  } catch { return false; }
}

export const lockEnabled = async () => (await metaGet('keyMode')) === 'pass';

/** Turn passphrase lock on (re-encrypts every collection under a fresh key) or off (pass = null). */
export async function setPassphrase(pass) {
  const all = await loadAllRaw();
  const raw = crypto.getRandomValues(new Uint8Array(32));
  if (pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const k = await deriveKey(pass, salt);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, raw);
    await metaSet('wrapped', { salt: b64(salt), iv: b64(iv), ct: b64(ct) });
    await metaSet('keyMode', 'pass');
    if (isNative()) await SecureStore.remove({ key: 'dataKey' }).catch(() => {});
  } else if (isNative()) {
    await SecureStore.set({ key: 'dataKey', value: b64(raw) });
    await metaSet('keyMode', 'android');
  } else {
    await metaSet('webKey', await importRaw(raw));
    await metaSet('keyMode', 'web');
  }
  dataKey = await importRaw(raw);
  for (const [k, v] of Object.entries(all)) await kvSet(k, await encryptJSON(v));
}

async function loadAllRaw() {
  const out = {};
  for (const k of await kvKeys()) out[k] = await decryptJSON(await kvGet(k));
  return out;
}

// ---- collections (kept in memory, written back debounced) --------------------
const cache = new Map();
const dirty = new Set();
let flushTimer = null;

export async function load(name, fallback) {
  if (cache.has(name)) return cache.get(name);
  const rec = await kvGet(name);
  const v = rec ? await decryptJSON(rec) : structuredClone(fallback);
  cache.set(name, v);
  return v;
}
export function get(name) { return cache.get(name); }
export function save(name, value) {
  if (value !== undefined) cache.set(name, value);
  dirty.add(name);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 400);
}
export async function flush() {
  clearTimeout(flushTimer);
  const names = [...dirty]; dirty.clear();
  for (const n of names) await kvSet(n, await encryptJSON(cache.get(n)));
}
export async function remove(name) { cache.delete(name); dirty.delete(name); await kvDel(name); }
window.addEventListener('pagehide', () => { flush(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

/** Backups never carry API keys (on Android they live in the Keystore anyway; in the browser they are left out here). */
export async function exportAll() { await flush(); const all = await loadAllRaw(); delete all.secrets; return all; }
export async function importAll(obj) {
  for (const [k, v] of Object.entries(obj)) { if (k === 'secrets') continue; cache.set(k, v); await kvSet(k, await encryptJSON(v)); }
}
export async function wipeAll() {
  cache.clear(); dirty.clear();
  for (const k of await kvKeys()) await kvDel(k);
  if (isNative()) for (const p of ['anthropic', 'openai', 'gemini', 'local']) await SecureStore.remove({ key: 'api:' + p }).catch(() => {});
}
/** Encrypted backup file: AES-GCM under a key derived from a backup password. */
export async function backupBlob(pass) {
  const data = await exportAll();
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await deriveKey(pass, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify(data)));
  return JSON.stringify({ app: 'convo-24', v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) });
}
export async function restoreBlob(text, pass) {
  const o = JSON.parse(text);
  const k = await deriveKey(pass, unb64(o.salt));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, k, unb64(o.ct));
  await importAll(JSON.parse(dec.decode(pt)));
}

// ---- secrets (API keys) ---------------------------------------------------------
export async function getSecret(name) {
  if (isNative()) { const r = await SecureStore.get({ key: 'api:' + name }).catch(() => null); return r?.value || ''; }
  const s = await load('secrets', {}); return s[name] || '';
}
export async function setSecret(name, value) {
  if (isNative()) {
    if (value) await SecureStore.set({ key: 'api:' + name, value }); else await SecureStore.remove({ key: 'api:' + name }).catch(() => {});
    return;
  }
  const s = await load('secrets', {}); if (value) s[name] = value; else delete s[name]; save('secrets', s);
}
