// Interlock solver for freehand bricks. Pure (no DOM), runs in a Web Worker or Node. Units: mm.
// solve(outline) -> { cells:[{name, kind, density, a, b, bricks}], message, ms }
// A cell has the same shape layout() returns: bricks (rings, joint-free) repeated on lattice vectors a and b.
// Method: a lattice is valid when copies at i*a + j*b never overlap and area/|det| >= MIN_DENSITY.
// Candidate vectors are vertex-to-vertex slides (touching copies). Two-brick motifs (P plus P turned 180, mirrored
// or turned 90 and glued edge to edge) are merged into one polygon and sent through the same lattice search.
import pc from '../vendor/polygon-clipping.esm.js';
import { area, bbox, translate, selfIntersects, ringArea } from './geom.js';

export const MAX_VERTS = 24;
const OVTOL = 2e-4;       // overlap allowed, as a fraction of the brick area (float noise)
const MIN_DENSITY = 0.98; // brick area / cell area: the rest is gap
const now = () => performance.now();

const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

/** drop a repeated closing point and collinear vertices */
function clean(r) {
  r = r.slice();
  if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
  return r.filter((p, i) => {
    const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length];
    const u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]];
    return Math.abs(cross(u, v)) > 1e-9 * Math.hypot(...u) * Math.hypot(...v);
  });
}

/** overlap area of two rings (0 when the boxes do not meet) */
function ov(p, q) {
  const a = bbox(p), b = bbox(q);
  if (a.x1 <= b.x0 + 1e-6 || b.x1 <= a.x0 + 1e-6 || a.y1 <= b.y0 + 1e-6 || b.y1 <= a.y0 + 1e-6) return 0;
  try { return pc.intersection([p], [q]).reduce((s, x) => s + area(x[0]) - x.slice(1).reduce((t, h) => t + area(h), 0), 0); }
  catch { return Infinity; }
}

/** shortest basis of the lattice (Gauss), signs normalised */
function reduce(a, b) {
  for (let k = 0; k < 50; k++) {
    if (dot(a, a) > dot(b, b)) [a, b] = [b, a];
    const m = Math.round(dot(a, b) / dot(a, a));
    if (!m) break;
    b = [b[0] - m * a[0], b[1] - m * a[1]];
  }
  if (a[0] < -1e-9 || (Math.abs(a[0]) <= 1e-9 && a[1] < 0)) a = [-a[0], -a[1]];
  if (cross(a, b) < 0) b = [-b[0], -b[1]];
  return [a, b];
}

/** basis-independent id of a lattice: its short vectors, sign-normalised and sorted */
function latticeKey(a, b) {
  const L = Math.hypot(...b) * 1.2, out = [];
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    let v = [i * a[0] + j * b[0], i * a[1] + j * b[1]];
    if (Math.hypot(...v) < 1e-6 || Math.hypot(...v) > L) continue;
    if (v[0] < -1e-6 || (Math.abs(v[0]) <= 1e-6 && v[1] < 0)) v = [-v[0], -v[1]];
    out.push(Math.round(v[0]) + ',' + Math.round(v[1]));
  }
  return [...new Set(out)].sort().join(';');
}

/** translation lattices of one polygon ring: [{a, b, density}] best first */
export function lattices(P, deadline = Infinity, limit = 6) {
  P = clean(P);
  const A = area(P), tol = OVTOL * A, C = [], seen = new Set();
  for (const p of P) for (const q of P) {
    let t = [p[0] - q[0], p[1] - q[1]];
    if (Math.hypot(...t) < 1e-6) continue;
    if (t[0] < -1e-6 || (Math.abs(t[0]) <= 1e-6 && t[1] < 0)) t = [-t[0], -t[1]];
    const k = Math.round(t[0] * 100) + ',' + Math.round(t[1] * 100);
    if (seen.has(k)) continue;
    seen.add(k);
    if (ov(P, translate(P, t[0], t[1])) <= tol) C.push(t);
  }
  const out = [], keys = new Set();
  for (let i = 0; i < C.length; i++) for (let j = i + 1; j < C.length; j++) {
    if (now() > deadline) return rank(out, limit);
    const det = Math.abs(cross(C[i], C[j]));
    if (det < A * (1 - 5 * OVTOL) || det > A / MIN_DENSITY) continue;
    const [a, b] = reduce(C[i], C[j]);
    const key = latticeKey(a, b);
    if (keys.has(key)) continue;
    let ok = true;
    for (let u = -3; u <= 3 && ok; u++) for (let v = -3; v <= 3 && ok; v++) {
      if (!u && !v) continue;
      if (ov(P, translate(P, u * a[0] + v * b[0], u * a[1] + v * b[1])) > tol) ok = false;
    }
    keys.add(key);
    if (ok) out.push({ a, b, density: A / Math.abs(cross(a, b)) });
  }
  return rank(out, limit);
}
const rank = (l, n) => l.sort((p, q) => q.density - p.density || (Math.hypot(...p.a) + Math.hypot(...p.b)) - (Math.hypot(...q.a) + Math.hypot(...q.b))).slice(0, n);

const centroid = r => {
  let A = 0, x = 0, y = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length], c = cross(p, q); A += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; }
  return [x / (3 * A), y / (3 * A)];
};

/** id of a tiling that ignores where the cell starts, so the same pattern found twice is listed once */
function tilingKey(l, bricks, labels) {
  const [a, b] = reduce(l.a, l.b), d = cross(a, b), cs = bricks.map(centroid);
  const frac = v => { const f = x => (Math.round((x - Math.floor(x)) * 100) % 100); return f(cross(v, b) / d) + ':' + f(cross(a, v) / d); };
  const keys = cs.map((c0, i) => cs.map((c, j) => labels[j] + frac([c[0] - c0[0], c[1] - c0[1]])).sort().join('|'));
  return latticeKey(a, b) + '#' + keys.sort()[0];
}

const TURNS = [
  ['turned 180', ([x, y]) => [-x, -y]],
  ['mirrored', ([x, y]) => [-x, y]],
  ['mirrored up', ([x, y]) => [x, -y]],
  ['turned 90', ([x, y]) => [-y, x]],
];

/**
 * Interlock options for a freehand brick outline.
 * Returns { cells, message, ms }. cells may be empty: then message says why.
 */
export function solve(outline, { budget = 2000, maxCells = 6 } = {}) {
  const t0 = now(), deadline = t0 + budget, fin = (cells, message) => ({ cells, message, ms: now() - t0 });
  const P = clean(outline);
  if (outline.length > MAX_VERTS) return fin([], `Too many corners (${outline.length}); keep it to ${MAX_VERTS} or fewer.`);
  if (P.length < 3 || area(P) < 1) return fin([], 'The shape is too small.');
  if (selfIntersects(P)) return fin([], 'The outline crosses itself.');
  const b0 = bbox(P), shift = r => translate(r, -b0.x0, -b0.y0), base = shift(P), cells = [], seenTiling = new Set();
  const add = (kind, name, l, bricks, labels) => {
    const k = tilingKey(l, bricks, labels);
    if (seenTiling.has(k)) return;
    seenTiling.add(k);
    cells.push({ kind, name, density: +l.density.toFixed(3), a: l.a, b: l.b, bricks });
  };
  lattices(P, deadline, 3).forEach(l => add('shift', 'Interlock ' + 'ABCDEF'[cells.length], l, [base], ['p']));
  // two-brick motifs: only worth the time when no plain lattice was found, or to offer more choices
  const seenQ = new Set();
  for (const [label, T] of TURNS) {
    if (cells.length >= maxCells || now() > deadline) break;
    const Q0 = P.map(T);
    for (const q of Q0) for (const p of P) {
      if (cells.length >= maxCells || now() > deadline) break;
      const d = [p[0] - q[0], p[1] - q[1]], k = label + Math.round(d[0]) + ',' + Math.round(d[1]);
      if (seenQ.has(k)) continue;
      seenQ.add(k);
      const Q = translate(Q0, d[0], d[1]);
      if (ov(P, Q) > OVTOL * area(P)) continue;
      let U; try { U = pc.union([P], [Q]); } catch { continue; }
      if (U.length !== 1 || U[0].length !== 1 || Math.abs(area(U[0][0]) - 2 * area(P)) > 4 * OVTOL * area(P)) continue; // must glue along an edge
      const best = lattices(U[0][0], deadline, 1)[0];
      if (best) add('motif', `Interlock ${'ABCDEF'[cells.length]} (${label})`, best, [base, shift(Q)], ['p', label]);
    }
  }
  return fin(cells, cells.length ? '' : 'This shape cannot interlock with itself as drawn.');
}

// ---------------------------------------------------------------------------------------------------------------
// repair(): "Make it interlock". For a freehand outline that has no tiling, search for a NEARBY outline that has one.
// Method: a polygon whose boundary reads A B C A' B' C' (A' = chain A reversed and negated) always tiles by translation
// (Beauquier-Nivat), whatever the chains are. So the search space is the first half of the boundary only: k edge vectors;
// the other half follows and the shape is closed and tiling BY CONSTRUCTION. Seeded annealing moves those vectors to
// minimise the area that differs from the user's shape while area and bounding size stay within 10%. Result is re-checked
// with solve(). The user's own outline is never touched: the caller shows the result and the visitor accepts or cancels.
// ---------------------------------------------------------------------------------------------------------------
const TOL = 0.1;          // area, width and height may move by this fraction
const mpArea = mp => mp.reduce((s, p) => s + area(p[0]) - p.slice(1).reduce((t, h) => t + area(h), 0), 0);

function rng(seed) { // mulberry32, same as mix.js
  let a = seed | 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** closed ring from k edge vectors split into chains of a, b and the rest: A B C A' B' C' */
function pseudoHexagon(e, a, b) {
  const hat = c => c.map(v => [-v[0] || 0, -v[1] || 0]).reverse();
  const A = e.slice(0, a), B = e.slice(a, a + b), C = e.slice(a + b);
  let x = 0, y = 0;
  const r = [];
  for (const v of [...A, ...B, ...C, ...hat(A), ...hat(B), ...hat(C)]) { r.push([x, y]); x += v[0]; y += v[1]; }
  return clean(r);
}

/** how far a candidate is from the original: { c: cost, dev: worst relative change of area / width / height, ring } */
function measure(Q, ref) {
  if (Q.length < 3 || Q.length > MAX_VERTS || selfIntersects(Q)) return null;
  const aq = area(Q);
  if (aq < 1) return null;
  const [cx, cy] = centroid(Q), R = translate(Q, ref.c[0] - cx, ref.c[1] - cy), b = bbox(R);
  const dev = Math.max(Math.abs(aq / ref.A - 1), Math.abs(b.w / ref.b.w - 1), Math.abs(b.h / ref.b.h - 1));
  let c = dev; // cheap stage: just the size change
  if (ref.exact) { try { c = mpArea(pc.xor([ref.P], [R])) / ref.A + 5 * Math.max(0, dev - 0.05); } catch { return null; } }
  return { c, dev, ring: R, raw: Q };
}

/**
 * repair(outline, {budget, seed, grid, maxSize, skipCheck}) -> { ok, changed, outline, message, ms }
 * ok + !changed: the shape already interlocks. ok + changed: `outline` is the nearby shape that does (anticlockwise, whole
 * numbers of `grid` mm, placed over the old shape's box and kept inside 0..maxSize). !ok: nothing found, message says why.
 * Same outline + seed = same answer (the search is counted in steps; `budget` ms is only a safety stop).
 */
export function repair(outline, { budget = 2000, seed = 1, grid = 1, maxSize = Infinity, skipCheck = false } = {}) {
  const t0 = now(), deadline = t0 + budget, fin = (ok, changed, out, message = '') => ({ ok, changed, outline: out, message, ms: now() - t0 });
  const P0 = clean(outline);
  if (outline.length > MAX_VERTS) return fin(false, false, outline, `Too many corners (${outline.length}); keep it to ${MAX_VERTS} or fewer.`);
  if (P0.length < 3 || area(P0) < 1) return fin(false, false, outline, 'The shape is too small.');
  if (selfIntersects(P0)) return fin(false, false, outline, 'The outline crosses itself.');
  if (!skipCheck && solve(outline, { budget: Math.max(300, budget / 4) }).cells.length) return fin(true, false, outline);

  const P = ringArea(P0) < 0 ? P0.slice().reverse() : P0, n = P.length, A = area(P), b0 = bbox(P);
  const ref = { P, A, b: b0, c: centroid(P), exact: false }, G = v => Math.round(v / grid) * grid;
  const E = P.map((p, i) => { const q = P[(i + 1) % n]; return [G(q[0] - p[0]), G(q[1] - p[1])]; });
  const rnd = rng(seed), fits = m => m && m.dev <= TOL && bbox(m.ring).w <= maxSize + 1e-6 && bbox(m.ring).h <= maxSize + 1e-6;

  // 1. start points: every chunk of k consecutive edges, every split into chains; keep the closest few by size alone
  const starts = [];
  for (const k of new Set([Math.floor(n / 2), Math.ceil(n / 2), Math.ceil(n / 2) + 1])) {
    if (k < 2 || k > MAX_VERTS / 2) continue;
    for (let s = 0; s < n; s++) {
      const e = Array.from({ length: k }, (_, i) => E[(s + i) % n]);
      for (let a = 1; a < k; a++) for (let b = 1; a + b <= k; b++) {
        const m = measure(pseudoHexagon(e, a, b), ref);
        if (m) starts.push({ e, a, b, c: m.c });
      }
    }
  }
  starts.sort((p, q) => p.c - q.c);
  ref.exact = true;

  // 2. anneal each of the best starts: nudge one edge vector at a time, the other half follows
  const found = [], size = Math.max(b0.w, b0.h), STEPS = 140;
  for (const st of starts.slice(0, 8)) {
    if (now() > deadline) break;
    let e = st.e, cur = measure(pseudoHexagon(e, st.a, st.b), ref), best = fits(cur) ? { c: cur.c, e } : null;
    for (let it = 0; it < STEPS && cur && now() < deadline; it++) {
      const f = it / STEPS, sig = Math.max(grid, size * 0.08 * (1 - f)), T = 0.04 * (1 - f) + 1e-3, i = Math.floor(rnd() * e.length);
      const e2 = e.map(v => v.slice());
      e2[i] = [G(e2[i][0] + (rnd() - .5) * 2 * sig), G(e2[i][1] + (rnd() - .5) * 2 * sig)];
      const m = measure(pseudoHexagon(e2, st.a, st.b), ref);
      if (!m) continue;
      if (m.c <= cur.c || rnd() < Math.exp((cur.c - m.c) / T)) { e = e2; cur = m; if (fits(m) && (!best || m.c < best.c)) best = { c: m.c, e }; }
    }
    if (best) found.push({ ...best, a: st.a, b: st.b });
  }

  // 3. best first; accept the first one that solve() really finds a tiling for
  found.sort((p, q) => p.c - q.c);
  for (const f of found) {
    if (now() > deadline + 500) break;
    const Q = pseudoHexagon(f.e, f.a, f.b), b = bbox(Q), cx = b0.x0 + b0.w / 2, cy = b0.y0 + b0.h / 2;   // Q is whole grid steps from (0,0): shifting by grid steps keeps it exact
    let x = G(cx - b.w / 2), y = G(cy - b.h / 2);
    if (Number.isFinite(maxSize)) { x = Math.max(0, Math.min(x, maxSize - b.w)); y = Math.max(0, Math.min(y, maxSize - b.h)); }
    const out = translate(Q, x - b.x0, y - b.y0);
    if (solve(out, { budget: Math.max(800, budget / 2) }).cells.length) return fin(true, true, out);   // scales with repair's budget, so a long budget gives a clock-proof answer
  }
  return fin(false, false, outline, 'No nearby shape that interlocks was found. Try a simpler outline, or keep your shape as it is.');
}
