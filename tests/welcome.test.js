'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, msg, fs, path, sleep } = require('./helpers');
const W = require('../modules/welcome');

const G1 = '111@g.us', G2 = '222@g.us', OWNER_JID = '2348011111111@s.whatsapp.net';
async function ready() { const s = await boot(); const A = await s.signup('w@example.com'); const t = await s.connect(A, 'w@example.com', '2348011111111'); await s.call('POST', '/api/v2/bot/power', { on: true }, A); const sock = s.factory.last(t.id).sock; return { s, A, t, sock, join: (chat, ids, action = 'add') => s.app.runtime.groupUpdate(t.id, sock, { id: chat, action, participants: ids }), cmd: (chat, text) => { s.clock.t += 2500; return s.app.runtime.process(t.id, sock, msg(chat, text, OWNER_JID)); } }; }
const last = (sock) => sock.sent[sock.sent.length - 1].c;

test('every newcomer is welcomed automatically with a styled card, their photo, and a mention', async () => {
  const r = await ready(); try {
    await r.join(G1, ['2348099999999@s.whatsapp.net']); const c = last(r.sock);
    assert.match(c.caption, /WELCOME/); assert.match(c.caption, /@2348099999999/); assert.match(c.caption, /Group ▸ Test Group/); assert.match(c.caption, /Member ▸ #7/); assert.match(c.caption, /Bot ▸ My Bot/); assert.match(c.caption, /Send \$menu to begin/);
    assert.deepEqual(c.mentions, ['2348099999999@s.whatsapp.net']); assert.match(c.image.url, /^https:\/\/pps\.whatsapp\.net\/2348099999999/, 'uses the newcomer\'s profile photo'); assert.doesNotMatch(c.caption, /\{|\}/, 'no raw placeholders');
    r.sock.sent.length = 0; await r.join(G1, ['nopic1@s.whatsapp.net']); assert.match(last(r.sock).image.url, /111%40g\.us/, 'falls back to the group photo');
    r.sock.sent.length = 0; await r.join(G1, ['nopic2@s.whatsapp.net']); const pics = []; r.sock.profilePictureUrl = async () => { throw new Error('none'); }; r.sock.sent.length = 0; await r.join(G1, ['nopic3@s.whatsapp.net']); assert.ok(last(r.sock).text && !last(r.sock).image, 'text only when there is no photo at all');
    r.sock.sent.length = 0; await r.join(G1, ['a@s.whatsapp.net', 'b@s.whatsapp.net', 'c@s.whatsapp.net']); assert.equal(r.sock.sent.length, 1, 'several joiners get ONE message'); assert.equal(last(r.sock).mentions.length, 3); assert.match(last(r.sock).text, /@a, @b, @c/);
    r.sock.sent.length = 0; await r.join(G1, [`2348011111111@s.whatsapp.net`]); r.sock.user = { id: '2348011111111:7@s.whatsapp.net' }; r.sock.sent.length = 0; await r.join(G1, ['2348011111111@s.whatsapp.net']); assert.equal(r.sock.sent.length, 0, 'the bot itself is never welcomed');
  } finally { r.s.close(); }
});

test('switches: per group, for all groups, bot off, module off, and goodbye', async () => {
  const r = await ready(); try {
    r.sock.sent.length = 0; await r.cmd(G1, '$welcome off'); r.sock.sent.length = 0; await r.join(G1, ['x1@s.whatsapp.net']); assert.equal(r.sock.sent.length, 0, 'this group opted out'); await r.join(G2, ['x2@s.whatsapp.net']); assert.equal(r.sock.sent.length, 1, 'other groups still welcome');
    await r.cmd(G1, '$welcome auto'); r.sock.sent.length = 0; await r.join(G1, ['x3@s.whatsapp.net']); assert.equal(r.sock.sent.length, 1);
    await r.s.call('POST', '/api/v2/settings', { welcomeAll: false }, (await r.s.call('POST', '/api/v2/auth/login', { email: 'w@example.com', password: 'correct horse 9' })).json.token); r.sock.sent.length = 0; await r.join(G2, ['x4@s.whatsapp.net']); assert.equal(r.sock.sent.length, 0, 'automatic welcome switched off');
    await r.cmd(G2, '$welcome on'); r.sock.sent.length = 0; await r.join(G2, ['x5@s.whatsapp.net']); assert.equal(r.sock.sent.length, 1, 'a group can still switch it on itself');
    r.sock.sent.length = 0; await r.join(G2, ['x6@s.whatsapp.net'], 'remove'); assert.equal(r.sock.sent.length, 0, 'goodbye is off by default'); await r.cmd(G2, '$goodbye on'); r.sock.sent.length = 0; await r.join(G2, ['x6@s.whatsapp.net'], 'remove'); assert.match(last(r.sock).text, /GOODBYE/); assert.ok(!last(r.sock).image, 'goodbye has no picture');
    const t = r.t; t.settings.botOn = false; r.sock.sent.length = 0; await r.join(G2, ['x7@s.whatsapp.net']); assert.equal(r.sock.sent.length, 0, 'bot OFF = silent'); t.settings.botOn = true; t.modules.welcome.enabled = false; await r.join(G2, ['x8@s.whatsapp.net']); assert.equal(r.sock.sent.length, 0, 'module OFF = silent'); t.modules.welcome.enabled = true;
  } finally { r.s.close(); }
});

test('your own words, links, picture and the $welcome test preview', async () => {
  const r = await ready(); try {
    const T = (await r.s.call('POST', '/api/v2/auth/login', { email: 'w@example.com', password: 'correct horse 9' })).json.token; const set = (b) => r.s.call('POST', '/api/v2/settings', b, T);
    for (const bad of [{ welcomeLinks: [{ label: 'Bot', url: 'javascript:alert(1)' }] }, { welcomeLinks: [{ label: 'Bot', url: 'not a url' }] }, { welcomeLinks: [{ label: '', url: 'https://x.example.com' }] }, { welcomeLinks: Array.from({ length: 4 }, () => ({ label: 'a', url: 'https://a.example.com' })) }, { welcomeText: 'x'.repeat(801) }, { welcomeImageMode: 'banner' }, { welcomeImage: 'javascript:alert(1)' }]) assert.equal((await set(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
    const png = 'data:image/png;base64,' + Buffer.from('fakepng').toString('base64'); assert.equal((await set({ welcomeText: '🎉 Hi {name}! You are #{count} in {group}.\n{links}', welcomeLinks: [{ label: 'WEB BOT', url: 'https://bot.example.com' }, { label: 'Channel', url: 'https://t.me/mybot' }], welcomeImageMode: 'custom', welcomeImage: png })).status, 200);
    r.sock.sent.length = 0; await r.join(G1, ['2348077777777@s.whatsapp.net']); const c = last(r.sock); assert.equal(c.caption, '🎉 Hi @2348077777777! You are #7 in Test Group.\n┃ 🔗 WEB BOT ▸ https://bot.example.com\n┃ 🔗 Channel ▸ https://t.me/mybot'); assert.ok(Buffer.isBuffer(c.image) && c.image.toString() === 'fakepng', 'your own picture is used');
    const view = (await r.s.call('GET', '/api/v2/settings', undefined, T)).json; assert.equal(view.hasWelcomeImage, true); assert.ok(!JSON.stringify(view).includes('base64,'), 'the big image is never sent back to the browser'); assert.equal(view.defaults.welcome, W.DEFAULT_WELCOME);
    await set({ welcomeImageMode: 'none' }); r.sock.sent.length = 0; await r.join(G1, ['y@s.whatsapp.net']); assert.ok(!last(r.sock).image); await set({ welcomeText: '' });
    await r.cmd(G1, '$welcome set Hello {name}, rules: be kind'); r.sock.sent.length = 0; await r.join(G1, ['z@s.whatsapp.net']); assert.match(last(r.sock).text, /^Hello @z, rules: be kind$/, 'a group can have its own text'); await r.cmd(G1, '$welcome reset'); r.sock.sent.length = 0; await r.join(G1, ['z2@s.whatsapp.net']); assert.match(last(r.sock).text, /WELCOME/);
    r.sock.sent.length = 0; await r.cmd(G1, '$welcome test'); assert.match(last(r.sock).text, new RegExp(`@${OWNER_JID.split('@')[0]}`), 'the preview greets the person who asked'); r.sock.sent.length = 0; await r.cmd('private@s.whatsapp.net', '$welcome test'); assert.ok(!r.sock.sent.some((x) => /WELCOME ┃/.test((x.c.text || '') + (x.c.caption || ''))));
    await r.cmd(G1, '$welcome set ' + 'x'.repeat(900)); assert.match(last(r.sock).text, /too long/);
  } finally { r.s.close(); }
});

test('template engine: placeholders, links block, unknown words untouched', () => {
  const o = { names: ['@a', '@b'], group: 'G', count: 5, bot: 'B', prefix: '!', links: [{ label: 'X', url: 'https://x.example.com' }], now: new Date('2026-01-01T09:30:00Z') };
  assert.equal(W.render('{name}|{group}|{count}|{bot}|{prefix}|{time}|{keep} {links}', o), '@a, @b|G|5|B|!|09:30 UTC|{keep} ┃ 🔗 X ▸ https://x.example.com'); assert.ok(!W.render(W.DEFAULT_WELCOME, { ...o, links: [] }).includes('\n\n'), 'no empty gap when there are no links');
  assert.deepEqual(W.cleanLinks([], (m) => new Error(m)), []); assert.throws(() => W.cleanLinks([{ label: 'a', url: 'ftp://x.example.com' }], (m) => new Error(m)), /https/);
});
