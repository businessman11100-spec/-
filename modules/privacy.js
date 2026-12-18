'use strict';
const { box, num } = require('./ui');
/** What we store about a WhatsApp user, how to see it ($mydata) and how to erase it ($deleteaccount). */
function createPrivacy({ userStore, worldStore, miscStore, economy, ai }) {
  const U = () => userStore.data.users;
  function exportFor(jid) {
    const u = U()[jid]; const groups = Object.values(worldStore.data.groups).filter((g) => g.members[jid] !== undefined || g.classes[jid]).length;
    return { stored: !!u, profile: u ? { name: u.name, level: economy.levelFor(u.xp), rank: economy.rankFor(economy.levelFor(u.xp)), xp: u.xp, coins: u.coins, bank: u.bank, streak: u.streak, gamesWon: u.won, gamesPlayed: u.played, bio: u.bio, inventory: u.inv, created: u.created } : null, groupsWithActivity: groups, pendingReminders: miscStore.data.reminders.filter((r) => r.jid === jid).length };
  }
  function eraseFor(jid) {
    const had = !!U()[jid]; delete U()[jid]; userStore.save();
    for (const g of Object.values(worldStore.data.groups)) {
      delete g.members[jid]; delete g.classes[jid];
      for (const [k, gu] of Object.entries(g.guilds)) { gu.members = gu.members.filter((m) => m !== jid); if (!gu.members.length) delete g.guilds[k]; else if (gu.owner === jid) gu.owner = gu.members[0]; }
      if (g.mission) { delete g.mission.contributors[jid]; delete g.mission.claimed[jid]; }
    }
    worldStore.save(); miscStore.data.reminders = miscStore.data.reminders.filter((r) => r.jid !== jid); miscStore.save(); ai.clear(jid); ai.clear(`app:${jid}`);
    return { had };
  }
  const POLICY = ['We store only what the bot needs:', '• your WhatsApp ID, display name, XP, coins, items, game stats', '• AI chat memory for 30 min (RAM only)', '• reminders you set', 'Text you send to $ai commands goes to OpenAI.', 'We never sell data or read private chats.', '', 'See it: $mydata    Erase it: $deleteaccount', 'Full policy: open the app > Privacy.'];
  return { exportFor, eraseFor, POLICY, fmt: (jid) => { const d = exportFor(jid); return d.stored ? [`👤 ${d.profile.name || 'you'}`, `🏆 ${d.profile.rank} (Lv ${d.profile.level}) • ${num(d.profile.xp)} XP`, `💰 Wallet ${num(d.profile.coins)} • Bank ${num(d.profile.bank)}`, `🎮 Games ${d.profile.gamesWon}/${d.profile.gamesPlayed} • Streak ${d.profile.streak}`, `🌍 Groups with activity: ${d.groupsWithActivity}`, `⏰ Reminders: ${d.pendingReminders}`] : ['No profile is stored for you.']; }, box };
}
module.exports = { createPrivacy };
