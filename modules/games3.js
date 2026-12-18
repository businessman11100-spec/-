'use strict';
const { box, num } = require('./ui');
const pick = (a, rng) => a[Math.floor(rng() * a.length)];
const STARTS = ['The old lighthouse flickered once, then went dark.', 'Nobody believed the map was real until the door appeared.', 'On the first day of school, the robot raised its hand.', 'The treasure was not gold at all.', 'When the clock struck midnight, the whole town froze.', 'The dragon was actually afraid of mice.'];

function createGames3({ economy, games, rng = Math.random, now = Date.now, onWin = () => {} }) {
  const S = new Map();
  const clear = (c) => { const s = S.get(c); if (s && s.timer) clearTimeout(s.timer); S.delete(c); };
  const active = (c) => { const s = S.get(c); if (s && now() > s.expires) { clear(c); return null; } return s || null; };
  games.extraBusy.push((c) => !!active(c));
  function begin(ctx, s, ms) {
    if (games.busy(ctx.chatId)) { ctx.reply(box('🎮 GAME', ['A game is already running here.', 'Finish it or use $cancelgame.'])); return false; }
    s.expires = now() + ms; s.starter = ctx.senderId; s.ms = ms;
    s.timer = setTimeout(() => { if (S.get(ctx.chatId) === s) { finish(ctx, s, true); } }, ms); if (s.timer.unref) s.timer.unref();
    S.set(ctx.chatId, s); return true;
  }
  const touch = (s) => { s.expires = now() + s.ms; if (s.timer) { clearTimeout(s.timer); } };
  function rearm(ctx, s) { touch(s); s.timer = setTimeout(() => { if (S.get(ctx.chatId) === s) finish(ctx, s, true); }, s.ms); if (s.timer.unref) s.timer.unref(); }

  // ---- finishing logic: pays small capped rewards once, then removes the session ----
  function finish(ctx, s, timeout) {
    clear(ctx.chatId); const lines = [];
    if (s.type === 'chain') {
      const scores = Object.entries(s.scores).sort((a, b) => b[1] - a[1]);
      lines.push(timeout ? '⏰ Chain ended (no new word).' : '🛑 Chain ended.', `🔗 Words played: ${s.used.length}`);
      scores.slice(0, 3).forEach(([j, n], i) => { const u = economy.get(j); const r = n >= 3 ? economy.quizReward(u, Math.min(150, n * 15), Math.min(60, n * 5)) : null; if (r) try { onWin({ ...ctx, senderId: j }); } catch (_) {} lines.push(`${['🥇', '🥈', '🥉'][i]} ${economy.label(j)} — ${n} word(s)${r && !r.capped ? ` (+${r.coins} coins)` : ''}`); });
    } else if (s.type === 'story') {
      lines.push('📖 THE STORY', '', ...s.lines.map((l) => l.text), '', `Written by ${new Set(s.lines.map((l) => l.by)).size} player(s).`);
      const by = {}; s.lines.forEach((l) => { by[l.by] = (by[l.by] || 0) + 1; });
      Object.keys(by).forEach((j) => { if (s.lines.length >= 4) { const u = economy.get(j); economy.addXp(u, 15); } });
    } else if (s.type === 'bingo') lines.push(timeout ? '⏰ Bingo ended (inactive).' : '🛑 Bingo ended.', `Numbers drawn: ${s.drawn.length}`);
    ctx.reply(box(s.type === 'story' ? '📖 STORY CHAIN' : s.type === 'chain' ? '🔗 WORD CHAIN' : '🎱 BINGO', lines));
  }

  // ---- bingo helpers ----
  function card() { const cols = [[1, 15], [16, 30], [31, 45], [46, 60], [61, 75]].map(([lo, hi]) => { const p = []; for (let i = lo; i <= hi; i++) p.push(i); p.sort(() => rng() - 0.5); return p.slice(0, 5); }); const g = Array.from({ length: 5 }, (_, r) => cols.map((c) => c[r])); g[2][2] = 0; return g; }
  const hasLine = (g, d) => { const m = (v) => v === 0 || d.includes(v); const rows = g.some((r) => r.every(m)); const colz = [0, 1, 2, 3, 4].some((c) => g.every((r) => m(r[c]))); const dg = [0, 1, 2, 3, 4].every((i) => m(g[i][i])) || [0, 1, 2, 3, 4].every((i) => m(g[i][4 - i])); return rows || colz || dg; };
  const showCard = (g, d) => '```' + g.map((r) => r.map((v) => (v === 0 ? ' ★ ' : d.includes(v) ? `(${String(v).padStart(2)})`.replace('(', '[').replace(')', ']') : ` ${String(v).padStart(2)} `)).join(' ')).join('\n') + '```';

  const cmds = {
    async wordchain(c) { if (!begin(c, { type: 'chain', used: [], last: '', lastBy: '', scores: {} }, 120000)) return; return c.reply(box('🔗 WORD CHAIN', ['Send a word that starts with the', 'LAST LETTER of the previous word.', 'Words need 3+ letters, no repeats,', 'and you can\'t play twice in a row.', 'Ends after 2 min of silence or $endchain.', '', 'First word: just type any word!'])); },
    async endchain(c) { const s = active(c.chatId); if (!s || s.type !== 'chain') return c.reply(box('🔗 WORD CHAIN', ['No chain running.'])); finish(c, s, false); },
    async storychain(c) { const first = pick(STARTS, rng); if (!begin(c, { type: 'story', lines: [{ text: first, by: 'bot' }], lastBy: '' }, 900000)) return; return c.reply(box('📖 STORY CHAIN', [first, '', 'Add the next sentence: $addline <text>', 'Different players take turns (max 20 lines).', 'Finish: $storyend'])); },
    async addline(c, a) {
      const s = active(c.chatId); if (!s || s.type !== 'story') return c.reply(box('📖 STORY CHAIN', ['No story running. Start with $storychain']));
      const t = String(a).replace(/\s+/g, ' ').trim().slice(0, 150); if (t.length < 5) return c.reply(box('📖 STORY CHAIN', ['Write a sentence (5-150 characters).']));
      if (s.lastBy === c.senderId) return c.reply(box('📖 STORY CHAIN', ['Let someone else add the next line first.']));
      s.lines.push({ text: t, by: c.senderId }); s.lastBy = c.senderId; rearm(c, s);
      if (s.lines.length >= 21) return finish(c, s, false);
      return c.reply(box('📖 STORY CHAIN', [`Line ${s.lines.length - 1}/20 added by ${economy.label(c.senderId)}`, 'Next: $addline <text>   End: $storyend']));
    },
    async storyend(c) { const s = active(c.chatId); if (!s || s.type !== 'story') return c.reply(box('📖 STORY CHAIN', ['No story running.'])); finish(c, s, false); },
    async bingo(c) { if (!begin(c, { type: 'bingo', drawn: [], cards: {}, lastDraw: 0 }, 600000)) return; return c.reply(box('🎱 BINGO', ['Get your card: $bingocard', 'Anyone draws a number: $bingodraw', 'Numbers are marked automatically.', 'Complete a row, column or diagonal,', 'then shout $bingoclaim !'])); },
    async bingocard(c) { const s = active(c.chatId); if (!s || s.type !== 'bingo') return c.reply(box('🎱 BINGO', ['No bingo running. Start with $bingo'])); if (!s.cards[c.senderId]) s.cards[c.senderId] = card(); return c.reply(box(`🎱 ${economy.label(c.senderId)}'s CARD`, [showCard(s.cards[c.senderId], s.drawn), '[ ] = drawn number, ★ = free'])); },
    async bingodraw(c) {
      const s = active(c.chatId); if (!s || s.type !== 'bingo') return c.reply(box('🎱 BINGO', ['No bingo running. Start with $bingo']));
      if (now() - s.lastDraw < 4000) return c.reply('⏳ Wait a few seconds between draws.'); s.lastDraw = now();
      const left = []; for (let i = 1; i <= 75; i++) if (!s.drawn.includes(i)) left.push(i); if (!left.length) return finish(c, s, false);
      const n = pick(left, rng); s.drawn.push(n); rearm(c, s); const L = n <= 15 ? 'B' : n <= 30 ? 'I' : n <= 45 ? 'N' : n <= 60 ? 'G' : 'O';
      return c.reply(box('🎱 BINGO', [`Drawn: ${L}-${n}`, `Recent: ${s.drawn.slice(-8).join(', ')}`, `(${s.drawn.length}/75)`]));
    },
    async bingoclaim(c) {
      const s = active(c.chatId); if (!s || s.type !== 'bingo') return c.reply(box('🎱 BINGO', ['No bingo running.']));
      const g = s.cards[c.senderId]; if (!g) return c.reply(box('🎱 BINGO', ['You have no card. Get one with $bingocard']));
      if (!hasLine(g, s.drawn)) return c.reply(box('🎱 BINGO', ['❌ No complete line yet — keep playing!']));
      clear(c.chatId); const u = economy.get(c.senderId, c.pushName); const r = economy.quizReward(u, 150, 50); try { onWin(c); } catch (_) {}
      return c.reply(box('🏆 BINGO!', [showCard(g, s.drawn), `${economy.label(c.senderId)} wins!`, r.capped ? 'Daily reward cap reached — no coins this time.' : `+${num(r.coins)} coins  +${r.xp} XP`]));
    },
  };
  const aliases = { chain: 'wordchain', story: undefined, stopchain: 'endchain', draw: 'bingodraw', claim: 'bingoclaim', mycard: 'bingocard' };
  delete aliases.story;

  async function onPlain(ctx) {
    const s = active(ctx.chatId); if (!s || s.type !== 'chain') return false;
    const w = String(ctx.text || '').trim().toLowerCase(); if (!/^[a-z]{3,20}$/.test(w)) return false;
    if (s.lastBy === ctx.senderId) { await ctx.reply('⏳ Let someone else play first.'); return true; }
    if (s.last && w[0] !== s.last.slice(-1)) { await ctx.reply(`❌ "${w}" must start with "${s.last.slice(-1).toUpperCase()}".`); return true; }
    if (s.used.includes(w)) { await ctx.reply(`❌ "${w}" was already used.`); return true; }
    s.used.push(w); s.last = w; s.lastBy = ctx.senderId; s.scores[ctx.senderId] = (s.scores[ctx.senderId] || 0) + 1; rearm(ctx, s);
    await ctx.reply(`✅ ${w.toUpperCase()}  →  next starts with "${w.slice(-1).toUpperCase()}"  (${s.used.length})`); return true;
  }
  function cancel(ctx) { const s = active(ctx.chatId); if (!s) return false; clear(ctx.chatId); return true; }
  return { cmds, aliases, onPlain, cancel, _sessions: S };
}
module.exports = { createGames3 };
