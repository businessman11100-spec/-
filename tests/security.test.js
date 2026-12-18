'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { OWNER, sleep, boot, fs, path } = require('./helpers');
const totp = require('../modules/totp');

async function userWith2fa(s, email = 'sec@example.com') {
  const T = await s.signup(email); const setup = await s.call('POST', '/api/v2/security/2fa/setup', { password: 'correct horse 9' }, T); assert.equal(setup.status, 200); assert.match(setup.json.uri, /^otpauth:\/\/totp\//);
  assert.equal((await s.call('POST', '/api/v2/security/2fa/enable', { code: '000000' }, T)).status, 400);
  const en = await s.call('POST', '/api/v2/security/2fa/enable', { code: totp.code(setup.json.secret) }, T); assert.equal(en.status, 200); assert.equal(en.json.recoveryCodes.length, 8);
  return { T, secret: setup.json.secret, recovery: en.json.recoveryCodes };
}

test('two-step sign-in: every login path needs the authenticator code; recovery codes work once', async () => {
  const s = await boot(); try {
    const { T, secret, recovery } = await userWith2fa(s); assert.equal((await s.call('GET', '/api/v2/security', undefined, T)).json.twoFactor, true);
    assert.ok(!JSON.stringify(s.app.platform.data).includes(secret), 'the secret is stored encrypted');
    const login = await s.call('POST', '/api/v2/auth/login', { email: 'sec@example.com', password: 'correct horse 9' }); assert.equal(login.status, 200); assert.equal(login.json.needs2fa, true); assert.equal(login.json.token, undefined, 'no token before the second step');
    assert.equal((await s.call('POST', '/api/v2/auth/2fa', { ticket: login.json.ticket, code: '123456' })).status, 400);
    const ok = await s.call('POST', '/api/v2/auth/2fa', { ticket: login.json.ticket, code: totp.code(secret) }); assert.equal(ok.status, 200); assert.equal((await s.call('GET', '/api/v2/me', undefined, ok.json.token)).json.twoFactor, true);
    assert.equal((await s.call('POST', '/api/v2/auth/2fa', { ticket: login.json.ticket, code: totp.code(secret) })).status, 400, 'a ticket works once');
    // the e-mail-code routes (new and legacy) cannot be used to dodge it
    await s.call('POST', '/api/auth/request', { email: 'sec@example.com' }); const legacy = await s.call('POST', '/api/auth/verify', { email: 'sec@example.com', code: s.codes['sec@example.com'] }); assert.equal(legacy.json.needs2fa, true); assert.equal(legacy.json.token, undefined);
    await s.call('POST', '/api/auth/request', { email: 'sec@example.com' }); const v2 = await s.call('POST', '/api/v2/auth/verify', { email: 'sec@example.com', code: s.codes['sec@example.com'] }); assert.equal(v2.json.needs2fa, true);
    const other = await userWith2fa(s, 'sec2@example.com'); await s.call('POST', '/api/v2/auth/forgot', { email: 'sec2@example.com' }); const rs = await s.call('POST', '/api/v2/auth/reset', { email: 'sec2@example.com', code: s.codes['sec2@example.com'], password: 'a brand new one 1' }); assert.equal(rs.json.needs2fa, true, 'password reset cannot skip step two'); assert.equal(rs.json.token, undefined);
    // recovery code
    const l2 = await s.call('POST', '/api/v2/auth/login', { email: 'sec@example.com', password: 'correct horse 9' }); assert.equal((await s.call('POST', '/api/v2/auth/2fa', { ticket: l2.json.ticket, code: recovery[0] })).status, 200);
    const l3 = await s.call('POST', '/api/v2/auth/login', { email: 'sec@example.com', password: 'correct horse 9' }); assert.equal((await s.call('POST', '/api/v2/auth/2fa', { ticket: l3.json.ticket, code: recovery[0] })).status, 400, 'recovery codes are single use');
    for (let i = 0; i < 6; i++) await s.call('POST', '/api/v2/auth/2fa', { ticket: l3.json.ticket, code: '000000' }); assert.notEqual((await s.call('POST', '/api/v2/auth/2fa', { ticket: l3.json.ticket, code: totp.code(secret) })).status, 200, 'ticket locks after repeated wrong codes');
    const l4 = await s.call('POST', '/api/v2/auth/login', { email: 'sec@example.com', password: 'correct horse 9' }); const t4 = (await s.call('POST', '/api/v2/auth/2fa', { ticket: l4.json.ticket, code: totp.code(secret) })).json.token;
    assert.equal((await s.call('POST', '/api/v2/security/2fa/disable', { code: '111111' }, t4)).status, 403); assert.equal((await s.call('POST', '/api/v2/security/2fa/disable', { code: totp.code(secret) }, t4)).status, 200); assert.equal((await s.call('POST', '/api/v2/auth/login', { email: 'sec@example.com', password: 'correct horse 9' })).json.needs2fa, undefined);
  } finally { s.close(); }
});

test('administrator 2FA can be required; sign-out-everywhere and password changes revoke old tokens', async () => {
  const s = await boot({ env: { REQUIRE_ADMIN_2FA: 'true' } }); try {
    const BOSS = await s.signup(OWNER, 'Boss'); assert.equal((await s.call('GET', '/api/v2/admin/overview', undefined, BOSS)).status, 403); assert.equal((await s.call('GET', '/api/v2/me', undefined, BOSS)).status, 200);
    const setup = await s.call('POST', '/api/v2/security/2fa/setup', { password: 'correct horse 9' }, BOSS); await s.call('POST', '/api/v2/security/2fa/enable', { code: totp.code(setup.json.secret) }, BOSS);
    const l = await s.call('POST', '/api/v2/auth/login', { email: OWNER, password: 'correct horse 9' }); const BOSS2 = (await s.call('POST', '/api/v2/auth/2fa', { ticket: l.json.ticket, code: totp.code(setup.json.secret) })).json.token; assert.equal((await s.call('GET', '/api/v2/admin/overview', undefined, BOSS2)).status, 200);
  } finally { s.close(); }
  const s2 = await boot(); try {
    const A = await s2.signup('rev@example.com'); const l = await s2.call('POST', '/api/v2/auth/login', { email: 'rev@example.com', password: 'correct horse 9' }); const other = l.json.token;
    const out = await s2.call('POST', '/api/v2/security/signout-all', {}, A); assert.equal((await s2.call('GET', '/api/v2/me', undefined, A)).status, 401); assert.equal((await s2.call('GET', '/api/v2/me', undefined, other)).status, 401); assert.equal((await s2.call('GET', '/api/v2/me', undefined, out.json.token)).status, 200, 'the device that asked stays signed in');
    const pw = await s2.call('POST', '/api/v2/account/password', { current: 'correct horse 9', next: 'changed password 22' }, out.json.token); assert.equal((await s2.call('GET', '/api/v2/me', undefined, out.json.token)).status, 401); assert.equal((await s2.call('GET', '/api/v2/me', undefined, pw.json.token)).status, 200);
  } finally { s2.close(); }
});

test('five plans, monthly/yearly offers, old three-plan data migrates without losing customers', async () => {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mig-')); fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data/platform.json'), JSON.stringify({ users: { u_1: { id: 'u_1', email: 'old@example.com', username: 'old', role: 'user', status: 'active', verified: true, createdAt: 1, sub: { planId: 'premium', expiresAt: Date.now() + 5 * 86400000, period: 'monthly', status: 'active' }, setup: { done: true, step: 7 }, tenantId: '' } }, emails: { 'old@example.com': 'u_1' }, plans: { free: { id: 'free', name: 'Free', rank: 0, prices: {}, limits: { aiPerDay: 7, maxModules: 9, maxCustomCommands: 0, maxGroups: 3 }, moduleAccess: {}, highlights: [] }, pro: { id: 'pro', name: 'Pro', rank: 1, prices: { monthly: 4321, quarterly: 9999 }, limits: { aiPerDay: 40, maxModules: 12, maxCustomCommands: 10, maxGroups: 15 }, moduleAccess: {}, highlights: [] }, premium: { id: 'premium', name: 'Premium', rank: 2, prices: { monthly: 5000 }, limits: {}, moduleAccess: {}, highlights: [] } }, tenants: {}, notifications: {}, activity: {}, audit: [], settings: {}, payments: {} }));
  const s = await boot({ root }); try {
    const P = s.app.platform; assert.deepEqual(Object.keys(P.data.plans).sort(), ['business', 'enterprise', 'free', 'pro', 'starter']); assert.equal(P.data.plans.pro.rank, 2); assert.equal(P.data.plans.pro.prices.monthly, 4321, 'your edited prices survive'); assert.equal(P.data.plans.pro.prices.quarterly, undefined); assert.equal(P.data.plans.free.limits.aiPerDay, 7);
    assert.equal(P.byEmail('old@example.com').sub.planId, 'business', 'premium customers keep a paid plan'); assert.equal(P.effective(P.byEmail('old@example.com')).plan.name, 'Business');
    const U = await s.signup('new@example.com'); const pl = (await s.call('GET', '/api/v2/plans', undefined, U)).json; assert.deepEqual(pl.plans.map((p) => p.id), ['free', 'starter', 'pro', 'business', 'enterprise']); assert.ok(pl.offers.every((o) => o.period === 'monthly' || o.period === 'yearly')); assert.equal(pl.offers.length, 8);
    assert.ok(pl.offers.find((o) => o.id === 'starter-yearly').days === 365);
  } finally { s.close(); }
});

test('subscription lifecycle: upgrade, scheduled downgrade, cancel/resume, reminders, expiry, revenue', async () => {
  const s = await boot(); try {
    const U = await s.signup('sub@example.com'), ADM = await s.signup(OWNER, 'Boss'); const user = s.app.platform.byEmail('sub@example.com'); const P = s.app.platform;
    const buy = async (offerId) => { const p = await s.call('POST', '/api/v2/pay/manual', { offerId }, U); assert.equal(p.status, 200, JSON.stringify(p.json)); return (await s.call('POST', `/api/v2/admin/payments/${p.json.payment.id}/approve`, {}, ADM)); };
    await buy('starter-monthly'); assert.equal(P.effective(user).planId, 'starter'); const b1 = (await s.call('GET', '/api/v2/billing', undefined, U)).json; assert.equal(b1.plan.id, 'starter'); assert.ok(b1.nextRenewal > s.clock.t);
    await buy('pro-yearly'); assert.equal(P.effective(user).planId, 'pro'); assert.ok(user.sub.expiresAt > s.clock.t + 360 * 86400000);
    await buy('starter-monthly'); assert.equal(P.effective(user).planId, 'pro', 'a downgrade never cuts paid time short'); assert.equal((await s.call('GET', '/api/v2/billing', undefined, U)).json.queued.planId, 'starter');
    user.sub.expiresAt = s.clock.t - 1000; assert.equal(P.effective(user).planId, 'starter', 'the scheduled plan starts when the paid time ends'); assert.ok(user.sub.expiresAt > s.clock.t + 28 * 86400000);
    assert.equal((await s.call('POST', '/api/v2/subscription/cancel', {}, U)).status, 200); const b2 = (await s.call('GET', '/api/v2/billing', undefined, U)).json; assert.equal(b2.plan.cancelAtEnd, true); assert.equal(b2.nextRenewal, null); assert.equal(P.effective(user).planId, 'starter', 'still active until the end');
    assert.equal((await s.call('POST', '/api/v2/subscription/resume', {}, U)).status, 200); assert.equal((await s.call('POST', '/api/v2/subscription/resume', {}, U)).status, 400); await s.call('POST', '/api/v2/subscription/cancel', {}, U);
    user.sub.expiresAt = s.clock.t + 2 * 86400000; assert.equal(P.sweep(), 1); assert.equal(P.sweep(), 0, 'one reminder only'); assert.ok((await s.call('GET', '/api/v2/notifications', undefined, U)).json.notifications.some((n) => /ends soon/i.test(n.title)));
    user.sub.expiresAt = s.clock.t - 5; assert.equal((await s.call('GET', '/api/v2/me', undefined, U)).json.plan.id, 'free'); assert.equal((await s.call('POST', '/api/v2/subscription/cancel', {}, U)).status, 400);
    const rev = (await s.call('GET', '/api/v2/admin/revenue', undefined, ADM)).json; assert.equal(rev.count, 3); assert.equal(rev.total, 1500 + 25000 + 1500); assert.equal(rev.byPlan.pro, 25000); assert.equal((await s.call('GET', '/api/v2/admin/revenue', undefined, U)).status, 403);
    assert.equal((await s.call('POST', '/api/v2/pay/manual', { offerId: 'free-monthly' }, U)).status, 400);
  } finally { s.close(); }
});
