// Pure geometry + brick fill engine for the quote designer. Units: millimetres. No DOM, so Node can test it.
import pc from '../vendor/polygon-clipping.esm.js';

export const MIN_PIECE = 0.05;      // a cut piece smaller than 5% of a brick is dropped (offcut)
export const MAX_BRICKS = 60000;    // refuse to lay more than this in the browser

export const ringArea = r => { let s = 0; for (let i = 0; i < r.length; i++) { const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length]; s += x1 * y2 - x2 * y1; } return s / 2; };
export const area = r => Math.abs(ringArea(r));
export const perimeter = r => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);
export function bbox(r) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of r) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}
export function inRing(p, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
export const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
export const translate = (r, dx, dy) => r.map(([x, y]) => [x + dx, y + dy]);
export function rotate(r, ang, cx, cy) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return r.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
}
export function normalize(r) { const b = bbox(r); return translate(r, -b.x0, -b.y0); }
export function isRect(r) { if (r.length !== 4) return false; const b = bbox(r); return Math.abs(area(r) - b.w * b.h) < 1e-6 * b.w * b.h; }
export const centroid = r => { const b = bbox(r); return [b.x0 + b.w / 2, b.y0 + b.h / 2]; };
/** area of a polygon with holes */
export const polyArea = (outline, holes = []) => area(outline) - holes.reduce((s, h) => s + area(h), 0);

export function hexRing(w) { // pointy-top hexagon, flat-to-flat width w
  const R = w / Math.sqrt(3);
  return normalize(Array.from({ length: 6 }, (_, k) => { const a = Math.PI / 2 + k * Math.PI / 3; return [R * Math.cos(a), R * Math.sin(a)]; }));
}
const IPAVER = [[0, 0], [50, 0], [50, 20], [150, 20], [150, 0], [200, 0], [200, 100], [150, 100], [150, 80], [50, 80], [50, 100], [0, 100]];

/** Brick presets. `lattice` is how the shape interlocks with itself (vectors a and b, before the joint gap). */
export const PRESET_TYPES = [
  { id: 'paver', name: 'Paver 200 x 100', preset: true, standard: true, outline: rect(0, 0, 200, 100), height: 60, color: '#b4553d' },
  { id: 'square', name: 'Square 200 x 200', preset: true, outline: rect(0, 0, 200, 200), height: 60, color: '#6b7f8c' },
  { id: 'hex', name: 'Hexagon 200', preset: true, outline: hexRing(200), height: 60, color: '#3f7d4a',
    lattice: { a: [200, 0], b: [100, 1.5 * 200 / Math.sqrt(3)], uniform: true } },
  { id: 'ipaver', name: 'Interlocking I 200 x 100', preset: true, standard: true, outline: IPAVER, height: 60, color: '#c89b2c',
    lattice: { a: [200, 0], b: [100, 80] } },
];

/** The plain paver and the hourglass-shaped interlocking brick are standard stock products. Every other brick (square, hexagon and every shape a visitor designs) is made to order: it needs a new mould.
 *  Old saved drafts have no flag, so the id counts too; a flag set from the server (catalogue.js) wins over the id. */
export const isStandard = t => t.standard === true || (t.standard == null && (t.id === 'paver' || t.id === 'ipaver'));

/** Floor outlines by name, rounded to 10 mm. */
export function presetShape(name, w, h) {
  const R = v => Math.round(v / 10) * 10;
  const n = name === 'hexagon' ? 6 : 16;
  let pts;
  switch (name) {
    case 'L': pts = [[0, 0], [w, 0], [w, h * .4], [w * .4, h * .4], [w * .4, h], [0, h]]; break;
    case 'U': pts = [[0, 0], [w, 0], [w, h], [w * .7, h], [w * .7, h * .4], [w * .3, h * .4], [w * .3, h], [0, h]]; break;
    case 'hexagon': case 'circle':
      pts = Array.from({ length: n }, (_, k) => { const a = (name === 'hexagon' ? 0 : Math.PI / n) + k * 2 * Math.PI / n; return [w / 2 + w / 2 * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]; }); break;
    default: pts = rect(0, 0, w, h);
  }
  return pts.map(([x, y]) => [R(x), R(y)]);
}

/** One lattice cell: the unclipped brick rings at the cell origin, and the two vectors that repeat it. */
export function layout(type, fill) {
  const s = Math.max(0, +fill.spacing || 0), base = normalize(type.outline), bb = bbox(base), w = bb.w, h = bb.h;
  if (isRect(base)) {
    // Lay "fat" bricks (brick + joint) with no gap, then draw each brick inset by half the joint.
    const q = s / 2, R = (x, y, ww, hh) => rect(x + q, y + q, ww, hh);
    const L = Math.max(w, h), W = Math.min(w, h), FL = L + s, FW = W + s;
    let mode = fill.mode;
    if (mode === 'pattern') {
      if (fill.pattern === 'herringbone') return { a: [FW, FW], b: [FL, -FL], bricks: [R(0, 0, L, W), R(FL, FW - FL, W, L)] };
      if (fill.pattern === 'basketweave' && Math.abs(FL - 2 * FW) < 0.02 * FL) {
        return { a: [2 * FL, 0], b: [FL, FL], bricks: [R(0, 0, L, W), R(0, FW, L, W), R(FL, 0, W, L), R(FL + FW, 0, W, L)] };
      }
      mode = 'bond';
    }
    const fw = w + s, fh = h + s;
    // a rectangle has no interlock of its own, so "tessellate" lays it as running bond
    return { a: [fw, 0], b: mode === 'repeat' ? [0, fh] : [fw / 2, fh], bricks: [R(0, 0, w, h)] };
  }
  if (fill.mode === 'tessellate' && type.lattice) {
    const kx = (w + s) / w, ky = type.lattice.uniform ? kx : (h + s) / h, { a, b } = type.lattice;
    return { a: [a[0] * kx, a[1] * ky], b: [b[0] * kx, b[1] * ky], bricks: [base] };
  }
  if ((fill.mode === 'tessellate' || fill.mode === 'pattern') && type.cells?.length) {
    // a cell found by tiler.js; the joint spreads the bricks apart in proportion to their position in the cell
    const c = type.cells[Math.min(fill.cell | 0, type.cells.length - 1)], kx = (w + s) / w, ky = (h + s) / h;
    return { a: [c.a[0] * kx, c.a[1] * ky], b: [c.b[0] * kx, c.b[1] * ky],
      bricks: c.bricks.map(r => { const q = bbox(r); return translate(r, q.x0 * (kx - 1), q.y0 * (ky - 1)); }) };
  }
  // custom shapes without a solved cell lay on their bounding box
  return { a: [w + s, 0], b: fill.mode === 'bond' ? [(w + s) / 2, h + s] : [0, h + s], bricks: [base] };
}

/**
 * Lay bricks over a surface {outline, holes}. Returns
 *  { frame:{ang,cx,cy}, shapes:[ring], full:[{k,x,y}], cut:[{ring,holes}], counts:{full,cut}, tooMany }
 * A full brick k sits at translate(shapes[k], x, y) in the rotated frame; cut pieces are already in world coordinates.
 */
export function fillSurface(surface, type, fill) {
  // surface.ref (optional) is the outline whose box and centre anchor the lattice, so pieces of one region line up
  const ref = surface.ref || surface.outline, ang = (fill.angle || 0) * Math.PI / 180, [cx, cy] = centroid(ref);
  const outline = rotate(surface.outline, -ang, cx, cy), holes = (surface.holes || []).map(h => rotate(h, -ang, cx, cy));
  const cell = layout(type, fill), { a, b } = cell, bb = bbox(outline), rb = surface.ref ? bbox(rotate(ref, -ang, cx, cy)) : bb;
  const out = { frame: { ang, cx, cy }, shapes: cell.bricks, full: [], cut: [], counts: { full: 0, cut: 0 }, tooMany: false };
  const det = a[0] * b[1] - a[1] * b[0];
  if (outline.length < 3 || Math.abs(det) < 1e-6) return out;
  if (Math.abs(bb.w * bb.h / det) * cell.bricks.length > MAX_BRICKS) { out.tooMany = true; return out; }
  // lattice index range that can touch the surface (cell extent included)
  const ext = bbox(cell.bricks.flat()), ox = rb.x0, oy = rb.y0;
  const tx0 = bb.x0 - ext.x1 - ox, tx1 = bb.x1 - ext.x0 - ox, ty0 = bb.y0 - ext.y1 - oy, ty1 = bb.y1 - ext.y0 - oy;
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
  for (const [px, py] of [[tx0, ty0], [tx1, ty0], [tx0, ty1], [tx1, ty1]]) {
    const i = (px * b[1] - py * b[0]) / det, j = (a[0] * py - a[1] * px) / det;
    i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
  }
  i0 = Math.floor(i0) - 1; i1 = Math.ceil(i1) + 1; j0 = Math.floor(j0) - 1; j1 = Math.ceil(j1) + 1;
  // surface edges with boxes: a brick whose box misses every edge is wholly inside or wholly outside
  const edges = [];
  for (const r of [outline, ...holes]) for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    edges.push([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]);
  }
  const poly = [outline, ...holes], inside = p => inRing(p, outline) && !holes.some(h => inRing(p, h));
  const boxes = cell.bricks.map(bbox), areas = cell.bricks.map(area);
  const back = r => rotate(r, ang, cx, cy);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const tx = ox + i * a[0] + j * b[0], ty = oy + i * a[1] + j * b[1];
    for (let k = 0; k < cell.bricks.length; k++) {
      const cb = boxes[k], x0 = cb.x0 + tx, y0 = cb.y0 + ty, x1 = cb.x1 + tx, y1 = cb.y1 + ty;
      if (x1 < bb.x0 || x0 > bb.x1 || y1 < bb.y0 || y0 > bb.y1) continue;
      const ring = translate(cell.bricks[k], tx, ty);
      if (!edges.some(e => e[2] >= x0 && e[0] <= x1 && e[3] >= y0 && e[1] <= y1)) {
        if (inside(ring[0])) { out.full.push({ k, x: tx, y: ty, i, j }); out.counts.full++; }
        continue;
      }
      let res; try { res = pc.intersection(poly, [ring]); } catch { continue; }
      const A = areas[k], pieces = res.map(p => [p, area(p[0]) - p.slice(1).reduce((s, h) => s + area(h), 0)]);
      const total = pieces.reduce((s, q) => s + q[1], 0);
      if (pieces.length === 1 && Math.abs(total - A) < 0.002 * A) { out.full.push({ k, x: tx, y: ty, i, j }); out.counts.full++; continue; }
      for (const [p, pa] of pieces) if (pa >= MIN_PIECE * A) { out.cut.push({ ring: back(p[0]), holes: p.slice(1).map(back), k, i, j }); out.counts.cut++; }
    }
  }
  return out;
}

/** World-space ring of one full brick (tests, hit tests, interlock check). */
export function fullRing(res, f) {
  const { ang, cx, cy } = res.frame;
  return rotate(translate(res.shapes[f.k], f.x, f.y), ang, cx, cy);
}

/** true if any two non-neighbouring edges of the ring cross (such a shape cannot be laid) */
export function selfIntersects(r) {
  const n = r.length, o = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (j === i + 1 || (i === 0 && j === n - 1)) continue;
    const a = r[i], b = r[(i + 1) % n], c = r[j], d = r[(j + 1) % n];
    if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return true;
  }
  return false;
}
