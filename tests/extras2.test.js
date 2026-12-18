'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../modules/youngCeo');

const quiet = { log() {}, warn() {}, error() {} };
const A = 'a@s.whatsapp.net', B = 'b@s.whatsapp.net', C = 'c@s.whatsapp.net', G = '5@g.us';
let clock = 1_950_000_000_000, mid = 0;
const mkSock = (meta) => { const sent = []; return { sent, groupMetadata: async () => meta || { participants: [{ id: A, admin: 'admin' }, { id: B }, { id: C }] }, sendMessage: async (jid, c) => { sent.push({ jid, c }); } }; };
const T = (s) => s.sent.filter((m) => m.c.text).map((m) => m.c.text);
const lcg = (seed = 11) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
function sys(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'x2-')); fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  const bot = create({ rootDir: root, logger: quiet, noSchedulers: true, now: () => clock, rng: extra.rng || lcg(), fetchImpl: extra.fetchImpl, isAdminFn: extra.isAdminFn, settings: { ownerNumber: '2347034777523', ownerEmail: 'kingomarix58@gmail.com' }, env: { OPENAI_API_KEY: 'x' }, soundSystem: { handle: async () => true } }); bot.root = root; return bot;
}
function ctx(sock, text, o = {}) {
  clock += o.dt ?? 2000; const ci = {}; if (o.mention) ci.mentionedJid = [o.mention];
  return { sock, message: { key: { id: `K${++mid}` }, pushName: 'T', message: Object.keys(ci).length ? { extendedTextMessage: { contextInfo: ci } } : {} }, chatId: o.chat || G, senderId: o.sender || A, isGroup: (o.chat || G).endsWith('@g.us'), text, rawText: text, isOwner: !!o.owner, getIsAdmin: async () => !!o.admin };
}
const run = (bot, s, t, o) => bot.handle(ctx(s, t, o));

test('wordchain: rules, scoring, rewards, timeout-free end', async () => {
  const bot = sys(); const s = mkSock(); await run(bot, s, '$wordchain'); assert.match(T(s).at(-1), /WORD CHAIN/);
  await run(bot, s, '$trivia', { sender: B }); assert.match(T(s).at(-1), /already running/);
  assert.equal(await run(bot, s, 'apple'), true); assert.match(T(s).at(-1), /next starts with "E"/);
  await run(bot, s, 'egg', { sender: A }); assert.match(T(s).at(-1), /someone else/);
  await run(bot, s, 'dog', { sender: B }); assert.match(T(s).at(-1), /must start with "E"/);
  await run(bot, s, 'eagle', { sender: B }); await run(bot, s, 'elephant', { sender: A }); await run(bot, s, 'tiger', { sender: B }); await run(bot, s, 'rabbit', { sender: A });
  await run(bot, s, 'tiger', { sender: B }); assert.match(T(s).at(-1), /must start with "T"|already used/);
  assert.equal(await run(bot, s, 'hi', { sender: B }), false, 'short words are plain chat');
  const c0 = bot.economy.get(A).coins; await run(bot, s, '$endchain'); assert.match(T(s).at(-1), /Chain ended/); assert.match(T(s).at(-1), /Words played: 5/);
  assert.ok(bot.economy.get(A).coins > c0, 'players with 3+ words are rewarded (capped)'); assert.equal(bot.games3._sessions.size, 0);
  assert.equal(await run(bot, s, 'zebra', { sender: B }), false);
});

test('storychain: alternate authors, compile and finish', async () => {
  const bot = sys(); const s = mkSock(); await run(bot, s, '$storychain'); assert.match(T(s).at(-1), /STORY CHAIN/);
  await run(bot, s, '$addline The hero opened the door.', { sender: A }); await run(bot, s, '$addline Then another line.', { sender: A }); assert.match(T(s).at(-1), /someone else/);
  await run(bot, s, '$addline Hi', { sender: B }); assert.match(T(s).at(-1), /5-150/);
  await run(bot, s, '$addline A dragon was waiting inside.', { sender: B }); await run(bot, s, '$addline It offered everyone tea.', { sender: C }); await run(bot, s, '$addline And they lived happily.', { sender: A });
  await run(bot, s, '$storyend'); const out = T(s).at(-1); assert.match(out, /THE STORY/); assert.match(out, /dragon was waiting/); assert.match(out, /3 player|Written by 4/);
});

test('bingo: card, draws, automatic marks, invalid and valid claims', async () => {
  const bot = sys(); const s = mkSock(); await run(bot, s, '$bingo'); await run(bot, s, '$bingocard', { sender: A }); assert.match(T(s).at(-1), /★/);
  const sess = [...bot.games3._sessions.values()][0]; const card = sess.cards[A]; assert.equal(card.flat().length, 25); assert.equal(card[2][2], 0);
  await run(bot, s, '$bingoclaim', { sender: A }); assert.match(T(s).at(-1), /No complete line/);
  await run(bot, s, '$bingodraw'); assert.match(T(s).at(-1), /Drawn: [BINGO]-\d+/); await run(bot, s, '$bingodraw', { dt: 1300 }); assert.match(T(s).at(-1), /Wait a few seconds/);
  await run(bot, s, '$bingoclaim', { sender: B }); assert.match(T(s).at(-1), /no card/);
  sess.drawn = card[0].slice(); const c0 = bot.economy.get(A).coins; await run(bot, s, '$bingoclaim', { sender: A }); assert.match(T(s).at(-1), /BINGO!/); assert.equal(bot.economy.get(A).coins, c0 + 150); assert.equal(bot.games3._sessions.size, 0);
});

test('utilities use free key-less APIs, cache, and fail politely', async () => {
  const urls = []; const fetchImpl = async (url) => { urls.push(url); const J = (v) => ({ ok: true, status: 200, json: async () => v });
    if (url.includes('geocoding-api')) return url.includes('Nowhere') ? J({}) : J({ results: [{ name: 'Lagos', country: 'Nigeria', latitude: 6.5, longitude: 3.4 }] });
    if (url.includes('open-meteo.com/v1/forecast')) return J({ current: { temperature_2m: 31, apparent_temperature: 35, relative_humidity_2m: 70, weather_code: 2, wind_speed_10m: 12 }, daily: { temperature_2m_max: [33], temperature_2m_min: [25], precipitation_probability_max: [40] } });
    if (url.includes('open.er-api.com')) return J({ result: 'success', rates: { NGN: 1500, EUR: 0.9 } });
    if (url.includes('wikipedia.org')) return url.includes('Zzzz') ? { ok: false, status: 404, json: async () => ({}) } : J({ title: 'Node.js', extract: 'Node.js is a JavaScript runtime.', content_urls: { mobile: { page: 'https://en.m.wikipedia.org/wiki/Node.js' } } });
    if (url.includes('is.gd')) return J({ shorturl: 'https://is.gd/abc' }); throw new Error('network down'); };
  const bot = sys({ fetchImpl }); const s = mkSock();
  await run(bot, s, '$weather Lagos'); assert.match(T(s).at(-1), /Lagos, Nigeria/); assert.match(T(s).at(-1), /31°C/); await run(bot, s, '$weather Nowhere'); assert.match(T(s).at(-1), /Could not find/);
  await run(bot, s, '$currency 100 usd ngn'); assert.match(T(s).at(-1), /150,000 NGN/); await run(bot, s, '$currency 5 usd xyz'); assert.match(T(s).at(-1), /Unknown currency/); const n = urls.filter((u) => u.includes('er-api')).length; await run(bot, s, '$currency 1 usd eur'); assert.equal(urls.filter((u) => u.includes('er-api')).length, n, 'rates are cached');
  await run(bot, s, '$wikipedia node.js'); assert.match(T(s).at(-1), /JavaScript runtime/); await run(bot, s, '$wiki Zzzz'); assert.match(T(s).at(-1), /No article/);
  await run(bot, s, '$shortlink https://example.com/very/long'); assert.match(T(s).at(-1), /is\.gd\/abc/); await run(bot, s, '$shortlink javascript:alert(1)'); assert.match(T(s).at(-1), /Use \$shortlink/);
  await run(bot, s, '$stopwatch'); await run(bot, s, '$stopwatch stop', { dt: 5000 }); assert.match(T(s).at(-1), /Stopped: 5s/);
  const down = sys({ fetchImpl: async () => { throw new Error('offline'); } }); const s2 = mkSock(); await run(down, s2, '$weather Lagos'); assert.match(T(s2).at(-1), /unavailable/);
});

test('moderation: antiflood config + guard, admins exempt, poll, resetwarn, groupstats, aliases', async () => {
  let admins = new Set([A]); const bot = sys({ isAdminFn: async (sock, chat, who) => ({ isSenderAdmin: admins.has(who) }) }); const s = mkSock();
  await run(bot, s, '$antiflood on', { sender: B }); assert.match(T(s).at(-1), /ADMINS ONLY/);
  await run(bot, s, '$antiflood 4', { sender: A, admin: true }); assert.match(T(s).at(-1), /limit 4/); await run(bot, s, '$antispam off', { sender: A, admin: true }); await run(bot, s, '$antiflood on', { sender: A, admin: true });
  const raw = (who, text) => ({ sock: s, message: { key: { id: `F${++mid}`, remoteJid: G }, pushName: 'x' }, chatId: G, senderId: who, isGroup: true, text }); let deleted = 0;
  for (let i = 0; i < 10; i++) { clock += 300; if (await bot.guard(raw(B, `m${i}`))) deleted++; } assert.equal(deleted, 6, 'messages above the limit are deleted'); assert.equal(s.sent.filter((m) => m.c.delete).length, 6); assert.equal(T(s).filter((x) => /SLOW DOWN/.test(x)).length, 1, 'only one warning');
  for (let i = 0; i < 12; i++) { clock += 300; assert.equal(await bot.guard(raw(A, `a${i}`)), false); }
  clock += 20000; assert.equal(await bot.guard(raw(B, 'ok')), false, 'window resets');
  await run(bot, s, '$poll Best food? | Rice | Beans | Yam'); assert.deepEqual(s.sent.at(-1).c.poll.values, ['Rice', 'Beans', 'Yam']); await run(bot, s, '$poll just one'); assert.match(T(s).at(-1), /Use \$poll/);
  fs.writeFileSync(path.join(bot.root, 'data/warnings.json'), JSON.stringify({ [G]: { [B]: 2 } }));
  await run(bot, s, '$resetwarn @b', { sender: B, mention: B }); assert.match(T(s).at(-1), /ADMINS ONLY/); await run(bot, s, '$resetwarn @b', { sender: A, admin: true, mention: B }); assert.match(T(s).at(-1), /0 warnings/); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(bot.root, 'data/warnings.json'), 'utf8'))[G], {});
  await run(bot, s, '$groupstats'); assert.match(T(s).at(-1), /Members: 3/); assert.match(T(s).at(-1), /Admins: 1/); await run(bot, s, '$members'); assert.match(T(s).at(-1), /Total: 3/); await run(bot, s, '$members', { chat: A }); assert.match(T(s).at(-1), /groups only/);
});

test('menu pages list the $ commands and no legacy dot commands remain in source', async () => {
  const bot = sys(); const s = mkSock(); for (const p of ['', ' 2', ' 3']) await run(bot, s, `$menu${p}`); const all = T(s).join('\n');
  assert.match(all, /\$settings/); assert.match(all, /\$kick/); assert.match(all, /\$weather/); assert.doesNotMatch(all, /(^|\s)\.(menu|help|kick|play)\b/);
  const root = path.resolve(__dirname, '..'); const bad = [];
  for (const dir of ['commands', 'lib', '.']) for (const f of fs.readdirSync(path.join(root, dir)).filter((n) => n.endsWith('.js'))) { const src = fs.readFileSync(path.join(root, dir, f), 'utf8'); if (/startsWith\('\.'\)|case userMessage[^:]*'\.(kick|ban|menu|help|play|sticker)'/.test(src)) bad.push(`${dir}/${f}`); if (/newsletter@|forwardedNewsletter|whatsapp\.com\/channel|mruniquehacker|MR UNIQUE/i.test(src)) bad.push(`${dir}/${f} (channel/branding)`); }
  assert.deepEqual(bad, []);
});
