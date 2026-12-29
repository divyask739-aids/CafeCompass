/* ============================================================
   CafeCompass — Real cafe data via OpenStreetMap
   - Leaflet map (initialized by app)
   - Overpass API for real cafes
   - Nominatim for location search (throttled, cached)
   - Browser geolocation
   No Google APIs. No fake cafe data.
   ============================================================ */
(function (global) {
  'use strict';

  const status = {
    serverAvailable: false,
    live: false,
    lastSource: 'OpenStreetMap',
    message: 'Real cafe data from OpenStreetMap'
  };

  // ---------- utilities ----------
  const now = () => Date.now();
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  function esc(s) { return String(s ?? ''); }

  function distanceKm(a, b) {
    if (!a || !b || typeof a.lat !== 'number' || typeof b.lat !== 'number') return null;
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return +(2 * R * Math.asin(Math.sqrt(s))).toFixed(2);
  }

  // ---------- simple cache (memory + localStorage) ----------
  let serverConfigPromise = null;
  const memCache = new Map();
  const CACHE_PREFIX = 'cc_cache_v2_';

  function cacheGet(key, maxAgeMs) {
    const m = memCache.get(key);
    if (m && (now() - m.t) < maxAgeMs) return m.v;
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if ((now() - parsed.t) < maxAgeMs) {
        memCache.set(key, parsed);
        return parsed.v;
      }
      localStorage.removeItem(CACHE_PREFIX + key);
    } catch (_) {}
    return null;
  }

  function cacheSet(key, value) {
    const entry = { t: now(), v: value };
    memCache.set(key, entry);
    try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry)); } catch (_) {
      // quota/private mode: memory cache still works
    }
  }

  // ---------- throttled fetch queue (per host key) ----------
  const queues = {};
  function throttle(key, minIntervalMs) {
    queues[key] = queues[key] || { last: 0, chain: Promise.resolve() };
    const q = queues[key];
    q.chain = q.chain.then(async () => {
      const wait = Math.max(0, minIntervalMs - (now() - q.last));
      if (wait) await sleep(wait);
      q.last = now();
    });
    return q.chain;
  }

  async function fetchJson(url, opts = {}, { throttleKey, minIntervalMs = 0, timeoutMs = 15000, timeoutMessage = 'The request timed out. Please try again.' } = {}) {
    if (throttleKey) await throttle(throttleKey, minIntervalMs);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try { controller.abort(); } catch (_) { /* ignore */ }
    }, timeoutMs);
    try {
      const res = await fetch(url, { ...opts, signal: controller.signal, headers: { 'Accept': 'application/json', ...(opts.headers || {}) } });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Request failed (${res.status})${text ? ': ' + text.slice(0, 120) : ''}`);
      }
      return await res.json();
    } catch (err) {
      if (err && (err.name === 'AbortError' || /aborted/i.test(err.message || ''))) {
        throw new Error(timeoutMessage);
      }
      if (err instanceof TypeError) {
        throw new Error('Network error while contacting the data service. Please check your connection and try again.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getServerConfig() {
    if (location.protocol === 'file:') return null;
    try {
      const cfg = await fetchJson('/api/config', {}, { timeoutMs: 2000 });
      status.serverAvailable = true;
      return cfg;
    } catch (_) {
      status.serverAvailable = false;
      return null;
    }
  }

  // ---------- Nominatim (location search) ----------
  function cleanText(value) {
    if (value == null) return '';
    const s = String(value).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    // Guard against garbled mojibake/control corruption (seen in some OSM tag values).
    if (/[\uFFFD]/.test(s)) return '';
    const replacementChars = (s.match(/[ÃÂâ�]/g) || []).length;
    if (replacementChars >= 2 && replacementChars / Math.max(s.length, 1) > 0.08) return '';
    return s;
  }

  function tag(tags, ...keys) {
    for (const k of keys) {
      const v = cleanText(tags[k]);
      if (v) return v;
    }
    return '';
  }

  function formatAddress(tags) {
    if (!tags) return '';
    const full = tag(tags, 'addr:full');
    if (full) return full;
    const house = tag(tags, 'addr:housenumber', 'addr:housename', 'addr:door');
    const street = tag(tags, 'addr:street', 'addr:place', 'addr:block', 'contact:street');
    const line1 = [house, street].filter(Boolean).join(' ').trim();
    const area = tag(tags, 'addr:neighbourhood', 'addr:suburb', 'addr:quarter', 'addr:hamlet', 'addr:district');
    const city = tag(tags, 'addr:city', 'addr:town', 'addr:village', 'addr:municipality', 'contact:city');
    const postcode = tag(tags, 'addr:postcode', 'contact:postcode');
    const parts = [];
    if (line1) parts.push(line1);
    if (area && area !== line1 && area !== city) parts.push(area);
    if (city && city !== area) parts.push(city);
    if (postcode) parts.push(postcode);
    return parts.filter(Boolean).join(', ');
  }

  function pickName(tags, fallback) {
    return tag(tags, 'name', 'name:en', 'brand', 'operator', 'alt_name') || fallback || 'Cafe';
  }

  function isRelevantCafe(tags) {
    const amenity = cleanText(tags.amenity).toLowerCase();
    const shop = cleanText(tags.shop).toLowerCase();
    if (amenity === 'cafe' || amenity === 'coffee_shop' || amenity === 'internet_cafe') return !isObviousNonCafeRetail(tags);
    if (shop === 'coffee' || shop === 'tea') return true;
    return false;
  }

  function isObviousNonCafeRetail(tags) {
    const name = pickName(tags, '').toLowerCase();
    const amenity = cleanText(tags.amenity).toLowerCase();
    const shop = cleanText(tags.shop).toLowerCase();
    const cuisine = cleanText(tags.cuisine).toLowerCase();
    const hasCafeCue = /coffee|tea|cafe|caf\u00e9|espresso|brew|bake|snack|dessert/.test(name + ' ' + cuisine + ' ' + shop);
    // Narrow guard: dairy/milk outlets are sometimes mistagged as amenity=cafe in OSM.
    const dairyLike = /\b(milk shop|milk parlou?r|dairy|avin milk|aavin)\b/.test(name) || (/\bavin\b/.test(name) && /\bstore\b/.test(name) && !hasCafeCue);
    if (amenity === 'cafe' && dairyLike && !hasCafeCue) return true;
    return false;
  }

  function normalizeOsmElement(el, center) {
    const tags = el.tags || {};
    const lat = typeof el.lat === 'number' ? el.lat : (center && center.lat);
    const lon = typeof el.lon === 'number' ? el.lon : (center && center.lon);
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;
    if (!isRelevantCafe(tags)) return null;

    const address = formatAddress(tags);
    const city = tag(tags, 'addr:city', 'addr:town', 'addr:village', 'addr:municipality', 'contact:city', 'addr:district');
    const neighbourhood = tag(tags, 'addr:neighbourhood', 'addr:suburb', 'addr:quarter', 'addr:hamlet', 'addr:district', 'addr:city', 'addr:town', 'addr:village');
    const opening = tag(tags, 'opening_hours');
    const website = tag(tags, 'website', 'contact:website', 'url');
    const phone = tag(tags, 'phone', 'contact:phone', 'contact:mobile');
    const outdoor = cleanText(tags.outdoor_seating).toLowerCase();
    const wifi = cleanText(tags.internet_access).toLowerCase();
    const takeaway = cleanText(tags.takeaway).toLowerCase();

    // only use fields that are actually present/verified from OSM tags
    const amenities = [];
    if (wifi === 'wlan' || wifi === 'yes') amenities.push('Wi-Fi (OSM)');
    if (outdoor === 'yes') amenities.push('Outdoor seating (OSM)');
    if (takeaway === 'yes') amenities.push('Takeaway (OSM)');
    if (cleanText(tags['diet:vegan']).toLowerCase() === 'yes') amenities.push('Vegan options (OSM)');
    if (cleanText(tags['diet:vegetarian']).toLowerCase() === 'yes') amenities.push('Vegetarian options (OSM)');
    if (cleanText(tags.wheelchair).toLowerCase() === 'yes') amenities.push('Wheelchair access (OSM)');

    const name = pickName(tags, 'Cafe');
    if (!name || name === 'Cafe' && !tags.name && !tags['name:en'] && !tags.brand && !tags.operator) {
      // keep unnamed cafes only if explicitly tagged as cafe/coffee shop (real OSM object) but label clearly
    }

    return {
      id: 'osm_' + el.type + '_' + el.id,
      osmType: el.type,
      osmId: el.id,
      source: 'osm',
      sourceLabel: 'OpenStreetMap',
      name,
      neighborhood: neighbourhood || city || '',
      city: city || '',
      address: address, // may be empty; UI labels unavailable
      lat,
      lng: lon,
      distance: undefined,
      rating: null,
      reviews: null,
      price: null,
      priceLabel: null,
      vibes: [],
      tags: [cleanText(tags.cuisine), cleanText(tags.amenity) === 'cafe' ? 'cafe' : null, cleanText(tags.shop) === 'coffee' ? 'coffee shop' : null].filter(Boolean),
      amenities,
      study: null,
      noise: null,
      capacity: null,
      hours: opening,
      website,
      phone,
      images: [],
      description: '',
      signature: '',
      hiddenGem: false,
      featured: false,
      mapsUri: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      osmTags: tags
    };
  }

  async function geocode(query) {
    const q = (query || '').trim();
    if (q.length < 2) return [];
    const key = 'geo_in_' + q.toLowerCase();
    const cached = cacheGet(key, 1000 * 60 * 30); // 30 min
    if (cached && cached.length) return cached;

    // A search started before /api/config resolves should still use the local proxy
    // (including its guarded OSM spelling-variant fallback).
    if (!status.serverAvailable && serverConfigPromise) await serverConfigPromise;

    let data;
    if (status.serverAvailable) {
      data = await fetchJson(`/api/geocode?q=${encodeURIComponent(q)}`, {}, { throttleKey: 'nominatim', minIntervalMs: 1100, timeoutMs: 12000, timeoutMessage: 'Location search timed out. Please try again.' });
    } else {
      // direct Nominatim (India-focused but still allows global results when user searches explicitly)
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(q)}&addressdetails=1&countrycodes=in`;
      data = await fetchJson(url, {}, { throttleKey: 'nominatim', minIntervalMs: 1100, timeoutMs: 12000, timeoutMessage: 'Location search timed out. Please try again.' });
    }
    const results = (Array.isArray(data) ? data : []).map(item => ({
      id: 'place_' + item.place_id,
      title: item.display_name.split(',').slice(0, 3).join(',').trim() || item.display_name,
      subtitle: item.display_name,
      lat: Number(item.lat),
      lng: Number(item.lon),
      type: item.type,
      source: 'nominatim'
    })).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));

    // Do not cache empty results: an unresolved spelling may be resolved by the OSM fallback later.
    if (results.length) cacheSet(key, results);
    return results;
  }

  function overpassQueryForArea(lat, lng, radiusM) {
    // Real cafe discovery around a point. Includes cafe/coffee shop; does not classify every restaurant as cafe.
    const r = Math.round(radiusM);
    return `[out:json][timeout:25];(node["amenity"="cafe"](around:${r},${lat},${lng});way["amenity"="cafe"](around:${r},${lat},${lng});relation["amenity"="cafe"](around:${r},${lat},${lng});node["shop"="coffee"](around:${r},${lat},${lng});way["shop"="coffee"](around:${r},${lat},${lng});relation["shop"="coffee"](around:${r},${lat},${lng}););out center tags 80;`;
  }

  const OVERPASS_ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ];

  const inflight = new Map();

  async function fetchOverpass(query, options = {}) {
    const body = 'data=' + encodeURIComponent(query);
    const force = !!options.force;
    const inflightKey = 'overpass:' + query;
    if (!force && inflight.has(inflightKey)) return inflight.get(inflightKey);

    const run = (async () => {
      if (status.serverAvailable) {
        return await fetchJson('/api/overpass', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body
        }, { throttleKey: 'overpass', minIntervalMs: 1200, timeoutMs: 30000, timeoutMessage: 'Cafe search timed out while contacting OpenStreetMap. Please try again.' });
      }

      let lastErr = null;
      for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
        const endpoint = OVERPASS_ENDPOINTS[i];
        try {
          return await fetchJson(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body
          }, { throttleKey: 'overpass', minIntervalMs: 1500, timeoutMs: 30000, timeoutMessage: 'Cafe search timed out while contacting OpenStreetMap. Please try again.' });
        } catch (err) {
          lastErr = err;
          const msg = String(err && err.message || '').toLowerCase();
          const retryable = msg.includes('timed out') || msg.includes('network error') || msg.includes('429') || msg.includes('504') || msg.includes('502') || msg.includes('503');
          if (!retryable || i === OVERPASS_ENDPOINTS.length - 1) break;
          await sleep(700 * (i + 1)); // small backoff before alternate endpoint
        }
      }
      throw lastErr || new Error('Cafe search failed.');
    })();

    inflight.set(inflightKey, run);
    try { return await run; } finally { inflight.delete(inflightKey); }
  }

  function roundCoord(n) { return Math.round(n * 100) / 100; } // ~1km cache bucket

  async function nearbyCafes(lat, lng, radiusM = 2500, options = {}) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('A valid location is required.');
    const radius = Math.max(300, Math.min(10000, Number(radiusM) || 2500));
    const cacheKey = `nearby_${roundCoord(lat)}_${roundCoord(lng)}_${Math.round(radius / 500) * 500}`;
    const cached = cacheGet(cacheKey, 1000 * 60 * 5); // 5 min
    if (cached && !options.force) return { cafes: cached, fromCache: true };

    const query = overpassQueryForArea(lat, lng, radius);
    let json;
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        json = await fetchOverpass(query, { force: attempt > 0 });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const msg = String(err && err.message || '').toLowerCase();
        const retryable = attempt === 0 && (msg.includes('timed out') || msg.includes('network error') || msg.includes('429') || msg.includes('503') || msg.includes('502') || msg.includes('504'));
        if (!retryable) break;
        await sleep(1200);
      }
    }
    if (lastErr) throw lastErr;

    const elements = Array.isArray(json && json.elements) ? json.elements : [];
    const seen = new Set();
    const cafes = [];
    for (const el of elements) {
      const norm = normalizeOsmElement(el, el.center);
      if (!norm) continue;
      if (seen.has(norm.id)) continue;
      seen.add(norm.id);
      norm.distance = distanceKm({ lat, lng }, { lat: norm.lat, lng: norm.lng });
      cafes.push(norm);
    }
    // sort by distance then name
    cafes.sort((a, b) => (a.distance ?? 999) - (b.distance ?? 999) || a.name.localeCompare(b.name));
    cacheSet(cacheKey, cafes);
    status.live = true;
    status.lastSource = 'OpenStreetMap Overpass';
    return { cafes, fromCache: false };
  }

  async function searchCafesByText(query, near) {
    // Use Nominatim to find a place, then Overpass around it.
    const places = await geocode(query);
    if (!places.length) return { places: [], cafes: [], center: null };
    const center = near || { lat: places[0].lat, lng: places[0].lng };
    const result = await nearbyCafes(center.lat, center.lng, 3500);
    // filter by text match against cafe name/address too
    const q = query.toLowerCase();
    const matched = result.cafes.filter(c => [c.name, c.neighborhood, c.city, c.address].filter(Boolean).some(v => v.toLowerCase().includes(q)));
    return { places, cafes: matched.length ? matched : result.cafes, center, allNearby: result.cafes };
  }

  function geolocate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Geolocation is not available in this browser.'));
      navigator.geolocation.getCurrentPosition(
        pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
        err => {
          const msg = err.code === 1 ? 'Location permission was declined.'
            : err.code === 2 ? 'Your location could not be determined.'
            : err.code === 3 ? 'Location request timed out.'
            : 'Could not determine your location.';
          reject(new Error(msg));
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 120000 }
      );
    });
  }

  async function init() {
    if (!serverConfigPromise) {
      serverConfigPromise = getServerConfig().then(s => { serverConfigPromise = null; return s; });
    }
    return serverConfigPromise;
  }

  function osmLink(cafe) {
    if (cafe.mapsUri) return cafe.mapsUri;
    if (cafe.osmType && cafe.osmId) return `https://www.openstreetmap.org/${cafe.osmType}/${cafe.osmId}`;
    if (typeof cafe.lat === 'number' && typeof cafe.lng === 'number') {
      return `https://www.openstreetmap.org/?mlat=${cafe.lat}&mlon=${cafe.lng}#map=18/${cafe.lat}/${cafe.lng}`;
    }
    return 'https://www.openstreetmap.org/';
  }

  function directionsLink(cafe) {
    if (typeof cafe.lat === 'number' && typeof cafe.lng === 'number') {
      return `https://www.openstreetmap.org/directions?to=${cafe.lat}%2C${cafe.lng}`;
    }
    return osmLink(cafe);
  }

  global.CafeApi = {
    status,
    init,
    geolocate,
    geocode,
    nearbyCafes,
    searchCafesByText,
    distanceKm,
    osmLink,
    directionsLink
  };
})(window);
