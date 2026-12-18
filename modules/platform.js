'use strict';
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);
const { createStore } = require('./store');
const { MODULES, modById, RANK, planAllows } = require('./catalog');

const DAY = 86400000;
const PERIODS = { monthly: 30, yearly: 365 };
const P = (id, name, rank, blurb, prices, limits, highlights) => ({ id, name, rank, prices, blurb, limits, moduleAccess: {}, highlights });
const DEFAULT_PLANS = {
  free: P('free', 'Free', 0, 'Your own bot with the essentials.', {}, { aiPerDay: 10, maxModules: 9, maxCustomCommands: 0, maxGroups: 3 }, ['Personal dashboard & WhatsApp connection', 'Basic commands & free modules', 'Limited AI usage', 'Basic usage statistics']),
  starter: P('starter', 'Starter', 1, 'A little more room to grow.', { monthly: 1500, yearly: 15000 }, { aiPerDay: 30, maxModules: 11, maxCustomCommands: 5, maxGroups: 8 }, ['Everything in Free', 'Custom commands', 'More AI usage', 'More groups']),
  pro: P('pro', 'Pro', 2, 'More modules, more AI, more groups.', { monthly: 2500, yearly: 25000 }, { aiPerDay: 80, maxModules: 13, maxCustomCommands: 20, maxGroups: 25 }, ['Everything in Starter', 'Sounds, AI images, group world', 'Higher AI allowance', 'Advanced configuration']),
  business: P('business', 'Business', 3, 'For teams and busy communities.', { monthly: 6500, yearly: 65000 }, { aiPerDay: 250, maxModules: 99, maxCustomCommands: 100, maxGroups: 100 }, ['Everything in Pro', 'All eligible modules', 'High usage allowances', 'Priority support']),
  enterprise: P('enterprise', 'Enterprise', 4, 'Maximum allowances, tailored support.', { monthly: 15000, yearly: 150000 }, { aiPerDay: 1000, maxModules: 99, maxCustomCommands: 500, maxGroups: 1000 }, ['Everything in Business', 'Highest allowances', 'Dedicated support']),
};
const DEFAULT_SETTINGS = () => ({ botOn: false, botName: 'My Bot', prefix: '$', description: '', language: 'en', timezone: 'UTC', status: '', avatar: '', theme: 'orange', ai: { enabled: true, personality: 'friendly', style: 'concise' }, aiKeyEnc: '', welcomeText: '', goodbyeText: '', welcomeAll: true, goodbyeAll: false, welcomeImageMode: 'member', welcomeImage: '', welcomeLinks: [] });
const DEFAULT_MODULES = ['core', 'ai', 'games', 'economy', 'profiles', 'fun', 'utilities', 'moderation', 'welcome', 'owner_tools'];
const fail = (status, message) => Object.assign(new Error(message), { status });
const normEmail = (e) => String(e || '').trim().toLowerCase();
const validEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e) && e.length <= 254;
const id = (p, n = 6) => `${p}_${crypto.randomBytes(n).toString('hex')}`;

function createPlatform({ root, secret, ownerEmail, now = Date.now, log = console, defaultMaxSessions = 3 }) {
  const store = createStore(require('path').join(root, 'data', 'platform.json'), { users: {}, emails: {}, tenants: {}, plans: {}, notifications: {}, activity: {}, audit: [], settings: {}, payments: {} });
  const D = store.data; const owner = normEmail(ownerEmail);
  D.settings = { maintenance: false, maxSessions: defaultMaxSessions, platformAiDaily: 300, ...D.settings };
  if (!D.schema || D.schema < 2) {                                  // v1 had free/pro/premium (+quarterly): move to the five-plan model without touching customer data
    delete D.plans.premium; for (const u of Object.values(D.users)) if (u.sub && u.sub.planId === 'premium') u.sub.planId = 'business';
    for (const p of Object.values(D.plans)) if (p.prices) delete p.prices.quarterly; D.schema = 2;
  }
  for (const [k, v] of Object.entries(DEFAULT_PLANS)) { if (!D.plans[k]) D.plans[k] = JSON.parse(JSON.stringify(v)); D.plans[k].rank = v.rank; if (k !== 'free') for (const per of Object.keys(PERIODS)) if (D.plans[k].prices[per] === undefined) D.plans[k].prices[per] = v.prices[per]; }
  store.save();

  // ---------- passwords & encryption ----------
  async function hashPassword(pw) { const salt = crypto.randomBytes(16); const h = await scrypt(pw, salt, 64); return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`; }
  async function checkPassword(pw, stored) { const [s, salt, hash] = String(stored || '').split('$'); if (s !== 'scrypt' || !salt) return false; const h = await scrypt(String(pw), Buffer.from(salt, 'hex'), 64); const a = Buffer.from(hash, 'hex'); return a.length === h.length && crypto.timingSafeEqual(a, h); }
  const encKey = () => crypto.createHash('sha256').update(`enc|${secret}`).digest();
  function encrypt(text) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv); const b = Buffer.concat([c.update(String(text), 'utf8'), c.final()]); return `${iv.toString('hex')}.${c.getAuthTag().toString('hex')}.${b.toString('hex')}`; }
  function decrypt(blob) { try { const [iv, tag, data] = String(blob).split('.'); const d = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'hex')); d.setAuthTag(Buffer.from(tag, 'hex')); return Buffer.concat([d.update(Buffer.from(data, 'hex')), d.final()]).toString('utf8'); } catch (_) { return ''; } }

  // ---------- logs ----------
  const push = (arr, item, max) => { arr.push(item); while (arr.length > max) arr.shift(); };
  function notify(userId, type, title, body = '') { const a = D.notifications[userId] || (D.notifications[userId] = []); push(a, { id: id('n', 4), t: now(), type, title, body, read: false }, 100); store.save(); }
  function activity(userId, text, kind = 'info') { const a = D.activity[userId] || (D.activity[userId] = []); push(a, { t: now(), kind, text }, 100); store.save(); }
  function audit(actor, action, target, meta = {}) { push(D.audit, { t: now(), actor, action, target, meta }, 500); store.save(); }

  // ---------- accounts ----------
  const byId = (uid) => D.users[uid] || null;
  const byEmail = (email) => { const uid = D.emails[normEmail(email)]; return uid ? D.users[uid] : null; };
  function ensureTenant(user) {
    if (user.tenantId && D.tenants[user.tenantId]) return D.tenants[user.tenantId];
    const t = { id: id('t'), userId: user.id, createdAt: now(), settings: DEFAULT_SETTINGS(), commands: {}, favorites: [], modules: Object.fromEntries(DEFAULT_MODULES.map((m) => [m, { installed: true, enabled: true }])), custom: {}, stats: { messages: 0, commands: 0, byCommand: {}, days: {} }, groups: [], connection: { status: 'disconnected', number: null, since: 0, lastError: '', desired: false } };
    D.tenants[t.id] = t; user.tenantId = t.id; store.save(); return t;
  }
  function createUser({ email, username, passHash = '', verified = false }) {
    email = normEmail(email); const isOwner = email === owner;
    const u = { id: id('u', 8), email, username: String(username || email.split('@')[0]).trim().slice(0, 30) || 'user', passHash, verified, role: isOwner ? 'owner' : 'user', status: 'active', createdAt: now(), lastLogin: 0, sub: { planId: 'free', expiresAt: 0, period: '', status: 'active', cancelAtEnd: false, queued: null, reminded: false }, sec: { totp: '', enabled: false, recovery: [] }, tv: 0, setup: { done: false, step: 1 }, tenantId: '' };
    D.users[u.id] = u; D.emails[email] = u.id; ensureTenant(u); store.save(); return u;
  }
  /** Link accounts created by the earlier e-mail-code app, keeping their premium time. */
  function ensureFromLegacy(email, legacyPremiumUntil = 0) { let u = byEmail(email); if (!u) { u = createUser({ email, verified: true }); if (legacyPremiumUntil > now()) u.sub = { planId: 'business', expiresAt: legacyPremiumUntil, period: 'legacy', status: 'active', cancelAtEnd: false, queued: null, reminded: false }; store.save(); } return u; }
  async function register({ email, username, password }) {
    email = normEmail(email); if (!validEmail(email)) throw fail(400, 'Enter a valid e-mail address.');
    if (String(password || '').length < 8 || String(password).length > 128) throw fail(400, 'Password must be 8-128 characters.');
    username = String(username || '').trim(); if (username && !/^[\p{L}\p{N} ._-]{2,30}$/u.test(username)) throw fail(400, 'Username: 2-30 letters, numbers, spaces . _ -');
    let u = byEmail(email); if (u && u.verified && u.passHash) throw fail(409, 'This e-mail already has an account. Sign in instead.');
    const passHash = await hashPassword(password);
    if (!u) u = createUser({ email, username: username || email.split('@')[0], passHash }); else { u.passHash = passHash; if (username) u.username = username; }
    store.save(); return u;
  }
  async function loginPassword(email, password) {
    const u = byEmail(email); const ok = u && u.passHash && await checkPassword(password, u.passHash);
    if (!ok) throw fail(401, 'Wrong e-mail or password.'); if (!u.verified) throw fail(403, 'Please verify your e-mail first (request a code).'); return u;
  }
  async function setPassword(user, password) { if (String(password || '').length < 8 || String(password).length > 128) throw fail(400, 'Password must be 8-128 characters.'); user.passHash = await hashPassword(password); store.save(); }
  function touchLogin(user) { user.lastLogin = now(); user.verified = true; activity(user.id, 'Signed in'); store.save(); }
  function assertActive(user) { if (!user) throw fail(401, 'Please sign in.'); if (user.status === 'suspended') throw fail(403, 'This account is suspended. Contact support.'); return user; }
  const isAdmin = (u) => u.role === 'owner' || u.role === 'admin';

  // ---------- subscriptions / entitlements ----------
  function effective(user) {
    if (user.role === 'owner') return { planId: 'enterprise', plan: D.plans.enterprise, rank: 4, owner: true, expiresAt: 0, status: 'owner', unlimited: true };
    const s = user.sub; s.cancelAtEnd = !!s.cancelAtEnd; let planId = D.plans[s.planId] ? s.planId : 'free';
    if (planId !== 'free' && s.expiresAt && s.expiresAt < now()) {
      if (s.queued && D.plans[s.queued.planId]) { const q = s.queued; const start = Math.max(s.expiresAt, now()); user.sub = { planId: q.planId, expiresAt: start + q.days * DAY, period: q.period || 'queued', status: 'active', cancelAtEnd: false, queued: null, reminded: false }; notify(user.id, 'subscription', 'New plan started', `${D.plans[q.planId].name} is now active.`); activity(user.id, `${D.plans[q.planId].name} plan started`, 'billing'); store.save(); return effective(user); }
      if (s.status !== 'expired') { s.status = 'expired'; notify(user.id, 'subscription', 'Subscription ended', `Your ${D.plans[planId].name} plan ended. You are back on the Free plan; nothing was deleted.`); activity(user.id, `${D.plans[planId].name} plan ended`, 'billing'); store.save(); }
      return { planId: 'free', plan: D.plans.free, rank: 0, owner: false, expiresAt: s.expiresAt || 0, status: 'expired', unlimited: false };
    }
    return { planId, plan: D.plans[planId], rank: D.plans[planId].rank, owner: false, expiresAt: s.expiresAt || 0, status: planId === 'free' ? 'active' : (s.cancelAtEnd ? 'cancelling' : s.status), unlimited: false };
  }
  function moduleAllowed(eff, moduleId) {
    const m = modById[moduleId]; if (!m) return false; if (eff.owner) return true; const o = eff.plan.moduleAccess && eff.plan.moduleAccess[moduleId];
    return typeof o === 'boolean' ? o : planAllows(eff.planId, m.minPlan);
  }
  const limit = (eff, name) => (eff.unlimited ? Infinity : (eff.plan.limits[name] ?? 0));
  function applyPlan(user, planId, days, period = 'manual') {
    if (!D.plans[planId] || planId === 'free') throw fail(400, 'Unknown paid plan.'); const cur = effective(user); const s = user.sub;
    if (!cur.owner && cur.planId !== 'free' && cur.planId !== planId && D.plans[planId].rank < cur.rank) {   // downgrade: starts when the paid time already running ends
      s.queued = { planId, days, period }; s.cancelAtEnd = false; store.save(); notify(user.id, 'payment', 'Plan change scheduled', `${D.plans[planId].name} will start after your ${cur.plan.name} plan ends on ${new Date(s.expiresAt).toDateString()}.`); activity(user.id, `${D.plans[planId].name} scheduled`, 'billing'); return user.sub;
    }
    const base = s.planId === planId && s.expiresAt > now() ? s.expiresAt : now();
    user.sub = { planId, expiresAt: base + days * DAY, period, status: 'active', cancelAtEnd: false, queued: s.queued && s.queued.planId !== planId ? s.queued : null, reminded: false }; store.save();
    notify(user.id, 'payment', 'Plan activated', `${D.plans[planId].name} is active until ${new Date(user.sub.expiresAt).toDateString()}.`); activity(user.id, `${D.plans[planId].name} plan activated`, 'billing'); return user.sub;
  }
  function cancelSubscription(user) { const s = user.sub; if (user.role === 'owner' || s.planId === 'free' || s.expiresAt < now()) throw fail(400, 'There is no active paid plan to cancel.'); s.cancelAtEnd = true; s.queued = null; store.save(); notify(user.id, 'subscription', 'Cancellation scheduled', `Your plan stays active until ${new Date(s.expiresAt).toDateString()}, then moves to Free. Nothing is deleted.`); activity(user.id, 'Subscription cancellation scheduled', 'billing'); return s; }
  function resumeSubscription(user) { const s = user.sub; if (!s.cancelAtEnd) throw fail(400, 'Your plan is not scheduled to cancel.'); s.cancelAtEnd = false; store.save(); activity(user.id, 'Subscription cancellation undone', 'billing'); return s; }
  /** Periodic housekeeping: promotes queued plans, ends expired plans, sends renewal reminders (once). */
  function sweep() { let n = 0; for (const u of Object.values(D.users)) { const eff = effective(u); const s = u.sub; if (!eff.owner && eff.planId !== 'free' && s.expiresAt - now() < 3 * DAY && !s.reminded) { s.reminded = true; n++; notify(u.id, 'subscription', s.cancelAtEnd ? 'Your plan ends soon' : 'Renew your plan', s.cancelAtEnd ? `Your ${eff.plan.name} plan ends on ${new Date(s.expiresAt).toDateString()} and will not renew.` : `Your ${eff.plan.name} plan ends on ${new Date(s.expiresAt).toDateString()}. Pay again from the Plans page to keep it.`); } } store.save(); return n; }
  function offers() { const out = []; for (const p of Object.values(D.plans)) for (const [period, price] of Object.entries(p.prices || {})) if (price > 0 && PERIODS[period]) out.push({ id: `${p.id}-${period}`, tier: p.id, period, name: `${p.name} — ${period}`, days: PERIODS[period], price }); return out; }
  function updatePlan(planId, patch, actor) {
    const p = D.plans[planId]; if (!p) throw fail(404, 'Unknown plan.'); if (planId === 'free' && patch.prices && Object.keys(patch.prices).length) throw fail(400, 'The Free plan stays free.');
    if (typeof patch.name === 'string' && patch.name.trim()) p.name = patch.name.trim().slice(0, 30);
    if (typeof patch.blurb === 'string') p.blurb = patch.blurb.slice(0, 120);
    if (patch.prices) for (const k of Object.keys(PERIODS)) if (patch.prices[k] !== undefined && planId !== 'free') { const v = Number(patch.prices[k]); if (!(v >= 0 && v <= 10000000)) throw fail(400, 'Invalid price.'); p.prices[k] = Math.round(v); }
    if (patch.limits) for (const k of Object.keys(p.limits)) if (patch.limits[k] !== undefined) { const v = Number(patch.limits[k]); if (!(v >= 0 && v <= 1000000)) throw fail(400, 'Invalid limit.'); p.limits[k] = Math.round(v); }
    if (patch.moduleAccess) for (const [m, v] of Object.entries(patch.moduleAccess)) { if (!modById[m]) throw fail(400, 'Unknown module.'); if (typeof v === 'boolean') p.moduleAccess[m] = v; else delete p.moduleAccess[m]; }
    store.save(); audit(actor, 'plan.update', planId, { patch: Object.keys(patch) }); return p;
  }
  return { cancelSubscription, resumeSubscription, sweep, store, data: D, notify, activity, audit, byId, byEmail, ensureTenant, createUser, ensureFromLegacy, register, loginPassword, setPassword, touchLogin, assertActive, isAdmin, effective, moduleAllowed, limit, applyPlan, offers, updatePlan, encrypt, decrypt, hashPassword, checkPassword, fail, normEmail, validEmail, id, DEFAULT_SETTINGS, PERIODS };
}
module.exports = { createPlatform, DEFAULT_PLANS, DEFAULT_MODULES };
