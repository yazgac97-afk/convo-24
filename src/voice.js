// Speech input: Android's own recogniser on the phone (native plugin), Web Speech API in browsers.
import { registerPlugin } from '@capacitor/core';
import { isNative } from './store.js';
import { app } from './state.js';

const Voice = registerPlugin('Voice');

export const voiceAvailable = () => isNative() || !!(window.SpeechRecognition || window.webkitSpeechRecognition);

export function speechLang(lang) {
  const l = lang && lang !== 'auto' ? lang : app.settings.uiLang;
  return l === 'tr' ? 'tr-TR' : 'en-GB';
}

/** Resolves to the recognised text ('' if cancelled). */
export async function listen(lang, prompt = '') {
  if (isNative()) {
    const r = await Voice.listen({ lang: speechLang(lang), prompt });
    return r?.text || '';
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) throw new Error('speech-unavailable');
  return new Promise((resolve, reject) => {
    const rec = new SR();
    rec.lang = speechLang(lang); rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onresult = (e) => resolve(e.results[0][0].transcript);
    rec.onerror = (e) => (e.error === 'no-speech' || e.error === 'aborted' ? resolve('') : reject(new Error(e.error)));
    rec.onend = () => resolve('');
    rec.start();
  });
}
