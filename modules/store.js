'use strict';
const fs = require('fs');
const path = require('path');
const flushers = new Set();
process.on('exit', () => { for (const f of flushers) f(); });

/** Tiny atomic JSON store: mutate store.data in place, call save(). Survives restarts. */
function createStore(file, defaults, flushMs = 2000) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    if (e.code !== 'ENOENT') { try { fs.copyFileSync(file, `${file}.corrupt-${Date.now()}`); } catch (_) {} console.error(`[store] ${path.basename(file)} unreadable, starting fresh (copy kept):`, e.message); }
    data = JSON.parse(JSON.stringify(defaults));
  }
  for (const k of Object.keys(defaults)) if (data[k] === undefined) data[k] = JSON.parse(JSON.stringify(defaults[k]));
  let dirty = false, timer = null;
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty) return;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(data)); fs.renameSync(tmp, file); dirty = false; }
    catch (e) { console.error(`[store] write failed ${path.basename(file)}:`, e.message); }
  };
  const save = () => { dirty = true; if (!timer) { timer = setTimeout(flush, flushMs); if (timer.unref) timer.unref(); } };
  const reload = () => {
    let fresh; try { fresh = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return false; }
    for (const k of Object.keys(defaults)) {
      const v = fresh[k] !== undefined ? fresh[k] : JSON.parse(JSON.stringify(defaults[k]));
      if (data[k] && typeof data[k] === 'object' && !Array.isArray(data[k]) && !Array.isArray(v)) { for (const kk of Object.keys(data[k])) delete data[k][kk]; Object.assign(data[k], v); } else data[k] = v;
    }
    dirty = false; return true;
  };
  flushers.add(flush);
  return { data, save, flush, reload, file };
}
const flushAll = () => { for (const f of flushers) f(); };
module.exports = { createStore, flushAll };
