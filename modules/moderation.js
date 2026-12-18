'use strict';
const fs = require('fs');
const path = require('path');
const { box, num } = require('./ui');

/** Extra group tools under $ (the original kick/ban/warn/mute/antilink/tagall... live in main.js, also under $). */
function createModeration({ store, world, economy, root, now = Date.now, log = console, isAdminFn, tenant = false }) {
  const F = () => store.data.flood;
  const hits = new Map();         // `${chat}|${user}` -> [timestamps]
  const noticed = new Map();
  const warnFile = path.join(root, 'data', 'warnings.json');
  const adminOk = async (c) => { if (c.isOwner) return true; try { return !!(c.getIsAdmin && await c.getIsAdmin()); } catch (_) { return false; } };
  const groupOnly = (c) => { if (!c.isGroup) { c.reply(box('👥 GROUP', ['This command works in groups only.'])); return true; } return false; };

  const cmds = {
    async antiflood(c, a) {
      if (groupOnly(c)) return; if (!(await adminOk(c))) return c.reply(box('🔒 ADMINS ONLY', ['Only group admins can change this.']));
      const v = String(a).trim().toLowerCase(); const cur = F()[c.chatId] || { on: false, limit: 6 };
      if (v === 'on' || v === 'off') cur.on = v === 'on'; else if (/^\d+$/.test(v) && +v >= 3 && +v <= 20) { cur.limit = +v; cur.on = true; }
      else return c.reply(box('🌊 ANTIFLOOD', [`Status: ${cur.on ? 'ON' : 'OFF'}  •  limit: ${cur.limit} messages / 10s`, 'Use $antiflood on | off | <3-20>', 'Members who flood get their messages deleted', '(the bot must be a group admin).']));
      F()[c.chatId] = cur; store.save(); return c.reply(box('🌊 ANTIFLOOD', [cur.on ? `✅ ON — limit ${cur.limit} messages / 10s` : '🔕 OFF']));
    },
    async groupstats(c) {
      if (groupOnly(c)) return; let meta = null; try { meta = await c.sock.groupMetadata(c.chatId); } catch (_) {}
      const wg = world._data().groups[c.chatId]; const top = wg ? Object.entries(wg.members).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];
      return c.reply(box('📊 GROUP STATS', [...(meta ? [`👥 Members: ${num((meta.participants || []).length)}`, `🛡️ Admins: ${num((meta.participants || []).filter((p) => p.admin).length)}`] : ['(member data unavailable)']), `📈 World XP: ${num(wg ? wg.xp : 0)}`, ...top.map(([j, x], i) => `${['🥇', '🥈', '🥉'][i]} ${economy.label(j)} — ${num(x)} XP`), `🌊 Antiflood: ${F()[c.chatId] && F()[c.chatId].on ? 'ON' : 'OFF'}`]));
    },
    async members(c) { if (groupOnly(c)) return; try { const m = await c.sock.groupMetadata(c.chatId); return c.reply(box('👥 MEMBERS', [`Total: ${num(m.participants.length)}`, `Admins: ${num(m.participants.filter((p) => p.admin).length)}`])); } catch (_) { return c.reply(box('👥 MEMBERS', ['Could not read the member list.'])); } },
    async poll(c, a) {
      const parts = String(a).split('|').map((x) => x.trim()).filter(Boolean);
      if (parts.length < 3 || parts.length > 13) return c.reply(box('📊 POLL', ['Use $poll Question | option 1 | option 2 | ...', '(2-12 options)']));
      try { await c.sock.sendMessage(c.chatId, { poll: { name: parts[0].slice(0, 200), values: parts.slice(1).map((x) => x.slice(0, 80)), selectableCount: 1 } }); } catch (e) { log.error('[mod] poll failed:', e.message); await c.reply('⚠️ Could not create the poll.'); }
    },
    async resetwarn(c) {
      if (groupOnly(c)) return; if (!(await adminOk(c))) return c.reply(box('🔒 ADMINS ONLY', ['Only group admins can reset warnings.']));
      const t = c.target; if (!t) return c.reply(box('⚠️ RESETWARN', ['Use $resetwarn @user (or reply to them).']));
      let data = {}; try { data = JSON.parse(fs.readFileSync(warnFile, 'utf8')); } catch (_) {}
      if (data[c.chatId] && data[c.chatId][t]) { delete data[c.chatId][t]; try { fs.writeFileSync(warnFile, JSON.stringify(data)); } catch (e) { return c.reply(box('⚠️ RESETWARN', ['❌ Could not save.'])); } return c.reply(box('✅ WARNINGS CLEARED', [`${economy.label(t)} now has 0 warnings.`])); }
      return c.reply(box('⚠️ RESETWARN', [`${economy.label(t)} has no warnings.`]));
    },
  };

  // ---- tenant-mode group tools (used by the multi-user platform; state lives in the tenant's own store) ----
  const MD = () => { const d = store.data; d.warns = d.warns || {}; d.antilink = d.antilink || {}; d.welcome = d.welcome || {}; return d; };
  const adm = async (c) => { try { return await isAdminFn(c.sock, c.chatId, c.senderId); } catch (_) { return {}; } };
  async function needAdmin(c, needBot) {
    if (!c.isGroup) { await c.reply(box('👥 GROUP', ['This command works in groups only.'])); return null; }
    const a = await adm(c); if (!c.isOwner && !a.isSenderAdmin) { await c.reply(box('🔒 ADMINS ONLY', ['Only group admins can use this.'])); return null; }
    if (needBot && !a.isBotAdmin) { await c.reply(box('⚠️ BOT NOT ADMIN', ['Make the bot a group admin first.'])); return null; } return a;
  }
  const act = async (c, jid, action, okText) => { try { await c.sock.groupParticipantsUpdate(c.chatId, [jid], action); return c.reply(box('✅ DONE', [okText])); } catch (e) { log.error('[mod] group action failed:', e.message); return c.reply(box('⚠️ FAILED', ['WhatsApp refused that action.'])); } };
  const tenantCmds = {
    async kick(c) { if (!(await needAdmin(c, true))) return; if (!c.target) return c.reply(box('👢 KICK', ['Use $kick @user (or reply to them).'])); if (c.target === c.senderId) return c.reply(box('👢 KICK', ['You cannot remove yourself.'])); return act(c, c.target, 'remove', `${economy.label(c.target)} was removed.`); },
    async promote(c) { if (!(await needAdmin(c, true))) return; if (!c.target) return c.reply(box('⬆️ PROMOTE', ['Use $promote @user'])); return act(c, c.target, 'promote', `${economy.label(c.target)} is now an admin.`); },
    async demote(c) { if (!(await needAdmin(c, true))) return; if (!c.target) return c.reply(box('⬇️ DEMOTE', ['Use $demote @user'])); return act(c, c.target, 'demote', `${economy.label(c.target)} is no longer an admin.`); },
    async closegroup(c) { if (!(await needAdmin(c, true))) return; try { await c.sock.groupSettingUpdate(c.chatId, 'announcement'); return c.reply(box('🔒 GROUP CLOSED', ['Only admins can write now.'])); } catch (_) { return c.reply(box('⚠️ FAILED', ['WhatsApp refused that action.'])); } },
    async opengroup(c) { if (!(await needAdmin(c, true))) return; try { await c.sock.groupSettingUpdate(c.chatId, 'not_announcement'); return c.reply(box('🔓 GROUP OPEN', ['Everyone can write now.'])); } catch (_) { return c.reply(box('⚠️ FAILED', ['WhatsApp refused that action.'])); } },
    async tagall(c, a) { if (!(await needAdmin(c, false))) return; try { const m = await c.sock.groupMetadata(c.chatId); const ids = m.participants.map((p) => p.id); await c.sock.sendMessage(c.chatId, { text: `📢 ${String(a).slice(0, 300) || 'Attention everyone!'}\n\n${ids.map((j) => `@${j.split('@')[0]}`).join(' ')}`, mentions: ids }); } catch (_) { await c.reply('⚠️ Could not read the member list.'); } },
    async hidetag(c, a) { if (!(await needAdmin(c, false))) return; try { const m = await c.sock.groupMetadata(c.chatId); await c.sock.sendMessage(c.chatId, { text: String(a).slice(0, 500) || '📢', mentions: m.participants.map((p) => p.id) }); } catch (_) { await c.reply('⚠️ Could not read the member list.'); } },
    async warn(c) {
      if (!(await needAdmin(c, false))) return; if (!c.target) return c.reply(box('⚠️ WARN', ['Use $warn @user (or reply to them).']));
      const w = (MD().warns[c.chatId] = MD().warns[c.chatId] || {}); w[c.target] = (w[c.target] || 0) + 1; store.save();
      if (w[c.target] >= 3) { const a = await adm(c); delete w[c.target]; store.save(); if (a.isBotAdmin) return act(c, c.target, 'remove', `${economy.label(c.target)} reached 3 warnings and was removed.`); return c.reply(box('⚠️ 3 WARNINGS', [`${economy.label(c.target)} reached 3 warnings.`, 'Make the bot admin so it can remove them.'])); }
      return c.reply(box('⚠️ WARNING', [`${economy.label(c.target)}: ${w[c.target]}/3`]));
    },
    async warnings(c) { if (!c.isGroup) return groupOnly(c); const t = c.target || c.senderId; const n = ((MD().warns[c.chatId] || {})[t]) || 0; return c.reply(box('⚠️ WARNINGS', [`${economy.label(t)}: ${n}/3`])); },
    async antilink(c, a) { if (!(await needAdmin(c, false))) return; const v = String(a).trim().toLowerCase(); if (v !== 'on' && v !== 'off') return c.reply(box('🔗 ANTILINK', [`Currently ${MD().antilink[c.chatId] ? 'ON' : 'OFF'}. Use $antilink on|off`, '(the bot must be a group admin to delete links)'])); if (v === 'on') MD().antilink[c.chatId] = true; else delete MD().antilink[c.chatId]; store.save(); return c.reply(box('🔗 ANTILINK', [v === 'on' ? '✅ Links from non-admins will be deleted.' : '🔕 OFF'])); },
    async welcome(c, a) { return welcomeCfg(c, a, 'welcome'); }, async goodbye(c, a) { return welcomeCfg(c, a, 'goodbye'); },
  };
  async function welcomeCfg(c, a, kind) {
    if (!(await needAdmin(c, false))) return; const cfg = (MD().welcome[c.chatId] = MD().welcome[c.chatId] || {}); const parts = String(a).trim().split(/\s+/); const k = parts[0] ? parts[0].toLowerCase() : ''; const rest = String(a).trim().slice(parts[0] ? parts[0].length : 0).trim(); const title = kind === 'welcome' ? '👋 WELCOME' : '👋 GOODBYE';
    if (k === 'on' || k === 'off') cfg[`${kind}On`] = k === 'on';
    else if (k === 'auto') delete cfg[`${kind}On`];
    else if (k === 'reset') delete cfg[`${kind}Text`];
    else if (k === 'set' && rest) { if (rest.length > 800) return c.reply(box(title, ['That text is too long (max 800 characters).'])); cfg[`${kind}Text`] = rest; }
    else { const state = cfg[`${kind}On`] === undefined ? 'AUTOMATIC (default for this bot)' : cfg[`${kind}On`] ? 'ON' : 'OFF'; return c.reply(box(title, [`Status: ${state}`, `Text: ${cfg[`${kind}Text`] ? 'custom' : 'default card'}`, '', `$${kind} on | off | auto`, `$${kind} set <text>   $${kind} reset`, kind === 'welcome' ? '$welcome test   (preview here)' : '', 'Words you can use: {name} {group} {count} {bot} {prefix} {links}'].filter(Boolean))); }
    store.save(); return c.reply(box(title, [`✅ Saved. ${kind} is ${cfg[`${kind}On`] === undefined ? 'AUTOMATIC' : cfg[`${kind}On`] ? 'ON' : 'OFF'}.`]));
  }
  const URL_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com\/)[^\s]+/i;
  if (tenant) { Object.assign(cmds, tenantCmds); cmds.resetwarn = async (c) => { if (!(await needAdmin(c, false))) return; if (!c.target) return c.reply(box('⚠️ RESETWARN', ['Use $resetwarn @user.'])); const w = MD().warns[c.chatId] || {}; delete w[c.target]; store.save(); return c.reply(box('✅ WARNINGS CLEARED', [`${economy.label(c.target)} now has 0 warnings.`])); }; }
  const aliases = { antispam: 'antiflood', stats: undefined, ...(tenant ? { setwelcome: undefined } : {}) };
  Object.keys(aliases).forEach((k) => aliases[k] === undefined && delete aliases[k]);

  /** Called for every group message. Returns true if the message was removed for flooding. */
  async function guard(raw) {
    if (tenant && raw.isGroup && !raw.message.key.fromMe && !raw.isOwner && (store.data.antilink || {})[raw.chatId] && URL_RE.test(String(raw.text || ''))) {
      let admin = {}; try { admin = await isAdminFn(raw.sock, raw.chatId, raw.senderId); } catch (_) {}
      if (!admin.isSenderAdmin && admin.isBotAdmin) { try { await raw.sock.sendMessage(raw.chatId, { delete: raw.message.key }); await raw.sock.sendMessage(raw.chatId, { text: box('🔗 NO LINKS', [`@${raw.senderId.split('@')[0]}, links are not allowed here.`]), mentions: [raw.senderId] }); return true; } catch (e) { log.error('[mod] antilink delete failed:', e.message); } }
    }
    const cfg = F()[raw.chatId]; if (!cfg || !cfg.on || !raw.isGroup || raw.message.key.fromMe || raw.isOwner) return false;
    const k = `${raw.chatId}|${raw.senderId}`; const t = now(); const arr = (hits.get(k) || []).filter((x) => t - x < 10000); arr.push(t); hits.set(k, arr); if (hits.size > 5000) hits.clear();
    if (arr.length <= cfg.limit) return false;
    if (isAdminFn) { try { const r = await isAdminFn(raw.sock, raw.chatId, raw.senderId); if (r && r.isSenderAdmin) return false; } catch (_) {} }
    try { await raw.sock.sendMessage(raw.chatId, { delete: raw.message.key }); } catch (e) { log.error('[mod] could not delete flood message (is the bot admin?)', e.message); return false; }
    if (t - (noticed.get(k) || 0) > 30000) { noticed.set(k, t); try { await raw.sock.sendMessage(raw.chatId, { text: box('🌊 SLOW DOWN', [`@${raw.senderId.split('@')[0]}, please do not flood the chat.`]), mentions: [raw.senderId] }); } catch (_) {} }
    return true;
  }
  return { cmds, aliases, guard };
}
module.exports = { createModeration };
