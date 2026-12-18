'use strict';
/** Welcome / goodbye cards. Templates use {name} {group} {count} {bot} {prefix} {links} {time}. */
const DEFAULT_WELCOME = [
  '┏━━〔 🌟 WELCOME 〕━━┓',
  '┃ ✨ {name}',
  '┣━━━━━━━━━━━━━━━━━',
  '┃ 👥 Group ▸ {group}',
  '┃ 🔢 Member ▸ #{count}',
  '┃ 🤖 Bot ▸ {bot}',
  '┃ 📜 Send {prefix}menu to begin',
  '{links}',
  '┗━━━━〔 ENJOY YOUR STAY 〕━━━━┛',
].join('\n');
const DEFAULT_GOODBYE = ['┏━━〔 👋 GOODBYE 〕━━┓', '┃ {name} left {group}', '┃ 👥 Now {count} members', '┗━━━━━━━━━━━━━━━━━┛'].join('\n');
const MAX_TEMPLATE = 800;
const URL_RE = /^https?:\/\/[^\s<>"']{3,200}$/i;

/** Validates the link list from the settings screen. Returns a clean array or throws a message. */
function cleanLinks(list, fail) {
  if (!Array.isArray(list)) throw fail('Links must be a list.'); if (list.length > 3) throw fail('You can add up to 3 links.');
  return list.filter((l) => l && (l.label || l.url)).map((l) => { const label = String(l.label || '').trim().slice(0, 24); const url = String(l.url || '').trim(); if (!label) throw fail('Each link needs a label.'); if (!URL_RE.test(url)) throw fail(`"${label}": enter a full link starting with https://`); return { label, url }; });
}
const linkLines = (links) => (links || []).map((l) => `┃ 🔗 ${l.label} ▸ ${l.url}`).join('\n');

/** Fills the template. `names` are mention strings like "@2348012345678". Unknown {words} are left as typed. */
function render(template, { names, group, count, bot, prefix, links, now = new Date() }) {
  const vars = { name: names.join(', '), group, count: String(count), bot, prefix, links: linkLines(links), time: now.toISOString().slice(11, 16) + ' UTC' };
  const fill = (l) => l.replace(/\{(name|group|count|bot|prefix|links|time)\}/g, (_, k) => vars[k]);
  const lines = String(template || '').split('\n').map((l) => [l, fill(l)]).filter(([orig, done]) => !(done.trim() === '' && orig.trim() !== ''));   // a line that was only {links} vanishes when there are none
  return lines.map(([, done]) => done).join('\n').replace(/\n{3,}/g, '\n\n').slice(0, 1500);
}
module.exports = { DEFAULT_WELCOME, DEFAULT_GOODBYE, MAX_TEMPLATE, cleanLinks, render, URL_RE };
