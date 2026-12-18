'use strict';
const crypto = require('crypto');
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** Online payment adapters. Implemented from the providers' public API shapes as I know them: check each against the provider's CURRENT docs before going live. */
function createPaymentProviders({ env = process.env, fetchImpl, log = console }) {
  const f = (...a) => (fetchImpl || globalThis.fetch)(...a);
  const json = async (url, init) => { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000); try { const r = await f(url, { ...init, signal: ctl.signal }); const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, j }; } finally { clearTimeout(t); } };
  const paystack = {
    id: 'paystack', enabled: () => !!env.PAYSTACK_SECRET_KEY,
    async init(p, { email, callbackUrl }) { const r = await json('https://api.paystack.co/transaction/initialize', { method: 'POST', headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, amount: p.amount * 100, currency: 'NGN', reference: p.ref, callback_url: callbackUrl || undefined, metadata: { paymentId: p.id } }) }); if (!r.ok || !r.j.status || !r.j.data) throw new Error('init failed'); return { url: r.j.data.authorization_url }; },
    async verify(ref) { const r = await json(`https://api.paystack.co/transaction/verify/${encodeURIComponent(ref)}`, { headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` } }); const d = r.j && r.j.data; if (!r.ok || !d) return { ok: false, status: 'unknown' }; return { ok: d.status === 'success', status: d.status, amount: Number(d.amount) / 100, currency: d.currency }; },
    webhook(headers, raw, body) { const mac = crypto.createHmac('sha512', env.PAYSTACK_SECRET_KEY || 'x').update(raw).digest('hex'); if (!env.PAYSTACK_SECRET_KEY || !eq(headers['x-paystack-signature'] || '', mac)) return null; const d = body.data || {}; return { ref: d.reference, failed: /failed/.test(body.event || ''), claimed: body.event === 'charge.success' }; },
  };
  const flutterwave = {
    id: 'flutterwave', enabled: () => !!env.FLW_SECRET_KEY,
    async init(p, { email, callbackUrl }) { const r = await json('https://api.flutterwave.com/v3/payments', { method: 'POST', headers: { Authorization: `Bearer ${env.FLW_SECRET_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ tx_ref: p.ref, amount: p.amount, currency: 'NGN', redirect_url: callbackUrl, customer: { email }, customizations: { title: 'ALPHA ORGANIZATION' } }) }); if (!r.ok || !r.j.data || !r.j.data.link) throw new Error('init failed'); return { url: r.j.data.link }; },
    async verify(ref) { const r = await json(`https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(ref)}`, { headers: { Authorization: `Bearer ${env.FLW_SECRET_KEY}` } }); const d = r.j && r.j.data; if (!r.ok || !d) return { ok: false, status: 'unknown' }; return { ok: d.status === 'successful', status: d.status, amount: Number(d.amount), currency: d.currency }; },
    webhook(headers, raw, body) { if (!env.FLW_WEBHOOK_HASH || !eq(headers['verif-hash'] || '', env.FLW_WEBHOOK_HASH)) return null; const d = body.data || {}; return { ref: d.tx_ref, failed: d.status === 'failed', claimed: /completed|success/.test(body.event || '') }; },
  };
  const all = { paystack, flutterwave };
  return { all, get: (n) => all[n], available: () => Object.values(all).filter((p) => p.enabled()).map((p) => p.id) };
}
module.exports = { createPaymentProviders };
