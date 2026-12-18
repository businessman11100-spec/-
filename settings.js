try { require('dotenv').config(); } catch (_) { /* dotenv optional: hosts also inject real env vars */ }

// YOUNG CEO BOT settings. Secrets come from environment variables (.env locally, dashboard on Render/Katabump).
const settings = {
  packname: 'YOUNG CEO BOT',
  author: 'YOUNG CEO',
  botName: 'YOUNG CEO BOT',
  botOwner: process.env.OWNER_NAME || 'YOUNG CEO',
  // Owner WhatsApp number: country code + number, no "+" and no spaces. 07034777523 (Nigeria) = 2347034777523
  ownerNumber: process.env.OWNER_NUMBER || '2347034777523',
  ownerEmail: (process.env.OWNER_EMAIL || 'kingomarix58@gmail.com').toLowerCase(),
  giphyApiKey: process.env.GIPHY_API_KEY || '',
  commandMode: 'public',
  maxStoreMessages: 20,
  storeWriteInterval: 10000,
  description: 'YOUNG CEO BOT - WhatsApp assistant with AI, games, economy and group tools.',
  version: '4.0.0',
  updateZipUrl: '', // updates are done by redeploying from your own GitHub repository
  knightApiUrl: process.env.KNIGHT_API_URL || 'https://knightbotapi.stream',
  knightApiKey: process.env.KNIGHT_API_KEY || 'knight',
  mediaApiUrl: process.env.MEDIA_API_URL || 'https://knightbotapi.stream',
  mediaApiKey: process.env.MEDIA_API_KEY || 'knight',
  princeApiUrl: process.env.PRINCE_API_URL || 'https://api.princetechn.com',
  princeApiKey: process.env.PRINCE_API_KEY || 'prince',
};

module.exports = settings;
