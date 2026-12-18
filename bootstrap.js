'use strict';
// Entry point: restore data from the free cloud database (if configured), then start the bot + web app.
try { require('dotenv').config(); } catch (_) { /* optional */ }
const path = require('path');
const { createRemoteSync } = require('./modules/remoteSync');

(async () => {
  const sync = createRemoteSync({ dataDir: path.join(__dirname, 'data'), sessionDir: path.join(__dirname, 'session'), tenantsDir: path.join(__dirname, 'tenants') });
  if (sync.enabled) {
    global.syncKind = sync.kind + (sync.encrypted ? ' (encrypted)' : ' (NOT encrypted: set APP_SECRET)');
    try { await sync.pullAll(); } catch (e) { console.error('[sync] could not restore data (continuing with local files):', e.message); }
    sync.start();
  } else {
    console.log('[sync] cloud database not configured (SUPABASE_URL / SUPABASE_SERVICE_KEY): data is kept on local disk only.');
  }
  require('./index.js');
})();
