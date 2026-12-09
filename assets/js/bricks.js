(function () {
  if (!Element.prototype.animate || !('IntersectionObserver' in window)) return;
  const root = document.documentElement;
  const calm = () => root.classList.contains('calm');
  const rnd = (a, b) => a + Math.random() * (b - a);
  const EASE = 'cubic-bezier(.2,.8,.25,1)';
  const COLORS = ['#2b312d', '#35403a', '#1f4d2b', '#3d4a41', '#27572f'];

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

  // one <i> per brick; each flies in from fly(r, c) and settles with a small thump
  function make(host, w, h, g, paint, fly) {
    const frag = document.createDocumentFragment(), anims = [];
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
      const x = c * g.bw + (r % 2 ? -g.bw / 2 : 0), y = r * g.bh;
      if (x + g.bw <= 0 || x >= w) continue;
      const t = document.createElement('i');
      t.style.cssText = `left:${x + 1}px;top:${y + 1}px;width:${g.bw - 2}px;height:${g.bh - 2}px;` + paint(x + 1, y + 1);
      frag.append(t);
      const f = fly(r, c, g);
      anims.push(t.animate([
        { transform: `translate(${f.x}px,${f.y}px) rotate(${f.rot}deg)`, opacity: 0, easing: EASE },
        { transform: 'none', opacity: 1, offset: .75, easing: 'ease-out' },
        { transform: 'scale(1.05)', opacity: 1, offset: .88, easing: 'ease-in-out' },
        { transform: 'none', opacity: 1 }
      ], { duration: f.dur, delay: f.delay, fill: 'both' }));
    }
    host.append(frag);
    return anims;
  }
  const finished = anims => Promise.all(anims.map(a => a.finished.catch(() => {})));

  // seal the mortar gaps, then hand over to the real thing
  function seal(anims, tilesHost, then) {
    anims.forEach(a => a.cancel());
    tilesHost.querySelectorAll('i').forEach(t => { t.style.transform = 'scale(1.045)'; });
    setTimeout(then, 190);
  }

  // photo: tiles are slices of the photo itself; alternate rows slot in from left and right
  function layPhoto(box) {
    const img = box.querySelector('img');
    const w = box.clientWidth, h = box.clientHeight;
    if (!img || w < 60 || h < 60) { box.classList.remove('bk-wait'); return; }
    const iw = +img.getAttribute('width') || img.naturalWidth || w, ih = +img.getAttribute('height') || img.naturalHeight || h;
    const s = Math.max(w / iw, h / ih), dw = iw * s, dh = ih * s, ox = (w - dw) / 2, oy = (h - dh) / 2;
    const url = (img.currentSrc || img.src).replace(/"/g, '%22');
    const g = grid(w, h, w > 700 ? 70 : 40, 44);
    const ov = document.createElement('div');
    ov.className = 'bk'; ov.setAttribute('aria-hidden', 'true');
    box.append(ov);
    const anims = make(ov, w, h, g,
      (x, y) => `background-image:url("${url}");background-size:${dw}px ${dh}px;background-position:${ox - x}px ${oy - y}px`,
      (r, c) => ({ x: (r % 2 ? 1 : -1) * (w * .7 + rnd(0, 90)), y: rnd(-24, 24), rot: rnd(-9, 9), dur: 720, delay: r * 75 + c * 24 + rnd(0, 60) }));
    finished(anims).then(() => seal(anims, ov, () => { box.classList.remove('bk-wait'); ov.remove(); }));
  }

  // block (award banner, panels): solid paver-coloured bricks that dissolve into the content
  function layBlock(el) {
    const w = el.offsetWidth, h = el.offsetHeight;
    if (w < 120 || h < 60) return;
    const g = grid(w, h, w > 700 ? 54 : 30, 56);
    const ov = document.createElement('div');
    ov.className = 'bk bk--block'; ov.setAttribute('aria-hidden', 'true');
    el.append(ov);
    const anims = make(ov, w, h, g,
      () => `background-color:${COLORS[Math.floor(rnd(0, COLORS.length))]}`,
      (r, c) => ({ x: (r % 2 ? 1 : -1) * (w * .6 + rnd(0, 80)), y: rnd(-30, 30), rot: rnd(-8, 8), dur: 650, delay: r * 85 + c * 26 + rnd(0, 60) }));
    finished(anims).then(() => {
      anims.forEach(a => a.cancel());
      ov.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 650, easing: 'ease', fill: 'forwards' }).finished.then(() => ov.remove());
    });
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
    hero.append(pav);
    const anims = make(pav, W, H, g,
      (x, y) => `background-image:url("${url}");background-size:${dw}px ${dh}px;background-position:${ox - x}px ${oy - y}px`,
      (r, c, gg) => ({
        x: dir * (W + rnd(0, 140)), y: rnd(-10, 10), rot: rnd(-5, 5), dur: 820,
        delay: r * 48 + (dir > 0 ? c : gg.cols - 1 - c) * 30 + rnd(0, 40)
      }));
    finished(anims).then(() => seal(anims, pav, () => {
      cur.classList.add('snap'); next.classList.add('snap');
      cur.classList.remove('is-active'); next.classList.add('is-active');
      pav.remove(); paving = false;
      requestAnimationFrame(() => requestAnimationFrame(() => { cur.classList.remove('snap'); next.classList.remove('snap'); }));
    }));
    return true;
  }
  window.Bricks = { pave };

  // scroll: only things below the first screen get bricks, so first load stays instant
  const vh = innerHeight, kinds = new Map();
  document.querySelectorAll('.card__media, .gallery a, .split__media').forEach(box => {
    if (!box.querySelector('img') || box.getBoundingClientRect().top < vh * .9) return;
    box.classList.add('bk-wait'); kinds.set(box, layPhoto);
  });
  document.querySelectorAll('.award, .panel').forEach(el => {
    if (el.getBoundingClientRect().top >= vh * .9) kinds.set(el, layBlock);
  });
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    try {
      if (calm()) { e.target.classList.remove('bk-wait'); return; }
      kinds.get(e.target)(e.target);
    } catch (err) { e.target.classList.remove('bk-wait'); }
  }), { threshold: .25, rootMargin: '0px 0px -8% 0px' });
  kinds.forEach((_, el) => io.observe(el));
})();
