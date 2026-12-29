/* ============================================================
   CafeCompass — Static server + OpenStreetMap proxy
   - Serves the app locally
   - Proxies Nominatim geocoding and Overpass queries
   - Adds a clear User-Agent, basic throttling, and caching
   No Google APIs. No API keys.
   ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const APP_UA = process.env.CAFE_COMPASS_UA || 'CafeCompass/1.0 (local educational app; contact: local-user)';
const NOMINATIM_BASE = process.env.NOMINATIM_BASE || 'https://nominatim.openstreetmap.org';
const PHOTON_BASE = process.env.PHOTON_BASE || 'https://photon.komoot.io/api'; // OSM-indexed geocoder (spelling variants)
const OVERPASS_ENDPOINTS = [
  process.env.OVERPASS_BASE || 'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.woff2': 'font/woff2', '.md': 'text/markdown; charset=utf-8'
};

// ---------- tiny in-memory cache ----------
const cache = new Map();
function cacheGet(key, maxAgeMs) {
  const hit = cache.get(key);
  if (hit && (Date.now() - hit.t) < maxAgeMs) return hit.v;
  if (hit) cache.delete(key);
  return null;
}
function cacheSet(key, v, maxItems = 300) {
  cache.set(key, { t: Date.now(), v });
  if (cache.size > maxItems) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
}

// ---------- simple rate limiter ----------
let lastNominatim = 0;
let lastOverpass = 0;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function limitNominatim() {
  const wait = Math.max(0, 1100 - (Date.now() - lastNominatim));
  if (wait) await sleep(wait);
  lastNominatim = Date.now();
}
async function limitOverpass() {
  const wait = Math.max(0, 1200 - (Date.now() - lastOverpass));
  if (wait) await sleep(wait);
  lastOverpass = Date.now();
}

function json(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const full = path.resolve(ROOT, '.' + rel);
  if (!full.startsWith(ROOT + path.sep) && full !== ROOT) {
    return json(res, 403, { error: 'Forbidden' });
  }
  fs.stat(full, (err, stat) => {
    if (err || !stat.isFile()) return json(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    fs.createReadStream(full).pipe(res);
  });
}

async function readBody(req, limit = 20000) {
  return await new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > limit) { reject(new Error('Request too large')); req.destroy(); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => { try { controller.abort(); } catch (_) {} }, timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && (err.name === 'AbortError' || /aborted/i.test(err.message || ''))) {
      throw new Error('Upstream request timed out');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- OSM spelling-variant fallback (Photon indexes OpenStreetMap) ----------
const GEO_STOP_WORDS = new Set(['india', 'tamil', 'nadu', 'the', 'near', 'pin', 'code', 'district', 'city', 'town', 'village', 'area']);
function geoTokens(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(/\s+/).filter(t => t.length >= 3 && !GEO_STOP_WORDS.has(t));
}
function editDistance(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = temp;
    }
  }
  return prev[b.length];
}
function similarToken(a, b, maxDist) {
  if (a === b || a.startsWith(b) || b.startsWith(a)) return true;
  const limit = Math.max(1, Math.min(maxDist, Math.floor(Math.max(a.length, b.length) / 3)));
  return editDistance(a, b) <= limit;
}

async function photonOsmFallback(q) {
  // Nominatim does not fuzzy-match some OSM village names (e.g. "Alandurai" vs OSM's "Alanthurai").
  // Photon is an OpenStreetMap-indexed geocoder; only accept India results tied to a real OSM object
  // whose name closely matches the primary token and whose address matches a context token.
  const qTokens = geoTokens(q);
  if (qTokens.length < 2) return []; // require a city/district/PIN context to avoid false positives
  const primary = qTokens[0];
  const context = qTokens.slice(1);

  const upstream = new URL(PHOTON_BASE);
  upstream.searchParams.set('limit', '10');
  upstream.searchParams.set('lang', 'en');
  upstream.searchParams.set('q', q);

  const r = await fetchWithTimeout(upstream, {
    headers: { 'Accept': 'application/json', 'User-Agent': APP_UA }
  }, 10000);
  if (!r.ok) return [];
  const data = await r.json();
  const features = Array.isArray(data && data.features) ? data.features : [];

  return features.map(f => {
    const p = f.properties || {};
    const coords = f.geometry && Array.isArray(f.geometry.coordinates) ? f.geometry.coordinates : null;
    if (!coords || p.countrycode !== 'IN' || !p.osm_id || !p.osm_type) return null;
    const lat = Number(coords[1]), lon = Number(coords[0]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const nameTokens = geoTokens(p.name);
    if (!nameTokens.some(nt => similarToken(primary, nt, 2))) return null;
    const addressText = [p.name, p.county, p.city, p.district, p.state, p.postcode, p.street, p.country]
      .filter(Boolean).join(' ').toLowerCase();
    const addressTokens = geoTokens(addressText);
    if (!context.some(ct => addressText.includes(ct) || addressTokens.some(at => similarToken(ct, at, 1)))) return null;
    const display = [p.name, p.county || p.city || p.district, p.state, p.postcode, p.country].filter(Boolean).join(', ');
    return {
      place_id: `photon_${p.osm_type}_${p.osm_id}`,
      display_name: display || p.name,
      lat: String(lat),
      lon: String(lon),
      type: p.osm_value || p.type || 'place',
      class: p.osm_key || 'place',
      osm_type: p.osm_type,
      osm_id: p.osm_id
    };
  }).filter(Boolean).slice(0, 6);
}

async function handleGeocode(url, res) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 160);
  if (q.length < 2) return json(res, 400, { error: 'Missing or too short query' });
  const key = 'geo:' + q.toLowerCase();
  const cached = cacheGet(key, 1000 * 60 * 30);
  if (cached && cached.length) return json(res, 200, cached, { 'X-Cache': 'HIT' });

  await limitNominatim();
  const upstream = new URL('/search', NOMINATIM_BASE);
  upstream.searchParams.set('format', 'jsonv2');
  upstream.searchParams.set('limit', '6');
  upstream.searchParams.set('addressdetails', '1');
  upstream.searchParams.set('countrycodes', 'in'); // India-focused by default
  upstream.searchParams.set('q', q);

  const r = await fetchWithTimeout(upstream, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': APP_UA,
      'Accept-Language': 'en'
    }
  }, 12000);
  if (!r.ok) {
    const text = await r.text().catch(() => '');
    return json(res, 502, { error: 'Nominatim request failed', detail: text.slice(0, 180) });
  }
  let data = await r.json();
  let via = 'nominatim';
  if (Array.isArray(data) && data.length === 0) {
    try {
      const fallback = await photonOsmFallback(q);
      if (fallback.length) { data = fallback; via = 'photon-osm'; }
    } catch (_) { /* fallback is best-effort; Nominatim's empty result stands */ }
  }
  if (Array.isArray(data) && data.length) cacheSet(key, data);
  return json(res, 200, data, { 'X-Cache': 'MISS', 'X-Geocode-Source': via });
}

async function handleOverpass(req, res) {
  const body = await readBody(req, 30000);
  const params = new URLSearchParams(body);
  const query = (params.get('data') || '').trim();
  if (!query) return json(res, 400, { error: 'Missing Overpass query' });
  if (query.length > 5000) return json(res, 400, { error: 'Query too large' });
  // basic safety: only allow read-only Overpass queries
  if (!/\[out:json\]/i.test(query) || !/out\s+center/i.test(query)) {
    return json(res, 400, { error: 'Unsupported Overpass query' });
  }

  const key = 'overpass:' + query;
  const cached = cacheGet(key, 1000 * 60 * 5);
  if (cached) return json(res, 200, cached, { 'X-Cache': 'HIT' });

  await limitOverpass();
  let lastErr = null;
  for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
    const endpoint = OVERPASS_ENDPOINTS[i];
    try {
      const r = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'Accept': 'application/json',
          'User-Agent': APP_UA
        },
        body: 'data=' + encodeURIComponent(query)
      }, 28000);
      if (!r.ok) {
        const text = await r.text().catch(() => '');
        lastErr = new Error(`Overpass request failed (${r.status}): ${text.slice(0, 140)}`);
        if ([429, 502, 503, 504].includes(r.status) && i < OVERPASS_ENDPOINTS.length - 1) {
          await sleep(700 * (i + 1));
          continue;
        }
        return json(res, 502, { error: 'Overpass request failed', detail: String(lastErr.message).slice(0, 180) });
      }
      const data = await r.json();
      cacheSet(key, data);
      return json(res, 200, data, { 'X-Cache': 'MISS', 'X-Overpass-Endpoint': endpoint });
    } catch (err) {
      lastErr = err;
      if (i < OVERPASS_ENDPOINTS.length - 1) {
        await sleep(700 * (i + 1));
        continue;
      }
    }
  }
  return json(res, 502, { error: 'Overpass request failed', detail: String(lastErr && lastErr.message || lastErr || 'Unknown error').slice(0, 180) });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

  try {
    if (p === '/api/config' && req.method === 'GET') {
      return json(res, 200, {
        osmEnabled: true,
        nominatim: true,
        overpass: true,
        attribution: '© OpenStreetMap contributors'
      });
    }

    if (p === '/api/geocode' && req.method === 'GET') {
      return await handleGeocode(url, res);
    }

    if (p === '/api/overpass' && req.method === 'POST') {
      return await handleOverpass(req, res);
    }

    if (p.startsWith('/api/')) return json(res, 404, { error: 'Unknown endpoint' });
    return serveStatic(req, res, p);
  } catch (err) {
    console.error('[CafeCompass]', err.message);
    return json(res, 502, { error: 'Upstream request failed', detail: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`CafeCompass running at http://localhost:${PORT}`);
  console.log('Data source: OpenStreetMap (Overpass + Nominatim). No Google API keys.');
});
