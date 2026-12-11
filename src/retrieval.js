// Local retrieval (the Memory Agent's index): BM25 over conversation messages, memories and
// saved lines. Runs fully on-device; only the retrieved snippets are sent to a model.
const STOP = new Set(('a an the and or but if of to in on at for with is are was were be been it this that i you he she we they me my your ' +
  'do does did not no so just very really what when where who how why can could would should will ' +
  've ile da de ki bu şu o bir için ama fakat çok daha en mi mı mu mü ne ben sen biz siz onlar var yok gibi kadar olan oldu ' +
  'ise diye değil evet hayır şey her hiç bana sana ona beni seni onu').split(/\s+/));

export function tokens(s) {
  return (s || '').toLocaleLowerCase('tr').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));
}

export class BM25 {
  constructor(docs, field = (d) => d.text) {
    this.docs = docs; this.k1 = 1.4; this.b = 0.72;
    this.tf = []; this.df = new Map(); let total = 0;
    for (const d of docs) {
      const tk = tokens(field(d)); total += tk.length;
      const m = new Map(); for (const w of tk) m.set(w, (m.get(w) || 0) + 1);
      this.tf.push({ m, len: tk.length });
      for (const w of m.keys()) this.df.set(w, (this.df.get(w) || 0) + 1);
    }
    this.avg = total / Math.max(1, docs.length);
  }
  search(query, k = 8) {
    const q = [...new Set(tokens(query))]; if (!q.length) return [];
    const N = this.docs.length, out = [];
    this.tf.forEach(({ m, len }, i) => {
      let s = 0;
      for (const w of q) {
        const f = m.get(w); if (!f) continue;
        const idf = Math.log(1 + (N - this.df.get(w) + 0.5) / (this.df.get(w) + 0.5));
        s += idf * (f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + this.b * len / this.avg));
      }
      if (s > 0) out.push([s, i]);
    });
    return out.sort((a, b) => b[0] - a[0]).slice(0, k).map(([score, i]) => ({ score, doc: this.docs[i], i }));
  }
}

const cache = new WeakMap();
/** Retrieve message windows (hit ± neighbours) relevant to the query, chronologically ordered. */
export function retrieveMessages(msgs, query, k = 6, around = 2) {
  if (!msgs.length) return [];
  let idx = cache.get(msgs);
  if (!idx || idx.n !== msgs.length) { idx = { n: msgs.length, bm: new BM25(msgs) }; cache.set(msgs, idx); }
  const hits = idx.bm.search(query, k);
  const keep = new Set();
  for (const h of hits) for (let j = Math.max(0, h.i - around); j <= Math.min(msgs.length - 1, h.i + around); j++) keep.add(j);
  return [...keep].sort((a, b) => a - b).map((i) => msgs[i]);
}
export function retrieveMemories(mems, query, k = 10) {
  if (!mems.length) return [];
  return new BM25(mems).search(query, k).map((x) => x.doc);
}

/** Cheap semantic-ish similarity used when no model is available (offline grading, verbatim checks). */
export function similarity(a, b) {
  const A = new Set(tokens(a)), B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  const jac = inter / (A.size + B.size - inter);
  const tri = (s) => { const x = new Set(); const z = ' ' + (s || '').toLocaleLowerCase('tr') + ' '; for (let i = 0; i < z.length - 2; i++) x.add(z.slice(i, i + 3)); return x; };
  const TA = tri(a), TB = tri(b); let ti = 0; for (const g of TA) if (TB.has(g)) ti++;
  const dice = (2 * ti) / (TA.size + TB.size);
  return 0.5 * jac + 0.5 * dice;
}
