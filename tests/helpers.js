'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { once } = require('events');
const { create } = require('../modules/youngCeo');
const { start } = require('../server');

const quiet = { log() {}, warn() {}, error() {} };
const OWNER = 'kingomarix58@gmail.com';
let ipN = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fake Baileys: one object per connection attempt, so tests can see exactly how many workers exist and drive WhatsApp events. */
function fakeFactory() {
  const made = [];
  const f = async ({ tenantId, sessionDir, phone, method, hooks }) => {
    const sock = { user: null, sent: [], profile: {}, async sendMessage(j, c) { sock.sent.push({ j, c }); }, members: 7, async groupMetadata() { return { subject: 'Test Group', participants: Array.from({ length: sock.members }, (_, i) => ({ id: `${i}@s.whatsapp.net` })) }; }, async profilePictureUrl(j) { if (j.includes('nopic') || j.includes('nogroup')) throw new Error('item-not-found'); return `https://pps.whatsapp.net/${encodeURIComponent(j)}.jpg`; }, async updateProfileName(n) { sock.profile.name = n; }, async updateProfileStatus(n) { sock.profile.status = n; }, async groupParticipantsUpdate(chat, ids, action) { sock.sent.push({ j: chat, c: { action, ids } }); } };
    const h = { sock, tenantId, sessionDir, phone, method, hooks, closed: false, loggedOut: false, async close() { h.closed = true; }, async logout() { h.loggedOut = true; } };
    made.push(h);
    setImmediate(() => { if (h.closed) return; if (method === 'pairing') hooks.onPairingCode(crypto.randomBytes(4).toString('hex').toUpperCase().replace(/(....)(....)/, '$1-$2')); else if (method === 'qr') hooks.onConnection({ qr: `QR-${crypto.randomBytes(6).toString('hex')}` }); });
    return h;
  };
  f.made = made; f.last = (tid) => [...made].reverse().find((h) => h.tenantId === tid);
  f.link = (h, number) => { fs.mkdirSync(h.sessionDir, { recursive: true }); fs.writeFileSync(path.join(h.sessionDir, 'creds.json'), JSON.stringify({ me: number, secret: crypto.randomBytes(8).toString('hex') })); h.sock.user = { id: `${number}:7@s.whatsapp.net` }; h.hooks.onConnection({ connection: 'open' }); };
  return f;
}
const msg = (chat, text, from, extra = {}) => ({ type: 'notify', messages: [{ key: { remoteJid: chat, fromMe: false, id: `M${crypto.randomBytes(4).toString('hex')}`, participant: chat.endsWith('@g.us') ? from : undefined }, pushName: 'Friend', message: { conversation: text }, ...extra }] });

async function boot(o = {}) {
  const root = o.root || fs.mkdtempSync(path.join(os.tmpdir(), 'plat-')); const codes = {}; const clock = { t: Date.now() }; const factory = o.factory || fakeFactory(); const ai = [];
  const yc = create({ now: () => clock.t, rootDir: root, logger: quiet, noSchedulers: true, settings: { ownerNumber: '2347034777523', ownerEmail: OWNER }, notify: async () => true, env: { OPENAI_API_KEY: 'sk-platform-test' }, soundSystem: { handle: async () => true, _db: new Map() } });
  const server = start({ yc, root, port: 0, log: quiet, now: () => clock.t, noRestore: o.noRestore !== false, env: { OPENAI_API_KEY: 'sk-platform-test', APP_SECRET: 'p'.repeat(40), PAY_BANK_NAME: 'OPay', PAY_ACCOUNT_NUMBER: '9013045904', ...(o.env || {}) }, fetchImpl: o.fetchImpl,
    deliver: async (email, code) => { codes[email] = code; return ['email']; },
    platformOpts: { sessionFactory: factory, isAdminFn: async () => ({ isSenderAdmin: true, isBotAdmin: true }), aiFetch: o.aiFetch || (async (url, init) => { ai.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'AI says hi' } }] }) }; }), projectRoot: o.projectRoot, runner: o.runner, github: o.github, maxSessions: o.maxSessions ?? 5, pairingTtlMs: o.pairingTtlMs ?? 120000, attemptsPerWindow: o.attempts ?? 5, backoff: [20, 20] } });
  await once(server, 'listening'); const base = `http://127.0.0.1:${server.address().port}`; const ip = `10.9.${++ipN}.1`; const app = server.app;
  const call = async (method, p, body, token, headers = {}) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch (_) {} return { status: r.status, json: j }; };
  const signup = async (email, username = 'tester', password = 'correct horse 9') => { const r = await call('POST', '/api/v2/auth/register', { email, username, password }); assert.equal(r.status, 200, JSON.stringify(r.json)); const v = await call('POST', '/api/v2/auth/verify', { email, code: codes[email] }); assert.equal(v.status, 200, JSON.stringify(v.json)); return v.json.token; };
  const tenantOf = (email) => app.platform.data.tenants[app.platform.byEmail(email).tenantId];
  const connect = async (token, email, number) => { const r = await call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: number }, token); assert.equal(r.status, 200, JSON.stringify(r.json)); await sleep(20); const t = tenantOf(email); factory.link(factory.last(t.id), number); await sleep(5); return t; };
  return { clock, yc, server, app, base, call, signup, connect, tenantOf, factory, codes, root, ai, close: () => { app.sessions.shutdown(); server.close(); } };
}
const cmd = (s, t, chat, text, from = 'friend@s.whatsapp.net') => { s.clock.t += 2500; return s.app.runtime.process(t.id, s.factory.last(t.id).sock, msg(chat, text, from)); };
const lastText = (h) => { const m = [...h.sock.sent].reverse().find((x) => x.c && x.c.text); return m ? m.c.text : ''; };


module.exports = { quiet, OWNER, sleep, fakeFactory, msg, boot, cmd, lastText, fs, os, path, crypto };
