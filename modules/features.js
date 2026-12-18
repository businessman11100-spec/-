'use strict';
const { box } = require('./ui');
const FEATURES = [
  { id: 'ai', label: '🤖 AI assistant' },
  { id: 'games', label: '🎮 Games' },
  { id: 'economy', label: '💰 Economy & shop' },
  { id: 'xp', label: '⭐ XP for chatting' },
  { id: 'levelup', label: '🎉 Level-up messages' },
  { id: 'sounds', label: '🔊 Sound effects' },
  { id: 'fun', label: '🎭 Fun & utilities' },
  { id: 'world', label: '🌍 Group world & missions' },
];
function createFeatures(store) {
  const d = store.data; d.global = d.global || {}; d.groups = d.groups || {};
  const isGroup = (c) => !!c && c.endsWith('@g.us');
  const own = (scope, chatId, id) => (scope === 'global' ? d.global[id] !== false : !(d.groups[chatId] && d.groups[chatId][id] === false));
  /** effective: global switch AND this group's switch */
  const isEnabled = (id, chatId) => d.global[id] !== false && (!isGroup(chatId) || own('group', chatId, id));
  function set(scope, chatId, id, val) {
    if (scope === 'global') d.global[id] = !!val; else { d.groups[chatId] = d.groups[chatId] || {}; d.groups[chatId][id] = !!val; }
    store.save();
  }
  function toggleIndex(scope, chatId, i) {
    const f = FEATURES[i - 1]; if (!f) return null;
    set(scope, chatId, f.id, !own(scope, chatId, f.id)); return f;
  }
  function panel(scope, chatId) {
    const lines = FEATURES.map((f, i) => `${i + 1}. ${own(scope, chatId, f.id) ? '✅' : '❌'} ${f.label}${scope === 'group' && d.global[f.id] === false ? ' (off globally)' : ''}`);
    return box(scope === 'global' ? '⚙️ GLOBAL SETTINGS' : '⚙️ GROUP SETTINGS', [...lines, '', 'Reply with a number to switch', 'it ON/OFF. Panel stays open 60s.']);
  }
  return { FEATURES, isEnabled, own, set, toggleIndex, panel };
}
module.exports = { createFeatures, FEATURES };
