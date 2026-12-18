'use strict';
const box = (title, lines) => `╭━━━〔 ${title} 〕━━━╮\n${lines.flatMap((l) => String(l).split('\n')).map((l) => (l === '' ? '┃' : `┃ ${l}`)).join('\n')}\n╰━━━━━━━━━━━━━━━━━━━━━━╯`;
const num = (x) => Math.floor(Number(x) || 0).toLocaleString('en-US');
const dur = (ms) => { const s = Math.ceil(ms / 1000); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`; };
const BRAND = '👑 YOUNG CEO BOT';
module.exports = { box, num, dur, BRAND };
