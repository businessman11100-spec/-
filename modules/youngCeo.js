'use strict';
/**
 * YOUNG CEO BOT feature router: settings panel (tap-a-number toggles), AI (OpenAI only), profiles/XP/economy,
 * games, fun & utilities, group world, premium codes, owner tools and the sound system. All commands use `$`.
 */
const path = require('path');
const { createStore } = require('./store');
const { createFeatures, FEATURES } = require('./features');
const { createAI } = require('./openaiService');
const { createEconomy } = require('./economy');
const { createGames } = require('./games');
const { createGames2 } = require('./games2');
const { createFun } = require('./fun');
const { createWorld } = require('./world');
const { createOwner } = require('./owner');
const { createGames3 } = require('./games3');
const { createUtils } = require('./utils');
const { createModeration } = require('./moderation');
const { createBilling, DEFAULT_PLANS } = require('./billing');
const { createPrivacy } = require('./privacy');
const { box, BRAND } = require('./ui');

const SOUND_PLAY = new Set(['sound', 'sfx', 'soundlist', 'sounds', 'soundsearch', 'randomsound']);
const SOUND_ALL = new Set([...SOUND_PLAY, 'addsound', 'importsound', 'delsound', 'editsound', 'setsound', 'soundcheck', 'resetsounds', 'soundstats']);
const AI_CMDS = { ai: 'chat', chat: 'chat', ask: 'ask', explain: 'explain', summarize: 'summarize', translate: 'translate', rewrite: 'rewrite', grammar: 'grammar', code: 'code', ideas: 'ideas', story: 'story', poem: 'poem', math: 'math', homework: 'homework', quizmaker: 'quizmaker', define: 'define' };

function create(opts = {}) {
  const root = opts.rootDir || path.resolve(__dirname, '..');
  const now = opts.now || Date.now, rng = opts.rng || Math.random, base = opts.logger || console;
  const errors = [];
  const log = { log: (...a) => base.log(...a), warn: (...a) => base.warn(...a), error: (...a) => { errors.push(`${new Date(now()).toISOString().slice(11, 19)} ${a.map((x) => (x && x.message) || x).join(' ')}`); if (errors.length > 40) errors.shift(); base.error(...a); } };
  const f = (n) => path.join(root, 'data', n);
  const featStore = createStore(f('features.json'), { global: {}, groups: {} });
  const userStore = createStore(f('users.json'), { users: {} });
  const aiStore = createStore(f('aiUsage.json'), { usage: { day: '', users: {} } });
  const worldStore = createStore(f('world.json'), { groups: {}, premium: { users: {}, codes: {} } });
  const miscStore = createStore(f('misc.json'), { reminders: [], banned: [], maintenance: false, announce: {}, lastBackup: 0, flood: {}, warns: {}, antilink: {}, welcome: {} });
  const appStore = createStore(f('app.json'), { users: {}, payments: {}, otps: {}, links: {}, jids: {} });
  const env = opts.env || process.env;

  let world;
  const features = createFeatures(featStore);
  const economy = createEconomy({ store: userStore, now, rng, isPremium: (j) => world && world.isPremium(j) });
  const games = createGames({ economy, rng, now, timeoutMs: opts.gameTimeoutMs, onWin: (c) => world && world.track(c.chatId, c.senderId, 'wins') });
  const games2 = createGames2({ economy, games, rng, now, onWin: (c) => world && world.track(c.chatId, c.senderId, 'wins') });
  const games3 = createGames3({ economy, games, rng, now, onWin: (c) => world && world.track(c.chatId, c.senderId, 'wins') });
  const utils = createUtils({ fetchImpl: opts.fetchImpl, now, log });
  const fun = createFun({ store: miscStore, economy, rng, now, log });
  world = createWorld({ store: worldStore, economy, now });
  const moderation = createModeration({ store: miscStore, world, economy, root, now, log, isAdminFn: opts.isAdminFn || ((...a) => require('../lib/isAdmin')(...a)), tenant: !!opts.tenant });
  const ai = createAI({ store: { data: aiStore.data, save: aiStore.save }, env, fetchImpl: opts.fetchImpl, now, log, chatProvider: opts.chatProvider });
  const sound = opts.soundSystem || require('./soundSystem');
  const settings = opts.settings || require('../settings');
  const ownerJid = `${settings.ownerNumber}@s.whatsapp.net`;
  const defaultNotify = async (jid, text) => { const sk = global.waSock; if (!sk || !(global.botState && global.botState.connected)) return false; try { await sk.sendMessage(jid, { text }); return true; } catch (e) { log.error('[notify] failed:', e.message); return false; } };
  let plans = DEFAULT_PLANS; try { if (env.PLANS_JSON) plans = JSON.parse(env.PLANS_JSON); } catch (e) { log.error('[billing] PLANS_JSON invalid, using defaults'); }
  const billing = createBilling({ store: appStore, world, notify: opts.notify || defaultNotify, ownerEmail: settings.ownerEmail, ownerJid, plans, now, log });
  const privacy = createPrivacy({ userStore, worldStore, miscStore, economy, ai });
  const stores = { users: userStore, features: featStore, ai: aiStore, world: worldStore, misc: miscStore, app: appStore };
  const owner = createOwner({ root, stores, misc: miscStore, features, economy, world, soundSystem: sound, aiHasKey: () => !!env.OPENAI_API_KEY, now, log, errors, exit: opts.exit, delayMs: opts.broadcastDelayMs });

  // ---- command registry: name -> { fn, feature, owner, groupOnly } ----
  const reg = Object.create(null);
  const add = (map, aliases, meta) => { for (const k of Object.keys(map)) if (typeof map[k] === 'function') reg[k] = { fn: map[k], ...meta }; for (const [al, t] of Object.entries(aliases || {})) if (reg[t]) reg[al] = reg[t]; };
  add(economy.cmds, economy.aliases, { feature: 'economy' });
  add(games.cmds, games.aliases, { feature: 'games' });
  const g2 = { ...games2.cmds }; delete g2.cancelgame2; add(g2, games2.aliases, { feature: 'games' });
  add(games3.cmds, games3.aliases, { feature: 'games' });
  add(fun.cmds, fun.aliases, { feature: 'fun' });
  add(utils.cmds, utils.aliases, { feature: 'fun' });
  add(moderation.cmds, moderation.aliases, { feature: null });
  add(world.cmds, world.aliases, { feature: 'world' });
  add(world.pcmds, {}, { feature: null }); delete reg.gencode; reg.gencode = { fn: world.pcmds.gencode, owner: true };
  add(owner.cmds, owner.aliases, { feature: null, owner: true });
  reg.announcements = { fn: owner.announcements, feature: null };
  const tenantCanon = new Set(['kick', 'promote', 'demote', 'closegroup', 'opengroup', 'tagall', 'hidetag', 'warn', 'warnings', 'antilink', 'welcome', 'goodbye']);
  if (opts.tenant) { for (const k of tenantCanon) reg[k] = { fn: moderation.cmds[k], feature: null }; reg.resetwarn = { fn: moderation.cmds.resetwarn, feature: null }; reg.setwelcome = reg.welcome; reg.setgoodbye = reg.goodbye; reg.stopgame2 = undefined; delete reg.stopgame2; }
  const eraseAsk = new Map();
  reg.privacy = { feature: null, fn: async (c) => c.reply(box('🔒 PRIVACY', privacy.POLICY)) };
  reg.mydata = { feature: null, fn: async (c) => c.reply(box('🗂️ YOUR DATA', privacy.fmt(c.senderId))) };
  reg.deleteaccount = { feature: null, fn: async (c, a) => {
    const t = eraseAsk.get(c.senderId); if (String(a).trim().toLowerCase() === 'confirm' && t && now() - t < 60000) { eraseAsk.delete(c.senderId); const r = privacy.eraseFor(c.senderId); return c.reply(box('🗑️ ACCOUNT ERASED', [r.had ? 'Your profile, coins, XP, items and reminders were deleted.' : 'Nothing was stored for you.', 'Premium status and payment records are kept for accounting.'])); }
    eraseAsk.set(c.senderId, now()); return c.reply(box('⚠️ DELETE MY DATA', ['This permanently deletes your profile, coins,', 'XP, items, guild/class and reminders.', 'It cannot be undone.', '', 'Confirm within 60s: $deleteaccount confirm'])); } };
  const fmt = (p) => `${p.ref} • ${p.planName} • ₦${p.amount.toLocaleString('en-US')} • ${p.senderName || p.email}`;
  reg.payments = { owner: true, fn: async (c) => c.reply(box('💰 PENDING PAYMENTS', billing.list('pending').slice(0, 10).map(fmt).concat(billing.list('pending').length ? ['', '$approve <ref>  /  $reject <ref>'] : ['None pending 🎉']))) };
  reg.approve = { owner: true, fn: async (c, a) => { try { const r = billing.approve(String(a).trim(), 'whatsapp-owner'); return c.reply(box('💎 PAYMENT', [r.already ? `Already ${r.payment.status}.` : `✅ Approved ${r.payment.ref} — premium until ${new Date(r.until).toDateString()}`])); } catch (e) { return c.reply(box('💎 PAYMENT', [e.message])); } } };
  reg.reject = { owner: true, fn: async (c, a) => { try { const r = billing.reject(String(a).trim(), 'whatsapp-owner'); return c.reply(box('💎 PAYMENT', [r.already ? `Already ${r.payment.status}.` : `❌ Rejected ${r.payment.ref}`])); } catch (e) { return c.reply(box('💎 PAYMENT', [e.message])); } } };
  reg.grant = { owner: true, fn: async (c, a) => { const [who, d] = String(a).trim().split(/\s+/); const days = parseInt(d, 10); if (!who || !(days >= 1 && days <= 3650)) return c.reply(box('💎 GRANT', ['Use $grant <email or phone> <days>'])); const jid = billing.phoneToJid(who); const email = who.includes('@') ? who : null; if (email) billing.grantDays(email, days, null); if (jid) world.grantPremium(jid, Math.max(world._data().premium.users[jid] || 0, now()) + days * 86400000); if (!email && !jid) return c.reply(box('💎 GRANT', ['Not a valid email or phone number.'])); return c.reply(box('💎 GRANT', [`✅ ${days} day(s) of premium granted to ${who}`])); } };
  reg.ownerpanel = { owner: true, fn: async (c) => c.reply(box('👑 OWNER PANEL', ['Open the YOUNG CEO app and sign in with', 'your owner e-mail for the full dashboard:', 'settings, payments, users, pairing code.', '', 'Quick commands: $payments $approve $reject', '$grant $backup $maintenance $botstats'])) };
  for (const k of (opts.disabledCommands || [])) delete reg[k];
  const BETS = new Set([games.cmds.coinflip, games.cmds.dice, games.cmds.slots, games.cmds.rps]);

  const panels = new Map(), notice = new Map(), lastCmd = new Map();
  const mi = (ctx) => (ctx.message && ctx.message.message && ctx.message.message.extendedTextMessage && ctx.message.message.extendedTextMessage.contextInfo) || null;
  const quotedText = (m) => { const q = m && m.message && m.message.extendedTextMessage && m.message.extendedTextMessage.contextInfo && m.message.extendedTextMessage.contextInfo.quotedMessage; return q ? (q.conversation || (q.extendedTextMessage && q.extendedTextMessage.text) || '') : ''; };
  function makeCtx(ctx) {
    const ci = mi(ctx); const mentions = (ci && ci.mentionedJid) || [];
    const reply = async (text) => { try { await ctx.sock.sendMessage(ctx.chatId, { text }, { quoted: ctx.message }); } catch (e) { log.error('[YOUNG CEO] reply failed:', e.message); } };
    return { ...ctx, pushName: ctx.message && ctx.message.pushName, mentions, target: mentions[0] || (ci && ci.participant) || null, reply };
  }
  async function notify(c, key, lines) { const k = `${c.chatId}|${key}`; if (now() - (notice.get(k) || 0) < 60000) return; notice.set(k, now()); if (notice.size > 3000) notice.clear(); await c.reply(box(lines[0], lines.slice(1))); }
  const featureOff = (c, id) => { const fe = FEATURES.find((x) => x.id === id); return notify(c, id, ['🔒 FEATURE OFF', `${fe.label} is turned off${features.isEnabled(id, c.chatId) ? '' : ' here'}.`, 'An admin/owner can enable it with $settings.']); };

  // ---- schedulers (reminders + periodic backup), started lazily once a socket is known ----
  let started = false, lastSock = null;
  function startSchedulers(sock) {
    lastSock = sock; if (started || opts.noSchedulers) return; started = true;
    const t1 = setInterval(() => fun.tick(lastSock).catch((e) => log.error('[YOUNG CEO] reminder tick:', e.message)), 15000);
    const t2 = setInterval(() => { if (!opts.tenant) owner.autoBackup(); }, 30 * 60000); if (!opts.tenant) owner.autoBackup();
    [t1, t2].forEach((t) => t.unref && t.unref());
  }

  async function settingsCmd(c, args) {
    let scope = 'group';
    if (args.trim() === 'global' || !c.isGroup) { if (!c.isOwner) return c.reply(box('🔒 OWNER ONLY', ['Global settings are for the bot owner.'])); scope = 'global'; }
    else if (!c.isOwner) { let ok = false; try { ok = !!(c.getIsAdmin && await c.getIsAdmin()); } catch (_) {} if (!ok) return c.reply(box('🔒 ADMINS ONLY', ['Only group admins can change settings.'])); }
    panels.set(`${c.chatId}|${c.senderId}`, { scope, expires: now() + 60000 }); if (panels.size > 500) panels.clear();
    return c.reply(features.panel(scope, c.chatId));
  }
  function panelPlain(c) {
    const k = `${c.chatId}|${c.senderId}`; const p = panels.get(k); if (!p) return false;
    if (now() > p.expires) { panels.delete(k); return false; }
    if (!/^\d{1,2}$/.test(c.text.trim())) return false;
    const fe = features.toggleIndex(p.scope, c.chatId, parseInt(c.text, 10)); if (!fe) return false;
    p.expires = now() + 60000; c.reply(`${features.own(p.scope, c.chatId, fe.id) ? '✅ ON' : '❌ OFF'} — ${fe.label}\n\n${features.panel(p.scope, c.chatId)}`); return true;
  }
  async function menuCmd(c, args) {
    const on = (id) => (features.isEnabled(id, c.chatId) ? '✅' : '❌');
    const pages = [
      [`${on('ai')} 🤖 AI: $ai $ask $explain $summarize $translate`, '      $rewrite $grammar $code $ideas $story $poem', '      $math $homework $quizmaker $define $imagine $clearchat',
        `${on('economy')} 💰 $profile $rank $balance $daily $weekly $work`, '      $beg $crime $deposit $withdraw $transfer', '      $shop $buy $inventory $use $crate $opencrate', '      $richlist $leaderboard $setbio',
        `${on('games')} 🎮 $games — coinflip dice slots rps numberguess`, '      mathquiz scramble riddle trivia guesscapital', '      emojiquiz wordle hm connect4 duel minesweeper 2048', '', 'More: $menu 2'],
      [`${on('fun')} 🎭 $fact $joke $quote $motivation $compliment`, '      $pickup $fortune $truth $dare $roast $ship', '      $neverhaveiever $mostlikely $question $rate $choose',
        '      $random $time $calc $unit $remind $timer $qr', '      $weather $currency $wikipedia $shortlink $stopwatch',
        `${on('world')} 🌍 $world $classes $chooseclass $missions $complete`, '      $guild $guildrank $worldleaderboard',
        `${on('sounds')} 🔊 $sound $soundlist $randomsound $soundsearch`, '💎 $plans $premium $redeem   📢 $announcements on|off', '', '⚙️ $settings — tap-a-number on/off panel', 'Group tools: $menu 3'],
      ['👮 GROUP (admins): $kick $ban $unban $promote $demote', '      $warn $warnings $resetwarn $mute $unmute', '      $closegroup $opengroup $lock $unlock $delete', '      $antilink $antibadword $antitag $antibot $antiflood', '      $welcome $goodbye $setwelcome $setgoodbye', '      $tagall $tagnotadmin $hidetag $poll', '      $groupinfo $groupstats $members $admins', '      $setgname $setgdesc $setgpp $resetlink',
        '🎨 MEDIA: $sticker $simage $toimage $take $tts $attp', '      $blur $removebg $remini $emojimix $meme $ss', '🎮 CLASSIC: $tictactoe $trivia $wordchain $storychain $bingo', '🔒 PRIVACY: $privacy $mydata $deleteaccount', '👑 OWNER: $mode $sudo $backup $maintenance $broadcast', '      $ownerpanel → open the app dashboard',
        '', 'Full legacy list: $allcommands']];
    const i = Math.min(pages.length, Math.max(1, parseInt(args, 10) || 1)); return c.reply(box(`${BRAND} ${i}/${pages.length}`, pages[i - 1]));
  }
  async function aiCmd(c, kind, cmd, args) {
    if (cmd === 'clearchat') { ai.clear(c.senderId); return c.reply(box('🤖 AI', ['Your chat memory was cleared.'])); }
    let input = args.trim(), extra;
    if (kind === 'translate') { const m = input.match(/^(\S+)\s+([\s\S]+)$/); if (m) { extra = m[1]; input = m[2]; } else { const q = quotedText(c.message); if (input && q) { extra = input; input = q; } else if (input) extra = 'English'; } }
    else if (!input) input = quotedText(c.message);
    if (kind === 'translate' && !extra && !input) return c.reply(box('🌐 TRANSLATE', ['Use $translate <language> <text>', 'or reply to a message with $translate <language>']));
    const r = await ai.run(kind, { userId: c.senderId, isOwner: c.isOwner, input, extra, premium: world.isPremium(c.senderId), persona: opts.getPersona ? opts.getPersona() : '' });
    return c.reply(r.error ? r.error : r.text);
  }
  async function imagine(c, args) {
    const r = await ai.image(args, { userId: c.senderId, isOwner: c.isOwner, premium: world.isPremium(c.senderId) }); if (r.error) return c.reply(r.error);
    try { await c.sock.sendMessage(c.chatId, { image: r.buffer, caption: '🎨 Generated by YOUNG CEO BOT' }, { quoted: c.message }); } catch (e) { log.error('[YOUNG CEO] image send failed:', e.message); await c.reply('⚠️ Could not send the image.'); }
  }

  /** Main entry. Returns true when the message was consumed. */
  async function handle(raw) {
    const text = String(raw.text || '');
    if (!text || text.startsWith('.')) return false;
    startSchedulers(raw.sock);
    const c = makeCtx(raw);
    try {
      if (raw.isGroup && await moderation.guard(raw)) return true;
      if (miscStore.data.banned.includes(c.senderId) && !c.isOwner) return text.startsWith('$');
      if (!text.startsWith('$')) {
        if (panelPlain(c)) return true;
        if (features.isEnabled('games', c.chatId)) return (await games.onPlain(c)) || (await games2.onPlain(c)) || (await games3.onPlain(c));
        return false;
      }
      const m = text.slice(1).trim().match(/^(\S+)\s*([\s\S]*)$/); if (!m) return false;
      const cmd = m[1].toLowerCase(), args = m[2] || '';
      const isSound = SOUND_ALL.has(cmd), isAi = !!AI_CMDS[cmd] || cmd === 'clearchat' || cmd === 'imagine';
      const r = reg[cmd], special = ['settings', 'panel', 'menu', 'help', 'cancelgame', 'stopgame'].includes(cmd);
      if (!isSound && !isAi && !r && !special) return false;
      if (miscStore.data.maintenance && !c.isOwner) { await notify(c, 'maint', ['🛠️ MAINTENANCE', 'The bot is being updated. Back soon!']); return true; }
      if (isSound) {
        if (SOUND_PLAY.has(cmd) && !features.isEnabled('sounds', c.chatId) && args.trim() !== 'on' && args.trim() !== 'off') { await featureOff(c, 'sounds'); return true; }
        return await sound.handle(raw);
      }
      if (now() - (lastCmd.get(c.senderId) || 0) < 1200) return true;       // flood guard
      lastCmd.set(c.senderId, now()); if (lastCmd.size > 5000) lastCmd.clear();
      if (cmd === 'settings' || cmd === 'panel') { await settingsCmd(c, args); return true; }
      if (cmd === 'menu' || cmd === 'help') { await menuCmd(c, args); return true; }
      if (isAi) { if (!features.isEnabled('ai', c.chatId)) { await featureOff(c, 'ai'); return true; } if (cmd === 'imagine') await imagine(c, args); else await aiCmd(c, AI_CMDS[cmd], cmd, args); return true; }
      if (cmd === 'cancelgame' || cmd === 'stopgame') {
        if (!features.isEnabled('games', c.chatId)) { await featureOff(c, 'games'); return true; }
        if ((await games2.cancel(c)) || games3.cancel(c)) { await c.reply(box('🎮 GAME', ['Game cancelled.'])); return true; }
        await games.cmds.cancelgame(c); return true;
      }
      if (r.owner && !c.isOwner) { await c.reply(box('🔒 OWNER ONLY', ['This command is only for the bot owner.'])); return true; }
      if (r.feature && !features.isEnabled(r.feature, c.chatId)) { await featureOff(c, r.feature); return true; }
      if (BETS.has(r.fn) && /\d/.test(args) && !features.isEnabled('economy', c.chatId)) { await featureOff(c, 'economy'); return true; }
      await r.fn(c, args); return true;
    } catch (e) {
      log.error('[YOUNG CEO] command failed:', (e && e.stack) || e);
      try { await c.reply(box('⚠️ ERROR', ['Something went wrong. Please try again.'])); } catch (_) {}
      return true;
    }
  }

  /** Call for every incoming message: XP (anti-spam), group-world tracking, level-up announcements. */
  async function onMessage(raw) {
    try {
      if (raw.message.key.fromMe) return;
      const id = String(raw.message.key.id || ''); if (id.startsWith('BAE5') || id.startsWith('3EB0')) return;      // bot-generated
      const text = String(raw.text || ''); if (text.startsWith('$') || text.startsWith('.')) return;
      startSchedulers(raw.sock);
      if (raw.isGroup && features.isEnabled('world', raw.chatId)) world.track(raw.chatId, raw.senderId, 'messages');
      if (!features.isEnabled('xp', raw.chatId)) return;
      const before = economy.get(raw.senderId).xp; const r = economy.chatXp(raw.senderId, raw.message.pushName, text);
      if (raw.isGroup && features.isEnabled('world', raw.chatId)) world.addXp(raw.chatId, raw.senderId, economy.get(raw.senderId).xp - before);
      if (r.leveled && features.isEnabled('levelup', raw.chatId)) await raw.sock.sendMessage(raw.chatId, { text: box('🎉 LEVEL UP', [`${economy.label(raw.senderId)} reached Lv ${r.level}`, `🏆 ${r.rank}`]) }, { quoted: raw.message });
    } catch (e) { log.error('[YOUNG CEO] xp error:', e.message); }
  }

  const flush = () => Object.values(stores).forEach((s) => s.flush());
  return { handle, onMessage, flush, registry: reg, aiCommands: AI_CMDS, guard: moderation.guard, features, economy, games, games2, games3, utils, moderation, billing, appStore, privacy, notify: opts.notify || defaultNotify, ownerJid, settings, fun, world, owner, ai, sound, stores, errors };
}
module.exports = { create };
