'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { normEmail, validEmail } = require('../modules/billing');

const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });

function loadSecret(root, env, log = console) {
  if (env.APP_SECRET && env.APP_SECRET.length >= 16) return env.APP_SECRET;
  const f = path.join(root, 'data', 'app_secret.txt');
  try { const s = fs.readFileSync(f, 'utf8').trim(); if (s.length >= 32) return s; } catch (_) {}
  const s = crypto.randomBytes(32).toString('hex');
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s, { mode: 0o600 }); } catch (_) {}
  log.warn('[auth] APP_SECRET is not set: generated a temporary one. Set APP_SECRET in your host so logins survive redeploys.');
  return s;
}

function createAuth({ secret, billing, store, deliver, googleClientId = '', fetchImpl, now = Date.now, log = console, tvOf = () => 0 }) {
  const limits = new Map();
  const hit = (key, max, windowMs) => { const t = now(); const a = (limits.get(key) || []).filter((x) => t - x < windowMs); if (a.length >= max) return false; a.push(t); limits.set(key, a); if (limits.size > 20000) limits.clear(); return true; };
  const sign = (payload) => { const body = b64(JSON.stringify(payload)); return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`; };
  function verifyToken(tok) {
    const [body, mac] = String(tok || '').split('.'); if (!body || !mac) return null;
    const good = crypto.createHmac('sha256', secret).update(body).digest('base64url'); const a = Buffer.from(mac), b = Buffer.from(good);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try { const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); return p && p.e && p.exp > now() ? p : null; } catch (_) { return null; }
  }
  const issue = (email) => sign({ e: normEmail(email), iat: now(), exp: now() + 30 * 86400000, tv: tvOf(normEmail(email)) });
  const codeHash = (email, code) => sha(`${secret}|${email}|${code}`);

  async function requestCode(emailRaw, ip) {
    const email = normEmail(emailRaw); if (!validEmail(email)) throw fail(400, 'Enter a valid e-mail address.');
    if (!hit(`ip:${ip}`, 10, 3600000) || !hit(`em:${email}`, 3, 600000)) throw fail(429, 'Too many code requests. Please wait a few minutes.');
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); const isOwner = billing.isOwnerEmail(email);
    store.data.otps[email] = { hash: codeHash(email, code), exp: now() + 600000, attempts: 0 }; store.save();
    const channels = await deliver(email, code, isOwner);
    if (!channels.length) { delete store.data.otps[email]; store.save(); throw fail(503, 'Sign-in e-mails are not set up on this server yet. The owner must configure SMTP_USER and SMTP_PASS.'); }
    return { ok: true, channels: isOwner ? channels : ['email'] };
  }
  function verifyCode(emailRaw, codeRaw) {
    const email = normEmail(emailRaw); const code = String(codeRaw || '').replace(/\D/g, ''); const o = store.data.otps[email];
    if (!o || o.exp < now()) { delete store.data.otps[email]; throw fail(400, 'That code expired. Request a new one.'); }
    if (o.attempts >= 5) { delete store.data.otps[email]; store.save(); throw fail(429, 'Too many wrong attempts. Request a new code.'); }
    o.attempts++; const a = Buffer.from(o.hash), b = Buffer.from(codeHash(email, code));
    if (code.length !== 6 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) { store.save(); throw fail(400, 'Wrong code.'); }
    delete store.data.otps[email]; billing.touchLogin(email); return { token: issue(email), account: billing.accountView(email) };
  }
  async function googleLogin(idToken) {
    if (!googleClientId) throw fail(404, 'Google sign-in is not enabled.');
    const f = fetchImpl || globalThis.fetch; let j;
    try { const r = await f(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(String(idToken || '').slice(0, 4096))}`); if (!r.ok) throw new Error('bad'); j = await r.json(); } catch (_) { throw fail(401, 'Google sign-in failed.'); }
    const okIss = j.iss === 'accounts.google.com' || j.iss === 'https://accounts.google.com';
    if (j.aud !== googleClientId || !okIss || String(j.email_verified) !== 'true' || !j.email || Number(j.exp) * 1000 < now()) throw fail(401, 'Google sign-in failed.');
    billing.touchLogin(j.email); return { token: issue(j.email), account: billing.accountView(j.email) };
  }
  return { requestCode, verifyCode, googleLogin, verifyToken, issue, hit };
}
module.exports = { createAuth, loadSecret };
