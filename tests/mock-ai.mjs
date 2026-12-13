// Local mock of the Anthropic, OpenAI and Gemini HTTP APIs for end-to-end tests.
// It answers in each provider's real wire format (SSE streaming and JSON), records every request,
// and picks a plausible payload from the agent's system prompt. Used only by tests/e2e.mjs.
import http from 'node:http';

export const log = [];

function payloadFor(system, user) {
  const s = system || '';
  const count = +(user.match(/Produce (\d+) (?:humorous )?replies/) || [])[1] || 4;
  const cats = ['witty', 'british', 'confident', 'curious', 'effortless', 'warm', 'irony', 'direct', 'unexpected', 'philosophical', 'minimal', 'flirt', 'intellectual'];
  const lens = ['short', 'medium', 'long', 'xl'];
  const bi = user.includes('BILINGUAL');
  const resp = (n, tag) => ({ responses: Array.from({ length: n }, (_, i) => ({ category: cats[i % cats.length], length: lens[i % 2], text: bi ? `${tag} ${i + 1}: [PERSON_A], kahveye bağlı` : `${tag} ${i + 1}: [PERSON_A], that depends on the coffee`, ...(bi ? { text_alt: `${tag} ${i + 1}: depends on the coffee, [PERSON_A]` } : {}), approach: 'light tease', why: 'Keeps it playful and gives her an easy way in.', technique: 'callback + understatement' })) });
  if (s.includes('Context Agent')) return { situation: 'Casual weekend planning', incoming_tone: 'playful', invites: [{ text: 'a light suggestion', uncertainty: 'medium', evidence: 'haha' }], callbacks: ['coffee'], avoid: ['over-explaining'], register: 'casual', language: 'en' };
  if (s.includes('Alternative Response Agent')) return resp(count, 'ALT');
  if (s.includes('Wit Agent')) return resp(count, 'WIT');
  if (s.includes('Social Intelligence Agent')) return { reviews: [{ i: 0, balance: 'ok', appropriate: true, reciprocity: 'good', boundary_risk: 'none', note: 'fine' }] };
  if (s.includes('Naturalness Critic')) return { reviews: [{ i: 0, robotic: 2, flags: [], fix: '' }] };
  if (s.includes('Language Agent')) return { reviews: [{ i: 0, natural: 9, issues: [], better: '' }] };
  if (s.includes('Final Editor')) return { ...resp(count, 'FINAL'), notes: 'Keep it short; she likes callbacks.' };
  if (s.includes('analysis panel')) return { summary: 'Light, playful exchange about weekend plans.', explicit: [{ point: 'She asked about Saturday', evidence: 'Saturday?' }], interpretations: [{ text: 'She may be open to meeting', uncertainty: 'high', evidence: 'Saturday?' }], alternative_interpretations: [{ text: 'She is just making conversation', uncertainty: 'medium', evidence: 'haha' }], themes: ['weekend', 'coffee'], humor_opportunities: [{ text: 'Coffee snobbery callback', evidence: 'coffee' }], shared_interests: [{ text: 'jazz', evidence: 'jazz' }], continuity: ['the gallery'], unanswered_questions: [{ text: 'Which café?', who: 'me' }], misunderstandings: [], boundaries: [{ text: 'Busy on weekdays', evidence: 'work is crazy' }], follow_ups: [{ topic: 'Jazz night', why: 'she mentioned it twice' }] };
  if (s.includes('learning step')) return { traits: { humor: { value: '[PERSON_A] teases dryly about coffee', kind: 'observed', confidence: 'medium', evidence: ['haha your coffee'] }, length: { value: 'Short replies, often one line', kind: 'observed', confidence: 'high', evidence: ['ok', 'haha'] }, playfulness: { value: 'Seems to enjoy banter', kind: 'hypothesis', confidence: 'low', evidence: [] }, boundaries: { value: 'Prefers not to text during work hours', kind: 'observed', confidence: 'medium', evidence: ['work is crazy'] } }, memories: [{ text: 'Likes jazz concerts', kind: 'topic', origin: 'observed', evidence: 'jazz this weekend?' }, { text: 'Running joke: terrible coffee taste', kind: 'joke', origin: 'observed', evidence: 'your coffee' }], summary: 'Friendly, playful chat that keeps returning to coffee and jazz.' };
  if (s.includes('Conversation Branching Simulator')) {
    const types = (user.match(/branch type: ([a-z, ]+)/) || [])[1]?.split(',').map((x) => x.trim()).filter(Boolean) || ['enthusiastic', 'brief'];
    return { branches: types.map((t) => ({ type: t, reply: `(${t}) haha maybe, [PERSON_A]`, signal: 'could mean many things', tip: 'stay light' })) };
  }
  if (s.includes('candid conversation coach')) return { verdict: 'Good energy, slightly long.', strengths: ['playful'], risks: ['a bit needy at the end'], better: [{ text: 'saturday then. you pick the café, I pick the music', why: 'shorter, confident' }], improv_tip: 'End on a statement, not a question.' };
  if (s.includes('Learning Agent')) return { summary: 'Concise, dry, understated.', vocabulary: ['honestly', 'fair'], humor: 'dry', length: 'short', depth: 'medium', punctuation: 'minimal', emoji: 'rare', dos: ['understatement'], donts: ['exclamation marks'], signature_moves: ['callback'] };
  if (s.includes("rewrite the user's draft")) return { text: 'saturday works. bring your terrible coffee opinions', alternatives: ['saturday then, coffee on me (you clearly need help)'], changes: [{ what: 'cut the question', why: 'more confident' }] };
  if (s.includes('read chat screenshots')) return { app: 'whatsapp', messages: [{ side: 'left', sender: '', time: '20:01', date: '', text: 'are you coming to the jazz thing?' }, { side: 'right', sender: '', time: '20:03', date: '', text: 'only if they play something I can pretend to understand' }, { side: 'left', sender: '', time: '20:04', date: '', text: 'haha deal' }] };
  if (s.includes('grade a conversation-training')) return { score: 82, verdict: 'Captures the idea', idea_captured: true, verbatim: false, feedback: 'Good timing, could be shorter.', better: 'shorter version here' };
  if (s.includes('create short conversation-training prompts')) return { environment: 'A rainy bookshop on Istiklal', cue: 'She holds up a book you both read', opener: 'don\'t tell me you actually finished this one' };
  return null;
}

function textFor(system, user) {
  const s = system || '';
  if (s.includes('single word OK')) return 'OK';
  if (s.includes('practice simulation')) return /bye|görüşürüz/i.test(user) ? 'ok talk later' : 'haha maybe. what did you have in mind?\n\nalso your coffee take is still wrong';
  if (s.includes('Summarise the earlier part')) return 'Earlier: banter about coffee.';
  if (s.includes('in-app copilot')) return 'Here are options:\n→ saturday works, you pick the café\nwhy: shorter and confident\n→ only if the coffee is better than last time\nwhy: callback';
  if (s.includes('repair malformed JSON')) return '{}';
  return 'Mock reply.';
}

function extract(provider, body) {
  if (provider === 'anthropic') return { system: body.system, user: body.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text || '').join(' '))).join('\n') };
  if (provider === 'gemini') return { system: body.systemInstruction?.parts?.[0]?.text, user: body.contents.map((c) => c.parts.map((p) => p.text || '').join(' ')).join('\n') };
  const sys = body.messages.find((m) => m.role === 'system')?.content;
  return { system: sys, user: body.messages.filter((m) => m.role !== 'system').map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text || '').join(' '))).join('\n') };
}

const chunks = (s) => s.match(/[\s\S]{1,18}/g) || [''];

export function start(port = 8787) {
  const srv = http.createServer(async (req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', '*');
    res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    let raw = ''; for await (const c of req) raw += c;
    const url = new URL(req.url, 'http://x');
    const provider = url.pathname.startsWith('/v1/messages') || url.pathname === '/v1/models' && req.headers['x-api-key'] ? 'anthropic'
      : url.pathname.startsWith('/v1beta') ? 'gemini' : 'openai';
    log.push({ provider, path: url.pathname, headers: req.headers, body: raw });
    if (req.method === 'GET' && url.pathname.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (provider === 'gemini') return res.end(JSON.stringify({ models: [{ name: 'models/gemini-mock', supportedGenerationMethods: ['generateContent'] }] }));
      return res.end(JSON.stringify({ data: [{ id: provider === 'anthropic' ? 'claude-mock-1' : 'gpt-mock-1' }, { id: 'mock-2' }] }));
    }
    const body = JSON.parse(raw || '{}');
    if (provider === 'anthropic' && req.headers['x-api-key'] !== 'sk-ant-test') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { type: 'authentication_error', message: 'invalid x-api-key' } })); }
    const { system, user } = extract(provider, body);
    const obj = payloadFor(system, user);
    const text = obj ? JSON.stringify(obj) : textFor(system, user);
    const stream = provider === 'gemini' ? url.pathname.includes('streamGenerateContent') : !!body.stream;
    if (!stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      if (provider === 'anthropic') return res.end(JSON.stringify({ content: [{ type: 'text', text }], usage: { input_tokens: 100, output_tokens: 50 } }));
      if (provider === 'gemini') return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 } }));
      return res.end(JSON.stringify({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const send = (ev, data) => res.write((ev ? `event: ${ev}\n` : '') + `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
    if (provider === 'anthropic') {
      send('message_start', { type: 'message_start', message: { usage: { input_tokens: 120 } } });
      send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      for (const c of chunks(text)) { send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: c } }); await new Promise((r) => setTimeout(r, 2)); }
      send('message_delta', { type: 'message_delta', usage: { output_tokens: 60 } });
      send('message_stop', { type: 'message_stop' });
    } else if (provider === 'gemini') {
      for (const c of chunks(text)) send(null, { candidates: [{ content: { parts: [{ text: c }] } }] });
      send(null, { candidates: [{ content: { parts: [] } }], usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 40 } });
    } else {
      for (const c of chunks(text)) send(null, { choices: [{ delta: { content: c } }] });
      send(null, { choices: [], usage: { prompt_tokens: 80, completion_tokens: 30 } });
      send(null, '[DONE]');
    }
    res.end();
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}
