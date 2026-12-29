/* ============================================================
   CafeCompass — Motion: loader, scroll reveals, parallax,
   magnetic hover, button ripple, scroll progress
   ============================================================ */
(function (global) {
  'use strict';

  const reduced = global.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let revealObserver = null;
  let parallaxEls = [];
  let ticking = false;

  function initLoader() {
    const loader = document.getElementById('loader');
    const bar = document.getElementById('loaderBar');
    if (!loader) return;
    if (reduced) {
      loader.classList.add('is-done');
      document.body.classList.remove('is-loading');
      return;
    }
    let p = 0;
    let finished = false;
    const interval = setInterval(() => {
      p = Math.min(94, p + (p < 60 ? 14 : 6));
      if (bar) bar.style.width = p + '%';
      if (p >= 94) clearInterval(interval);
    }, 90);

    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(interval);
      if (bar) bar.style.width = '100%';
      setTimeout(() => {
        loader.classList.add('is-done');
        document.body.classList.remove('is-loading');
        observeReveals(document);
        progressUpdate();
      }, 220);
    };
    if (document.readyState === 'complete') setTimeout(finish, 380);
    else global.addEventListener('load', () => setTimeout(finish, 380), { once: true });
    // Safety fallback if an external image stalls
    setTimeout(finish, 2400);
  }

  function observeReveals(root = document) {
    const els = root.querySelectorAll('[data-reveal], .reveal-up, .reveal-scale');
    if (reduced || !('IntersectionObserver' in global)) {
      els.forEach(el => el.classList.add('is-visible'));
      return;
    }
    if (!revealObserver) {
      revealObserver = new IntersectionObserver((entries, obs) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            obs.unobserve(entry.target);
          }
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    }
    els.forEach(el => {
      if (!el.classList.contains('is-visible')) revealObserver.observe(el);
    });
  }

  function staggerCards(grid) {
    if (!grid) return;
    const cards = grid.querySelectorAll('.cafe-card.is-entering');
    if (!cards.length) return;
    if (reduced || !('IntersectionObserver' in global)) {
      cards.forEach(c => c.classList.remove('is-entering'));
      return;
    }
    const obs = new IntersectionObserver((entries, o) => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const card = entry.target;
        const index = Array.from(cards).indexOf(card);
        card.style.setProperty('--stagger', Math.min(index % 3, 2) * 85 + 'ms');
        requestAnimationFrame(() => card.classList.add('is-shown'));
        o.unobserve(card);
      });
    }, { threshold: 0.05 });
    cards.forEach(c => obs.observe(c));
  }

  function initParallax() {
    parallaxEls = Array.from(document.querySelectorAll('[data-parallax]'));
    if (reduced) return;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const vh = global.innerHeight;
        parallaxEls.forEach(el => {
          const rect = el.parentElement.getBoundingClientRect();
          if (rect.bottom < -100 || rect.top > vh + 100) return;
          const speed = parseFloat(el.dataset.parallax) || 0.15;
          const offset = (rect.top - vh / 2) * speed;
          el.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
        });
        ticking = false;
      });
    };
    global.addEventListener('scroll', onScroll, { passive: true });
    global.addEventListener('resize', onScroll, { passive: true });
    onScroll();
  }

  let progressUpdate = () => {};
  function initScrollProgress() {
    const bar = document.getElementById('scrollProgress');
    const nav = document.getElementById('nav');
    progressUpdate = () => {
      const h = document.documentElement.scrollHeight - global.innerHeight;
      if (bar) bar.style.width = (h > 0 ? (global.scrollY / h) * 100 : 0) + '%';
      if (nav) nav.classList.toggle('is-scrolled', global.scrollY > 40);
    };
    global.addEventListener('scroll', progressUpdate, { passive: true });
    progressUpdate();
  }

  function initRipple() {
    document.addEventListener('click', e => {
      if (reduced) return;
      const btn = (e.target instanceof Element ? e.target : e.target?.parentElement)?.closest('[data-ripple]');
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      const ripple = document.createElement('span');
      ripple.className = 'ripple';
      ripple.style.width = ripple.style.height = size + 'px';
      ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
      ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
      btn.appendChild(ripple);
      setTimeout(() => ripple.remove(), 600);
    });
  }

  function initMagnetic() {
    if (reduced || !global.matchMedia('(pointer: fine)').matches) return;
    const magneticTarget = e => (e.target instanceof Element ? e.target : e.target?.parentElement || null)?.closest('.magnetic');
    document.addEventListener('pointermove', e => {
      const btn = magneticTarget(e);
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const dx = (e.clientX - (rect.left + rect.width / 2)) * 0.16;
      const dy = (e.clientY - (rect.top + rect.height / 2)) * 0.22;
      btn.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    });
    document.addEventListener('pointerout', e => {
      const btn = magneticTarget(e);
      if (btn) btn.style.transform = '';
    });
    document.addEventListener('pointerleave', e => {
      const btn = magneticTarget(e);
      if (btn) btn.style.transform = '';
    }, true);
  }

  function initActiveNav(sections) {
    const links = Array.from(document.querySelectorAll('[data-nav]'));
    if (!links.length || !('IntersectionObserver' in global)) return;
    const obs = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const id = '#' + entry.target.id;
        links.forEach(l => l.classList.toggle('is-active', l.getAttribute('href') === id));
      });
    }, { rootMargin: '-30% 0px -60% 0px' });
    sections.forEach(s => { if (s) obs.observe(s); });
  }

  global.CafeMotion = {
    reduced, initLoader, observeReveals, staggerCards, initParallax,
    initScrollProgress, initRipple, initMagnetic, initActiveNav, updateScroll: () => progressUpdate()
  };
})(window);
