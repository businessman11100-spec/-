'use strict';
const { box, num } = require('./ui');
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

const TRIVIA = [['What planet is known as the Red Planet?', 'mars'], ['How many continents are there?', '7|seven'], ['What gas do plants absorb from the air?', 'carbon dioxide|co2'], ['Who wrote Romeo and Juliet?', 'shakespeare|william shakespeare'], ['What is the largest ocean?', 'pacific|pacific ocean'], ['How many sides does a hexagon have?', '6|six'], ['What is H2O commonly called?', 'water'], ['Which animal is the largest on Earth?', 'blue whale|whale'], ['What is the hardest natural substance?', 'diamond'], ['How many minutes are in an hour?', '60|sixty'], ['What is the capital of Japan?', 'tokyo'], ['Which planet has rings and is the 6th from the Sun?', 'saturn'], ['What language is spoken in Brazil?', 'portuguese'], ['How many days are in a leap year?', '366'], ['What is the freezing point of water in Celsius?', '0|zero'], ['Which organ pumps blood?', 'heart'], ['What is the largest mammal on land?', 'elephant|african elephant'], ['Who painted the Mona Lisa?', 'leonardo da vinci|da vinci|leonardo'], ['What is the square root of 144?', '12|twelve'], ['Which metal is liquid at room temperature?', 'mercury']];
const RIDDLES = [['What has keys but cannot open locks?', 'piano|keyboard|a piano'], ['What gets wetter the more it dries?', 'towel|a towel'], ['What has hands but cannot clap?', 'clock|a clock'], ['What can you catch but not throw?', 'cold|a cold'], ['The more you take, the more you leave behind. What am I?', 'footsteps|steps'], ['What has a head and a tail but no body?', 'coin|a coin'], ['What goes up but never comes down?', 'age|your age'], ['I speak without a mouth and hear without ears. What am I?', 'echo|an echo'], ['What has many teeth but cannot bite?', 'comb|a comb'], ['What month has 28 days?', 'all|all of them|every month']];
const WORDS = ['banana', 'planet', 'rocket', 'garden', 'puzzle', 'jungle', 'guitar', 'pirate', 'silver', 'wizard', 'castle', 'dragon', 'island', 'bridge', 'summer', 'laptop', 'hammer', 'forest', 'marble', 'candle'];
const CAPITALS = [['France', 'paris'], ['Japan', 'tokyo'], ['Italy', 'rome'], ['Egypt', 'cairo'], ['Canada', 'ottawa'], ['Germany', 'berlin'], ['Spain', 'madrid'], ['Kenya', 'nairobi'], ['Nigeria', 'abuja'], ['Ghana', 'accra'], ['Australia', 'canberra'], ['Brazil', 'brasilia'], ['India', 'new delhi|delhi'], ['Argentina', 'buenos aires'], ['Russia', 'moscow'], ['Turkey', 'ankara'], ['Thailand', 'bangkok'], ['Greece', 'athens'], ['Norway', 'oslo'], ['Peru', 'lima']];
const EMOJIS = [['🦁👑', 'lion king|the lion king'], ['🕷️🧑', 'spiderman|spider man'], ['🧊❄️👸', 'frozen'], ['🦇🧑', 'batman|bat man'], ['🐠🔎', 'finding nemo|nemo'], ['🚢🧊💔', 'titanic'], ['🧙‍♂️💍', 'lord of the rings'], ['🏴‍☠️🌊', 'pirates of the caribbean|pirates'], ['🤖🚗', 'transformers'], ['🍫🏭', 'charlie and the chocolate factory|willy wonka']];
const WYR = ['be able to fly or be invisible?', 'have unlimited money or unlimited time?', 'live without music or without movies?', 'always be 10 minutes late or 20 minutes early?', 'speak every language or play every instrument?', 'live in the mountains or by the beach?', 'have a pause button or a rewind button for life?', 'be a famous singer or a famous scientist?'];
const SLOT = ['🍒', '🍋', '🔔', '💎', '7️⃣'];
const MIN_BET = 10, MAX_BET = 5000, TIME_MS = 30000;
const pick = (arr, rng) => arr[Math.floor(rng() * arr.length)];

function createGames({ economy, rng = Math.random, now = Date.now, timeoutMs = TIME_MS, onWin = () => {} }) {
  const sessions = new Map();    // chatId -> session
  const lastPlay = new Map();    // userId -> ts (anti-spam for bet games)
  const extraBusy = [];
  const end = (chatId) => { const s = sessions.get(chatId); if (s && s.timer) clearTimeout(s.timer); sessions.delete(chatId); };
  const active = (chatId) => { const s = sessions.get(chatId); if (s && now() > s.expires) { end(chatId); return null; } return s || null; };

  const busy = (chatId) => !!active(chatId) || extraBusy.some((f) => f(chatId));
  function start(ctx, s) {
    if (busy(ctx.chatId)) { ctx.reply(box('🎮 GAME', ['A game is already running here.', 'Answer it, wait for it to end, or use $cancelgame.'])); return false; }
    s.expires = now() + (s.ms || timeoutMs); s.starter = ctx.senderId;
    s.timer = setTimeout(() => { if (sessions.get(ctx.chatId) === s) { end(ctx.chatId); ctx.reply(box('⏰ TIME UP', [`Nobody got it. Answer: ${s.show}`])); } }, s.ms || timeoutMs);
    if (s.timer.unref) s.timer.unref();
    sessions.set(ctx.chatId, s); return true;
  }
  function parseBet(ctx, raw, u) {
    if (raw === undefined || raw === '') return { bet: 0 };
    const b = String(raw).toLowerCase() === 'all' ? Math.min(u.coins, MAX_BET) : (/^\d+$/.test(raw) ? parseInt(raw, 10) : NaN);
    if (!(b >= MIN_BET) || b > MAX_BET) { ctx.reply(box('🎰 BET', [`Bet ${MIN_BET}-${num(MAX_BET)} coins (or leave empty to play free).`])); return null; }
    if (b > u.coins) { ctx.reply(box('🎰 BET', ['❌ Not enough coins in your wallet.'])); return null; }
    return { bet: b };
  }
  function throttled(ctx) { const t = lastPlay.get(ctx.senderId) || 0; if (now() - t < 3000) { ctx.reply('⏳ Slow down a little.'); return true; } lastPlay.set(ctx.senderId, now()); return false; }
  /** settle: payout is total returned (0 = lost). Free play (bet 0) never changes coins. */
  function settle(u, bet, payout) { if (!bet) return; if (!economy.spend(u, bet, 'bet')) return; if (payout > 0) economy.addCoins(u, payout, 'win'); u.played++; if (payout > bet) u.won++; }
  const asBet = (ctx, a, argIdx) => { const u = economy.get(ctx.senderId, ctx.pushName); const parts = String(a).trim().split(/\s+/).filter(Boolean); return { u, parts, bet: parseBet(ctx, parts[argIdx], u) }; };

  const cmds = {
    async coinflip(ctx, a) { if (throttled(ctx)) return; const { u, parts, bet } = asBet(ctx, a, 1); const side = (parts[0] || '').toLowerCase();
      if (!['heads', 'tails', 'h', 't'].includes(side)) return ctx.reply(box('🪙 COINFLIP', ['Use $coinflip <heads|tails> [bet]']));
      if (!bet) return; const flip = rng() < 0.5 ? 'heads' : 'tails'; const win = flip[0] === side[0];
      settle(u, bet.bet, win ? Math.floor(bet.bet * 1.9) : 0);
      return ctx.reply(box('🪙 COINFLIP', [`It landed on ${flip.toUpperCase()}!`, win ? `✅ You win${bet.bet ? ` +${num(Math.floor(bet.bet * 0.9))}` : ''}` : `❌ You lose${bet.bet ? ` -${num(bet.bet)}` : ''}`, ...(bet.bet ? [`Wallet: ${num(u.coins)}`] : [])])); },
    async dice(ctx, a) { if (throttled(ctx)) return; const { u, bet } = asBet(ctx, a, 0); if (!bet) return; const me = 1 + Math.floor(rng() * 6), bot = 1 + Math.floor(rng() * 6);
      const payout = me > bot ? Math.floor(bet.bet * 1.9) : me === bot ? bet.bet : 0; settle(u, bet.bet, payout);
      return ctx.reply(box('🎲 DICE', [`You: ${me}   Bot: ${bot}`, me > bot ? '✅ You win!' : me === bot ? '🤝 Tie — bet returned' : '❌ Bot wins', ...(bet.bet ? [`Wallet: ${num(u.coins)}`] : [])])); },
    async slots(ctx, a) { if (throttled(ctx)) return; const { u, bet } = asBet(ctx, a, 0); if (!bet) return; const r = [0, 0, 0].map(() => pick(SLOT, rng));
      const same = new Set(r).size; const mult = same === 1 ? 10 : same === 2 ? 1.2 : 0; settle(u, bet.bet, Math.floor(bet.bet * mult));
      return ctx.reply(box('🎰 SLOTS', [r.join(' | '), same === 1 ? '💎 JACKPOT! ×10' : same === 2 ? '✨ Two match ×1.2' : '❌ No match', ...(bet.bet ? [`Wallet: ${num(u.coins)}`] : [])])); },
    async rps(ctx, a) { if (throttled(ctx)) return; const { u, parts, bet } = asBet(ctx, a, 1); const map = { rock: 0, r: 0, paper: 1, p: 1, scissors: 2, s: 2 }; const mine = map[(parts[0] || '').toLowerCase()];
      if (mine === undefined) return ctx.reply(box('✊ RPS', ['Use $rps <rock|paper|scissors> [bet]'])); if (!bet) return;
      const bot = Math.floor(rng() * 3), names = ['✊ Rock', '✋ Paper', '✌️ Scissors']; const res = (mine - bot + 3) % 3; // 0 tie,1 win,2 lose
      settle(u, bet.bet, res === 1 ? Math.floor(bet.bet * 1.9) : res === 0 ? bet.bet : 0);
      return ctx.reply(box('✊ RPS', [`You: ${names[mine]}`, `Bot: ${names[bot]}`, res === 1 ? '✅ You win!' : res === 0 ? '🤝 Tie' : '❌ You lose', ...(bet.bet ? [`Wallet: ${num(u.coins)}`] : [])])); },
    async numberguess(ctx) { const n = 1 + Math.floor(rng() * 100); if (start(ctx, { type: 'num', n, tries: 7, ms: 90000, show: String(n), coins: 150, xp: 40 })) return ctx.reply(box('🔢 NUMBER GUESS', ['I picked a number 1-100.', '7 tries, 90 seconds.', 'Just type your guess!'])); },
    async mathquiz(ctx) { const a = 2 + Math.floor(rng() * 40), b = 2 + Math.floor(rng() * 20), op = pick(['+', '-', '×'], rng); const ans = op === '+' ? a + b : op === '-' ? a - b : a * b;
      if (start(ctx, { type: 'text', answers: [String(ans)], show: String(ans), coins: 50, xp: 20 })) return ctx.reply(box('🧮 MATH QUIZ', [`${a} ${op} ${b} = ?`, 'First correct answer wins (30s).'])); },
    async scramble(ctx) { const w = pick(WORDS, rng); let s = w; for (let i = 0; i < 10 && s === w; i++) s = w.split('').sort(() => rng() - 0.5).join('');
      if (start(ctx, { type: 'text', answers: [w], show: w, coins: 60, xp: 20 })) return ctx.reply(box('🔤 SCRAMBLE', [`Unscramble: ${s.toUpperCase()}`, 'First correct answer wins (30s).'])); },
    async riddle(ctx) { const [q, a] = pick(RIDDLES, rng); if (start(ctx, { type: 'text', answers: a.split('|'), show: a.split('|')[0], coins: 70, xp: 25, ms: 45000 })) return ctx.reply(box('🧩 RIDDLE', [q, 'First correct answer wins (45s).'])); },
    async trivia(ctx) { const [q, a] = pick(TRIVIA, rng); if (start(ctx, { type: 'text', answers: a.split('|'), show: a.split('|')[0], coins: 60, xp: 25 })) return ctx.reply(box('🧠 TRIVIA', [q, 'First correct answer wins (30s).'])); },
    async guesscapital(ctx) { const [c, a] = pick(CAPITALS, rng); if (start(ctx, { type: 'text', answers: a.split('|'), show: a.split('|')[0], coins: 60, xp: 25 })) return ctx.reply(box('🌍 GUESS THE CAPITAL', [`What is the capital of ${c}?`, 'First correct answer wins (30s).'])); },
    async emojiquiz(ctx) { const [e, a] = pick(EMOJIS, rng); if (start(ctx, { type: 'text', answers: a.split('|'), show: a.split('|')[0], coins: 60, xp: 25 })) return ctx.reply(box('😀 EMOJI QUIZ', [`Which movie? ${e}`, 'First correct answer wins (30s).'])); },
    async wouldyourather(ctx) { return ctx.reply(box('🤔 WOULD YOU RATHER', [`Would you rather ${pick(WYR, rng)}`])); },
    async cancelgame(ctx) { const s = active(ctx.chatId); if (!s) return ctx.reply(box('🎮 GAME', ['No game is running.']));
      if (s.starter !== ctx.senderId && !ctx.isOwner && !(ctx.getIsAdmin && await ctx.getIsAdmin().catch(() => false))) return ctx.reply(box('🎮 GAME', ['Only the starter or an admin can cancel.']));
      end(ctx.chatId); return ctx.reply(box('🎮 GAME', ['Game cancelled.'])); },
    async games(ctx) { return ctx.reply(box('🎮 GAMES', ['🪙 $coinflip <h|t> [bet]', '🎲 $dice [bet]   🎰 $slots [bet]', '✊ $rps <r|p|s> [bet]', '🔢 $numberguess   🧮 $mathquiz', '🔤 $scramble   🧩 $riddle', '🧠 $trivia   🌍 $guesscapital', '😀 $emojiquiz   🤔 $wouldyourather', '🟩 $wordle   🪢 $hm (hangman)', '🔴 $connect4 + $join   ⚔️ $duel @user <bet>', '💣 $minesweeper   🔢 $2048', '🛑 $cancelgame', '', `Bets: ${MIN_BET}-${num(MAX_BET)} virtual coins.`])); },
  };

  /** Handles plain (non-command) messages as answers. Returns true if consumed. */
  async function onPlain(ctx) {
    const s = active(ctx.chatId); if (!s) return false;
    const text = String(ctx.text || '').trim(); if (!text || text.length > 60) return false;
    const u = economy.get(ctx.senderId, ctx.pushName);
    if (s.type === 'num') {
      if (!/^\d{1,3}$/.test(text)) return false; const g = parseInt(text, 10);
      if (g === s.n) { end(ctx.chatId); return win(ctx, u, s); }
      s.tries--; if (s.tries <= 0) { end(ctx.chatId); await ctx.reply(box('🔢 GAME OVER', [`Out of tries! It was ${s.n}.`])); return true; }
      await ctx.reply(`${g < s.n ? '⬆️ Higher' : '⬇️ Lower'} — ${s.tries} tries left`); return true;
    }
    const t = norm(text); if (!s.answers.some((x) => norm(x) === t)) return false;
    end(ctx.chatId);                                                   // session removed BEFORE paying → no duplicate rewards
    return win(ctx, u, s);
  }
  async function win(ctx, u, s) {
    const r = economy.quizReward(u, s.coins, s.xp); try { onWin(ctx); } catch (_) {}
    await ctx.reply(box('🏆 WINNER', [`${economy.label(ctx.senderId)} got it!`, r.capped ? 'Daily reward cap reached — no coins this time.' : `+${num(r.coins)} coins  +${r.xp} XP`, ...(r.lv && r.lv.leveled ? [`🎉 Level up! Lv ${r.lv.level} ${r.lv.rank}`] : [])]));
    return true;
  }
  const aliases = { flip: 'coinflip', roll: 'dice', slot: 'slots', rockpaperscissors: 'rps', guess: 'numberguess', unscramble: 'scramble', capital: 'guesscapital', emoji: 'emojiquiz', wyr: 'wouldyourather', stopgame: 'cancelgame' };
  return { cmds, aliases, onPlain, busy, extraBusy, _sessions: sessions };
}
module.exports = { createGames };
