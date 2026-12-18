'use strict';
const crypto = require('crypto');
const { box, num, dur } = require('./ui');

const FACTS = ['Honey never spoils — edible honey was found in ancient Egyptian tombs.', 'Octopuses have three hearts.', 'Bananas are berries, but strawberries are not.', 'A day on Venus is longer than its year.', 'Sharks existed before trees.', 'Your bones are about 5 times stronger than steel of the same weight.', 'There are more stars in the universe than grains of sand on Earth.', 'Wombat droppings are cube-shaped.', 'Lightning is about five times hotter than the surface of the Sun.', 'The Eiffel Tower grows slightly taller in summer heat.', 'A group of flamingos is called a flamboyance.', 'Water can boil and freeze at the same time (the triple point).'];
const JOKES = ['Why did the scarecrow win an award? He was outstanding in his field.', 'Why don\'t programmers like nature? Too many bugs.', 'I told my computer I needed a break. It said: "No problem, I\'ll go to sleep."', 'Why did the math book look sad? It had too many problems.', 'What do you call a fake noodle? An impasta.', 'Why can\'t your nose be 12 inches long? Because then it would be a foot.', 'What did the ocean say to the beach? Nothing, it just waved.', 'Why did the phone wear glasses? It lost its contacts.'];
const QUOTES = ['"The best way to predict the future is to create it." — Peter Drucker', '"It always seems impossible until it\'s done." — Nelson Mandela', '"Whether you think you can or you think you can\'t, you\'re right." — Henry Ford', '"The only way to do great work is to love what you do." — Steve Jobs', '"Well done is better than well said." — Benjamin Franklin', '"Do what you can, with what you have, where you are." — Theodore Roosevelt'];
const MOTIV = ['Small steps every day beat big plans someday. 💪', 'You are closer than you think. Keep going. 🔥', 'Discipline is choosing what you want most over what you want now. 👑', 'Progress, not perfection. ✨', 'Your future self is watching what you do today. 🎯', 'Start where you are. Use what you have. Do what you can. 🚀'];
const COMPL = ['You have a great sense of humor. 😄', 'You make this group better just by being here. 🌟', 'Your energy is contagious in the best way. ⚡', 'You are smarter than you give yourself credit for. 🧠', 'People are lucky to know you. 💛'];
const PICKUP = ['Are you a magician? Because whenever I look at you, everyone else disappears. ✨', 'Do you have a map? I keep getting lost in your smile. 🗺️', 'Is your name Wi-Fi? Because I\'m feeling a connection. 📶', 'Are you a campfire? Because you\'re hot and I want s\'more. 🔥'];
const FORTUNE = ['A pleasant surprise is waiting for you. 🍀', 'Big opportunities come to those who keep showing up. 🌠', 'Someone close is thinking of you today. 💭', 'Your patience will soon be rewarded. ⏳', 'Take the chance — future you will say thanks. 🎲', 'Expect good news before the week ends. 📬'];
const TRUTH = ['What is the most embarrassing song on your playlist?', 'What is a small thing that always makes your day better?', 'What is your biggest fear that is actually silly?', 'What was your favorite cartoon as a kid?', 'What is a skill you wish you had?', 'What is the best gift you have ever received?', 'What is your most-used emoji and why?', 'Who in this group would you trust with a secret?'];
const DARE = ['Send a voice note singing the first line of your favorite song. 🎤', 'Change your WhatsApp status to "I love Mondays" for 1 hour.', 'Send a selfie pulling your funniest (clean!) face. 😜', 'Type with your eyes closed: "I am the champion".', 'Say the alphabet backwards in a voice note.', 'Compliment the last person who messaged in the group.'];
const NHIE = ['Never have I ever stayed up all night gaming.', 'Never have I ever forgotten someone\'s birthday.', 'Never have I ever sent a message to the wrong chat.', 'Never have I ever pretended to be asleep.', 'Never have I ever laughed so hard I cried in public.'];
const MOSTLIKELY = ['Who is most likely to become a millionaire?', 'Who is most likely to oversleep tomorrow?', 'Who is most likely to get lost with GPS on?', 'Who is most likely to laugh at their own joke?', 'Who is most likely to reply "k" to everything?'];
const QUESTIONS = ['If you could master any skill instantly, what would it be?', 'What is the best meal you have ever had?', 'Which superpower would you pick?', 'What is one thing on your bucket list?', 'What would you do with a free day and no limits?'];
const ROASTS = ['{n} is the type to bring a map and still get lost. 🗺️', '{n}\'s phone battery lasts less than their excuses. 🔋', '{n} could be late to their own surprise party. ⏰', '{n} reads "seen" like it is an Olympic sport. 🏅', '{n} opens the fridge every 5 minutes hoping new food appeared. 🍕'];
const pick = (a, rng) => a[Math.floor(rng() * a.length)];

function calc(expr) {
  const s = String(expr).replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/'); if (!s || s.length > 80 || !/^[0-9+\-*/^%().]+$/.test(s)) throw new Error('bad');
  let i = 0;
  const peek = () => s[i];
  function num_() { if (peek() === '(') { i++; const v = add(); if (peek() !== ')') throw new Error('bad'); i++; return v; } const m = s.slice(i).match(/^\d*\.?\d+/); if (!m) throw new Error('bad'); i += m[0].length; return parseFloat(m[0]); }
  function un() { if (peek() === '-') { i++; return -un(); } if (peek() === '+') { i++; return un(); } return pow(); }
  function pow() { const b = num_(); if (peek() === '^') { i++; return Math.pow(b, un()); } return b; }
  function mul() { let v = un(); while (peek() === '*' || peek() === '/' || peek() === '%') { const o = s[i++]; const r = un(); v = o === '*' ? v * r : o === '/' ? v / r : v % r; } return v; }
  function add() { let v = mul(); while (peek() === '+' || peek() === '-') { const o = s[i++]; const r = mul(); v = o === '+' ? v + r : v - r; } return v; }
  const v = add(); if (i !== s.length || !Number.isFinite(v)) throw new Error('bad'); return v;
}
const UNITS = { length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, ft: 0.3048, in: 0.0254, yd: 0.9144 }, weight: { kg: 1, g: 0.001, lb: 0.45359237, oz: 0.028349523 }, volume: { l: 1, ml: 0.001, gal: 3.785411784 } };
function convert(v, from, to) {
  from = from.toLowerCase(); to = to.toLowerCase();
  const T = { c: (x) => x, f: (x) => (x - 32) * 5 / 9, k: (x) => x - 273.15 }, F = { c: (x) => x, f: (x) => x * 9 / 5 + 32, k: (x) => x + 273.15 };
  if (T[from] && T[to]) return F[to](T[from](v));
  for (const g of Object.values(UNITS)) if (g[from] && g[to]) return v * g[from] / g[to];
  throw new Error('bad');
}
const parseDur = (t) => { const m = String(t).toLowerCase().match(/^(\d+)(s|m|h|d)$/); if (!m) return null; return parseInt(m[1], 10) * { s: 1000, m: 60000, h: 3600000, d: 86400000 }[m[2]]; };

function createFun({ store, economy, rng = Math.random, now = Date.now, log = console }) {
  const R = () => store.data.reminders;
  const hash = (s) => parseInt(crypto.createHash('sha1').update(s).digest('hex').slice(0, 8), 16);
  const name = (ctx, jid) => (jid === ctx.senderId && ctx.pushName) || economy.label(jid);
  const one = (arr) => (ctx) => ctx.reply(box('🎭', [pick(arr, rng)]));
  const cmds = {
    fact: (c) => c.reply(box('💡 FACT', [pick(FACTS, rng)])), joke: (c) => c.reply(box('😂 JOKE', [pick(JOKES, rng)])), quote: (c) => c.reply(box('📜 QUOTE', [pick(QUOTES, rng)])),
    motivation: (c) => c.reply(box('🔥 MOTIVATION', [pick(MOTIV, rng)])), compliment: (c) => c.reply(box('💛 COMPLIMENT', [`${c.target ? economy.label(c.target) + ': ' : ''}${pick(COMPL, rng)}`])),
    pickup: (c) => c.reply(box('😉 PICKUP LINE', [pick(PICKUP, rng)])), fortune: (c) => c.reply(box('🔮 FORTUNE', [pick(FORTUNE, rng)])),
    truth: (c) => c.reply(box('🫣 TRUTH', [pick(TRUTH, rng)])), dare: (c) => c.reply(box('🎯 DARE', [pick(DARE, rng)])),
    neverhaveiever: (c) => c.reply(box('🙈 NEVER HAVE I EVER', [pick(NHIE, rng)])), mostlikely: (c) => c.reply(box('🏅 MOST LIKELY', [pick(MOSTLIKELY, rng)])), question: (c) => c.reply(box('❓ QUESTION', [pick(QUESTIONS, rng)])),
    roast: (c) => { const who = c.target ? economy.label(c.target) : (c.pushName || 'You'); return c.reply(box('🔥 FRIENDLY ROAST', [pick(ROASTS, rng).replace('{n}', who), '', '(all in good fun)'])); },
    choose: (c, a) => { const o = String(a).split(/[|,]/).map((x) => x.trim()).filter(Boolean); if (o.length < 2) return c.reply(box('🎲 CHOOSE', ['Use $choose pizza | burger | rice'])); return c.reply(box('🎲 CHOOSE', [`I pick: ${pick(o, rng)}`])); },
    random: (c, a) => { const [lo, hi] = String(a).split(/\s+/).map(Number).filter(Number.isFinite); const A = hi === undefined ? 1 : Math.min(lo, hi), B = hi === undefined ? (lo || 100) : Math.max(lo, hi); return c.reply(box('🎲 RANDOM', [`${A + Math.floor(rng() * (B - A + 1))}  (range ${A}-${B})`])); },
    ship: (c) => { const m = c.mentions || []; const a = m[0] || c.senderId, b = m[1] || (m[0] ? c.senderId : null); if (!b) return c.reply(box('💞 SHIP', ['Use $ship @user1 @user2 (or @user).'])); const p = hash([a, b].sort().join('|')) % 101;
      return c.reply(box('💞 SHIP', [`${name(c, a)} ❤️ ${name(c, b)}`, `${'█'.repeat(Math.round(p / 10))}${'░'.repeat(10 - Math.round(p / 10))} ${p}%`, p > 75 ? 'Perfect match! 💍' : p > 40 ? 'There is potential 🌱' : 'Just friends 🤝'])); },
    rate: (c, a) => { const t = String(a).trim().slice(0, 40); if (!t) return c.reply(box('⭐ RATE', ['Use $rate <anything>'])); return c.reply(box('⭐ RATE', [`${t}: ${hash(t.toLowerCase()) % 11}/10`])); },
    time: (c, a) => { const z = String(a).trim() || 'UTC'; try { return c.reply(box('🕒 TIME', [`${z}: ${new Intl.DateTimeFormat('en-GB', { timeZone: z, dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(now()))}`])); } catch (_) { return c.reply(box('🕒 TIME', ['Unknown time zone. Example: $time Africa/Lagos'])); } },
    calc: (c, a) => { try { const v = calc(a); return c.reply(box('🧮 CALCULATOR', [`${String(a).trim()} = ${Number.isInteger(v) ? v : +v.toFixed(8)}`])); } catch (_) { return c.reply(box('🧮 CALCULATOR', ['Use $calc 12*(3+4)  — supports + - * / ^ % ( )'])); } },
    unit: (c, a) => { const m = String(a).trim().match(/^(-?\d*\.?\d+)\s*([a-z]+)\s+(?:to\s+)?([a-z]+)$/i); try { if (!m) throw 0; const v = convert(parseFloat(m[1]), m[2], m[3]); return c.reply(box('📏 UNIT', [`${m[1]} ${m[2]} = ${+v.toFixed(6)} ${m[3]}`])); } catch (_) { return c.reply(box('📏 UNIT', ['Use $unit 10 km mi', 'length, weight, volume, temperature (c f k)'])); } },
    async remind(c, a) {
      const t = String(a).trim(); const mine = R().filter((r) => r.jid === c.senderId);
      if (t === 'list') return c.reply(box('⏰ REMINDERS', mine.length ? mine.map((r) => `#${r.id} in ${dur(r.due - now())}: ${r.text}`) : ['None pending.']));
      const cm = t.match(/^cancel\s+(\w+)$/i); if (cm) { const i = R().findIndex((r) => r.id === cm[1] && r.jid === c.senderId); if (i < 0) return c.reply(box('⏰ REMINDERS', ['Not found.'])); R().splice(i, 1); store.save(); return c.reply(box('⏰ REMINDERS', ['Cancelled.'])); }
      const m = t.match(/^(\S+)\s*([\s\S]*)$/); const ms = m && parseDur(m[1]);
      if (!ms || ms < 5000 || ms > 7 * 86400000) return c.reply(box('⏰ REMIND', ['Use $remind 10m take a break', 'Time: 5s to 7d (s m h d). Also: $remind list / cancel <id>']));
      if (mine.length >= 5) return c.reply(box('⏰ REMIND', ['You already have 5 pending reminders.']));
      const id = crypto.randomBytes(2).toString('hex'); R().push({ id, jid: c.senderId, chatId: c.chatId, due: now() + ms, text: (m[2] || '⏰ Time is up!').slice(0, 200) }); store.save();
      return c.reply(box('⏰ REMINDER SET', [`In ${dur(ms)} — #${id}`]));
    },
    async timer(c, a) { return cmds.remind(c, `${String(a).trim().split(/\s+/)[0] || ''} ⏰ Timer finished!`); },
    async qr(c, a) { const t = String(a).trim().slice(0, 300); if (!t) return c.reply(box('▦ QR', ['Use $qr <text or link>']));
      try { const buf = await require('qrcode').toBuffer(t, { width: 400, margin: 2 }); await c.sock.sendMessage(c.chatId, { image: buf, caption: '▦ QR code' }, { quoted: c.message }); } catch (e) { log.error('[fun] qr failed:', e.message); await c.reply('⚠️ Could not create the QR code.'); } },
  };
  cmds.date = cmds.time;
  cmds.mostlikelyto = cmds.mostlikely;
  const aliases = { calculator: 'calc', insult: 'roast', quiz: undefined, wouldurather: undefined, couple: 'ship', compatibility: 'ship', motivate: 'motivation', neverhavei: 'neverhaveiever', nhie: 'neverhaveiever', stopwatch: undefined };
  Object.keys(aliases).forEach((k) => aliases[k] === undefined && delete aliases[k]);
  /** Deliver due reminders. Returns number sent. */
  async function tick(sock) {
    const due = R().filter((r) => r.due <= now()); let n = 0;
    for (const r of due) {
      try { await sock.sendMessage(r.chatId, { text: box('⏰ REMINDER', [`@${r.jid.split('@')[0]}: ${r.text}`]), mentions: [r.jid] }); n++; } catch (e) { log.error('[fun] reminder send failed:', e.message); if (now() - r.due < 3600000) continue; }
      const i = R().indexOf(r); if (i >= 0) R().splice(i, 1);
    }
    if (due.length) store.save(); return n;
  }
  return { cmds, aliases, tick, calc, convert };
}
module.exports = { createFun, calc, convert };
