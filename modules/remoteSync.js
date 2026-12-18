'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SAFE = /^[\w@.:\-]{1,200}$/;
const isJwt = (k) => /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(k);

/** Supabase (Postgres) via its REST API - table public.kv(name text primary key, body text, ts bigint). No npm package needed. */
function supabaseProvider({ url, key, fetchImpl }) {
  const base = `${String(url).replace(/\/$/, '')}/rest/v1/kv`;
  const H = { apikey: key, 'Content-Type': 'application/json', ...(isJwt(key) ? { Authorization: `Bearer ${key}` } : {}) };
  const f = (...a) => (fetchImpl || globalThis.fetch)(...a);
  const ok = async (r) => { if (!r.ok) { let t = ''; try { t = (await r.text()).slice(0, 120); } catch (_) {} throw new Error(`Supabase HTTP ${r.status} ${t}`); } return r; };
  return {
    kind: 'supabase',
    async fetchAll() { const r = await ok(await f(`${base}?select=name,body,ts`, { headers: H })); return r.json(); },
    async upsert(rows) { await ok(await f(base, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) })); },
    async remove(names) { for (const n of names) await ok(await f(`${base}?name=eq.${encodeURIComponent(n)}`, { method: 'DELETE', headers: H })); },
  };
}
/** Upstash Redis REST (alternative free option). */
function upstashProvider({ url, token, fetchImpl }) {
  const base = String(url).replace(/\/$/, ''); const f = (...a) => (fetchImpl || globalThis.fetch)(...a);
  async function pipe(cmds) { const r = await f(`${base}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) }); if (!r.ok) throw new Error(`Upstash HTTP ${r.status}`); return (await r.json()).map((x) => { if (x.error) throw new Error(`Upstash: ${x.error}`); return x.result; }); }
  return {
    kind: 'upstash',
    async fetchAll() { const names = (await pipe([['SMEMBERS', 'yc:files']]))[0] || []; if (!names.length) return []; const res = await pipe(names.flatMap((n) => [['GET', `yc:data:${n}`], ['GET', `yc:ts:${n}`]])); return names.map((n, i) => ({ name: n, body: res[i * 2], ts: Number(res[i * 2 + 1]) || 0 })).filter((r) => r.body); },
    async upsert(rows) { await pipe(rows.flatMap((r) => [['SET', `yc:data:${r.name}`, r.body], ['SET', `yc:ts:${r.name}`, String(r.ts)], ['SADD', 'yc:files', r.name]])); },
    async remove(names) { await pipe(names.flatMap((n) => [['DEL', `yc:data:${n}`], ['DEL', `yc:ts:${n}`], ['SREM', 'yc:files', n]])); },
  };
}

/**
 * Free persistence for hosts with an ephemeral disk (Render free): mirrors data/*.json and (optionally) the WhatsApp
 * session folder to Supabase (or Upstash). Pull on boot, push changes every minute and on SIGTERM.
 */
function createRemoteSync({ env = process.env, dataDir, sessionDir, tenantsDir, fetchImpl, log = console, maxBytes = 900000, provider }) {
  if (!provider) {
    if (env.SUPABASE_URL && (env.SUPABASE_SERVICE_KEY || env.SUPABASE_SECRET_KEY)) provider = supabaseProvider({ url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_KEY || env.SUPABASE_SECRET_KEY, fetchImpl });
    else if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) provider = upstashProvider({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN, fetchImpl });
  }
  const syncSecret = env.SYNC_ENCRYPTION_KEY || env.APP_SECRET || ''; const encOn = !!syncSecret; const ekey = encOn ? crypto.createHash('sha256').update(`sync|${syncSecret}`).digest() : null;
  const enc = (text) => { if (!encOn) return text; const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', ekey, iv); const d = Buffer.concat([c.update(text, 'utf8'), c.final()]); return `enc1:${iv.toString('hex')}.${c.getAuthTag().toString('hex')}.${d.toString('hex')}`; };
  const allowPlain = env.SYNC_ALLOW_PLAINTEXT !== 'false';
  /** Returns the plain text, or null when the row cannot be trusted (wrong key, tampered, or plain text while plain text is forbidden). */
  const dec = (body, name) => { if (typeof body !== 'string') return null; if (!body.startsWith('enc1:')) { if (encOn && !allowPlain) { log.error(`[sync] ignored unencrypted row ${name}`); return null; } if (encOn) legacyPlain.add(name); return body; }
    if (!encOn) { log.error(`[sync] ${name} is encrypted but no SYNC_ENCRYPTION_KEY/APP_SECRET is set`); return null; } try { const [iv, tag, data] = body.slice(5).split('.'); const d = crypto.createDecipheriv('aes-256-gcm', ekey, Buffer.from(iv, 'hex')); d.setAuthTag(Buffer.from(tag, 'hex')); return Buffer.concat([d.update(Buffer.from(data, 'hex')), d.final()]).toString('utf8'); } catch (_) { log.error(`[sync] cannot decrypt ${name} (wrong key or tampered)`); return null; } };
  const legacyPlain = new Set();
  const enabled = !!provider; const sessionSync = enabled && !!sessionDir && env.SESSION_SYNC !== 'false';
  const pushed = new Map();           // name -> mtime already stored remotely
  const mt = (f) => { try { return Math.floor(fs.statSync(f).mtimeMs); } catch (_) { return 0; } };
  const list = (dir, filter) => { try { return fs.readdirSync(dir).filter((n) => SAFE.test(n) && filter(n) && fs.statSync(path.join(dir, n)).isFile()); } catch (_) { return []; } };
  const TID = /^t_[a-f0-9]{12}$/;
  const tenantTargets = () => { if (!tenantsDir) return []; let ids = []; try { ids = fs.readdirSync(tenantsDir).filter((n) => TID.test(n)); } catch (_) { return []; }
    return ids.flatMap((id) => [...list(path.join(tenantsDir, id, 'data'), (n) => n.endsWith('.json')).map((n) => ({ name: `tenants/${id}/data/${n}`, file: path.join(tenantsDir, id, 'data', n) })), ...(sessionSync ? list(path.join(tenantsDir, id, 'session'), (n) => n.endsWith('.json')).map((n) => ({ name: `tenants/${id}/session/${n}`, file: path.join(tenantsDir, id, 'session', n) })) : [])]); };
  const targets = () => [...tenantTargets(),...list(dataDir, (n) => n.endsWith('.json')).map((n) => ({ name: `data/${n}`, file: path.join(dataDir, n) })), ...(sessionSync ? list(sessionDir, (n) => n.endsWith('.json')).map((n) => ({ name: `session/${n}`, file: path.join(sessionDir, n) })) : [])];

  async function pullAll() {
    if (!enabled) return { pulled: 0 };
    const rows = await provider.fetchAll(); let pulled = 0; const restoreSession = sessionSync && !fs.existsSync(path.join(sessionDir, 'creds.json'));
    const tenantHasCreds = (id) => fs.existsSync(path.join(tenantsDir || '', id, 'session', 'creds.json'));
    for (const r of rows) {
      const tm = /^tenants\/(t_[a-f0-9]{12})\/(data|session)\/([\w@.:\-]{1,200})$/.exec(r.name || '');
      if (tm && tenantsDir && typeof r.body === 'string' && !r.name.includes('..')) { const plain = dec(r.body, r.name); if (plain === null) continue;
        if (tm[2] === 'session' && (!sessionSync || tenantHasCreds(tm[1]))) continue; const dir = path.join(tenantsDir, tm[1], tm[2]); const file = path.join(dir, tm[3]);
        if (tm[2] === 'session' || mt(file) === 0 || Number(r.ts) > mt(file) + 1000) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(file, plain, { mode: 0o600 }); if (legacyPlain.has(r.name)) pushed.delete(r.name); else pushed.set(r.name, mt(file)); pulled++; }
        continue;
      }
      const m = /^(data|session)\/([\w@.:\-]{1,200})$/.exec(r.name || ''); if (!m || typeof r.body !== 'string' || r.name.includes('..')) continue;
      if (m[1] === 'session' && !restoreSession) continue; const dir = m[1] === 'data' ? dataDir : sessionDir; if (!dir) continue; const plain = dec(r.body, r.name); if (plain === null) continue;
      const file = path.join(dir, m[2]); if (path.dirname(file) !== path.resolve(dir) && path.dirname(file) !== dir) continue;
      if (m[1] === 'session' || mt(file) === 0 || Number(r.ts) > mt(file) + 1000) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, plain); if (legacyPlain.has(r.name)) pushed.delete(r.name); else pushed.set(r.name, mt(file)); pulled++; }
    }
    log.log(`[sync] restored ${pulled} file(s) from ${provider.kind}`); return { pulled };
  }
  async function pushChanged() {
    if (!enabled) return { pushed: 0 }; const rows = []; const present = new Set();
    for (const t of targets()) {
      present.add(t.name); const ts = mt(t.file); if (pushed.get(t.name) === ts) continue; let body; try { body = fs.readFileSync(t.file, 'utf8'); } catch (_) { continue; }
      if (Buffer.byteLength(body) > maxBytes) { log.error(`[sync] ${t.name} is larger than ${maxBytes} bytes; not synced`); pushed.set(t.name, ts); continue; }
      rows.push({ name: t.name, body: enc(body), ts });
    }
    const gone = [...pushed.keys()].filter((n) => (n.startsWith('session/') || n.startsWith('tenants/')) && !present.has(n)).slice(0, 50);
    try {
      for (let i = 0; i < rows.length; i += 40) await provider.upsert(rows.slice(i, i + 40));
      rows.forEach((r) => pushed.set(r.name, r.ts));
      if (gone.length) { await provider.remove(gone); gone.forEach((n) => pushed.delete(n)); }
      return { pushed: rows.length, removed: gone.length };
    } catch (e) { log.error('[sync] push failed:', e.message); return { pushed: 0, error: e.message }; }
  }
  function start() {
    if (!enabled) return; let busy = false;
    const t = setInterval(async () => { if (busy) return; busy = true; try { await pushChanged(); } finally { busy = false; } }, 60000); if (t.unref) t.unref();
    process.on('SIGTERM', async () => { try { require('./store').flushAll(); await pushChanged(); } catch (_) {} process.exit(0); });
  }
  return { enabled, encrypted: encOn, kind: provider && provider.kind, sessionSync, pullAll, pushChanged, start };
}
module.exports = { createRemoteSync, supabaseProvider, upstashProvider };
