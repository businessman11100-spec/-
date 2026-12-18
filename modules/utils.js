'use strict';
const { box, num, dur } = require('./ui');
const wiki = (s) => String(s).replace(/\s+/g, ' ').trim();

/** Free, key-less utilities: Open-Meteo (weather), open.er-api.com (currency), Wikipedia, is.gd, stopwatch. */
function createUtils({ fetchImpl, now = Date.now, log = console }) {
  const f = (...a) => (fetchImpl || globalThis.fetch)(...a);
  const cache = new Map();
  const getJson = async (url, ttl = 0, init = {}) => {
    const c = cache.get(url); if (c && now() - c.t < ttl) return c.v;
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10000);
    try { const r = await f(url, { signal: ctl.signal, headers: { 'User-Agent': 'young-ceo-bot' }, ...init }); if (!r.ok) throw new Error(`HTTP ${r.status}`); const v = await r.json(); if (ttl) { cache.set(url, { t: now(), v }); if (cache.size > 200) cache.clear(); } return v; }
    finally { clearTimeout(t); }
  };
  const WMO = { 0: 'Clear ☀️', 1: 'Mostly clear 🌤️', 2: 'Partly cloudy ⛅', 3: 'Overcast ☁️', 45: 'Fog 🌫️', 48: 'Fog 🌫️', 51: 'Light drizzle 🌦️', 53: 'Drizzle 🌦️', 55: 'Heavy drizzle 🌧️', 61: 'Light rain 🌦️', 63: 'Rain 🌧️', 65: 'Heavy rain 🌧️', 71: 'Light snow 🌨️', 73: 'Snow 🌨️', 75: 'Heavy snow ❄️', 80: 'Rain showers 🌦️', 81: 'Rain showers 🌧️', 82: 'Violent showers ⛈️', 95: 'Thunderstorm ⛈️', 96: 'Thunderstorm + hail ⛈️', 99: 'Thunderstorm + hail ⛈️' };
  const watch = new Map();
  const fail = (c, title, e) => { log.error(`[utils] ${title}:`, e && e.message); return c.reply(box(title, ['⚠️ Service unavailable right now. Try again later.'])); };

  const cmds = {
    async weather(c, a) {
      const q = String(a).trim().slice(0, 60); if (!q) return c.reply(box('🌤️ WEATHER', ['Use $weather <city>  e.g. $weather Lagos']));
      try {
        const g = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=en&format=json`, 3600000);
        const p = g.results && g.results[0]; if (!p) return c.reply(box('🌤️ WEATHER', [`Could not find "${q}".`]));
        const w = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`, 600000);
        const cu = w.current, d = w.daily;
        return c.reply(box(`🌤️ ${p.name}${p.country ? ', ' + p.country : ''}`, [WMO[cu.weather_code] || 'Weather', `🌡️ ${cu.temperature_2m}°C (feels ${cu.apparent_temperature}°C)`, `💧 Humidity ${cu.relative_humidity_2m}%   💨 Wind ${cu.wind_speed_10m} km/h`, `📈 Today ${d.temperature_2m_min[0]}° – ${d.temperature_2m_max[0]}°C   ☔ ${d.precipitation_probability_max[0]}%`]));
      } catch (e) { return fail(c, '🌤️ WEATHER', e); }
    },
    async currency(c, a) {
      const m = String(a).trim().match(/^(\d*\.?\d+)\s*([a-z]{3})\s+(?:to\s+)?([a-z]{3})$/i);
      if (!m) return c.reply(box('💱 CURRENCY', ['Use $currency 100 usd ngn']));
      try {
        const from = m[2].toUpperCase(), to = m[3].toUpperCase(); const j = await getJson(`https://open.er-api.com/v6/latest/${from}`, 3600000);
        if (j.result !== 'success' || !j.rates || !j.rates[to]) return c.reply(box('💱 CURRENCY', ['Unknown currency code.']));
        const v = parseFloat(m[1]) * j.rates[to];
        return c.reply(box('💱 CURRENCY', [`${m[1]} ${from} = ${v.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${to}`, `Rate: 1 ${from} = ${j.rates[to]} ${to}`, 'Rates by ExchangeRate-API (open access)']));
      } catch (e) { return fail(c, '💱 CURRENCY', e); }
    },
    async wikipedia(c, a) {
      const q = wiki(a).slice(0, 80); if (!q) return c.reply(box('📚 WIKIPEDIA', ['Use $wikipedia <topic>']));
      try {
        const j = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q.replace(/ /g, '_'))}`, 3600000);
        if (!j.extract) return c.reply(box('📚 WIKIPEDIA', [`No article found for "${q}".`]));
        return c.reply(box(`📚 ${j.title}`, [j.extract.slice(0, 700) + (j.extract.length > 700 ? '…' : ''), '', j.content_urls && j.content_urls.mobile ? j.content_urls.mobile.page : '']));
      } catch (e) { return e.message === 'HTTP 404' ? c.reply(box('📚 WIKIPEDIA', [`No article found for "${q}".`])) : fail(c, '📚 WIKIPEDIA', e); }
    },
    async shortlink(c, a) {
      const u = String(a).trim(); if (!/^https?:\/\/[^\s]+$/i.test(u)) return c.reply(box('🔗 SHORTLINK', ['Use $shortlink https://example.com/long/link']));
      try { const j = await getJson(`https://is.gd/create.php?format=json&url=${encodeURIComponent(u)}`); if (!j.shorturl) return c.reply(box('🔗 SHORTLINK', [j.errormessage ? String(j.errormessage).slice(0, 100) : 'Could not shorten that link.'])); return c.reply(box('🔗 SHORTLINK', [j.shorturl])); }
      catch (e) { return fail(c, '🔗 SHORTLINK', e); }
    },
    async stopwatch(c, a) {
      const v = String(a).trim().toLowerCase(); const k = c.senderId; const w = watch.get(k);
      if (v === 'stop' || v === 'lap' || v === 'reset') { if (!w) return c.reply(box('⏱️ STOPWATCH', ['Not running. Start with $stopwatch'])); const t = now() - w; if (v !== 'lap') watch.delete(k); return c.reply(box('⏱️ STOPWATCH', [`${v === 'lap' ? 'Lap' : 'Stopped'}: ${dur(t)}`])); }
      watch.set(k, now()); if (watch.size > 5000) watch.delete(watch.keys().next().value); return c.reply(box('⏱️ STOPWATCH', ['Started! $stopwatch lap  •  $stopwatch stop']));
    },
  };
  const aliases = { wiki: 'wikipedia', short: 'shortlink', forex: 'currency', rate2: undefined }; delete aliases.rate2;
  return { cmds, aliases };
}
module.exports = { createUtils };
