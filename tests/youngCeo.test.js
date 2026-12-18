'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../modules/youngCeo');

const quiet = { log() {}, warn() {}, error() {} };
const OWNER = 'owner@s.whatsapp.net', A = 'a@s.whatsapp.net', B = 'b@s.whatsapp.net', G1 = '1@g.us', G2 = '2@g.us';
let clock = 1_800_000_000_000;
const mkSock = () => { const sent = []; return { sent, sendMessage: async (jid, c) => { sent.push({ jid, c }); } }; };
const T = (s) => s.sent.filter((m) => m.c.text).map((m) => m.c.text);
function sys(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yc-'));
  const calls = [];
  const bot = create({ rootDir: root, logger: quiet, noSchedulers: true, exit: extra.exit, broadcastDelayMs: 0, now: () => clock, rng: extra.rng || Math.random, gameTimeoutMs: extra.gameTimeoutMs, env: { OPENAI_API_KEY: 'sk-test', AI_DAILY_LIMIT: '3', ...(extra.env || {}) }, fetchImpl: extra.fetchImpl, soundSystem: { handle: async (c) => { calls.push(c.text); return true; } } });
  bot.root = root; bot.soundCalls = calls; return bot;
}
let msgId = 0;
function ctx(bot, sock, text, o = {}) {
  clock += o.dt ?? 2000;                       // beats the 1.2s flood guard unless a test overrides
  return { sock, message: { key: { id: `X${++msgId}` }, pushName: o.name || 'Tester', message: o.quoted ? { extendedTextMessage: { contextInfo: { quotedMessage: { conversation: o.quoted }, mentionedJid: o.mention ? [o.mention] : undefined, participant: o.participant } } } : (o.mention ? { extendedTextMessage: { contextInfo: { mentionedJid: [o.mention] } } } : {}) }, chatId: o.chat || A, senderId: o.sender || A, isGroup: (o.chat || '').endsWith('@g.us'), text, rawText: text, isOwner: !!o.owner, getIsAdmin: async () => !!o.admin };
}
const run = (bot, sock, text, o) => bot.handle(ctx(bot, sock, text, o));
const okFetch = (reply, seen) => async (url, init) => { if (seen) seen.push({ url, body: JSON.parse(init.body), headers: init.headers }); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: reply } }], data: [{ b64_json: Buffer.from('png').toString('base64') }] }) }; };

test('settings panel: tap numbers, group isolation, permissions, expiry', async () => {
  const bot = sys(); const s = mkSock();
  await run(bot, s, '$settings', { chat: G1, sender: B }); assert.match(T(s).at(-1), /ADMINS ONLY/);
  await run(bot, s, '$settings', { chat: G1, sender: B, admin: true }); assert.match(T(s).at(-1), /GROUP SETTINGS/); assert.match(T(s).at(-1), /2\. ✅ 🎮 Games/);
  assert.equal(await run(bot, s, '2', { chat: G1, sender: B }), true);
  assert.match(T(s).at(-1), /OFF.*Games/s); assert.equal(bot.features.isEnabled('games', G1), false); assert.equal(bot.features.isEnabled('games', G2), true);
  await run(bot, s, '$coinflip heads', { chat: G1 }); assert.match(T(s).at(-1), /FEATURE OFF/);
  assert.equal(await run(bot, s, '2', { chat: G1, sender: B }), true);              // flips back on
  assert.equal(bot.features.isEnabled('games', G1), true);
  assert.equal(await run(bot, s, '2', { chat: G1, sender: A }), false, 'number from someone without an open panel is NOT consumed (tictactoe keeps working)');
  clock += 61000; assert.equal(await run(bot, s, '2', { chat: G1, sender: B }), false, 'panel expired');
  await run(bot, s, '$settings global', { chat: G1, sender: A }); assert.match(T(s).at(-1), /OWNER ONLY/);
  await run(bot, s, '$settings global', { chat: G1, sender: OWNER, owner: true }); await run(bot, s, '1', { chat: G1, sender: OWNER, owner: true });
  assert.equal(bot.features.isEnabled('ai', G2), false, 'global off applies everywhere');
  bot.flush(); const bot2 = create({ rootDir: bot.root, logger: quiet, soundSystem: { handle: async () => true } }); assert.equal(bot2.features.isEnabled('ai', G2), false, 'persisted');
});

test('sound commands respect the sounds switch but owner tools stay reachable', async () => {
  const bot = sys(); const s = mkSock(); bot.features.set('group', G1, 'sounds', false);
  await run(bot, s, '$sound vb', { chat: G1 }); assert.match(T(s).at(-1), /FEATURE OFF/); assert.equal(bot.soundCalls.length, 0);
  await run(bot, s, '$sound on', { chat: G1, admin: true }); await run(bot, s, '$soundcheck', { chat: G1, owner: true });
  assert.deepEqual(bot.soundCalls, ['$sound on', '$soundcheck']);
  await run(bot, s, '$sound vb', { chat: G2 }); assert.equal(bot.soundCalls.length, 3);
});

test('economy: daily/streak/cooldown, transfer rules, deposit/withdraw, shop', async () => {
  const bot = sys(); const s = mkSock();
  await run(bot, s, '$daily'); assert.match(T(s).at(-1), /\+220 coins/);
  await run(bot, s, '$daily'); assert.match(T(s).at(-1), /DAILY/); assert.equal(bot.economy.get(A).coins, 320);
  clock += 86400000 + 5000; await run(bot, s, '$daily'); assert.match(T(s).at(-1), /Streak: 2/);
  const before = bot.economy.get(A).coins;
  await run(bot, s, `$transfer @b 100`, { mention: B }); assert.equal(bot.economy.get(B).coins, 200); assert.equal(bot.economy.get(A).coins, before - 100);
  await run(bot, s, `$transfer @a 5`, { mention: A }); assert.match(T(s).at(-1), /yourself/);
  await run(bot, s, `$transfer @b 99999999`, { mention: B }); assert.match(T(s).at(-1), /Max per transfer|Not enough/);
  await run(bot, s, `$transfer @b -5`, { mention: B }); assert.match(T(s).at(-1), /Use \$transfer/);
  await run(bot, s, '$deposit all'); assert.equal(bot.economy.get(A).coins, 0);
  await run(bot, s, '$withdraw 50'); assert.equal(bot.economy.get(A).coins, 50);
  await run(bot, s, '$buy crate'); assert.match(T(s).at(-1), /Not enough/);
  bot.economy.get(A).coins = 1000; await run(bot, s, '$buy crate 2'); assert.equal(bot.economy.get(A).coins, 400); assert.equal(bot.economy.get(A).inv.crate, 2);
  await run(bot, s, '$opencrate'); assert.equal(bot.economy.get(A).inv.crate, 1); assert.match(T(s).at(-1), /CRATE OPENED/);
  await run(bot, s, '$buy scroll'); await run(bot, s, '$use scroll'); assert.match(T(s).at(-1), /\+150 XP/);
  await run(bot, s, '$profile'); assert.match(T(s).at(-1), /PROFILE/); await run(bot, s, '$balance'); assert.match(T(s).at(-1), /no real-world value/);
  await run(bot, s, '$work'); const w = T(s).at(-1); assert.match(w, /WORK/); await run(bot, s, '$work', { dt: 5000 }); assert.match(T(s).at(-1), /COOLDOWN/);
  await run(bot, s, '$richlist'); await run(bot, s, '$leaderboard'); assert.match(T(s).at(-1), /LEADERBOARD/);
});

test('economy toggle off blocks economy commands and bets', async () => {
  const bot = sys(); const s = mkSock(); bot.features.set('global', null, 'economy', false);
  await run(bot, s, '$daily'); assert.match(T(s).at(-1), /FEATURE OFF/);
  await run(bot, s, '$coinflip heads 50'); assert.match(T(s).at(-1), /FEATURE OFF/);
  await run(bot, s, '$coinflip heads', { dt: 70000 }); assert.match(T(s).at(-1), /COINFLIP/);   // free play still works
});

test('bet games settle correctly and cannot overspend', async () => {
  const seq = (arr) => { let i = 0; return () => arr[i++ % arr.length]; };
  const bot = sys({ rng: seq([0.1]) }); const s = mkSock(); const u = bot.economy.get(A); u.coins = 1000;
  await run(bot, s, '$coinflip heads 100'); assert.equal(u.coins, 1090);                 // 0.1 → heads → +90
  await run(bot, s, '$coinflip tails 100', { dt: 4000 }); assert.equal(u.coins, 990);    // lost 100
  await run(bot, s, '$coinflip heads 5', { dt: 4000 }); assert.match(T(s).at(-1), /Bet 10/);
  await run(bot, s, '$coinflip heads 999999', { dt: 4000 }); assert.match(T(s).at(-1), /Bet 10|Not enough/);
  u.coins = 50; await run(bot, s, '$slots 100', { dt: 4000 }); assert.match(T(s).at(-1), /Not enough/); assert.equal(u.coins, 50);
  await run(bot, s, '$slots 50', { dt: 4000 }); assert.equal(u.coins, 500, 'rng constant → 3 matching reels → x10');
  await run(bot, s, '$coinflip heads 50'); assert.match(T(s).at(-1), /Slow down/);      // 3s anti-spam (dt 2000)
});

test('quiz: first correct answer wins once, no duplicate rewards, timeout, cancel, daily cap', async () => {
  const bot = sys({ rng: () => 0 }); const s = mkSock();
  await run(bot, s, '$trivia'); assert.match(T(s).at(-1), /Red Planet/);
  await run(bot, s, '$trivia', { sender: B }); assert.match(T(s).at(-1), /already running/);
  assert.equal(await run(bot, s, 'venus', { sender: B }), false);
  const before = bot.economy.get(B).coins;
  assert.equal(await run(bot, s, 'Mars!', { sender: B }), true); assert.equal(bot.economy.get(B).coins, before + 60);
  assert.equal(await run(bot, s, 'mars', { sender: A }), false, 'second answer gets nothing'); assert.equal(bot.economy.get(A).coins, 100);
  const bt = sys({ rng: () => 0, gameTimeoutMs: 40 }); const st = mkSock();
  await run(bt, st, '$mathquiz'); await new Promise((r) => setTimeout(r, 90)); assert.match(T(st).at(-1), /TIME UP.*|Nobody got it/s); assert.equal(bt.games._sessions.size, 0);
  const bot2 = sys({ rng: () => 0 }); const s2 = mkSock(); await run(bot2, s2, '$mathquiz'); await run(bot2, s2, '$cancelgame', { sender: B }); assert.match(T(s2).at(-1), /Only the starter/);
  await run(bot2, s2, '$cancelgame', { sender: B, admin: false, owner: true }); assert.match(T(s2).at(-1), /cancelled/);
  const u = bot2.economy.get(A); u.qd = { day: new Date(clock).toISOString().slice(0, 10), n: 30 }; const c0 = u.coins;
  await run(bot2, s2, '$trivia'); await run(bot2, s2, 'mars'); assert.match(T(s2).at(-1), /cap reached/); assert.equal(u.coins, c0);
});

test('numberguess: higher/lower hints, tries, win payout', async () => {
  const bot = sys({ rng: () => 0.49 }); const s = mkSock(); await run(bot, s, '$numberguess');   // answer 50
  await run(bot, s, '10'); assert.match(T(s).at(-1), /Higher/); await run(bot, s, '90'); assert.match(T(s).at(-1), /Lower/);
  await run(bot, s, '50'); assert.match(T(s).at(-1), /WINNER/); assert.equal(bot.economy.get(A).coins, 250);
  await run(bot, s, '$numberguess'); for (let i = 0; i < 7; i++) await run(bot, s, '1'); assert.match(T(s).at(-1), /GAME OVER/);
});

test('AI: OpenAI-only request, memory, quotes, translate, limits, errors never leak the key', async () => {
  const seen = []; const bot = sys({ fetchImpl: okFetch('Hello there', seen) }); const s = mkSock();
  await run(bot, s, '$ask what is 2+2'); assert.equal(T(s).at(-1), 'Hello there');
  assert.equal(seen[0].url, 'https://api.openai.com/v1/chat/completions'); assert.equal(seen[0].headers.Authorization, 'Bearer sk-test');
  await run(bot, s, '$ai hi'); await run(bot, s, '$ai again'); assert.equal(seen[2].body.messages.length, 4, 'chat remembers previous turn');
  await run(bot, s, '$clearchat'); assert.match(T(s).at(-1), /cleared/);
  await run(bot, s, '$ai more'); assert.match(T(s).at(-1), /Daily AI limit/);
  await run(bot, s, '$ai owner bypass', { owner: true, sender: OWNER }); assert.equal(T(s).at(-1), 'Hello there');
  const b2 = sys({ fetchImpl: okFetch('Hola', seen), env: { AI_DAILY_LIMIT: '10' } }); const s2 = mkSock();
  await run(b2, s2, '$translate spanish good morning'); assert.match(seen.at(-1).body.messages.at(-1).content, /Translate to spanish:\ngood morning/);
  await run(b2, s2, '$summarize', { quoted: 'a long text here' }); assert.match(seen.at(-1).body.messages.at(-1).content, /a long text here/);
  await run(b2, s2, '$imagine a dragon'); assert.ok(s2.sent.at(-1).c.image);
  const b3 = sys({ env: { OPENAI_API_KEY: '' } }); const s3 = mkSock(); await run(b3, s3, '$ask hi'); assert.match(T(s3).at(-1), /OPENAI_API_KEY/);
  const bad = sys({ fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'Incorrect API key provided: sk-test' } }) }) }); const s4 = mkSock();
  await run(bad, s4, '$ask hi'); assert.doesNotMatch(T(s4).at(-1), /sk-/); assert.match(T(s4).at(-1), /not configured/);
  await run(bad, s4, '$ask hi again', { dt: 3000 }); await run(bad, s4, '$ask a', { dt: 3000 }); await run(bad, s4, '$ask b', { dt: 3000 }); await run(bad, s4, '$ask c', { dt: 3000 });
  assert.doesNotMatch(T(s4).at(-1), /Daily AI limit/, 'failed calls are refunded');
  const off = sys({ fetchImpl: okFetch('x') }); off.features.set('global', null, 'ai', false); const s5 = mkSock(); await run(off, s5, '$ask hi'); assert.match(T(s5).at(-1), /FEATURE OFF/);
});

test('XP: anti-spam, bots ignored, level-up announced, toggles', async () => {
  const bot = sys({ rng: () => 0.99 }); const s = mkSock();
  const m = (text, o = {}) => ({ sock: s, message: { key: { id: o.id || 'R1', fromMe: !!o.fromMe }, pushName: 'T' }, chatId: G1, senderId: A, text });
  await bot.onMessage(m('hello world')); const xp1 = bot.economy.get(A).xp; assert.ok(xp1 > 0);
  await bot.onMessage(m('hello again')); assert.equal(bot.economy.get(A).xp, xp1, 'within 60s → nothing');
  clock += 61000; await bot.onMessage(m('hello world')); assert.equal(bot.economy.get(A).xp, xp1, 'identical message → nothing');
  await bot.onMessage(m('hi')); assert.equal(bot.economy.get(A).xp, xp1, 'too short');
  clock += 61000; await bot.onMessage(m('real chat', { id: 'BAE5ABC' })); assert.equal(bot.economy.get(A).xp, xp1, 'bot-generated');
  await bot.onMessage(m('real chat', { fromMe: true })); assert.equal(bot.economy.get(A).xp, xp1);
  bot.economy.get(A).xp = 49; clock += 61000; await bot.onMessage(m('level me up please')); assert.match(T(s).at(-1), /LEVEL UP/);
  bot.features.set('group', G1, 'xp', false); clock += 61000; const x = bot.economy.get(A).xp; await bot.onMessage(m('another message')); assert.equal(bot.economy.get(A).xp, x);
});

test('router leaves other messages alone and persists users across restart', async () => {
  const bot = sys(); const s = mkSock();
  assert.equal(await run(bot, s, '.menu'), false); assert.equal(await run(bot, s, '$unknowncmd'), false); assert.equal(await run(bot, s, 'hello everyone'), false); assert.equal(await run(bot, s, '5'), false);
  await run(bot, s, '$setbio Hello <there>'); await run(bot, s, '$menu'); assert.match(T(s).at(-1), /YOUNG CEO BOT/); bot.flush();
  const bot2 = create({ rootDir: bot.root, logger: quiet, soundSystem: { handle: async () => true } }); assert.equal(bot2.economy.get(A).bio, 'Hello <there>');
});
