'use strict';
const net = require('net');
const tls = require('tls');

const clean = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
function lineReader(sock) {
  let buf = ''; const waiters = [];
  const flush = () => { while (waiters.length) { const m = buf.match(/^(?:\d{3}-[^\n]*\n)*\d{3} [^\n]*\n/); if (!m) break; buf = buf.slice(m[0].length); waiters.shift().resolve(m[0]); } };
  sock.on('data', (d) => { buf += d.toString('utf8'); flush(); });
  const fail = (e) => waiters.splice(0).forEach((w) => w.reject(e));
  sock.on('error', fail); sock.on('close', () => fail(new Error('SMTP connection closed')));
  return () => new Promise((resolve, reject) => { waiters.push({ resolve, reject }); flush(); });
}
/** Minimal SMTP client (implicit TLS on 465, or plain for local tests). Gmail: use an App Password. */
async function sendMail({ host, port = 465, secure = true, user, pass, from, to, subject, text, timeout = 15000 }) {
  to = clean(to); from = clean(from || user); subject = clean(subject);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from)) throw new Error('invalid address');
  const sock = (secure ? tls : net).connect({ host, port, ...(secure ? { servername: host } : {}) });
  const timer = setTimeout(() => sock.destroy(new Error('SMTP timeout')), timeout);
  const read = lineReader(sock);
  const expect = async (...codes) => { const r = await read(); if (!codes.includes(r.slice(0, 3))) throw new Error(`SMTP unexpected reply: ${r.trim().slice(0, 80)}`); return r; };
  const send = (l) => sock.write(`${l}\r\n`);
  try {
    await new Promise((res, rej) => { sock.once(secure ? 'secureConnect' : 'connect', res); sock.once('error', rej); });
    await expect('220'); send('EHLO youngceo.local'); await expect('250');
    if (user) { send('AUTH LOGIN'); await expect('334'); send(Buffer.from(user).toString('base64')); await expect('334'); send(Buffer.from(pass || '').toString('base64')); await expect('235'); }
    send(`MAIL FROM:<${from}>`); await expect('250'); send(`RCPT TO:<${to}>`); await expect('250', '251'); send('DATA'); await expect('354');
    const body = String(text).replace(/\r?\n/g, '\r\n').split('\r\n').map((l) => (l.startsWith('.') ? `.${l}` : l)).join('\r\n');
    sock.write([`From: YOUNG CEO BOT <${from}>`, `To: <${to}>`, `Subject: ${subject}`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', body, '.', ''].join('\r\n'));
    await expect('250'); send('QUIT'); sock.end(); return true;
  } finally { clearTimeout(timer); sock.destroy(); }
}
module.exports = { sendMail };
