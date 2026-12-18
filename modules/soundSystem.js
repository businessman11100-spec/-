'use strict';
/**
 * Sound Effects / Soundboard system for Knightbot-MD.
 * Source of truth: local /sounds/ library + data/sounds.json.
 * No runtime scraping. Only system ffmpeg/ffprobe (already required by the bot) + Node built-ins.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const https = require('https');
const dns = require('dns');
const { execFile } = require('child_process');

const DEFAULTS = {
  prefix: '$',
  categories: ['funny', 'meme', 'hype', 'reaction', 'gaming', 'emotional', 'miscellaneous'],
  defaultCategory: 'miscellaneous',
  maxFileBytes: 5 * 1024 * 1024,
  maxDurationSec: 30,
  cooldownSeconds: 5,
  maxPerMinute: 10,
  listPageSize: 20,
  detailPageSize: 10,
  validateConcurrency: 8,
  flushIntervalMs: 5000,
  deepDecodeCheck: true,
  autoRegisterNewFiles: true,
  showCard: true,
  importAllowedHosts: [], // remote import is DISABLED until the owner lists trusted hosts here
  importTimeoutMs: 15000,
};
const SUPPORTED = ['mp3', 'ogg', 'opus', 'wav', 'm4a'];
const RESERVED = new Set(['on', 'off', 'list', 'help']);
const COMMANDS = new Set(['sound', 'sfx', 'soundlist', 'sounds', 'soundsearch', 'randomsound',
  'addsound', 'importsound', 'delsound', 'editsound', 'setsound', 'soundcheck', 'resetsounds', 'soundstats']);
const OWNER_ONLY = new Set(['addsound', 'importsound', 'delsound', 'editsound', 'setsound', 'soundcheck', 'resetsounds', 'soundstats']);
const CAT_EMOJI = { funny: '😂', meme: '💀', hype: '🔥', reaction: '😱', gaming: '🎮', emotional: '❤️', miscellaneous: '🎵' };

class SoundError extends Error {
  constructor(code, userMessage) { super(userMessage || code); this.code = code; this.userMessage = userMessage || code; }
}

const normalize = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
const titleCase = (s) => String(s).replace(/\b\w/g, (c) => c.toUpperCase());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Detect container from magic bytes. Returns 'mp3' | 'ogg' | 'wav' | 'm4a' | null */
function detectFormat(b) {
  if (!b || b.length < 4) return null;
  if (b.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.length >= 12 && b.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (b.length >= 8 && b.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  if (b.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && ((b[1] >> 1) & 3) !== 0) return 'mp3';
  return null;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
}

function run(bin, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

const exitFlushers = new Set();
process.on('exit', () => { for (const f of exitFlushers) f(); });

function createSoundSystem(options = {}) {
  const root = options.rootDir || path.resolve(__dirname, '..');
  const log = options.logger || console;
  const soundsDir = path.join(root, 'sounds');
  const dbFile = path.join(root, 'data', 'sounds.json');
  const settingsFile = path.join(root, 'data', 'soundSettings.json');
  const cfgFile = path.join(root, 'data', 'soundConfig.json');
  const tempRoot = path.join(root, 'temp');
  const cacheDir = path.join(tempRoot, 'soundcache');
  const trashDir = path.join(soundsDir, '_trash');

  let cfg = { ...DEFAULTS };
  try { cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), ...(options.config || {}) }; }
  catch (e) { if (e.code !== 'ENOENT') log.error('[SOUND SYSTEM] soundConfig.json unreadable, using defaults:', e.message); cfg = { ...DEFAULTS, ...(options.config || {}) }; }
  const tag = (m) => `[SOUND SYSTEM] ${m}`;

  const db = new Map();          // name -> entry
  const aliasIdx = new Map();    // normalized alias -> name
  let groupSettings = { groups: {} };
  let dirty = false, flushTimer = null, readyPromise = null, chain = Promise.resolve();
  let probeAvailable = null, warnedNoProbe = false;
  const rate = new Map();
  const disabledNotice = new Map();
  const inflightConvert = new Map();
  let pendingReset = new Map();

  const withLock = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };

  // ---------- persistence ----------
  function atomicWrite(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, data);
    try { if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`); } catch (_) { /* best effort */ }
    fs.renameSync(tmp, file);
  }
  function flushNow() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    if (!dirty) return;
    try { atomicWrite(dbFile, JSON.stringify({ version: 1, sounds: Object.fromEntries(db) }, null, 2)); dirty = false; }
    catch (e) { log.error(tag(`Database write failed: ${e.message}`)); }
  }
  function markDirty() {
    dirty = true;
    if (!flushTimer) { flushTimer = setTimeout(flushNow, cfg.flushIntervalMs); if (flushTimer.unref) flushTimer.unref(); }
  }
  function saveSettings() { try { atomicWrite(settingsFile, JSON.stringify(groupSettings, null, 2)); } catch (e) { log.error(tag(`Settings write failed: ${e.message}`)); } }

  function rebuildIndex() {
    aliasIdx.clear();
    for (const e of db.values()) for (const a of e.aliases) aliasIdx.set(a, e.name);
  }
  function sanitizeEntry(raw, keyHint) {
    const name = normalize(raw.name || keyHint);
    if (!name || !raw.file) return null;
    const file = String(raw.file).replace(/\\/g, '/');
    const ext = path.extname(file).slice(1).toLowerCase();
    const parts = file.split('/');
    const category = normalize(raw.category) || (parts.length >= 3 ? normalize(parts[parts.length - 2]) : cfg.defaultCategory);
    return {
      name,
      aliases: [...new Set((raw.aliases || []).map(normalize).filter((a) => a && a !== name))],
      category, file, format: raw.format || ext, codec: raw.codec || null,
      duration: typeof raw.duration === 'number' ? raw.duration : null,
      size: raw.size ?? null, mtimeMs: raw.mtimeMs ?? null,
      dateAdded: raw.dateAdded || new Date().toISOString(),
      addedBy: raw.addedBy || 'manual',
      usageCount: Number.isFinite(raw.usageCount) ? raw.usageCount : 0,
      status: ['healthy', 'missing', 'invalid'].includes(raw.status) ? raw.status : 'invalid',
      statusReason: raw.statusReason || null,
    };
  }
  function loadDb() {
    const tryRead = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
    let data = null;
    try { data = tryRead(dbFile); }
    catch (e) {
      if (e.code !== 'ENOENT') {
        log.error(tag(`sounds.json unreadable (${e.message}); trying backup`));
        try { fs.copyFileSync(dbFile, `${dbFile}.corrupt-${Date.now()}`); } catch (_) {}
        try { data = tryRead(`${dbFile}.bak`); } catch (_) { log.error(tag('No usable backup; starting with an empty library (corrupt file preserved).')); }
      }
    }
    db.clear();
    const src = data && (data.sounds || data);
    const list = Array.isArray(src) ? src : Object.entries(src || {}).map(([k, v]) => ({ ...v, name: v.name || k }));
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const e = sanitizeEntry(raw, raw.name);
      if (e && !db.has(e.name)) db.set(e.name, e); else if (e) log.warn(tag(`Duplicate sound name ignored: ${e.name}`));
    }
    rebuildIndex();
  }
  function loadSettings() {
    try { groupSettings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); if (!groupSettings.groups) groupSettings.groups = {}; }
    catch (e) { groupSettings = { groups: {} }; if (e.code !== 'ENOENT') log.error(tag(`soundSettings.json unreadable: ${e.message}`)); }
  }
  function ensureDirs() {
    for (const c of cfg.categories) fs.mkdirSync(path.join(soundsDir, c), { recursive: true });
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.mkdirSync(tempRoot, { recursive: true });
  }

  // ---------- lookup ----------
  const resolve = (input) => { const n = normalize(input); if (!n) return null; return db.get(n) || db.get(aliasIdx.get(n)) || null; };
  const isTaken = (n, exceptName) => { const o = db.get(n) || db.get(aliasIdx.get(n)); return !!o && o.name !== exceptName; };
  const displayName = (e) => titleCase(e.name.replace(/(boom|horn|drop|scratch|damage|hit|up|over|complete)$/i, ' $1').trim());
  const label = (e) => displayName(e);
  const healthyList = (cat) => [...db.values()].filter((e) => e.status === 'healthy' && (!cat || e.category === cat)).sort((a, b) => a.name.localeCompare(b.name));
  const catOrder = () => { const known = cfg.categories; const extra = [...new Set([...db.values()].map((e) => e.category))].filter((c) => !known.includes(c)); return [...known, ...extra]; };

  function suggestions(input, limit = 3) {
    const n = normalize(input); if (!n) return [];
    const scored = new Map();
    for (const e of db.values()) {
      if (e.status !== 'healthy') continue;
      let best = Infinity;
      for (const t of [e.name, ...e.aliases]) {
        const nt = normalize(t);
        const d = nt.includes(n) || n.includes(nt) ? 0 : lev(n, nt);
        best = Math.min(best, d);
      }
      if (best <= Math.max(2, Math.ceil(n.length * 0.4))) scored.set(e.name, best);
    }
    return [...scored.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([k]) => db.get(k));
  }

  // ---------- audio probing / validation ----------
  async function hasProbe() {
    if (probeAvailable === null) { const r = await run('ffprobe', ['-version'], 5000); probeAvailable = !r.err; }
    return probeAvailable;
  }
  async function probe(abs) {
    let head;
    try { const fd = fs.openSync(abs, 'r'); try { head = Buffer.alloc(16); const n = fs.readSync(fd, head, 0, 16, 0); head = head.subarray(0, n); } finally { fs.closeSync(fd); } }
    catch (e) { return { ok: false, reason: `unreadable (${e.code || e.message})` }; }
    const container = detectFormat(head);
    if (!container) return { ok: false, reason: 'not a recognised audio container' };
    if (!(await hasProbe())) {
      if (!warnedNoProbe) { warnedNoProbe = true; log.warn(tag('ffprobe not found: only header checks are possible (install ffmpeg for full validation).')); }
      return { ok: true, container, duration: null, codec: null, hasVideo: false, degraded: true };
    }
    const r = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name', '-of', 'json', abs]);
    if (r.err) return { ok: false, reason: 'cannot be parsed as audio' };
    let j; try { j = JSON.parse(r.stdout); } catch (_) { return { ok: false, reason: 'ffprobe output unreadable' }; }
    const streams = j.streams || [];
    const audio = streams.find((s) => s.codec_type === 'audio');
    if (!audio) return { ok: false, reason: 'no audio stream' };
    const duration = parseFloat(j.format && j.format.duration);
    if (!Number.isFinite(duration) || duration <= 0) return { ok: false, reason: 'zero or unknown duration' };
    if (cfg.deepDecodeCheck) {
      const d = await run('ffmpeg', ['-v', 'error', '-xerror', '-i', abs, '-vn', '-f', 'null', '-'], 30000);
      if (d.err && d.err.code !== 'ENOENT') return { ok: false, reason: 'decode error (corrupted)' };
    }
    return { ok: true, container, duration: Math.round(duration * 100) / 100, codec: audio.codec_name, hasVideo: streams.some((s) => s.codec_type === 'video') };
  }

  const absOf = (rel) => { const abs = path.resolve(root, rel); return abs.startsWith(soundsDir + path.sep) ? abs : null; };

  /** Validates one entry in place. Never throws. Returns true if the entry changed. */
  async function validateEntry(e, { force = false } = {}) {
    const before = JSON.stringify(e);
    try {
      const abs = absOf(e.file);
      if (!abs) { e.status = 'invalid'; e.statusReason = 'path outside library'; }
      else {
        let st = null;
        try { st = fs.statSync(abs); } catch (err) { if (err.code === 'ENOENT') { e.status = 'missing'; e.statusReason = 'file not found'; } else { e.status = 'invalid'; e.statusReason = `unreadable (${err.code})`; } }
        if (st) {
          const ext = path.extname(abs).slice(1).toLowerCase();
          if (!st.isFile()) { e.status = 'missing'; e.statusReason = 'not a file'; }
          else if (!SUPPORTED.includes(ext)) { e.status = 'invalid'; e.statusReason = 'unsupported format'; }
          else if (!force && e.status === 'healthy' && e.size === st.size && e.mtimeMs === st.mtimeMs && e.duration != null) { /* unchanged since last good scan */ }
          else {
            const p = await probe(abs);
            e.size = st.size; e.mtimeMs = st.mtimeMs;
            if (p.ok) { e.status = 'healthy'; e.statusReason = null; e.duration = p.duration; e.codec = p.codec; e.format = p.container === 'ogg' && ext === 'opus' ? 'opus' : (p.container === 'm4a' ? 'm4a' : p.container); }
            else { e.status = 'invalid'; e.statusReason = p.reason; }
          }
        }
      }
    } catch (err) { e.status = 'invalid'; e.statusReason = `validation error: ${err.message}`; }
    return before !== JSON.stringify(e);
  }

  async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) || 1 }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } }));
  }

  function discoverNew() {
    let added = 0;
    const registered = new Set([...db.values()].map((e) => e.file));
    for (const cat of cfg.categories) {
      let files = [];
      try { files = fs.readdirSync(path.join(soundsDir, cat)); } catch (_) { continue; }
      for (const f of files) {
        if (f.startsWith('.') || f.startsWith('_')) continue;
        const ext = path.extname(f).slice(1).toLowerCase();
        if (!SUPPORTED.includes(ext)) continue;
        const rel = `sounds/${cat}/${f}`;
        if (registered.has(rel)) continue;
        const name = normalize(path.basename(f, path.extname(f)));
        if (!name || RESERVED.has(name) || isTaken(name)) { log.warn(tag(`Skipped unregistered file (name unusable or taken): ${rel}`)); continue; }
        db.set(name, sanitizeEntry({ name, file: rel, category: cat, addedBy: 'auto-scan', status: 'invalid' }, name));
        added++;
      }
    }
    if (added) { rebuildIndex(); log.log(tag(`${added} new file(s) found in /sounds/ and registered`)); }
    return added;
  }

  function validateAll({ force = false, discover = false, quiet = false } = {}) {
    return withLock(async () => {
      if (!quiet) log.log(tag('Starting library validation...'));
      let found = 0;
      try { if (discover) found = discoverNew(); } catch (e) { log.error(tag(`Discovery failed: ${e.message}`)); }
      const entries = [...db.values()];
      let changed = found > 0;
      await pool(entries, cfg.validateConcurrency, async (e) => { if (await validateEntry(e, { force })) changed = true; });
      const s = summary();
      if (changed) { dirty = true; flushNow(); }
      if (!quiet) {
        log.log(tag(`${s.total} sounds registered`));
        log.log(tag(`${s.healthy} files verified`));
        log.log(tag(`${s.missing} files missing`));
        log.log(tag(`${s.invalid} invalid file${s.invalid === 1 ? '' : 's'}`));
        log.log(tag('Validation complete'));
      }
      return { ...s, registeredNew: found };
    });
  }
  function summary() {
    const all = [...db.values()];
    return { total: all.length, healthy: all.filter((e) => e.status === 'healthy').length, missing: all.filter((e) => e.status === 'missing').length, invalid: all.filter((e) => e.status === 'invalid').length };
  }

  function init() {
    if (!readyPromise) {
      readyPromise = (async () => {
        try { ensureDirs(); loadDb(); loadSettings(); return await validateAll({ discover: cfg.autoRegisterNewFiles }); }
        catch (e) { log.error(tag(`Initialisation problem (bot continues without a full library): ${e.message}`)); return null; }
      })();
    }
    return readyPromise;
  }
  const ready = async () => { await Promise.race([init(), sleep(20000)]); };

  // ---------- message design ----------
  const box = (title, lines) => `╭━━━〔 ${title} 〕━━━╮\n${lines.flatMap((l) => String(l).split('\n')).map((l) => (l === '' ? '┃' : `┃ ${l}`)).join('\n')}\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;
  const P = () => cfg.prefix;

  async function reply(ctx, text) {
    try { await ctx.sock.sendMessage(ctx.chatId, { text }, { quoted: ctx.message }); }
    catch (e) { log.error(tag(`Reply failed: ${e.message}`)); }
  }

  // ---------- rate limiting ----------
  function rateCheck(userId) {
    const now = Date.now(); const st = rate.get(userId) || { last: 0, hits: [] };
    st.hits = st.hits.filter((t) => now - t < 60000);
    const limited = now - st.last < cfg.cooldownSeconds * 1000 || st.hits.length >= cfg.maxPerMinute;
    rate.set(userId, st);
    return { limited, commit: () => { st.last = Date.now(); st.hits.push(st.last); } };
  }
  const rateGc = setInterval(() => { const now = Date.now(); for (const [k, v] of rate) if (now - v.last > 120000) rate.delete(k); }, 60000);
  if (rateGc.unref) rateGc.unref();

  // ---------- delivery ----------
  async function getDeliverable(e) {
    const abs = absOf(e.file);
    if (!abs) throw new SoundError('PATH', 'unavailable');
    if (e.format === 'mp3') return { abs, mimetype: 'audio/mpeg', ptt: false };
    if (e.format === 'ogg' || e.format === 'opus') return { abs, mimetype: 'audio/ogg; codecs=opus', ptt: e.codec === 'opus' };
    if (e.format === 'm4a') return { abs, mimetype: 'audio/mp4', ptt: false };
    // wav & anything else: convert once, cache on disk
    const out = path.join(cacheDir, `${e.name}-${e.size}-${Math.round(e.mtimeMs)}.mp3`);
    if (!fs.existsSync(out)) {
      if (!inflightConvert.has(out)) {
        inflightConvert.set(out, (async () => {
          fs.mkdirSync(cacheDir, { recursive: true });
          const tmp = `${out}.${process.pid}.part.mp3`;
          const r = await run('ffmpeg', ['-y', '-v', 'error', '-i', abs, '-vn', '-map_metadata', '-1', '-codec:a', 'libmp3lame', '-q:a', '2', tmp], 30000);
          if (r.err) { try { fs.unlinkSync(tmp); } catch (_) {} throw new SoundError('CONVERT', 'conversion failed'); }
          fs.renameSync(tmp, out);
        })().finally(() => inflightConvert.delete(out)));
      }
      await inflightConvert.get(out);
    }
    return { abs: out, mimetype: 'audio/mpeg', ptt: false };
  }

  async function deliver(ctx, e) {
    const cardLines = [`🎵 Sound: ${label(e)}`, `📂 Category: ${titleCase(e.category)}`, '🎧 Playing sound...'];
    try {
      const d = await getDeliverable(e);
      await ctx.sock.sendMessage(ctx.chatId, { audio: { url: d.abs }, mimetype: d.mimetype, ptt: d.ptt }, { quoted: ctx.message });
    } catch (err) {
      log.error(tag(`Delivery of "${e.name}" failed: ${err.message}`));
      await reply(ctx, box('⚠️ SOUND ERROR', [`🎵 Sound: ${label(e)}`, '❌ Could not deliver this sound right now.', '', 'Please try again later.']));
      return false;
    }
    e.usageCount++; markDirty();   // only successful deliveries are counted
    if (cfg.showCard) await reply(ctx, box('🔊 SOUND FX', cardLines));
    return true;
  }

  // ---------- user commands ----------
  async function groupEnabled(ctx) {
    if (!ctx.isGroup) return true;
    if (groupSettings.groups[ctx.chatId] && groupSettings.groups[ctx.chatId].enabled === false) {
      const last = disabledNotice.get(ctx.chatId) || 0;
      if (Date.now() - last > 60000) { disabledNotice.set(ctx.chatId, Date.now()); await reply(ctx, box('🔇 SOUNDS OFF', ['Sound effects are disabled in this group.', 'An admin can enable them with', `${P()}sound on`])); }
      return false;
    }
    return true;
  }

  async function playEntry(ctx, e) {
    if (e.status !== 'healthy') {
      await reply(ctx, box('⚠️ SOUND UNAVAILABLE', [`🎵 Sound: ${label(e)}`, `❌ Audio file is currently ${e.status === 'missing' ? 'missing' : 'unavailable'}.`, '', 'Please try another sound.']));
      return;
    }
    const rl = rateCheck(ctx.senderId);
    if (rl.limited) {
      let bypass = !!ctx.isOwner;
      if (!bypass && ctx.isGroup && ctx.getIsAdmin) { try { bypass = !!(await ctx.getIsAdmin()); } catch (_) {} }
      if (!bypass) { await reply(ctx, '⏳ Slow down! You can use another sound shortly.'); return; }
    }
    rl.commit();
    await deliver(ctx, e);
  }

  async function cmdSound(ctx, args) {
    const a = args.trim();
    if (a === 'on' || a === 'off') return cmdToggle(ctx, a === 'on');
    if (!a) return reply(ctx, box('🔊 SOUND FX', [`Use ${P()}sound <name>`, `Browse: ${P()}soundlist`, `Search: ${P()}soundsearch <word>`, `Random: ${P()}randomsound`]));
    if (!(await groupEnabled(ctx))) return;
    const e = resolve(a);
    if (!e) {
      const sug = suggestions(a);
      if (!sug.length) return reply(ctx, box('🔎 SOUND NOT FOUND', [`No sound matches "${a.slice(0, 30)}".`, '', `Try ${P()}soundlist`]));
      return reply(ctx, box('🔎 SOUND NOT FOUND', ['Did you mean:', '', ...sug.map((s, i) => `${i + 1}. ${s.name}`), '', `Use: ${P()}sound <name>`]));
    }
    return playEntry(ctx, e);
  }

  async function cmdToggle(ctx, on) {
    if (!ctx.isGroup) return reply(ctx, box('🔊 SOUND FX', ['This setting is for groups only.']));
    let ok = !!ctx.isOwner;
    if (!ok && ctx.getIsAdmin) { try { ok = !!(await ctx.getIsAdmin()); } catch (_) {} }
    if (!ok) return reply(ctx, box('🔊 SOUND FX', ['❌ Only group admins can change this.']));
    groupSettings.groups[ctx.chatId] = { enabled: on, updatedAt: new Date().toISOString() };
    saveSettings();
    return reply(ctx, box('🔊 SOUND FX', [on ? '✅ Sounds enabled in this group.' : '🔇 Sounds disabled in this group.']));
  }

  async function cmdRandom(ctx, args) {
    if (!(await groupEnabled(ctx))) return;
    const cat = normalize(args);
    if (cat && !catOrder().includes(cat)) return reply(ctx, box('🎲 RANDOM SOUND', [`Unknown category "${cat.slice(0, 20)}".`, `Categories: ${catOrder().join(', ')}`]));
    const pool_ = healthyList(cat || null);
    if (!pool_.length) return reply(ctx, box('🎲 RANDOM SOUND', ['No sounds available' + (cat ? ' in that category.' : '.')]));
    return playEntry(ctx, pool_[crypto.randomInt(pool_.length)]);
  }

  async function cmdList(ctx, args) {
    const toks = args.trim().split(/\s+/).filter(Boolean);
    let page = 1, cat = null;
    for (const t of toks) { if (/^\d+$/.test(t)) page = Math.max(1, parseInt(t, 10)); else cat = normalize(t); }
    if (cat && !catOrder().includes(cat)) return reply(ctx, box('🔊 SOUND LIBRARY', [`Unknown category "${cat.slice(0, 20)}".`, '', ...catOrder().map((c) => `${CAT_EMOJI[c] || '🎵'} ${c}`)]));
    const order = catOrder();
    const flat = healthyList(cat).sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name));
    if (!flat.length) return reply(ctx, box('🔊 SOUND LIBRARY', ['No sounds available yet.']));
    const pages = Math.ceil(flat.length / cfg.listPageSize);
    page = Math.min(page, pages);
    const slice = flat.slice((page - 1) * cfg.listPageSize, page * cfg.listPageSize);
    const lines = [`📚 Page ${page}`, ''];
    let cur = null;
    for (const e of slice) {
      if (e.category !== cur) { if (cur) lines.push(''); cur = e.category; lines.push(`${CAT_EMOJI[cur] || '🎵'} ${cur.toUpperCase()}`); }
      lines.push(`• ${e.name}`);
    }
    lines.push('', `📄 Page ${page}/${pages}`, '', pages > page ? `Next: ${P()}soundlist ${cat ? cat + ' ' : ''}${page + 1}` : `Use ${P()}sound <name>`);
    return reply(ctx, box('🔊 SOUND LIBRARY', lines));
  }

  async function cmdSearch(ctx, args) {
    const n = normalize(args);
    if (!n) return reply(ctx, box('🔎 SOUND SEARCH', [`Use ${P()}soundsearch <keyword>`]));
    const hits = healthyList().filter((e) => [e.name, ...e.aliases].some((t) => normalize(t).includes(n)));
    if (hits.length) {
      const shown = hits.slice(0, 15);
      return reply(ctx, box('🔎 SOUND SEARCH', [`Results for "${args.trim().slice(0, 30)}":`, '', ...shown.map((e) => `• ${e.name} (${e.category})`), ...(hits.length > 15 ? [`…and ${hits.length - 15} more`] : []), '', `Use ${P()}sound <name>`]));
    }
    const sug = suggestions(args);
    if (!sug.length) return reply(ctx, box('🔎 SOUND NOT FOUND', [`No sounds match "${args.trim().slice(0, 30)}".`]));
    return reply(ctx, box('🔎 SOUND NOT FOUND', ['Did you mean:', '', ...sug.map((s, i) => `${i + 1}. ${s.name}`), '', `Use: ${P()}sound <name>`]));
  }

  // ---------- ingest (upload / import) ----------
  async function downloadQuoted(ctx) {
    const q = ctx.message.message && ctx.message.message.extendedTextMessage && ctx.message.message.extendedTextMessage.contextInfo && ctx.message.message.extendedTextMessage.contextInfo.quotedMessage;
    if (!q) throw new SoundError('NOAUDIO', `Reply to an audio message with this command.`);
    let node = null, type = null;
    if (q.audioMessage) { node = q.audioMessage; type = 'audio'; }
    else if (q.documentMessage && (/^audio\//.test(q.documentMessage.mimetype || '') || SUPPORTED.includes(path.extname(q.documentMessage.fileName || '').slice(1).toLowerCase()))) { node = q.documentMessage; type = 'document'; }
    if (!node) throw new SoundError('NOAUDIO', 'The replied message is not an audio file.');
    if (Number(node.fileLength || 0) > cfg.maxFileBytes) throw new SoundError('TOOLARGE', `File too large (max ${(cfg.maxFileBytes / 1048576).toFixed(0)} MB).`);
    const dl = options.downloadMedia || (async (n, t) => {
      const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
      const stream = await downloadContentFromMessage(n, t);
      const chunks = []; let total = 0;
      for await (const c of stream) { total += c.length; if (total > cfg.maxFileBytes) throw new SoundError('TOOLARGE', `File too large (max ${(cfg.maxFileBytes / 1048576).toFixed(0)} MB).`); chunks.push(c); }
      return Buffer.concat(chunks);
    });
    try { return await dl(node, type); }
    catch (e) { if (e instanceof SoundError) throw e; throw new SoundError('DOWNLOAD', 'Could not download that audio from WhatsApp.'); }
  }

  /** Validates/convert a buffer into a staged file. Caller must remove stage dir. */
  async function stageAudio(buf) {
    if (!buf || !buf.length) throw new SoundError('EMPTY', 'The audio file is empty.');
    if (buf.length > cfg.maxFileBytes) throw new SoundError('TOOLARGE', `File too large (max ${(cfg.maxFileBytes / 1048576).toFixed(0)} MB).`);
    const container = detectFormat(buf.subarray(0, 16));
    if (!container) throw new SoundError('UNSUPPORTED', `Unsupported file. Allowed: ${SUPPORTED.join(', ').toUpperCase()}.`);
    const stage = path.join(tempRoot, `sound-${crypto.randomBytes(6).toString('hex')}`);
    fs.mkdirSync(stage, { recursive: true });
    try {
      const inExt = container;
      const inFile = path.join(stage, `in.${inExt}`);
      fs.writeFileSync(inFile, buf, { mode: 0o600 });          // never executable
      let p = await probe(inFile);
      if (!p.ok) throw new SoundError('INVALID', `That audio file is invalid or corrupted.`);
      if (p.duration != null && p.duration > cfg.maxDurationSec) throw new SoundError('TOOLONG', `Too long (${p.duration}s). Max is ${cfg.maxDurationSec}s.`);
      let finalFile = inFile, ext = inExt;
      if (inExt === 'wav' || p.hasVideo) {
        if (!(await hasProbe())) throw new SoundError('CONVERT', 'ffmpeg is required to convert this file.');
        const out = path.join(stage, 'out.mp3');
        const r = await run('ffmpeg', ['-y', '-v', 'error', '-i', inFile, '-vn', '-map_metadata', '-1', '-codec:a', 'libmp3lame', '-q:a', '2', out], 30000);
        if (r.err || !fs.existsSync(out)) throw new SoundError('CONVERT', 'Conversion failed.');
        finalFile = out; ext = 'mp3';
        p = await probe(out);
        if (!p.ok) throw new SoundError('CONVERT', 'Conversion produced an invalid file.');
      }
      const st = fs.statSync(finalFile);
      return { stage, finalFile, ext, duration: p.duration, codec: p.codec, container: p.container, size: st.size };
    } catch (e) { fs.rmSync(stage, { recursive: true, force: true }); throw e; }
  }

  function moveFile(src, dst) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    try { fs.renameSync(src, dst); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.copyFileSync(src, dst); fs.unlinkSync(src); }
  }
  function toTrash(abs) {
    if (!abs || !fs.existsSync(abs)) return;
    fs.mkdirSync(trashDir, { recursive: true });
    moveFile(abs, path.join(trashDir, `${Date.now()}-${path.basename(abs)}`));
  }
  const relPath = (cat, name, ext) => `sounds/${cat}/${name}.${ext}`;

  function parseNameCat(args) {
    const [rawName, rawCat] = args.trim().split(/\s+/);
    const name = normalize(rawName);
    if (!name) throw new SoundError('NAME', 'Please give a sound name (letters/numbers).');
    if (name.length > 30) throw new SoundError('NAME', 'Name too long (max 30 characters).');
    if (RESERVED.has(name)) throw new SoundError('NAME', `"${name}" is a reserved word.`);
    const category = rawCat ? normalize(rawCat) : cfg.defaultCategory;
    if (!cfg.categories.includes(category)) throw new SoundError('CATEGORY', `Unknown category. Use: ${cfg.categories.join(', ')}`);
    return { name, category };
  }

  async function register(buf, { name, category, addedBy, aliases = [] }) {
    if (isTaken(name)) throw new SoundError('EXISTS', `A sound or alias named "${name}" already exists.`);
    const s = await stageAudio(buf);
    try {
      const rel = relPath(category, name, s.ext); const abs = absOf(rel);
      if (fs.existsSync(abs)) throw new SoundError('EXISTS', 'A file with that name already exists in the library.');
      moveFile(s.finalFile, abs);
      const entry = sanitizeEntry({ name, aliases, category, file: rel, format: s.ext === 'ogg' ? 'ogg' : s.ext, codec: s.codec, duration: s.duration, addedBy, status: 'invalid' }, name);
      db.set(name, entry); rebuildIndex();
      await validateEntry(entry, { force: true });                 // automatic revalidation
      if (entry.status !== 'healthy') { db.delete(name); rebuildIndex(); try { fs.unlinkSync(abs); } catch (_) {} throw new SoundError('INVALID', 'Validation failed after saving; sound not added.'); }
      dirty = true; flushNow();
      return entry;
    } finally { fs.rmSync(s.stage, { recursive: true, force: true }); }
  }

  const who = (ctx) => String(ctx.senderId || 'owner').split('@')[0].split(':')[0];

  const errBox = (title, e) => box(title, [`❌ ${e instanceof SoundError ? e.userMessage : 'Something went wrong. Check the bot logs.'}`]);

  async function cmdAdd(ctx, args) {
    try {
      const { name, category } = parseNameCat(args);
      if (isTaken(name)) throw new SoundError('EXISTS', `A sound or alias named "${name}" already exists.`);
      const buf = await downloadQuoted(ctx);
      const entry = await withLock(() => register(buf, { name, category, addedBy: who(ctx) }));
      return reply(ctx, box('✅ SOUND ADDED', [`🎵 Name: ${entry.name}`, `📂 Category: ${titleCase(entry.category)}`, `🎧 Format: ${entry.format.toUpperCase()} • ${entry.duration ?? '?'}s`, '', `Try: ${P()}sound ${entry.name}`]));
    } catch (e) { if (!(e instanceof SoundError)) log.error(tag(`addsound failed: ${e.stack || e.message}`)); return reply(ctx, errBox('❌ ADD SOUND', e)); }
  }

  function fetchUrl(urlStr) {
    return new Promise((resolve, reject) => {
      let u; try { u = new URL(urlStr); } catch (_) { return reject(new SoundError('URL', 'Invalid URL.')); }
      if (u.protocol !== 'https:') return reject(new SoundError('URL', 'Only https:// links are allowed.'));
      const hosts = (cfg.importAllowedHosts || []).map((h) => String(h).toLowerCase());
      if (!hosts.length) return reject(new SoundError('URL', 'Remote import is disabled. Add trusted hosts to importAllowedHosts in data/soundConfig.json.'));
      const h = u.hostname.toLowerCase();
      if (!hosts.some((t) => h === t || h.endsWith('.' + t))) return reject(new SoundError('URL', 'That host is not on the trusted list.'));
      const lookup = (host, opts, cb) => dns.lookup(host, { ...opts, all: false }, (err, addr, fam) => {
        if (err) return cb(err);
        if (isPrivateIp(addr)) return cb(new Error('blocked address'));
        cb(null, addr, fam);
      });
      const req = https.get(u, { lookup, timeout: cfg.importTimeoutMs, headers: { 'User-Agent': 'soundboard-import' } }, (res) => {
        if (res.statusCode !== 200) { res.resume(); return reject(new SoundError('URL', res.statusCode >= 300 && res.statusCode < 400 ? 'Redirects are not followed; use a direct audio link.' : `Download failed (HTTP ${res.statusCode}).`)); }
        if (Number(res.headers['content-length'] || 0) > cfg.maxFileBytes) { res.resume(); return reject(new SoundError('TOOLARGE', 'File too large.')); }
        const chunks = []; let total = 0;
        res.on('data', (c) => { total += c.length; if (total > cfg.maxFileBytes) { req.destroy(); reject(new SoundError('TOOLARGE', 'File too large.')); } else chunks.push(c); });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', () => reject(new SoundError('URL', 'Download interrupted.')));
      });
      req.on('timeout', () => { req.destroy(); reject(new SoundError('URL', 'Download timed out.')); });
      req.on('error', () => reject(new SoundError('URL', 'Could not download that URL.')));
    });
  }

  async function cmdImport(ctx, args) {
    try {
      const toks = (ctx.rawText || '').trim().split(/\s+/).slice(1);      // keep URL case
      const [rawName, url, rawCat] = toks;
      if (!rawName || !url) return reply(ctx, box('🌐 IMPORT SOUND', [`Use ${P()}importsound <name> <https-url> [category]`]));
      const { name, category } = parseNameCat(`${rawName} ${rawCat || ''}`);
      if (isTaken(name)) throw new SoundError('EXISTS', `A sound or alias named "${name}" already exists.`);
      const buf = await fetchUrl(url);
      const entry = await withLock(() => register(buf, { name, category, addedBy: who(ctx) }));
      return reply(ctx, box('✅ SOUND IMPORTED', [`🎵 Name: ${entry.name}`, `📂 Category: ${titleCase(entry.category)}`, `🎧 ${entry.duration ?? '?'}s`]));
    } catch (e) { if (!(e instanceof SoundError)) log.error(tag(`importsound failed: ${e.stack || e.message}`)); return reply(ctx, errBox('❌ IMPORT SOUND', e)); }
  }

  async function cmdDel(ctx, args) {
    const e = resolve(args);
    if (!e) return reply(ctx, box('🗑️ DELETE SOUND', [args.trim() ? '❌ Sound not found.' : `Use ${P()}delsound <name>`]));
    return withLock(async () => {
      try {
        toTrash(absOf(e.file));                  // recoverable: moved to sounds/_trash
        db.delete(e.name); rebuildIndex(); dirty = true; flushNow();
        return reply(ctx, box('🗑️ SOUND DELETED', [`🎵 ${e.name} removed.`, 'File kept in sounds/_trash for recovery.']));
      } catch (err) { log.error(tag(`delsound failed: ${err.message}`)); return reply(ctx, errBox('🗑️ DELETE SOUND', err)); }
    });
  }

  async function cmdEdit(ctx, args) {
    const [target, action, ...rest] = args.trim().split(/\s+/);
    const e = resolve(target);
    if (!target) return reply(ctx, box('✏️ EDIT SOUND', [`${P()}editsound <name>  (details)`, `${P()}editsound <name> rename <new>`, `${P()}editsound <name> category <cat>`, `${P()}editsound <name> alias add <alias…>`, `${P()}editsound <name> alias remove <alias…>`]));
    if (!e) return reply(ctx, box('✏️ EDIT SOUND', ['❌ Sound not found.']));
    if (!action) return reply(ctx, box('✏️ SOUND DETAILS', [`🎵 ${e.name}`, `🏷️ Aliases: ${e.aliases.join(', ') || '—'}`, `📂 ${e.category}`, `📁 ${e.file}`, `🎧 ${e.format} • ${e.duration ?? '?'}s`, `📊 Uses: ${e.usageCount}`, `🩺 Status: ${e.status}${e.statusReason ? ' (' + e.statusReason + ')' : ''}`]));
    return withLock(async () => {
      try {
        const oldAbs = absOf(e.file); const ext = path.extname(e.file).slice(1);
        if (action === 'rename') {
          const nn = normalize(rest[0]);
          if (!nn || nn.length > 30 || RESERVED.has(nn)) throw new SoundError('NAME', 'Invalid new name.');
          if (isTaken(nn, e.name)) throw new SoundError('EXISTS', 'That name is already taken.');
          const rel = relPath(e.category, nn, ext), abs = absOf(rel);
          if (fs.existsSync(oldAbs)) { if (fs.existsSync(abs)) throw new SoundError('EXISTS', 'A file with that name already exists.'); moveFile(oldAbs, abs); }
          db.delete(e.name); e.name = nn; e.file = rel; e.aliases = e.aliases.filter((a) => a !== nn); db.set(nn, e);
        } else if (action === 'category') {
          const c = normalize(rest[0]);
          if (!cfg.categories.includes(c)) throw new SoundError('CATEGORY', `Unknown category. Use: ${cfg.categories.join(', ')}`);
          const rel = relPath(c, e.name, ext), abs = absOf(rel);
          if (fs.existsSync(oldAbs)) { if (fs.existsSync(abs)) throw new SoundError('EXISTS', 'A file with that name already exists there.'); moveFile(oldAbs, abs); }
          e.category = c; e.file = rel;
        } else if (action === 'alias' && (rest[0] === 'add' || rest[0] === 'remove')) {
          const items = rest.slice(1).join(' ').split(',').map((s) => s.trim()).filter(Boolean);
          if (!items.length) throw new SoundError('ALIAS', 'Give at least one alias (separate several with commas).');
          for (const it of items) {
            const n = normalize(it); if (!n) continue;
            if (rest[0] === 'add') { if (RESERVED.has(n) || isTaken(n, e.name)) throw new SoundError('EXISTS', `"${it}" is already taken or reserved.`); if (n !== e.name && !e.aliases.includes(n)) e.aliases.push(n); }
            else e.aliases = e.aliases.filter((a) => a !== n);
          }
        } else throw new SoundError('ACTION', 'Unknown edit action. Send the command alone for help.');
        rebuildIndex();
        await validateEntry(e, { force: true });                      // automatic revalidation
        dirty = true; flushNow();
        return reply(ctx, box('✅ SOUND UPDATED', [`🎵 ${e.name} • ${e.category}`, `🏷️ Aliases: ${e.aliases.join(', ') || '—'}`, `🩺 Status: ${e.status}`]));
      } catch (err) { if (!(err instanceof SoundError)) log.error(tag(`editsound failed: ${err.stack || err.message}`)); return reply(ctx, errBox('✏️ EDIT SOUND', err)); }
    });
  }

  async function cmdSet(ctx, args) {
    const e = resolve(args);
    if (!args.trim()) return reply(ctx, box('🎚️ SET SOUND', [`Reply to a new audio with`, `${P()}setsound <name>`, 'to replace that sound\'s audio.']));
    if (!e) return reply(ctx, box('🎚️ SET SOUND', ['❌ Sound not found.']));
    try {
      const buf = await downloadQuoted(ctx);
      return await withLock(async () => {
        const s = await stageAudio(buf);
        try {
          const oldAbs = absOf(e.file);
          const rel = relPath(e.category, e.name, s.ext), abs = absOf(rel);
          toTrash(oldAbs);                                           // old audio recoverable
          if (abs !== oldAbs && fs.existsSync(abs)) toTrash(abs);
          moveFile(s.finalFile, abs);
          e.file = rel; e.format = s.ext; e.codec = s.codec; e.duration = s.duration;
          await validateEntry(e, { force: true });
          dirty = true; flushNow();
          return reply(ctx, box('✅ AUDIO REPLACED', [`🎵 ${e.name}`, `🎧 ${e.format.toUpperCase()} • ${e.duration ?? '?'}s`, `🩺 Status: ${e.status}`]));
        } finally { fs.rmSync(s.stage, { recursive: true, force: true }); }
      });
    } catch (err) { if (!(err instanceof SoundError)) log.error(tag(`setsound failed: ${err.stack || err.message}`)); return reply(ctx, errBox('🎚️ SET SOUND', err)); }
  }

  function problems() { return [...db.values()].filter((e) => e.status !== 'healthy').sort((a, b) => a.status.localeCompare(b.status) || a.name.localeCompare(b.name)); }

  async function cmdCheck(ctx, args) {
    const toks = args.trim().split(/\s+/).filter(Boolean);
    const detailed = toks[0] === 'detailed';
    const s = await validateAll({ force: true, discover: true, quiet: false });
    if (!detailed) {
      const status = s.total === 0 ? 'EMPTY' : (s.missing + s.invalid === 0 ? 'PERFECT' : 'NEEDS ATTENTION');
      return reply(ctx, box('🔊 SOUND CHECK', [`📚 Total: ${s.total}`, `✅ Healthy: ${s.healthy}`, `❌ Missing: ${s.missing}`, `⚠️ Invalid: ${s.invalid}`, '', `Status: ${status}`, ...(s.registeredNew ? [`🆕 New files registered: ${s.registeredNew}`] : [])]));
    }
    const page = Math.max(1, parseInt(toks[1], 10) || 1);
    const probs = problems();
    if (!probs.length) return reply(ctx, box('🔬 SOUND CHECK DETAILED', ['✅ No problems found.']));
    const pages = Math.ceil(probs.length / cfg.detailPageSize);
    const pg = Math.min(page, pages);
    const slice = probs.slice((pg - 1) * cfg.detailPageSize, pg * cfg.detailPageSize);
    const mk = (withPaths) => {
      const lines = [];
      for (const st of ['missing', 'invalid']) {
        const g = slice.filter((e) => e.status === st); if (!g.length) continue;
        lines.push(st === 'missing' ? '❌ MISSING' : '⚠️ INVALID');
        for (const e of g) { lines.push(`• ${e.name}${st === 'invalid' && e.statusReason ? ` (${e.statusReason})` : ''}`); if (withPaths) lines.push(`  └ ${e.file}`); }
        lines.push('');
      }
      lines.push(`📄 Page ${pg}/${pages}`); if (pages > pg) lines.push(`Next: ${P()}soundcheck detailed ${pg + 1}`);
      return box('🔬 SOUND CHECK DETAILED', lines);
    };
    if (!ctx.isGroup) return reply(ctx, mk(true));
    try { await ctx.sock.sendMessage(ctx.senderId, { text: mk(true) }); return reply(ctx, '📬 Detailed report sent to you privately.'); }
    catch (_) { return reply(ctx, mk(false)); }       // never leak paths into a group
  }

  async function cmdStats(ctx) {
    const all = [...db.values()]; const total = all.reduce((n, e) => n + e.usageCount, 0);
    const top = all.filter((e) => e.usageCount > 0).sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name)).slice(0, 10);
    const med = ['🥇', '🥈', '🥉'];
    return reply(ctx, box('📊 SOUND STATS', [...(top.length ? top.map((e, i) => `${med[i] || `${i + 1}.`} ${e.name} — ${e.usageCount} uses`) : ['No sounds played yet.']), '', `🎧 Total plays: ${total}`]));
  }

  async function cmdReset(ctx, args) {
    const key = ctx.senderId;
    if (args.trim() !== 'confirm') {
      pendingReset.set(key, Date.now());
      return reply(ctx, box('⚠️ RESET SOUNDS', ['This resets ALL usage counters and', 'runs a full re-validation.', 'No sounds or files are deleted.', '', `Confirm within 60s: ${P()}resetsounds confirm`]));
    }
    const t = pendingReset.get(key); pendingReset.delete(key);
    if (!t || Date.now() - t > 60000) return reply(ctx, box('⚠️ RESET SOUNDS', [`Send ${P()}resetsounds first, then confirm.`]));
    for (const e of db.values()) e.usageCount = 0;
    dirty = true; flushNow();
    const s = await validateAll({ force: true, discover: true });
    return reply(ctx, box('✅ SOUNDS RESET', ['Usage counters cleared.', `📚 ${s.total} sounds • ✅ ${s.healthy} healthy • ❌ ${s.missing} missing • ⚠️ ${s.invalid} invalid`]));
  }

  // ---------- entry point ----------
  async function handle(ctx) {
    const text = String(ctx.text || '');
    if (!text.startsWith(cfg.prefix)) return false;
    const m = text.slice(cfg.prefix.length).trim().match(/^(\S+)\s*([\s\S]*)$/);
    if (!m) return false;
    const cmd = m[1].toLowerCase(), args = m[2] || '';
    if (!COMMANDS.has(cmd)) return false;
    try {
      await ready();
      if (OWNER_ONLY.has(cmd) && !ctx.isOwner) { await reply(ctx, box('🔒 OWNER ONLY', ['This command is only for the bot owner.'])); return true; }
      switch (cmd) {
        case 'sound': case 'sfx': await cmdSound(ctx, args); break;
        case 'soundlist': case 'sounds': await cmdList(ctx, args); break;
        case 'soundsearch': await cmdSearch(ctx, args); break;
        case 'randomsound': await cmdRandom(ctx, args); break;
        case 'addsound': await cmdAdd(ctx, args); break;
        case 'importsound': await cmdImport(ctx, args); break;
        case 'delsound': await cmdDel(ctx, args); break;
        case 'editsound': await cmdEdit(ctx, args); break;
        case 'setsound': await cmdSet(ctx, args); break;
        case 'soundcheck': await cmdCheck(ctx, args); break;
        case 'resetsounds': await cmdReset(ctx, args); break;
        case 'soundstats': await cmdStats(ctx); break;
      }
    } catch (e) {
      log.error(tag(`Command "${cmd}" failed: ${e.stack || e.message}`));
      try { await reply(ctx, box('⚠️ SOUND ERROR', ['Something went wrong. Please try again later.'])); } catch (_) {}
    }
    return true;
  }

  exitFlushers.add(() => { try { flushNow(); } catch (_) {} });

  return { init, handle, validateAll, flush: flushNow, ready, _db: db, _resolve: resolve, _config: cfg, _paths: { root, soundsDir, dbFile, settingsFile } };
}

const defaultInstance = createSoundSystem();
module.exports = defaultInstance;
module.exports.create = createSoundSystem;
module.exports.SoundError = SoundError;
module.exports.normalize = normalize;
module.exports.detectFormat = detectFormat;
