'use strict';
const { box, num } = require('./ui');
const W5 = ['apple', 'brave', 'cloud', 'dream', 'eagle', 'flame', 'grape', 'house', 'ivory', 'jolly', 'knife', 'lemon', 'mango', 'night', 'ocean', 'piano', 'queen', 'river', 'storm', 'tiger', 'ultra', 'vivid', 'water', 'youth', 'zebra', 'beach', 'candy', 'dance', 'earth', 'fresh', 'giant', 'happy', 'image', 'juice', 'kings', 'light', 'music', 'novel', 'olive', 'plant', 'quiet', 'robot', 'smile', 'table', 'unity', 'voice', 'world', 'young', 'bread', 'chair', 'dozen', 'field', 'glass', 'heart', 'input', 'jelly', 'koala', 'laugh', 'money', 'north'];
const HW = ['computer', 'elephant', 'football', 'mountain', 'universe', 'adventure', 'chocolate', 'telephone', 'umbrella', 'butterfly', 'dinosaur', 'treasure', 'sunshine', 'lightning', 'keyboard', 'notebook', 'galaxy', 'volcano', 'penguin', 'blanket'];
const MIN_BET = 10, MAX_BET = 5000;
const pick = (a, rng) => a[Math.floor(rng() * a.length)];

function createGames2({ economy, games, rng = Math.random, now = Date.now, onWin = () => {} }) {
  const S = new Map(), duels = new Map(), g2048 = new Map();
  const clear = (c) => { const s = S.get(c); if (s && s.timer) clearTimeout(s.timer); S.delete(c); };
  const active = (c) => { const s = S.get(c); if (s && now() > s.expires) { clear(c); return null; } return s || null; };
  games.extraBusy.push((c) => !!active(c));
  function begin(ctx, s) {
    if (games.busy(ctx.chatId)) { ctx.reply(box('🎮 GAME', ['A game is already running here.', 'Finish it or use $cancelgame.'])); return false; }
    const ms = s.ms || 600000; s.expires = now() + ms; s.starter = ctx.senderId; s.sock = ctx;
    s.timer = setTimeout(() => { if (S.get(ctx.chatId) === s) { S.delete(ctx.chatId); ctx.reply(box('⏰ TIME UP', ['Game ended due to inactivity.'])); } }, ms);
    if (s.timer.unref) s.timer.unref(); S.set(ctx.chatId, s); return true;
  }
  const reward = (ctx, jid, coins, xp) => { const u = economy.get(jid, jid === ctx.senderId ? ctx.pushName : undefined); const r = economy.quizReward(u, coins, xp); try { onWin(ctx); } catch (_) {} return r; };
  const payText = (r) => (r.capped ? 'Daily reward cap reached — no coins this time.' : `+${num(r.coins)} coins  +${r.xp} XP`);

  // ---------- Wordle ----------
  function wordleFeedback(word, guess) {
    const out = Array(5).fill('⬛'), left = {};
    for (let i = 0; i < 5; i++) { if (guess[i] === word[i]) out[i] = '🟩'; else left[word[i]] = (left[word[i]] || 0) + 1; }
    for (let i = 0; i < 5; i++) if (out[i] === '⬛' && left[guess[i]] > 0) { out[i] = '🟨'; left[guess[i]]--; }
    return out.join('');
  }
  async function wordleGuess(ctx, s, g) {
    if (!/^[a-z]{5}$/.test(g)) return ctx.reply(box('🟩 WORDLE', ['Guesses must be 5 letters (a-z).']));
    s.rows.push(`${wordleFeedback(s.word, g)}  ${g.toUpperCase()}`);
    if (g === s.word) { clear(ctx.chatId); const r = reward(ctx, ctx.senderId, 120, 40); return ctx.reply(box('🏆 WORDLE SOLVED', [...s.rows, '', `${economy.label(ctx.senderId)} got it in ${s.rows.length}/6`, payText(r)])); }
    if (s.rows.length >= 6) { clear(ctx.chatId); return ctx.reply(box('🟩 WORDLE OVER', [...s.rows, '', `The word was ${s.word.toUpperCase()}`])); }
    return ctx.reply(box('🟩 WORDLE', [...s.rows, '', `${6 - s.rows.length} tries left`]));
  }
  // ---------- Hangman ----------
  const hmView = (s) => [s.word.split('').map((c) => (s.got.includes(c) ? c.toUpperCase() : '_')).join(' '), `❤️ Lives: ${6 - s.wrong}`, `❌ Wrong: ${s.bad.join(' ').toUpperCase() || '—'}`];
  async function hmGuess(ctx, s, g) {
    if (!/^[a-z]+$/.test(g)) return ctx.reply(box('🪢 HANGMAN', ['Send a letter or the whole word.']));
    if (g.length > 1) { if (g === s.word) s.got = [...new Set(s.word)]; else { s.wrong++; } }
    else if (s.got.includes(g) || s.bad.includes(g)) return ctx.reply(box('🪢 HANGMAN', ['Already guessed that letter.']));
    else if (s.word.includes(g)) s.got.push(g); else { s.bad.push(g); s.wrong++; }
    if ([...new Set(s.word)].every((c) => s.got.includes(c))) { clear(ctx.chatId); const r = reward(ctx, ctx.senderId, 80, 30); return ctx.reply(box('🏆 HANGMAN WON', [s.word.toUpperCase(), economy.label(ctx.senderId), payText(r)])); }
    if (s.wrong >= 6) { clear(ctx.chatId); return ctx.reply(box('💀 HANGMAN OVER', [`The word was ${s.word.toUpperCase()}`])); }
    return ctx.reply(box('🪢 HANGMAN', hmView(s)));
  }
  // ---------- Connect 4 ----------
  const c4Render = (g) => `1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣\n${g.map((r) => r.map((c) => (c === 0 ? '⚪' : c === 1 ? '🔴' : '🟡')).join('')).join('\n')}`;
  function c4Win(g, r, c, p) {
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      let n = 1;
      for (const sgn of [1, -1]) { let y = r + dr * sgn, x = c + dc * sgn; while (y >= 0 && y < 6 && x >= 0 && x < 7 && g[y][x] === p) { n++; y += dr * sgn; x += dc * sgn; } }
      if (n >= 4) return true;
    }
    return false;
  }
  async function c4Move(ctx, s, col) {
    const g = s.grid; let r = 5; while (r >= 0 && g[r][col] !== 0) r--;
    if (r < 0) { await ctx.reply('That column is full — pick another.'); return true; }
    const p = s.turn + 1; g[r][col] = p; s.expires = now() + 600000;
    if (c4Win(g, r, col, p)) { clear(ctx.chatId); const w = s.players[s.turn]; const res = reward(ctx, w, 100, 40); const l = economy.get(s.players[1 - s.turn]); l.played++; await ctx.reply(box('🏆 CONNECT 4', [c4Render(g), '', `${economy.label(w)} wins!`, payText(res)])); return true; }
    if (g[0].every((x) => x !== 0)) { clear(ctx.chatId); await ctx.reply(box('🤝 CONNECT 4', [c4Render(g), 'Draw!'])); return true; }
    s.turn = 1 - s.turn; await ctx.reply(box('🔴🟡 CONNECT 4', [c4Render(g), '', `${s.turn ? '🟡' : '🔴'} ${economy.label(s.players[s.turn])}'s turn (type 1-7)`])); return true;
  }
  // ---------- Minesweeper ----------
  const NUM = ['⬛', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣'];
  const ROWN = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣'];
  const mRender = (s, showAll) => `⬛🇦🇧🇨🇩🇪🇫\n${s.mine.map((row, y) => ROWN[y] + row.map((m, x) => (m && (showAll || s.open[y][x]) ? '💥' : (s.open[y][x] || showAll) ? NUM[s.count(y, x)] : '🟦')).join('')).join('\n')}`;
  function mInit() { const mk = (v) => Array.from({ length: 6 }, () => Array(6).fill(v)); return { rows: mk(0), mine: mk(false), open: mk(false), placed: false }; }
  function mCount(s) { return (y, x) => { let n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dy || dx) && s.mine[y + dy] && s.mine[y + dy][x + dx]) n++; return n; }; }
  function mReveal(s, y, x) { const st = [[y, x]]; while (st.length) { const [cy, cx] = st.pop(); if (cy < 0 || cx < 0 || cy > 5 || cx > 5 || s.open[cy][cx] || s.mine[cy][cx]) continue; s.open[cy][cx] = true; if (s.count(cy, cx) === 0) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) st.push([cy + dy, cx + dx]); } }

  const cmds = {
    async wordle(ctx, a) {
      const g = String(a).trim().toLowerCase(); const s = active(ctx.chatId);
      if (!s || s.type !== 'wordle') { if (g && s) return ctx.reply(box('🎮 GAME', ['Another game is running here.'])); if (g) return ctx.reply(box('🟩 WORDLE', ['No wordle running. Start one with $wordle'])); if (!begin(ctx, { type: 'wordle', word: pick(W5, rng), rows: [] })) return; return ctx.reply(box('🟩 WORDLE', ['Guess the 5-letter word! 6 tries.', '🟩 right spot  🟨 wrong spot  ⬛ not in word', 'Type $wordle <word> or just the word.'])); }
      if (!g) return ctx.reply(box('🟩 WORDLE', [...s.rows, `${6 - s.rows.length} tries left`])); return wordleGuess(ctx, s, g);
    },
    async hm(ctx, a) {
      const g = String(a).trim().toLowerCase(); const s = active(ctx.chatId);
      if (!s || s.type !== 'hm') { if (g && s) return ctx.reply(box('🎮 GAME', ['Another game is running here.'])); if (g) return ctx.reply(box('🪢 HANGMAN', ['No game running. Start one with $hm'])); if (!begin(ctx, { type: 'hm', word: pick(HW, rng), got: [], bad: [], wrong: 0 })) return; return ctx.reply(box('🪢 HANGMAN', [...hmView(active(ctx.chatId)), '', 'Guess with $hm <letter> (or the whole word).'])); }
      if (!g) return ctx.reply(box('🪢 HANGMAN', hmView(s))); return hmGuess(ctx, s, g);
    },
    async connect4(ctx) { if (!ctx.isGroup && false) return; if (!begin(ctx, { type: 'c4', lobby: true, players: [ctx.senderId], grid: Array.from({ length: 6 }, () => Array(7).fill(0)), turn: 0, ms: 600000 })) return; return ctx.reply(box('🔴 CONNECT 4', [`${economy.label(ctx.senderId)} wants to play!`, 'Another player: send $join'])); },
    async join(ctx) {
      const s = active(ctx.chatId); if (!s || s.type !== 'c4' || !s.lobby) return ctx.reply(box('🎮 JOIN', ['Nothing to join right now.']));
      if (s.players[0] === ctx.senderId) return ctx.reply(box('🎮 JOIN', ['You need a different player to join.']));
      s.players.push(ctx.senderId); s.lobby = false; s.expires = now() + 600000;
      return ctx.reply(box('🔴🟡 CONNECT 4', [c4Render(s.grid), '', `🔴 ${economy.label(s.players[0])} vs 🟡 ${economy.label(s.players[1])}`, `🔴 goes first — type a column 1-7`]));
    },
    async duel(ctx, a) {
      const to = ctx.target; const bet = parseInt(String(a).split(/\s+/).filter((x) => /^\d+$/.test(x)).pop(), 10);
      if (!to || !(bet >= MIN_BET) || bet > MAX_BET) return ctx.reply(box('⚔️ DUEL', [`Use $duel @user <bet> (${MIN_BET}-${num(MAX_BET)}), or reply to them.`]));
      if (to === ctx.senderId) return ctx.reply(box('⚔️ DUEL', ['You cannot duel yourself.']));
      const u = economy.get(ctx.senderId, ctx.pushName); if (u.coins < bet) return ctx.reply(box('⚔️ DUEL', ['❌ Not enough coins for that bet.']));
      duels.set(`${ctx.chatId}|${to}`, { from: ctx.senderId, bet, expires: now() + 60000 });
      return ctx.reply(box('⚔️ DUEL CHALLENGE', [`${economy.label(ctx.senderId)} challenges ${economy.label(to)}`, `Bet: ${num(bet)} coins`, `${economy.label(to)}: $accept or $decline (60s)`]));
    },
    async accept(ctx) {
      const k = `${ctx.chatId}|${ctx.senderId}`; const d = duels.get(k); duels.delete(k);
      if (!d || now() > d.expires) return ctx.reply(box('⚔️ DUEL', ['No active challenge for you.']));
      const a = economy.get(d.from), b = economy.get(ctx.senderId, ctx.pushName);
      if (a.coins < d.bet || b.coins < d.bet) return ctx.reply(box('⚔️ DUEL', ['❌ One of you no longer has enough coins.']));
      let ra, rb, tries = 0; do { ra = 1 + Math.floor(rng() * 20); rb = 1 + Math.floor(rng() * 20); tries++; } while (ra === rb && tries < 5);
      if (ra === rb) return ctx.reply(box('⚔️ DUEL', [`Both rolled ${ra} — a draw. No coins moved.`]));
      const [w, l, wj, lj] = ra > rb ? [a, b, d.from, ctx.senderId] : [b, a, ctx.senderId, d.from];
      l.coins -= d.bet; w.coins += d.bet; w.won++; w.played++; l.played++; economy.addXp(w, 30);   // single synchronous step → atomic
      return ctx.reply(box('⚔️ DUEL RESULT', [`${economy.label(d.from)}: ${ra}   ${economy.label(ctx.senderId)}: ${rb}`, `🏆 ${economy.label(wj)} wins ${num(d.bet)} coins!`]));
    },
    async decline(ctx) { const k = `${ctx.chatId}|${ctx.senderId}`; if (!duels.delete(k)) return ctx.reply(box('⚔️ DUEL', ['No active challenge for you.'])); return ctx.reply(box('⚔️ DUEL', ['Challenge declined.'])); },
    async minesweeper(ctx) { const s = mInit(); s.count = mCount(s); if (!begin(ctx, { type: 'mine', ...s, count: s.count, ms: 900000 })) return; const cur = active(ctx.chatId); cur.count = mCount(cur); return ctx.reply(box('💣 MINESWEEPER', [mRender(cur), '', '6×6, 6 mines. Reveal with $mine <A1>', 'Columns A-F, rows 1-6.'])); },
    async mine(ctx, a) {
      const s = active(ctx.chatId); if (!s || s.type !== 'mine') return ctx.reply(box('💣 MINESWEEPER', ['No game running. Start with $minesweeper']));
      const m = String(a).trim().toLowerCase().match(/^([a-f])([1-6])$/); if (!m) return ctx.reply(box('💣 MINESWEEPER', ['Use $mine <A1> (columns A-F, rows 1-6).']));
      const x = m[1].charCodeAt(0) - 97, y = parseInt(m[2], 10) - 1;
      if (!s.placed) { s.placed = true; let n = 0; while (n < 6) { const yy = Math.floor(rng() * 6), xx = Math.floor(rng() * 6); if (!s.mine[yy][xx] && !(Math.abs(yy - y) <= 1 && Math.abs(xx - x) <= 1)) { s.mine[yy][xx] = true; n++; } } }
      if (s.mine[y][x]) { clear(ctx.chatId); return ctx.reply(box('💥 BOOM', [mRender(s, true), 'You hit a mine!'])); }
      mReveal(s, y, x); s.expires = now() + 900000;
      const left = 36 - 6 - s.open.flat().filter(Boolean).length;
      if (left === 0) { clear(ctx.chatId); const r = reward(ctx, ctx.senderId, 100, 40); return ctx.reply(box('🏆 CLEARED', [mRender(s, true), economy.label(ctx.senderId), payText(r)])); }
      return ctx.reply(box('💣 MINESWEEPER', [mRender(s), `${left} safe cells left`]));
    },
    async '2048'(ctx, a) {
      const k = ctx.senderId; let st = g2048.get(k); const dirS = String(a).trim().toLowerCase();
      const spawn = (g) => { const e = []; g.forEach((r, y) => r.forEach((v, x) => !v && e.push([y, x]))); if (e.length) { const [y, x] = pick(e, rng); g[y][x] = rng() < 0.9 ? 2 : 4; } };
      if (!st || !dirS) { st = { g: Array.from({ length: 4 }, () => Array(4).fill(0)), score: 0 }; spawn(st.g); spawn(st.g); g2048.set(k, st); if (g2048.size > 2000) g2048.delete(g2048.keys().next().value); }
      if (dirS) {
        const map = { w: 'u', up: 'u', s: 'd', down: 'd', a: 'l', left: 'l', d: 'r', right: 'r' }; const dir = map[dirS]; if (!dir) return ctx.reply(box('🔢 2048', ['Move with $2048 w / a / s / d']));
        const rot = (g) => g[0].map((_, i) => g.map((r) => r[i]).reverse());           // clockwise
        let g = st.g, times = { l: 0, d: 1, r: 2, u: 3 }[dir]; for (let i = 0; i < times; i++) g = rot(g);
        let moved = false; g = g.map((row) => { const t = row.filter(Boolean); for (let i = 0; i < t.length - 1; i++) if (t[i] === t[i + 1]) { t[i] *= 2; st.score += t[i]; t.splice(i + 1, 1); } while (t.length < 4) t.push(0); if (t.some((v, i) => v !== row[i])) moved = true; return t; });
        for (let i = 0; i < (4 - times) % 4; i++) g = rot(g); st.g = g; if (moved) spawn(st.g);
        const can = st.g.some((r, y) => r.some((v, x) => !v || (st.g[y][x + 1] === v) || (st.g[y + 1] && st.g[y + 1][x] === v)));
        if (!can) { g2048.delete(k); return ctx.reply(box('🔢 2048 OVER', [st.g.map((r) => r.map((v) => String(v || '·').padStart(5)).join('')).join('\n'), `Score: ${num(st.score)}`])); }
      }
      return ctx.reply(box('🔢 2048', ['```' + st.g.map((r) => r.map((v) => String(v || '·').padStart(5)).join('')).join('\n') + '```', `Score: ${num(st.score)}`, 'Move: $2048 w/a/s/d']));
    },
    async cancelgame2(ctx) { const s = active(ctx.chatId); if (!s) return false; if (s.starter !== ctx.senderId && !ctx.isOwner && !(ctx.getIsAdmin && await ctx.getIsAdmin().catch(() => false))) return false; clear(ctx.chatId); return true; },
  };
  const aliases = { hangman: 'hm', challenge: 'duel', c4: 'connect4', mines: 'minesweeper', sweeper: 'minesweeper' };

  async function onPlain(ctx) {
    const s = active(ctx.chatId); if (!s) return false; const t = String(ctx.text || '').trim();
    if (s.type === 'wordle' && /^[a-zA-Z]{5}$/.test(t)) { await wordleGuess(ctx, s, t.toLowerCase()); return true; }
    if (s.type === 'c4' && !s.lobby && /^[1-7]$/.test(t) && ctx.senderId === s.players[s.turn]) return c4Move(ctx, s, parseInt(t, 10) - 1);
    return false;
  }
  return { cmds, aliases, onPlain, cancel: cmds.cancelgame2, _sessions: S };
}
module.exports = { createGames2 };
