(function () {
  const root = document.documentElement;
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // calm mode: "Pause animations" button, or the visitor's reduced-motion setting
  const stored = (() => { try { return localStorage.getItem('calm'); } catch (e) { return null; } })();
  const reduceMq = matchMedia('(prefers-reduced-motion: reduce)');
  const reduce = stored === null ? reduceMq.matches : stored === '1';
  root.classList.toggle('calm', reduce);
  const isCalm = () => root.classList.contains('calm');

  // header: transparent over hero, solid after scrolling; mobile menu
  const header = document.querySelector('.site-header');
  const hasHero = !!document.querySelector('.hero, .story-banner--cover');
  if (header) {
    const toggle = header.querySelector('.nav-toggle');
    toggle && toggle.addEventListener('click', () => {
      const open = header.classList.toggle('nav-open');
      toggle.setAttribute('aria-expanded', open);
    });
  }

  // one scroll handler (rAF-throttled): header, progress bar, hero parallax
  const bar = document.createElement('div');
  bar.className = 'progress'; bar.setAttribute('aria-hidden', 'true');
  document.body.prepend(bar);
  const heroImgs = $$('.hero__slide img');
  const hero = document.querySelector('.hero');
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const y = scrollY, max = document.documentElement.scrollHeight - innerHeight;
    if (header) header.classList.toggle('is-solid', !hasHero || y > 40);
    bar.style.setProperty('--p', max > 0 ? Math.min(y / max, 1) : 0);
    if (hero && !isCalm() && y < hero.offsetHeight) {
      const shift = Math.min(y * .15, hero.offsetHeight * .07);
      heroImgs.forEach(i => { i.style.translate = `0 ${shift}px`; });
    }
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  // reveal on scroll, once (calm mode forces everything visible through CSS)
  const reveal = $$('[data-reveal]');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }), { threshold: .15, rootMargin: '0px 0px -8% 0px' });
    reveal.forEach(el => io.observe(el));
  } else reveal.forEach(el => el.classList.add('is-in'));

  // ambient motion only runs for sections that are on screen
  const ambient = $$('.hero, .page-header, .section--sand, .section--dark');
  if ('IntersectionObserver' in window) {
    const vo = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('in-view', e.isIntersecting)));
    ambient.forEach(el => vo.observe(el));
  } else ambient.forEach(el => el.classList.add('in-view'));

  // count-up, once
  const fmt = new Intl.NumberFormat('en-IN');
  const counters = $$('[data-count]');
  const run = el => {
    const end = Number(el.dataset.count), t0 = performance.now();
    const step = t => {
      const p = Math.min((t - t0) / 1600, 1);
      el.textContent = fmt.format(Math.round(end * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  if ('IntersectionObserver' in window && !reduce) {
    const co = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { run(e.target); co.unobserve(e.target); }
    }), { threshold: .5 });
    counters.forEach(el => co.observe(el));
  } else counters.forEach(el => el.textContent = fmt.format(Number(el.dataset.count)));

  // hero cross-fade (paused when the tab is hidden or in calm mode)
  const slides = $$('.hero__slide');
  let timer = null, startSlides = () => {}, stopSlides = () => {};
  if (slides.length) {
    let i = 0;
    slides[0].classList.add('is-active');
    const next = () => {
      const cur = slides[i];
      i = (i + 1) % slides.length;
      if (window.Bricks && !isCalm() && !document.hidden && window.Bricks.pave(hero, cur, slides[i], i % 2 ? 1 : -1)) return;
      cur.classList.remove('is-active');
      slides[i].classList.add('is-active');
    };
    startSlides = () => { if (!isCalm() && slides.length > 1 && !timer) timer = setInterval(next, 7000); };
    stopSlides = () => { clearInterval(timer); timer = null; };
    startSlides();
    document.addEventListener('visibilitychange', () => document.hidden ? stopSlides() : startSlides());
  }

  // card tilt that follows the pointer (mouse devices only)
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    $$('.card').forEach(c => {
      c.addEventListener('pointermove', e => {
        if (isCalm()) return;
        const r = c.getBoundingClientRect();
        c.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - .5) * 7}deg`);
        c.style.setProperty('--rx', `${(.5 - (e.clientY - r.top) / r.height) * 7}deg`);
      });
      c.addEventListener('pointerleave', () => { c.style.removeProperty('--rx'); c.style.removeProperty('--ry'); });
    });
  }

  // pause / resume animations
  const calmBtn = document.querySelector('.calm-toggle');
  if (calmBtn) {
    const label = () => {
      const on = isCalm();
      calmBtn.setAttribute('aria-pressed', on);
      calmBtn.textContent = on ? 'Resume animations' : 'Pause animations';
    };
    label();
    calmBtn.addEventListener('click', () => {
      root.classList.toggle('calm');
      try { localStorage.setItem('calm', isCalm() ? '1' : '0'); } catch (e) {}
      label();
      isCalm() ? stopSlides() : startSlides();
      if (isCalm()) heroImgs.forEach(i => { i.style.translate = ''; });
      document.dispatchEvent(new Event('calmchange'));
    });
  }

  // carousels: buttons, progress bar, and autoplay that waits for hover, focus, touch, a hidden tab or calm mode
  $$('[data-carousel]').forEach(c => {
    const track = c.querySelector('.carousel__track'), bar = c.querySelector('.carousel__bar span');
    const prev = c.querySelector('.carousel__prev'), next = c.querySelector('.carousel__next'), play = c.querySelector('.carousel__play');
    const behavior = () => isCalm() ? 'auto' : 'smooth';
    const step = () => {
      const s = track.querySelector('.carousel__slide'), gap = parseFloat(getComputedStyle(track).columnGap) || 0;
      return (s.offsetWidth + gap) * (track.clientWidth > 700 ? 2 : 1);
    };
    const sync = () => {
      const max = track.scrollWidth - track.clientWidth;
      bar.style.setProperty('--p', max > 0 ? Math.max(.05, track.scrollLeft / max) : 1);
    };
    const go = dir => {
      const atEnd = track.scrollLeft >= track.scrollWidth - track.clientWidth - 4;
      if (dir > 0 && atEnd) track.scrollTo({ left: 0, behavior: behavior() });
      else if (dir < 0 && track.scrollLeft < 4) track.scrollTo({ left: track.scrollWidth, behavior: behavior() });
      else track.scrollBy({ left: dir * step(), behavior: behavior() });
    };
    track.addEventListener('scroll', () => requestAnimationFrame(sync), { passive: true });
    prev.addEventListener('click', () => go(-1));
    next.addEventListener('click', () => go(1));
    sync();

    let auto = true, hold = false, visible = true;
    const label = () => {
      play.setAttribute('aria-pressed', !auto);
      play.textContent = auto ? 'Pause' : 'Play';
      track.setAttribute('aria-live', auto ? 'off' : 'polite');
    };
    label();
    play.addEventListener('click', () => { auto = !auto; label(); });
    ['pointerenter', 'focusin', 'touchstart'].forEach(ev => c.addEventListener(ev, () => { hold = true; }, { passive: true }));
    ['pointerleave', 'focusout'].forEach(ev => c.addEventListener(ev, () => { hold = false; }));
    c.addEventListener('touchend', () => setTimeout(() => { hold = false; }, 4000), { passive: true });
    if ('IntersectionObserver' in window) new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(c);
    setInterval(() => { if (auto && !hold && visible && !document.hidden && !isCalm()) go(1); }, 3200);
  });

  // photo stories: the pinned photo follows the card in the middle of the screen; a scene's video plays only then
  $$('[data-scenes]').forEach(sc => {
    const pics = $$('.story-scene', sc), steps = $$('.story-step', sc), vids = pics.map(p => p.querySelector('video'));
    let on = 0, seen = false;
    vids.forEach(v => {
      if (!v) return;
      const shape = () => v.classList.toggle('is-wide', v.videoWidth > v.videoHeight);
      v.readyState >= 1 ? shape() : v.addEventListener('loadedmetadata', shape, { once: true });
    });
    // the video file is only requested once this section is within a screen of the viewport
    const load = () => vids.forEach(v => { if (v && !v.getAttribute('src')) { v.preload = 'metadata'; v.src = v.dataset.src; } });
    const sync = () => vids.forEach((v, i) => {
      if (!v) return;
      if (i === on && seen && !isCalm() && !document.hidden) v.play().catch(() => {}); else v.pause();
    });
    const set = i => {
      if (i < 0) return;
      on = i;
      pics.forEach((p, n) => p.classList.toggle('is-active', n === i));
      steps.forEach((s, n) => s.classList.toggle('is-on', n === i));
      sync();
    };
    if ('IntersectionObserver' in window) {
      const mid = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) set(steps.indexOf(e.target)); }),
        { rootMargin: '-45% 0px -45% 0px' });
      steps.forEach(s => mid.observe(s));
      new IntersectionObserver(es => { seen = es[0].isIntersecting; if (seen) load(); sync(); }, { rootMargin: '100% 0px' }).observe(sc);
    } else { steps.forEach(s => s.classList.add('is-on')); load(); }
    document.addEventListener('visibilitychange', sync);
    document.addEventListener('calmchange', sync);
  });

  // lightbox on native <dialog>
  const links = $$('.gallery a');
  if (links.length) {
    const dlg = document.createElement('dialog');
    dlg.className = 'lightbox';
    dlg.setAttribute('aria-label', 'Photo viewer');
    dlg.innerHTML = '<div class="lightbox__inner"><img alt=""></div>' +
      '<button class="lb-close" aria-label="Close">&times;</button>' +
      '<button class="lb-prev" aria-label="Previous photo">&#8249;</button>' +
      '<button class="lb-next" aria-label="Next photo">&#8250;</button>';
    document.body.append(dlg);
    const img = dlg.querySelector('img');
    let cur = 0;
    const show = n => {
      cur = (n + links.length) % links.length;
      const a = links[cur];
      img.src = a.href;
      img.alt = a.querySelector('img')?.alt || '';
    };
    links.forEach((a, n) => a.addEventListener('click', e => { e.preventDefault(); show(n); dlg.showModal(); }));
    dlg.querySelector('.lb-close').onclick = () => dlg.close();
    dlg.querySelector('.lb-prev').onclick = () => show(cur - 1);
    dlg.querySelector('.lb-next').onclick = () => show(cur + 1);
    dlg.addEventListener('click', e => { if (e.target === dlg || e.target.classList.contains('lightbox__inner')) dlg.close(); });
    dlg.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') show(cur - 1);
      if (e.key === 'ArrowRight') show(cur + 1);
    });
  }

  // YouTube click-to-load facade: <button class="yt" data-yt="ID" aria-label="Play video: ...">
  $$('.yt').forEach(b => {
    b.style.backgroundImage = `url(https://i.ytimg.com/vi/${b.dataset.yt}/hqdefault.jpg)`;
    b.addEventListener('click', () => {
      const f = document.createElement('iframe');
      f.src = `https://www.youtube-nocookie.com/embed/${b.dataset.yt}?autoplay=1&rel=0`;
      f.allow = 'autoplay; encrypted-media; picture-in-picture';
      f.allowFullscreen = true;
      f.title = b.getAttribute('aria-label') || 'Video';
      b.replaceWith(f);
    });
  });

  // call-back form -> Apps Script (window.CALLBACK_URL is emitted by the template)
  const form = document.getElementById('cb-form');
  if (form && window.CALLBACK_URL) {
    const loaded = Date.now(), msg = document.getElementById('cb-msg');
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const fd = new FormData(form);
      try {
        const res = await fetch(window.CALLBACK_URL, {
          method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ name: fd.get('name'), phone: fd.get('phone'), website: fd.get('website'), elapsed: Date.now() - loaded })
        });
        const j = await res.json();
        msg.textContent = j.ok ? 'Thank you! We will call you back soon.' : 'Sorry, please check your details and try again.';
        if (j.ok) form.reset();
      } catch { msg.textContent = 'Network problem. Please try again or call us directly.'; }
    });
  }

  // cookieless visit counter (window.ANALYTICS_URL is emitted by the template)
  if (window.ANALYTICS_URL && !navigator.webdriver) {
    const day = new Date().toISOString().slice(0, 10);
    let unique = 0;
    try { if (localStorage.getItem('seen') !== day) { localStorage.setItem('seen', day); unique = 1; } } catch (e) {}
    fetch(window.ANALYTICS_URL + '?' + new URLSearchParams({ p: location.pathname, u: unique }), { mode: 'no-cors', keepalive: true }).catch(() => {});
  }
})();
