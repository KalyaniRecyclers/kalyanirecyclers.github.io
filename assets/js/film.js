// Home page film: plays by itself once per browser session, muted; Skip / Replay. The last frame is a normal picture in the page,
// so reduced motion, data saver, a failed video or no JavaScript all simply show that picture and the headline.
// Loaded without defer, right after the video, so the picture never flashes up before the film starts.
(() => {
  const box = document.querySelector('.hero--film'), video = box.querySelector('video'), btn = box.querySelector('.film-btn');
  const get = (s, k) => { try { return s.getItem(k); } catch (e) { return null; } }, set = (s, k, v) => { try { s.setItem(k, v); } catch (e) {} };
  const films = video.dataset.films.split(' '), WORDS = 2.6;   // the headline comes in this many seconds before the end
  const calmNow = () => { const c = get(localStorage, 'calm'); return c === null ? matchMedia('(prefers-reduced-motion: reduce)').matches : c === '1'; };
  let seen = true, over = true;

  const state = playing => { box.classList.toggle('is-playing', playing); btn.textContent = playing ? 'Skip film' : 'Replay film'; };
  const end = () => { over = true; video.pause(); box.classList.remove('has-film'); state(false); };
  const sync = () => { if (over) return; if (seen && !document.hidden) video.play().catch(e => { if (e.name !== 'AbortError') end(); }); else video.pause(); };
  const play = () => {   // never the same rubbish twice running
    const left = films.filter(f => f !== get(localStorage, 'film')), f = left[Math.random() * left.length | 0] || films[0];
    set(localStorage, 'film', f); set(sessionStorage, 'film-seen', '1');
    over = false; video.src = f; box.classList.add('has-film'); state(true); sync();
  };
  video.addEventListener('timeupdate', () => { if (!over && video.duration && video.currentTime > video.duration - WORDS) state(false); });
  video.addEventListener('ended', end);
  video.addEventListener('error', () => { if (!over) end(); });
  btn.addEventListener('click', () => box.classList.contains('is-playing') ? end() : play());
  box.addEventListener('focusin', e => { if (e.target.closest('.hero__content') && box.classList.contains('is-playing')) end(); });
  document.addEventListener('visibilitychange', sync);
  document.addEventListener('calmchange', () => { if (calmNow()) end(); });
  if ('IntersectionObserver' in window) new IntersectionObserver(es => { seen = es[es.length - 1].isIntersecting; sync(); }).observe(box);

  btn.hidden = false;
  calmNow() || navigator.connection?.saveData || get(sessionStorage, 'film-seen') ? state(false) : play();
})();
