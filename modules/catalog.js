'use strict';
/** Canonical command + module catalog for the multi-user platform. Only things with a real backend are listed. */
const RANK = { free: 0, starter: 1, pro: 2, business: 3, enterprise: 4 };
const M = (id, name, icon, category, minPlan, desc, commands, extra = {}) => ({ id, name, icon, category, minPlan, desc, commands, ...extra });

const MODULES = [
  M('core', 'System & Help', '🧭', 'System', 'free', 'Menu, help, settings panel, bot on/off and privacy tools. Always installed.', ['menu', 'help', 'settings', 'bot', 'privacy', 'mydata', 'deleteaccount'], { locked: true }),
  M('ai', 'AI Assistant', '🤖', 'AI', 'free', 'Ask questions, summarize, translate, write, code and study with AI.', ['ai', 'ask', 'explain', 'summarize', 'translate', 'rewrite', 'grammar', 'code', 'ideas', 'story', 'poem', 'math', 'homework', 'quizmaker', 'define', 'clearchat'], { feature: 'ai' }),
  M('ai_image', 'AI Image Generator', '🎨', 'AI', 'pro', 'Create pictures from a text description.', ['imagine'], { feature: 'ai' }),
  M('games', 'Games', '🎮', 'Games', 'free', 'Quizzes, word games, bingo, duels, connect-4 and more.', ['coinflip', 'dice', 'slots', 'rps', 'numberguess', 'mathquiz', 'scramble', 'riddle', 'trivia', 'guesscapital', 'emojiquiz', 'wouldyourather', 'wordle', 'hm', 'connect4', 'join', 'duel', 'accept', 'decline', 'minesweeper', '2048', 'wordchain', 'endchain', 'storychain', 'addline', 'storyend', 'bingo', 'bingocard', 'bingodraw', 'bingoclaim', 'cancelgame', 'games'], { feature: 'games' }),
  M('economy', 'Economy & Shop', '💰', 'Economy', 'free', 'Virtual coins, daily rewards, work, bank, shop and crates.', ['balance', 'daily', 'weekly', 'work', 'beg', 'crime', 'deposit', 'withdraw', 'transfer', 'shop', 'buy', 'inventory', 'use', 'crate', 'opencrate', 'richlist'], { feature: 'economy' }),
  M('profiles', 'Profiles, XP & Ranking', '🏆', 'Profile', 'free', 'Member profiles, XP from chatting, levels and leaderboards.', ['profile', 'rank', 'leaderboard', 'setbio'], { feature: 'xp', alsoFeatures: ['levelup'] }),
  M('sounds', 'Audio & Sound Effects', '🔊', 'Entertainment', 'pro', 'A soundboard of short sound effects for your groups.', ['sound', 'soundlist', 'soundsearch', 'randomsound'], { feature: 'sounds' }),
  M('fun', 'Entertainment', '🎭', 'Entertainment', 'free', 'Jokes, facts, truth or dare, ship, roasts and more.', ['fact', 'joke', 'quote', 'motivation', 'compliment', 'pickup', 'fortune', 'truth', 'dare', 'neverhaveiever', 'mostlikely', 'question', 'roast', 'choose', 'random', 'ship', 'rate'], { feature: 'fun' }),
  M('utilities', 'Productivity & Utilities', '🛠️', 'Utility', 'free', 'Calculator, units, reminders, timers, weather, currency and Wikipedia.', ['time', 'calc', 'unit', 'remind', 'timer', 'qr', 'weather', 'currency', 'wikipedia', 'shortlink', 'stopwatch'], { feature: 'fun' }),
  M('moderation', 'Group Moderation', '🛡️', 'Moderation', 'free', 'Kick, warn, promote, mute the group, anti-link, anti-flood and polls.', ['kick', 'warn', 'warnings', 'resetwarn', 'promote', 'demote', 'closegroup', 'opengroup', 'tagall', 'hidetag', 'antilink', 'antiflood', 'poll', 'groupstats', 'members'], {}),
  M('welcome', 'Welcome & Goodbye', '👋', 'Group management', 'free', 'Greet new members and say goodbye with your own messages.', ['welcome', 'goodbye'], {}),
  M('world', 'Group World & Missions', '🌍', 'Group management', 'pro', 'Classes, daily group missions and guilds that keep groups active.', ['classes', 'chooseclass', 'world', 'missions', 'complete', 'guild', 'guildrank', 'worldleaderboard'], { feature: 'world' }),
  M('custom', 'Custom Commands', '✨', 'Utility', 'starter', 'Create your own commands with a fixed reply.', ['addcmd', 'delcmd', 'cmdlist'], {}),
  M('owner_tools', 'Owner Tools', '👑', 'Owner tools', 'free', 'Tools for you as the bot owner: maintenance, bans, stats and logs.', ['maintenance', 'banuser', 'unbanuser', 'botstats', 'health', 'users', 'groups', 'logs'], { ownerOnly: true }),
];

const DESC = {
  menu: 'Show the command menu', help: 'Show help', settings: 'Open the tap-a-number settings panel', bot: 'Turn this bot on or off ($bot on / $bot off)', privacy: 'Privacy information', mydata: 'Show the data stored about you', deleteaccount: 'Delete your stored profile',
  ai: 'Chat with AI', ask: 'Ask a question', explain: 'Explain a topic simply', summarize: 'Summarize text', translate: 'Translate text', rewrite: 'Rewrite text better', grammar: 'Fix grammar', code: 'Help with code', ideas: 'Brainstorm ideas', story: 'Write a story', poem: 'Write a poem', math: 'Solve math', homework: 'Homework help', quizmaker: 'Make a quiz', define: 'Define a word', clearchat: 'Clear AI chat memory', imagine: 'Create an AI image',
  balance: 'Wallet and bank balance', daily: 'Daily reward', weekly: 'Weekly reward', work: 'Work for coins', beg: 'Beg for coins', crime: 'Risky coins', deposit: 'Move coins to bank', withdraw: 'Take coins from bank', transfer: 'Send coins to someone', shop: 'See the shop', buy: 'Buy an item', inventory: 'Your items', use: 'Use an item', crate: 'Buy a crate', opencrate: 'Open a crate', richlist: 'Richest members',
  profile: 'Your profile card', rank: 'Your level and rank', leaderboard: 'XP leaderboard', setbio: 'Set your bio', sound: 'Play a sound effect', soundlist: 'Browse sounds', soundsearch: 'Search sounds', randomsound: 'Play a random sound',
  kick: 'Remove a member (admins)', warn: 'Warn a member (3 warnings = removal)', warnings: 'See warnings', resetwarn: 'Clear a member\'s warnings', promote: 'Make a member admin', demote: 'Remove admin rights', closegroup: 'Only admins can write', opengroup: 'Everyone can write', tagall: 'Mention everyone', hidetag: 'Mention everyone silently', antilink: 'Delete links from non-admins ($antilink on|off)', antiflood: 'Delete message floods', poll: 'Create a poll', groupstats: 'Group statistics', members: 'Member count',
  welcome: 'Welcome new members ($welcome on|off|set <text>)', goodbye: 'Goodbye message ($goodbye on|off|set <text>)', addcmd: 'Create a custom command ($addcmd name | reply)', delcmd: 'Delete a custom command', cmdlist: 'List custom commands',
  maintenance: 'Pause the bot for everyone but you', banuser: 'Block a user', unbanuser: 'Unblock a user', botstats: 'Bot statistics', health: 'Bot health', users: 'Player list', groups: 'Group list', logs: 'Recent errors',
};
const USAGE = { translate: '$translate <language> <text>', remind: '$remind 10m <text>', buy: '$buy <item>', transfer: '$transfer @user <amount>', kick: '$kick @user', warn: '$warn @user', promote: '$promote @user', antilink: '$antilink on|off', welcome: '$welcome on|off|set <text>', goodbye: '$goodbye on|off|set <text>', addcmd: '$addcmd name | reply text', bot: '$bot on|off', sound: '$sound <name>', coinflip: '$coinflip heads|tails [bet]', weather: '$weather <city>', calc: '$calc 12*(3+4)' };
const ADMIN_CMDS = new Set(['kick', 'warn', 'resetwarn', 'promote', 'demote', 'closegroup', 'opengroup', 'tagall', 'hidetag', 'antilink', 'antiflood', 'welcome', 'goodbye']);
const MOD_EXTRA_PLAN = {};

const modById = Object.fromEntries(MODULES.map((m) => [m.id, m]));
const cmdModule = {}; MODULES.forEach((m) => m.commands.forEach((c) => { cmdModule[c] = m.id; }));
const COMMANDS = MODULES.flatMap((m) => m.commands.map((name) => ({ name, module: m.id, category: m.category, minPlan: MOD_EXTRA_PLAN[name] || m.minPlan, desc: DESC[name] || `Run $${name}`, usage: USAGE[name] || `$${name}`, permission: m.ownerOnly ? 'owner' : ADMIN_CMDS.has(name) ? 'group admin' : 'everyone', ownerOnly: !!m.ownerOnly })));
const cmdByName = Object.fromEntries(COMMANDS.map((c) => [c.name, c]));
/** Commands that exist in the single-owner bot but must never run for tenant bots (they affect the whole platform). */
const PLATFORM_ONLY = ['restart', 'shutdown', 'reload', 'backup', 'backups', 'restore', 'broadcast', 'gencode', 'payments', 'approve', 'reject', 'grant', 'ownerpanel', 'announcements', 'plans', 'premium', 'subscribe', 'redeem', 'features', 'premiuminfo', 'diagnostics', 'botinfo', 'status', 'backuplist'];
const CATEGORIES = ['System', 'Profile', 'Games', 'Moderation', 'Group management', 'Economy', 'AI', 'Entertainment', 'Utility', 'Owner tools'];
const planAllows = (planId, minPlan) => (RANK[planId] ?? 0) >= (RANK[minPlan] ?? 0);
module.exports = { MODULES, COMMANDS, CATEGORIES, RANK, PLATFORM_ONLY, modById, cmdByName, cmdModule, planAllows };
