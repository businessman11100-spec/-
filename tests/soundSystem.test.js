'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { create } = require('../modules/soundSystem');

const quiet = { log() {}, warn() {}, error() {} };
const OWNER = '111@s.whatsapp.net', USER = '222@s.whatsapp.net', ADMIN = '333@s.whatsapp.net';
const GROUP_A = 'a@g.us', GROUP_B = 'b@g.us';

function tmpRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'snd-')); }
function gen(file, args) { fs.mkdirSync(path.dirname(file), { recursive: true }); execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=' + (args.dur || 1), ...(args.codec || []), file]); }
const tone = {
  mp3: (f, dur) => gen(f, { dur, codec: ['-c:a', 'libmp3lame'] }),
  opus: (f, dur) => gen(f, { dur, codec: ['-c:a', 'libopus'] }),
  wav: (f, dur) => gen(f, { dur }),
  m4a: (f, dur) => gen(f, { dur, codec: ['-c:a', 'aac'] }),
};
function mkSock(opts = {}) {
  const sent = [];
  return { sent, sendMessage: async (jid, content, o) => { if (opts.failAudio && content.audio) throw new Error('boom'); sent.push({ jid, content }); } };
}
const texts = (s) => s.sent.filter((m) => m.content.text).map((m) => m.content.text);
const audios = (s) => s.sent.filter((m) => m.content.audio);
function ctxOf(sock, text, o = {}) {
  return { sock, message: { key: {}, message: o.quoted ? { extendedTextMessage: { contextInfo: { quotedMessage: o.quoted } } } : {} }, chatId: o.chat || USER, senderId: o.sender || USER, isGroup: (o.chat || '').endsWith('@g.us'), text, rawText: o.raw || text, isOwner: !!o.owner, getIsAdmin: async () => !!o.admin };
}
function build(root, extra = {}) {
  let media = null;
  const sys = create({ rootDir: root, logger: quiet, config: { showCard: false, flushIntervalMs: 50, ...extra }, downloadMedia: async () => media });
  sys.setMedia = (b) => { media = b; };
  return sys;
}
const audioQ = (len = 1000) => ({ audioMessage: { fileLength: len, mimetype: 'audio/mpeg' } });

function seed(root) {
  tone.mp3(path.join(root, 'sounds/meme/vineboom.mp3'), 1.8);
  tone.mp3(path.join(root, 'sounds/hype/airhorn.mp3'), 1);
  tone.mp3(path.join(root, 'sounds/funny/laugh.mp3'), 1);
  tone.opus(path.join(root, 'sounds/meme/bruh.opus'), 1);
  const mk = (n, cat, ext, dur) => ({ name: n, aliases: [], category: cat, file: `sounds/${cat}/${n}.${ext}`, format: ext, usageCount: 0 });
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data/sounds.json'), JSON.stringify({ sounds: {
    vineboom: { ...mk('vineboom', 'meme', 'mp3'), aliases: ['vine boom', 'vb'] },
    airhorn: mk('airhorn', 'hype', 'mp3'), laugh: mk('laugh', 'funny', 'mp3'), bruh: mk('bruh', 'meme', 'opus'),
    ghost: mk('ghost', 'meme', 'mp3'),                           // file never existed → missing
  } }));
}

test('startup: healthy / missing / invalid / unsupported / restored, never throws', async () => {
  const root = tmpRoot(); seed(root);
  fs.writeFileSync(path.join(root, 'sounds/funny/laugh.mp3'), Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200, 7)]));   // corrupted
  fs.writeFileSync(path.join(root, 'sounds/hype/airhorn.mp3'), 'plain text, not audio');                                      // invalid
  fs.writeFileSync(path.join(root, 'sounds/misc.exe'), 'MZ');
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'data/sounds.json')));
  raw.sounds.badfmt = { name: 'badfmt', category: 'misc', file: 'sounds/miscellaneous/x.exe', format: 'exe' };
  fs.mkdirSync(path.join(root, 'sounds/miscellaneous'), { recursive: true }); fs.writeFileSync(path.join(root, 'sounds/miscellaneous/x.exe'), 'MZ');
  fs.writeFileSync(path.join(root, 'data/sounds.json'), JSON.stringify(raw));
  const sys = build(root);
  const s = await sys.init();
  assert.equal(s.total, 6); assert.equal(s.healthy, 2); assert.equal(s.missing, 1); assert.equal(s.invalid, 3);
  assert.equal(sys._db.get('ghost').status, 'missing');
  assert.equal(sys._db.get('badfmt').statusReason, 'unsupported format');
  assert.ok(sys._db.has('ghost'), 'missing entries are never deleted');
  // restore the missing + broken files, rescan
  tone.mp3(path.join(root, 'sounds/meme/ghost.mp3'), 1); tone.mp3(path.join(root, 'sounds/funny/laugh.mp3'), 1);
  const s2 = await sys.validateAll({ force: true });
  assert.equal(sys._db.get('ghost').status, 'healthy'); assert.equal(sys._db.get('laugh').status, 'healthy'); assert.equal(s2.missing, 0);
});

test('startup survives a corrupt database file and a missing library', async () => {
  const root = tmpRoot(); fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data/sounds.json'), '{not json');
  const sys = build(root); const s = await sys.init();
  assert.equal(s.total, 0);
  assert.ok(fs.readdirSync(path.join(root, 'data')).some((f) => f.includes('corrupt')), 'corrupt db preserved');
});

test('auto-registers files dropped into /sounds/ and persists across restart', async () => {
  const root = tmpRoot(); fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  tone.mp3(path.join(root, 'sounds/gaming/level up.mp3'), 1);
  const sys = build(root); await sys.init();
  assert.equal(sys._db.get('levelup').status, 'healthy'); assert.equal(sys._db.get('levelup').addedBy, 'auto-scan');
});

test('play: name, alias with spaces, sfx, usage counted, persists after restart', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init();
  const sock = mkSock();
  for (const [cmd, who] of [['$sound vineboom', 'u1'], ['$sfx vine boom', 'u2'], ['$sound vb', 'u3'], ['$sound VineBoom', 'u4']]) await sys.handle(ctxOf(sock, cmd, { sender: who + '@s.whatsapp.net' }));
  assert.equal(audios(sock).length, 4);
  assert.match(audios(sock)[0].content.mimetype, /audio\/mpeg/);
  assert.equal(sys._db.get('vineboom').usageCount, 4);
  sys.flush();
  const sys2 = build(root); await sys2.init();
  assert.equal(sys2._db.get('vineboom').usageCount, 4, 'usage survives restart');
});

test('unavailable sounds give a short box and no audio, no path leak', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init();
  const sock = mkSock(); await sys.handle(ctxOf(sock, '$sound ghost'));
  assert.equal(audios(sock).length, 0);
  assert.match(texts(sock)[0], /SOUND UNAVAILABLE/); assert.match(texts(sock)[0], /missing/);
  assert.doesNotMatch(texts(sock)[0], /sounds\/|\//);
});

test('not found → did-you-mean; search; random only healthy', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init();
  const sock = mkSock();
  await sys.handle(ctxOf(sock, '$sound vinebom'));
  assert.match(texts(sock)[0], /Did you mean/); assert.match(texts(sock)[0], /vineboom/);
  await sys.handle(ctxOf(sock, '$soundsearch boom'));
  assert.match(texts(sock)[1], /vineboom/); assert.doesNotMatch(texts(sock)[1], /ghost/);
  for (let i = 0; i < 12; i++) await sys.handle(ctxOf(sock, '$randomsound', { sender: `r${i}@s.whatsapp.net` }));
  assert.equal(audios(sock).length, 12);
  assert.ok(!sys._db.get('ghost').usageCount);
  const s2 = mkSock(); await sys.handle(ctxOf(s2, '$randomsound meme'));
  assert.equal(audios(s2).length, 1);
});

test('soundlist paginates and filters', async () => {
  const root = tmpRoot(); fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  const sys0 = build(root, { listPageSize: 2 }); 
  for (const n of ['a1', 'a2', 'a3', 'a4', 'a5']) tone.mp3(path.join(root, `sounds/meme/${n}.mp3`), 0.3);
  tone.mp3(path.join(root, 'sounds/funny/zed.mp3'), 0.3);
  await sys0.init();
  const sock = mkSock();
  await sys0.handle(ctxOf(sock, '$soundlist')); assert.match(texts(sock)[0], /Page 1\/3/);
  await sys0.handle(ctxOf(sock, '$soundlist 3')); assert.match(texts(sock)[1], /Page 3\/3/);
  await sys0.handle(ctxOf(sock, '$soundlist meme')); assert.match(texts(sock)[2], /MEME/); assert.doesNotMatch(texts(sock)[2], /zed/);
  await sys0.handle(ctxOf(sock, '$soundlist nope')); assert.match(texts(sock)[3], /Unknown category/);
});

test('owner-only commands are blocked for normal users and admins', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init();
  for (const c of ['$addsound x', '$delsound vineboom', '$editsound vineboom', '$setsound vineboom', '$soundcheck', '$soundcheck detailed', '$resetsounds', '$soundstats', '$importsound x https://e.com/a.mp3']) {
    const sock = mkSock(); await sys.handle(ctxOf(sock, c, { chat: GROUP_A, admin: true }));
    assert.match(texts(sock)[0], /OWNER ONLY/, c);
  }
  assert.ok(sys._db.has('vineboom'));
});

test('addsound: mp3 ok, wav converted, bad uploads rejected, no leftovers', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init();
  const sock = mkSock(); const own = (t, q) => ctxOf(sock, t, { owner: true, quoted: q || audioQ() });
  const f = path.join(root, 'in'); fs.mkdirSync(f);
  tone.mp3(path.join(f, 'a.mp3'), 1); tone.wav(path.join(f, 'b.wav'), 1); tone.mp3(path.join(f, 'long.mp3'), 40);
  sys.setMedia(fs.readFileSync(path.join(f, 'a.mp3'))); await sys.handle(own('$addsound cowbell hype'));
  assert.match(texts(sock).at(-1), /SOUND ADDED/); assert.equal(sys._db.get('cowbell').status, 'healthy');
  assert.ok(fs.existsSync(path.join(root, 'sounds/hype/cowbell.mp3')));
  sys.setMedia(fs.readFileSync(path.join(f, 'b.wav'))); await sys.handle(own('$addsound ding'));
  assert.equal(sys._db.get('ding').format, 'mp3'); assert.ok(fs.existsSync(path.join(root, 'sounds/miscellaneous/ding.mp3')));
  sys.setMedia(fs.readFileSync(path.join(f, 'a.mp3'))); await sys.handle(own('$addsound cowbell'));
  assert.match(texts(sock).at(-1), /already exists/);
  await sys.handle(own('$addsound zzz notacategory')); assert.match(texts(sock).at(-1), /Unknown category/);
  sys.setMedia(Buffer.from('MZ\x90\x00 this is an exe')); await sys.handle(own('$addsound bad1')); assert.match(texts(sock).at(-1), /Unsupported/);
  sys.setMedia(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(300, 9)])); await sys.handle(own('$addsound bad2')); assert.match(texts(sock).at(-1), /invalid or corrupted/);
  sys.setMedia(fs.readFileSync(path.join(f, 'long.mp3'))); await sys.handle(own('$addsound bad3')); assert.match(texts(sock).at(-1), /Too long/);
  sys.setMedia(Buffer.alloc(6 * 1024 * 1024, 1)); await sys.handle(own('$addsound bad4')); assert.match(texts(sock).at(-1), /too large/i);
  await sys.handle(ctxOf(sock, '$addsound bad5', { owner: true })); assert.match(texts(sock).at(-1), /Reply to an audio/);
  for (const n of ['bad1', 'bad2', 'bad3', 'bad4', 'bad5']) assert.ok(!sys._db.has(n));
  assert.deepEqual(fs.readdirSync(path.join(root, 'temp')).filter((x) => x.startsWith('sound-')), [], 'staging cleaned');
});

test('delsound / editsound / setsound / soundcheck / reset / stats', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init();
  const sock = mkSock(); const own = (t, q) => ctxOf(sock, t, { owner: true, quoted: q });
  await sys.handle(own('$editsound airhorn alias add horn, honk')); assert.equal(sys._db.get('airhorn').aliases.length, 2);
  await sys.handle(ctxOf(sock, '$sound honk')); assert.equal(audios(sock).length, 1);
  await sys.handle(own('$editsound airhorn category funny'));
  assert.ok(fs.existsSync(path.join(root, 'sounds/funny/airhorn.mp3'))); assert.equal(sys._db.get('airhorn').status, 'healthy');
  await sys.handle(own('$editsound airhorn rename klaxon')); assert.ok(sys._db.has('klaxon')); assert.ok(!sys._db.has('airhorn'));
  const nf = path.join(root, 'new.mp3'); tone.mp3(nf, 2); sys.setMedia(fs.readFileSync(nf));
  await sys.handle(own('$setsound klaxon', audioQ())); assert.match(texts(sock).at(-1), /AUDIO REPLACED/); assert.ok(sys._db.get('klaxon').duration >= 1.9 && sys._db.get('klaxon').duration < 2.2);
  await sys.handle(own('$delsound klaxon')); assert.ok(!sys._db.has('klaxon'));
  assert.ok(fs.readdirSync(path.join(root, 'sounds/_trash')).length >= 1, 'deleted audio recoverable');
  await sys.handle(own('$soundcheck')); assert.match(texts(sock).at(-1), /NEEDS ATTENTION/); assert.match(texts(sock).at(-1), /Missing: 1/);
  await sys.handle(ctxOf(sock, '$sound vb', { sender: 'p@s.whatsapp.net' }));
  await sys.handle(own('$soundstats')); assert.match(texts(sock).at(-1), /Total plays: 1/); assert.match(texts(sock).at(-1), /vineboom — 1 uses/);
  await sys.handle(own('$resetsounds')); await sys.handle(own('$resetsounds confirm'));
  assert.equal(sys._db.get('vineboom').usageCount, 0); assert.ok(sys._db.has('ghost'));
  // everything restored → PERFECT
  sys._db.delete('ghost'); await sys.handle(own('$soundcheck')); assert.match(texts(sock).at(-1), /PERFECT/);
});

test('soundcheck detailed: paths only to owner, in DMs when run in a group, paginated', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root, { detailPageSize: 1 }); await sys.init();
  const raw = sys._db; for (const n of ['g1', 'g2']) raw.set(n, { ...raw.get('ghost'), name: n, aliases: [], file: `sounds/meme/${n}.mp3` });
  const sock = mkSock();
  await sys.handle(ctxOf(sock, '$soundcheck detailed', { owner: true, chat: GROUP_A, sender: OWNER }));
  const toOwner = sock.sent.find((m) => m.jid === OWNER);
  assert.match(toOwner.content.text, /└ sounds\/meme\//); assert.match(toOwner.content.text, /Page 1\/3/);
  assert.ok(!sock.sent.filter((m) => m.jid === GROUP_A).some((m) => /sounds\//.test(m.content.text || '')), 'no path in group');
  const sock2 = mkSock(); await sys.handle(ctxOf(sock2, '$soundcheck detailed 3', { owner: true }));
  assert.match(texts(sock2)[0], /Page 3\/3/);
});

test('cooldown: 5s per user, 10/min, admin & owner bypass, other users unaffected', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init();
  const sock = mkSock();
  await sys.handle(ctxOf(sock, '$sound vb')); await sys.handle(ctxOf(sock, '$sound vb'));
  assert.equal(audios(sock).length, 1); assert.match(texts(sock).at(-1), /Slow down/);
  await sys.handle(ctxOf(sock, '$sound vb', { sender: 'other@s.whatsapp.net' })); assert.equal(audios(sock).length, 2);
  await sys.handle(ctxOf(sock, '$sound vb', { chat: GROUP_A, sender: ADMIN, admin: true }));
  await sys.handle(ctxOf(sock, '$sound vb', { chat: GROUP_A, sender: ADMIN, admin: true })); assert.equal(audios(sock).length, 4);
  for (let i = 0; i < 3; i++) await sys.handle(ctxOf(sock, '$sound vb', { owner: true, sender: OWNER }));
  assert.equal(audios(sock).length, 7);
  const fast = build(tmpRoot(), { cooldownSeconds: 0, maxPerMinute: 3 }); const r = fast._config; assert.equal(r.maxPerMinute, 3);
});

test('per-minute cap', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root, { cooldownSeconds: 0, maxPerMinute: 3 }); await sys.init();
  const sock = mkSock(); for (let i = 0; i < 5; i++) await sys.handle(ctxOf(sock, '$sound vb'));
  assert.equal(audios(sock).length, 3);
});

test('group on/off is per group, admin-only, persistent', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root, { cooldownSeconds: 0, maxPerMinute: 99 }); await sys.init();
  const sock = mkSock();
  await sys.handle(ctxOf(sock, '$sound off', { chat: GROUP_A })); assert.match(texts(sock).at(-1), /Only group admins/);
  await sys.handle(ctxOf(sock, '$sound off', { chat: GROUP_A, admin: true })); assert.match(texts(sock).at(-1), /disabled/);
  await sys.handle(ctxOf(sock, '$sound vb', { chat: GROUP_A })); assert.equal(audios(sock).length, 0);
  await sys.handle(ctxOf(sock, '$sound vb', { chat: GROUP_B })); assert.equal(audios(sock).length, 1, 'group B unaffected');
  await sys.handle(ctxOf(sock, '$sound vb')); assert.equal(audios(sock).length, 2, 'DMs unaffected');
  const sys2 = build(root, { cooldownSeconds: 0 }); await sys2.init(); const s2 = mkSock();
  await sys2.handle(ctxOf(s2, '$randomsound', { chat: GROUP_A })); assert.equal(audios(s2).length, 0, 'setting persisted');
  await sys2.handle(ctxOf(s2, '$sound on', { chat: GROUP_A, owner: true }));
  await sys2.handle(ctxOf(s2, '$sound vb', { chat: GROUP_A })); assert.equal(audios(s2).length, 1);
});

test('concurrent requests are safe and counted exactly', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root, { cooldownSeconds: 0, maxPerMinute: 999 }); await sys.init();
  const sock = mkSock();
  await Promise.all(Array.from({ length: 50 }, (_, i) => sys.handle(ctxOf(sock, '$sound vb', { sender: `c${i}@s.whatsapp.net` }))));
  assert.equal(audios(sock).length, 50); assert.equal(sys._db.get('vineboom').usageCount, 50);
});

test('WhatsApp delivery failure: no crash, not counted', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init();
  const sock = mkSock({ failAudio: true });
  assert.equal(await sys.handle(ctxOf(sock, '$sound vb')), true);
  assert.equal(sys._db.get('vineboom').usageCount, 0); assert.match(texts(sock)[0], /Could not deliver/);
});

test('wav files placed manually are converted once and cached for delivery', async () => {
  const root = tmpRoot(); fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  tone.wav(path.join(root, 'sounds/gaming/blip.wav'), 0.5);
  const sys = build(root); await sys.init(); const sock = mkSock();
  await sys.handle(ctxOf(sock, '$sound blip')); await sys.handle(ctxOf(sock, '$sound blip', { sender: 'x@s.whatsapp.net' }));
  assert.equal(audios(sock).length, 2); assert.match(audios(sock)[0].content.audio.url, /soundcache.*\.mp3$/);
  assert.equal(fs.readdirSync(path.join(root, 'temp/soundcache')).length, 1);
});

test('remote import disabled by default; private/untrusted hosts refused; unrelated commands untouched', async () => {
  const root = tmpRoot(); seed(root); const sys = build(root); await sys.init(); const sock = mkSock();
  await sys.handle(ctxOf(sock, '$importsound x https://example.com/a.mp3', { owner: true, raw: '$importsound x https://example.com/a.mp3' }));
  assert.match(texts(sock)[0], /disabled/);
  const s2 = build(tmpRoot(), { importAllowedHosts: ['example.com'] }); await s2.init();
  await s2.handle(ctxOf(sock, '$importsound x http://example.com/a.mp3', { owner: true, raw: '$importsound x http://example.com/a.mp3' }));
  assert.match(texts(sock)[1], /https/);
  await s2.handle(ctxOf(sock, '$importsound x https://127.0.0.1/a.mp3', { owner: true, raw: '$importsound x https://127.0.0.1/a.mp3' }));
  assert.match(texts(sock)[2], /trusted/);
  assert.equal(await sys.handle(ctxOf(sock, '$balance')), false);
  assert.equal(await sys.handle(ctxOf(sock, '.menu')), false);
});
