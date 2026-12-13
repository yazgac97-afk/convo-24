// Phone integrations: receiving shares from WhatsApp/Instagram/gallery, the Android share sheet, clipboard.
import { registerPlugin } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Clipboard } from '@capacitor/clipboard';
import { App as CapApp } from '@capacitor/app';
import { isNative } from './store.js';
import { toast, copyText } from './util.js';
import { t } from './i18n.js';

const Inbox = registerPlugin('Inbox');

/** Sends a reply out through the Android share sheet (WhatsApp, Instagram, SMS…). */
export async function shareText(text) {
  try {
    if (isNative()) { await Share.share({ text, dialogTitle: t('send_via') }); return; }
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch (e) { if (/cancel/i.test(String(e?.message))) return; }
  copyText(text);
}

export async function pasteText() {
  try {
    if (isNative()) { const r = await Clipboard.read(); return r?.type?.startsWith('text') || r?.value ? (r.value || '') : ''; }
    return await navigator.clipboard.readText();
  } catch { toast(t('paste_failed'), 'warn'); return ''; }
}

/** Calls onShared({text, images}) for anything shared to the app now or later. */
export function listenForShares(onShared) {
  if (!isNative()) return;
  const take = async () => {
    try { const r = await Inbox.take(); if (r && (r.text || r.images?.length)) onShared(r); } catch { /* ignore */ }
  };
  take();
  CapApp.addListener('resume', take);
  Inbox.addListener('shared', () => take());
}

export function b64ToFile(img, i) {
  const bin = atob(img.data); const arr = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
  return new File([arr], `shared-${i + 1}.${(img.mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`, { type: img.mime, lastModified: Date.now() + i });
}
