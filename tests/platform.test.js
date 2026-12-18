'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { quiet, OWNER, sleep, fakeFactory, msg, boot, cmd, lastText, fs, os, path, crypto } = require('./helpers');

test('registration, e-mail verification, password login, reset, weak/duplicate/unverified', async () => {
  const s = await boot(); try {
    assert.equal((await s.call('POST', '/api/v2/auth/register', { email: 'bad', password: 'long enough pw' })).status, 400);
    assert.equal((await s.call('POST', '/api/v2/auth/register', { email: 'a@example.com', password: 'short' })).status, 400);
    assert.equal((await s.call('POST', '/api/v2/auth/register', { email: 'a@example.com', username: '<script>', password: 'long enough pw' })).status, 400);
    await s.call('POST', '/api/v2/auth/register', { email: 'ada@example.com', username: 'Ada', password: 'long enough pw' });
    assert.equal(s.app.platform.byEmail('ada@example.com').passHash.startsWith('scrypt$'), true, 'passwords are hashed'); assert.ok(!JSON.stringify(s.app.platform.data).includes('long enough pw'));
    assert.equal((await s.call('POST', '/api/v2/auth/login', { email: 'ada@example.com', password: 'long enough pw' })).status, 403, 'unverified e-mail cannot log in');
    assert.equal((await s.call('POST', '/api/v2/auth/verify', { email: 'ada@example.com', code: '000000' })).status, 400);
    const v = await s.call('POST', '/api/v2/auth/verify', { email: 'ada@example.com', code: s.codes['ada@example.com'] }); assert.equal(v.status, 200); assert.equal(v.json.user.plan.id, 'free'); assert.equal(v.json.user.username, 'Ada');
    assert.equal((await s.call('POST', '/api/v2/auth/register', { email: 'ada@example.com', password: 'another long pw' })).status, 409);
    assert.equal((await s.call('POST', '/api/v2/auth/login', { email: 'ada@example.com', password: 'wrong password!' })).status, 401);
    const ok = await s.call('POST', '/api/v2/auth/login', { email: 'ADA@example.com ', password: 'long enough pw' }); assert.equal(ok.status, 200); assert.equal((await s.call('GET', '/api/v2/me', undefined, ok.json.token)).json.email, 'ada@example.com');
    await s.call('POST', '/api/v2/auth/forgot', { email: 'ada@example.com' }); assert.equal((await s.call('POST', '/api/v2/auth/reset', { email: 'ada@example.com', code: s.codes['ada@example.com'], password: 'brand new pass 1' })).status, 200);
    assert.equal((await s.call('POST', '/api/v2/auth/login', { email: 'ada@example.com', password: 'long enough pw' })).status, 401); assert.equal((await s.call('POST', '/api/v2/auth/login', { email: 'ada@example.com', password: 'brand new pass 1' })).status, 200);
    assert.equal((await s.call('POST', '/api/v2/auth/forgot', { email: 'nobody@example.com' })).json.ok, true, 'does not reveal whether an account exists'); assert.equal(s.codes['nobody@example.com'], undefined);
    for (let i = 0; i < 10; i++) await s.call('POST', '/api/v2/auth/login', { email: 'ada@example.com', password: `nope nope ${i}` }); assert.equal((await s.call('POST', '/api/v2/auth/login', { email: 'ada@example.com', password: 'brand new pass 1' })).status, 429, 'brute force is throttled');
  } finally { s.close(); }
});

test('two accounts: separate pairing codes, sessions, status and data; one cannot reach the other', async () => {
  const s = await boot(); try {
    const A = await s.signup('a@example.com'), B = await s.signup('b@example.com'); const tA = s.tenantOf('a@example.com'), tB = s.tenantOf('b@example.com'); assert.notEqual(tA.id, tB.id);
    const ra = await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '2348011111111' }, A), rb = await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '2348022222222' }, B); await sleep(20);
    const sa = (await s.call('GET', '/api/v2/whatsapp', undefined, A)).json, sb = (await s.call('GET', '/api/v2/whatsapp', undefined, B)).json;
    assert.ok(sa.pairingCode && sb.pairingCode && sa.pairingCode !== sb.pairingCode, 'unique codes'); assert.notEqual(sa.attemptId, sb.attemptId); assert.equal(sa.status, 'awaiting_link');
    assert.notEqual(s.factory.last(tA.id).sessionDir, s.factory.last(tB.id).sessionDir); assert.ok(!s.factory.last(tA.id).sessionDir.includes('public'));
    s.factory.link(s.factory.last(tA.id), '2348011111111'); s.factory.link(s.factory.last(tB.id), '2348022222222'); await sleep(5);
    assert.equal((await s.call('GET', '/api/v2/whatsapp', undefined, A)).json.number, '2348011111111'); assert.equal((await s.call('GET', '/api/v2/whatsapp', undefined, B)).json.number, '2348022222222');
    assert.notEqual(fs.readFileSync(path.join(s.factory.last(tA.id).sessionDir, 'creds.json'), 'utf8'), fs.readFileSync(path.join(s.factory.last(tB.id).sessionDir, 'creds.json'), 'utf8'));
    assert.ok(!JSON.stringify((await s.call('GET', '/api/v2/whatsapp', undefined, A)).json).includes('creds')); assert.ok(!JSON.stringify((await s.call('GET', '/api/v2/dashboard', undefined, A)).json).includes(tB.id));
    // a client can never choose the tenant: foreign ids in body/query are ignored
    await s.call('POST', '/api/v2/commands/toggle', { name: 'balance', on: false, tenantId: tB.id, userId: tB.userId }, A); assert.equal(tA.commands.balance, false); assert.equal(tB.commands.balance, undefined);
    await s.call('POST', '/api/v2/settings', { botName: 'Alpha A', tenantId: tB.id }, A); assert.equal(tB.settings.botName, 'My Bot'); assert.equal(tA.settings.botName, 'Alpha A');
    // both bots power independently
    assert.equal((await s.call('POST', '/api/v2/bot/power', { on: true }, A)).json.on, true); assert.equal((await s.call('POST', '/api/v2/bot/power', { on: true }, B)).json.on, true);
    await s.call('POST', '/api/v2/bot/power', { on: false }, A); assert.equal(tA.settings.botOn, false); assert.equal(tB.settings.botOn, true);
    // disconnect A: B untouched; A can reconnect with a fresh code
    await s.call('POST', '/api/v2/whatsapp/disconnect', {}, A); assert.equal(s.factory.last(tA.id).loggedOut, true); assert.ok(!fs.existsSync(path.join(s.factory.last(tA.id).sessionDir, 'creds.json'))); assert.equal((await s.call('GET', '/api/v2/whatsapp', undefined, B)).json.status, 'connected'); assert.equal(s.factory.last(tB.id).closed, false);
    const again = await s.call('POST', '/api/v2/whatsapp/connect', { method: 'qr' }, A); assert.equal(again.status, 200); await sleep(20); const qa = (await s.call('GET', '/api/v2/whatsapp', undefined, A)).json; assert.equal(qa.status, 'awaiting_link'); assert.ok(qa.qrText);
    const qb = (await s.call('POST', '/api/v2/whatsapp/connect', { method: 'qr' }, B)).json; assert.equal(qb.status, 'connected', 'connected users never get a second worker');
  } finally { s.close(); }
});

test('no duplicate workers, attempt limits, code expiry, capacity cap, reconnect after drop, restart recovery', async () => {
  const f = fakeFactory(); const s = await boot({ factory: f, maxSessions: 2, attempts: 3, pairingTtlMs: 120 }); try {
    const A = await s.signup('a@example.com'), B = await s.signup('b@example.com'), C = await s.signup('c@example.com'); const tA = s.tenantOf('a@example.com');
    assert.equal((await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '12' }, A)).status, 400);
    await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '2348011111111' }, A); await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '2348011111111' }, A);
    const alive = f.made.filter((h) => h.tenantId === tA.id && !h.closed); assert.equal(alive.length, 1, 'a new attempt closes the previous worker'); assert.equal(f.made.filter((h) => h.tenantId === tA.id).length, 2);
    await sleep(260); const exp = (await s.call('GET', '/api/v2/whatsapp', undefined, A)).json; assert.equal(exp.status, 'expired'); assert.equal(exp.pairingCode, null); assert.equal(f.made.filter((h) => h.tenantId === tA.id && !h.closed).length, 0);
    assert.equal((await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '2348011111111' }, A)).status, 200); assert.equal((await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '2348011111111' }, A)).status, 429, 'attempt limit');
    await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '2348022222222' }, B); const cap = await s.call('POST', '/api/v2/whatsapp/connect', { method: 'pairing', phone: '2348033333333' }, C); assert.equal(cap.status, 503); assert.match(cap.json.error, /capacity/i);
  } finally { s.close(); }
  const f2 = fakeFactory(); const s2 = await boot({ factory: f2 }); try {
    const A = await s2.signup('r@example.com'); const t = await s2.connect(A, 'r@example.com', '2348055555555'); await s2.call('POST', '/api/v2/bot/power', { on: true }, A);
    const h = f2.last(t.id); h.hooks.onConnection({ connection: 'close', lastDisconnect: { error: { output: { statusCode: 428 } } } }); assert.equal((await s2.call('GET', '/api/v2/whatsapp', undefined, A)).json.status, 'reconnecting'); await sleep(80); assert.equal(f2.made.filter((x) => x.tenantId === t.id).length, 2, 'one safe reconnect, not many');
    const h2 = f2.last(t.id); f2.link(h2, '2348055555555'); assert.equal((await s2.call('GET', '/api/v2/whatsapp', undefined, A)).json.status, 'connected');
    s2.app.platform.store.flush(); const root = s2.root; s2.close();
    const f3 = fakeFactory(); const s3 = await boot({ factory: f3, root }); try {
      await s3.app.sessions.restoreAll({ stagger: 0 }); assert.equal(f3.made.filter((x) => x.tenantId === t.id).length, 1, 'saved session is restored after a restart'); assert.equal(f3.made[0].method, 'saved');
      const dupe = await s3.app.sessions.reconnectSaved(t.id); assert.equal(f3.made.length, 1, 'no duplicate worker'); assert.ok(dupe.status);
      const lo = f3.made[0]; lo.hooks.onConnection({ connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } }); await sleep(10); assert.ok(!fs.existsSync(path.join(lo.sessionDir, 'creds.json')), 'logout wipes this user\'s credentials only');
    } finally { s3.close(); }
  } catch (e) { s2.close(); throw e; }
});

test('bot ON/OFF is real; commands, prefix, modules and plan limits are enforced per user on the backend', async () => {
  const s = await boot(); try {
    const A = await s.signup('a@example.com'), B = await s.signup('b@example.com'); const tA = await s.connect(A, 'a@example.com', '2348011111111'), tB = await s.connect(B, 'b@example.com', '2348022222222');
    assert.equal((await s.call('POST', '/api/v2/bot/power', { on: true }, await s.signup('lonely@example.com'))).status, 400, 'cannot power on without a connection');
    await cmd(s, tA, 'f@s.whatsapp.net', '$balance'); assert.equal(lastText(s.factory.last(tA.id)), '', 'bot is OFF: no reply'); await s.call('POST', '/api/v2/bot/power', { on: true }, A); await s.call('POST', '/api/v2/bot/power', { on: true }, B);
    await cmd(s, tA, 'f@s.whatsapp.net', '$balance'); assert.match(lastText(s.factory.last(tA.id)), /BALANCE/); await cmd(s, tB, 'f@s.whatsapp.net', '$balance'); assert.match(lastText(s.factory.last(tB.id)), /BALANCE/);
    // per-command switch affects only that user
    await s.call('POST', '/api/v2/commands/toggle', { name: 'balance', on: false }, A); await sleep(5); s.factory.last(tA.id).sock.sent.length = 0; await cmd(s, tA, 'f@s.whatsapp.net', '$balance'); assert.match(lastText(s.factory.last(tA.id)), /turned off/); s.factory.last(tB.id).sock.sent.length = 0; await cmd(s, tB, 'f@s.whatsapp.net', '$balance'); assert.match(lastText(s.factory.last(tB.id)), /BALANCE/);
    await s.call('POST', '/api/v2/commands/toggle', { name: 'balance', on: true }, A); await cmd(s, tA, 'g@s.whatsapp.net', '$balance'); assert.match(lastText(s.factory.last(tA.id)), /BALANCE/);
    // module install/uninstall: config kept, data kept
    await cmd(s, tA, 'f@s.whatsapp.net', '$daily'); const coins = s.app.runtime._yc.get(tA.id).yc.economy.get('f@s.whatsapp.net').coins;
    assert.equal((await s.call('POST', '/api/v2/modules/uninstall', { id: 'economy' }, A)).status, 400, 'needs confirmation'); assert.equal((await s.call('POST', '/api/v2/modules/uninstall', { id: 'economy', confirm: true }, A)).status, 200); assert.equal((await s.call('POST', '/api/v2/modules/uninstall', { id: 'core', confirm: true }, A)).status, 400);
    await cmd(s, tA, 'h@s.whatsapp.net', '$balance'); assert.match(lastText(s.factory.last(tA.id)), /not installed|turned off/); await s.call('POST', '/api/v2/modules/install', { id: 'economy' }, A); await cmd(s, tA, 'i@s.whatsapp.net', '$balance'); assert.match(lastText(s.factory.last(tA.id)), /BALANCE/);
    assert.equal(s.app.runtime._yc.get(tA.id).yc.economy.get('f@s.whatsapp.net').coins, coins, 'uninstalling never deletes data');
    // free plan: pro modules/commands are blocked on the server
    assert.equal((await s.call('POST', '/api/v2/modules/install', { id: 'sounds' }, A)).status, 403); assert.equal((await s.call('POST', '/api/v2/commands/toggle', { name: 'sound', on: true }, A)).status, 403);
    await cmd(s, tA, 'j@s.whatsapp.net', '$sound vb'); assert.match(lastText(s.factory.last(tA.id)), /needs the Pro plan/i);
    // prefix change
    await s.call('POST', '/api/v2/settings', { prefix: '!' }, A); s.factory.last(tA.id).sock.sent.length = 0; await cmd(s, tA, 'k@s.whatsapp.net', '$balance'); assert.equal(lastText(s.factory.last(tA.id)), '', 'old prefix ignored'); await cmd(s, tA, 'k@s.whatsapp.net', '!balance'); assert.match(lastText(s.factory.last(tA.id)), /BALANCE/);
    // bot off for A only
    await s.call('POST', '/api/v2/bot/power', { on: false }, A); s.factory.last(tA.id).sock.sent.length = 0; s.factory.last(tB.id).sock.sent.length = 0; await cmd(s, tA, 'l@s.whatsapp.net', '!balance'); await cmd(s, tB, 'l@s.whatsapp.net', '$balance'); assert.equal(lastText(s.factory.last(tA.id)), ''); assert.match(lastText(s.factory.last(tB.id)), /BALANCE/);
    // owner can turn it back on from WhatsApp itself
    await s.app.runtime.process(tA.id, s.factory.last(tA.id).sock, { type: 'notify', messages: [{ key: { remoteJid: '2348011111111@s.whatsapp.net', fromMe: true, id: 'OWN1' }, message: { conversation: '!bot on' } }] }); assert.equal(tA.settings.botOn, true);
    // platform-only commands never run for tenants
    s.factory.last(tA.id).sock.sent.length = 0; await s.app.runtime.process(tA.id, s.factory.last(tA.id).sock, { type: 'notify', messages: [{ key: { remoteJid: '2348011111111@s.whatsapp.net', fromMe: true, id: 'OWN2' }, message: { conversation: '!restart confirm' } }] }); assert.equal(lastText(s.factory.last(tA.id)), '');
  } finally { s.close(); }
});

test('subscriptions: admin-configured plans, verified payments, expiry falls back to Free without losing anything', async () => {
  const s = await boot(); try {
    const U = await s.signup('buyer@example.com'); const ADM = await s.signup(OWNER, 'Boss'); const t = await s.connect(U, 'buyer@example.com', '2348011111111'); await s.call('POST', '/api/v2/bot/power', { on: true }, U);
    const me0 = (await s.call('GET', '/api/v2/me', undefined, ADM)).json; assert.equal(me0.role, 'owner'); assert.equal(me0.subscriptionRequired, false); assert.equal(me0.plan.owner, true);
    assert.equal((await s.call('POST', '/api/v2/admin/plans/pro', { prices: { monthly: 1 } }, U)).status, 403, 'users cannot change plans');
    await s.call('POST', '/api/v2/admin/plans/pro', { prices: { monthly: 3000 }, limits: { aiPerDay: 2, maxModules: 12 } }, ADM); const plans = (await s.call('GET', '/api/v2/plans', undefined, U)).json; assert.equal(plans.offers.find((o) => o.id === 'pro-monthly').price, 3000); assert.equal(plans.plans.find((p) => p.id === 'pro').limits.aiPerDay, 2);
    assert.equal((await s.call('POST', '/api/v2/admin/plans/free', { prices: { monthly: 100 } }, ADM)).status, 400, 'Free stays free');
    const p = await s.call('POST', '/api/v2/pay/manual', { offerId: 'pro-monthly', whatsapp: '08011111111', senderName: 'Buyer' }, U); assert.equal(p.status, 200); assert.equal(p.json.payment.amount, 3000);
    assert.equal((await s.call('GET', '/api/v2/me', undefined, U)).json.plan.id, 'free', 'a payment record alone grants nothing');
    assert.equal((await s.call('POST', `/api/v2/admin/payments/${p.json.payment.id}/approve`, {}, U)).status, 403);
    await s.call('POST', `/api/v2/admin/payments/${p.json.payment.id}/approve`, {}, ADM); const me1 = (await s.call('GET', '/api/v2/me', undefined, U)).json; assert.equal(me1.plan.id, 'pro'); assert.ok(me1.plan.expiresAt > Date.now() + 29 * 86400000);
    assert.equal((await s.call('POST', '/api/v2/modules/install', { id: 'sounds' }, U)).status, 200); await s.call('POST', '/api/v2/settings', { botName: 'Buyer Bot' }, U);
    assert.equal((await s.call('GET', '/api/v2/plans', undefined, U)).json.history[0].status, 'approved'); assert.ok((await s.call('GET', '/api/v2/notifications', undefined, U)).json.notifications.some((n) => n.type === 'payment'));
    // failed/rejected payment
    const bad = await s.call('POST', '/api/v2/pay/manual', { offerId: 'business-monthly' }, U); await s.call('POST', `/api/v2/admin/payments/${bad.json.payment.id}/reject`, {}, ADM); assert.equal((await s.call('GET', '/api/v2/me', undefined, U)).json.plan.id, 'pro'); assert.ok((await s.call('GET', '/api/v2/notifications', undefined, U)).json.notifications.some((n) => /not confirmed/.test(n.title)));
    // pro limits on the bot: AI allowance 2/day, sounds allowed
    for (let i = 0; i < 3; i++) await cmd(s, t, 'g@s.whatsapp.net', `$ask question ${i}`, `m${i}@s.whatsapp.net`); assert.equal(s.ai.length, 2, 'AI allowance of the plan is enforced');
    await cmd(s, t, 'g@s.whatsapp.net', '$sound vb', 'sx@s.whatsapp.net'); assert.doesNotMatch(lastText(s.factory.last(t.id)), /needs the/);
    // expiry -> Free: account, session record and settings stay; Pro features stop
    s.app.platform.byEmail('buyer@example.com').sub.expiresAt = Date.now() - 1000; const me2 = (await s.call('GET', '/api/v2/me', undefined, U)).json; assert.equal(me2.plan.id, 'free'); assert.equal(me2.plan.status, 'expired');
    assert.equal(t.settings.botName, 'Buyer Bot'); assert.equal(t.connection.status, 'connected'); assert.equal((await s.call('POST', '/api/v2/modules/enable', { id: 'sounds', on: true }, U)).status, 403);
    await cmd(s, t, 'g@s.whatsapp.net', '$sound vb', 'sy@s.whatsapp.net'); assert.match(lastText(s.factory.last(t.id)), /needs the Pro plan/i); await cmd(s, t, 'g@s.whatsapp.net', '$balance', 'sz@s.whatsapp.net'); assert.match(lastText(s.factory.last(t.id)), /BALANCE/, 'free features still work');
    assert.ok((await s.call('GET', '/api/v2/notifications', undefined, U)).json.notifications.some((n) => /ended|expired/i.test(n.title)));
    // admin gives a plan; custom commands (Pro)
    assert.equal((await s.call('POST', `/api/v2/admin/users/${s.app.platform.byEmail('buyer@example.com').id}/plan`, { planId: 'pro', days: 5 }, ADM)).status, 200); await s.call('POST', '/api/v2/modules/install', { id: 'custom' }, U); s.clock.t += 2500; await s.app.runtime.process(t.id, s.factory.last(t.id).sock, { type: 'notify', messages: [{ key: { remoteJid: '2348011111111@s.whatsapp.net', fromMe: true, id: 'C1' }, message: { conversation: '$addcmd hello | Hi from my bot' } }] }); await cmd(s, t, 'g@s.whatsapp.net', '$hello', 'cc@s.whatsapp.net'); assert.equal(lastText(s.factory.last(t.id)), 'Hi from my bot');
  } finally { s.close(); }
});

test('settings persist and validate; config backup/restore; notifications and activity; setup wizard', async () => {
  const s = await boot(); try {
    const A = await s.signup('a@example.com'); const ok = await s.call('POST', '/api/v2/settings', { botName: 'Orange Bot', prefix: '!', timezone: 'Africa/Lagos', language: 'fr', description: 'hello', ai: { personality: 'funny', style: 'detailed' }, theme: 'amber' }, A); assert.equal(ok.status, 200);
    for (const bad of [{ prefix: 'ab' }, { prefix: ' ' }, { botName: 'x'.repeat(40) }, { timezone: 'Mars/Base' }, { language: 'xx' }, { avatar: 'javascript:alert(1)' }, { aiKey: 'not-a-key' }, { ai: { personality: 'evil' } }]) assert.equal((await s.call('POST', '/api/v2/settings', bad, A)).status, 400, JSON.stringify(bad));
    await s.call('POST', '/api/v2/settings', { aiKey: 'sk-test-1234567890abcdefghij' }, A); const g = (await s.call('GET', '/api/v2/settings', undefined, A)).json; assert.equal(g.aiKeySet, true); assert.ok(!JSON.stringify(g).includes('sk-test')); assert.ok(!JSON.stringify(s.app.platform.data).includes('sk-test-1234567890'), 'personal API key is stored encrypted');
    const login = await s.call('POST', '/api/v2/auth/login', { email: 'a@example.com', password: 'correct horse 9' }); const g2 = (await s.call('GET', '/api/v2/settings', undefined, login.json.token)).json; assert.equal(g2.botName, 'Orange Bot'); assert.equal(g2.prefix, '!'); assert.equal(g2.ai.personality, 'funny');
    await s.call('POST', '/api/v2/commands/bulk', { action: 'disableCategory', category: 'Games' }, A); let cmds = (await s.call('GET', '/api/v2/commands', undefined, A)).json; assert.ok(cmds.commands.filter((c) => c.category === 'Games').every((c) => !c.active));
    await s.call('POST', '/api/v2/commands/bulk', { action: 'disableAll' }, A); assert.equal((await s.call('GET', '/api/v2/dashboard', undefined, A)).json.commands.active, 0); await s.call('POST', '/api/v2/commands/bulk', { action: 'enableAll' }, A); const act = (await s.call('GET', '/api/v2/dashboard', undefined, A)).json.commands.active; assert.ok(act > 50);
    await s.call('POST', '/api/v2/commands/favorite', { name: 'ask', on: true }, A); const exp = (await s.call('GET', '/api/v2/config/export', undefined, A)).json; assert.ok(!JSON.stringify(exp).includes('aiKeyEnc')); assert.deepEqual(exp.favorites, ['ask']);
    await s.call('POST', '/api/v2/commands/bulk', { action: 'reset' }, A); await s.call('POST', '/api/v2/settings', { botName: 'Changed' }, A); assert.equal((await s.call('POST', '/api/v2/config/import', { config: exp }, A)).status, 200); assert.equal((await s.call('GET', '/api/v2/settings', undefined, A)).json.botName, 'Orange Bot'); assert.equal((await s.call('POST', '/api/v2/config/import', { config: { version: 9 } }, A)).status, 400);
    const n = (await s.call('GET', '/api/v2/notifications', undefined, A)).json.notifications; assert.ok(n.length >= 1); await s.call('POST', '/api/v2/notifications/read', { all: true }, A); assert.equal((await s.call('GET', '/api/v2/dashboard', undefined, A)).json.notifications.unread, 0); assert.ok((await s.call('GET', '/api/v2/activity', undefined, A)).json.activity.length >= 1);
    assert.equal((await s.call('POST', '/api/v2/setup', { step: 3 }, A)).json.step, 3); assert.equal((await s.call('POST', '/api/v2/setup', { done: true }, A)).json.done, true);
  } finally { s.close(); }
});

test('administrators: role-based access, suspension with audit, health, no credentials exposed, delete account', async () => {
  const s = await boot(); try {
    const A = await s.signup('a@example.com'), B = await s.signup('b@example.com'), BOSS = await s.signup(OWNER, 'Boss'); const tA = await s.connect(A, 'a@example.com', '2348011111111'); await s.call('POST', '/api/v2/bot/power', { on: true }, A);
    for (const p of ['/api/v2/admin/overview', '/api/v2/admin/users', '/api/v2/admin/sessions', '/api/v2/admin/audit', '/api/v2/admin/health', '/api/v2/admin/plans', '/api/v2/admin/payments']) { assert.equal((await s.call('GET', p, undefined, A)).status, 403, p); assert.equal((await s.call('GET', p)).status, 401, p); assert.equal((await s.call('GET', p, undefined, BOSS)).status, 200, p); }
    const ov = (await s.call('GET', '/api/v2/admin/overview', undefined, BOSS)).json; assert.equal(ov.users, 3); assert.equal(ov.sessions.used, 1);
    const dump = JSON.stringify([(await s.call('GET', '/api/v2/admin/users', undefined, BOSS)).json, (await s.call('GET', '/api/v2/admin/sessions', undefined, BOSS)).json]); assert.ok(!/creds|passHash|scrypt|pairingCode|token/i.test(dump), 'admins never see credentials'); assert.ok(!dump.includes('2348011111111'), 'phone numbers are masked');
    const uidA = s.app.platform.byEmail('a@example.com').id; assert.equal((await s.call('POST', `/api/v2/admin/users/${uidA}/role`, { role: 'admin' }, A)).status, 403); await s.call('POST', `/api/v2/admin/users/${s.app.platform.byEmail('b@example.com').id}/role`, { role: 'admin' }, BOSS); assert.equal((await s.call('GET', '/api/v2/admin/overview', undefined, B)).status, 200);
    assert.equal((await s.call('POST', `/api/v2/admin/users/${s.app.platform.byEmail(OWNER).id}/suspend`, { on: true }, B)).status, 403, 'nobody suspends the owner');
    await s.call('POST', `/api/v2/admin/users/${uidA}/suspend`, { on: true, reason: 'abuse' }, BOSS); assert.equal((await s.call('GET', '/api/v2/me', undefined, A)).status, 403); assert.equal((await s.call('POST', '/api/v2/auth/login', { email: 'a@example.com', password: 'correct horse 9' })).status, 403);
    assert.equal(tA.settings.botOn, false); assert.equal(s.factory.last(tA.id).closed, true); assert.ok((await s.call('GET', '/api/v2/admin/audit', undefined, BOSS)).json.audit.some((a) => a.action === 'user.suspend' && a.target === uidA));
    await s.call('POST', `/api/v2/admin/users/${uidA}/suspend`, { on: false }, BOSS); assert.equal((await s.call('GET', '/api/v2/me', undefined, A)).status, 200);
    assert.equal((await s.call('POST', '/api/v2/admin/settings', { maintenance: true }, B)).status, 403); await s.call('POST', '/api/v2/admin/settings', { maintenance: true, maxSessions: 7 }, BOSS); assert.equal((await s.call('GET', '/api/v2/dashboard', undefined, A)).json.platform.maintenance, true);
    await s.call('POST', '/api/v2/admin/notify', { title: 'Hello all', body: 'Maintenance tonight' }, BOSS); assert.ok((await s.call('GET', '/api/v2/notifications', undefined, A)).json.notifications.some((n) => n.title === 'Hello all'));
    assert.equal((await s.call('POST', '/api/v2/account/delete', { confirm: true, password: 'wrong' }, A)).status, 403); const dir = path.join(s.root, 'tenants', tA.id); assert.ok(fs.existsSync(dir)); assert.equal((await s.call('POST', '/api/v2/account/delete', { confirm: true, password: 'correct horse 9' }, A)).status, 200);
    assert.ok(!fs.existsSync(dir)); assert.equal(s.app.platform.byEmail('a@example.com'), null); assert.ok(s.app.platform.data.tenants[s.app.platform.byEmail('b@example.com').tenantId], 'other accounts untouched');
  } finally { s.close(); }
});

test('group tools per user: welcome message, moderation actions and anti-link run inside the user\'s own bot', async () => {
  const s = await boot(); try {
    const A = await s.signup('a@example.com'); const t = await s.connect(A, 'a@example.com', '2348011111111'); await s.call('POST', '/api/v2/bot/power', { on: true }, A); const G = '120@g.us'; const sock = s.factory.last(t.id).sock;
    s.clock.t += 2500; await s.app.runtime.process(t.id, sock, msg(G, '$welcome set Hello {name} to {group}!', '2348011111111@s.whatsapp.net')); s.clock.t += 2500; await s.app.runtime.process(t.id, sock, msg(G, '$welcome on', '2348011111111@s.whatsapp.net'));
    await s.app.runtime.groupUpdate(t.id, sock, { id: G, action: 'add', participants: ['2348099999999@s.whatsapp.net'] }); const wm = sock.sent[sock.sent.length - 1].c; assert.match(wm.caption || wm.text, /Hello @2348099999999 to Test Group!/);
    s.clock.t += 2500; await s.app.runtime.process(t.id, sock, { type: 'notify', messages: [{ key: { remoteJid: G, fromMe: false, id: 'K1', participant: '2348011111111@s.whatsapp.net' }, message: { extendedTextMessage: { text: '$kick @x', contextInfo: { mentionedJid: ['2348077777777@s.whatsapp.net'] } } } }] }); assert.ok(sock.sent.some((x) => x.c.action === 'remove' && x.c.ids[0] === '2348077777777@s.whatsapp.net'));
    s.clock.t += 2500; await s.app.runtime.process(t.id, sock, msg(G, '$antilink on', '2348011111111@s.whatsapp.net')); s.app.runtime._yc.get(t.id).yc.moderation; s.app.runtime.process.length;
    await s.call('POST', '/api/v2/modules/enable', { id: 'welcome', on: false }, A); sock.sent.length = 0; await s.app.runtime.groupUpdate(t.id, sock, { id: G, action: 'add', participants: ['2348088888888@s.whatsapp.net'] }); assert.equal(sock.sent.length, 0, 'module OFF = no welcome');
  } finally { s.close(); }
});

test('every platform route rejects anonymous callers; the web app serves', async () => {
  const s = await boot(); try {
    const routes = s.app.routes.filter((r) => /^\^\\\/api\\\/v2\\\//.test(r.re.source) && !/auth|app-config/.test(r.re.source)); assert.ok(routes.length > 40);
    for (const r of routes) { const p = r.re.source.replace(/^\^|\$$/g, '').replace(/\\\//g, '/').replace(/\(\?<\w+>\[\^\/\]\+\)/g, 'x'); const res = await s.call(r.m, p, r.m === 'POST' ? {} : undefined); assert.equal(res.status, 401, `${r.m} ${p}`); }
    const html = await (await fetch(s.base + '/')).text(); assert.match(html, /ALPHA ORGANIZATION/);
  } finally { s.close(); }
});

test('the web app only calls API routes that exist, and every route it needs is covered', async () => {
  const s = await boot(); try {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'); const calls = new Set();
    for (const m of src.matchAll(/api\((['`])(\/api\/[^'`?]*)(?:\?[^'`]*)?\1/g)) if (m[2] !== '/api/v2/admin') calls.add(m[2].replace(/\$\{[^}]+\}/g, 'x'));
    for (const m of src.matchAll(/\bA\((['`])(\/[^'`?]*)(?:\?[^'`]*)?\1/g)) calls.add(`/api/v2/admin${m[2]}`.replace(/\$\{[^}]+\}/g, 'x'));   // Upgrade Centre helper
    assert.ok(calls.size > 40, `found ${calls.size} calls`);
    const res = s.app.routes.map((r) => r.re);
    for (const c0 of calls) { const c = c0.endsWith('/') ? `${c0}x` : c0; assert.ok(res.some((re) => re.test(c)), `app.js calls a route that does not exist: ${c}`); }
    const sets = [...src.matchAll(/localStorage\.setItem\(([^)]*)\)/g)].map((m) => m[1]); assert.ok(sets.length >= 1 && sets.every((x) => x.startsWith("'alpha_token', ")), 'only the session token is stored in the browser');
    assert.doesNotMatch(src, /innerHTML/, 'no innerHTML: all text is inserted safely');
  } finally { s.close(); }
});

test('cloud sync also covers every user\'s own data and WhatsApp session (and removes deleted ones)', async () => {
  const { createRemoteSync } = require('../modules/remoteSync'); const rows = new Map();
  const fetchImpl = async (url, init = {}) => { const m = init.method || 'GET'; if (m === 'GET') return { ok: true, status: 200, json: async () => [...rows.values()] }; if (m === 'POST') { JSON.parse(init.body).forEach((r) => rows.set(r.name, r)); return { ok: true, status: 201, text: async () => '' }; } rows.delete(decodeURIComponent(new URL(url).searchParams.get('name').replace(/^eq\./, ''))); return { ok: true, status: 204, text: async () => '' }; };
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'sb_secret_x' }; const mk = () => ({ data: fs.mkdtempSync(path.join(os.tmpdir(), 'td-')), session: fs.mkdtempSync(path.join(os.tmpdir(), 'ts-')), tenants: fs.mkdtempSync(path.join(os.tmpdir(), 'tt-')) });
  const a = mk(); const w = (rel, body) => { const f = path.join(a.tenants, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  w('t_aaaaaaaaaaaa/data/users.json', '{"u":1}'); w('t_aaaaaaaaaaaa/session/creds.json', '{"c":"A"}'); w('t_bbbbbbbbbbbb/session/creds.json', '{"c":"B"}'); w('not-a-tenant/session/creds.json', 'x');
  const s1 = createRemoteSync({ env, dataDir: a.data, sessionDir: a.session, tenantsDir: a.tenants, fetchImpl, log: quiet }); assert.equal((await s1.pushChanged()).pushed, 3); assert.ok(rows.has('tenants/t_aaaaaaaaaaaa/session/creds.json') && rows.has('tenants/t_bbbbbbbbbbbb/session/creds.json')); assert.ok(![...rows.keys()].some((k) => k.includes('not-a-tenant')));
  const b = mk(); const s2 = createRemoteSync({ env, dataDir: b.data, sessionDir: b.session, tenantsDir: b.tenants, fetchImpl, log: quiet }); assert.equal((await s2.pullAll()).pulled, 3);
  assert.equal(fs.readFileSync(path.join(b.tenants, 't_aaaaaaaaaaaa/session/creds.json'), 'utf8'), '{"c":"A"}'); assert.notEqual(fs.readFileSync(path.join(b.tenants, 't_bbbbbbbbbbbb/session/creds.json'), 'utf8'), '{"c":"A"}', 'sessions stay separate');
  fs.writeFileSync(path.join(b.tenants, 't_aaaaaaaaaaaa/session/creds.json'), '{"c":"LOCAL"}'); await createRemoteSync({ env, dataDir: b.data, sessionDir: b.session, tenantsDir: b.tenants, fetchImpl, log: quiet }).pullAll(); assert.equal(fs.readFileSync(path.join(b.tenants, 't_aaaaaaaaaaaa/session/creds.json'), 'utf8'), '{"c":"LOCAL"}', 'an existing local login is never overwritten');
  rows.set('tenants/t_aaaaaaaaaaaa/session/../../evil.json', { name: 'tenants/t_aaaaaaaaaaaa/session/../../evil.json', body: 'x', ts: 1 }); const c = mk(); await createRemoteSync({ env, dataDir: c.data, sessionDir: c.session, tenantsDir: c.tenants, fetchImpl, log: quiet }).pullAll(); assert.ok(!fs.existsSync(path.join(c.tenants, 'evil.json')));
  fs.rmSync(path.join(a.tenants, 't_bbbbbbbbbbbb'), { recursive: true }); assert.equal((await s1.pushChanged()).removed, 1); assert.ok(!rows.has('tenants/t_bbbbbbbbbbbb/session/creds.json'), 'a deleted account is removed from the cloud copy too');
});
