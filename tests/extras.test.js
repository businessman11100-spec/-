'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../modules/youngCeo');
const { calc, convert } = require('../modules/fun');

const quiet = { log() {}, warn() {}, error() {} };
const OWNER = 'owner@s.whatsapp.net', A = 'a@s.whatsapp.net', B = 'b@s.whatsapp.net', C = 'c@s.whatsapp.net', G = '1@g.us';
let clock = 1_900_000_000_000, mid = 0;
const mkSock = () => { const sent = []; return { sent, sendMessage: async (jid, c) => { sent.push({ jid, c }); } }; };
const T = (s) => s.sent.filter((m) => m.c.text).map((m) => m.c.text);
const lcg = (seed = 7) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
function sys(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yc2-')); const bot = create({ rootDir: root, logger: quiet, noSchedulers: true, broadcastDelayMs: 0, now: () => clock, rng: extra.rng || lcg(), exit: extra.exit, env: { OPENAI_API_KEY: 'sk-x', AI_DAILY_LIMIT: '2' }, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'ok' } }] }) }), soundSystem: { handle: async () => true } });
  bot.root = root; return bot;
}
function ctx(sock, text, o = {}) {
  clock += o.dt ?? 2000; const ci = {}; if (o.mention) ci.mentionedJid = Array.isArray(o.mention) ? o.mention : [o.mention];
  return { sock, message: { key: { id: `Z${++mid}` }, pushName: o.name || 'T', message: Object.keys(ci).length ? { extendedTextMessage: { contextInfo: ci } } : {} }, chatId: o.chat || G, senderId: o.sender || A, isGroup: (o.chat || G).endsWith('@g.us'), text, rawText: text, isOwner: !!o.owner, getIsAdmin: async () => !!o.admin };
}
const run = (bot, s, t, o) => bot.handle(ctx(s, t, o));

test('wordle: feedback, win reward, loss, blocks other games', async () => {
  const bot = sys({ rng: () => 0 }); const s = mkSock();
  await run(bot, s, '$wordle'); assert.match(T(s).at(-1), /WORDLE/);
  await run(bot, s, '$trivia', { sender: B }); assert.match(T(s).at(-1), /already running/);
  await run(bot, s, 'paper'); assert.match(T(s).at(-1), /🟨🟨🟩🟨⬛/);
  await run(bot, s, '$wordle abc'); assert.match(T(s).at(-1), /5 letters/);
  const c0 = bot.economy.get(B).coins; await run(bot, s, 'apple', { sender: B }); assert.match(T(s).at(-1), /SOLVED/); assert.equal(bot.economy.get(B).coins, c0 + 120);
  await run(bot, s, '$wordle'); for (const w of ['paper', 'water', 'house', 'quiet', 'night', 'zebra']) await run(bot, s, w); assert.match(T(s).at(-1), /WORDLE OVER/); assert.match(T(s).at(-1), /APPLE/);
});

test('hangman: guess letters, win, lose', async () => {
  const bot = sys({ rng: () => 0 }); const s = mkSock(); await run(bot, s, '$hangman'); assert.match(T(s).at(-1), /_ _ _ _/);
  for (const l of 'computer') await run(bot, s, `$hm ${l}`); assert.match(T(s).at(-1), /HANGMAN WON/);
  await run(bot, s, '$hm'); for (const l of 'zxqjkw') await run(bot, s, `$hm ${l}`); assert.match(T(s).at(-1), /HANGMAN OVER/);
});

test('connect4: lobby, turns, only current player, vertical win, reward', async () => {
  const bot = sys(); const s = mkSock(); await run(bot, s, '$connect4'); await run(bot, s, '$join'); assert.match(T(s).at(-1), /JOIN|need a different/);
  await run(bot, s, '$join', { sender: B }); assert.match(T(s).at(-1), /goes first/);
  assert.equal(await run(bot, s, '3', { sender: B }), false, 'not B\'s turn → not consumed');
  const seq = [[A, 1], [B, 2], [A, 1], [B, 2], [A, 1], [B, 2], [A, 1]]; const c0 = bot.economy.get(A).coins;
  for (const [who, col] of seq) assert.equal(await run(bot, s, String(col), { sender: who }), true);
  assert.match(T(s).at(-1), /wins!/); assert.equal(bot.economy.get(A).coins, c0 + 100); assert.equal(bot.games2._sessions.size, 0);
});

test('duel: validation, atomic transfer, decline, expiry', async () => {
  const seq = [0.9, 0.1]; let i = 0; const bot = sys({ rng: () => seq[i++ % 2] }); const s = mkSock();
  await run(bot, s, '$duel @b 50', { mention: A }); assert.match(T(s).at(-1), /yourself/);
  await run(bot, s, '$duel @b 5', { mention: B }); assert.match(T(s).at(-1), /Use \$duel/);
  await run(bot, s, '$duel @b 5000', { mention: B }); assert.match(T(s).at(-1), /Not enough/);
  await run(bot, s, '$duel @b 50', { mention: B }); assert.match(T(s).at(-1), /CHALLENGE/);
  await run(bot, s, '$accept', { sender: C }); assert.match(T(s).at(-1), /No active/);
  await run(bot, s, '$accept', { sender: B }); assert.match(T(s).at(-1), /DUEL RESULT/);
  const total = bot.economy.get(A).coins + bot.economy.get(B).coins; assert.equal(total, 200, 'coins conserved'); assert.equal(bot.economy.get(A).coins, 150);
  await run(bot, s, '$duel @b 50', { mention: B }); await run(bot, s, '$decline', { sender: B }); assert.match(T(s).at(-1), /declined/);
  await run(bot, s, '$duel @b 50', { mention: B }); clock += 61000; await run(bot, s, '$accept', { sender: B }); assert.match(T(s).at(-1), /No active/);
});

test('minesweeper: first click safe, win by clearing, mine ends game', async () => {
  const bot = sys({ rng: lcg(3) }); const s = mkSock(); await run(bot, s, '$minesweeper'); await run(bot, s, '$mine c3');
  const sess = [...bot.games2._sessions.values()][0]; assert.equal(sess.mine.flat().filter(Boolean).length, 6); assert.ok(!sess.mine[2][2]);
  const c0 = bot.economy.get(A).coins;
  for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) if (!sess.mine[y][x] && bot.games2._sessions.size) await run(bot, s, `$mine ${String.fromCharCode(97 + x)}${y + 1}`, { dt: 1300 });
  assert.match(T(s).join('\n'), /CLEARED/); assert.equal(bot.economy.get(A).coins, c0 + 100);
  await run(bot, s, '$minesweeper'); await run(bot, s, '$mine a1'); const s2 = [...bot.games2._sessions.values()][0]; let hit = null; s2.mine.forEach((r, y) => r.forEach((m, x) => m && !hit && (hit = [y, x])));
  await run(bot, s, `$mine ${String.fromCharCode(97 + hit[1])}${hit[0] + 1}`); assert.match(T(s).at(-1), /BOOM/);
});

test('2048 plays and never crashes', async () => {
  const bot = sys(); const s = mkSock(); await run(bot, s, '$2048'); for (const d of 'wasdwasdwasd') await run(bot, s, `$2048 ${d}`, { dt: 1300 });
  assert.match(T(s).at(-1), /2048/); await run(bot, s, '$2048 x', { dt: 1300 }); assert.match(T(s).at(-1), /w \/ a \/ s \/ d/);
});

test('fun & utilities: calculator is safe, units, time, ship, choose, remind + scheduler', async () => {
  assert.equal(calc('2+3*(4-1)^2'), 29); assert.equal(calc('-5+10%3'), -4); assert.throws(() => calc('process.exit()')); assert.throws(() => calc('1/0')); assert.equal(Math.round(convert(100, 'c', 'f')), 212);
  const bot = sys(); const s = mkSock();
  await run(bot, s, '$calc (2+3)*4'); assert.match(T(s).at(-1), /= 20/); await run(bot, s, '$calc require("fs")'); assert.match(T(s).at(-1), /Use \$calc/);
  await run(bot, s, '$unit 10 km mi'); assert.match(T(s).at(-1), /6\.2137/); await run(bot, s, '$time Mars/Base'); assert.match(T(s).at(-1), /Unknown time zone/); await run(bot, s, '$time Africa/Lagos'); assert.match(T(s).at(-1), /Africa\/Lagos/);
  await run(bot, s, '$ship @b', { mention: B }); const s1 = T(s).at(-1); await run(bot, s, '$ship @b', { mention: B }); assert.equal(T(s).at(-1), s1, 'deterministic');
  await run(bot, s, '$choose pizza | rice'); assert.match(T(s).at(-1), /I pick/); await run(bot, s, '$truth'); await run(bot, s, '$joke'); await run(bot, s, '$roast @b', { mention: B }); assert.match(T(s).at(-1), /FRIENDLY ROAST/);
  await run(bot, s, '$remind 10s drink water'); assert.match(T(s).at(-1), /REMINDER SET/); await run(bot, s, '$remind list'); assert.match(T(s).at(-1), /drink water/);
  assert.equal(await bot.fun.tick(s), 0); clock += 11000; assert.equal(await bot.fun.tick(s), 1); assert.match(T(s).at(-1), /drink water/); assert.equal(bot.stores.misc.data.reminders.length, 0);
  await run(bot, s, '$remind 1s hi'); assert.match(T(s).at(-1), /Use \$remind/);
  await run(bot, s, '$qr hello'); assert.ok(T(s).at(-1)); // qrcode may be absent here → graceful message, no crash
});

test('group world: missions from chat activity, classes, guilds, group-only', async () => {
  const bot = sys(); const s = mkSock();
  await run(bot, s, '$world', { chat: A }); assert.match(T(s).at(-1), /groups only/);
  await run(bot, s, '$classes'); assert.match(T(s).at(-1), /warrior/); await run(bot, s, '$chooseclass warrior'); assert.match(T(s).at(-1), /warrior/); await run(bot, s, '$chooseclass mage'); assert.match(T(s).at(-1), /can change class in/);
  const kind = bot.world._data().groups[G]?.mission; await run(bot, s, '$missions'); const txt = T(s).at(-1);
  const wantsWins = /Win 3/.test(txt);
  if (wantsWins) { for (let i = 0; i < 3; i++) bot.world.track(G, A, 'wins'); } else { const n = /100/.test(txt) ? 100 : 50; for (let i = 0; i < n; i++) bot.world.track(G, A, 'messages'); }
  const c0 = bot.economy.get(A).coins; await run(bot, s, '$complete'); assert.match(T(s).at(-1), /MISSION REWARD/); assert.ok(bot.economy.get(A).coins > c0);
  await run(bot, s, '$complete'); assert.match(T(s).at(-1), /already claimed/); await run(bot, s, '$complete', { sender: B }); assert.match(T(s).at(-1), /Only players who contributed|already/);
  bot.economy.get(A).coins = 1000; await run(bot, s, '$guild create Dragons'); assert.match(T(s).at(-1), /born/); assert.equal(bot.economy.get(A).coins, 500);
  await run(bot, s, '$guild create Dragons', { sender: B }); assert.match(T(s).at(-1), /Creating a guild costs|taken/); await run(bot, s, '$guildjoin dragons', { sender: B }); assert.match(T(s).at(-1), /joined/);
  await run(bot, s, '$guildrank'); assert.match(T(s).at(-1), /Dragons.*2 members/); await run(bot, s, '$guildleave', { sender: A }); await run(bot, s, '$guild', { sender: B }); assert.match(T(s).at(-1), /Leader.*b|YOUR GUILD/s);
  // chat messages feed the mission + world xp
  const m = (text, who) => ({ sock: s, message: { key: { id: `Q${++mid}` }, pushName: 'x' }, chatId: '9@g.us', senderId: who, isGroup: true, text }); bot.world.track('9@g.us', A, 'x');
  clock += 61000; await bot.onMessage(m('hello everyone here', A)); assert.ok(bot.world._data().groups['9@g.us'].xp > 0);
});

test('premium codes: owner-only generation, single use, brute-force limit, perks', async () => {
  const bot = sys(); const s = mkSock();
  await run(bot, s, '$gencode 7'); assert.match(T(s).at(-1), /OWNER ONLY/);
  await run(bot, s, '$gencode 7', { owner: true, sender: OWNER }); const code = T(s).at(-1).match(/┃ ([0-9A-F]{10})/)[1];
  await run(bot, s, '$subscribe'); assert.match(T(s).at(-1), /not connected/);
  await run(bot, s, `$redeem ${code}`); assert.match(T(s).at(-1), /ACTIVATED/); assert.equal(bot.world.isPremium(A), true);
  await run(bot, s, `$redeem ${code}`, { sender: B }); assert.match(T(s).at(-1), /Invalid/);
  for (let i = 0; i < 5; i++) await run(bot, s, '$redeem WRONG', { sender: C }); await run(bot, s, '$redeem WRONG', { sender: C }); assert.match(T(s).at(-1), /Too many/);
  for (let i = 0; i < 5; i++) await run(bot, s, '$ask hi', { sender: A }); assert.doesNotMatch(T(s).filter((x) => /limit/.test(x)).join(''), /./, 'premium gets 3x the limit of 2');
  const s2 = mkSock(); for (let i = 0; i < 3; i++) await run(bot, s2, '$ask hi', { sender: B }); assert.match(T(s2).at(-1), /Daily AI limit/);
  await run(bot, s, '$daily'); assert.match(T(s).at(-1), /\+275 coins/);
  clock += 8 * 86400000; assert.equal(bot.world.isPremium(A), false);
});

test('owner tools: backup/restore with confirm, safety, maintenance, ban, broadcast opt-in, restart', async () => {
  let exited = null; const bot = sys({ exit: (c) => { exited = c; } }); const s = mkSock(); const O = { owner: true, sender: OWNER };
  await run(bot, s, '$backup'); assert.match(T(s).at(-1), /Not owner|OWNER ONLY/);
  bot.economy.get(A).coins = 777; await run(bot, s, '$backup', O); assert.match(T(s).at(-1), /BACKUP/); const name = bot.owner.list()[0]; assert.ok(fs.existsSync(path.join(bot.root, 'data/backups', name, 'users.json')));
  bot.economy.get(A).coins = 1; await run(bot, s, `$restore ${name}`, O); assert.match(T(s).at(-1), /Confirm within 60s/); assert.equal(bot.economy.get(A).coins, 1);
  await run(bot, s, `$restore ${name} confirm`, O); assert.match(T(s).at(-1), /RESTORED/); assert.equal(bot.economy.get(A).coins, 777);
  await run(bot, s, '$restore ../../etc confirm', O); assert.match(T(s).at(-1), /Use \$restore/);
  await run(bot, s, '$maintenance on', O); await run(bot, s, '$balance'); assert.match(T(s).at(-1), /MAINTENANCE/); await run(bot, s, '$balance', { ...O, dt: 3000 }); assert.match(T(s).at(-1), /BALANCE/);
  await run(bot, s, '$maintenance off', O);
  await run(bot, s, `$banuser @b`, { ...O, mention: B }); assert.equal(await run(bot, s, '$balance', { sender: B }), true); const n = s.sent.length; await run(bot, s, '$balance', { sender: B }); assert.equal(s.sent.length, n, 'banned users are ignored');
  await run(bot, s, `$unbanuser @b`, { ...O, mention: B }); await run(bot, s, '$balance', { sender: B }); assert.match(T(s).at(-1), /BALANCE/);
  await run(bot, s, '$broadcast hello', O); assert.match(T(s).at(-1), /No groups have opted in/);
  await run(bot, s, '$announcements on', { chat: G, sender: B }); assert.match(T(s).at(-1), /ADMINS ONLY/); await run(bot, s, '$announcements on', { chat: G, sender: B, admin: true });
  const s2 = mkSock(); await run(bot, s2, '$broadcast Server news', { ...O, chat: 'dm@s.whatsapp.net' }); assert.ok(s2.sent.some((m) => m.jid === G && /Server news/.test(m.c.text))); assert.match(T(s2).at(-1), /1\/1/);
  await run(bot, s, '$health', O); assert.match(T(s).at(-1), /OpenAI key: ✅/); await run(bot, s, '$botstats', O); assert.match(T(s).at(-1), /BOT STATS/); await run(bot, s, '$logs', O); await run(bot, s, '$users', O); await run(bot, s, '$groups', O);
  await run(bot, s, '$restart', O); assert.equal(exited, null); await run(bot, s, '$restart confirm', O); await new Promise((r) => setTimeout(r, 700)); assert.equal(exited, 0);
});

test('every registered command responds without crashing (smoke)', async () => {
  const bot = sys(); const s = mkSock(); const O = { owner: true, sender: OWNER, admin: true };
  const names = ['menu', 'menu 2', 'games', 'plans', 'premium', 'features', 'fact', 'quote', 'motivation', 'compliment', 'pickup', 'fortune', 'dare', 'neverhaveiever', 'mostlikely', 'question', 'random 1 10', 'rate pizza', 'date', 'classes', 'worldleaderboard', 'halloffame', 'richlist', 'leaderboard', 'shop', 'inventory', 'weekly', 'work', 'beg', 'crime', 'profile', 'rank', 'setbio hi', 'riddle', 'cancelgame', 'scramble', 'cancelgame', 'guesscapital', 'cancelgame', 'emojiquiz', 'cancelgame', 'wouldyourather', 'coinflip h', 'dice', 'slots', 'rps rock', 'numberguess', 'cancelgame', 'define serendipity', 'settings'];
  for (const n of names) { const before = s.sent.length; assert.equal(await run(bot, s, `$${n}`, O), true, n); assert.ok(s.sent.length > before, `${n} replied`); clock += 3000; }
});
