'use strict';
const fs = require('fs');
const path = require('path');

const digitsOnly = (s) => String(s || '').replace(/\D/g, '');
const fail = (status, message) => Object.assign(new Error(message), { status });

/** Real Baileys connection for ONE user. Everything lives in that user's own session folder. */
async function baileysFactory({ sessionDir, phone, method, hooks, log }) {
  const B = require('@whiskeysockets/baileys'); const pino = require('pino')({ level: 'silent' });
  const makeWASocket = B.default || B.makeWASocket; fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  const { state, saveCreds } = await B.useMultiFileAuthState(sessionDir); const { version } = await B.fetchLatestBaileysVersion();
  const sock = makeWASocket({ version, logger: pino, printQRInTerminal: false, browser: B.Browsers ? B.Browsers.macOS('Chrome') : ['YoungCEO', 'Chrome', '1.0'], auth: { creds: state.creds, keys: B.makeCacheableSignalKeyStore(state.keys, pino) }, markOnlineOnConnect: false, syncFullHistory: false });
  sock.ev.on('creds.update', saveCreds); sock.ev.on('connection.update', hooks.onConnection); sock.ev.on('messages.upsert', hooks.onMessages); sock.ev.on('group-participants.update', hooks.onGroupUpdate);
  if (!state.creds.registered && method === 'pairing' && phone) setTimeout(async () => { try { hooks.onPairingCode(await sock.requestPairingCode(phone)); } catch (e) { hooks.onError(e); } }, 3000);
  return { sock, registered: () => !!state.creds.registered, close: async () => { try { sock.ev.removeAllListeners(); sock.ws && sock.ws.close(); } catch (_) {} }, logout: async () => { try { await sock.logout(); } catch (_) {} } };
}

/** One isolated worker per tenant: no shared sockets, no shared credentials, no duplicate workers, hard capacity cap. */
function createSessionManager({ root, platform, runtime, factory = baileysFactory, now = Date.now, log = console, max, pairingTtlMs = 120000, backoff = [2000, 5000, 15000, 30000, 60000], attemptsPerWindow = 5, windowMs = 900000, setTimeoutFn = setTimeout }) {
  const workers = new Map(); const tries = new Map(); const D = platform.data;
  const cap = () => (max !== undefined ? max : (D.settings.maxSessions || 3));
  const sessionDir = (tid) => path.join(root, 'tenants', tid, 'session');
  const tenantOf = (tid) => { const t = D.tenants[tid]; if (!t) throw fail(404, 'Unknown bot.'); return t; };
  const timer = (fn, ms) => { const t = setTimeoutFn(fn, ms); if (t && t.unref) t.unref(); return t; };
  function setConn(t, patch) { Object.assign(t.connection, patch); platform.store.save(); }
  const active = (w) => w && ['starting', 'awaiting_link', 'connecting', 'connected', 'reconnecting'].includes(w.status);
  const used = () => [...workers.values()].filter(active).length;

  async function connect(tid, { method = 'pairing', phone = '' } = {}) {
    const t = tenantOf(tid); const user = D.users[t.userId]; if (!user || user.status === 'suspended') throw fail(403, 'Account unavailable.');
    if (method !== 'pairing' && method !== 'qr') throw fail(400, 'Choose pairing code or QR.');
    const num = digitsOnly(phone); if (method === 'pairing' && (num.length < 10 || num.length > 15)) throw fail(400, 'Enter your WhatsApp number with country code, digits only (e.g. 2348012345678).');
    const w0 = workers.get(tid); const registered = fs.existsSync(path.join(sessionDir(tid), 'creds.json'));
    if (w0 && w0.status === 'connected') return view(tid);                                   // never a second worker
    const list = (tries.get(t.userId) || []).filter((x) => now() - x < windowMs); if (list.length >= attemptsPerWindow) throw fail(429, 'Too many connection attempts. Wait a few minutes and try again.');
    if (!w0 && used() >= cap()) throw fail(503, 'The platform is at capacity right now. Please try again later.');
    list.push(now()); tries.set(t.userId, list);
    if (w0) await stop(tid, { keepSession: true });                                        // replace the previous attempt cleanly
    if (!registered) fs.rmSync(sessionDir(tid), { recursive: true, force: true });         // fresh attempt = fresh credentials
    const attempt = { id: platform.id('p', 6), createdAt: now(), expiresAt: now() + pairingTtlMs, method, code: '', qr: '' };
    const w = { tid, status: 'starting', attempt, gen: (w0 ? w0.gen : 0) + 1, retries: 0, linked: registered, handle: null, timers: [], error: '' }; workers.set(tid, w);
    setConn(t, { status: 'connecting', desired: true, lastError: '' }); platform.activity(t.userId, `WhatsApp connection started (${method})`, 'connection');
    await spawn(w, num, method); if (!registered) w.timers.push(timer(() => { if (workers.get(tid) === w && (w.status === 'awaiting_link' || w.status === 'starting' || w.status === 'connecting')) expire(w); }, pairingTtlMs + 50));
    return view(tid);
  }
  async function spawn(w, phone, method) {
    const tid = w.tid; const t = D.tenants[tid]; const gen = w.gen; const live = () => workers.get(tid) === w && w.gen === gen;
    const hooks = {
      onPairingCode: (code) => { if (!live()) return; w.attempt.code = String(code); w.status = 'awaiting_link'; setConn(t, { status: 'awaiting_link' }); },
      onError: (e) => { if (!live()) return; w.error = 'Could not get a pairing code. Check the number and try again.'; setConn(t, { status: 'error', lastError: w.error }); log.error(`[session ${tid}] pairing error: ${e && e.message}`); },
      onMessages: (up) => { if (live()) runtime.process(tid, w.handle.sock, up).catch((e) => log.error(`[session ${tid}] message error: ${e && e.message}`)); },
      onGroupUpdate: (u) => { if (live()) runtime.groupUpdate(tid, w.handle.sock, u).catch(() => {}); },
      onConnection: (u) => {
        if (!live()) return; const { connection, lastDisconnect, qr } = u || {};
        if (qr) { w.attempt.qr = qr; w.status = 'awaiting_link'; setConn(t, { status: 'awaiting_link' }); }
        if (connection === 'open') {
          const num = String((w.handle.sock.user && w.handle.sock.user.id) || '').split(':')[0].split('@')[0]; w.status = 'connected'; w.retries = 0; w.attempt.code = ''; w.attempt.qr = ''; w.error = '';
          setConn(t, { status: 'connected', number: num, since: now(), desired: true, lastError: '' }); platform.notify(t.userId, 'connection', 'WhatsApp connected', `Your bot is linked to +${num}.`); platform.activity(t.userId, `WhatsApp connected (+${num})`, 'connection'); applyProfile(tid).catch(() => {});
        }
        if (connection === 'close') {
          const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output && lastDisconnect.error.output.statusCode;
          if (code === 401) { w.status = 'disconnected'; stop(tid, { wipe: true }).catch(() => {}); platform.notify(t.userId, 'connection', 'WhatsApp logged out', 'This device was removed from WhatsApp. Connect again to use your bot.'); return; }
          if (!w.linked && w.status !== 'connected' && !registeredNow(tid)) { w.status = 'awaiting_link'; return; }
          reconnect(w, phone, method);
        }
      },
    };
    try { w.handle = await factory({ tenantId: tid, sessionDir: sessionDir(tid), phone, method, hooks, log }); if (live() && w.status === 'starting') w.status = 'connecting'; }
    catch (e) { log.error(`[session ${tid}] start failed: ${e && e.message}`); w.status = 'error'; w.error = 'Could not start the WhatsApp connection. Please try again.'; setConn(t, { status: 'error', lastError: w.error }); }
  }
  const registeredNow = (tid) => fs.existsSync(path.join(sessionDir(tid), 'creds.json'));
  function reconnect(w, phone, method) {
    const t = D.tenants[w.tid]; if (w.retries >= backoff.length) { w.status = 'error'; w.error = 'Connection keeps failing. Disconnect and connect again.'; setConn(t, { status: 'error', lastError: w.error }); platform.notify(t.userId, 'connection', 'WhatsApp disconnected', w.error); return; }
    const wait = backoff[w.retries++]; w.status = 'reconnecting'; setConn(t, { status: 'reconnecting' }); const gen = ++w.gen;
    w.timers.push(timer(async () => { if (workers.get(w.tid) !== w || w.gen !== gen) return; try { if (w.handle) await w.handle.close(); } catch (_) {} await spawn(w, phone, method); }, wait));
  }
  function expire(w) { const t = D.tenants[w.tid]; w.status = 'expired'; w.attempt.code = ''; w.attempt.qr = ''; stop(w.tid, { keepStatus: true }).catch(() => {}); setConn(t, { status: 'expired', lastError: 'The code expired. Generate a new one.', desired: false }); platform.notify(t.userId, 'connection', 'Pairing code expired', 'Generate a new code and enter it within two minutes.'); }
  /** Close the worker. wipe=true also deletes this user's credentials. Only touches this tenant's own folder. */
  async function stop(tid, { wipe = false, keepSession = false, keepStatus = false } = {}) {
    const w = workers.get(tid); if (w) { w.gen++; w.timers.forEach(clearTimeout); try { if (w.handle) await w.handle.close(); } catch (_) {} workers.delete(tid); }
    runtime.evict(tid); if (wipe) fs.rmSync(sessionDir(tid), { recursive: true, force: true }); const t = D.tenants[tid];
    if (t && !keepStatus && !keepSession) setConn(t, { status: 'disconnected', desired: false, ...(wipe ? { number: null } : {}) });
  }
  async function disconnect(tid) { const t = tenantOf(tid); const w = workers.get(tid); if (w && w.handle) { try { await w.handle.logout(); } catch (_) {} } await stop(tid, { wipe: true }); setConn(t, { status: 'disconnected', number: null, desired: false, since: 0 }); platform.notify(t.userId, 'connection', 'WhatsApp disconnected', 'You disconnected your WhatsApp. Your settings are kept.'); platform.activity(t.userId, 'WhatsApp disconnected by you', 'connection'); return view(tid); }
  async function reconnectSaved(tid) { const t = tenantOf(tid); if (!registeredNow(tid)) throw fail(400, 'No saved WhatsApp link. Connect first.'); const w = workers.get(tid); if (active(w)) return view(tid); if (!w && used() >= cap()) throw fail(503, 'The platform is at capacity right now. Please try again later.');
    const nw = { tid, status: 'starting', attempt: { id: platform.id('p', 6), createdAt: now(), expiresAt: 0, method: 'saved', code: '', qr: '' }, gen: 1, retries: 0, linked: true, handle: null, timers: [], error: '' }; workers.set(tid, nw); setConn(t, { status: 'connecting', desired: true }); await spawn(nw, '', 'saved'); return view(tid); }
  async function restoreAll({ stagger = 1500 } = {}) { let i = 0; for (const t of Object.values(D.tenants)) { if (!t.connection.desired || !registeredNow(t.id) || workers.has(t.id)) continue; if (used() >= cap()) { setConn(t, { status: 'disconnected', lastError: 'Platform at capacity.' }); continue; } const u = D.users[t.userId]; if (!u || u.status === 'suspended') continue; const delay = stagger * i++; await new Promise((r) => timer(r, delay)); await reconnectSaved(t.id).catch((e) => log.error(`[restore ${t.id}] ${e.message}`)); } }
  async function applyProfile(tid) {
    const w = workers.get(tid); const t = D.tenants[tid]; if (!w || w.status !== 'connected' || !w.handle || !w.handle.sock) return; const s = w.handle.sock; const me = s.user && s.user.id;
    try { if (t.settings.botName && s.updateProfileName) await s.updateProfileName(t.settings.botName); } catch (_) {} try { if (t.settings.status && s.updateProfileStatus) await s.updateProfileStatus(t.settings.status.slice(0, 130)); } catch (_) {}
    try { const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(t.settings.avatar || ''); if (m && s.updateProfilePicture && me) await s.updateProfilePicture(me, Buffer.from(m[2], 'base64')); } catch (_) {}
  }
  function view(tid) {
    const t = tenantOf(tid); const w = workers.get(tid); const list = (tries.get(t.userId) || []).filter((x) => now() - x < windowMs);
    return { status: w ? w.status : t.connection.status, number: t.connection.number, since: t.connection.since, error: (w && w.error) || t.connection.lastError || '', attemptId: w ? w.attempt.id : null, method: w ? w.attempt.method : null, pairingCode: w && w.attempt.code && now() < w.attempt.expiresAt ? w.attempt.code : null, qr: w && w.attempt.qr && now() < w.attempt.expiresAt + 30000 ? w.attempt.qr : null, expiresAt: w ? w.attempt.expiresAt : 0, attemptsLeft: Math.max(0, attemptsPerWindow - list.length), capacity: { used: used(), max: cap() } };
  }
  const overview = () => [...workers.values()].map((w) => ({ tenantId: w.tid, userId: D.tenants[w.tid] && D.tenants[w.tid].userId, status: w.status, retries: w.retries })); // no credentials, no codes
  async function shutdown() { for (const tid of [...workers.keys()]) await stop(tid, { keepSession: true }); runtime.flushAll(); }
  return { connect, disconnect, reconnectSaved, restoreAll, view, overview, shutdown, stop, applyProfile, used, cap, sessionDir };
}
module.exports = { createSessionManager, baileysFactory };
