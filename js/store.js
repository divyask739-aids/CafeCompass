/* ============================================================
   CafeCompass — Local persistence (favourites, passport, compare)
   Everything stays in this browser's LocalStorage.
   ============================================================ */
(function (global) {
  'use strict';

  const KEY = 'cafecompass.v1';
  const DEFAULTS = { favourites: [], visited: [], compare: [], reviews: [], snapshots: [], priceNotes: {} };
  const listeners = [];

  function read() {
    try {
      const raw = global.localStorage.getItem(KEY);
      if (!raw) return { ...DEFAULTS };
      const parsed = JSON.parse(raw);
      return {
        favourites: Array.isArray(parsed.favourites) ? parsed.favourites : [],
        visited: Array.isArray(parsed.visited) ? parsed.visited : [],
        compare: Array.isArray(parsed.compare) ? parsed.compare.slice(0, 3) : [],
        reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
        snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
        priceNotes: parsed.priceNotes && typeof parsed.priceNotes === 'object' ? parsed.priceNotes : {}
      };
    } catch (_) {
      return { ...DEFAULTS };
    }
  }

  let state = read();

  function save() {
    try { global.localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) { /* private mode */ }
    listeners.forEach(fn => { try { fn(state); } catch (_) {} });
  }

  function toggle(list, id, max) {
    const arr = state[list];
    const idx = arr.indexOf(id);
    if (idx > -1) arr.splice(idx, 1);
    else {
      if (max && arr.length >= max) arr.shift();
      arr.push(id);
    }
    save();
    return idx === -1;
  }

  global.CafeStore = {
    get: () => state,
    isFavourite: id => state.favourites.includes(id),
    isVisited: id => state.visited.includes(id),
    isComparing: id => state.compare.includes(id),
    toggleFavourite: id => toggle('favourites', id),
    toggleVisited: id => toggle('visited', id),
    toggleCompare: id => toggle('compare', id, 3),
    removeCompare: id => { state.compare = state.compare.filter(x => x !== id); save(); },
    clearCompare: () => { state.compare = []; save(); },
    addReview: review => { state.reviews.unshift(review); save(); },
    setSnapshots: (snaps) => { state.snapshots = Array.isArray(snaps) ? snaps : []; save(); },
    getPriceNote: (id) => (state.priceNotes && state.priceNotes[id]) || null,
    setPriceNote: (id, note) => { if (!state.priceNotes) state.priceNotes = {}; if (!note) delete state.priceNotes[id]; else state.priceNotes[id] = note; save(); },
    subscribe: fn => listeners.push(fn)
  };
})(window);
