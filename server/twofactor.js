'use strict';
const crypto = require('crypto');
const totp = require('../modules/totp');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Two-step sign-in (authenticator app + one-time recovery codes). Every way of signing in goes through gate(). */
function createTwoFactor({ platform, now = Date.now }) {
  const tickets = new Map(); const fail = platform.fail;
  const sec = (u) => (u.sec = u.sec || { totp: '', enabled: false, recovery: [] });
  function gate(email, session) {
    const u = platform.byEmail(email); if (!u || !sec(u).enabled) return session;
    const id = crypto.randomBytes(18).toString('hex'); tickets.set(id, { email: u.email, exp: now() + 300000, tries: 0 }); if (tickets.size > 2000) tickets.clear(); return { needs2fa: true, ticket: id };
  }
  function complete(ticket, code) {
    const t = tickets.get(String(ticket)); if (!t || t.exp < now()) { tickets.delete(ticket); throw fail(400, 'That sign-in expired. Start again.'); }
    if (++t.tries > 5) { tickets.delete(ticket); throw fail(429, 'Too many wrong codes. Start again.'); }
    const u = platform.byEmail(t.email); if (!u || !checkCode(u, code)) throw fail(400, 'Wrong code.'); tickets.delete(ticket); return u;
  }
  function checkCode(u, input) {
    const s = sec(u); if (!s.enabled) return false; const secret = platform.decrypt(s.totp); const c = String(input || '').trim();
    if (secret && totp.verify(secret, c, now())) return true;
    const h = sha(`rec|${c.toLowerCase()}`); const i = s.recovery.indexOf(h); if (i >= 0) { s.recovery.splice(i, 1); platform.store.save(); return true; } return false;
  }
  function setup(u) { const s = sec(u); const secret = totp.newSecret(); s.pending = platform.encrypt(secret); platform.store.save(); return { secret, uri: totp.uri(u.email, secret) }; }
  function enable(u, code) {
    const s = sec(u); const secret = s.pending && platform.decrypt(s.pending); if (!secret) throw fail(400, 'Start the setup first.'); if (!totp.verify(secret, code, now())) throw fail(400, 'That code is not right. Check the time on your phone.');
    const rec = Array.from({ length: 8 }, () => `${crypto.randomBytes(3).toString('hex')}-${crypto.randomBytes(3).toString('hex')}`); s.totp = s.pending; delete s.pending; s.enabled = true; s.recovery = rec.map((r) => sha(`rec|${r}`)); platform.store.save(); platform.notify(u.id, 'security', 'Two-step sign-in is ON', 'Keep your recovery codes safe.'); platform.activity(u.id, 'Two-step sign-in enabled', 'security'); return rec;
  }
  function disable(u, code) { if (!checkCode(u, code)) throw fail(403, 'Wrong code.'); const s = sec(u); s.enabled = false; s.totp = ''; s.recovery = []; delete s.pending; platform.store.save(); platform.notify(u.id, 'security', 'Two-step sign-in is OFF', 'It was turned off from your account.'); return true; }
  return { gate, complete, setup, enable, disable, checkCode, enabled: (u) => !!sec(u).enabled, recoveryLeft: (u) => sec(u).recovery.length };
}
module.exports = { createTwoFactor };
