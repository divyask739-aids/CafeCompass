/* ============================================================
   CafeCompass — Application controller
   Real cafe data from OpenStreetMap (Overpass + Nominatim).
   No fake cafe fallback data.
   ============================================================ */
(function (global) {
  'use strict';

  const Data = global.CafeData;
  const Store = global.CafeStore;
  const Api = global.CafeApi;
  const UI = global.CafeUI;
  const Motion = global.CafeMotion;

  const state = {
    query: '',
    vibe: null,
    collection: 'all',
    filters: { rating: 0, distance: 0, budget: 0, sort: 'featured' },
    cafes: [],          // real OSM cafes only
    userCoords: null,
    searchCenter: null,
    selectedPlaceLabel: '',
    gemIndex: 0,
    selectedMarker: null,
    matcher: { step: 0, answers: {} },
    studyFilters: {},
    timer: { total: 25 * 60, remaining: 25 * 60, running: false, interval: null },
    reviewIndex: 0,
    reviewCount: Data.REVIEWS.length,
    reviewTimer: null,
    map: null,
    markers: [],
    markerById: {},
    cityLayer: null,
    cityMarkers: {},
    outlineLayer: null,
    reveal: { done: false, active: false, timer: null },
    pickedLayer: null,
    radiusM: 3000,
    mapShouldFit: true,
    mapView: 'split',
    loadError: null,
    locationNotFound: '',
    emptyAction: null,
    loading: false
  };

  // Genuine India extent (OSM-derived boundary asset: assets/india-boundary.geojson)
  const INDIA_BOUNDS = [[6.4, 67.7], [35.8, 97.7]];
  const INDIA_REVEAL_BOUNDS = [[2.0, 62.0], [40.0, 103.0]];
  const INDIA_BOUNDARY_URL = 'assets/india-boundary.geojson';

  const $ = id => document.getElementById(id);
  const allCafes = () => [...state.cafes];
  const findCafe = id => allCafes().find(c => c.id === id) || (Store.get().snapshots || []).find(c => c.id === id);

  function persistSnapshots() {
    // store minimal snapshots for favourites/visited/compare so passport/compare survive reload
    const ids = new Set([...(Store.get().favourites || []), ...(Store.get().visited || []), ...(Store.get().compare || [])]);
    const snaps = (Store.get().snapshots || []).filter(s => ids.has(s.id));
    const byId = new Map(snaps.map(s => [s.id, s]));
    allCafes().forEach(c => {
      if (ids.has(c.id)) byId.set(c.id, { id: c.id, name: c.name, neighborhood: c.neighborhood || '', city: c.city || '', address: c.address || '', lat: c.lat, lng: c.lng, source: c.source, mapsUri: c.mapsUri, website: c.website || '', phone: c.phone || '', hours: c.hours || '', amenities: c.amenities || [], tags: c.tags || [] });
    });
    Store.setSnapshots([...byId.values()].slice(-60));
  }

  /* ---------------- Filtering / discovery ---------------- */
  function filteredCafes() {
    const f = state.filters;
    let list = allCafes();

    if (state.collection === 'favourites') list = list.filter(c => Store.isFavourite(c.id));
    if (state.collection === 'visited') list = list.filter(c => Store.isVisited(c.id));

    // Vibe filtering: OSM has no verified vibe tags. Only filter if a cafe actually has the vibe (none normally).
    // If user selected a vibe and no cafe has verified vibe data, we keep the real list but show a note in count.
    let vibeNote = '';
    if (state.vibe) {
      const vibeMatches = list.filter(c => (c.vibes || []).includes(state.vibe));
      if (vibeMatches.length > 0) {
        list = vibeMatches;
      } else {
        vibeNote = ' (vibe labels unavailable in OSM; showing real nearby cafes)';
      }
    }

    if (state.query) {
      const q = state.query.toLowerCase();
      list = list.filter(c => [c.name, c.neighborhood, c.city, c.address, ...(c.tags || [])]
        .filter(Boolean).some(s => String(s).toLowerCase().includes(q)));
    }
    if (f.rating > 0) list = list.filter(c => Number(c.rating) >= f.rating);
    if (f.budget > 0) {
      list = list.filter(c => {
        const note = Store.getPriceNote(c.id);
        if (!note || !note.label) return false; // no reliable price -> excluded when budget filter active
        const nums = String(note.label).replace(/,/g, '').match(/\d+(?:\.\d+)?/g);
        if (!nums) return false;
        const values = nums.map(Number).filter(n => Number.isFinite(n));
        if (!values.length) return false;
        const price = Math.max(...values); // use upper bound conservatively
        if (f.budget === 1) return price < 100;
        if (f.budget === 2) return price >= 100 && price <= 200;
        if (f.budget === 3) return price > 200 && price <= 400;
        if (f.budget === 4) return price > 400;
        return true;
      });
    }
    if (f.distance > 0) list = list.filter(c => c.distance != null && c.distance <= f.distance);

    const sorted = [...list];
    switch (f.sort) {
      case 'name': sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '')); break;
      case 'distance': sorted.sort((a, b) => (a.distance ?? 999) - (b.distance ?? 999)); break;
      case 'rating': sorted.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0)); break;
      default: sorted.sort((a, b) => (a.distance ?? 999) - (b.distance ?? 999) || (a.name || '').localeCompare(b.name || ''));
    }
    return { list: sorted, vibeNote };
  }

  function setEmptyAction(action) {
    state.emptyAction = action || null;
    const btn = $('emptyReset');
    if (!btn) return;
    btn.hidden = !action;
    btn.textContent = action === 'widen' ? 'Widen radius to 10 km' : 'Reset filters';
  }

  function radiusText() {
    return (state.radiusM / 1000).toFixed(state.radiusM % 1000 ? 1 : 0) + ' km';
  }

  function renderDiscovery(useSkeleton = false) {
    const grid = $('cafeGrid');
    const empty = $('cafeEmpty');
    const { list, vibeNote } = filteredCafes();

    if (!state.loading && state.locationNotFound) {
      UI.renderCards(grid, [], empty, false);
      UI.showEmptyState(empty, 'Location not found', `OpenStreetMap could not resolve “${state.locationNotFound}”. Check the spelling or include a nearby city, district, or PIN code in India.`);
      setEmptyAction(null);
      $('resultCount').textContent = 'Location not found';
      syncFilterBadge();
      return;
    }

    if (!state.loading && state.cafes.length === 0 && !state.loadError) {
      UI.renderCards(grid, [], empty, false);
      UI.showEmptyState(empty, 'Find real cafes in India', 'Use “Use my location” or search an Indian city, neighbourhood, area, or PIN code to load real cafe listings from OpenStreetMap.');
      setEmptyAction(state.searchCenter && state.radiusM < 10000 ? 'widen' : null);
      $('resultCount').textContent = state.searchCenter
        ? `0 real cafes · ${state.selectedPlaceLabel}`
        : 'No location selected yet';
      syncFilterBadge();
      return;
    }

    if (!state.loading && state.loadError && state.cafes.length === 0) {
      UI.renderCards(grid, [], empty, false);
      UI.showEmptyState(empty, 'Real cafe data unavailable', state.loadError + ' Check your connection or try a different location.');
      setEmptyAction(null);
      $('resultCount').textContent = 'Could not load real cafe data';
      syncFilterBadge();
      return;
    }

    UI.renderCards(grid, list, empty, useSkeleton);
    const bits = [`${list.length} real cafe${list.length === 1 ? '' : 's'}`];
    if (state.selectedPlaceLabel) bits.push(state.selectedPlaceLabel);
    if (state.query) bits.push(`“${state.query}”`);
    if (state.collection === 'favourites') bits.push('Favourites');
    if (state.collection === 'visited') bits.push('Visited');
    $('resultCount').textContent = 'Showing ' + bits.join(' · ') + vibeNote;

    if (list.length === 0 && state.cafes.length > 0) {
      const total = state.cafes.length;
      const where = state.selectedPlaceLabel ? ` near ${state.selectedPlaceLabel}` : '';
      let title = 'No cafes match your filters';
      let msg = `${total} real OSM cafe${total === 1 ? '' : 's'}${where} ${total === 1 ? 'is' : 'are'} loaded, but active filters hide ${total === 1 ? 'it' : 'them'}. Try clearing filters or widening the distance limit.`;
      if (state.query) {
        title = `No cafes match “${state.query}”`;
        msg = `${total} real OSM cafe${total === 1 ? '' : 's'}${where} ${total === 1 ? 'is' : 'are'} loaded, but none match that text. Search a place name to load cafes from a different area, or clear the text filter.`;
      } else if (state.filters.rating > 0) {
        msg += ' Ratings are usually unavailable in OpenStreetMap, so a minimum rating filter hides cafes without a verified rating.';
      } else if (state.filters.budget > 0) {
        msg += ' The INR budget filter hides cafes without a local price note.';
      }
      UI.showEmptyState(empty, title, msg);
      setEmptyAction('reset');
    } else {
      setEmptyAction(null);
    }

    document.querySelectorAll('.vibe-tile').forEach(t => t.classList.toggle('is-selected', t.dataset.vibe === state.vibe));
    syncFilterBadge();
  }

  function activeFilterCount() {
    const f = state.filters;
    return (f.rating > 0 ? 1 : 0) + (f.distance > 0 ? 1 : 0) + (f.budget > 0 ? 1 : 0) + (f.sort !== 'featured' ? 1 : 0) + (state.vibe ? 1 : 0) + (state.query ? 1 : 0);
  }

  function syncFilterBadge() {
    const n = activeFilterCount();
    const badge = $('activeFilterCount');
    if (badge) { badge.hidden = n === 0; badge.textContent = n; }
  }

  function resetFilters() {
    state.query = '';
    state.locationNotFound = '';
    state.vibe = null;
    state.filters = { rating: 0, distance: 0, budget: 0, sort: 'featured' };
    $('filterRating').value = 0;
    $('filterDistance').value = 0;
    $('ratingValue').textContent = 'Any';
    $('distanceValue').textContent = 'Any';
    $('sortSelect').value = 'featured';
    document.querySelectorAll('#filterBudget .segmented__btn').forEach(b => b.classList.toggle('is-selected', b.dataset.budget === '0'));
    $('searchInput').value = '';
    $('searchClear').hidden = true;
    renderDiscovery(true);
  }

  /* ---------------- Search ---------------- */
  let suggestTimer = null;
  function hideSuggestions() {
    const box = $('searchSuggestions');
    if (box) { box.hidden = true; $('searchInput').setAttribute('aria-expanded', 'false'); }
  }

  function renderSuggestions(items) {
    const box = $('searchSuggestions');
    if (!box) return;
    if (!items.length) { hideSuggestions(); return; }
    box.innerHTML = items.map((item, i) => `
      <button type="button" class="suggestion" role="option" data-suggest="${i}">
        <span class="suggestion__icon">${item.kind === 'place' ? '⌕' : '☕'}</span>
        <span class="suggestion__text"><strong>${UI.esc(item.title)}</strong><small>${UI.esc(item.subtitle || '')}</small></span>
        <span class="suggestion__tag ${item.kind === 'cafe' ? 'is-live' : ''}">${item.kind === 'cafe' ? 'OSM' : 'Place'}</span>
      </button>`).join('');
    box.hidden = false;
    $('searchInput').setAttribute('aria-expanded', 'true');
    box.querySelectorAll('[data-suggest]').forEach(btn => {
      btn.addEventListener('click', () => chooseSuggestion(items[Number(btn.dataset.suggest)]));
    });
  }

  async function chooseSuggestion(item) {
    hideSuggestions();
    if (!item) return;
    $('searchInput').value = item.title;
    $('searchClear').hidden = false;
    if (item.kind === 'cafe') {
      const cafe = findCafe(item.id);
      if (cafe) { focusCafeOnMap(cafe, true); UI.openCafeModal(cafe); }
      return;
    }
    if (item.kind === 'place') {
      clearPickedPoint();
      await loadCafesNear({ lat: item.lat, lng: item.lng }, item.title, true, { fromMapSearch: true });
    }
  }

  function localCafeSuggestions(q) {
    const term = q.trim().toLowerCase();
    if (!term) return [];
    return allCafes().filter(c => (c.name || '').toLowerCase().includes(term)).slice(0, 4).map(c => ({
      kind: 'cafe', id: c.id, title: c.name, subtitle: `${c.neighborhood || c.address || 'Real OSM cafe'}${c.distance != null ? ' · ' + c.distance.toFixed(2) + ' km' : ''}`
    }));
  }

  function initSearch() {
    const input = $('searchInput');
    input.addEventListener('input', () => {
      const q = input.value;
      $('searchClear').hidden = !q;
      clearTimeout(suggestTimer);
      suggestTimer = setTimeout(async () => {
        const term = q.trim();
        if (!term) { hideSuggestions(); return; }
        const local = localCafeSuggestions(term);
        renderSuggestions(local);
        if (term.length >= 3) {
          try {
            const places = await Api.geocode(term);
            const placeItems = places.slice(0, 4).map(p => ({ kind: 'place', title: p.title, subtitle: p.subtitle, lat: p.lat, lng: p.lng }));
            renderSuggestions([...local, ...placeItems].slice(0, 7));
          } catch (_) { /* keep local suggestions */ }
        }
      }, 350); // debounce; Nominatim also throttled in API
    });

    input.addEventListener('focus', () => { if (input.value.trim()) input.dispatchEvent(new Event('input')); });
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') hideSuggestions();
    });

    $('searchClear').addEventListener('click', () => {
      input.value = '';
      $('searchClear').hidden = true;
      state.query = '';
      hideSuggestions();
      renderDiscovery(true);
      input.focus();
    });

    $('heroSearch').addEventListener('submit', async e => {
      e.preventDefault();
      const q = input.value.trim();
      hideSuggestions();
      setMapFeedback('');
      if (!q) { state.query = ''; renderDiscovery(true); return; }

      const nearMe = /\b(near me|nearby|around me)\b/i.test(q);
      if (nearMe) {
        await findNearby();
        return;
      }

      // If query matches a loaded cafe name, filter locally
      const local = localCafeSuggestions(q);
      if (local.length > 0 && q.length < 4) {
        state.query = q;
        state.collection = 'all';
        syncTabs();
        renderDiscovery(true);
        $('trending').scrollIntoView({ behavior: Motion.reduced ? 'auto' : 'smooth' });
        return;
      }

      // Otherwise geocode the query and load real cafes near that place
      try {
        state.loading = true;
        renderDiscovery(true);
        setStatus(`Searching for "${q}"…`, false);
        const places = await Api.geocode(q);
        if (places.length > 0) {
          const place = places[0];
          state.query = '';
          input.value = place.title;
          clearPickedPoint();
          await loadCafesNear({ lat: place.lat, lng: place.lng }, place.title, true, { fromMapSearch: true });
          UI.toast(`Showing real cafes near ${place.title}`, '✦');
        } else {
          // No real OSM place matched: never silently filter previous location's cafes by the location text.
          showLocationNotFound(q);
        }
      } catch (err) {
        state.loading = false;
        state.loadError = err.message || 'Could not search for that location.';
        state.locationNotFound = '';
        setStatus('Real cafe data unavailable. ' + state.loadError, true);
        renderDiscovery(false);
        UI.toast('Could not search location. Please try again.', '!');
      }
    });

    document.addEventListener('click', e => { if (!e.target.closest('.search')) hideSuggestions(); });
  }

  function syncTabs() {
    document.querySelectorAll('#collectionTabs .tab').forEach(t => {
      const active = t.dataset.collection === state.collection;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-selected', String(active));
    });
  }

  /* ---------------- Real data loading ---------------- */
  function setMapFeedback(message, isError = false) {
    const el = $('mapLocationFeedback');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('is-error', !!isError);
  }

  function setMapLoading(on) {
    const el = $('mapLoading');
    if (el) el.hidden = !on;
  }

  function radiusZoom(radiusM) {
    if (radiusM <= 1000) return 15;
    if (radiusM <= 2000) return 14;
    if (radiusM <= 3000) return 14;
    if (radiusM <= 5000) return 13;
    return 12;
  }

  function flyToLocation(coords) {
    if (!state.map || !coords) return;
    const target = [coords.lat, coords.lng];
    const zoom = radiusZoom(state.radiusM);
    if (Motion.reduced) { state.map.setView(target, zoom, { animate: false }); return; }
    let done = false;
    const reached = () => {
      const c = state.map.getCenter();
      return state.map.getZoom() === zoom && Math.abs(c.lat - coords.lat) < 0.01 && Math.abs(c.lng - coords.lng) < 0.01;
    };
    const settle = () => {
      if (done) return;
      done = true;
      state.map.off('moveend', check);
      clearTimeout(fallback);
    };
    const check = () => { if (reached()) settle(); };
    // Fallback for throttled/background tabs where animation frames pause.
    const fallback = setTimeout(() => {
      settle();
      if (!reached()) state.map.stop().setView(target, zoom, { animate: false });
    }, 1500);
    state.map.on('moveend', check);
    state.map.flyTo(target, zoom, { duration: 0.85 });
  }

  function clearPickedPoint() {
    if (state.pickedLayer && state.map) state.pickedLayer.remove();
    state.pickedLayer = null;
  }

  function showPickedPoint(coords) {
    if (!state.map) return;
    clearPickedPoint();
    state.pickedLayer = L.circleMarker([coords.lat, coords.lng], {
      radius: 9,
      className: 'cc-selected-point',
      color: '#7D4C28',
      weight: 2,
      fillColor: '#D3A06F',
      fillOpacity: 0.35
    }).addTo(state.map);
    state.pickedLayer.bindTooltip('Selected search point', { direction: 'top', offset: [0, -8] });
  }

  function setStatus(message, isError) {
    const pill = $('dataModePill');
    const text = $('dataModeText');
    const mobilePill = $('mobileDataPill');
    const footer = $('footerDataNote');
    const live = !isError && state.cafes.length > 0;
    if (pill) {
      pill.classList.toggle('is-live', live);
      pill.classList.toggle('is-error', !!isError);
      pill.innerHTML = `<span class="data-pill__dot"></span> ${isError ? 'Real data unavailable' : (live ? 'Real cafe data · OpenStreetMap' : 'Real cafe data · OpenStreetMap')}`;
    }
    if (text) text.textContent = message;
    if (mobilePill) {
      mobilePill.classList.toggle('is-live', live);
      mobilePill.innerHTML = `<span class="data-pill__dot"></span> ${live ? 'Real OSM data' : 'OSM data'}`;
    }
    if (footer) footer.textContent = 'Real cafe data from OpenStreetMap (Overpass) and location search via Nominatim. Map tiles © OpenStreetMap contributors.';
  }

  function showLocationNotFound(q) {
    finishReveal();
    state.loading = false;
    state.loadError = null;
    state.locationNotFound = q;
    state.query = '';
    state.cafes = [];
    state.searchCenter = null;
    state.selectedPlaceLabel = '';
    state.collection = 'all';
    clearPickedPoint();
    syncTabs();
    persistSnapshots();
    populateCompareSelect();
    renderDiscovery(true);
    renderGems();
    renderRank();
    renderMap();
    renderPassport();
    renderStudy();
    $('statCafes').textContent = '0';
    const msg = `No OpenStreetMap location found for “${q}”. Check the spelling or include a nearby city, district, or PIN code.`;
    setStatus(msg, true);
    setMapFeedback(msg, true);
  }

  async function loadCafesNear(coords, label, scrollToResults, opts = {}) {
    finishReveal();
    state.loading = true;
    state.loadError = null;
    state.locationNotFound = '';
    state.query = ''; // a new place search supersedes any previous text filter
    state.searchCenter = { lat: coords.lat, lng: coords.lng };
    state.selectedPlaceLabel = label || 'Selected area';
    state.mapShouldFit = !opts.keepView && !opts.fromMapClick && !opts.fromMapSearch;
    setStatus(`Loading real cafes near ${state.selectedPlaceLabel}…`, false);
    if (!opts.silentFeedback) setMapFeedback(`Loading real cafes near ${state.selectedPlaceLabel}…`, false);
    setMapLoading(true);
    UI.skeletons($('cafeGrid'), 6);
    // Start the smooth fly-to immediately for location/city selections (no waiting on Overpass).
    if (opts.fromMapSearch || opts.keepView) flyToLocation(coords);
    try {
      const result = await Api.nearbyCafes(coords.lat, coords.lng, state.radiusM);
      state.cafes = result.cafes;
      state.loading = false;
      state.loadError = null;
      persistSnapshots();
      populateCompareSelect();
      updateDataMode();
      renderDiscovery(true);
      renderGems();
      renderRank();
      renderMap(true);
      renderPassport();
      renderStudy();
      $('statCafes').textContent = String(state.cafes.length);
      if (state.cafes.length === 0) {
        setStatus(`No OSM cafes within ${radiusText()} of ${state.selectedPlaceLabel}. Try widening the radius or searching a nearby area.`, true);
        UI.showEmptyState($('cafeEmpty'), `No OSM cafes within ${radiusText()}`, `OpenStreetMap has no cafe listings within ${radiusText()} of ${state.selectedPlaceLabel}. This reflects real OSM coverage, not a confirmed absence of cafes. Try a wider radius or a nearby area.`);
        setEmptyAction(state.radiusM < 10000 ? 'widen' : null);
      } else {
        setStatus(`Showing ${state.cafes.length} real cafes near ${state.selectedPlaceLabel}. Data source: OpenStreetMap.`, false);
      }
      if (!opts.silentFeedback) {
        setMapFeedback(state.cafes.length
          ? `${state.cafes.length} real cafes within ${radiusText()} of ${state.selectedPlaceLabel}.`
          : `No OSM cafes within ${radiusText()} of ${state.selectedPlaceLabel}. Try increasing the radius or searching a nearby area.`, state.cafes.length === 0);
      }
      if (scrollToResults) $('trending').scrollIntoView({ behavior: Motion.reduced ? 'auto' : 'smooth' });
    } catch (err) {
      state.loading = false;
      state.cafes = [];
      state.loadError = err.message || 'Could not load real cafe data.';
      updateDataMode();
      renderDiscovery(false);
      renderGems();
      renderRank();
      renderMap();
      renderPassport();
      renderStudy();
      setStatus('Real cafe data unavailable. ' + state.loadError, true);
      setMapFeedback('Real cafe data unavailable. ' + state.loadError, true);
      UI.toast('Real cafe data unavailable. Please try again.', '!');
    } finally {
      setMapLoading(false);
    }
  }

  async function findNearby() {
    const btn = $('nearbyBtn');
    const mapBtn = $('mapLocateBtn');
    if (btn) btn.disabled = true;
    if (mapBtn) mapBtn.disabled = true;
    try {
      setStatus('Getting your location…', false);
      setMapFeedback('Getting your location…', false);
      const coords = await Api.geolocate();
      state.userCoords = coords;
      clearPickedPoint();
      await loadCafesNear(coords, 'your location', true, { fromMapSearch: true });
      if (state.cafes.length) UI.toast(`Found ${state.cafes.length} real cafes near you`, '◷');
    } catch (err) {
      state.loading = false;
      state.locationNotFound = '';
      const msg = err.message || 'Could not access your location.';
      setStatus(msg + ' You can still search by city or neighbourhood.', true);
      setMapFeedback(msg, true);
      UI.toast(msg, '!');
    } finally {
      if (btn) btn.disabled = false;
      if (mapBtn) mapBtn.disabled = false;
    }
  }

  /* ---------------- Map (Leaflet + OSM tiles) ---------------- */
  function initMap() {
    const el = $('mapLeaflet');
    if (!el || !global.L) return;
    // India-wide default view; the reveal settles into the interactive India frame.
    const openingFrame = Motion.reduced ? INDIA_BOUNDS : INDIA_REVEAL_BOUNDS;
    state.map = L.map(el, { zoomControl: true, scrollWheelZoom: true, zoomSnap: 0.25, zoomDelta: 1 })
      .fitBounds(openingFrame, { animate: false, padding: [12, 12] });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(state.map);
    // Click anywhere on the map to choose a real search point
    state.map.on('click', e => onMapClick(e.latlng));
    state.map.on('zoomend moveend resize', updateCityMarkers);
    // Any direct user interaction cancels the one-time opening animation immediately
    el.addEventListener('pointerdown', finishReveal, { passive: true });
    el.addEventListener('wheel', finishReveal, { passive: true });
    el.addEventListener('touchstart', finishReveal, { passive: true });
    // ensure proper sizing after layout
    setTimeout(() => { if (state.map) state.map.invalidateSize(); }, 120);
  }

  /* ---------- One-time India discovery reveal ---------- */
  function fitIndia(animate) {
    if (!state.map) return;
    let done = false;
    const settle = () => {
      if (done) return;
      done = true;
      state.map.off('moveend', check);
      clearTimeout(fallback);
      updateCityMarkers();
    };
    const check = () => {
      const z = state.map.getZoom();
      if (z >= 3 && z <= 6.5) settle();
    };
    const fallback = setTimeout(() => {
      settle();
      state.map.stop().fitBounds(INDIA_BOUNDS, { padding: [18, 18], animate: false });
      updateCityMarkers();
    }, 1500);
    state.map.on('moveend', check);
    if (animate && !Motion.reduced) {
      state.map.flyToBounds(INDIA_BOUNDS, { duration: 1.05, padding: [18, 18] });
    } else {
      settle();
      state.map.fitBounds(INDIA_BOUNDS, { padding: [18, 18], animate: false });
      updateCityMarkers();
    }
  }

  function loadIndiaOutline() {
    if (state.outlineLayer || !state.map || Motion.reduced) return;
    fetch(INDIA_BOUNDARY_URL)
      .then(r => r.ok ? r.json() : null)
      .then(geo => {
        if (!geo || !state.reveal.active || state.reveal.done || !state.map) return;
        const layer = L.geoJSON(geo, {
          interactive: false,
          className: 'cc-india-outline',
          style: { color: '#9B6035', weight: 1.7, opacity: 0.78, fillColor: '#D3A06F', fillOpacity: 0.08 }
        }).addTo(state.map);
        state.outlineLayer = layer;
        layer.eachLayer(sub => {
          const path = sub.getElement && sub.getElement();
          if (!path || !path.getTotalLength) return;
          const len = Math.ceil(path.getTotalLength());
          path.style.strokeDasharray = len + ' ' + len;
          path.style.strokeDashoffset = String(len);
          void path.getBoundingClientRect();
          path.style.transition = 'stroke-dashoffset 1.2s cubic-bezier(.22,.7,.28,1), opacity .45s ease';
          path.style.strokeDashoffset = '0';
        });
      })
      .catch(() => { /* decorative outline is optional; map stays usable */ });
  }

  function startIndiaReveal() {
    if (state.reveal.done || state.reveal.active || !state.map) return;
    if (Motion.reduced) {
      state.reveal.done = true;
      const veil = $('mapRevealVeil');
      if (veil) veil.classList.add('is-done');
      fitIndia(false);
      return;
    }
    state.reveal.active = true;
    const veil = $('mapRevealVeil');
    if (veil) veil.classList.remove('is-done');
    loadIndiaOutline();
    state.reveal.timer = setTimeout(() => {
      if (!state.reveal.active) return;
      fitIndia(true);
      state.reveal.timer = setTimeout(finishReveal, 1350);
    }, 260);
  }

  function finishReveal() {
    if (state.reveal.done) return;
    state.reveal.done = true;
    state.reveal.active = false;
    if (state.reveal.timer) { clearTimeout(state.reveal.timer); state.reveal.timer = null; }
    const veil = $('mapRevealVeil');
    if (veil) veil.classList.add('is-done');
    if (state.outlineLayer && state.map) {
      const layer = state.outlineLayer;
      state.outlineLayer = null;
      layer.eachLayer(sub => {
        const path = sub.getElement && sub.getElement();
        if (path) { path.style.transition = 'opacity .45s ease'; path.style.opacity = '0'; }
      });
      setTimeout(() => layer.remove(), Motion.reduced ? 0 : 480);
    }
    if (state.map) {
      state.map.invalidateSize();
      updateCityMarkers();
    }
  }

  function observeIndiaReveal() {
    const stage = $('mapStage');
    if (!stage) { startIndiaReveal(); return; }
    const check = () => {
      const r = stage.getBoundingClientRect();
      if (r.top <= global.innerHeight + 120 && r.bottom >= -120) {
        global.removeEventListener('scroll', check);
        global.removeEventListener('resize', check);
        startIndiaReveal();
        return true;
      }
      return false;
    };
    if (check()) return;
    global.addEventListener('scroll', check, { passive: true });
    global.addEventListener('resize', check, { passive: true });
    if ('IntersectionObserver' in global) {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) {
          observer.disconnect();
          global.removeEventListener('scroll', check);
          global.removeEventListener('resize', check);
          startIndiaReveal();
        }
      }, { rootMargin: '120px' });
      observer.observe(stage);
    }
  }

  /* ---------- Distinct pulsing city discovery markers ---------- */
  function cityIcon(city, delay) {
    return L.divIcon({
      className: 'cc-city-icon',
      html: `<span class="cc-city-marker" style="--cc-delay:${delay}ms"><span class="cc-city-marker__ring"></span><span class="cc-city-marker__dot"></span><span class="cc-city-marker__label">${city.name}</span></span>`,
      iconSize: [12, 12],
      iconAnchor: [6, 6]
    });
  }

  function updateCityMarkers() {
    if (!state.map || !Data.INDIA_CITIES) return;
    if (!state.cityLayer) state.cityLayer = L.layerGroup().addTo(state.map);
    const visible = {};
    if (state.map.getZoom() <= 7) {
      const size = state.map.getSize();
      const minX = size.x < 520 ? 112 : 96;
      const minY = size.y < 400 ? 30 : 34;
      const placed = [];
      Data.INDIA_CITIES.forEach(city => {
        const p = state.map.latLngToLayerPoint([city.lat, city.lng]);
        if (p.x < 18 || p.x > size.x - 22 || p.y < 18 || p.y > size.y - 18) return;
        if (placed.some(q => Math.abs(p.x - q.x) < minX && Math.abs(p.y - q.y) < minY)) return;
        placed.push(p);
        visible[city.name] = city;
      });
    }
    Object.keys(state.cityMarkers).forEach(name => {
      if (!visible[name]) { state.cityMarkers[name].remove(); delete state.cityMarkers[name]; }
    });
    let added = 0;
    Object.keys(visible).forEach(name => {
      if (state.cityMarkers[name]) return;
      const city = visible[name];
      const marker = L.marker([city.lat, city.lng], {
        icon: cityIcon(city, Math.min(added * 65, 390)),
        zIndexOffset: -200,
        title: `Explore real cafes near ${city.name}`
      });
      marker.on('click', () => exploreCity(city));
      marker.addTo(state.cityLayer);
      state.cityMarkers[name] = marker;
      added++;
    });
  }

  function exploreCity(city) {
    if (!city || !state.map) return;
    finishReveal();
    const coords = { lat: city.lat, lng: city.lng };
    setMapFeedback(`Searching real cafes near ${city.name}…`, false);
    loadCafesNear(coords, city.name, false, { fromMapSearch: true });
  }

  function onMapClick(latlng) {
    const coords = { lat: latlng.lat, lng: latlng.lng };
    showPickedPoint(coords);
    const label = `picked map point (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`;
    setMapFeedback(`Loading real cafes near ${label}…`, false);
    loadCafesNear(coords, label, false, { fromMapClick: true });
  }

  function setMapView(view) {
    state.mapView = view;
    const shell = $('mapShell');
    if (shell) {
      shell.classList.toggle('is-map-only', view === 'map');
      shell.classList.toggle('is-list-only', view === 'list');
    }
    document.querySelectorAll('#mapViewToggle button').forEach(btn => {
      const active = btn.dataset.mapView === view;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (state.map && view !== 'list') {
      setTimeout(() => state.map && state.map.invalidateSize(), 120);
      setTimeout(() => state.map && state.map.invalidateSize(), 470);
    }
  }

  function initMapControls() {
    setMapView('split');
    $('mapLocationForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const input = $('mapLocationInput');
      const q = (input?.value || '').trim();
      if (!q) { setMapFeedback('Enter a city, area, neighbourhood, street or PIN code in India.', true); return; }
      setMapFeedback(`Searching for "${q}"…`, false);
      try {
        const places = await Api.geocode(q);
        if (!places.length) {
          showLocationNotFound(q);
          return;
        }
        const place = places[0];
        clearPickedPoint();
        await loadCafesNear({ lat: place.lat, lng: place.lng }, place.title, false, { fromMapSearch: true });
      } catch (err) {
        setMapFeedback('Location search failed. ' + (err.message || 'Please try again.'), true);
      }
    });
    $('mapLocateBtn')?.addEventListener('click', findNearby);
    $('mapRadiusSelect')?.addEventListener('change', e => {
      state.radiusM = Number(e.target.value) || 3000;
      if (state.searchCenter) {
        loadCafesNear(state.searchCenter, state.selectedPlaceLabel, false, { keepView: true });
      }
    });
    $('mapViewToggle')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-map-view]');
      if (btn) setMapView(btn.dataset.mapView);
    });
  }

  function clearMarkers() {
    state.markers.forEach(m => m.remove());
    state.markers = [];
    state.markerById = {};
  }

  function markerIcon(active, animate = false, delay = 0) {
    const color = active ? '#7A4A2E' : '#B87A4B';
    const cls = `cc-pin ${active ? 'is-active' : ''} ${animate ? 'cc-pin--in' : ''}`.trim();
    const style = animate ? ` style="--cc-pin-delay:${delay}ms"` : '';
    return L.divIcon({
      className: 'cc-leaflet-icon',
      html: `<span class="${cls}"${style}><svg viewBox="0 0 24 24" width="28" height="28" fill="${color}" stroke="#FFFDF9" stroke-width="1.2"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7Zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z"/></svg></span>`,
      iconSize: [28, 36],
      iconAnchor: [14, 36],
      popupAnchor: [0, -30]
    });
  }

  function renderMap(animatePins = false) {
    if (!state.map) initMap();
    if (!state.map) return;
    clearMarkers();

    const cafes = allCafes().filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lng));
    cafes.forEach((cafe, i) => {
      const delay = Motion.reduced ? 0 : Math.min(i * 32, 380);
      const marker = L.marker([cafe.lat, cafe.lng], {
        icon: markerIcon(state.selectedMarker === cafe.id, animatePins && !Motion.reduced, delay)
      }).addTo(state.map);
      marker.on('click', () => selectMarker(cafe.id, false));
      marker.bindTooltip(cafe.name, { direction: 'top', offset: [0, -28], opacity: 0.95 });
      state.markers.push(marker);
      state.markerById[cafe.id] = marker;
    });

    if (state.mapShouldFit && cafes.length > 0) {
      const bounds = L.latLngBounds(cafes.map(c => [c.lat, c.lng]));
      state.map.fitBounds(bounds.pad(0.18), { maxZoom: 15, animate: !Motion.reduced });
    } else if (!state.searchCenter && state.reveal.done) {
      fitIndia(false);
    }
    updateCityMarkers();

    UI.renderMapList(cafes, state.selectedMarker, (id) => selectMarker(id, true));
    updateMapStatus();
  }

  function updateMapStatus() {
    const overlay = $('mapOverlayMessage');
    const title = $('mapOverlayTitle');
    const text = $('mapOverlayText');
    const hasCafes = allCafes().length > 0;
    if (overlay) {
      const show = !hasCafes;
      overlay.hidden = !show;
      overlay.classList.toggle('is-idle', show && !state.locationNotFound && !state.loadError && !state.searchCenter);
      if (show) {
        if (state.locationNotFound) {
          title.textContent = 'Location not found';
          text.textContent = `OpenStreetMap could not resolve “${state.locationNotFound}”. Try including a nearby city, district, or PIN code.`;
        } else if (state.loadError) {
          title.textContent = 'Real cafe data unavailable';
          text.textContent = state.loadError + ' You can try again or search a different area.';
        } else if (state.searchCenter) {
          title.textContent = `No OSM cafes within ${radiusText()}`;
          text.textContent = `No cafe listings are mapped in OpenStreetMap within ${radiusText()} of ${state.selectedPlaceLabel}. Try widening the radius or searching a nearby area.`;
        } else {
          title.textContent = 'No real cafes to show yet';
          text.textContent = 'Use “Use my location” or search for a city/neighbourhood to load real cafes from OpenStreetMap.';
        }
      }
    }
    $('mapModePill').innerHTML = `<span class="data-pill__dot"></span> ${hasCafes ? 'OpenStreetMap · real cafes' : (state.loadError || state.locationNotFound ? 'OpenStreetMap · no results' : 'OpenStreetMap · waiting for location')}`;
    $('mapDisclaimer').textContent = 'Map data © OpenStreetMap contributors · Cafe data from Overpass';
    $('mapLiveHint').textContent = 'Uses real OpenStreetMap cafe data (Overpass). Availability depends on OSM coverage and network.';
  }

  function selectMarker(id, pan) {
    state.selectedMarker = id;
    const cafe = findCafe(id);
    // refresh marker icons
    allCafes().forEach(c => {
      const m = state.markerById[c.id];
      if (m) m.setIcon(markerIcon(c.id === id, false));
    });
    // highlight the corresponding cafe card in the discovery list too
    document.querySelectorAll('.cafe-card').forEach(card => card.classList.toggle('is-highlighted', card.dataset.cafeId === id));
    UI.renderMapList(allCafes().filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lng)), id, (mid) => selectMarker(mid, true));
    const activeRow = document.querySelector('.map-list-item.is-active');
    if (activeRow && activeRow.scrollIntoView) activeRow.scrollIntoView({ block: 'nearest', behavior: Motion.reduced ? 'auto' : 'smooth' });
    const sub = $('mapSidebarSub');
    if (sub) sub.textContent = cafe ? `${cafe.name} · ${cafe.neighborhood || cafe.address || 'Real OSM listing'}` : 'Select a cafe to see verified details';
    if (pan && cafe && state.map && Number.isFinite(cafe.lat)) {
      if (Motion.reduced) state.map.setView([cafe.lat, cafe.lng], Math.max(state.map.getZoom(), 15), { animate: false });
      else state.map.flyTo([cafe.lat, cafe.lng], Math.max(state.map.getZoom(), 15), { duration: 0.6 });
      const m = state.markerById[id];
      if (m) setTimeout(() => m.openTooltip(), Motion.reduced ? 0 : 350);
    }
  }

  function focusCafeOnMap(cafe, openPopup) {
    if (!cafe) return;
    selectMarker(cafe.id, false);
    if (openPopup && cafe.lat && cafe.lng && state.map) {
      if (Motion.reduced) state.map.setView([cafe.lat, cafe.lng], Math.max(state.map.getZoom(), 15), { animate: false });
      else state.map.flyTo([cafe.lat, cafe.lng], Math.max(state.map.getZoom(), 15), { duration: 0.65 });
      const m = state.markerById[cafe.id];
      if (m) setTimeout(() => m.openTooltip(), Motion.reduced ? 0 : 350);
    }
    if (state.mapView === 'list') setMapView('split');
    $('map').scrollIntoView({ behavior: Motion.reduced ? 'auto' : 'smooth' });
  }

  /* ---------------- Vibes / Gems / Rank ---------------- */
  function renderVibeStripForState() {
    // No verified vibe tags in OSM. Show real nearby cafes as a starting point.
    const list = allCafes().slice(0, 3);
    UI.renderVibeStrip(list);
  }

  function selectVibe(vibe, scroll = true) {
    state.vibe = state.vibe === vibe ? null : vibe;
    $('vibeResultsTitle').textContent = state.vibe || 'Quiet & peaceful';
    $('vibeResultsEyebrow').textContent = state.vibe ? 'Selected atmosphere' : 'Sample atmosphere';
    renderVibeStripForState();
    document.querySelectorAll('.vibe-tile').forEach(t => t.classList.toggle('is-selected', t.dataset.vibe === state.vibe));
    renderDiscovery(false);
    if (scroll) $('vibeResults').scrollIntoView({ behavior: Motion.reduced ? 'auto' : 'smooth', block: 'nearest' });
    if (state.vibe) UI.toast('Vibe selected. Real OSM listings have limited vibe data; showing nearby real cafes.', '✦');
  }

  function gemList() {
    const list = [...allCafes()];
    // pick a stable "interesting" subset: closest first, then name
    list.sort((a, b) => (a.distance ?? 999) - (b.distance ?? 999) || (a.name || '').localeCompare(b.name || ''));
    return list.slice(0, 5);
  }

  function renderGems() {
    const gems = gemList();
    if (state.gemIndex >= gems.length) state.gemIndex = 0;
    UI.renderGems(gems, state.gemIndex);
  }

  function selectGem(index, open) {
    const gems = gemList();
    if (!gems.length) return;
    state.gemIndex = ((index % gems.length) + gems.length) % gems.length;
    UI.renderGems(gems, state.gemIndex);
    if (open) UI.openCafeModal(gems[state.gemIndex]);
  }

  function renderRank() {
    const cafes = [...allCafes()].sort((a, b) => {
      const ra = Number(a.rating) || 0, rb = Number(b.rating) || 0;
      if (rb !== ra) return rb - ra;
      return (a.distance ?? 999) - (b.distance ?? 999);
    });
    UI.renderRank(cafes);
  }

  /* ---------------- Matcher ---------------- */
  function computeMatches(answers) {
    const cafes = allCafes();
    if (!cafes.length) return [];
    return cafes.map(c => {
      let score = 55;
      const reasons = [];
      if (c.distance != null) {
        const d = Number(c.distance);
        score += Math.max(0, 15 - d * 3);
        reasons.push(d < 1 ? 'Very close' : d < 3 ? 'Nearby' : 'Within range');
      } else {
        reasons.push('Distance unavailable');
      }
      // No verified vibe/budget/study traits in OSM; be honest but still produce a useful ordering.
      reasons.push('Real OSM listing');
      if (answers.priority === 'coffee') { reasons.push('Coffee focus preference noted'); score += 2; }
      if (answers.priority === 'focus') { reasons.push('Quiet/study details unavailable'); }
      if (answers.priority === 'company') { reasons.push('Social details unavailable'); }
      if (answers.priority === 'beauty') { reasons.push('Atmosphere details unavailable'); }
      if (answers.budget) reasons.push('Budget data unavailable');
      score = Math.max(35, Math.min(92, Math.round(score)));
      return { cafe: c, score, reasons: [...new Set(reasons)].slice(0, 3) };
    }).sort((a, b) => b.score - a.score || (a.cafe.distance ?? 999) - (b.cafe.distance ?? 999)).slice(0, 3);
  }

  function setMatcherStep(step) {
    state.matcher.step = step;
    document.querySelectorAll('.matcher__step').forEach(el => el.classList.toggle('is-active', Number(el.dataset.mstep) === step));
    $('matcherStepLabel').textContent = `Step ${step + 1} of 4`;
    $('matcherPercent').textContent = `${(step + 1) * 25}%`;
    $('matcherProgressBar').style.width = `${(step + 1) * 25}%`;
    $('matcherBack').hidden = step === 0;
    $('matcherNext').hidden = step === 3;
    $('matcherSubmit').hidden = step !== 3;
  }

  function initMatcher() {
    document.querySelectorAll('.choice-grid').forEach(grid => {
      const key = grid.dataset.choice;
      grid.querySelectorAll('.choice').forEach(btn => {
        btn.addEventListener('click', () => {
          grid.querySelectorAll('.choice').forEach(b => b.classList.toggle('is-selected', b === btn));
          state.matcher.answers[key] = btn.dataset.value;
        });
      });
    });
    $('matcherNext').addEventListener('click', () => {
      const key = ['vibe', 'budget', 'priority', 'company'][state.matcher.step];
      if (!state.matcher.answers[key]) { UI.toast('Choose an option to continue', '✦'); return; }
      setMatcherStep(Math.min(3, state.matcher.step + 1));
    });
    $('matcherBack').addEventListener('click', () => setMatcherStep(Math.max(0, state.matcher.step - 1)));
    $('matcherForm').addEventListener('submit', e => {
      e.preventDefault();
      if (!state.matcher.answers.company) { UI.toast('Choose who you are bringing', '✦'); return; }
      $('matcherForm').hidden = true;
      $('matcherAnalyzing').hidden = false;
      const delay = Motion.reduced ? 100 : 1200;
      setTimeout(() => {
        $('matcherAnalyzing').hidden = true;
        $('matcherResults').hidden = false;
        UI.renderMatchResults(computeMatches(state.matcher.answers));
      }, delay);
    });
    $('matcherRestart').addEventListener('click', () => {
      $('matcherResults').hidden = true;
      $('matcherForm').hidden = false;
      state.matcher.answers = {};
      document.querySelectorAll('.choice').forEach(b => b.classList.remove('is-selected'));
      setMatcherStep(0);
    });
  }

  /* ---------------- Study mode ---------------- */
  function renderStudy() {
    const cafes = [...allCafes()];
    // OSM doesn't provide study scores; show real cafes and keep sort by distance.
    cafes.sort((a, b) => (a.distance ?? 999) - (b.distance ?? 999));
    // If user toggled filters, we can't verify them; show all but note unavailable.
    const activeFilters = Object.entries(state.studyFilters).filter(([, on]) => on).map(([k]) => k);
    UI.renderStudyList(cafes);
    const count = $('studyResultCount');
    if (count && activeFilters.length && cafes.length) {
      count.textContent = `${cafes.length} real cafes nearby · selected study filters cannot be verified from OSM`;
    }
  }

  function updateTimerDisplay() {
    const t = state.timer;
    const m = String(Math.floor(t.remaining / 60)).padStart(2, '0');
    const s = String(t.remaining % 60).padStart(2, '0');
    $('timerDisplay').textContent = `${m}:${s}`;
    $('timerBar').style.width = `${((t.total - t.remaining) / t.total) * 100}%`;
    $('timerToggle').textContent = t.running ? 'Pause' : (t.remaining < t.total ? 'Resume' : 'Start focus');
    $('timerStatus').textContent = t.running ? 'Focusing' : (t.remaining === 0 ? 'Break time' : 'Ready');
  }

  function initStudy() {
    document.querySelectorAll('#studyToggles input').forEach(input => {
      input.addEventListener('change', () => { state.studyFilters[input.dataset.study] = input.checked; renderStudy(); });
    });
    $('timerToggle').addEventListener('click', () => {
      const t = state.timer;
      if (t.running) { clearInterval(t.interval); t.running = false; }
      else {
        if (t.remaining === 0) t.remaining = t.total;
        t.running = true;
        t.interval = setInterval(() => {
          t.remaining--;
          if (t.remaining <= 0) { clearInterval(t.interval); t.running = false; t.remaining = 0; UI.toast('Focus session complete — take a breath', '✦'); }
          updateTimerDisplay();
        }, 1000);
      }
      updateTimerDisplay();
    });
    $('timerReset').addEventListener('click', () => { clearInterval(state.timer.interval); state.timer.running = false; state.timer.remaining = state.timer.total; updateTimerDisplay(); });
    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('is-active', b === btn));
        clearInterval(state.timer.interval);
        state.timer.running = false;
        state.timer.total = Number(btn.dataset.minutes) * 60;
        state.timer.remaining = state.timer.total;
        updateTimerDisplay();
      });
    });
    updateTimerDisplay();
    renderStudy();
  }

  /* ---------------- Comparison / Passport / Reviews ---------------- */
  function populateCompareSelect() {
    const sel = $('compareSelect');
    if (!sel) return;
    const cur = sel.value;
    const options = ['<option value="">Choose a cafe to compare…</option>'];
    allCafes().forEach(c => options.push(`<option value="${UI.esc(c.id)}">${UI.esc(c.name)}</option>`));
    // include saved snapshots not in current list
    (Store.get().snapshots || []).forEach(s => {
      if (!allCafes().find(c => c.id === s.id)) options.push(`<option value="${UI.esc(s.id)}">${UI.esc(s.name)} (saved)</option>`);
    });
    sel.innerHTML = options.join('');
    sel.value = cur;
  }

  function renderCompare() {
    const ids = Store.get().compare || [];
    const cafes = ids.map(findCafe).filter(Boolean);
    UI.renderCompare(cafes);
    const badge = $('compareBadge');
    if (badge) { badge.hidden = !cafes.length; badge.textContent = cafes.length; }
    $('navCompare').setAttribute('aria-label', cafes.length ? `Open cafe comparison, ${cafes.length} selected` : 'Open cafe comparison');
    document.querySelectorAll('[data-compare]').forEach(btn => {
      const on = Store.isComparing(btn.dataset.compare);
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
      if (btn.classList.contains('mini-btn')) btn.querySelector('span').textContent = on ? 'Added' : 'Compare';
    });
  }

  function refreshBadges() {
    const fav = (Store.get().favourites || []).length;
    const visited = (Store.get().visited || []).length;
    const fb = $('favBadge');
    if (fb) { fb.hidden = !fav; fb.textContent = fav; }
    $('navFavourites').setAttribute('aria-label', fav ? `Show favourites, ${fav} saved` : 'Show favourites');
    $('tabFavCount').textContent = fav;
    $('tabVisitedCount').textContent = visited;
    $('navFavourites').classList.toggle('is-active', fav > 0);
    document.querySelectorAll('[data-fav]').forEach(btn => {
      const on = Store.isFavourite(btn.dataset.fav);
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
      if (btn.classList.contains('btn')) btn.innerHTML = `♥ ${on ? 'Saved' : 'Save cafe'}`;
    });
    document.querySelectorAll('[data-visit]').forEach(btn => {
      const on = Store.isVisited(btn.dataset.visit);
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
      if (btn.classList.contains('mini-btn')) btn.querySelector('span').textContent = on ? 'Visited' : 'Visit';
      if (btn.classList.contains('btn')) btn.innerHTML = `✓ ${on ? 'Visited' : 'Mark visited'}`;
    });
    renderCompare();
    renderPassport();
  }

  function renderPassport() { UI.renderPassport(allCafes()); }

  function goReview(index) {
    const total = state.reviewCount || 1;
    state.reviewIndex = ((index % total) + total) % total;
    const track = document.querySelector('.review-track');
    if (track) track.style.transform = `translateX(-${state.reviewIndex * 100}%)`;
    document.querySelectorAll('.carousel__dot').forEach((d, i) => d.classList.toggle('is-active', i === state.reviewIndex));
  }

  function initReviews() {
    state.reviewCount = UI.renderReviews() || Data.REVIEWS.length;
    $('reviewPrev').addEventListener('click', () => goReview(state.reviewIndex - 1));
    $('reviewNext').addEventListener('click', () => goReview(state.reviewIndex + 1));
    $('reviewDots').addEventListener('click', e => { const d = e.target.closest('[data-dot]'); if (d) goReview(Number(d.dataset.dot)); });
    if (!Motion.reduced && state.reviewCount > 1) {
      const start = () => { state.reviewTimer = setInterval(() => goReview(state.reviewIndex + 1), 7000); };
      const stop = () => clearInterval(state.reviewTimer);
      start();
      $('reviews').addEventListener('mouseenter', stop);
      $('reviews').addEventListener('mouseleave', start);
      $('reviews').addEventListener('focusin', stop);
      $('reviews').addEventListener('focusout', start);
    }
  }

  /* ---------------- Menu / delegation ---------------- */
  function initMenu() {
    const toggle = $('navToggle');
    const menu = $('mobileMenu');
    const open = () => { menu.classList.add('is-open'); menu.setAttribute('aria-hidden', 'false'); toggle.setAttribute('aria-expanded', 'true'); document.body.classList.add('modal-open'); };
    const close = () => { menu.classList.remove('is-open'); menu.setAttribute('aria-hidden', 'true'); toggle.setAttribute('aria-expanded', 'false'); document.body.classList.remove('modal-open'); };
    toggle.addEventListener('click', () => menu.classList.contains('is-open') ? close() : open());
    menu.querySelectorAll('[data-close-menu]').forEach(el => el.addEventListener('click', close));
    global.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      close();
      const CafeMenu = global.CafeMenu;
      if (CafeMenu) {
        if (CafeMenu.state.activeItemId) CafeMenu.closeItemDetail();
        else if (document.getElementById('menuModal')?.classList.contains('is-open')) CafeMenu.close();
      }
      UI.closeCafeModal();
      UI.closeInfoModal();
      hideSuggestions();
    });
  }

  function initDelegation() {
    document.addEventListener('click', e => {
      const fav = e.target.closest('[data-fav]');
      if (fav) {
        e.stopPropagation();
        const cafe = findCafe(fav.dataset.fav);
        const added = Store.toggleFavourite(fav.dataset.fav);
        persistSnapshots();
        UI.toast(added ? `${cafe?.name || 'Cafe'} saved to favourites` : 'Removed from favourites', added ? '♥' : '○');
        refreshBadges();
        if (state.collection === 'favourites') renderDiscovery(false);
        return;
      }
      const open = e.target.closest('[data-open]');
      if (open) {
        const cafe = findCafe(open.dataset.open);
        if (cafe) { selectMarker(cafe.id, false); UI.closeCafeModal(); UI.openCafeModal(cafe); }
        return;
      }
      const openMenu = e.target.closest('[data-open-menu]');
      if (openMenu) {
        const cafe = findCafe(openMenu.dataset.openMenu);
        if (cafe && global.CafeMenu) { UI.closeCafeModal(); global.CafeMenu.openForCafe(cafe); }
        return;
      }
      const focusMap = e.target.closest('[data-focus-map]');
      if (focusMap) {
        e.stopPropagation();
        const cafe = findCafe(focusMap.dataset.focusMap);
        if (cafe) { UI.closeCafeModal(); focusCafeOnMap(cafe, true); }
        return;
      }
      const visit = e.target.closest('[data-visit]');
      if (visit) {
        const cafe = findCafe(visit.dataset.visit);
        const added = Store.toggleVisited(visit.dataset.visit);
        persistSnapshots();
        UI.toast(added ? `Stamp earned for ${cafe?.name || 'this cafe'}` : 'Stamp removed from passport', added ? '✦' : '○');
        refreshBadges();
        if (state.collection === 'visited') renderDiscovery(false);
        return;
      }
      const cmp = e.target.closest('[data-compare]');
      if (cmp) {
        const cafe = findCafe(cmp.dataset.compare);
        const was = Store.isComparing(cmp.dataset.compare);
        if (!was && (Store.get().compare || []).length >= 3) { UI.toast('You can compare up to three cafes', '!'); return; }
        Store.toggleCompare(cmp.dataset.compare);
        persistSnapshots();
        const count = (Store.get().compare || []).length;
        UI.toast(!was ? `${cafe?.name || 'Cafe'} added to comparison (${count}/3)` : `${cafe?.name || 'Cafe'} removed from comparison`, '⇄');
        renderCompare();
        return;
      }
      const rm = e.target.closest('[data-remove-compare]');
      if (rm) { Store.removeCompare(rm.dataset.removeCompare); renderCompare(); return; }
      const stamp = e.target.closest('[data-stamp]');
      if (stamp) {
        const added = Store.toggleVisited(stamp.dataset.stamp);
        persistSnapshots();
        UI.toast(added ? 'New passport stamp added' : 'Stamp removed', added ? '✦' : '○');
        refreshBadges();
        if (state.collection === 'visited') renderDiscovery(false);
        return;
      }
      const savePrice = e.target.closest('[data-save-price]');
      if (savePrice) {
        const id = savePrice.dataset.savePrice;
        const input = document.getElementById('priceNoteInput');
        const val = (input?.value || '').trim();
        if (val) {
          Store.setPriceNote(id, { label: val, currency: 'INR', source: 'user-local', updatedAt: new Date().toISOString() });
          UI.toast('Local price note saved (INR)', '₹');
        } else {
          Store.setPriceNote(id, null);
          UI.toast('Local price note removed', '○');
        }
        persistSnapshots();
        renderDiscovery(false);
        renderCompare();
        return;
      }
      if (e.target.closest('[data-close-modal]')) { UI.closeCafeModal(); return; }
      if (e.target.closest('[data-close-info]')) { UI.closeInfoModal(); }
    });

    $('navFavourites').addEventListener('click', () => { state.collection = 'favourites'; syncTabs(); renderDiscovery(true); $('trending').scrollIntoView({ behavior: Motion.reduced ? 'auto' : 'smooth' }); });
    $('navCompare').addEventListener('click', () => $('compare').scrollIntoView({ behavior: Motion.reduced ? 'auto' : 'smooth' }));
  }

  /* ---------------- Init ---------------- */
  function init() {
    Motion.initLoader();
    Motion.initScrollProgress();
    Motion.initParallax();
    Motion.initRipple();
    Motion.initMagnetic();
    Motion.observeReveals(document);
    Motion.initActiveNav([$('trending'), $('vibes'), $('hidden-gems'), $('top-rated'), $('map'), $('matcher'), $('study'), $('compare'), $('passport'), $('reviews')]);

    $('footerYear').textContent = new Date().getFullYear();
    $('statCafes').textContent = '0';
    $('statVisited').textContent = String((Store.get().visited || []).length);

    initMenu();
    initDelegation();
    initSearch();
    if (global.CafeMenu) global.CafeMenu.init();

    $('nearbyBtn').addEventListener('click', findNearby);
    document.querySelectorAll('[data-quick-vibe]').forEach(btn => {
      btn.addEventListener('click', () => selectVibe(btn.dataset.quickVibe, false));
    });

    const panel = $('filterPanel');
    panel.inert = true;
    $('toggleFilters').addEventListener('click', () => {
      const open = !panel.classList.contains('is-open');
      panel.classList.toggle('is-open', open);
      panel.setAttribute('aria-hidden', String(!open));
      panel.inert = !open;
      $('toggleFilters').setAttribute('aria-expanded', String(open));
    });
    $('filterRating').addEventListener('input', e => { state.filters.rating = Number(e.target.value); $('ratingValue').textContent = state.filters.rating ? state.filters.rating.toFixed(1) + '+' : 'Any'; renderDiscovery(false); });
    $('filterDistance').addEventListener('input', e => { state.filters.distance = Number(e.target.value); $('distanceValue').textContent = state.filters.distance ? state.filters.distance + ' km' : 'Any'; renderDiscovery(false); });
    document.querySelectorAll('#filterBudget .segmented__btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#filterBudget .segmented__btn').forEach(b => b.classList.toggle('is-selected', b === btn));
        state.filters.budget = Number(btn.dataset.budget);
        renderDiscovery(false);
      });
    });
    $('sortSelect').addEventListener('change', e => { state.filters.sort = e.target.value; renderDiscovery(true); });
    $('applyFilters').addEventListener('click', () => { renderDiscovery(true); panel.classList.remove('is-open'); panel.setAttribute('aria-hidden', 'true'); panel.inert = true; $('toggleFilters').setAttribute('aria-expanded', 'false'); $('trending').scrollIntoView({ behavior: Motion.reduced ? 'auto' : 'smooth' }); });
    $('resetFilters').addEventListener('click', resetFilters);
    $('emptyReset').addEventListener('click', () => {
      if (state.emptyAction === 'widen' && state.searchCenter) {
        state.radiusM = 10000;
        $('mapRadiusSelect').value = '10000';
        loadCafesNear(state.searchCenter, state.selectedPlaceLabel, false, { keepView: true });
      } else {
        resetFilters();
      }
    });
    $('collectionTabs').addEventListener('click', e => { const tab = e.target.closest('[data-collection]'); if (!tab) return; state.collection = tab.dataset.collection; syncTabs(); renderDiscovery(true); });

    UI.renderVibes(selectVibe);
    renderVibeStripForState();
    $('vibeSeeAll').addEventListener('click', () => { if (state.vibe) { state.collection = 'all'; syncTabs(); renderDiscovery(true); } $('trending').scrollIntoView({ behavior: Motion.reduced ? 'auto' : 'smooth' }); });
    renderGems();
    $('gemList').addEventListener('click', e => { const row = e.target.closest('[data-gem]'); if (row) { const idx = gemList().findIndex(g => g.id === row.dataset.gem); selectGem(idx >= 0 ? idx : 0, true); } });
    $('shuffleGems').addEventListener('click', () => { selectGem(state.gemIndex + 1, false); if (allCafes().length) UI.toast('Another nearby cafe revealed', '✦'); });
    renderRank();

    initMap();
    initMapControls();
    renderMap();
    observeIndiaReveal();
    $('liveNearbyBtn').addEventListener('click', async () => {
      // Search current map center using the selected radius
      if (state.map) {
        const c = state.map.getCenter();
        await loadCafesNear({ lat: c.lat, lng: c.lng }, 'this map area', false, { keepView: true });
        UI.toast(state.cafes.length ? `Loaded ${state.cafes.length} real cafes for this area` : 'No real cafes found in this area', '◷');
      } else {
        findNearby();
      }
    });

    initMatcher();
    initStudy();
    populateCompareSelect();
    $('compareSelect').addEventListener('change', e => {
      const id = e.target.value;
      if (!id) return;
      if (Store.isComparing(id)) { UI.toast('Already in comparison', '⇄'); }
      else if ((Store.get().compare || []).length >= 3) { UI.toast('You can compare up to three cafes', '!'); }
      else { Store.toggleCompare(id); persistSnapshots(); UI.toast('Cafe added to comparison', '⇄'); }
      e.target.value = '';
      renderCompare();
    });
    $('clearCompare').addEventListener('click', () => { Store.clearCompare(); renderCompare(); UI.toast('Comparison cleared', '○'); });

    refreshBadges();
    renderDiscovery(false);
    initReviews();

    $('dataModeHelp').addEventListener('click', UI.openInfoModal);
    $('dataModeHelpFooter').addEventListener('click', UI.openInfoModal);
    $('newsletterForm').addEventListener('submit', e => {
      e.preventDefault();
      const email = $('newsletterEmail').value.trim();
      if (!email) return;
      $('newsletterEmail').value = '';
      UI.toast('Demo only — no email was sent or stored', '✦');
    });

    Api.init().then(() => {
      setStatus('Ready. Use your location or search an Indian city, area, neighbourhood, or PIN code to load real cafes from OpenStreetMap.', false);
      updateDataMode();
      renderDiscovery(false);
    });

    Motion.updateScroll();
  }

  function updateDataMode() {
    if (state.locationNotFound) {
      setStatus(`No OpenStreetMap location found for “${state.locationNotFound}”.`, true);
    } else if (!state.loadError && state.cafes.length > 0) {
      setStatus(`Showing ${state.cafes.length} real cafes near ${state.selectedPlaceLabel || 'the selected area'}. Data source: OpenStreetMap.`, false);
    } else if (state.loadError) {
      setStatus('Real cafe data unavailable. ' + state.loadError, true);
    }
  }

  // expose for UI module map marker clicks through global (not needed) - UI uses callbacks
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
