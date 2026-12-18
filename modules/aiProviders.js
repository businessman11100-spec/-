'use strict';
const { AIError } = require('./openaiService');

const MODEL_RE = /^[\w.:/-]{1,80}$/;
const KEY_RE = { openai: /^sk-[\w-]{20,200}$/, anthropic: /^sk-ant-[\w-]{20,300}$/ };
const DEFAULTS = () => ({ active: 'openai', fallback: '', providers: { openai: { enabled: true, model: 'gpt-4o-mini', keyEnc: '', models: [], price: { in: 0, out: 0 } }, anthropic: { enabled: false, model: 'claude-haiku-5-5', keyEnc: '', models: [], price: { in: 0, out: 0 } } } });
const fail = (status, message) => Object.assign(new Error(message), { status });

/** Provider adapters: adding a provider = adding one entry to ADAPTERS (chat + listModels). */
function createAdapters(f) {
  const call = async (url, init, signalMs = 45000) => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), signalMs);
    try { const r = await f(url, { ...init, signal: ctl.signal }); if (!r.ok) { let m = ''; try { m = (await r.json()).error.message; } catch (_) {} throw new AIError(r.status === 401 || r.status === 403 ? 'AUTH' : r.status === 429 ? 'RATE' : 'HTTP', `${r.status} ${String(m).replace(/sk-[\w*.-]+/g, 'sk-***').slice(0, 120)}`); } return await r.json(); }
    catch (e) { if (e instanceof AIError) throw e; throw new AIError(e.name === 'AbortError' ? 'TIMEOUT' : 'NET', String(e.message).slice(0, 100)); } finally { clearTimeout(t); }
  };
  return {
    openai: {
      async chat({ key, model, messages, maxTokens, user }) { const j = await call('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.7, user }) }); const text = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content; if (!text) throw new AIError('HTTP', 'empty response'); return { text, usage: { in: (j.usage && j.usage.prompt_tokens) || 0, out: (j.usage && j.usage.completion_tokens) || 0 } }; },
      async listModels({ key }) { const j = await call('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` } }, 20000); return (j.data || []).map((m) => m.id).filter((id) => /^(gpt|o\d|chatgpt)/.test(id)).sort(); },
    },
    anthropic: {
      async chat({ key, model, messages, maxTokens }) { const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n'); const turns = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
        const j = await call('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: turns }) }); const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''); if (!text) throw new AIError('HTTP', 'empty response'); return { text, usage: { in: (j.usage && j.usage.input_tokens) || 0, out: (j.usage && j.usage.output_tokens) || 0 } }; },
      async listModels({ key }) { const j = await call('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } }, 20000); return (j.data || []).map((m) => m.id).sort(); },
    },
  };
}

function createProviders({ platform, env = process.env, fetchImpl, now = Date.now, log = console }) {
  const D = platform.data; const f = (...a) => (fetchImpl || globalThis.fetch)(...a); const adapters = createAdapters(f); const def = DEFAULTS();
  D.ai = D.ai || def; for (const [k, v] of Object.entries(def.providers)) D.ai.providers[k] = { ...v, ...(D.ai.providers[k] || {}) }; D.aiLog = D.aiLog || {};
  const cfg = () => D.ai; const day = () => new Date(now()).toISOString().slice(0, 10);
  const envKey = (name) => (name === 'openai' ? env.OPENAI_API_KEY : env.ANTHROPIC_API_KEY) || '';
  const keyFor = (name) => { const p = cfg().providers[name]; return (p.keyEnc && platform.decrypt(p.keyEnc)) || envKey(name); };
  const keySource = (name) => (cfg().providers[name].keyEnc ? 'owner' : envKey(name) ? 'environment' : 'none');
  function takeBudget() { const a = (D.aiUsage = D.aiUsage || { day: '', count: 0 }); if (a.day !== day()) { a.day = day(); a.count = 0; } if (D.settings.platformAiDaily > 0 && a.count >= D.settings.platformAiDaily) return false; a.count++; platform.store.save(); return true; }
  function record(name, model, usage) {
    const d = (D.aiLog[day()] = D.aiLog[day()] || {}); const k = `${name}:${model}`; const e = (d[k] = d[k] || { calls: 0, in: 0, out: 0, cost: 0 }); const pr = cfg().providers[name].price || { in: 0, out: 0 };
    e.calls++; e.in += usage.in; e.out += usage.out; e.cost = +(e.cost + (usage.in * pr.in + usage.out * pr.out) / 1e6).toFixed(6);
    const ks = Object.keys(D.aiLog).sort(); while (ks.length > 60) delete D.aiLog[ks.shift()]; platform.store.save();
  }
  /** One call with automatic fallback. A customer's own OpenAI key is used as-is (their cost, not counted against the platform budget). */
  async function chat(req, { tenantKey, tenantModel } = {}) {
    const order = tenantKey ? [{ name: 'openai', key: tenantKey, model: tenantModel || cfg().providers.openai.model, own: true }] : [cfg().active, cfg().fallback].filter((n, i, a) => n && a.indexOf(n) === i && cfg().providers[n] && cfg().providers[n].enabled).map((n) => ({ name: n, key: keyFor(n), model: cfg().providers[n].model })).filter((c) => c.key);
    if (!order.length) throw new AIError('NOKEY'); let last;
    for (const c of order) {
      if (!c.own && !takeBudget()) throw new AIError('RATE', 'platform budget');
      try { const r = await adapters[c.name].chat({ key: c.key, model: c.model, messages: req.messages, maxTokens: req.maxTokens || 600, user: req.user }); record(c.name, c.model, r.usage); return { text: r.text, provider: c.name, model: c.model }; }
      catch (e) { last = e; log.error(`[ai] ${c.name} failed: ${e.code || ''} ${e.detail || e.message}`); if (e.code === 'TIMEOUT' && false) break; }
    }
    throw last;
  }
  const publicView = () => ({ active: cfg().active, fallback: cfg().fallback, budget: { used: (D.aiUsage && D.aiUsage.day === day() ? D.aiUsage.count : 0), limit: D.settings.platformAiDaily }, providers: Object.fromEntries(Object.entries(cfg().providers).map(([k, v]) => [k, { enabled: v.enabled, model: v.model, models: v.models, price: v.price, keySet: keySource(k) !== 'none', keySource: keySource(k) }])) });
  function update(patch, actor) {
    const c = JSON.parse(JSON.stringify(cfg())); const names = Object.keys(c.providers);   // work on a copy: a rejected change must never leave half of it applied
    if (patch.active !== undefined) { if (!names.includes(patch.active)) throw fail(400, 'Unknown provider.'); c.active = patch.active; }
    if (patch.fallback !== undefined) { if (patch.fallback && !names.includes(patch.fallback)) throw fail(400, 'Unknown provider.'); c.fallback = patch.fallback; }
    for (const [n, v] of Object.entries(patch.providers || {})) {
      const p = c.providers[n]; if (!p) throw fail(400, `Unknown provider: ${n}`);
      if (v.enabled !== undefined) p.enabled = !!v.enabled; if (v.model !== undefined) { if (!MODEL_RE.test(v.model)) throw fail(400, 'Invalid model name.'); p.model = v.model; }
      if (v.price) { const i = Number(v.price.in), o = Number(v.price.out); if (!(i >= 0 && i <= 1e5 && o >= 0 && o <= 1e5)) throw fail(400, 'Invalid price.'); p.price = { in: i, out: o }; }
      if (v.apiKey !== undefined) { if (v.apiKey === '') p.keyEnc = ''; else { if (!KEY_RE[n].test(String(v.apiKey).trim())) throw fail(400, `That does not look like a ${n} key.`); p.keyEnc = platform.encrypt(String(v.apiKey).trim()); } }
    }
    if (!c.providers[c.active].enabled) throw fail(400, 'The active provider must be enabled.'); if (c.fallback && !c.providers[c.fallback]) throw fail(400, 'Unknown provider.'); D.ai = c; platform.store.save(); platform.audit(actor, 'ai.settings', 'providers', { providers: Object.keys(patch.providers || {}), active: c.active }); return publicView();
  }
  async function refreshModels(name) { const k = keyFor(name); if (!k) throw fail(400, 'Set an API key for this provider first.'); try { const list = await adapters[name].listModels({ key: k }); cfg().providers[name].models = list.slice(0, 200); platform.store.save(); return list; } catch (e) { throw fail(502, `Could not load models (${e.code || 'error'}).`); } }
  async function test(name) { const k = keyFor(name); if (!k) throw fail(400, 'Set an API key for this provider first.'); const t0 = now(); try { const r = await adapters[name].chat({ key: k, model: cfg().providers[name].model, messages: [{ role: 'system', content: 'Reply with the single word OK.' }, { role: 'user', content: 'ping' }], maxTokens: 10, user: 'test' }); record(name, cfg().providers[name].model, r.usage); return { ok: true, reply: r.text.slice(0, 20), ms: now() - t0 }; } catch (e) { return { ok: false, error: e.code || 'error' }; } }
  const usage = () => Object.entries(D.aiLog).sort().slice(-30).map(([d, v]) => ({ day: d, models: v, calls: Object.values(v).reduce((n, x) => n + x.calls, 0), cost: +Object.values(v).reduce((n, x) => n + x.cost, 0).toFixed(4) }));
  return { chat, update, publicView, refreshModels, test, usage, adapters };
}
module.exports = { createProviders, createAdapters };
