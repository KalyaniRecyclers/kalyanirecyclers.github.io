(function () {
  if (!Element.prototype.animate || !('IntersectionObserver' in window)) return;
  const root = document.documentElement;
  const calm = () => root.classList.contains('calm');
  const rnd = (a, b) => a + Math.random() * (b - a);
  const EASE = 'cubic-bezier(.2,.8,.25,1)';
  const wide = innerWidth > 700;

  // running-bond grid: every other row is shifted by half a brick
  function grid(w, h, cap, minB) {
    let bw = Math.max(minB, w / (w > 700 ? 9 : 4)), bh = bw * .46, cols, rows;
    for (;;) {
      cols = Math.ceil(w / bw) + 1; rows = Math.ceil(h / bh);
      if (cols * rows <= cap) break;
      bw *= 1.15; bh = bw * .46;
    }
    return { bw, bh, cols, rows };
  }

  // one <div> per brick; fill(tile, x, y) puts a slice of the real thing in it; each brick flies in and settles
  function make(host, w, h, g, fill, fly) {
    const frag = document.createDocumentFragment(), anims = [];
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
      const x = c * g.bw + (r % 2 ? -g.bw / 2 : 0), y = r * g.bh;
      if (x + g.bw <= 0 || x >= w) continue;
      const t = document.createElement('div');
      t.style.cssText = `position:absolute;overflow:hidden;left:${x + 1}px;top:${y + 1}px;width:${g.bw - 2}px;height:${g.bh - 2}px`;
      fill(t, x + 1, y + 1);
      frag.append(t);
      const f = fly(r, c, g);
      anims.push(t.animate([
        { transform: `translate(${f.x}px,${f.y}px) rotate(${f.rot}deg)`, opacity: 0, easing: EASE },
        { transform: 'none', opacity: 1, offset: .75, easing: 'ease-out' },
        { transform: 'scale(1.04)', opacity: 1, offset: .88, easing: 'ease-in-out' },
        { transform: 'none', opacity: 1 }
      ], { duration: f.dur, delay: f.delay, fill: 'both' }));
    }
    host.append(frag);
    return anims;
  }
  const finished = anims => Promise.all(anims.map(a => a.finished.catch(() => {})));
  // the finished wall is identical to the real element underneath, so a short crossfade hides the mortar gaps
  const fadeOut = ov => ov.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'ease', fill: 'forwards' })
    .finished.catch(() => {}).then(() => ov.remove());
  const fromSide = (r, w, spread) => (r % 2 ? 1 : -1) * (w * .65 + rnd(0, spread));

  // photo: each brick is a slice of the photo itself
  function layPhoto(box) {
    const img = box.querySelector('img');
    const w = box.clientWidth, h = box.clientHeight;
    if (!img || w < 60 || h < 60) { box.classList.remove('bk-wait'); return; }
    const iw = +img.getAttribute('width') || img.naturalWidth || w, ih = +img.getAttribute('height') || img.naturalHeight || h;
    const s = Math.max(w / iw, h / ih), dw = iw * s, dh = ih * s, ox = (w - dw) / 2, oy = (h - dh) / 2;
    const url = (img.currentSrc || img.src).replace(/"/g, '%22');
    const g = grid(w, h, wide ? 70 : 40, 44);
    const ov = document.createElement('div');
    ov.className = 'bk'; ov.setAttribute('aria-hidden', 'true');
    ov.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:4;border-radius:inherit';
    box.append(ov);
    const anims = make(ov, w, h, g,
      (t, x, y) => { t.style.cssText += `;background-image:url("${url}");background-size:${dw}px ${dh}px;background-position:${ox - x}px ${oy - y}px`; },
      (r, c) => ({ x: fromSide(r, w, 90), y: rnd(-24, 24), rot: rnd(-9, 9), dur: 720, delay: r * 75 + c * 24 + rnd(0, 60) }));
    finished(anims).then(() => { box.classList.remove('bk-wait'); fadeOut(ov); });
  }

  // block (card, panel, banner, heading, text): each brick is a clipped copy of the real rendered block
  function layBlock(el) {
    const w = el.offsetWidth, h = el.offsetHeight;
    if (w < 120 || h < 40 || el.querySelector('form')) { el.classList.remove('bk-wait'); return; }
    const proto = el.cloneNode(true);
    proto.classList.remove('bk-wait'); proto.classList.add('bk-clone');
    proto.setAttribute('inert', '');
    [proto, ...proto.querySelectorAll('[data-reveal],[id]')].forEach(n => { n.removeAttribute('data-reveal'); n.removeAttribute('id'); });
    proto.querySelectorAll('img').forEach(i => { i.loading = 'eager'; });
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    let face = '#fff';
    for (let n = el; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { face = c; break; }
    }
    const g = grid(w, h, wide ? 44 : 24, 56);
    const ov = document.createElement('div');
    ov.className = 'bk'; ov.setAttribute('aria-hidden', 'true');
    ov.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:4;border-radius:inherit';
    el.append(ov);
    const anims = make(ov, w, h, g,
      (t, x, y) => {
        t.style.backgroundColor = face;
        const c = proto.cloneNode(true);
        c.style.cssText += `;position:absolute;left:${-x}px;top:${-y}px;width:${w}px;height:${h}px;margin:0`;
        t.append(c);
      },
      (r, c) => ({ x: fromSide(r, w, 80), y: rnd(-30, 30), rot: rnd(-8, 8), dur: 680, delay: r * 80 + c * 26 + rnd(0, 60) }));
    finished(anims).then(() => { el.classList.remove('bk-wait'); fadeOut(ov); });
  }

  // hero: the next photo is paved in from the side, row by row, then swapped in seamlessly
  let paving = false;
  function pave(hero, cur, next, dir) {
    if (paving || calm()) return false;
    const img = next.querySelector('img');
    if (!img || !img.complete || !img.naturalWidth) return false;
    paving = true;
    const W = hero.clientWidth, H = hero.clientHeight;
    const iw = +img.getAttribute('width') || img.naturalWidth, ih = +img.getAttribute('height') || img.naturalHeight;
    const boxH = H * 1.16, shift = parseFloat((img.style.translate || '0 0').split(' ')[1]) || 0;
    const s = Math.max(W / iw, boxH / ih), dw = iw * s, dh = ih * s;
    const ox = (W - dw) / 2, oy = (boxH - dh) / 2 - H * .08 + shift;
    const url = (img.currentSrc || img.src).replace(/"/g, '%22');
    const g = grid(W, H, W > 700 ? 170 : 90, W > 700 ? 88 : 56);
    const pav = document.createElement('div');
    pav.className = 'paver'; pav.setAttribute('aria-hidden', 'true');
    pav.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none';
    hero.append(pav);
    const anims = make(pav, W, H, g,
      (t, x, y) => { t.style.cssText += `;background-image:url("${url}");background-size:${dw}px ${dh}px;background-position:${ox - x}px ${oy - y}px`; },
      (r, c, gg) => ({
        x: dir * (W + rnd(0, 140)), y: rnd(-10, 10), rot: rnd(-5, 5), dur: 820,
        delay: r * 48 + (dir > 0 ? c : gg.cols - 1 - c) * 30 + rnd(0, 40)
      }));
    finished(anims).then(() => {
      cur.classList.add('snap'); next.classList.add('snap');
      cur.classList.remove('is-active'); next.classList.add('is-active');
      fadeOut(pav).then(() => { paving = false; });
      requestAnimationFrame(() => requestAnimationFrame(() => { cur.classList.remove('snap'); next.classList.remove('snap'); }));
    });
    return true;
  }
  window.Bricks = { pave };

  // scroll: only things below the first screen are laid brick by brick, so the first load stays instant.
  // They are hidden (not faded) until the wall is complete, so the real content never shows before the effect.
  const vh = innerHeight, kinds = new Map(), cands = [];
  document.querySelectorAll('.gallery a, .split__media').forEach(b => b.querySelector('img') && cands.push([b, layPhoto]));
  document.querySelectorAll('.card, .panel, .award, .section-head, .split > div:not(.split__media)').forEach(el => cands.push([el, layBlock]));
  // read every position first, then write, so the browser lays the page out once instead of once per element
  const tops = cands.map(([el]) => el.getBoundingClientRect().top);
  cands.forEach(([el, fn], i) => {
    if (tops[i] < vh * .9) return;
    el.classList.add('bk-wait', 'is-in');
    kinds.set(el, fn);
  });
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    try {
      if (calm()) { e.target.classList.remove('bk-wait'); return; }
      kinds.get(e.target)(e.target);
    } catch (err) { e.target.classList.remove('bk-wait'); }
  }), { threshold: .2, rootMargin: '0px 0px -8% 0px' });
  kinds.forEach((_, el) => io.observe(el));
})();
