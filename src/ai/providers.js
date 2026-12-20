// Provider-agnostic chat layer: Anthropic Claude, OpenAI GPT, Google Gemini and any
// OpenAI-compatible local server (Ollama, LM Studio, llama.cpp, vLLM…).
// Streaming over SSE, retries with backoff, usage accounting, JSON extraction.
import { app, addUsage, persist, activePersona } from '../state.js';
import { getSecret } from '../store.js';
import { sleep, estTokens } from '../util.js';

export const PROVIDERS = {
  anthropic: { label: 'Anthropic Claude', needsKey: true, suggested: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] },
  openai: { label: 'OpenAI GPT', needsKey: true, suggested: [] },
  gemini: { label: 'Google Gemini', needsKey: true, suggested: [] },
  local: { label: 'Local (OpenAI-compatible)', needsKey: false, suggested: [] },
};
export const TASKS = ['quick', 'deep', 'persona', 'memo'];

export class AIError extends Error {
  constructor(msg, code, status) { super(msg); this.code = code; this.status = status; }
}

export async function resolve(task) {
  const r = app.settings.routing[task] || app.settings.routing.deep;
  const cfg = app.settings.providers[r.provider];
  const key = await getSecret(r.provider);
  if (PROVIDERS[r.provider].needsKey && !key) throw new AIError(`no-key:${r.provider}`, 'nokey');
  if (!r.model) throw new AIError(`no-model:${task}`, 'nomodel');
  return { provider: r.provider, model: r.model, base: (cfg.base || '').replace(/\/+$/, ''), key };
}

// ---- request builders ---------------------------------------------------------
function partsOf(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return content;
}
function buildAnthropic({ model, system, messages, maxTokens, temperature }, stream) {
  return {
    path: '/v1/messages',
    body: {
      model, max_tokens: maxTokens, system, stream,
      ...(temperature != null ? { temperature } : {}),
      messages: messages.map((m) => ({
        role: m.role,
        content: partsOf(m.content).map((p) => p.type === 'image'
          ? { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } }
          : { type: 'text', text: p.text }),
      })),
    },
  };
}
function buildOpenAI({ model, system, messages, maxTokens, temperature, json }, stream, provider) {
  const msgs = [{ role: 'system', content: system }, ...messages.map((m) => ({
    role: m.role,
    content: typeof m.content === 'string' ? m.content : partsOf(m.content).map((p) => p.type === 'image'
      ? { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } }
      : { type: 'text', text: p.text }),
  }))];
  const body = { model, messages: msgs, stream };
  if (provider === 'openai') {
    body.max_completion_tokens = maxTokens;
    if (stream) body.stream_options = { include_usage: true };
    if (json) body.response_format = { type: 'json_object' };
  } else {
    body.max_tokens = maxTokens;
    if (temperature != null) body.temperature = temperature;
  }
  return { path: '/chat/completions', body };
}
function buildGemini({ model, system, messages, maxTokens, temperature, json }, stream) {
  return {
    path: `/models/${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: partsOf(m.content).map((p) => p.type === 'image' ? { inline_data: { mime_type: p.mime, data: p.data } } : { text: p.text }),
      })),
      generationConfig: {
        maxOutputTokens: maxTokens,
        ...(temperature != null ? { temperature } : {}),
        ...(json ? { responseMimeType: 'application/json' } : {}),
      },
    },
  };
}

function headersFor(r) {
  const h = { 'content-type': 'application/json' };
  if (r.provider === 'anthropic') {
    h['x-api-key'] = r.key; h['anthropic-version'] = '2023-06-01';
    h['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (r.provider === 'gemini') h['x-goog-api-key'] = r.key;
  else if (r.key) h.authorization = 'Bearer ' + r.key;
  return h;
}

// ---- SSE reading ---------------------------------------------------------------
async function* sseEvents(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      let event = 'message', data = '';
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trimStart();
      }
      if (data) yield { event, data };
    }
  }
  if (buf.trim().startsWith('data:')) yield { event: 'message', data: buf.trim().slice(5).trim() };
}

function parseChunk(provider, ev, usage) {
  if (ev.data === '[DONE]') return '';
  let j; try { j = JSON.parse(ev.data); } catch { return ''; }
  if (provider === 'anthropic') {
    if (j.type === 'error' || ev.event === 'error') throw new AIError(j.error?.message || 'stream error', j.error?.type || 'stream');
    if (j.type === 'message_start') usage.in = j.message?.usage?.input_tokens || 0;
    if (j.type === 'message_delta') usage.out = j.usage?.output_tokens || usage.out;
    if (j.type === 'content_block_delta' && j.delta?.type === 'text_delta') return j.delta.text;
    return '';
  }
  if (provider === 'gemini') {
    if (j.usageMetadata) { usage.in = j.usageMetadata.promptTokenCount || usage.in; usage.out = j.usageMetadata.candidatesTokenCount || usage.out; }
    if (j.error) throw new AIError(j.error.message, 'stream');
    return (j.candidates?.[0]?.content?.parts || []).map((p) => p.thought ? '' : (p.text || '')).join('');
  }
  if (j.error) throw new AIError(j.error.message || 'stream error', 'stream');
  if (j.usage) { usage.in = j.usage.prompt_tokens || usage.in; usage.out = j.usage.completion_tokens || usage.out; }
  return j.choices?.[0]?.delta?.content || '';
}
function parseWhole(provider, j, usage) {
  if (provider === 'anthropic') {
    usage.in = j.usage?.input_tokens || 0; usage.out = j.usage?.output_tokens || 0;
    return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  }
  if (provider === 'gemini') {
    usage.in = j.usageMetadata?.promptTokenCount || 0; usage.out = j.usageMetadata?.candidatesTokenCount || 0;
    return (j.candidates?.[0]?.content?.parts || []).map((p) => p.thought ? '' : (p.text || '')).join('');
  }
  usage.in = j.usage?.prompt_tokens || 0; usage.out = j.usage?.completion_tokens || 0;
  return j.choices?.[0]?.message?.content || '';
}

async function errorFrom(res) {
  let msg = res.statusText;
  try { const j = await res.json(); msg = j.error?.message || j.message || JSON.stringify(j).slice(0, 300); } catch { /* ignore */ }
  const code = res.status === 401 || res.status === 403 ? 'auth' : res.status === 404 ? 'notfound'
    : res.status === 429 ? 'rate' : res.status >= 500 ? 'server' : 'request';
  return new AIError(msg, code, res.status);
}

/**
 * Streams text. opts: { task, system, messages, maxTokens, temperature, json, signal, onText }
 * Returns the full text.
 */
export async function chat(opts) {
  if (app.settings.sample && activePersona()?.sample) throw new AIError('sample', 'sample'); // the sample person never reaches the network
  const r = await resolve(opts.task || 'deep');
  const stream = app.settings.stream !== false && !!opts.onText;
  const spec = r.provider === 'anthropic' ? buildAnthropic({ ...opts, model: r.model }, stream)
    : r.provider === 'gemini' ? buildGemini({ ...opts, model: r.model }, stream)
      : buildOpenAI({ ...opts, model: r.model }, stream, r.provider);
  const url = r.base + spec.path;
  const usage = { in: 0, out: 0 };
  let attempt = 0;
  for (;;) {
    attempt++;
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: headersFor(r), body: JSON.stringify(spec.body), signal: opts.signal });
    } catch (e) {
      if (opts.signal?.aborted) throw new AIError('aborted', 'aborted');
      if (attempt < 3) { await sleep(1000 * attempt * attempt); continue; }
      throw new AIError(e.message || 'network', 'network');
    }
    if (!res.ok) {
      const err = await errorFrom(res);
      const retryable = [429, 500, 502, 503, 504, 529].includes(res.status);
      if (retryable && attempt < 4) {
        const ra = Number(res.headers.get('retry-after'));
        await sleep(ra > 0 ? Math.min(ra, 30) * 1000 : 1200 * 2 ** (attempt - 1));
        continue;
      }
      throw err;
    }
    let text = '';
    if (stream && res.body?.getReader) {
      for await (const ev of sseEvents(res)) {
        const piece = parseChunk(r.provider, ev, usage);
        if (piece) { text += piece; opts.onText(piece, text); }
      }
    } else {
      text = parseWhole(r.provider, await res.json(), usage);
      opts.onText?.(text, text);
    }
    const est = !usage.in || !usage.out;
    if (!usage.in) usage.in = estTokens(opts.system + JSON.stringify(opts.messages));
    if (!usage.out) usage.out = estTokens(text);
    addUsage(opts.task || 'deep', r.provider, usage.in, usage.out, r.model, est);
    return text;
  }
}

/** Ask for JSON; tolerant of code fences / prose around it; one repair round. */
export async function chatJSON(opts) {
  const text = await chat({ ...opts, json: true });
  const obj = extractJSON(text);
  if (obj) return obj;
  const fixed = await chat({
    task: 'quick', maxTokens: opts.maxTokens || 3000, json: true,
    system: 'You repair malformed JSON. Output only the corrected JSON, nothing else.',
    messages: [{ role: 'user', content: text.slice(0, 30000) }],
  });
  const o2 = extractJSON(fixed);
  if (o2) return o2;
  throw new AIError('The model did not return valid JSON', 'json');
}

export function extractJSON(text) {
  if (!text) return null;
  const s = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(s); } catch { /* fall through */ }
  const start = s.search(/[[{]/);
  if (start < 0) return null;
  const open = s[start], close = open === '{' ? '}' : ']';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) { try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

export async function listModels(provider) {
  const cfg = app.settings.providers[provider];
  const key = await getSecret(provider);
  const base = cfg.base.replace(/\/+$/, '');
  const r = { provider, key };
  let url = provider === 'anthropic' ? base + '/v1/models?limit=100' : base + '/models';
  if (provider === 'gemini') url += '?pageSize=200';
  const res = await fetch(url, { headers: headersFor(r) });
  if (!res.ok) throw await errorFrom(res);
  const j = await res.json();
  let ids = [];
  if (provider === 'gemini') ids = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  else ids = (j.data || j.models || []).map((m) => m.id || m.name);
  ids.sort();
  cfg.models = ids; persist('settings');
  return ids;
}

export async function testProvider(provider, model) {
  const saved = app.settings.routing._test;
  app.settings.routing._test = { provider, model };
  try {
    const t0 = performance.now();
    // streamed, so the test also proves this provider's SSE format works end to end
    const out = await chat({ task: '_test', system: 'Reply with the single word OK.', messages: [{ role: 'user', content: 'ping' }], maxTokens: 16, onText: () => {} });
    return { ok: true, ms: Math.round(performance.now() - t0), text: out.trim().slice(0, 40) };
  } finally { if (saved) app.settings.routing._test = saved; else delete app.settings.routing._test; }
}

/** Human-readable error for the UI. */
export function explain(e, t) {
  const m = String(e?.message || e);
  if (m.startsWith('no-key:')) return t('err_nokey', { p: PROVIDERS[m.slice(7)]?.label || m.slice(7) });
  if (m.startsWith('no-model:')) return t('err_nomodel', { task: t('task_' + m.slice(9)) });
  if (e?.code === 'sample') return t('err_sample');
  if (e?.code === 'auth') return t('err_auth') + ' — ' + m;
  if (e?.code === 'rate') return t('err_rate');
  if (e?.code === 'notfound') return t('err_notfound') + ' — ' + m;
  if (e?.code === 'network') return t('err_network');
  if (e?.code === 'aborted' || e?.name === 'AbortError') return t('err_aborted');
  return m;
}
