// Sample mode: a clearly marked, fully offline demo with a synthetic person and synthetic chat.
// Nothing here reaches the network; one tap removes all of it.
import { app, persist, newPersona, addMessages, addMemory, setTrait, setActive, deletePersona } from './state.js';

const DATA = {
  tr: {
    name: 'Örnek · Deniz',
    chat: [['them', 'cumartesi caz var, gelir misin?'], ['me', 'hangi mekân?'], ['them', 'Nardis. 21:00 gibi başlıyor'], ['me', 'güzel, düşüneyim'], ['them', 'düşünme çok, kontenjan az 😄']],
    traits: { style: 'Kısa, rahat mesajlar; arada emoji', humor: 'Hafif takılmayı seviyor' },
    memory: 'Caz konserlerinden hoşlandığını söyledi',
    incoming: 'cumartesi gidiyor muyuz o zaman?',
    replies: [
      { category: 'effortless', intent: 'Kabul', text: 'Gidiyoruz. Biletleri ben alayım mı?', why: 'Net bir evet ve küçük bir sorumluluk teklifi.', technique: 'Kısa onay + somut adım', risk: 'Bilet alacağını söylüyor; emin değilsen çıkar.' },
      { category: 'witty', intent: 'Kabul, şakayla', text: 'Kontenjanı kapmadan yer ayırdım say.', why: 'Onun “kontenjan az” şakasına geri dönüyor.', technique: 'Geri çağırma (callback)' },
      { category: 'direct', intent: 'Netleştir', text: 'Henüz emin değilim, cuma akşamı netleştireyim mi?', why: 'Belirsizliği koruyor, söz vermiyor.', technique: 'Zaman kazandıran açık soru' },
    ],
  },
  en: {
    name: 'Sample · Dana',
    chat: [['them', 'jazz on saturday, you in?'], ['me', 'which place?'], ['them', 'the Blue Room. starts around 9'], ['me', 'sounds good, let me think'], ['them', "don't think too long, seats are limited 😄"]],
    traits: { style: 'Short, relaxed messages; the odd emoji', humor: 'Likes light teasing' },
    memory: 'Said she enjoys jazz gigs',
    incoming: 'so are we going saturday?',
    replies: [
      { category: 'effortless', intent: 'Accept', text: "We're going. Want me to grab the tickets?", why: 'A clear yes plus a small offer.', technique: 'Short yes + concrete step', risk: 'Promises tickets — drop it if you are not sure.' },
      { category: 'witty', intent: 'Accept, playful', text: 'Consider my seat claimed before the rush.', why: 'Calls back her “seats are limited” joke.', technique: 'Callback' },
      { category: 'direct', intent: 'Clarify', text: "Not sure yet — can I confirm by Friday evening?", why: 'Keeps the uncertainty, makes no promise.', technique: 'Open question that buys time' },
    ],
  },
};
const lang = () => (app.settings.uiLang === 'tr' ? 'tr' : 'en');

export const isSample = () => !!app.settings.sample;
export function sampleIncoming() { return DATA[lang()].incoming; }

export async function startSample() {
  const d = DATA[lang()];
  const p = newPersona(d.name);
  p.sample = true; p.consent = true; p.language = lang();
  const t0 = Date.now() - 3600e3;
  await addMessages(p.id, d.chat.map(([sender, text], i) => ({ ts: t0 + i * 60e3, sender, text, source: 'sample', seq: i })));
  for (const [k, v] of Object.entries(d.traits)) setTrait(p, k, { value: v, kind: 'observed', confidence: 'medium', evidence: [] });
  addMemory(p.id, d.memory, 'preference', 'observed');
  app.settings.sample = { personaId: p.id }; app.settings.welcomed = true;
  setActive(p.id);
  persist('personas'); persist('settings');
  return p;
}

/** Canned replies for the sample message (no model call). */
export function sampleReplies() { return DATA[lang()].replies.map((r) => ({ ...r, length: 'short' })); }

export async function clearSample() {
  const pid = app.settings.sample?.personaId;
  if (pid) {
    await deletePersona(pid);
    app.gens = app.gens.filter((g) => g.personaId !== pid); persist('gens');
    app.cards = app.cards.filter((c) => !c.sample); persist('cards');
  }
  app.settings.sample = false;
  if (app.settings.activePersona === pid) app.settings.activePersona = app.personas[0]?.id || null;
  persist('settings');
}
