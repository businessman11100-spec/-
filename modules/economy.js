'use strict';
const { box, num, dur } = require('./ui');

const RANKS = [[1, 'Beginner'], [5, 'Rookie'], [10, 'Rising Star'], [20, 'Pro'], [30, 'Elite'], [45, 'Master'], [60, 'Grandmaster'], [80, 'Legend'], [100, 'Mythic'], [125, 'Cursed King']];
const levelFor = (xp) => Math.floor(Math.sqrt(Math.max(0, xp) / 50)) + 1;
const xpForLevel = (l) => 50 * (l - 1) * (l - 1);
const rankFor = (level) => RANKS.filter(([l]) => level >= l).pop()[1];
const SHOP = {
  charm: { name: '🍀 Lucky Charm', price: 800, desc: '+25% coins from $work (passive)' },
  scroll: { name: '📜 XP Scroll', price: 400, desc: '$use scroll → +150 XP' },
  crate: { name: '🎁 Crate', price: 300, desc: '$opencrate → 50-700 coins' },
};
const MAX_TRANSFER = 1000000;

function createEconomy({ store, now = Date.now, rng = Math.random, isPremium = () => false }) {
  const U = store.data.users;
  const rint = (a, b) => a + Math.floor(rng() * (b - a + 1));
  function get(jid, name) {
    let u = U[jid];
    if (!u) { u = U[jid] = { xp: 0, coins: 100, bank: 0, streak: 0, lastDaily: 0, lastWeekly: 0, lastWork: 0, lastBeg: 0, lastCrime: 0, inv: {}, bio: '', won: 0, played: 0, created: now(), name: '', qd: { day: '', n: 0 }, lastXp: 0, lastMsg: '', tx: [] }; store.save(); }
    if (name && u.name !== name) { u.name = String(name).slice(0, 30); store.save(); }
    return u;
  }
  const label = (jid) => (U[jid] && U[jid].name) || `@${String(jid).split('@')[0].split(':')[0]}`;
  function log(u, amount, reason) { u.tx.push({ t: now(), a: amount, r: reason }); if (u.tx.length > 30) u.tx.shift(); }
  function addCoins(u, n, reason) { u.coins += n; log(u, n, reason); store.save(); }
  function spend(u, n, reason) { if (!Number.isInteger(n) || n <= 0 || u.coins < n) return false; u.coins -= n; log(u, -n, reason); store.save(); return true; }
  function addXp(u, n) { const before = levelFor(u.xp); u.xp += n; store.save(); const after = levelFor(u.xp); return after > before ? { leveled: true, level: after, rank: rankFor(after) } : { leveled: false }; }
  const dayKey = () => new Date(now()).toISOString().slice(0, 10);
  /** Quiz reward with a per-user daily cap (anti-farming). */
  function quizReward(u, coins, xp) {
    if (u.qd.day !== dayKey()) u.qd = { day: dayKey(), n: 0 };
    u.won++; u.played++;
    if (u.qd.n >= 30) { store.save(); return { capped: true }; }
    u.qd.n++; addCoins(u, coins, 'quiz'); const lv = addXp(u, xp); return { coins, xp, lv };
  }
  /** XP for chatting: ignores bots, short/repeated text, and anything faster than 1 per minute. */
  function chatXp(jid, name, text) {
    const u = get(jid, name); const t = String(text || '').trim().toLowerCase();
    if (t.length < 4 || t === u.lastMsg || now() - u.lastXp < 60000) return { leveled: false };
    u.lastMsg = t; u.lastXp = now(); return addXp(u, rint(5, 12));
  }
  const parseAmt = (s, max) => { s = String(s || '').toLowerCase(); if (s === 'all') return max; if (!/^\d+$/.test(s)) return NaN; return parseInt(s, 10); };
  const cd = (u, key, ms, ctx) => { const left = u[key] + ms - now(); if (left > 0) { ctx.reply(box('⏳ COOLDOWN', [`Try again in ${dur(left)}.`])); return false; } u[key] = now(); return true; };
  const me = (ctx) => get(ctx.senderId, ctx.pushName);

  const cmds = {
    async profile(ctx) {
      const jid = ctx.target || ctx.senderId; const u = get(jid, jid === ctx.senderId ? ctx.pushName : undefined);
      const lv = levelFor(u.xp), next = xpForLevel(lv + 1);
      return ctx.reply(box('👑 PROFILE', [`👤 ${label(jid)}`, ...(u.bio ? [`📝 ${u.bio}`] : []), `🏆 Rank: ${rankFor(lv)} (Lv ${lv})`, `⚡ XP: ${num(u.xp)} / ${num(next)}`, `💰 Wallet: ${num(u.coins)}  🏦 Bank: ${num(u.bank)}`, `🔥 Streak: ${u.streak} day(s)`, `🎮 Games won: ${u.won}/${u.played}`, `🎒 Items: ${Object.values(u.inv).reduce((a, b) => a + b, 0)}`]));
    },
    async rank(ctx) { const u = me(ctx); const lv = levelFor(u.xp); const nextRank = RANKS.find(([l]) => l > lv);
      return ctx.reply(box('🏆 RANK', [`Rank: ${rankFor(lv)}`, `Level: ${lv}`, `XP: ${num(u.xp)} (${num(xpForLevel(lv + 1) - u.xp)} to Lv ${lv + 1})`, ...(nextRank ? [`Next rank: ${nextRank[1]} at Lv ${nextRank[0]}`] : ['Max rank reached 👑'])])); },
    async balance(ctx) { const jid = ctx.target || ctx.senderId; const u = get(jid);
      return ctx.reply(box('💰 BALANCE', [`👤 ${label(jid)}`, `Wallet: ${num(u.coins)}`, `Bank: ${num(u.bank)}`, '', 'Virtual coins only — no real-world value.'])); },
    async daily(ctx) { const u = me(ctx); const t = now();
      if (t - u.lastDaily < 86400000) return ctx.reply(box('⏳ DAILY', [`Come back in ${dur(u.lastDaily + 86400000 - t)}.`]));
      u.streak = t - u.lastDaily < 172800000 && u.lastDaily ? u.streak + 1 : 1; u.lastDaily = t;
      let reward = 200 + Math.min(u.streak, 30) * 20; if (isPremium(ctx.senderId)) reward = Math.floor(reward * 1.25); addCoins(u, reward, 'daily'); const lv = addXp(u, 25);
      return ctx.reply(box('🎁 DAILY REWARD', [`+${num(reward)} coins  +25 XP`, `🔥 Streak: ${u.streak} day(s)`, ...(lv.leveled ? [`🎉 Level up! Lv ${lv.level} ${lv.rank}`] : [])])); },
    async weekly(ctx) { const u = me(ctx); if (!cd(u, 'lastWeekly', 7 * 86400000, ctx)) return; addCoins(u, 1500, 'weekly'); addXp(u, 100); return ctx.reply(box('🎁 WEEKLY REWARD', ['+1,500 coins  +100 XP'])); },
    async work(ctx) { const u = me(ctx); if (!cd(u, 'lastWork', 3600000, ctx)) return; let n = rint(50, 150); if (u.inv.charm) n = Math.floor(n * 1.25); addCoins(u, n, 'work'); addXp(u, 8);
      return ctx.reply(box('🛠️ WORK', [`You earned ${num(n)} coins.${u.inv.charm ? ' 🍀 charm bonus!' : ''}`])); },
    async beg(ctx) { const u = me(ctx); if (!cd(u, 'lastBeg', 300000, ctx)) return; const n = rint(0, 40); addCoins(u, n, 'beg'); return ctx.reply(box('🙏 BEG', [n ? `Someone gave you ${n} coins.` : 'Nobody gave you anything.'])); },
    async crime(ctx) { const u = me(ctx); if (!cd(u, 'lastCrime', 1800000, ctx)) return;
      if (rng() < 0.45) { const n = rint(100, 400); addCoins(u, n, 'crime'); return ctx.reply(box('🕶️ CRIME', [`Success! +${num(n)} coins.`])); }
      const loss = Math.min(u.coins, rint(50, 200)); u.coins -= loss; log(u, -loss, 'crime-fine'); store.save(); return ctx.reply(box('🚔 CAUGHT', [`You paid a fine of ${num(loss)} coins.`])); },
    async deposit(ctx, a) { const u = me(ctx); const n = parseAmt(a, u.coins); if (!(n > 0) || n > u.coins) return ctx.reply(box('🏦 DEPOSIT', ['Use $deposit <amount|all> (max = your wallet).'])); u.coins -= n; u.bank += n; log(u, -n, 'deposit'); store.save(); return ctx.reply(box('🏦 DEPOSIT', [`Deposited ${num(n)}. Bank: ${num(u.bank)}`])); },
    async withdraw(ctx, a) { const u = me(ctx); const n = parseAmt(a, u.bank); if (!(n > 0) || n > u.bank) return ctx.reply(box('🏦 WITHDRAW', ['Use $withdraw <amount|all> (max = your bank).'])); u.bank -= n; u.coins += n; log(u, n, 'withdraw'); store.save(); return ctx.reply(box('🏦 WITHDRAW', [`Withdrew ${num(n)}. Wallet: ${num(u.coins)}`])); },
    async transfer(ctx, a) {
      const to = ctx.target; const amt = parseAmt(String(a).split(/\s+/).filter((x) => !x.startsWith('@')).pop(), 0);
      if (!to || !(amt > 0)) return ctx.reply(box('💸 TRANSFER', ['Use $transfer @user <amount> (or reply to them).']));
      if (to === ctx.senderId) return ctx.reply(box('💸 TRANSFER', ['You cannot send coins to yourself.']));
      if (amt > MAX_TRANSFER) return ctx.reply(box('💸 TRANSFER', [`Max per transfer: ${num(MAX_TRANSFER)}.`]));
      const u = me(ctx), r = get(to);
      if (u.coins < amt) return ctx.reply(box('💸 TRANSFER', ['❌ Not enough coins in your wallet.']));
      u.coins -= amt; r.coins += amt; log(u, -amt, `to ${label(to)}`); log(r, amt, `from ${label(ctx.senderId)}`); store.save();
      return ctx.reply(box('💸 TRANSFER', [`Sent ${num(amt)} coins to ${label(to)}.`])); },
    async shop(ctx) { return ctx.reply(box('🛒 SHOP', [...Object.entries(SHOP).map(([k, v]) => `${v.name} — ${num(v.price)}\n   ${v.desc}\n   Buy: $buy ${k}`), '', 'Virtual coins only.'])); },
    async buy(ctx, a) { const [k, q] = String(a).toLowerCase().split(/\s+/); const it = SHOP[k]; const qty = q ? parseInt(q, 10) : 1;
      if (!it || !(qty > 0) || qty > 99) return ctx.reply(box('🛒 BUY', ['Use $buy <item> [qty]. See $shop.']));
      const u = me(ctx); if (!spend(u, it.price * qty, `buy ${k}`)) return ctx.reply(box('🛒 BUY', ['❌ Not enough coins.']));
      u.inv[k] = (u.inv[k] || 0) + qty; store.save(); return ctx.reply(box('🛒 PURCHASED', [`${qty}× ${it.name}`, `Wallet: ${num(u.coins)}`])); },
    async crate(ctx) { return cmds.buy(ctx, 'crate'); },
    async inventory(ctx) { const u = me(ctx); const items = Object.entries(u.inv).filter(([, n]) => n > 0);
      return ctx.reply(box('🎒 INVENTORY', items.length ? items.map(([k, n]) => `${SHOP[k] ? SHOP[k].name : k} ×${n}`) : ['Empty. Visit $shop.'])); },
    async use(ctx, a) { const k = String(a).trim().toLowerCase(); const u = me(ctx);
      if (k === 'crate') return cmds.opencrate(ctx);
      if (k !== 'scroll') return ctx.reply(box('🎒 USE', ['Usable: scroll, crate. (charm works automatically)']));
      if (!u.inv.scroll) return ctx.reply(box('🎒 USE', ['You have no scroll.'])); u.inv.scroll--; const lv = addXp(u, 150);
      return ctx.reply(box('📜 SCROLL USED', ['+150 XP', ...(lv.leveled ? [`🎉 Level up! Lv ${lv.level} ${lv.rank}`] : [])])); },
    async opencrate(ctx) { const u = me(ctx); if (!u.inv.crate) return ctx.reply(box('🎁 CRATE', ['You have no crate. Buy one: $crate'])); u.inv.crate--;
      const n = rint(50, 700); addCoins(u, n, 'crate'); return ctx.reply(box('🎁 CRATE OPENED', [`You found ${num(n)} coins!`])); },
    async richlist(ctx) { const top = Object.entries(U).map(([j, u]) => [j, u.coins + u.bank]).sort((a, b) => b[1] - a[1]).slice(0, 10);
      return ctx.reply(box('💎 RICHLIST', top.length ? top.map(([j, v], i) => `${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} ${label(j)} — ${num(v)}`) : ['No players yet.'])); },
    async leaderboard(ctx) { const top = Object.entries(U).sort((a, b) => b[1].xp - a[1].xp).slice(0, 10);
      return ctx.reply(box('🏆 LEADERBOARD', top.length ? top.map(([j, u], i) => `${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} ${label(j)} — Lv ${levelFor(u.xp)} • ${num(u.xp)} XP`) : ['No players yet.'])); },
    async setbio(ctx, a) { const bio = String(a).replace(/[\r\n]+/g, ' ').trim().slice(0, 80); if (!bio) return ctx.reply(box('📝 BIO', ['Use $setbio <text> (max 80 chars).'])); me(ctx).bio = bio; store.save(); return ctx.reply(box('📝 BIO', ['Bio updated.'])); },
  };
  const aliases = { wallet: 'balance', bal: 'balance', pay: 'transfer', level: 'rank', xp: 'rank', top: 'leaderboard', lb: 'leaderboard', inv: 'inventory' };
  const feature = (c) => c;
  return { cmds, aliases, get, addCoins, spend, addXp, quizReward, chatXp, levelFor, rankFor, label, rint, feature };
}
module.exports = { createEconomy, SHOP, RANKS, levelFor, rankFor, xpForLevel };
