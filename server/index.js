'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createAuth, loadSecret } = require('./auth');
const { sendMail } = require('./mail');
const { validEmail } = require('../modules/billing');
const { createPlatform } = require('../modules/platform');
const { createRuntime } = require('../modules/tenantRuntime');
const { createSessionManager } = require('../modules/sessionManager');
const { registerPlatformRoutes } = require('./platformApi');
const { createTwoFactor } = require('./twofactor');
const { createProviders } = require('../modules/aiProviders');
const { createPaymentProviders } = require('./paymentProviders');
const { createUpgradeCentre, githubClient } = require('../modules/upgradeCentre');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const BASE_ORIGINS = ['https://localhost', 'http://localhost', 'capacitor://localhost', 'ionic://localhost'];

function createApp({ yc, env = process.env, fetchImpl, now = Date.now, log = console, deliver, publicDir = PUBLIC, root = ROOT, platformOpts = {} } = {}) {
  yc = yc || global.youngCeo; if (!yc) throw new Error('youngCeo not ready');
  const billing = yc.billing;
  const secret = loadSecret(root, env, log);
  const smtp = { host: env.SMTP_HOST || 'smtp.gmail.com', port: Number(env.SMTP_PORT) || 465, secure: env.SMTP_SECURE !== 'false', user: env.SMTP_USER || env.GMAIL_USER || '', pass: env.SMTP_PASS || env.GMAIL_APP_PASSWORD || '' };
  const pay = { bank: env.PAY_BANK_NAME || 'OPay', number: env.PAY_ACCOUNT_NUMBER || '9013045904', name: env.PAY_ACCOUNT_NAME || '' };
  const origins = new Set([...BASE_ORIGINS, ...String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean), ...(env.RENDER_EXTERNAL_URL ? [env.RENDER_EXTERNAL_URL] : [])]);
  const googleClientId = env.GOOGLE_CLIENT_ID || '';
  const paystackSecret = env.PAYSTACK_SECRET_KEY || '';

  const defaultDeliver = async (email, code, isOwner) => {
    const channels = []; const text = `Your YOUNG CEO login code is ${code}\nIt expires in 10 minutes. Never share it with anyone.`;
    if (isOwner && await yc.notify(yc.ownerJid, `🔐 ${text}`)) channels.push('whatsapp');
    if (smtp.user && smtp.pass) { try { await sendMail({ ...smtp, to: email, subject: 'Your YOUNG CEO login code', text }); channels.push('email'); } catch (e) { log.error('[auth] e-mail send failed:', e.message); } }
    if (!channels.length && isOwner) { log.log(`[auth] OWNER LOGIN CODE (no other channel available): ${code}`); channels.push('server-log'); }
    return channels;
  };
  let platform; const auth = createAuth({ secret, billing, store: yc.appStore, deliver: deliver || defaultDeliver, googleClientId, fetchImpl, now, log, tvOf: (e) => { const u = platform && platform.byEmail(e); return u ? (u.tv || 0) : 0; } });

  const settings = yc.settings || require('../settings');
  platform = createPlatform({ root, secret, ownerEmail: settings.ownerEmail, now, log, defaultMaxSessions: Number(env.MAX_SESSIONS) || 3 });
  const providers = createProviders({ platform, env, fetchImpl: platformOpts.aiFetch || fetchImpl, now, log });
  const payProviders = createPaymentProviders({ env, fetchImpl, log });
  const github = platformOpts.github || (env.GITHUB_TOKEN && env.GITHUB_REPO ? githubClient({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO, fetchImpl }) : null);
  const upgrades = createUpgradeCentre({ platform, providers, root: platformOpts.projectRoot || root, now, log, runner: platformOpts.runner, github, env });
  const isAdminFn = platformOpts.isAdminFn || ((...a) => require('../lib/isAdmin')(...a));
  const runtime = createRuntime({ providers, root, platform, soundSystem: platformOpts.soundSystem || yc.sound, fetchImpl: platformOpts.aiFetch || fetchImpl, now, log, env, isAdminFn, ycFactory: platformOpts.ycFactory });
  const sessions = createSessionManager({ root, platform, runtime, factory: platformOpts.sessionFactory, now, log, max: platformOpts.maxSessions, pairingTtlMs: platformOpts.pairingTtlMs, backoff: platformOpts.backoff, attemptsPerWindow: platformOpts.attemptsPerWindow, setTimeoutFn: platformOpts.setTimeoutFn });
  const err = (status, message) => Object.assign(new Error(message), { status });
  const tf = createTwoFactor({ platform, now });
  const bearer = (req) => { const h = String(req.headers.authorization || ''); const p = h.startsWith('Bearer ') ? auth.verifyToken(h.slice(7)) : null; if (!p) return null; const u = platform.byEmail(p.e); return u && (u.tv || 0) !== (p.tv || 0) ? null : p; };   // 'sign out everywhere' invalidates older tokens
  const needUser = (req) => { const p = bearer(req); if (!p) throw err(401, 'Please sign in.'); return p.e; };
  const needOwner = (req) => { const e = needUser(req); if (!billing.isOwnerEmail(e)) throw err(403, 'Owner only.'); return e; };
  const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const botStatus = () => { const b = global.botState || {}; return { connected: !!b.connected, number: b.number || null, uptimeSec: Math.round(process.uptime()) }; };

  // ---- routes: [method, pattern, handler(req, ctx) -> object] ----
  const routes = [];
  const R = (m, p, h) => routes.push({ m, re: new RegExp(`^${p.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), h });
  const registerV2 = () => registerPlatformRoutes(R, { providers, payProviders, upgrades, fetchImpl, tf, env, platform, sessions, runtime, billing, auth, yc, err, ipOf, bearer, now, log, pay, paystack: !!paystackSecret });
  R('GET', '/health', () => ({ ok: true, version: require('../package.json').version, botConnected: !!(global.botState && global.botState.connected) }));
  R('GET', '/api/config', () => ({ appName: 'YOUNG CEO BOT', googleClientId, emailLogin: true }));
  R('POST', '/api/auth/request', async (req, c) => auth.requestCode(c.body.email, ipOf(req)));
  R('POST', '/api/auth/verify', async (req, c) => { if (!auth.hit(`v:${ipOf(req)}`, 30, 600000)) throw err(429, 'Too many attempts.'); return tf.gate(c.body.email, auth.verifyCode(c.body.email, c.body.code)); });
  R('POST', '/api/auth/google', async (req, c) => { if (!auth.hit(`g:${ipOf(req)}`, 30, 600000)) throw err(429, 'Too many attempts.'); const r = await auth.googleLogin(c.body.idToken); return tf.gate(r.account.email, r); });
  const limitsFor = (v) => { const l = yc.ai.limits(); return { aiPerDay: v.role === 'owner' ? null : (v.premium ? l.premium : l.free) }; };
  R('GET', '/api/me', (req) => { const v = billing.accountView(needUser(req)); return { ...v, limits: limitsFor(v) }; });
  R('POST', '/api/ai/chat', async (req, c) => {
    const e = needUser(req); if (!auth.hit(`aichat:${e}`, 20, 60000)) throw err(429, 'Slow down a little.');
    const v = billing.accountView(e); if (!String(c.body.message || '').trim()) throw err(400, 'Type a message first.'); const r = await yc.ai.run('chat', { userId: `app:${e}`, isOwner: v.role === 'owner', premium: v.premium && v.role !== 'owner', input: String(c.body.message || '').slice(0, 1500) });
    if (r.error) throw err(/limit|capacity|busy/i.test(r.error) ? 429 : 503, r.error.replace(/^[^\p{L}\p{N}]+/u, '')); return { reply: r.text };
  });
  R('POST', '/api/ai/clear', (req) => { yc.ai.clear(`app:${needUser(req)}`); return { ok: true }; });
  R('POST', '/api/whatsapp/link/request', async (req, c) => { const e = needUser(req); if (!auth.hit(`link:${e}`, 3, 600000)) throw err(429, 'Too many tries. Wait a few minutes.'); return billing.startLink(e, c.body.number); });
  R('POST', '/api/whatsapp/link/verify', (req, c) => { const e = needUser(req); if (!auth.hit(`linkv:${e}`, 20, 600000)) throw err(429, 'Too many tries.'); return { linked: billing.verifyLink(e, c.body.code) }; });
  R('GET', '/api/profile', (req) => {
    const e = needUser(req); const jid = billing.user(e).whatsapp; if (!jid) return { linked: false };
    const u = yc.stores.users.data.users[jid]; if (!u) return { linked: true, whatsapp: jid.split('@')[0], profile: null };
    const lv = yc.economy.levelFor(u.xp); return { linked: true, whatsapp: jid.split('@')[0], profile: { name: u.name, level: lv, rank: yc.economy.rankFor(lv), xp: u.xp, coins: u.coins, bank: u.bank, streak: u.streak, gamesWon: u.won, gamesPlayed: u.played } };
  });
  R('GET', '/api/export', (req) => { const e = needUser(req); const u = billing.user(e); return { account: billing.accountView(e), whatsapp: u.whatsapp || null, bot: u.whatsapp ? yc.privacy.exportFor(u.whatsapp) : null, payments: billing.mine(e).map((p) => ({ ref: p.ref, plan: p.planName, amount: p.amount, status: p.status, createdAt: p.createdAt })) }; });
  R('POST', '/api/account/delete', (req, c) => {
    const e = needUser(req); if (billing.isOwnerEmail(e)) throw err(400, 'The owner account cannot be deleted from the app.'); if (c.body.confirm !== true) throw err(400, 'Confirmation required.');
    const r = billing.deleteAccount(e); if (c.body.alsoBot && r.jid) yc.privacy.eraseFor(r.jid); return { ok: true, botDataErased: !!(c.body.alsoBot && r.jid) };
  });
  R('GET', '/api/bot/status', (req) => { needUser(req); return botStatus(); });
  R('GET', '/api/plans', (req) => { const e = needUser(req); if (billing.isOwnerEmail(e)) return { subscriptionRequired: false, plans: [] }; return { subscriptionRequired: true, limits: yc.ai.limits(), plans: billing.plans, payment: { bank: pay.bank, accountNumber: pay.number, accountName: pay.name, note: 'Transfer the exact amount, then submit your payment below with the reference shown.' }, paystack: !!paystackSecret }; });
  R('POST', '/api/pay/manual', (req, c) => { const e = needUser(req); const p = billing.createPayment({ email: e, planId: c.body.planId, whatsapp: c.body.whatsapp, senderName: c.body.senderName }); return { payment: p, instructions: `Send ₦${p.amount.toLocaleString('en-US')} to ${pay.bank} ${pay.number}${pay.name ? ` (${pay.name})` : ''} and put "${p.ref}" in the narration. Your premium turns on as soon as the owner confirms the transfer.` }; });
  R('GET', '/api/pay/mine', (req) => ({ payments: billing.mine(needUser(req)) }));
  R('POST', '/api/pay/paystack/init', async (req, c) => {
    const e = needUser(req); if (!paystackSecret) throw err(503, 'Card/instant payments are not enabled on this server.');
    const p = billing.createPayment({ email: e, planId: c.body.planId, whatsapp: c.body.whatsapp, senderName: c.body.senderName, method: 'paystack' });
    const f = fetchImpl || globalThis.fetch;
    const r = await f('https://api.paystack.co/transaction/initialize', { method: 'POST', headers: { Authorization: `Bearer ${paystackSecret}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: e, amount: p.amount * 100, currency: 'NGN', reference: p.ref, metadata: { paymentId: p.id } }) });
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.status || !j.data) { billing.reject(p.id, 'system'); throw err(502, 'Could not start the payment. Try again.'); }
    return { reference: p.ref, url: j.data.authorization_url };
  });
  R('POST', '/api/webhooks/paystack', (req, c) => {
    const sig = String(req.headers['x-paystack-signature'] || ''); const mac = crypto.createHmac('sha512', paystackSecret || 'x').update(c.raw).digest('hex');
    const a = Buffer.from(sig), b = Buffer.from(mac); if (!paystackSecret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw err(401, 'bad signature');
    const ev = c.body; if (ev.event === 'charge.success' && ev.data) {
      const p = billing.find(ev.data.reference);
      if (p && p.method === 'paystack' && ev.data.status === 'success' && ev.data.currency === 'NGN' && Number(ev.data.amount) >= p.amount * 100) billing.approve(p.id, 'paystack');
      else log.warn(`[pay] webhook ignored for ${ev.data.reference} (unknown, wrong amount or not paystack)`);
    } else if (ev.event && /failed/.test(ev.event) && ev.data) { const p = billing.find(ev.data.reference); if (p && p.method === 'paystack' && p.status === 'pending') billing.reject(p.id, 'paystack'); }
    return { ok: true };
  });
  R('GET', '/api/admin/overview', (req) => { needOwner(req); const u = billing.users(); return { users: u.length, premium: u.filter((x) => x.premium).length, pending: billing.list('pending').length, bot: botStatus(), maintenance: !!yc.stores.misc.data.maintenance }; });
  R('GET', '/api/admin/users', (req) => { needOwner(req); return { users: billing.users() }; });
  R('GET', '/api/admin/payments', (req) => { needOwner(req); const s = new URL(req.url, 'http://x').searchParams.get('status'); return { payments: billing.list(s || undefined).slice(0, 100) }; });
  R('POST', '/api/admin/payments/:id/approve', (req, c) => { const e = needOwner(req); const r = billing.approve(c.params.id, e); return { payment: r.payment, already: !!r.already }; });
  R('POST', '/api/admin/payments/:id/reject', (req, c) => { const e = needOwner(req); const r = billing.reject(c.params.id, e); return { payment: r.payment, already: !!r.already }; });
  R('POST', '/api/admin/grant', (req, c) => { needOwner(req); const days = parseInt(c.body.days, 10); if (!(days >= 1 && days <= 3650)) throw err(400, 'Days must be 1-3650.'); const email = String(c.body.email || '').trim().toLowerCase(); if (!validEmail(email)) throw err(400, 'Valid email required.'); const jid = c.body.whatsapp ? billing.phoneToJid(c.body.whatsapp) : null; return { until: billing.grantDays(email, days, jid) }; });
  R('GET', '/api/admin/features', (req) => { needOwner(req); return { features: yc.features.FEATURES.map((f) => ({ id: f.id, label: f.label, on: yc.features.own('global', null, f.id) })) }; });
  R('POST', '/api/admin/features', (req, c) => { needOwner(req); if (!yc.features.FEATURES.some((f) => f.id === c.body.id)) throw err(400, 'Unknown feature.'); yc.features.set('global', null, c.body.id, !!c.body.on); return { ok: true }; });
  R('POST', '/api/admin/maintenance', (req, c) => { needOwner(req); yc.stores.misc.data.maintenance = !!c.body.on; yc.stores.misc.save(); return { maintenance: !!c.body.on }; });
  R('GET', '/api/admin/pairing', (req) => { needOwner(req); const b = global.botState || {}; return { connected: !!b.connected, number: b.number || null, pairingCode: b.connected ? null : (b.pairingCode || null), hint: b.connected ? 'Bot is linked.' : 'WhatsApp > Linked devices > Link with phone number, then enter this code.' }; });

  registerV2();

  // ---- static files (the web app / APK front end) ----
  function serveStatic(req, res) {
    let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (_) { return false; }
    if (p === '/') p = '/index.html';
    const abs = path.normalize(path.join(publicDir, p));
    if (!abs.startsWith(publicDir + path.sep) || path.basename(abs).startsWith('.')) { res.writeHead(404); res.end('Not found'); return true; }
    let st; try { st = fs.statSync(abs); } catch (_) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return true; }
    if (!st.isFile()) { res.writeHead(404); res.end('Not found'); return true; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(abs)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(abs).pipe(res); return true;
  }

  const SEC = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' };
  async function handler(req, res) {
    const origin = req.headers.origin; const cors = {};
    if (origin) { if (origins.has(origin)) Object.assign(cors, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '600' }); }
    const send = (status, obj) => { const body = JSON.stringify(obj); res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC, ...cors }); res.end(body); };
    try {
      if (req.method === 'OPTIONS') { res.writeHead(origin && origins.has(origin) ? 204 : 403, { ...SEC, ...cors }); return res.end(); }
      const pathname = new URL(req.url, 'http://x').pathname;
      if (!pathname.startsWith('/api/') && pathname !== '/health') { if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'Method not allowed' }); res.setHeader('X-Content-Type-Options', 'nosniff'); return serveStatic(req, res); }
      if (!auth.hit(`all:${ipOf(req)}`, 240, 60000)) return send(429, { error: 'Slow down.' });
      let match = null; for (const r of routes) { if (r.m !== req.method) continue; const m = r.re.exec(pathname); if (m) { match = { r, params: m.groups || {} }; break; } }
      if (!match) return send(404, { error: 'Not found' });
      let raw = ''; if (req.method === 'POST') { const chunks = []; let n = 0; for await (const ch of req) { n += ch.length; if (n > 100000) return send(413, { error: 'Too large' }); chunks.push(ch); } raw = Buffer.concat(chunks).toString('utf8'); }
      let body = {}; if (raw) { try { body = JSON.parse(raw); } catch (_) { return send(400, { error: 'Invalid JSON' }); } if (typeof body !== 'object' || body === null) body = {}; }
      const out = await match.r.h(req, { body, raw, params: match.params });
      return send(200, out);
    } catch (e) {
      if (e && e.status) return send(e.status, { error: e.message });
      log.error('[server] error:', e && e.stack || e); return send(500, { error: 'Server error' });
    }
  }
  return { handler, auth, routes, platform, sessions, runtime, providers, upgrades, payProviders };
}

function start(opts = {}) {
  const env = opts.env || process.env; const app = createApp(opts);
  const server = http.createServer(app.handler); const port = opts.port !== undefined ? opts.port : (Number(env.PORT) || 3000);
  const sweep = () => { try { app.platform.sweep(); } catch (e) { (opts.log || console).error('[server] sweep failed:', e.message); } }; const st = setInterval(sweep, 3600000); if (st.unref) st.unref(); setTimeout(sweep, 5000).unref();
  server.listen(port, '0.0.0.0', () => { (opts.log || console).log(`[server] web app + API listening on port ${server.address().port}`); if (!opts.noRestore) app.sessions.restoreAll().catch((e) => (opts.log || console).error('[server] session restore failed:', e.message)); });
  server.app = app; return server;
}
module.exports = { start, createApp };
