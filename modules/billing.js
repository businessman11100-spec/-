'use strict';
const crypto = require('crypto');

const DEFAULT_PLANS = [
  { id: 'monthly', name: 'Premium — 1 month', days: 30, price: 1500 },
  { id: 'quarterly', name: 'Premium — 3 months', days: 90, price: 4000 },
  { id: 'yearly', name: 'Premium — 1 year', days: 365, price: 14000 },
];
const DAY = 86400000;
const normEmail = (e) => String(e || '').trim().toLowerCase();
const validEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e) && e.length <= 254;
/** 0703... (Nigerian local) or 234703... or any 10-15 digit international number -> WhatsApp JID */
function phoneToJid(input) {
  let d = String(input || '').replace(/\D/g, ''); if (!d) return null;
  if (d.length === 11 && d.startsWith('0')) d = `234${d.slice(1)}`;
  return d.length >= 10 && d.length <= 15 ? `${d}@s.whatsapp.net` : null;
}

/** Accounts, plans and payments. The owner e-mail never needs a subscription. */
function createBilling({ store, world, notify = async () => false, ownerEmail, ownerJid, plans = DEFAULT_PLANS, now = Date.now, log = console }) {
  const D = () => store.data;
  const hooks = {}; let plansProvider = null; const getPlans = () => (plansProvider ? plansProvider() : plans);
  const owner = normEmail(ownerEmail);
  const isOwnerEmail = (e) => normEmail(e) === owner;
  function user(email) {
    const e = normEmail(email); const u = D().users[e] || (D().users[e] = { email: e, createdAt: now(), lastLogin: 0, premiumUntil: 0, whatsapp: '' });
    return u;
  }
  const touchLogin = (email) => { const u = user(email); u.lastLogin = now(); store.save(); return u; };
  const premiumUntil = (email) => (D().users[normEmail(email)] || {}).premiumUntil || 0;
  /** What the app is told about an account. Owner => full access, no plans, no paywall. */
  function accountView(email) {
    const e = normEmail(email);
    if (isOwnerEmail(e)) return { email: e, role: 'owner', plan: 'owner', access: 'full', subscriptionRequired: false, premium: true };
    const u = user(e); const active = u.premiumUntil > now();
    return { email: e, role: 'user', plan: active ? 'premium' : 'free', access: active ? 'full' : 'free', subscriptionRequired: !active, premium: active, premiumUntil: u.premiumUntil, whatsapp: u.whatsapp || '' };
  }
  function grantDays(email, days, jid) {
    const u = user(email); const until = Math.max(u.premiumUntil || 0, now()) + days * DAY; u.premiumUntil = until;
    if (jid) { u.whatsapp = jid; const base = Math.max((world._data().premium.users[jid]) || 0, now()); world.grantPremium(jid, base + days * DAY); }
    store.save(); return until;
  }
  const planOf = (id) => getPlans().find((p) => p.id === id);
  const short = () => `YC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  function createPayment({ email, planId, whatsapp, senderName, method = 'manual' }) {
    const e = normEmail(email); if (isOwnerEmail(e)) throw Object.assign(new Error('The owner account has full access and never pays.'), { status: 400 });
    const plan = planOf(planId); if (!plan) throw Object.assign(new Error('Unknown plan.'), { status: 400 });
    const jid = whatsapp ? phoneToJid(whatsapp) : null; if (whatsapp && !jid) throw Object.assign(new Error('Invalid WhatsApp number.'), { status: 400 });
    const mine = Object.values(D().payments).filter((p) => p.email === e && p.status === 'pending'); if (mine.length >= 3) throw Object.assign(new Error('You already have 3 pending payments. Wait for approval.'), { status: 429 });
    let ref; do { ref = short(); } while (Object.values(D().payments).some((p) => p.ref === ref));
    const p = { id: crypto.randomBytes(6).toString('hex'), ref, email: e, planId: plan.id, tier: plan.tier || '', period: plan.period || '', planName: plan.name, days: plan.days, amount: plan.price, whatsapp: jid || '', senderName: String(senderName || '').trim().slice(0, 60), method, status: 'pending', createdAt: now() };
    D().payments[p.id] = p; store.save();
    if (ownerJid) notify(ownerJid, `💰 New payment pending\nRef: ${p.ref}\nPlan: ${p.planName}\nAmount: ₦${p.amount.toLocaleString('en-US')}\nFrom: ${p.senderName || p.email}\n\nCheck your OPay app, then:\n$approve ${p.ref}   or   $reject ${p.ref}`).catch(() => {});
    return p;
  }
  const find = (key) => { const k = String(key || '').trim(); return D().payments[k] || Object.values(D().payments).find((p) => p.ref.toLowerCase() === k.toLowerCase()) || null; };
  function approve(key, by = 'owner') {
    const p = find(key); if (!p) throw Object.assign(new Error('Payment not found.'), { status: 404 });
    if (p.status !== 'pending') return { payment: p, already: true };
    p.status = 'approved'; p.decidedAt = now(); p.decidedBy = by; const until = grantDays(p.email, p.days, p.whatsapp || null); store.save(); if (hooks.onApprove) { try { hooks.onApprove(p); } catch (_) {} }
    if (p.whatsapp) notify(p.whatsapp, `💎 Premium activated! Thank you.\nValid until ${new Date(until).toDateString()}.`).catch(() => {});
    return { payment: p, until };
  }
  function reject(key, by = 'owner') {
    const p = find(key); if (!p) throw Object.assign(new Error('Payment not found.'), { status: 404 });
    if (p.status !== 'pending') return { payment: p, already: true };
    p.status = 'rejected'; p.decidedAt = now(); p.decidedBy = by; store.save(); if (hooks.onReject) { try { hooks.onReject(p); } catch (_) {} }
    if (p.whatsapp) notify(p.whatsapp, `❌ Your payment ${p.ref} could not be confirmed. Contact the owner if you already paid.`).catch(() => {});
    return { payment: p };
  }
  const list = (status) => Object.values(D().payments).filter((p) => !status || p.status === status).sort((a, b) => b.createdAt - a.createdAt);
  const mine = (email) => list().filter((p) => p.email === normEmail(email));
  const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  const fail = (status, message) => Object.assign(new Error(message), { status });
  /** Prove ownership of a WhatsApp number: the bot sends a code to that number. */
  async function startLink(email, number) {
    const e = normEmail(email); const jid = phoneToJid(number); if (!jid) throw fail(400, 'Enter a valid WhatsApp number with country code (e.g. 2348012345678).');
    const owner_ = D().jids[jid]; if (owner_ && owner_ !== e) throw fail(409, 'That WhatsApp number is already linked to another account.');
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); D().links[e] = { jid, hash: sha(`${e}|${jid}|${code}`), exp: now() + 600000, attempts: 0 }; store.save();
    const sent = await notify(jid, `🔗 Your YOUNG CEO link code is ${code}. It expires in 10 minutes. If you did not ask for this, ignore it.`);
    if (!sent) { delete D().links[e]; store.save(); throw fail(503, 'Could not message that number. The bot must be online and the number must be on WhatsApp.'); }
    return { ok: true };
  }
  function verifyLink(email, codeRaw) {
    const e = normEmail(email); const l = D().links[e]; const code = String(codeRaw || '').replace(/\D/g, '');
    if (!l || l.exp < now()) { delete D().links[e]; store.save(); throw fail(400, 'That code expired. Request a new one.'); }
    if (l.attempts >= 5) { delete D().links[e]; store.save(); throw fail(429, 'Too many wrong attempts. Request a new code.'); }
    l.attempts++; if (code.length !== 6 || sha(`${e}|${l.jid}|${code}`) !== l.hash) { store.save(); throw fail(400, 'Wrong code.'); }
    const u = user(e); u.whatsapp = l.jid; D().jids[l.jid] = e; delete D().links[e];
    if (u.premiumUntil > now()) world.grantPremium(l.jid, u.premiumUntil); store.save(); return l.jid;
  }
  /** Remove the account. Payment records are kept (accounting) but are no longer shown to anyone else. */
  function deleteAccount(email) {
    const e = normEmail(email); const u = D().users[e]; const jid = u && u.whatsapp;
    delete D().users[e]; delete D().otps[e]; delete D().links[e]; if (jid && D().jids[jid] === e) delete D().jids[jid]; store.save(); return { jid: jid || null };
  }
  const users = () => Object.values(D().users).map((u) => ({ email: u.email, premium: u.premiumUntil > now(), premiumUntil: u.premiumUntil, lastLogin: u.lastLogin, whatsapp: u.whatsapp }));
  return { get plans() { return getPlans(); }, setPlansProvider: (f) => { plansProvider = f; }, hooks, planOf, startLink, verifyLink, deleteAccount, user, touchLogin, accountView, isOwnerEmail, premiumUntil, grantDays, createPayment, approve, reject, list, mine, find, users, phoneToJid, store };
}
module.exports = { createBilling, DEFAULT_PLANS, normEmail, validEmail, phoneToJid };
