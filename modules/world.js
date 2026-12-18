'use strict';
const crypto = require('crypto');
const { box, num, dur } = require('./ui');
const CLASSES = { warrior: { e: '⚔️', d: '+10% coins from missions' }, mage: { e: '🔮', d: '+10% XP from missions' }, rogue: { e: '🗡️', d: '+5% coins and XP from missions' }, healer: { e: '💚', d: '+5% coins, +5% XP, tiny bonus to guild XP' } };
const MISSIONS = [{ kind: 'messages', target: 50, text: 'Send 50 chat messages as a group', coins: 150, xp: 50 }, { kind: 'wins', target: 3, text: 'Win 3 game rounds as a group', coins: 200, xp: 60 }, { kind: 'messages', target: 100, text: 'Send 100 chat messages as a group', coins: 250, xp: 80 }];

function createWorld({ store, economy, now = Date.now }) {
  const D = () => store.data;
  const grp = (chatId) => { const g = D().groups[chatId] || (D().groups[chatId] = { guilds: {}, classes: {}, xp: 0, members: {}, mission: null }); return g; };
  const day = () => new Date(now()).toISOString().slice(0, 10);
  function mission(chatId) {
    const g = grp(chatId);
    if (!g.mission || g.mission.day !== day()) { const idx = parseInt(crypto.createHash('sha1').update(chatId + day()).digest('hex').slice(0, 6), 16) % MISSIONS.length; g.mission = { day: day(), idx, progress: 0, contributors: {}, claimed: {} }; store.save(); }
    return { m: g.mission, t: MISSIONS[g.mission.idx] };
  }
  const guildOf = (g, jid) => Object.values(g.guilds).find((x) => x.members.includes(jid));
  function track(chatId, jid, kind) {
    if (!chatId || !chatId.endsWith('@g.us')) return;
    const { m, t } = mission(chatId); if (t.kind !== kind) return;
    m.progress++; m.contributors[jid] = (m.contributors[jid] || 0) + 1; store.save();
  }
  function addXp(chatId, jid, n) {
    if (!chatId || !chatId.endsWith('@g.us')) return; const g = grp(chatId);
    g.xp += n; g.members[jid] = (g.members[jid] || 0) + n; const gu = guildOf(g, jid); if (gu) gu.xp += (g.classes[jid] && g.classes[jid].c === 'healer') ? n + 1 : n; store.save();
  }
  const groupOnly = (c) => { if (!c.isGroup) { c.reply(box('🌍 WORLD', ['This command works in groups only.'])); return true; } return false; };
  const cls = (g, jid) => (g.classes[jid] ? g.classes[jid].c : null);
  const cmds = {
    async classes(c) { return c.reply(box('🎓 CLASSES', [...Object.entries(CLASSES).map(([k, v]) => `${v.e} ${k} — ${v.d}`), '', 'Pick one: $chooseclass <name>', 'You can change class once every 7 days.'])); },
    async chooseclass(c, a) { if (groupOnly(c)) return; const k = String(a).trim().toLowerCase(); if (!CLASSES[k]) return cmds.classes(c);
      const g = grp(c.chatId); const cur = g.classes[c.senderId]; if (cur && now() - cur.at < 7 * 86400000) return c.reply(box('🎓 CLASS', [`You can change class in ${dur(cur.at + 7 * 86400000 - now())}.`]));
      g.classes[c.senderId] = { c: k, at: now() }; store.save(); return c.reply(box('🎓 CLASS', [`${CLASSES[k].e} You are now a ${k}.`])); },
    async world(c) { if (groupOnly(c)) return; const g = grp(c.chatId); const players = Object.keys(g.members).length; const top = Object.entries(g.members).sort((a, b) => b[1] - a[1])[0];
      const counts = {}; Object.values(g.classes).forEach((x) => { counts[x.c] = (counts[x.c] || 0) + 1; });
      return c.reply(box('🌍 GROUP WORLD', [`📈 World XP: ${num(g.xp)}`, `👥 Active players: ${players}`, `🏰 Guilds: ${Object.keys(g.guilds).length}`, `🎓 Classes: ${Object.entries(counts).map(([k, v]) => `${CLASSES[k].e}${v}`).join(' ') || '—'}`, ...(top ? [`👑 Top player: ${economy.label(top[0])}`] : []), '', 'See $missions • $guild • $worldleaderboard'])); },
    async missions(c) { if (groupOnly(c)) return; const { m, t } = mission(c.chatId); const done = m.progress >= t.target;
      return c.reply(box('🎯 DAILY MISSION', [t.text, `Progress: ${Math.min(m.progress, t.target)}/${t.target}`, `Reward: ${num(t.coins)} coins + ${t.xp} XP for each contributor`, done ? '✅ Complete! Contributors: send $complete' : 'Keep going!'])); },
    async complete(c) { if (groupOnly(c)) return; const g = grp(c.chatId); const { m, t } = mission(c.chatId);
      if (m.progress < t.target) return c.reply(box('🎯 MISSION', [`Not finished yet: ${m.progress}/${t.target}`]));
      if (!m.contributors[c.senderId]) return c.reply(box('🎯 MISSION', ['Only players who contributed can claim.']));
      if (m.claimed[c.senderId]) return c.reply(box('🎯 MISSION', ['You already claimed today\'s reward.']));
      m.claimed[c.senderId] = true; const k = cls(g, c.senderId); const coins = Math.floor(t.coins * (k === 'warrior' ? 1.1 : k === 'rogue' || k === 'healer' ? 1.05 : 1)); const xp = Math.floor(t.xp * (k === 'mage' ? 1.1 : k === 'rogue' || k === 'healer' ? 1.05 : 1));
      const u = economy.get(c.senderId, c.pushName); economy.addCoins(u, coins, 'mission'); const lv = economy.addXp(u, xp); store.save();
      return c.reply(box('🏆 MISSION REWARD', [`+${num(coins)} coins  +${xp} XP`, ...(lv.leveled ? [`🎉 Level up! Lv ${lv.level} ${lv.rank}`] : [])])); },
    async guild(c, a) {
      if (groupOnly(c)) return; const g = grp(c.chatId); const [sub, ...rest] = String(a).trim().split(/\s+/); const nm = rest.join(' ').trim(); const mine = guildOf(g, c.senderId); const key = nm.toLowerCase();
      if (sub === 'create') {
        if (mine) return c.reply(box('🏰 GUILD', ['Leave your current guild first.'])); if (!/^[a-z0-9 ]{3,16}$/i.test(nm)) return c.reply(box('🏰 GUILD', ['Name: 3-16 letters/numbers.'])); if (g.guilds[key]) return c.reply(box('🏰 GUILD', ['That name is taken.']));
        const u = economy.get(c.senderId, c.pushName); if (!economy.spend(u, 500, 'guild')) return c.reply(box('🏰 GUILD', ['Creating a guild costs 500 coins.']));
        g.guilds[key] = { name: nm, owner: c.senderId, members: [c.senderId], xp: 0 }; store.save(); return c.reply(box('🏰 GUILD CREATED', [`${nm} is born! Friends can $guild join ${nm}`]));
      }
      if (sub === 'join') { if (mine) return c.reply(box('🏰 GUILD', ['Leave your current guild first.'])); const t = g.guilds[key]; if (!t) return c.reply(box('🏰 GUILD', ['No guild with that name here.'])); if (t.members.length >= 20) return c.reply(box('🏰 GUILD', ['That guild is full (20).'])); t.members.push(c.senderId); store.save(); return c.reply(box('🏰 GUILD', [`You joined ${t.name}!`])); }
      if (sub === 'leave') { if (!mine) return c.reply(box('🏰 GUILD', ['You are not in a guild.'])); mine.members = mine.members.filter((x) => x !== c.senderId); const k = Object.keys(g.guilds).find((x) => g.guilds[x] === mine);
        if (!mine.members.length) delete g.guilds[k]; else if (mine.owner === c.senderId) mine.owner = mine.members[0]; store.save(); return c.reply(box('🏰 GUILD', [`You left ${mine.name}.`])); }
      if (sub === 'rank') return cmds.guildrank(c);
      if (!mine) return c.reply(box('🏰 GUILD', ['$guild create <name> (500 coins)', '$guild join <name>', '$guild leave', '$guild rank']));
      return c.reply(box('🏰 YOUR GUILD', [`${mine.name}`, `👑 Leader: ${economy.label(mine.owner)}`, `👥 Members: ${mine.members.length}/20`, `⭐ Guild XP: ${num(mine.xp)}`]));
    },
    async guildrank(c) { if (groupOnly(c)) return; const gs = Object.values(grp(c.chatId).guilds).sort((a, b) => b.xp - a.xp).slice(0, 10); return c.reply(box('🏰 GUILD RANKING', gs.length ? gs.map((x, i) => `${i + 1}. ${x.name} — ${num(x.xp)} XP (${x.members.length} members)`) : ['No guilds yet. $guild create <name>'])); },
    async worldleaderboard(c) { if (groupOnly(c)) return; const top = Object.entries(grp(c.chatId).members).sort((a, b) => b[1] - a[1]).slice(0, 10); return c.reply(box('🌍 WORLD LEADERBOARD', top.length ? top.map(([j, x], i) => `${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} ${economy.label(j)} — ${num(x)} XP`) : ['No activity yet.'])); },
  };
  cmds.guildcreate = (c, a) => cmds.guild(c, `create ${a}`); cmds.guildjoin = (c, a) => cmds.guild(c, `join ${a}`); cmds.guildleave = (c) => cmds.guild(c, 'leave');
  const aliases = { worldinfo: 'world', missioninfo: 'missions', dailychallenge: 'missions', worldevent: 'missions', halloffame: 'worldleaderboard' };

  // ---------- premium (owner-issued redeem codes; no payment processing) ----------
  const P = () => D().premium; const tries = new Map();
  const isPremium = (jid) => (P().users[jid] || 0) > now();
  const pcmds = {
    async plans(c) { return c.reply(box('💎 PLANS', ['FREE: all basic features, 20 AI requests/day', 'PREMIUM: 3× AI limit, +25% daily reward', '', 'Premium is activated with a redeem code', 'from the bot owner: $redeem <code>'])); },
    async premium(c) { const e = P().users[c.senderId]; return c.reply(box('💎 PREMIUM', [isPremium(c.senderId) ? `✅ Active — ${dur(e - now())} left` : '❌ Not active', 'See $plans • Redeem: $redeem <code>'])); },
    async subscribe(c) { return c.reply(box('💎 SUBSCRIBE', ['Online payments are not connected to this bot.', 'Ask the bot owner for a redeem code, then use', '$redeem <code>'])); },
    async redeem(c, a) {
      const code = String(a).trim().toUpperCase(); const t = tries.get(c.senderId) || { n: 0, at: now() }; if (now() - t.at > 3600000) { t.n = 0; t.at = now(); }
      if (t.n >= 5) return c.reply(box('💎 REDEEM', ['Too many wrong codes. Try again later.']));
      const def = P().codes[code]; if (!code || !def) { t.n++; tries.set(c.senderId, t); return c.reply(box('💎 REDEEM', ['❌ Invalid or already used code.'])); }
      delete P().codes[code]; const base = Math.max(P().users[c.senderId] || 0, now()); P().users[c.senderId] = base + def.days * 86400000; store.save();
      return c.reply(box('💎 PREMIUM ACTIVATED', [`+${def.days} day(s). Enjoy!`]));
    },
    async gencode(c, a) { const days = parseInt(a, 10); if (!(days >= 1 && days <= 365)) return c.reply(box('💎 GENCODE', ['Use $gencode <days 1-365>'])); const code = crypto.randomBytes(5).toString('hex').toUpperCase(); P().codes[code] = { days, at: now() }; store.save(); return c.reply(box('💎 CODE CREATED', [code, `${days} day(s), single use`])); },
  };
  pcmds.features = pcmds.plans; pcmds.premiuminfo = pcmds.premium;
  const grantPremium = (jid, until) => { P().users[jid] = Math.max(P().users[jid] || 0, until); store.save(); };
  return { cmds, aliases, pcmds, track, addXp, isPremium, grantPremium, _data: D };
}
module.exports = { createWorld };
