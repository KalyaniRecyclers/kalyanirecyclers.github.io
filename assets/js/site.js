(function () {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // header: transparent over hero, solid after scrolling
  const header = document.querySelector('.site-header');
  if (header) {
    const hasHero = !!document.querySelector('.hero');
    const sync = () => header.classList.toggle('is-solid', !hasHero || scrollY > 40);
    sync(); addEventListener('scroll', sync, { passive: true });
    const toggle = header.querySelector('.nav-toggle');
    toggle && toggle.addEventListener('click', () => {
      const open = header.classList.toggle('nav-open');
      toggle.setAttribute('aria-expanded', open);
    });
  }

  // reveal on scroll, once
  const reveal = $$('[data-reveal]');
  if ('IntersectionObserver' in window && !reduce) {
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }), { threshold: .15, rootMargin: '0px 0px -8% 0px' });
    reveal.forEach(el => io.observe(el));
  } else reveal.forEach(el => el.classList.add('is-in'));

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

  // hero cross-fade (paused when tab hidden or reduced motion)
  const slides = $$('.hero__slide');
  if (slides.length) {
    let i = 0, timer;
    slides[0].classList.add('is-active');
    const next = () => {
      slides[i].classList.remove('is-active');
      i = (i + 1) % slides.length;
      slides[i].classList.add('is-active');
    };
    const start = () => { if (!reduce && slides.length > 1 && !timer) timer = setInterval(next, 7000); };
    const stop = () => { clearInterval(timer); timer = null; };
    start();
    document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
  }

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
