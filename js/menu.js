/* ============================================================
   CafeCompass — Menu Explorer
   Menu information is stored separately from OpenStreetMap cafe
   records. No menu items are invented. Owner/community submissions
   are clearly labeled as unverified and stored locally only.
   ============================================================ */
(function (global) {
  'use strict';

  const KEY = 'cafecompass.menus.v1';
  const CATEGORIES = ['Coffee', 'Tea', 'Cold Beverages', 'Snacks', 'Breakfast', 'Main Courses', 'Desserts', 'Other'];
  const inrFormatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = {
    cafe: null,
    search: '',
    category: 'All',
    sort: 'default',
    showForm: false,
    loading: false,
    activeItemId: null
  };

  /* ---------- Persistence (separate from OSM cafe records) ---------- */
  function readAll() {
    try {
      const raw = global.localStorage.getItem(KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) { return {}; }
  }

  function writeAll(data) {
    try { global.localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch (_) { return false; }
  }

  function formatINR(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return null;
    return inrFormatter.format(n);
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try { return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(d); }
    catch (_) { return d.toISOString().slice(0, 10); }
  }

  function cleanText(v, max = 240) {
    if (v == null) return '';
    return String(v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function cleanPhoto(v) {
    const url = cleanText(v, 600);
    if (!/^https?:\/\//i.test(url)) return '';
    return url;
  }

  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = cleanText(raw.name, 120);
    if (!name) return null;
    const category = CATEGORIES.includes(raw.category) ? raw.category : 'Other';
    const priceNum = raw.priceINR == null || raw.priceINR === '' ? null : Number(raw.priceINR);
    const priceINR = priceNum != null && Number.isFinite(priceNum) && priceNum >= 0 && priceNum <= 1000000 ? priceNum : null;
    const dietary = raw.dietary === 'veg' || raw.dietary === 'non-veg' ? raw.dietary : null;
    const availability = raw.availability === 'available' || raw.availability === 'unavailable' ? raw.availability : null;
    const sourceType = raw.source === 'owner' ? 'owner' : 'community';
    return {
      id: cleanText(raw.id, 80) || ('item_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
      name,
      description: cleanText(raw.description, 500),
      photo: cleanPhoto(raw.photo),
      priceINR,
      dietary,
      availability,
      category,
      source: sourceType,
      sourceLabel: sourceType === 'owner' ? 'Cafe owner-submitted (unverified)' : 'Community-submitted (unverified)',
      updatedAt: raw.updatedAt || new Date().toISOString()
    };
  }

  function sourceLabel(source) {
    return source === 'owner' ? 'Cafe owner-submitted (unverified)' : 'Community-submitted (unverified)';
  }

  /* ---------- Menu data API (ready for future upload/update adapters) ---------- */
  function getMenu(cafeId) {
    if (!cafeId) return null;
    const data = readAll();
    return data[cafeId] || null;
  }

  function getItems(cafeId) {
    const menu = getMenu(cafeId);
    return menu && Array.isArray(menu.items) ? menu.items : [];
  }

  // Validates and stores a complete menu payload from an owner or community submission.
  // Never marks data as official/verified; uploads are opt-in and attributed.
  function ingestMenuPayload(payload) {
    if (!payload || typeof payload !== 'object') throw new Error('Invalid menu payload.');
    const cafeId = cleanText(payload.cafeId, 120);
    const cafeName = cleanText(payload.cafeName, 160);
    if (!cafeId || !cafeName) throw new Error('Menu must identify a cafe.');
    const items = (Array.isArray(payload.items) ? payload.items : []).map(normalizeItem).filter(Boolean);
    if (!items.length) throw new Error('Menu contains no valid items.');
    const source = payload.source === 'owner' ? 'owner' : 'community';
    const menu = {
      cafeId,
      cafeName,
      source,
      sourceLabel: sourceLabel(source),
      updatedAt: payload.updatedAt || new Date().toISOString(),
      items
    };
    const data = readAll();
    data[cafeId] = menu;
    if (!writeAll(data)) throw new Error('Could not save menu in this browser.');
    return menu;
  }

  function submitItem(cafe, raw) {
    if (!cafe || !cafe.id) throw new Error('Select a cafe first.');
    const item = normalizeItem({ ...raw, source: raw.source === 'owner' ? 'owner' : 'community', updatedAt: new Date().toISOString() });
    if (!item) throw new Error('Enter a valid item name.');
    const existing = readAll();
    const menu = existing[cafe.id] || {
      cafeId: cafe.id,
      cafeName: cafe.name,
      source: item.source,
      sourceLabel: sourceLabel(item.source),
      updatedAt: item.updatedAt,
      items: []
    };
    menu.cafeName = cafe.name;
    menu.items = Array.isArray(menu.items) ? menu.items : [];
    menu.items.push(item);
    menu.source = menu.items.some(i => i.source === 'community') ? 'community' : 'owner';
    menu.sourceLabel = sourceLabel(menu.source);
    menu.updatedAt = item.updatedAt;
    existing[cafe.id] = menu;
    if (!writeAll(existing)) throw new Error('Could not save menu in this browser.');
    return { menu, item };
  }

  function deleteItem(cafeId, itemId) {
    const data = readAll();
    const menu = data[cafeId];
    if (!menu || !Array.isArray(menu.items)) return false;
    const before = menu.items.length;
    menu.items = menu.items.filter(i => i.id !== itemId);
    if (menu.items.length === before) return false;
    if (!menu.items.length) delete data[cafeId];
    else {
      menu.updatedAt = new Date().toISOString();
      menu.sourceLabel = sourceLabel(menu.source);
    }
    writeAll(data);
    return true;
  }

  /* ---------- UI rendering ---------- */
  function visibleItems(menu) {
    let items = menu && Array.isArray(menu.items) ? [...menu.items] : [];
    const q = state.search.trim().toLowerCase();
    if (q) items = items.filter(i => [i.name, i.description, i.category, i.sourceLabel].some(v => String(v || '').toLowerCase().includes(q)));
    if (state.category !== 'All') items = items.filter(i => i.category === state.category);
    if (state.sort === 'price-asc') items.sort((a, b) => (a.priceINR ?? Infinity) - (b.priceINR ?? Infinity) || a.name.localeCompare(b.name));
    else if (state.sort === 'price-desc') items.sort((a, b) => (b.priceINR ?? -1) - (a.priceINR ?? -1) || a.name.localeCompare(b.name));
    else items.sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || a.name.localeCompare(b.name));
    return items;
  }

  function badgeHtml(item) {
    const bits = [];
    if (item.dietary === 'veg') bits.push('<span class="menu-badge menu-badge--veg" title="Vegetarian">● Veg</span>');
    if (item.dietary === 'non-veg') bits.push('<span class="menu-badge menu-badge--nonveg" title="Non-vegetarian">▲ Non-veg</span>');
    if (item.availability === 'available') bits.push('<span class="menu-badge menu-badge--avail">Available</span>');
    if (item.availability === 'unavailable') bits.push('<span class="menu-badge menu-badge--out">Unavailable</span>');
    return bits.join('');
  }

  function itemCardHtml(item, index) {
    const price = item.priceINR != null ? formatINR(item.priceINR) : 'Price unavailable';
    const photo = item.photo
      ? `<img src="${esc(item.photo)}" alt="${esc(item.name)}" loading="lazy" decoding="async" />`
      : '<div class="menu-item__placeholder" aria-hidden="true">☕<small>Photo unavailable</small></div>';
    return `
      <article class="menu-item" style="--menu-i:${Math.min(index, 11)}" data-menu-item="${esc(item.id)}" data-open-item="${esc(item.id)}" tabindex="0" role="button" aria-label="View details for ${esc(item.name)}">
        <div class="menu-item__media">${photo}</div>
        <div class="menu-item__body">
          <div class="menu-item__top">
            <span class="menu-item__cat">${esc(item.category)}</span>
            ${badgeHtml(item)}
          </div>
          <h4>${esc(item.name)}</h4>
          ${item.description ? `<p class="menu-item__desc">${esc(item.description)}</p>` : ''}
          <div class="menu-item__foot">
            <strong class="menu-item__price ${item.priceINR == null ? 'is-muted' : ''}">${esc(price)}</strong>
            <span class="menu-item__details">Details →</span>
          </div>
          <div class="menu-item__source">${esc(item.sourceLabel)}${item.updatedAt ? ' · ' + esc(formatDate(item.updatedAt)) : ''}</div>
        </div>
      </article>`;
  }

  function render() {
    const menu = state.cafe ? getMenu(state.cafe.id) : null;
    const items = visibleItems(menu);

    const titleEl = document.getElementById('menuCafeName');
    const subEl = document.getElementById('menuMeta');
    const statusEl = document.getElementById('menuSourceNote');
    if (titleEl) titleEl.textContent = state.cafe ? state.cafe.name : 'Cafe menu';
    if (subEl) {
      subEl.textContent = menu
        ? `${menu.sourceLabel}${menu.updatedAt ? ' · Updated ' + formatDate(menu.updatedAt) : ''} · ${menu.items.length} item${menu.items.length === 1 ? '' : 's'}`
        : 'No menu information submitted yet';
    }
    if (statusEl) {
      statusEl.innerHTML = menu
        ? `<span class="menu-source-pill">${esc(menu.sourceLabel)}</span> <span>Not verified by OpenStreetMap. ${menu.updatedAt ? 'Last updated ' + esc(formatDate(menu.updatedAt)) + '.' : ''}</span>`
        : 'Menus are separate from OpenStreetMap cafe records and are never guessed or fabricated.';
    }

    const catEl = document.getElementById('menuCategories');
    if (catEl) {
      const counts = { All: menu ? menu.items.length : 0 };
      CATEGORIES.forEach(c => { counts[c] = menu ? menu.items.filter(i => i.category === c).length : 0; });
      catEl.innerHTML = ['All', ...CATEGORIES].map(c => `
        <button type="button" class="menu-chip ${state.category === c ? 'is-active' : ''}" data-menu-category="${esc(c)}" ${counts[c] === 0 && c !== 'All' ? 'data-empty="true"' : ''}>
          ${esc(c)}${counts[c] ? ` <small>${counts[c]}</small>` : ''}
        </button>`).join('');
    }

    const grid = document.getElementById('menuGrid');
    const empty = document.getElementById('menuEmpty');
    const countEl = document.getElementById('menuResultCount');
    if (countEl) countEl.textContent = menu ? `${items.length} of ${menu.items.length} item${menu.items.length === 1 ? '' : 's'}` : '0 items';

    if (grid) grid.innerHTML = items.map(itemCardHtml).join('');
    if (empty) {
      const isNoMenu = !menu || !menu.items.length;
      empty.hidden = items.length > 0;
      empty.innerHTML = isNoMenu
        ? `<div class="menu-empty__icon" aria-hidden="true">☕</div>
           <h3>Menu unavailable for ${esc(state.cafe ? state.cafe.name : 'this cafe')}</h3>
           <p>OpenStreetMap does not provide verified menus. No items, prices or photos have been invented. A cafe owner or visitor can submit a local, clearly labeled menu below.</p>`
        : `<div class="menu-empty__icon" aria-hidden="true">⌕</div>
           <h3>No menu items match</h3>
           <p>Try a different category or clear the search.</p>
           <button type="button" class="btn btn--outline btn--sm" data-menu-reset>Clear filters</button>`;
    }

    const formWrap = document.getElementById('menuSubmitWrap');
    if (formWrap) {
      formWrap.hidden = !state.showForm;
      const form = document.getElementById('menuSubmitForm');
      if (form) {
        form.querySelector('[name="cafeName"]').value = state.cafe ? state.cafe.name : '';
        const catSelect = form.querySelector('[name="category"]');
        if (catSelect && !catSelect.options.length) catSelect.innerHTML = CATEGORIES.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
      }
    }
    const toggleBtn = document.getElementById('menuToggleForm');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(state.showForm));
  }

  function openForCafe(cafe) {
    if (!cafe) return;
    state.cafe = cafe;
    state.search = '';
    state.category = 'All';
    state.sort = 'default';
    state.showForm = false;
    state.loading = true;
    const modal = document.getElementById('menuModal');
    if (!modal) return;
    const searchInput = document.getElementById('menuSearch');
    if (searchInput) searchInput.value = '';
    const sortSelect = document.getElementById('menuSort');
    if (sortSelect) sortSelect.value = 'default';
    render();
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    const loadingEl = document.getElementById('menuLoading');
    if (loadingEl) loadingEl.hidden = false;
    const reduced = global.CafeMotion && global.CafeMotion.reduced;
    setTimeout(() => {
      state.loading = false;
      if (loadingEl) loadingEl.hidden = true;
      render();
      modal.querySelector('.modal__close')?.focus();
    }, reduced ? 0 : 220);
  }

  function close() {
    state.loading = false;
    closeItemDetail();
    const modal = document.getElementById('menuModal');
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (!document.getElementById('cafeModal')?.classList.contains('is-open') &&
        !document.getElementById('infoModal')?.classList.contains('is-open')) {
      document.body.classList.remove('modal-open');
    }
  }

  function openItemDetail(itemId) {
    const items = state.cafe ? getItems(state.cafe.id) : [];
    const item = items.find(i => i.id === itemId);
    if (!item) return;
    state.activeItemId = itemId;
    const modal = document.getElementById('menuItemModal');
    const content = document.getElementById('menuItemContent');
    if (!modal || !content) return;
    const price = item.priceINR != null ? formatINR(item.priceINR) : 'Price unavailable';
    const photo = item.photo
      ? `<img src="${esc(item.photo)}" alt="${esc(item.name)}" />`
      : '<div class="menu-detail__placeholder" aria-hidden="true">☕<small>Photo unavailable</small></div>';
    const detailRow = (label, value) => `<div><small>${label}</small><strong>${esc(value)}</strong></div>`;
    content.innerHTML = `
      <div class="menu-detail__media">${photo}</div>
      <div class="menu-detail__body">
        <span class="eyebrow">${esc(item.category)}</span>
        <h3 id="menuItemTitle">${esc(item.name)}</h3>
        ${badgeHtml(item)}
        <p class="menu-detail__price ${item.priceINR == null ? 'is-muted' : ''}">${esc(price)}</p>
        <p class="menu-detail__desc">${esc(item.description || 'No description provided by the submitter.')}</p>
        <div class="menu-detail__grid">
          ${detailRow('Dietary', item.dietary === 'veg' ? 'Vegetarian' : item.dietary === 'non-veg' ? 'Non-vegetarian' : 'Information unavailable')}
          ${detailRow('Availability', item.availability === 'available' ? 'Available (submitter)' : item.availability === 'unavailable' ? 'Unavailable (submitter)' : 'Information unavailable')}
          ${detailRow('Data source', item.sourceLabel)}
          ${detailRow('Last updated', item.updatedAt ? formatDate(item.updatedAt) : 'Information unavailable')}
          ${detailRow('Cafe', state.cafe ? state.cafe.name : '—')}
          ${detailRow('Verification', 'Unverified local submission')}
        </div>
        <div class="menu-detail__actions">
          ${state.cafe ? `<button type="button" class="btn btn--ghost btn--sm" data-menu-delete="${esc(item.id)}">Remove local item</button>` : ''}
          <button type="button" class="btn btn--dark btn--sm" data-close-item>Close</button>
        </div>
      </div>`;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    modal.querySelector('.modal__close')?.focus();
  }

  function closeItemDetail() {
    const modal = document.getElementById('menuItemModal');
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    state.activeItemId = null;
  }

  function init() {
    const search = document.getElementById('menuSearch');
    if (search) search.addEventListener('input', () => { state.search = search.value; render(); });
    const sort = document.getElementById('menuSort');
    if (sort) sort.addEventListener('change', () => { state.sort = sort.value; render(); });

    document.getElementById('menuModal')?.addEventListener('click', e => {
      if (e.target.closest('[data-close-menu]')) { close(); return; }
      const cat = e.target.closest('[data-menu-category]');
      if (cat) { state.category = cat.dataset.menuCategory; render(); return; }
      if (e.target.closest('[data-menu-reset]')) {
        state.search = ''; state.category = 'All'; state.sort = 'default';
        if (search) search.value = '';
        if (sort) sort.value = 'default';
        render(); return;
      }
      if (e.target.closest('[data-menu-toggle-form]')) { state.showForm = !state.showForm; render(); return; }
      const itemEl = e.target.closest('[data-open-item]');
      if (itemEl && !state.loading) { openItemDetail(itemEl.dataset.openItem); return; }
      if (e.target.closest('[data-close-item]')) { closeItemDetail(); return; }
      const del = e.target.closest('[data-menu-delete]');
      if (del && state.cafe) {
        if (deleteItem(state.cafe.id, del.dataset.menuDelete)) {
          closeItemDetail();
          render();
          global.CafeUI?.toast('Local menu item removed', '○');
        }
      }
    });

    document.getElementById('menuModal')?.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        const itemEl = e.target.closest('[data-open-item]');
        if (itemEl) { e.preventDefault(); openItemDetail(itemEl.dataset.openItem); }
      }
    });

    document.getElementById('menuItemModal')?.addEventListener('click', e => {
      if (e.target.closest('[data-close-item]')) closeItemDetail();
    });

    document.getElementById('menuSubmitForm')?.addEventListener('submit', e => {
      e.preventDefault();
      if (!state.cafe) return;
      const form = e.target;
      const fd = new FormData(form);
      try {
        submitItem(state.cafe, {
          name: fd.get('name'),
          category: fd.get('category'),
          priceINR: fd.get('priceINR'),
          description: fd.get('description'),
          dietary: fd.get('dietary') || null,
          availability: fd.get('availability') || null,
          photo: fd.get('photo'),
          source: fd.get('source') || 'community'
        });
        form.reset();
        state.showForm = false;
        render();
        global.CafeUI?.toast('Local menu item saved (unverified)', '✦');
      } catch (err) {
        global.CafeUI?.toast(err.message || 'Could not save menu item', '!');
      }
    });
  }

  global.CafeMenu = {
    CATEGORIES, formatINR, formatDate, getMenu, getItems, ingestMenuPayload, submitItem, deleteItem,
    openForCafe, close, openItemDetail, closeItemDetail, init, state
  };
})(window);
