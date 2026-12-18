'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { box, num, dur } = require('./ui');
const FILES = ['users.json', 'features.json', 'aiUsage.json', 'world.json', 'misc.json', 'sounds.json', 'soundSettings.json'];
const LIVE = { 'users.json': 'users', 'features.json': 'features', 'aiUsage.json': 'ai', 'world.json': 'world', 'misc.json': 'misc' };

function createOwner({ root, stores, misc, features, economy, world, soundSystem, aiHasKey, now = Date.now, log = console, errors = [], exit = (c) => process.exit(c), delayMs = 1500 }) {
  const dataDir = path.join(root, 'data'), bdir = path.join(dataDir, 'backups');
  const pending = new Map();
  const M = () => misc.data;
  const confirmGate = (c, what) => { const k = `${c.senderId}|${what}`; pending.set(k, now()); return k; };
  const confirmed = (c, what, arg) => { const k = `${c.senderId}|${what}`; const t = pending.get(k); pending.delete(k); return arg === 'confirm' && t && now() - t < 60000; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function backup(tag = 'manual') {
    Object.values(stores).forEach((s) => s.flush());
    const name = `${new Date(now()).toISOString().replace(/[:.]/g, '-')}-${tag}`; const d = path.join(bdir, name); fs.mkdirSync(d, { recursive: true });
    let n = 0; for (const f of FILES) { const src = path.join(dataDir, f); if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(d, f)); n++; } }
    const all = fs.readdirSync(bdir).filter((x) => fs.statSync(path.join(bdir, x)).isDirectory()).sort(); while (all.length > 10) fs.rmSync(path.join(bdir, all.shift()), { recursive: true, force: true });
    M().lastBackup = now(); misc.save(); return { name, files: n };
  }
  async function autoBackup() { if (now() - (M().lastBackup || 0) < 6 * 3600000) return null; try { return backup('auto'); } catch (e) { log.error('[owner] auto backup failed:', e.message); return null; } }
  const list = () => { try { return fs.readdirSync(bdir).filter((x) => fs.statSync(path.join(bdir, x)).isDirectory()).sort().reverse(); } catch (_) { return []; } };
  const ffmpegOk = () => new Promise((r) => execFile('ffmpeg', ['-version'], { timeout: 4000 }, (e) => r(!e)));
  const jidFrom = (c, a) => c.target || (/^\d{6,15}$/.test(String(a).trim()) ? `${String(a).trim()}@s.whatsapp.net` : null);

  const cmds = {
    async backup(c) { try { const r = backup('manual'); return c.reply(box('💾 BACKUP', [`Saved ${r.files} file(s)`, r.name, 'Restore: $restore <name>'])); } catch (e) { log.error('[owner] backup failed:', e.message); return c.reply(box('💾 BACKUP', ['❌ Backup failed. Check logs.'])); } },
    async backups(c) { const l = list().slice(0, 10); return c.reply(box('💾 BACKUPS', l.length ? l : ['None yet. Use $backup'])); },
    async restore(c, a) {
      const [nm, cf] = String(a).trim().split(/\s+/); if (!nm || !/^[\w.\-]+$/.test(nm) || !list().includes(nm)) return c.reply(box('♻️ RESTORE', ['Use $restore <backup-name> (see $backups)']));
      if (!confirmed(c, `restore:${nm}`, cf)) { confirmGate(c, `restore:${nm}`); return c.reply(box('⚠️ RESTORE', [`This replaces current data with ${nm}.`, 'A safety backup is made first.', `Confirm within 60s: $restore ${nm} confirm`])); }
      const src = path.join(bdir, nm);
      for (const f of FILES) { const p = path.join(src, f); if (fs.existsSync(p)) { try { JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return c.reply(box('♻️ RESTORE', [`❌ ${f} in that backup is damaged. Nothing was changed.`])); } } }
      backup('pre-restore'); let n = 0;
      for (const f of FILES) { const p = path.join(src, f); if (fs.existsSync(p)) { fs.copyFileSync(p, path.join(dataDir, f)); n++; if (LIVE[f]) stores[LIVE[f]].reload(); } }
      return c.reply(box('♻️ RESTORED', [`${n} file(s) restored from ${nm}.`, 'Sound registry changes apply after a restart.']));
    },
    async maintenance(c, a) { const v = String(a).trim().toLowerCase(); if (v !== 'on' && v !== 'off') return c.reply(box('🛠️ MAINTENANCE', [`Currently ${M().maintenance ? 'ON' : 'OFF'}. Use $maintenance on|off`])); M().maintenance = v === 'on'; misc.save(); return c.reply(box('🛠️ MAINTENANCE', [M().maintenance ? 'ON — only the owner can use $ commands.' : 'OFF — back to normal.'])); },
    async botstats(c) {
      const mem = Math.round(process.memoryUsage().rss / 1048576); const users = Object.keys(economy.get ? stores.users.data.users : {}).length; const s = soundSystem && soundSystem._db ? [...soundSystem._db.values()] : [];
      return c.reply(box('📊 BOT STATS', [`⏱️ Uptime: ${dur(process.uptime() * 1000)}`, `🧠 Memory: ${mem} MB`, `👥 Players: ${num(users)}`, `🌍 Groups with data: ${num(Object.keys(stores.world.data.groups).length)}`, `🔊 Sounds: ${s.length} (${s.filter((x) => x.status === 'healthy').length} healthy)`, `🛠️ Maintenance: ${M().maintenance ? 'ON' : 'OFF'}`, `🟢 Node ${process.version}`]));
    },
    async health(c) { const ff = await ffmpegOk(); return c.reply(box('🩺 HEALTH', [`OpenAI key: ${aiHasKey() ? '✅ set' : '❌ missing'}`, `ffmpeg: ${ff ? '✅ found' : '❌ missing (sounds need it)'}`, `Last backup: ${M().lastBackup ? dur(now() - M().lastBackup) + ' ago' : 'never'}`, `Recent errors: ${errors.length}`, 'Use $logs to see them'])); },
    async users(c) { const all = Object.entries(stores.users.data.users); return c.reply(box('👥 USERS', [`Total: ${num(all.length)}`, `Banned: ${M().banned.length}`, ...all.sort((a, b) => b[1].xp - a[1].xp).slice(0, 5).map(([j, u], i) => `${i + 1}. ${economy.label(j)} — Lv ${economy.levelFor(u.xp)}`)])); },
    async groups(c) { const g = new Set([...Object.keys(stores.world.data.groups), ...Object.keys(stores.features.data.groups), ...Object.keys(M().announce)]); return c.reply(box('🌍 GROUPS', [`Known groups: ${g.size}`, `Announcement opt-ins: ${Object.keys(M().announce).length}`])); },
    async banuser(c, a) { const j = jidFrom(c, a); if (!j) return c.reply(box('🚫 BAN', ['Use $banuser @user (or reply / number)'])); if (j === c.senderId) return c.reply(box('🚫 BAN', ['You cannot ban yourself.'])); if (!M().banned.includes(j)) M().banned.push(j); misc.save(); return c.reply(box('🚫 BANNED', [`${economy.label(j)} can no longer use $ commands.`])); },
    async unbanuser(c, a) { const j = jidFrom(c, a); if (!j) return c.reply(box('✅ UNBAN', ['Use $unbanuser @user (or reply / number)'])); M().banned = M().banned.filter((x) => x !== j); misc.save(); return c.reply(box('✅ UNBANNED', [`${economy.label(j)} can use the bot again.`])); },
    async logs(c) { const l = errors.slice(-8); return c.reply(box('📜 RECENT ERRORS', l.length ? l.map((x) => String(x).slice(0, 120)) : ['No errors recorded 🎉'])); },
    async broadcast(c, a) {
      const text = String(a).trim().slice(0, 600); if (!text) return c.reply(box('📢 BROADCAST', ['Use $broadcast <message>', 'Only sent to groups that opted in with $announcements on.']));
      const targets = Object.keys(M().announce).filter((k) => M().announce[k]).slice(0, 50); if (!targets.length) return c.reply(box('📢 BROADCAST', ['No groups have opted in yet.']));
      let ok = 0; for (const t of targets) { try { await c.sock.sendMessage(t, { text: box('📢 ANNOUNCEMENT', [text, '', 'Stop these with $announcements off']) }); ok++; } catch (e) { log.error('[owner] broadcast failed:', e.message); } await sleep(delayMs); }
      return c.reply(box('📢 BROADCAST', [`Delivered to ${ok}/${targets.length} opted-in group(s).`]));
    },
    async restart(c, a) { if (!confirmed(c, 'restart', String(a).trim())) { confirmGate(c, 'restart'); return c.reply(box('⚠️ RESTART', ['Needs a process manager (pm2/panel) to start again.', 'Confirm within 60s: $restart confirm'])); } await c.reply(box('🔄 RESTARTING', ['Saving data and exiting…'])); Object.values(stores).forEach((s) => s.flush()); setTimeout(() => exit(0), 500); },
    async shutdown(c, a) { if (!confirmed(c, 'shutdown', String(a).trim())) { confirmGate(c, 'shutdown'); return c.reply(box('⚠️ SHUTDOWN', ['The bot will stop until you start it manually.', 'Confirm within 60s: $shutdown confirm'])); } await c.reply(box('⏻ SHUTTING DOWN', ['Saving data and exiting…'])); Object.values(stores).forEach((s) => s.flush()); setTimeout(() => exit(0), 500); },
    async reload(c) { let n = 0; for (const s of Object.values(stores)) if (s.reload()) n++; return c.reply(box('🔄 RELOAD', [`Reloaded ${n} data file(s) from disk.`])); },
  };
  cmds.diagnostics = cmds.health;
  const aliases = { botinfo: 'botstats', status: 'botstats', backuplist: 'backups' };
  async function announcements(c, a) {
    if (!c.isGroup) return c.reply(box('📢 ANNOUNCEMENTS', ['Group admins use this inside their group.']));
    let ok = !!c.isOwner; if (!ok && c.getIsAdmin) { try { ok = !!(await c.getIsAdmin()); } catch (_) {} } if (!ok) return c.reply(box('🔒 ADMINS ONLY', ['Only group admins can change this.']));
    const v = String(a).trim().toLowerCase(); if (v !== 'on' && v !== 'off') return c.reply(box('📢 ANNOUNCEMENTS', [`Currently ${M().announce[c.chatId] ? 'ON' : 'OFF'}. Use $announcements on|off`]));
    if (v === 'on') M().announce[c.chatId] = true; else delete M().announce[c.chatId]; misc.save(); return c.reply(box('📢 ANNOUNCEMENTS', [v === 'on' ? '✅ This group will receive owner announcements.' : '🔕 Announcements turned off.']));
  }
  return { cmds, aliases, announcements, backup, autoBackup, list };
}
module.exports = { createOwner };
