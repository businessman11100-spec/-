'use strict';
const crypto = require('crypto');
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32 = (buf) => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
const unb32 = (s) => { let bits = ''; for (const c of String(s).replace(/=+$/, '').toUpperCase()) { const v = A.indexOf(c); if (v < 0) throw new Error('bad base32'); bits += v.toString(2).padStart(5, '0'); } const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); };
const newSecret = () => b32(crypto.randomBytes(20));
/** RFC 6238 time-based one-time password (SHA-1, 6 digits, 30 s) - works with Google Authenticator, Authy, etc. */
function code(secret, t = Date.now()) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', unb32(secret)).update(counter).digest(); const o = h[h.length - 1] & 15;
  return String(((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1000000).padStart(6, '0');
}
function verify(secret, input, t = Date.now(), window = 1) {
  const c = String(input || '').replace(/\s/g, ''); if (!/^\d{6}$/.test(c)) return false; let ok = false;
  for (let i = -window; i <= window; i++) { const e = code(secret, t + i * 30000); if (e.length === c.length && crypto.timingSafeEqual(Buffer.from(e), Buffer.from(c))) ok = true; }
  return ok;
}
const uri = (email, secret, issuer = 'ALPHA ORGANIZATION') => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
module.exports = { newSecret, code, verify, uri, b32, unb32 };
