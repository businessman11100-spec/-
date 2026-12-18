async function githubCommand(sock, chatId, message) {
    const txt = '*YOUNG CEO BOT*\n\nPrivate WhatsApp assistant: AI, games, economy, group tools and a companion app.\n\nUse *$menu* to see everything.';
    await sock.sendMessage(chatId, { text: txt }, { quoted: message });
}

module.exports = githubCommand;
