'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { once } = require('events');
const { create } = require('../modules/youngCeo');
const { start } = require('../server');
const { sendMail } = require('../server/mail');
const { createRemoteSync } = require('../modules/remoteSync');

const quiet = { log() {}, warn() {}, error() {} };
const OWNER_EMAIL = 'kingomarix58@gmail.com';
const SECRET = 'x'.repeat(40);
let ipN = 0;

async function boot(o = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-')); const notifs = []; const codes = {};
  const yc = create({ rootDir: root, logger: quiet, noSchedulers: true, settings: { ownerNumber: '2347034777523', ownerEmail: OWNER_EMAIL }, notify: async (jid, text) => { notifs.push({ jid, text }); return o.notifyOk !== false; }, fetchImpl: o.aiFetch, env: { OPENAI_API_KEY: 'x', AI_DAILY_LIMIT: '3', ...(o.aiEnv || {}) }, soundSystem: { handle: async () => true } });
  const state = { t: Date.now() };
  const server = start({ yc, root, port: 0, log: quiet, now: () => state.t, fetchImpl: o.fetchImpl, env: { APP_SECRET: SECRET, PAY_BANK_NAME: 'OPay', PAY_ACCOUNT_NUMBER: '9013045904', ...(o.env || {}) }, deliver: o.deliver || (async (email, code) => { codes[email] = code; return ['email']; }) });
  await once(server, 'listening'); const base = `http://127.0.0.1:${server.address().port}`; const ip = `10.0.0.${++ipN}`;
  const call = async (method, p, body, token, headers = {}) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }); let j = null; try { j = await r.json(); } catch (_) {} return { status: r.status, json: j, headers: r.headers }; };
  const login = async (email) => { await call('POST', '/api/auth/request', { email }); const r = await call('POST', '/api/auth/verify', { email, code: codes[email.trim().toLowerCase()] }); return r.json.token; };
  return { yc, server, base, call, login, notifs, codes, root, state, close: () => server.close() };
}

test('health, config and static files (with traversal protection)', async () => {
  const s = await boot(); try {
    assert.equal((await s.call('GET', '/health')).json.ok, true);
    assert.equal((await s.call('GET', '/api/config')).json.appName, 'YOUNG CEO BOT');
    const html = await (await fetch(s.base + '/')).text(); assert.match(html, /ALPHA ORGANIZATION/);
    for (const p of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/settings.js', '/.env', '/nope.txt']) assert.equal((await fetch(s.base + p)).status, 404, p);
  } finally { s.close(); }
});

test('e-mail code sign-in: free users see a paywall, tampered/expired/guessed codes fail', async () => {
  const s = await boot(); try {
    assert.equal((await s.call('POST', '/api/auth/request', { email: 'nope' })).status, 400);
    await s.call('POST', '/api/auth/request', { email: 'Fan@Example.com ' });
    assert.equal((await s.call('POST', '/api/auth/verify', { email: 'fan@example.com', code: '000000' })).status, 400);
    const ok = await s.call('POST', '/api/auth/verify', { email: 'fan@example.com', code: s.codes['fan@example.com'] }); assert.equal(ok.status, 200);
    const me = await s.call('GET', '/api/me', undefined, ok.json.token); assert.equal(me.json.role, 'user'); assert.equal(me.json.subscriptionRequired, true); assert.equal(me.json.plan, 'free');
    assert.equal((await s.call('POST', '/api/auth/verify', { email: 'fan@example.com', code: s.codes['fan@example.com'] })).status, 400, 'code is single use');
    const [b, m] = ok.json.token.split('.'); const forged = Buffer.from(JSON.stringify({ e: OWNER_EMAIL, iat: 1, exp: Date.now() + 1e9 })).toString('base64url');
    assert.equal((await s.call('GET', '/api/me', undefined, `${forged}.${m}`)).status, 401, 'forged owner token rejected');
    assert.equal((await s.call('GET', '/api/me', undefined, `${b}x.${m}`)).status, 401); assert.equal((await s.call('GET', '/api/me')).status, 401);
    await s.call('POST', '/api/auth/request', { email: 'late@example.com' }); s.state.t += 11 * 60000;
    assert.equal((await s.call('POST', '/api/auth/verify', { email: 'late@example.com', code: s.codes['late@example.com'] })).status, 400, 'expired');
    await s.call('POST', '/api/auth/request', { email: 'brute@example.com' });
    for (let i = 0; i < 5; i++) await s.call('POST', '/api/auth/verify', { email: 'brute@example.com', code: '111111' });
    assert.notEqual((await s.call('POST', '/api/auth/verify', { email: 'brute@example.com', code: s.codes['brute@example.com'] })).status, 200, 'locked after 5 wrong tries');
    for (let i = 0; i < 3; i++) await s.call('POST', '/api/auth/request', { email: 'spam@example.com' });
    assert.equal((await s.call('POST', '/api/auth/request', { email: 'spam@example.com' })).status, 429);
  } finally { s.close(); }
});

test('owner e-mail: full access, never a plan or payment, admin API works; others are blocked', async () => {
  const s = await boot(); try {
    const t = await s.login('  KingOmariX58@Gmail.com '); const me = await s.call('GET', '/api/me', undefined, t);
    assert.equal(me.json.role, 'owner'); assert.equal(me.json.subscriptionRequired, false); assert.equal(me.json.access, 'full'); assert.equal(me.json.plan, 'owner');
    const plans = await s.call('GET', '/api/plans', undefined, t); assert.equal(plans.json.subscriptionRequired, false); assert.deepEqual(plans.json.plans, []);
    assert.equal((await s.call('POST', '/api/pay/manual', { planId: 'pro-monthly' }, t)).status, 400);
    assert.equal((await s.call('GET', '/api/admin/overview', undefined, t)).status, 200);
    const f = await s.call('GET', '/api/admin/features', undefined, t); assert.ok(f.json.features.length >= 8);
    await s.call('POST', '/api/admin/features', { id: 'games', on: false }, t); assert.equal(s.yc.features.isEnabled('games', 'x@g.us'), false);
    assert.equal((await s.call('POST', '/api/admin/features', { id: 'nope', on: false }, t)).status, 400);
    await s.call('POST', '/api/admin/maintenance', { on: true }, t); assert.equal(s.yc.stores.misc.data.maintenance, true);
    const u = await s.login('user@example.com'); for (const p of ['/api/admin/overview', '/api/admin/users', '/api/admin/payments', '/api/admin/features', '/api/admin/pairing']) assert.equal((await s.call('GET', p, undefined, u)).status, 403, p);
    assert.equal((await s.call('POST', '/api/admin/grant', { email: 'a@b.co', days: 5 }, u)).status, 403);
    assert.equal((await s.call('POST', '/api/admin/maintenance', { on: false }, u)).status, 403);
    s.yc.billing.grantDays('plus@example.com', 30); assert.equal(s.yc.billing.accountView('kingomarix58+x@gmail.com').role, 'user', 'look-alike addresses are not the owner');
  } finally { s.close(); }
});

test('owner login code goes to WhatsApp; falls back to server log; others need e-mail', async () => {
  const sent = []; const s = await boot({ deliver: undefined, env: {} }); s.close();
  const logs = []; const root = fs.mkdtempSync(path.join(os.tmpdir(), 'srv2-')); const wa = [];
  const yc = create({ rootDir: root, logger: quiet, noSchedulers: true, settings: { ownerNumber: '2347034777523', ownerEmail: OWNER_EMAIL }, notify: async (jid, text) => { wa.push({ jid, text }); return true; }, soundSystem: { handle: async () => true } });
  const server = start({ yc, root, port: 0, log: { log: (m) => logs.push(m), warn() {}, error() {} }, env: { APP_SECRET: SECRET } }); await once(server, 'listening'); const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '9.9.9.9' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  try {
    const r = await post('/api/auth/request', { email: OWNER_EMAIL }); assert.equal(r.status, 200); assert.deepEqual(r.json.channels, ['whatsapp']);
    assert.equal(wa[0].jid, '2347034777523@s.whatsapp.net'); const code = wa[0].text.match(/\b(\d{6})\b/)[1];
    assert.equal((await post('/api/auth/verify', { email: OWNER_EMAIL, code })).status, 200);
    const n = await post('/api/auth/request', { email: 'someone@example.com' }); assert.equal(n.status, 503); assert.match(n.json.error, /SMTP/);
  } finally { server.close(); }
});

test('manual payment flow: pending -> owner approves -> app + WhatsApp premium; reject; limits; idempotent', async () => {
  const s = await boot(); try {
    const ot = await s.login(OWNER_EMAIL), ut = await s.login('buyer@example.com');
    const plans = await s.call('GET', '/api/plans', undefined, ut); assert.equal(plans.json.payment.accountNumber, '9013045904'); assert.equal(plans.json.payment.bank, 'OPay'); assert.equal(plans.json.plans.length, 8);
    assert.equal((await s.call('POST', '/api/pay/manual', { planId: 'bogus' }, ut)).status, 400); assert.equal((await s.call('POST', '/api/pay/manual', { planId: 'pro-monthly', whatsapp: '12' }, ut)).status, 400);
    const p = await s.call('POST', '/api/pay/manual', { planId: 'pro-monthly', whatsapp: '07031112222', senderName: 'Ada' }, ut); assert.equal(p.status, 200);
    assert.match(p.json.instructions, /9013045904/); assert.match(p.json.instructions, new RegExp(p.json.payment.ref)); assert.equal(p.json.payment.whatsapp, '2347031112222@s.whatsapp.net');
    assert.ok(s.notifs.some((n) => n.jid === '2347034777523@s.whatsapp.net' && n.text.includes(p.json.payment.ref)), 'owner is told on WhatsApp');
    assert.equal((await s.call('GET', '/api/me', undefined, ut)).json.premium, false);
    assert.equal((await s.call('POST', `/api/admin/payments/${p.json.payment.id}/approve`, {}, ut)).status, 403, 'users cannot self-approve');
    assert.equal((await s.call('GET', '/api/admin/payments?status=pending', undefined, ot)).json.payments.length, 1);
    const a = await s.call('POST', `/api/admin/payments/${p.json.payment.id}/approve`, {}, ot); assert.equal(a.status, 200); assert.equal(a.json.payment.status, 'approved');
    const me = await s.call('GET', '/api/me', undefined, ut); assert.equal(me.json.premium, true); assert.equal(me.json.subscriptionRequired, false);
    assert.equal(s.yc.world.isPremium('2347031112222@s.whatsapp.net'), true, 'bot premium on the WhatsApp number');
    assert.ok(s.notifs.some((n) => n.jid === '2347031112222@s.whatsapp.net' && /Premium activated/.test(n.text)));
    const until = me.json.premiumUntil; assert.equal((await s.call('POST', `/api/admin/payments/${p.json.payment.id}/approve`, {}, ot)).json.already, true); assert.equal((await s.call('GET', '/api/me', undefined, ut)).json.premiumUntil, until, 'no double grant');
    const q = await s.call('POST', '/api/pay/manual', { planId: 'business-yearly' }, ut); await s.call('POST', `/api/admin/payments/${q.json.payment.ref}/reject`, {}, ot); assert.equal((await s.call('GET', '/api/pay/mine', undefined, ut)).json.payments.find((x) => x.id === q.json.payment.id).status, 'rejected');
    const t2 = await s.login('spam@example.com'); for (let i = 0; i < 3; i++) assert.equal((await s.call('POST', '/api/pay/manual', { planId: 'pro-monthly' }, t2)).status, 200); assert.equal((await s.call('POST', '/api/pay/manual', { planId: 'pro-monthly' }, t2)).status, 429);
    assert.equal((await s.call('POST', '/api/admin/grant', { email: 'gift@example.com', days: 10, whatsapp: '2348000000000' }, ot)).status, 200); assert.equal(s.yc.billing.accountView('gift@example.com').premium, true);
  } finally { s.close(); }
});

test('WhatsApp owner commands: $payments $approve $reject $grant (owner only)', async () => {
  const s = await boot(); try {
    const p = s.yc.billing.createPayment({ email: 'w@example.com', planId: 'pro-monthly', whatsapp: '2348011111111' }); const sent = []; const sock = { sendMessage: async (j, c) => { sent.push(c.text); } };
    const mk = (text, owner) => ({ sock, message: { key: { id: 'A1' }, pushName: 'x', message: {} }, chatId: 'o@s.whatsapp.net', senderId: 'o@s.whatsapp.net', isGroup: false, text, rawText: text, isOwner: owner, getIsAdmin: async () => false });
    let t = Date.now(); const y = s.yc; const run = (text, owner) => { return y.handle(mk(text, owner)); };
    await run('$approve ' + p.ref, false); assert.match(sent.at(-1), /OWNER ONLY/);
    await new Promise((r) => setTimeout(r, 1300)); await run('$payments', true); assert.match(sent.at(-1), new RegExp(p.ref));
    await new Promise((r) => setTimeout(r, 1300)); await run('$approve ' + p.ref, true); assert.match(sent.at(-1), /Approved/); assert.equal(s.yc.billing.accountView('w@example.com').premium, true);
    await new Promise((r) => setTimeout(r, 1300)); await run('$grant buyer2@example.com 7', true); assert.match(sent.at(-1), /granted/); assert.equal(s.yc.billing.accountView('buyer2@example.com').premium, true);
  } finally { s.close(); }
});

test('Paystack (optional): init needs a key; webhook needs a valid signature and the right amount', async () => {
  const calls = []; const fetchImpl = async (url, init) => { calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization }); return { ok: true, json: async () => ({ status: true, data: { authorization_url: 'https://checkout.paystack.com/abc' } }) }; };
  const none = await boot(); try { const t = await none.login('a@example.com'); assert.equal((await none.call('POST', '/api/pay/paystack/init', { planId: 'pro-monthly' }, t)).status, 503); } finally { none.close(); }
  const s = await boot({ env: { PAYSTACK_SECRET_KEY: 'sk_test_123' }, fetchImpl }); try {
    const t = await s.login('card@example.com'); const r = await s.call('POST', '/api/pay/paystack/init', { planId: 'pro-monthly', whatsapp: '2348022222222' }, t);
    assert.equal(r.json.url, 'https://checkout.paystack.com/abc'); assert.equal(calls[0].body.amount, 250000); assert.equal(calls[0].body.currency, 'NGN'); assert.equal(calls[0].auth, 'Bearer sk_test_123');
    const ref = r.json.reference; const sign = (b) => crypto.createHmac('sha512', 'sk_test_123').update(b).digest('hex');
    const ev = (amount, extra = {}) => JSON.stringify({ event: 'charge.success', data: { reference: ref, status: 'success', currency: 'NGN', amount, ...extra } });
    assert.equal((await s.call('POST', '/api/webhooks/paystack', ev(250000), undefined, { 'x-paystack-signature': 'bad' })).status, 401);
    const low = ev(100); await s.call('POST', '/api/webhooks/paystack', low, undefined, { 'x-paystack-signature': sign(low) }); assert.equal(s.yc.billing.find(ref).status, 'pending', 'underpayment is not approved');
    const good = ev(250000); assert.equal((await s.call('POST', '/api/webhooks/paystack', good, undefined, { 'x-paystack-signature': sign(good) })).status, 200);
    assert.equal(s.yc.billing.find(ref).status, 'approved'); assert.equal(s.yc.billing.accountView('card@example.com').premium, true);
    const manual = s.yc.billing.createPayment({ email: 'm@example.com', planId: 'pro-monthly' }); const mev = JSON.stringify({ event: 'charge.success', data: { reference: manual.ref, status: 'success', currency: 'NGN', amount: 250000 } });
    await s.call('POST', '/api/webhooks/paystack', mev, undefined, { 'x-paystack-signature': sign(mev) }); assert.equal(s.yc.billing.find(manual.ref).status, 'pending', 'manual transfers are never auto-approved by a webhook');
  } finally { s.close(); }
});

test('CORS: only the app and configured origins; preflight works', async () => {
  const s = await boot({ env: { ALLOWED_ORIGINS: 'https://my.app' } }); try {
    const ok = await fetch(s.base + '/api/config', { headers: { Origin: 'https://localhost', 'x-forwarded-for': '1.1.1.1' } }); assert.equal(ok.headers.get('access-control-allow-origin'), 'https://localhost');
    assert.equal((await fetch(s.base + '/api/config', { headers: { Origin: 'https://my.app' } })).headers.get('access-control-allow-origin'), 'https://my.app');
    assert.equal((await fetch(s.base + '/api/config', { headers: { Origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null);
    assert.equal((await fetch(s.base + '/api/me', { method: 'OPTIONS', headers: { Origin: 'capacitor://localhost' } })).status, 204);
    assert.equal((await fetch(s.base + '/api/me', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } })).status, 403);
  } finally { s.close(); }
});

test('Google sign-in (optional) verifies audience, issuer and verified e-mail', async () => {
  let payload = {}; const fetchImpl = async () => ({ ok: true, json: async () => payload });
  const s = await boot({ env: { GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com' }, fetchImpl }); try {
    const good = { aud: 'cid.apps.googleusercontent.com', iss: 'https://accounts.google.com', email_verified: 'true', email: OWNER_EMAIL, exp: String(Math.floor(Date.now() / 1000) + 600) };
    payload = good; const r = await s.call('POST', '/api/auth/google', { idToken: 't' }); assert.equal(r.status, 200); assert.equal(r.json.account.role, 'owner'); assert.equal(r.json.account.subscriptionRequired, false);
    for (const bad of [{ aud: 'other' }, { email_verified: 'false' }, { iss: 'evil.com' }, { exp: '1' }]) { payload = { ...good, ...bad }; assert.equal((await s.call('POST', '/api/auth/google', { idToken: 't' })).status, 401, JSON.stringify(bad)); }
  } finally { s.close(); }
  const off = await boot(); try { assert.equal((await off.call('POST', '/api/auth/google', { idToken: 't' })).status, 404); } finally { off.close(); }
});

test('SMTP client speaks the protocol, cleans headers and dot-stuffs', async () => {
  const got = [];
  const srv = net.createServer((sock) => {
    let data = false, authStep = 0, buf = ''; sock.write('220 ready\r\n');
    sock.on('data', (d) => {
      buf += d.toString();
      for (;;) {
        if (data) { const end = buf.indexOf('\r\n.\r\n'); if (end < 0) break; got.push(buf.slice(0, end)); buf = buf.slice(end + 5); data = false; sock.write('250 queued\r\n'); continue; }
        const i = buf.indexOf('\r\n'); if (i < 0) break; const line = buf.slice(0, i); buf = buf.slice(i + 2); got.push(line);
        if (authStep === 1) { authStep = 2; sock.write('334 UGFzc3dvcmQ6\r\n'); }
        else if (authStep === 2) { authStep = 0; sock.write('235 ok\r\n'); }
        else if (/^EHLO/.test(line)) sock.write('250-hi\r\n250 AUTH LOGIN\r\n');
        else if (line === 'AUTH LOGIN') { authStep = 1; sock.write('334 VXNlcm5hbWU6\r\n'); }
        else if (/^MAIL FROM|^RCPT TO/.test(line)) sock.write('250 ok\r\n');
        else if (line === 'DATA') { data = true; sock.write('354 go\r\n'); }
        else if (line === 'QUIT') sock.end();
      }
    });
  }); srv.listen(0); await once(srv, 'listening');
  try {
    await sendMail({ host: '127.0.0.1', port: srv.address().port, secure: false, user: 'bot@example.com', pass: 'pw', to: 'a@b.co', subject: 'Code\r\nBcc: evil@x.co', text: 'Your code 123456\n.dot line' });
    const all = got.join('\n'); assert.match(all, /RCPT TO:<a@b\.co>/); assert.match(all, /Subject: Code Bcc: evil@x\.co/); assert.doesNotMatch(all, /^Bcc:/m); assert.match(all, /123456/); assert.match(all, /\.\.dot line/);
    assert.ok(got.includes(Buffer.from('bot@example.com').toString('base64')) && got.includes(Buffer.from('pw').toString('base64')));
    await assert.rejects(() => sendMail({ host: '127.0.0.1', port: srv.address().port, secure: false, to: 'bad address', subject: 's', text: 't' }), /invalid address/);
  } finally { srv.close(); }
});

test('remote sync with Supabase REST: data + WhatsApp session restore, deletions, safety', async () => {
  const rows = new Map(); const seen = [];
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url, init }); const u = new URL(url); const method = init.method || 'GET';
    if (method === 'GET') return { ok: true, status: 200, json: async () => [...rows.values()] };
    if (method === 'POST') { JSON.parse(init.body).forEach((r) => rows.set(r.name, r)); return { ok: true, status: 201, text: async () => '' }; }
    if (method === 'DELETE') { rows.delete(decodeURIComponent(u.searchParams.get('name').replace(/^eq\./, ''))); return { ok: true, status: 204, text: async () => '' }; }
    return { ok: false, status: 400, text: async () => 'bad' };
  };
  const env = { SUPABASE_URL: 'https://abc.supabase.co/', SUPABASE_SERVICE_KEY: 'sb_secret_abc' };
  const mk = () => ({ data: fs.mkdtempSync(path.join(os.tmpdir(), 'sbd-')), session: fs.mkdtempSync(path.join(os.tmpdir(), 'sbs-')) });
  const a = mk(); fs.writeFileSync(path.join(a.data, 'users.json'), '{"u":1}'); fs.writeFileSync(path.join(a.session, 'creds.json'), '{"creds":1}'); fs.writeFileSync(path.join(a.session, 'pre-key-1.json'), '{"k":1}'); fs.writeFileSync(path.join(a.data, 'huge.json'), 'x'.repeat(60));
  const s1 = createRemoteSync({ env, dataDir: a.data, sessionDir: a.session, fetchImpl, log: quiet, maxBytes: 50 }); assert.equal(s1.kind, 'supabase'); assert.equal(s1.sessionSync, true);
  assert.equal((await s1.pushChanged()).pushed, 3); assert.ok(rows.has('data/users.json') && rows.has('session/creds.json') && !rows.has('data/huge.json'));
  assert.equal(seen[0].init.headers.apikey, 'sb_secret_abc'); assert.equal(seen[0].init.headers.Authorization, undefined, 'new-style secret keys are sent as apikey only'); assert.match(seen[0].url, /^https:\/\/abc\.supabase\.co\/rest\/v1\/kv/);
  assert.equal((await s1.pushChanged()).pushed, 0);
  // brand-new empty server (e.g. fresh Render deploy): everything comes back, including the session
  const b = mk(); const s2 = createRemoteSync({ env, dataDir: b.data, sessionDir: b.session, fetchImpl, log: quiet }); assert.equal((await s2.pullAll()).pulled, 3);
  assert.equal(fs.readFileSync(path.join(b.session, 'creds.json'), 'utf8'), '{"creds":1}'); assert.equal(fs.readFileSync(path.join(b.data, 'users.json'), 'utf8'), '{"u":1}');
  // an existing local session is never overwritten
  fs.writeFileSync(path.join(b.session, 'creds.json'), '{"creds":"local"}'); await createRemoteSync({ env, dataDir: b.data, sessionDir: b.session, fetchImpl, log: quiet }).pullAll(); assert.equal(fs.readFileSync(path.join(b.session, 'creds.json'), 'utf8'), '{"creds":"local"}');
  // files deleted locally (Baileys rotates keys) are removed remotely
  fs.unlinkSync(path.join(a.session, 'pre-key-1.json')); const r = await s1.pushChanged(); assert.equal(r.removed, 1); assert.ok(!rows.has('session/pre-key-1.json'));
  // hostile rows cannot escape the folders
  rows.set('data/../evil.json', { name: 'data/../evil.json', body: 'x', ts: 1 }); rows.set('session/../../evil.json', { name: 'session/../../evil.json', body: 'x', ts: 1 }); const c = mk(); await createRemoteSync({ env, dataDir: c.data, sessionDir: c.session, fetchImpl, log: quiet }).pullAll();
  assert.ok(!fs.existsSync(path.join(c.data, '..', 'evil.json')) && !fs.existsSync(path.join(c.session, '..', '..', 'evil.json')));
  // session sync can be switched off; JWT keys also get a Bearer header; failures never throw
  assert.equal(createRemoteSync({ env: { ...env, SESSION_SYNC: 'false' }, dataDir: a.data, sessionDir: a.session, fetchImpl }).sessionSync, false);
  const jwt = 'eyJhbGciOi.eyJyb2xl.c2ln'; seen.length = 0; await createRemoteSync({ env: { ...env, SUPABASE_SERVICE_KEY: jwt }, dataDir: c.data, sessionDir: c.session, fetchImpl, log: quiet }).pullAll(); assert.equal(seen[0].init.headers.Authorization, `Bearer ${jwt}`);
  const dead = createRemoteSync({ env, dataDir: a.data, sessionDir: a.session, fetchImpl: async () => ({ ok: false, status: 500, text: async () => 'down' }), log: quiet }); fs.writeFileSync(path.join(a.data, 'new.json'), '{}'); assert.match((await dead.pushChanged()).error, /Supabase HTTP 500/);
  assert.equal(createRemoteSync({ env: {}, dataDir: a.data }).enabled, false); assert.deepEqual(await createRemoteSync({ env: {}, dataDir: a.data }).pullAll(), { pulled: 0 });
});

test('remote sync also works with Upstash (alternative)', async () => {
  const kv = new Map(), sets = new Map();
  const fetchImpl = async (url, init) => { const out = JSON.parse(init.body).map(([c, k, v]) => { if (c === 'SET') { kv.set(k, v); return { result: 'OK' }; } if (c === 'GET') return { result: kv.has(k) ? kv.get(k) : null }; if (c === 'SADD') { (sets.get(k) || sets.set(k, new Set()).get(k)).add(v); return { result: 1 }; } if (c === 'SMEMBERS') return { result: [...(sets.get(k) || [])] }; return { result: 1 }; }); return { ok: true, json: async () => out }; };
  const env = { UPSTASH_REDIS_REST_URL: 'https://x.upstash.io', UPSTASH_REDIS_REST_TOKEN: 't' }; const d1 = fs.mkdtempSync(path.join(os.tmpdir(), 'u1-')), d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'u2-'));
  fs.writeFileSync(path.join(d1, 'users.json'), '{"a":1}'); assert.equal((await createRemoteSync({ env, dataDir: d1, fetchImpl, log: quiet }).pushChanged()).pushed, 1);
  assert.equal((await createRemoteSync({ env, dataDir: d2, fetchImpl, log: quiet }).pullAll()).pulled, 1); assert.equal(fs.readFileSync(path.join(d2, 'users.json'), 'utf8'), '{"a":1}');
});

const aiOk = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Hello from AI' } }] }) });

test('anyone can sign up: free plan limits, premium limits, owner unlimited; AI chat inside the app', async () => {
  const s = await boot({ aiFetch: aiOk }); try {
    const t = await s.login('new.user@example.com'); const me = await s.call('GET', '/api/me', undefined, t); assert.equal(me.json.plan, 'free'); assert.equal(me.json.limits.aiPerDay, 3);
    assert.equal((await s.call('POST', '/api/ai/chat', { message: 'hi' })).status, 401); assert.equal((await s.call('POST', '/api/ai/chat', { message: '  ' }, t)).status, 400);
    for (let i = 0; i < 3; i++) assert.equal((await s.call('POST', '/api/ai/chat', { message: `q${i}` }, t)).json.reply, 'Hello from AI');
    const over = await s.call('POST', '/api/ai/chat', { message: 'one more' }, t); assert.equal(over.status, 429); assert.match(over.json.error, /limit/i);
    s.yc.billing.grantDays('new.user@example.com', 30); assert.equal((await s.call('GET', '/api/me', undefined, t)).json.limits.aiPerDay, 9); assert.equal((await s.call('POST', '/api/ai/chat', { message: 'more' }, t)).status, 200, 'premium gets 3x');
    assert.equal((await s.call('GET', '/api/plans', undefined, await s.login('other@example.com'))).json.limits.premium, 9);
    const ot = await s.login(OWNER_EMAIL); assert.equal((await s.call('GET', '/api/me', undefined, ot)).json.limits.aiPerDay, null); for (let i = 0; i < 6; i++) assert.equal((await s.call('POST', '/api/ai/chat', { message: 'x' }, ot)).status, 200);
    assert.equal((await s.call('POST', '/api/ai/clear', {}, t)).json.ok, true);
  } finally { s.close(); }
  const g = await boot({ aiFetch: aiOk, aiEnv: { AI_GLOBAL_DAILY_LIMIT: '2' } }); try {
    const a = await g.login('a1@example.com'), b = await g.login('b1@example.com'), c = await g.login('c1@example.com');
    assert.equal((await g.call('POST', '/api/ai/chat', { message: 'x' }, a)).status, 200); assert.equal((await g.call('POST', '/api/ai/chat', { message: 'x' }, b)).status, 200);
    const cap = await g.call('POST', '/api/ai/chat', { message: 'x' }, c); assert.equal(cap.status, 429); assert.match(cap.json.error, /capacity/i);
    assert.equal((await g.call('POST', '/api/ai/chat', { message: 'x' }, await g.login(OWNER_EMAIL))).status, 200, 'owner is never blocked by the budget cap');
  } finally { g.close(); }
});

test('link WhatsApp: code is sent to the number, wrong codes fail, numbers are exclusive, premium carries over, profile shows bot data', async () => {
  const s = await boot(); try {
    const t = await s.login('lin@example.com'); const t2 = await s.login('lin2@example.com');
    assert.deepEqual((await s.call('GET', '/api/profile', undefined, t)).json, { linked: false }); assert.equal((await s.call('POST', '/api/whatsapp/link/request', { number: '12' }, t)).status, 400);
    s.yc.billing.grantDays('lin@example.com', 30);
    assert.equal((await s.call('POST', '/api/whatsapp/link/request', { number: '08033334444' }, t)).status, 200); const msg = s.notifs.at(-1); assert.equal(msg.jid, '2348033334444@s.whatsapp.net'); const code = msg.text.match(/\b(\d{6})\b/)[1];
    assert.equal((await s.call('POST', '/api/whatsapp/link/verify', { code: code === '000000' ? '111111' : '000000' }, t)).status, 400);
    assert.equal((await s.call('POST', '/api/whatsapp/link/verify', { code }, t)).status, 200); assert.equal(s.yc.world.isPremium('2348033334444@s.whatsapp.net'), true, 'app premium applies to the bot');
    assert.equal((await s.call('POST', '/api/whatsapp/link/request', { number: '2348033334444' }, t2)).status, 409);
    s.yc.economy.get('2348033334444@s.whatsapp.net', 'Linda').coins = 777; const p = await s.call('GET', '/api/profile', undefined, t); assert.equal(p.json.profile.coins, 777); assert.equal(p.json.whatsapp, '2348033334444');
  } finally { s.close(); }
  const off = await boot({ notifyOk: false }); try { const t = await off.login('off@example.com'); const r = await off.call('POST', '/api/whatsapp/link/request', { number: '2348055556666' }, t); assert.equal(r.status, 503); assert.match(r.json.error, /bot must be online/); } finally { off.close(); }
});

test('privacy: export, delete account (+bot data), owner protected; $privacy $mydata $deleteaccount on WhatsApp', async () => {
  const s = await boot(); try {
    const t = await s.login('gone@example.com'); await s.call('POST', '/api/whatsapp/link/request', { number: '2348077778888' }, t); await s.call('POST', '/api/whatsapp/link/verify', { code: s.notifs.at(-1).text.match(/\b(\d{6})\b/)[1] }, t);
    const jid = '2348077778888@s.whatsapp.net'; s.yc.economy.get(jid, 'Gone').coins = 50; s.yc.billing.createPayment({ email: 'gone@example.com', planId: 'pro-monthly' });
    const ex = await s.call('GET', '/api/export', undefined, t); assert.equal(ex.json.bot.profile.coins, 50); assert.equal(ex.json.payments.length, 1);
    assert.equal((await s.call('POST', '/api/account/delete', {}, t)).status, 400, 'needs explicit confirmation');
    const d = await s.call('POST', '/api/account/delete', { confirm: true, alsoBot: true }, t); assert.equal(d.json.botDataErased, true);
    assert.equal(s.yc.stores.app.data.users['gone@example.com'], undefined); assert.equal(s.yc.stores.users.data.users[jid], undefined); assert.equal(s.yc.stores.app.data.jids[jid], undefined);
    assert.equal(Object.values(s.yc.stores.app.data.payments).length, 1, 'payment records are kept for accounting');
    assert.equal((await s.call('POST', '/api/account/delete', { confirm: true }, await s.login(OWNER_EMAIL))).status, 400);
    const sent = []; const sock = { sendMessage: async (j, c) => { sent.push(c.text); } }; let n = 0;
    const run = (text) => s.yc.handle({ sock, message: { key: { id: `P${++n}` }, pushName: 'Zed', message: {} }, chatId: 'z@s.whatsapp.net', senderId: 'z@s.whatsapp.net', isGroup: false, text, rawText: text, isOwner: false });
    s.yc.economy.get('z@s.whatsapp.net', 'Zed'); s.yc.world.cmds; const wait = () => new Promise((r) => setTimeout(r, 1300));
    await run('$privacy'); assert.match(sent.at(-1), /PRIVACY/); await wait(); await run('$mydata'); assert.match(sent.at(-1), /YOUR DATA/); await wait();
    await run('$deleteaccount confirm'); assert.match(sent.at(-1), /DELETE MY DATA/); assert.ok(s.yc.stores.users.data.users['z@s.whatsapp.net'], 'not deleted without the 2-step confirm'); await wait();
    await run('$deleteaccount confirm'); assert.match(sent.at(-1), /ACCOUNT ERASED/); assert.equal(s.yc.stores.users.data.users['z@s.whatsapp.net'], undefined);
    assert.match(await (await fetch(s.base + '/privacy.html')).text(), /Privacy Policy/);
  } finally { s.close(); }
});
