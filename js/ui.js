/* ============================================================
   CafeCompass — UI rendering & micro-interaction helpers
   Renders real OpenStreetMap cafe data. Missing fields are
   shown as "Unavailable" (never invented).
   ============================================================ */
(function (global) {
  'use strict';

  const { img, VIBES, REVIEWS } = global.CafeData;
  const Store = global.CafeStore;
  const Api = global.CafeApi;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const assetUrl = (src, w = 900, fallback = 'photo-1501339847302-ac426a4a7cbb') => {
    if (!src) return img(fallback, w);
    if (src.startsWith('photo-')) return img(src, w);
    return src;
  };

  // For real OSM cafes we do NOT have verified photos. Use a neutral placeholder.
  function cafeImage(cafe) {
    if (cafe && cafe.source === 'osm') return null;
    if (cafe && cafe.images && cafe.images[0]) return assetUrl(cafe.images[0], 900);
    return null;
  }

  function photoMarkup(cafe, className, alt) {
    const src = cafeImage(cafe);
    if (src) return `<img class="${esc(className)}" src="${esc(src)}" alt="${esc(alt || cafe.name)}" loading="lazy" decoding="async" />`;
    // Neutral non-misleading placeholder (no fake cafe photo)
    const initials = esc((cafe.name || 'Cafe').split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase());
    return `<div class="${esc(className)} cafe-placeholder" aria-hidden="true"><span class="cafe-placeholder__icon">☕</span><span class="cafe-placeholder__name">${initials}</span><span class="cafe-placeholder__note">Photo unavailable</span></div>`;
  }

  function photoMarkupTag(cafe, alt, w = 900) {
    const src = cafeImage(cafe);
    if (src) return `<img src="${esc(src)}" alt="${esc(alt || cafe.name)}" loading="lazy" decoding="async" />`;
    const initials = esc((cafe.name || 'Cafe').split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase());
    return `<div class="cafe-placeholder cafe-placeholder--fill" aria-hidden="true"><span class="cafe-placeholder__icon">☕</span><span class="cafe-placeholder__name">${initials}</span><span class="cafe-placeholder__note">Photo unavailable</span></div>`;
  }

  function toast(message, icon = '✦') {
    const stack = document.getElementById('toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span class="toast__icon">${icon}</span><span>${esc(message)}</span>`;
    stack.appendChild(el);
    setTimeout(() => {
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 340);
    }, 2800);
  }

  function sourceBadge(cafe) {
    if (cafe.source === 'osm') return '<span class="badge badge--live">OSM · Verified source</span>';
    return '<span class="badge badge--demo">Unverified</span>';
  }

  function ratingBlock(cafe) {
    const r = Number(cafe.rating);
    if (Number.isFinite(r) && r > 0) {
      return `<span class="rating" aria-label="Rating ${r.toFixed(1)} out of 5"><svg class="rating__star" viewBox="0 0 20 20"><path d="m10 1.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L1.6 7.7l5.8-.8L10 1.6Z"/></svg><span class="rating__num">${r.toFixed(1)}</span>${cafe.reviews ? `<span class="rating__count">(${cafe.reviews})</span>` : ''}</span>`;
    }
    return '<span class="rating rating--na" aria-label="Rating unavailable"><span class="rating__num">Rating unavailable</span></span>';
  }

  function valueOrUnavailable(value, suffix = '') {
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return 'Unavailable';
    return esc(String(value)) + suffix;
  }

  function formatDistance(km) {
    if (km == null || !Number.isFinite(Number(km))) return null;
    const value = Number(km);
    if (value < 1) return `${Math.round(value * 1000)} m`;
    return `${value.toFixed(value < 10 ? 2 : 1)} km`;
  }

  function distanceLabel(cafe) {
    const d = formatDistance(cafe.distance);
    if (d) return `◷ ${d} away`;
    return '◷ Distance unavailable';
  }

  // OSM cuisine/category values can contain semicolon-separated lists (e.g. "coffee_shop;bakery").
  // Split into individual readable tags without altering the underlying cafe record.
  function cleanCategoryTags(cafe, limit) {
    const raw = Array.isArray(cafe && cafe.tags) ? cafe.tags : [];
    const seen = new Set();
    const out = [];
    for (const entry of raw) {
      if (entry == null) continue;
      for (const part of String(entry).split(';')) {
        const label = part.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
        if (!label) continue;
        const key = label.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(label);
        if (limit && out.length >= limit) return out;
      }
    }
    return out;
  }

  function categoryTagsMarkup(cafe, limit) {
    return cleanCategoryTags(cafe, limit).map(t => `<span class="tag">${esc(t)}</span>`).join('');
  }

  function cafeCard(cafe, i = 0) {
    const fav = Store.isFavourite(cafe.id);
    const visited = Store.isVisited(cafe.id);
    const comparing = Store.isComparing(cafe.id);
    const tags = categoryTagsMarkup(cafe, 3);
    const address = cafe.address || cafe.neighborhood || cafe.city || 'Address unavailable in OpenStreetMap';
    const priceNote = Store.getPriceNote(cafe.id);
    const price = (priceNote && priceNote.label) ? (priceNote.label + ' (local)') : (cafe.priceLabel || 'Price unavailable');
    const desc = cafe.description || (cafe.address ? `Real cafe listing from OpenStreetMap.${cafe.hours ? ' Opening hours available.' : ''}` : 'Real cafe listing from OpenStreetMap. Some details are unavailable.');

    return `
      <article class="cafe-card is-entering" data-cafe-id="${esc(cafe.id)}">
        <div class="cafe-card__media" data-open="${esc(cafe.id)}">
          ${photoMarkupTag(cafe, cafe.name + ' cafe')}
          <div class="cafe-card__badges">${sourceBadge(cafe)}</div>
          <button type="button" class="fav-btn ${fav ? 'is-active' : ''}" data-fav="${esc(cafe.id)}" aria-label="${fav ? 'Remove from favourites' : 'Add to favourites'}" aria-pressed="${fav}" title="Favourite">
            <svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8Z"/></svg>
          </button>
          <span class="cafe-card__distance">${esc(distanceLabel(cafe))}</span>
        </div>
        <div class="cafe-card__body">
          <div class="cafe-card__top">
            <div>
              <h3 class="cafe-card__title" data-open="${esc(cafe.id)}">${esc(cafe.name)}</h3>
              <p class="cafe-card__loc">${esc(address)}</p>
            </div>
            ${ratingBlock(cafe)}
          </div>
          <p class="cafe-card__desc">${esc(desc)}</p>
          <div class="cafe-card__tags">${tags || '<span class="tag tag--muted">Details limited</span>'}</div>
          <div class="cafe-card__foot">
            <span class="price ${!cafe.priceLabel ? 'is-muted' : ''}">${esc(price)}</span>
            <div class="cafe-card__actions">
              <button type="button" class="mini-btn mini-btn--visit ${visited ? 'is-active' : ''}" data-visit="${esc(cafe.id)}" title="Mark as visited" aria-pressed="${visited}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg><span>${visited ? 'Visited' : 'Visit'}</span>
              </button>
              <button type="button" class="mini-btn ${comparing ? 'is-active' : ''}" data-compare="${esc(cafe.id)}" title="Compare cafe" aria-pressed="${comparing}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 20V10m0 0 4-4m-4 4 4 4M20 4v10m0 0-4 4m4-4-4-4"/></svg><span>${comparing ? 'Added' : 'Compare'}</span>
              </button>
              <button type="button" class="mini-btn mini-btn--map" data-focus-map="${esc(cafe.id)}" title="Show on map" aria-label="Show ${esc(cafe.name)} on map">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg><span>Map</span>
              </button>
            </div>
          </div>
        </div>
      </article>`;
  }

  function skeletons(grid, count = 6) {
    if (!grid) return;
    grid.innerHTML = Array.from({ length: count }).map(() => `
      <div class="skeleton-card">
        <div class="sk sk--img"></div>
        <div class="sk--body">
          <div class="sk sk--title"></div>
          <div class="sk sk--line sk--short"></div>
          <div class="sk sk--line"></div>
          <div class="sk sk--line sk--short"></div>
        </div>
      </div>`).join('');
  }

  function renderCards(grid, cafes, emptyEl, useSkeleton = false) {
    if (!grid) return;
    const draw = () => {
      if (!cafes.length) {
        grid.innerHTML = '';
        if (emptyEl) {
          emptyEl.hidden = false;
          const title = emptyEl.querySelector('h3');
          const msg = emptyEl.querySelector('p');
          if (title && !emptyEl.dataset.custom) title.textContent = 'No cafes match this view';
          if (msg && !emptyEl.dataset.custom) msg.textContent = 'Try widening your filters or searching a different location.';
        }
        return;
      }
      if (emptyEl) { emptyEl.hidden = true; delete emptyEl.dataset.custom; }
      grid.innerHTML = cafes.map(cafeCard).join('');
      global.CafeMotion.staggerCards(grid);
    };
    if (useSkeleton && !global.CafeMotion.reduced) {
      skeletons(grid, Math.min(cafes.length || 3, 6));
      setTimeout(draw, 260);
    } else draw();
  }

  function showEmptyState(emptyEl, title, message) {
    if (!emptyEl) return;
    emptyEl.dataset.custom = '1';
    const h = emptyEl.querySelector('h3');
    const p = emptyEl.querySelector('p');
    if (h) h.textContent = title;
    if (p) p.textContent = message;
    emptyEl.hidden = false;
  }

  function renderVibes(onSelect) {
    const grid = document.getElementById('vibeGrid');
    if (!grid) return;
    grid.innerHTML = VIBES.map((v, i) => `
      <button type="button" class="vibe-tile" data-vibe="${esc(v.name)}">
        <img src="${img(v.image, 700)}" alt="${esc(v.name)} cafe mood" loading="lazy" />
        <span class="vibe-tile__num">0${i + 1}</span>
        <div class="vibe-tile__body">
          <span class="eyebrow eyebrow--light">${esc(v.subtitle)}</span>
          <h3>${esc(v.name)}</h3>
          <p>${esc(v.accent)}</p>
          <span class="vibe-tile__arrow">Explore mood <span aria-hidden="true">→</span></span>
        </div>
      </button>`).join('');
    grid.querySelectorAll('[data-vibe]').forEach(btn => {
      btn.addEventListener('click', () => onSelect(btn.dataset.vibe));
    });
  }

  function renderVibeStrip(cafes) {
    const strip = document.getElementById('vibeStrip');
    if (!strip) return;
    if (!cafes.length) {
      strip.innerHTML = `<div class="vibe-empty"><p>No real cafes loaded yet. Search a location to explore cafes by name and area. Vibe tags are unavailable unless verified in source data.</p></div>`;
      return;
    }
    strip.innerHTML = cafes.slice(0, 3).map(c => `
      <article class="cafe-card" data-cafe-id="${esc(c.id)}">
        <div class="cafe-card__media" data-open="${esc(c.id)}">
          ${photoMarkupTag(c, c.name)}
          <div class="cafe-card__badges">${sourceBadge(c)}</div>
          <button type="button" class="fav-btn ${Store.isFavourite(c.id) ? 'is-active' : ''}" data-fav="${esc(c.id)}" aria-label="Toggle favourite">
            <svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8Z"/></svg>
          </button>
        </div>
        <div class="cafe-card__body">
          <div class="cafe-card__top">
            <div><h3 class="cafe-card__title" data-open="${esc(c.id)}">${esc(c.name)}</h3><p class="cafe-card__loc">${esc(c.neighborhood || c.address || 'Address unavailable')}</p></div>
            ${ratingBlock(c)}
          </div>
        </div>
      </article>`).join('');
  }

  function renderGems(gems, activeIndex = 0) {
    const list = document.getElementById('gemList');
    const hero = document.getElementById('gemHeroImage');
    const floatingName = document.getElementById('gemFloatingName');
    const floatingMeta = document.getElementById('gemFloatingMeta');
    if (!list) return;
    if (!gems.length) {
      list.innerHTML = `<div class="gem-empty">No real cafes loaded yet. Use your location or search an area to discover nearby cafes.</div>`;
      if (floatingName) floatingName.textContent = 'No data yet';
      if (floatingMeta) floatingMeta.textContent = 'Search a location to load real cafes';
      return;
    }
    list.innerHTML = gems.map((g, i) => `
      <button type="button" class="gem-row ${i === activeIndex ? 'is-active' : ''}" data-gem="${esc(g.id)}">
        <div class="gem-row__img gem-row__img--placeholder"><span>☕</span></div>
        <span class="gem-row__text"><strong>${esc(g.name)}</strong><small>${esc(g.neighborhood || g.address || 'Address unavailable')}</small></span>
        <span class="gem-row__arrow" aria-hidden="true">→</span>
      </button>`).join('');
    const active = gems[activeIndex] || gems[0];
    if (active) {
      if (hero) { hero.src = assetUrl('photo-1521017432531-fbd92d768814', 1200); hero.alt = 'Cafe atmosphere (illustrative photo)'; }
      if (floatingName) floatingName.textContent = active.name;
      const bits = [active.neighborhood || active.city, formatDistance(active.distance)].filter(Boolean);
      if (floatingMeta) floatingMeta.textContent = bits.join(' · ') || 'Real OSM listing';
    }
  }

  function renderRank(cafes) {
    const grid = document.getElementById('rankGrid');
    if (!grid) return;
    if (!cafes.length) {
      grid.innerHTML = `<div class="rank-empty">No real cafes loaded yet. Search a location to see nearby picks.</div>`;
      return;
    }
    grid.innerHTML = cafes.slice(0, 6).map((c, i) => `
      <article class="rank-card" data-reveal="slide-up" style="--reveal-delay:${i * 70}ms" data-open="${esc(c.id)}">
        <span class="rank-card__num">${String(i + 1).padStart(2, '0')}</span>
        <div class="rank-card__img rank-card__img--placeholder"><span>☕</span></div>
        <div class="rank-card__info">
          <h3>${esc(c.name)}</h3>
          <p>${esc(c.neighborhood || c.address || 'Address unavailable')}</p>
          <div class="rank-card__foot">
            <span class="rank-card__score">${c.rating ? `✦ ${Number(c.rating).toFixed(1)}` : '<span class="muted">Rating unavailable</span>'}</span>
            <span class="text-link" style="font-size:11px">Details →</span>
          </div>
        </div>
      </article>`).join('');
    global.CafeMotion.observeReveals(grid);
  }

  function renderMapList(cafes, selectedId, onSelect) {
    const list = document.getElementById('mapList');
    if (!list) return;
    const countEl = document.getElementById('mapListCount');
    if (countEl) countEl.textContent = cafes.length ? `${cafes.length} cafe${cafes.length === 1 ? '' : 's'}` : '';
    if (!cafes.length) {
      list.innerHTML = `<div class="map-empty">No cafes to show on the map yet.</div>`;
      return;
    }
    list.innerHTML = cafes.map(c => `
      <button type="button" class="map-list-item ${c.id === selectedId ? 'is-active' : ''}" data-marker="${esc(c.id)}">
        <div class="map-list-item__thumb"><span>☕</span></div>
        <span class="map-list-item__text"><strong>${esc(c.name)}</strong><small>${esc(c.address || c.neighborhood || c.city || 'Address unavailable in OpenStreetMap')}${formatDistance(c.distance) ? ' · ' + formatDistance(c.distance) : ''}</small></span>
        <span class="map-list-item__star">${c.rating ? '✦ ' + Number(c.rating).toFixed(1) : 'OSM'}</span>
      </button>`).join('');
    list.querySelectorAll('[data-marker]').forEach(el => el.addEventListener('click', () => onSelect(el.dataset.marker)));
  }

  function renderMatchResults(matches) {
    const list = document.getElementById('matchList');
    if (!list) return;
    if (!matches.length) {
      list.innerHTML = `<div class="match-empty">No real cafes are loaded yet. Search a location or use "Use my location" to load nearby cafes, then try the matcher.</div>`;
      return;
    }
    list.innerHTML = matches.map((m, i) => `
      <article class="match-item" style="animation-delay:${i * 110}ms" data-cafe-id="${esc(m.cafe.id)}">
        <div class="match-item__img match-item__img--placeholder"><span>☕</span></div>
        <div class="match-item__main">
          <h4>${esc(m.cafe.name)}</h4>
          <p>${esc(m.cafe.address || m.cafe.neighborhood || m.cafe.city || 'Address unavailable in OpenStreetMap')} · ${formatDistance(m.cafe.distance) || 'Distance unavailable'}</p>
          <div class="match-reasons">${m.reasons.map(r => `<span class="match-reason">${esc(r)}</span>`).join('') || '<span class="match-reason">Limited verified details</span>'}</div>
        </div>
        <div class="match-score"><strong>${m.score}%</strong><span>fit</span></div>
        <button type="button" class="btn btn--outline btn--sm" data-open="${esc(m.cafe.id)}">View</button>
      </article>`).join('');
  }

  function renderStudyList(cafes) {
    const list = document.getElementById('studyList');
    const count = document.getElementById('studyResultCount');
    if (!list) return;
    if (!cafes.length) {
      if (count) count.textContent = 'No real cafes loaded yet';
      list.innerHTML = `<div class="study-empty">No real cafes loaded. Search a location to load nearby cafes. Study amenities will be shown only when verified in OpenStreetMap.</div>`;
      return;
    }
    if (count) count.textContent = `${cafes.length} real cafe${cafes.length === 1 ? '' : 's'} nearby`;
    list.innerHTML = cafes.map((c, i) => {
      const hasAny = c.amenities && c.amenities.length;
      return `
      <article class="study-item" style="animation:fadeUpSoft .45s var(--ease-out) ${i * 60}ms both" data-cafe-id="${esc(c.id)}">
        <div class="study-item__img study-item__img--placeholder" data-open="${esc(c.id)}"><span>☕</span></div>
        <div class="study-item__main">
          <h4 data-open="${esc(c.id)}">${esc(c.name)}</h4>
          <p>${esc(c.address || c.neighborhood || c.city || 'Address unavailable in OpenStreetMap')} · ${formatDistance(c.distance) || 'Distance unavailable'}</p>
          <div class="study-item__features">
            ${hasAny ? c.amenities.map(a => `<span>${esc(a)}</span>`).join('') : '<span class="is-muted">Study amenities unavailable (not verified)</span>'}
          </div>
        </div>
        <div class="study-item__score">
          <strong>${c.studyScore != null ? c.studyScore : '—'}</strong><small>${c.studyScore != null ? 'study score' : 'unavailable'}</small>
          <div class="score-bar"><span style="width:${c.studyScore != null ? c.studyScore : 0}%"></span></div>
        </div>
      </article>`;
    }).join('');
  }

  function renderCompare(cafes) {
    const wrap = document.getElementById('compareWrap');
    const clear = document.getElementById('clearCompare');
    if (!wrap) return;
    if (clear) clear.hidden = cafes.length === 0;
    if (!cafes.length) {
      wrap.innerHTML = `
        <div class="compare-empty">
          <div class="compare-empty__icons">☕ ✦ ☕</div>
          <h3>Nothing on the table yet</h3>
          <p>Use the <strong>Compare</strong> button on any real cafe card, or pick one from the dropdown above. Add up to three to see them side by side.</p>
        </div>`;
      return;
    }
    const row = (label, val) => `<div class="compare-row"><span>${label}</span><strong>${esc(val)}</strong></div>`;
    wrap.innerHTML = `
      <div class="compare-grid" style="--cols:${cafes.length}">
        ${cafes.map((c, i) => `
          <div class="compare-col" style="animation-delay:${i * 80}ms">
            <div class="compare-col__img compare-col__img--placeholder"><span>☕</span><small>Photo unavailable</small></div>
            <div class="compare-col__head">
              <div><h3>${esc(c.name)}</h3><small>${esc(c.neighborhood || c.city || c.address || 'Address unavailable')} · OpenStreetMap</small></div>
              <button type="button" class="compare-col__remove" data-remove-compare="${esc(c.id)}" aria-label="Remove ${esc(c.name)}">×</button>
            </div>
            <div class="compare-rows">
              ${row('Rating', c.rating ? `✦ ${Number(c.rating).toFixed(1)} (${c.reviews || 0})` : 'Unavailable')}
              ${row('Budget', (Store.getPriceNote(c.id)?.label ? Store.getPriceNote(c.id).label + ' (local note, INR)' : (c.priceLabel || 'Unavailable')))}
              ${row('Distance', formatDistance(c.distance) || 'Unavailable')}
              ${row('Address', c.address || 'Unavailable')}
              ${row('Opening hours', c.hours || 'Unavailable')}
              ${row('Website', c.website || 'Unavailable')}
              ${row('Phone', c.phone || 'Unavailable')}
              ${row('Amenities (OSM)', (c.amenities && c.amenities.length) ? c.amenities.join(', ') : 'Unavailable')}
              ${row('Source', 'OpenStreetMap')}
            </div>
          </div>`).join('')}
      </div>
      ${cafes.length > 1 ? `<div class="compare-verdict"><span>✦</span><span><strong>Note:</strong> Comparison uses only verified OpenStreetMap data. Missing fields are marked unavailable rather than guessed.</span></div>` : ''}`;
  }

  function renderPassport(cafes) {
    const visited = Store.get().visited;
    const favCount = Store.get().favourites.length;
    // Build a list of cafes the user has interacted with (visited/fav/compare) from provided cafes + stored minimal snapshots
    const known = new Map();
    cafes.forEach(c => known.set(c.id, c));
    (Store.get().snapshots || []).forEach(s => { if (!known.has(s.id)) known.set(s.id, s); });

    const visitedCafes = visited.map(id => known.get(id)).filter(Boolean);
    const uniqueAreas = new Set(visitedCafes.map(c => c.neighborhood || c.city).filter(Boolean));
    const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

    setText('statVisited', visited.length);
    setText('passportVisited', visited.length);
    setText('passportNeighbourhoods', uniqueAreas.size);
    setText('passportFavourites', favCount);

    const tiers = [
      { min: 0, name: 'First Pour', next: 3 },
      { min: 3, name: 'Corner Regular', next: 7 },
      { min: 7, name: 'Neighbourhood Guide', next: 12 },
      { min: 12, name: 'Coffee Cartographer', next: 18 }
    ];
    let tier = tiers[0];
    tiers.forEach(t => { if (visited.length >= t.min) tier = t; });
    const remaining = Math.max(0, tier.next - visited.length);
    setText('tierLabel', tier.name);
    setText('tierNext', remaining ? `${remaining} stamp${remaining === 1 ? '' : 's'} to next tier` : 'All tiers unlocked');
    const bar = document.getElementById('tierBar');
    if (bar) bar.style.width = Math.min(100, (visited.length / tier.next) * 100) + '%';

    const grid = document.getElementById('stampGrid');
    if (!grid) return;
    // Show visited cafes as stamps + a few nearby real cafes as discoverable stamps
    const stampCafes = [];
    const stampIds = new Set();
    visitedCafes.forEach(c => { stampCafes.push(c); stampIds.add(c.id); });
    cafes.slice(0, 12).forEach(c => { if (!stampIds.has(c.id)) { stampCafes.push(c); stampIds.add(c.id); } });

    if (!stampCafes.length) {
      grid.innerHTML = `<div class="stamp-empty">No cafes loaded yet. Search a location to load real cafes, then mark them as visited to collect stamps.</div>`;
      return;
    }
    grid.innerHTML = stampCafes.map(c => {
      const stamped = visited.includes(c.id);
      return `<button type="button" class="stamp ${stamped ? 'is-stamped' : ''}" data-stamp="${esc(c.id)}"
        title="${stamped ? 'Visited — click to remove stamp' : 'Mark as visited to earn stamp'}">
        <span class="stamp__icon">${stamped ? '✦' : '○'}</span>
        <span class="stamp__name">${esc(c.name)}</span>
      </button>`;
    }).join('');
  }

  function renderReviews() {
    const track = document.getElementById('reviewCarousel');
    const dots = document.getElementById('reviewDots');
    if (!track) return;
    const all = [...REVIEWS.map(r => ({ ...r, sample: true })), ...(Store.get().reviews || []).map(r => ({ ...r, sample: false }))];
    track.innerHTML = `<div class="review-track">${all.map(r => `
      <div class="review-slide">
        <article class="review-card">
          <div class="review-card__quote">
            <div class="review-card__mark">“</div>
            <p class="review-card__text">${esc(r.quote)}</p>
            <div class="review-card__author">
              <img class="review-card__avatar" src="${esc(assetUrl(r.avatar, 120, 'photo-1494790108377-be9c29b29330'))}" alt="" />
              <div><strong>${esc(r.name)}</strong><small>${esc(r.role || 'CafeCompass visitor · your note')}${r.sample ? ' · sample' : ' · local note'}</small></div>
            </div>
          </div>
          <img class="review-card__img" src="${esc(assetUrl(r.image, 700))}" alt="Cafe atmosphere" loading="lazy" />
        </article>
      </div>`).join('')}</div>`;
    if (dots) {
      dots.innerHTML = all.map((_, i) => `<button type="button" class="carousel__dot ${i === 0 ? 'is-active' : ''}" data-dot="${i}" role="tab" aria-label="Review ${i + 1}"></button>`).join('');
    }
    return all.length;
  }

  function openCafeModal(cafe) {
    const modal = document.getElementById('cafeModal');
    const content = document.getElementById('modalContent');
    if (!modal || !content) return;
    const fav = Store.isFavourite(cafe.id);
    const visited = Store.isVisited(cafe.id);
    const comparing = Store.isComparing(cafe.id);

    const address = cafe.address || 'Unavailable';
    const hours = cafe.hours || 'Unavailable';
    const website = cafe.website ? `<a href="${esc(cafe.website)}" target="_blank" rel="noopener noreferrer">${esc(cafe.website)}</a>` : 'Unavailable';
    const phone = cafe.phone || 'Unavailable';
    const osm = Api.osmLink(cafe);
    const priceNote = Store.getPriceNote(cafe.id);
    const priceLabel = priceNote && priceNote.label ? `${esc(priceNote.label)} <small style="color:var(--ink-faint);font-weight:500">(community note, INR)</small>` : 'Information unavailable';

    content.innerHTML = `
      <div class="modal-hero">
        <div class="modal-hero__placeholder">
          <span class="cafe-placeholder__icon">☕</span>
          <span class="cafe-placeholder__name">${esc(cafe.name)}</span>
          <span class="cafe-placeholder__note">Photo unavailable — no verified cafe photo from OpenStreetMap</span>
        </div>
        <div class="modal-hero__badges">${sourceBadge(cafe)}${cafe.distance != null ? `<span class="badge badge--dark">◷ ${Number(cafe.distance).toFixed(2)} km</span>` : ''}</div>
      </div>
      <div class="modal-body">
        <div class="modal-body__head">
          <div><h2 id="modalTitle">${esc(cafe.name)}</h2><p>${esc(cafe.neighborhood || cafe.city || '')}${(cafe.neighborhood || cafe.city) ? ' · ' : ''}${esc(address)}</p></div>
          ${ratingBlock(cafe)}
        </div>
        <p class="modal-body__desc">${esc(cafe.description || 'Real cafe listing from OpenStreetMap. Only verified details are shown below; missing information is marked unavailable.')}</p>
        <div class="modal-meta">
          <div class="modal-meta__item"><small>Opening hours</small><strong>${esc(hours)}</strong></div>
          <div class="modal-meta__item"><small>Distance</small><strong>${cafe.distance != null ? Number(cafe.distance).toFixed(2) + ' km' : 'Unavailable'}</strong></div>
          <div class="modal-meta__item"><small>Phone</small><strong>${esc(phone)}</strong></div>
          <div class="modal-meta__item"><small>Source</small><strong>OpenStreetMap</strong></div>
        </div>
        <h3 class="modal-section-title">Price (INR)</h3>
        <p style="font-size:14px;color:var(--ink-muted);margin-bottom:10px">${priceLabel}</p>
        <div class="price-note-row">
          <label for="priceNoteInput" style="font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--ink-faint);display:block;margin-bottom:6px">Add local price note (optional)</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input id="priceNoteInput" type="text" placeholder="e.g. ₹200–₹400" value="${priceNote && priceNote.label ? esc(priceNote.label) : ''}" style="flex:1;min-width:180px;padding:10px 12px;border:1px solid rgba(44,30,22,.14);border-radius:10px;background:#fff" />
            <button type="button" class="btn btn--outline btn--sm" data-save-price="${esc(cafe.id)}">Save local note</button>
          </div>
          <p style="font-size:11px;color:var(--ink-faint);margin-top:6px">Saved only in this browser. Community-submitted/local note, not verified source data.</p>
        </div>
        <h3 class="modal-section-title">Verified details</h3>
        <div class="amenity-grid">
          <span class="tag">Address: ${esc(address)}</span>
          <span class="tag">Website: ${website}</span>
          ${categoryTagsMarkup(cafe)}
          ${(cafe.amenities && cafe.amenities.length) ? cafe.amenities.map(a => `<span class="tag">${esc(a)}</span>`).join('') : '<span class="tag tag--muted">No extra amenities verified in OSM</span>'}
        </div>
        <h3 class="modal-section-title">Unavailable information</h3>
        <p style="font-size:14px;color:var(--ink-muted)">Rating/reviews, price level, vibe tags, study score, and photos are unavailable unless verified in source data. CafeCompass does not guess these details.</p>
        <div class="modal-actions">
          <button type="button" class="btn btn--caramel" data-open-menu="${esc(cafe.id)}" data-ripple>Explore Menu</button>
          <button type="button" class="btn btn--outline" data-fav="${esc(cafe.id)}" data-ripple>♥ ${fav ? 'Saved' : 'Save cafe'}</button>
          <button type="button" class="btn btn--outline" data-visit="${esc(cafe.id)}" data-ripple>✓ ${visited ? 'Visited' : 'Mark visited'}</button>
          <button type="button" class="btn btn--outline" data-compare="${esc(cafe.id)}" data-ripple>⇄ ${comparing ? 'In comparison' : 'Compare'}</button>
          <button type="button" class="btn btn--outline" data-focus-map="${esc(cafe.id)}" data-ripple>Show on map</button>
          <a href="${esc(osm)}" target="_blank" rel="noopener noreferrer" class="btn btn--dark" data-ripple>Open on OSM ↗</a>
        </div>
      </div>`;

    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    const closeBtn = modal.querySelector('.modal__close');
    if (closeBtn) closeBtn.focus();
  }

  function closeCafeModal() {
    const modal = document.getElementById('cafeModal');
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (!document.getElementById('infoModal')?.classList.contains('is-open')) document.body.classList.remove('modal-open');
  }

  function openInfoModal() {
    const modal = document.getElementById('infoModal');
    if (!modal) return;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    modal.querySelector('.modal__close')?.focus();
  }

  function closeInfoModal() {
    const modal = document.getElementById('infoModal');
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (!document.getElementById('cafeModal')?.classList.contains('is-open')) document.body.classList.remove('modal-open');
  }

  global.CafeUI = {
    esc, image: cafeImage, toast, ratingBlock, cafeCard, skeletons, renderCards, showEmptyState,
    renderVibes, renderVibeStrip, renderGems, renderRank,
    renderMapList, renderMatchResults, renderStudyList,
    renderCompare, renderPassport, renderReviews,
    openCafeModal, closeCafeModal, openInfoModal, closeInfoModal
  };
})(window);

