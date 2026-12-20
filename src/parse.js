// Conversation import: WhatsApp (Android/iOS, TR/EN date formats), Instagram & Telegram JSON
// exports, copied "Name: text" dialogue, SMS copies, plus a reversible anonymiser.

const WA = /^‎?\[?(\d{1,4})[./-](\d{1,2})[./-](\d{2,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?[\s ]*([AaPp]\.?\s?[Mm]\.?)?\]?\s*(?:[-–]\s*)?([^:\n]{1,60}?):\s?([\s\S]*)$/;
const WA_SYS = /^‎?\[?\d{1,4}[./-]\d{1,2}[./-]\d{2,4},?\s+\d{1,2}[:.]\d{2}/;

function year(y) { y = +y; return y < 100 ? 2000 + y : y; }

export function parseWhatsApp(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const raw = [];
  let dayFirst = null;
  for (const line of lines) {
    const m = line.match(WA);
    if (m) {
      raw.push(m);
      if (+m[1] > 12 && +m[1] <= 31) dayFirst = true;
      else if (+m[2] > 12 && dayFirst === null) dayFirst = false;
      if (line.includes('.') && line.indexOf('.') < 6) dayFirst = dayFirst ?? true;
    }
  }
  if (!raw.length) return null;
  if (dayFirst === null) dayFirst = true;
  const out = [];
  let seq = 0;
  for (const line of lines) {
    const m = line.match(WA);
    if (!m) {
      if (out.length && line.trim() && !WA_SYS.test(line)) out[out.length - 1].text += '\n' + line;
      continue;
    }
    let [, a, b, c, hh, mm, ss, ap, sender, body] = m;
    let d, mo, y;
    if (a.length === 4) { y = +a; mo = +b; d = +c; } else if (dayFirst) { d = +a; mo = +b; y = year(c); } else { mo = +a; d = +b; y = year(c); }
    let H = +hh;
    if (ap) { const pm = /p/i.test(ap); if (pm && H < 12) H += 12; if (!pm && H === 12) H = 0; }
    const ts = new Date(y, mo - 1, d, H, +mm, +(ss || 0)).getTime();
    body = body.replace(/‎/g, '');
    if (/^<(Media omitted|Medya dahil edilmedi)>$|^(image|video|audio|sticker) omitted$|görüntü dahil edilmedi/i.test(body.trim())) body = '[media]';
    out.push({ ts, sender: sender.replace(/‎/g, '').trim(), text: body, seq: seq++ });
  }
  return out;
}

const fixMojibake = (s) => { try { return decodeURIComponent(escape(s)); } catch { return s; } };

export function parseJSONExport(text) {
  let j; try { j = JSON.parse(text); } catch { return null; }
  // Instagram / Facebook Messenger: { participants, messages: [{ sender_name, timestamp_ms, content }] }
  if (Array.isArray(j.messages) && j.messages[0] && 'timestamp_ms' in j.messages[0]) {
    return j.messages.filter((m) => m.content).map((m, i) => ({
      ts: m.timestamp_ms, sender: fixMojibake(m.sender_name || '?'), text: fixMojibake(m.content), seq: i,
    })).sort((a, b) => a.ts - b.ts);
  }
  // Telegram: { messages: [{ from, date, text }] }
  if (Array.isArray(j.messages) && j.messages[0] && 'date' in j.messages[0]) {
    return j.messages.filter((m) => m.type !== 'service' && m.text).map((m, i) => ({
      ts: new Date(m.date).getTime(), sender: m.from || '?',
      text: Array.isArray(m.text) ? m.text.map((x) => typeof x === 'string' ? x : x.text).join('') : m.text, seq: i,
    }));
  }
  return null;
}

/** "Name: text" lines. Lines without a speaker continue the previous message (or follow `unlabeled`). */
export function parseLabeled(text, unlabeled = 'continue') {
  const out = []; let seq = 0; let alt = 'them';
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const m = line.match(/^(?:\[?(\d{1,2}[:.]\d{2})\]?\s*)?([^:]{1,40}?):\s+(.+)$/);
    if (m && !/^https?$/i.test(m[2])) { out.push({ ts: null, sender: m[2].trim(), text: m[3], seq: seq++, time: m[1] }); continue; }
    if (unlabeled === 'continue' && out.length) out[out.length - 1].text += '\n' + line;
    else if (unlabeled === 'alternate') { out.push({ ts: null, sender: alt, text: line, seq: seq++ }); alt = alt === 'them' ? 'me' : 'them'; }
    else out.push({ ts: null, sender: unlabeled === 'me' ? 'me' : 'them', text: line, seq: seq++ });
  }
  return out;
}

/** Detects the format and parses. Returns { format, messages }. */
export function parseAny(text, unlabeled = 'continue') {
  const t = text.trim();
  if (t.startsWith('{') || t.startsWith('[')) { const j = parseJSONExport(t); if (j) return { format: 'json', messages: j }; }
  const wa = parseWhatsApp(t); if (wa && wa.length) return { format: 'whatsapp', messages: wa };
  return { format: 'labeled', messages: parseLabeled(t, unlabeled) };
}

export function senders(msgs) {
  const c = new Map(); for (const m of msgs) c.set(m.sender, (c.get(m.sender) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]);
}

/** Assign timestamps to undated messages so they sort after existing history, keeping their order. */
export function stampUndated(msgs, baseTs = Date.now()) {
  let n = 0; for (const m of msgs) if (!m.ts) { m.ts = baseTs + (n++) * 1000; m.undated = true; }
  return msgs;
}

// ---- PDF text --------------------------------------------------------------------
export async function pdfText(buffer) {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const c = await p.getTextContent();
    let last = null, line = '', lines = [];
    for (const it of c.items) {
      const y = Math.round(it.transform[5]);
      if (last !== null && Math.abs(y - last) > 2) { lines.push(line); line = ''; }
      line += it.str; last = y;
      if (it.hasEOL) { lines.push(line); line = ''; last = null; }
    }
    if (line) lines.push(line);
    pages.push(lines.join('\n'));
  }
  return pages.join('\n');
}

// ---- anonymiser (reversible) ---------------------------------------------------------
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export class Anonymizer {
  constructor(names = []) {
    this.map = new Map(); this.rev = new Map(); this.n = 0;
    this.names = [...new Set(names.filter((x) => x && x.trim().length > 1).map((x) => x.trim()))].sort((a, b) => b.length - a.length);
  }
  token(kind, val) {
    const k = kind + '|' + val.toLocaleLowerCase('tr');
    if (!this.map.has(k)) {
      const tok = kind === 'PERSON' ? `[PERSON_${String.fromCharCode(65 + (this.n++ % 26))}]` : `[${kind}_${this.map.size + 1}]`;
      this.map.set(k, tok); this.rev.set(tok, val);
    }
    return this.map.get(k);
  }
  anon(s) {
    if (!s) return s;
    let out = s;
    out = out.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, (m) => this.token('EMAIL', m));
    out = out.replace(/https?:\/\/\S+/g, (m) => this.token('URL', m));
    out = out.replace(/(?:\+?\d[\d\s()-]{8,}\d)/g, (m) => this.token('PHONE', m));
    out = out.replace(/\bTR\d{2}[\d ]{20,30}\b/gi, (m) => this.token('IBAN', m));
    out = out.replace(/(^|\s)@[\w.]{2,30}/g, (m, pre) => pre + this.token('HANDLE', m.trim()));
    for (const name of this.names) {
      out = out.replace(new RegExp(`(?<![\\p{L}])${esc(name)}(?![\\p{L}])`, 'giu'), (m) => this.token('PERSON', name) + (m.length > name.length ? m.slice(name.length) : ''));
    }
    return out;
  }
  deanon(s) {
    if (!s || !this.rev.size) return s;
    return s.replace(/\[(?:PERSON_[A-Z]|EMAIL_\d+|URL_\d+|PHONE_\d+|IBAN_\d+|HANDLE_\d+)\]/g, (tok) => this.rev.get(tok) ?? tok);
  }
  deanonDeep(o) {
    if (typeof o === 'string') return this.deanon(o);
    if (Array.isArray(o)) return o.map((x) => this.deanonDeep(x));
    if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, this.deanonDeep(v)]));
    return o;
  }
}
