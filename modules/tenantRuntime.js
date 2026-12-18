'use strict';
const path = require('path');
const { create: createYc } = require('./youngCeo');
const W = require('./welcome');
const { COMMANDS, cmdByName, cmdModule, modById, PLATFORM_ONLY, planAllows, MODULES } = require('./catalog');

const SPECIAL_CANON = { panel: 'settings', stopgame: 'cancelgame', chat: 'ai', sfx: 'sound', sounds: 'soundlist' };
const PERSONA = { friendly: 'Be warm and friendly.', professional: 'Be professional and precise.', funny: 'Be playful and witty (keep it kind).', teacher: 'Teach step by step like a patient teacher.' };
const STYLE = { concise: 'Keep answers short.', detailed: 'Give thorough answers.', casual: 'Use a casual, chatty tone.' };
const extractText = (m) => { const x = m.message || {}; return String(x.conversation || (x.extendedTextMessage && x.extendedTextMessage.text) || (x.imageMessage && x.imageMessage.caption) || (x.videoMessage && x.videoMessage.caption) || '').trim(); };
const digits = (j) => String(j || '').split('@')[0].split(':')[0];

/** Runs each user's bot inside their own sandbox: own data folder, own settings, own plan limits. */
function createRuntime({ providers, root, platform, soundSystem, fetchImpl, now = Date.now, log = console, env = process.env, isAdminFn, ycFactory }) {
  const ycs = new Map(); const socks = new Map(); const notices = new Map(); const D = platform.data;
  const makeYc = ycFactory || createYc;
  const today = () => new Date(now()).toISOString().slice(0, 10);

  function ensureYc(tenant, user) {
    let e = ycs.get(tenant.id); if (e) return e;
    const tenv = { OPENAI_API_KEY: env.OPENAI_API_KEY, OPENAI_MODEL: env.OPENAI_MODEL, OPENAI_IMAGE_MODEL: env.OPENAI_IMAGE_MODEL, AI_GLOBAL_DAILY_LIMIT: '0', AI_DAILY_LIMIT: '10' };
    const ownKey = () => (tenant.settings.aiKeyEnc ? platform.decrypt(tenant.settings.aiKeyEnc) : '');
    const aiFetch = async (url, init) => {
      if (!ownKey()) { const u = D.settings; const a = (D.aiUsage = D.aiUsage || { day: '', count: 0 }); if (a.day !== today()) { a.day = today(); a.count = 0; } if (u.platformAiDaily > 0 && a.count >= u.platformAiDaily) return { ok: false, status: 429, json: async () => ({ error: { message: 'platform budget' } }) }; a.count++; platform.store.save(); }
      return (fetchImpl || globalThis.fetch)(url, init);
    };
    const sound = { _db: soundSystem && soundSystem._db, handle: (ctx) => soundSystem.handle({ ...ctx, isOwner: false }) };
    const yc = makeYc({ chatProvider: providers ? (req) => providers.chat(req, { tenantKey: ownKey() }) : undefined, now, rootDir: path.join(root, 'tenants', tenant.id), tenant: true, disabledCommands: PLATFORM_ONLY, settings: { ownerNumber: '0', ownerEmail: '' }, env: tenv, fetchImpl: aiFetch, logger: log, soundSystem: sound, isAdminFn,
      notify: async (jid, text) => { const s = socks.get(tenant.id); if (!s) return false; try { await s.sendMessage(jid, { text }); return true; } catch (_) { return false; } },
      getPersona: () => `${PERSONA[tenant.settings.ai.personality] || ''} ${STYLE[tenant.settings.ai.style] || ''}`.trim() });
    // canonical names: aliases that share one function resolve to the first registered name
    const canon = {}; const seen = new Map(); for (const [k, v] of Object.entries(yc.registry)) { if (!seen.has(v.fn)) seen.set(v.fn, k); canon[k] = seen.get(v.fn); }
    for (const k of Object.keys(yc.aiCommands)) canon[k] = k === 'chat' ? 'ai' : k;
    e = { yc, tenv, canon, ownKey }; ycs.set(tenant.id, e); return e;
  }
  const canonical = (e, name) => SPECIAL_CANON[name] || (e.canon[name] ? SPECIAL_CANON[e.canon[name]] || e.canon[name] : name);

  function gate(tenant, eff, name, { isOwner }) {
    if (name === 'bot') return isOwner ? { ok: true } : { ok: false, reason: 'owner' };
    const c = cmdByName[name]; if (!c) return PLATFORM_ONLY.includes(name) ? { ok: false, reason: 'platform', silent: true } : { ok: false, reason: 'unknown', silent: true };
    const mod = modById[c.module]; const st = tenant.modules[c.module];
    if (!eff.owner && (!platform.moduleAllowed(eff, c.module) || !planAllows(eff.planId, c.minPlan))) return { ok: false, reason: 'plan', need: c.minPlan === 'free' ? mod.minPlan : c.minPlan };
    if (!mod.locked && (!st || !st.installed || !st.enabled)) return { ok: false, reason: 'module', mod };
    if ((c.module === 'ai' || c.module === 'ai_image') && tenant.settings.ai.enabled === false) return { ok: false, reason: 'ai' };
    if (tenant.commands[name] === false) return { ok: false, reason: 'off' };
    if (c.ownerOnly && !isOwner) return { ok: false, reason: 'owner' };
    return { ok: true, cmd: c };
  }
  function throttledReply(sock, chatId, key, text, ms = 120000) { const k = `${chatId}|${key}`; if (now() - (notices.get(k) || 0) < ms) return; notices.set(k, now()); if (notices.size > 5000) notices.clear(); return sock.sendMessage(chatId, { text }).catch(() => {}); }
  function syncFeatures(tenant, yc) {
    const on = {}; for (const m of MODULES) { const st = tenant.modules[m.id]; const live = !!(st && st.installed && st.enabled); for (const f of [m.feature, ...(m.alsoFeatures || [])].filter(Boolean)) on[f] = on[f] || live; }
    for (const [f, v] of Object.entries(on)) yc.features.set('global', null, f, v);
  }

  async function process(tenantId, sock, upsert) {
    const tenant = D.tenants[tenantId]; const user = tenant && D.users[tenant.userId]; if (!tenant || !user || user.status === 'suspended') return { skipped: 'no-account' };
    socks.set(tenantId, sock); const m = upsert.messages && upsert.messages[0]; if (upsert.type !== 'notify' || !m || !m.message) return { skipped: 'ignored' };
    const chatId = m.key.remoteJid; if (!chatId || chatId.endsWith('@broadcast') || chatId === 'status@broadcast') return { skipped: 'broadcast' };
    const isGroup = chatId.endsWith('@g.us'); const myNum = digits(sock.user && sock.user.id);
    const senderId = m.key.fromMe ? `${myNum}@s.whatsapp.net` : (isGroup ? (m.key.participant || m.participant) : chatId); if (!senderId) return { skipped: 'no-sender' };
    const isOwner = !!m.key.fromMe || digits(senderId) === myNum; const text = extractText(m); const eff = platform.effective(user); const prefix = tenant.settings.prefix || '$';
    const isCmd = text.startsWith(prefix) && text.length > prefix.length && /\S/.test(text[prefix.length]);
    const canonText = isCmd ? `$${text.slice(prefix.length)}` : text;
    const nameRaw = isCmd ? canonText.slice(1).trim().split(/\s+/)[0].toLowerCase() : '';
    const st = tenant.stats; const day = today(); if (!m.key.fromMe) { st.messages++; st.days[day] = st.days[day] || { messages: 0, commands: 0 }; st.days[day].messages++; const ks = Object.keys(st.days).sort(); while (ks.length > 14) delete st.days[ks.shift()]; }

    if (!tenant.settings.botOn) { if (!(isOwner && isCmd && nameRaw === 'bot')) return { skipped: 'bot-off' }; }
    if (D.settings.maintenance && !isOwner) { if (isCmd) throttledReply(sock, chatId, 'maint', '🛠️ The platform is in maintenance. Back soon!'); return { skipped: 'maintenance' }; }
    if (isGroup && !tenant.groups.includes(chatId)) { const max = platform.limit(eff, 'maxGroups'); if (tenant.groups.length >= max) { if (isCmd) throttledReply(sock, chatId, 'groups', `🔒 This bot reached its group limit (${max}) on the ${eff.plan.name} plan.`, 600000); return { skipped: 'group-limit' }; } tenant.groups.push(chatId); }
    const e = ensureYc(tenant, user); const { yc, tenv } = e;
    tenv.AI_DAILY_LIMIT = String(e.ownKey() ? 1000 : platform.limit(eff, 'aiPerDay')); tenv.OPENAI_API_KEY = e.ownKey() || env.OPENAI_API_KEY; syncFeatures(tenant, yc);
    const ctx = { sock, message: m, chatId, senderId, isGroup, text: canonText, rawText: canonText, isOwner, getIsAdmin: async () => { try { return !!(await isAdminFn(sock, chatId, senderId)).isSenderAdmin; } catch (_) { return false; } } };

    if (isCmd) {
      if (nameRaw === 'bot' && isOwner) { const v = canonText.split(/\s+/)[1] && canonText.split(/\s+/)[1].toLowerCase(); if (v === 'on' || v === 'off') { tenant.settings.botOn = v === 'on'; platform.store.save(); platform.activity(user.id, `Bot turned ${v.toUpperCase()} from WhatsApp`); await sock.sendMessage(chatId, { text: `🤖 Bot is now ${v.toUpperCase()}.` }); return { handled: 'bot' }; } return sock.sendMessage(chatId, { text: 'Use $bot on or $bot off' }).then(() => ({ handled: 'bot' })); }
      const name = canonical(e, nameRaw);
      // custom commands (Pro): replies with the saved text
      if (tenant.custom[nameRaw] !== undefined) { const g = gate(tenant, eff, 'cmdlist', { isOwner }); if (g.ok) { await sock.sendMessage(chatId, { text: tenant.custom[nameRaw] }, { quoted: m }); count(tenant, nameRaw, user, isGroup, day); return { handled: 'custom' }; } }
      if (name === 'welcome' && /^\$welcome\s+test\b/i.test(canonText) && isGroup) { const g0 = gate(tenant, eff, 'welcome', { isOwner }); if (!g0.ok) return deny(sock, chatId, g0, 'welcome', tenant, eff); const ok = await sendCard(tenant, e, sock, chatId, [senderId], 'welcome'); count(tenant, 'welcome', user, isGroup, day); return { handled: ok ? 'welcome-test' : false }; }
      if (['addcmd', 'delcmd', 'cmdlist'].includes(name)) { const g = gate(tenant, eff, name, { isOwner }); if (!g.ok) return deny(sock, chatId, g, name, tenant, eff); count(tenant, name, user, isGroup, day); return custom(sock, m, chatId, tenant, eff, name, canonText, isOwner); }
      const g = gate(tenant, eff, name, { isOwner }); if (!g.ok) { if (g.silent) return { skipped: g.reason }; return deny(sock, chatId, g, name, tenant, eff); }
      const handled = await yc.handle(ctx); if (handled) count(tenant, name, user, isGroup, day); return { handled: handled ? name : false };
    }
    // ordinary message: games answers / settings panel replies, XP and moderation guards
    if (text.startsWith('$')) return { skipped: 'foreign-prefix' };   // never let the internal $ syntax bypass the user's own prefix and the gate
    if (!m.key.fromMe) { if (await yc.guard(ctx)) return { handled: 'guard' }; }
    const modOn = (id) => { const s = tenant.modules[id]; return !!(s && s.installed && s.enabled); };
    if (modOn('games') || modOn('core')) { const h = await yc.handle(ctx); if (h) return { handled: 'plain' }; }
    if (modOn('profiles') && !m.key.fromMe) await yc.onMessage({ ...ctx, text });
    return { handled: false };
  }
  function count(tenant, name, user, isGroup, day) { const st = tenant.stats; st.commands++; st.byCommand[name] = (st.byCommand[name] || 0) + 1; if (st.days[day]) st.days[day].commands++; tenant.recent = tenant.recent || []; tenant.recent.push({ t: now(), cmd: name, where: isGroup ? 'group' : 'private' }); while (tenant.recent.length > 20) tenant.recent.shift(); platform.store.save(); }
  function deny(sock, chatId, g, name, tenant, eff) {
    const msg = g.reason === 'plan' ? `🔒 $${name} needs the ${String(g.need || 'Pro').replace(/^./, (x) => x.toUpperCase())} plan or higher.` : g.reason === 'owner' ? '🔒 Only the bot owner can use that.' : g.reason === 'ai' ? '🤖 AI is turned off for this bot.' : g.reason === 'module' ? `⏸️ $${name} is not installed or is turned off for this bot.` : `⏸️ $${name} is turned off.`;
    throttledReply(sock, chatId, `${name}|${g.reason}`, msg); return { denied: g.reason };
  }
  async function custom(sock, m, chatId, tenant, eff, name, text, isOwner) {
    const send = (t) => sock.sendMessage(chatId, { text: t }, { quoted: m }).then(() => ({ handled: name }));
    if (name === 'cmdlist') return send(Object.keys(tenant.custom).length ? `✨ Custom commands:\n${Object.keys(tenant.custom).map((k) => `• ${tenant.settings.prefix}${k}`).join('\n')}` : 'No custom commands yet.');
    if (!isOwner) return send('🔒 Only the bot owner can change custom commands.');
    if (name === 'delcmd') { const k = text.split(/\s+/)[1] && text.split(/\s+/)[1].toLowerCase(); if (k && tenant.custom[k] !== undefined) { delete tenant.custom[k]; platform.store.save(); return send(`🗑️ Deleted ${k}.`); } return send('Use $delcmd <name>'); }
    const mm = text.replace(/^\$addcmd\s*/i, '').match(/^([a-z0-9]{2,20})\s*\|\s*([\s\S]{1,500})$/i);
    if (!mm) return send('Use $addcmd name | reply text'); const k = mm[1].toLowerCase(); if (cmdByName[k] || SPECIAL_CANON[k]) return send('That name is already a built-in command.');
    if (tenant.custom[k] === undefined && Object.keys(tenant.custom).length >= platform.limit(eff, 'maxCustomCommands')) return send(`🔒 Your plan allows ${platform.limit(eff, 'maxCustomCommands')} custom commands.`);
    tenant.custom[k] = mm[2].trim(); platform.store.save(); return send(`✅ Created ${tenant.settings.prefix}${k}`);
  }
  /** Sends one welcome/goodbye card for everyone in `jids`. Photo: the newcomer's profile picture, or your own image, or none. */
  async function sendCard(tenant, e, sock, chatId, jids, kind) {
    const st = tenant.settings; const cfg = ((e.yc.stores.misc.data.welcome || {})[chatId]) || {}; let group = 'the group', count = 0;
    try { const m = await sock.groupMetadata(chatId); group = m.subject || group; count = (m.participants || []).length; } catch (_) {}
    const tpl = cfg[`${kind}Text`] || st[`${kind}Text`] || (kind === 'welcome' ? W.DEFAULT_WELCOME : W.DEFAULT_GOODBYE);
    const text = W.render(tpl, { names: jids.map((j) => `@${digits(j)}`), group, count, bot: st.botName || 'Bot', prefix: st.prefix || '$', links: st.welcomeLinks, now: new Date(now()) });
    let image = null; const mode = st.welcomeImageMode || 'member';
    if (kind === 'welcome' && mode !== 'none') {
      if (mode === 'custom' && st.welcomeImage) { const m = /^data:image\/[\w+]+;base64,(.+)$/.exec(st.welcomeImage); if (m) image = Buffer.from(m[1], 'base64'); }
      if (!image && mode !== 'none') { for (const who of [jids[0], chatId]) { try { const url = await sock.profilePictureUrl(who, 'image'); if (url) { image = { url }; break; } } catch (_) { /* no photo: fine */ } } }
    }
    try { await sock.sendMessage(chatId, image ? { image, caption: text, mentions: jids } : { text, mentions: jids }); return true; }
    catch (err) { if (image) { try { await sock.sendMessage(chatId, { text, mentions: jids }); return true; } catch (_) {} } log.error(`[welcome ${tenant.id}] send failed: ${err && err.message}`); return false; }
  }
  async function groupUpdate(tenantId, sock, update) {
    const tenant = D.tenants[tenantId]; const user = tenant && D.users[tenant.userId]; if (!tenant || !user || user.status === 'suspended' || !tenant.settings.botOn) return;
    const mod = tenant.modules.welcome; if (!mod || !mod.installed || !mod.enabled) return; const kind = update.action === 'add' ? 'welcome' : update.action === 'remove' ? 'goodbye' : null; if (!kind) return;
    const e = ycs.get(tenantId) || ensureYc(tenant, user); const cfg = ((e.yc.stores.misc.data.welcome || {})[update.id]) || {}; const own = cfg[`${kind}On`];
    const on = own !== undefined ? !!own : (kind === 'welcome' ? tenant.settings.welcomeAll !== false : tenant.settings.goodbyeAll === true); if (!on) return;
    const jids = (update.participants || []).map((p) => (typeof p === 'string' ? p : p.id)).filter((j) => j && digits(j) !== digits(sock.user && sock.user.id));   // never greet the bot itself
    if (!jids.length) return;
    await sendCard(tenant, e, sock, update.id, jids.slice(0, 15), kind);
  }
  const evict = (tenantId) => { const e = ycs.get(tenantId); if (e) { try { e.yc.flush(); } catch (_) {} } ycs.delete(tenantId); socks.delete(tenantId); };
  const flushAll = () => { for (const e of ycs.values()) try { e.yc.flush(); } catch (_) {} };
  return { process, groupUpdate, sendCard, gate, ensureYc, evict, flushAll, extractText, _yc: ycs };
}
module.exports = { createRuntime, extractText };
