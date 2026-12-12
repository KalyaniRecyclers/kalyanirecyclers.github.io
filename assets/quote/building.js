// Wall and building mode core: derive walls from rooms, place every surface in 3D, exploded view. Pure (no DOM). Units: mm.
//
// Surface-local 2D coordinates (s, t) map into the world (X right, Y UP, Z toward the viewer). The plan has y UP like the
// floor editor, so plan (x, y) -> world (x, ., -y):
//   world = origin + s*u + t*v         place = { origin:[x,y,z], rotation:[u, v, n] }   (u, v, n unit vectors, u x v = n)
//   n is the OUTWARD (front) face; the slab of bricks extends from the place plane back along -n by the brick depth.
//   floor: (s,t) = plan (x,y), n up, top face at Y=0.   roof: same outline, top face at Y = wallHeight + thickness.
//   wall:  s runs along the wall (to the right when you look at it from the n side), t is height (up).
// Walls sit on the room edge line; the plane is moved out by thick/2 so the slab is centred on that line.
// `thick` (a number, or a function of a surface's fill) is the brick depth; the designer passes the depth of the surface's brick.
import pc from '../vendor/polygon-clipping.esm.js';
import { ringArea, polyArea, rect, bbox } from './geom.js';

export const TOL = 2;   // mm: points closer than this are the same point
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], dot = (a, b) => a[0] * b[0] + a[1] * b[1], len = a => Math.hypot(a[0], a[1]);
const R = v => Math.round(v);

export const defaultBuilding = () => ({ rooms: [], walls: [], wallHeight: 2400, roof: 'flat' });
export const roomId = (r, i) => r.id || 'r' + i;
/** add a room with a fresh id; returns the new building (does not mutate) */
export function addRoom(building, name, outline) {
  let n = building.rooms.length; const ids = new Set(building.rooms.map(roomId));
  while (ids.has('r' + n)) n++;
  return { ...building, rooms: [...building.rooms, { id: 'r' + n, name: name || 'Room ' + (building.rooms.length + 1), outline }] };
}

/**
 * Walls of a building. Room edges that lie on the same line are cut at every end point and the pieces covered by the
 * same rooms (and sides) are joined, so two rooms that share an edge (or only part of one) get ONE wall there.
 * Returns [{key, a, b, n, length, rooms:[id], refs:[string], free}] with n the plan unit normal (outward for a room-only wall).
 * building.walls [{a,b}] are free interior walls; their n is the right-hand side of a->b.
 */
export function deriveWalls(building) {
  const groups = [];   // lines: {d, nu, c, edges:[{p0,p1,side,room,ref}]}
  building.rooms.forEach((room, ri) => {
    const o = room.outline, id = roomId(room, ri), ccw = ringArea(o) > 0;
    for (let i = 0; i < o.length; i++) {
      const a = o[i], b = o[(i + 1) % o.length], l = len(sub(b, a));
      if (l < TOL) continue;
      let d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      const out = ccw ? [d[1], -d[0]] : [-d[1], d[0]];        // outward normal (CCW: interior is on the left)
      if (d[0] < -1e-9 || (Math.abs(d[0]) <= 1e-9 && d[1] < 0)) d = [-d[0], -d[1]];   // canonical direction
      const nu = [-d[1], d[0]], c = dot(a, nu);
      let g = groups.find(g => Math.abs(g.d[0] * d[1] - g.d[1] * d[0]) < 1e-4 && Math.abs(g.c - c) < TOL);
      if (!g) groups.push(g = { d, nu, c, edges: [] });
      const p = dot(a, g.d), q = dot(b, g.d);
      g.edges.push({ p0: Math.min(p, q), p1: Math.max(p, q), side: Math.sign(dot(out, g.nu)), room: id, ref: `${id}/${i}/${o.length}` });
    }
  });
  const walls = [];
  for (const g of groups) {
    const pts = [...new Set(g.edges.flatMap(e => [e.p0, e.p1]))].sort((x, y) => x - y).reduce((m, v) => (m.length && v - m[m.length - 1] < TOL ? m : [...m, v]), []);
    let prev = null;
    for (let k = 0; k + 1 < pts.length; k++) {
      const u = pts[k], w = pts[k + 1], cov = g.edges.filter(e => e.p0 <= u + TOL && e.p1 >= w - TOL);
      if (!cov.length) { prev = null; continue; }
      const sig = [...new Set(cov.map(e => e.room + ':' + e.side))].sort().join('|');
      if (prev && prev.sig === sig) { prev.p1 = w; cov.forEach(e => prev.refs.add(e.ref)); continue; }
      walls.push(prev = { g, sig, p0: u, p1: w, cov, refs: new Set(cov.map(e => e.ref)) });
    }
  }
  const out = walls.map(w => {
    const { d, nu, c } = w.g, at = p => [c * nu[0] + p * d[0], c * nu[1] + p * d[1]];
    const sides = new Set(w.cov.map(e => e.side)), side = sides.size === 2 ? 1 : [...sides][0];
    return mk(at(w.p0), at(w.p1), [nu[0] * side, nu[1] * side], [...new Set(w.cov.map(e => e.room))], [...w.refs], false);
  });
  (building.walls || []).forEach((f, i) => {
    const l = len(sub(f.b, f.a));
    if (l >= TOL) out.push(mk(f.a, f.b, [(f.b[1] - f.a[1]) / l, -(f.b[0] - f.a[0]) / l], [], ['free/' + i], true));
  });
  return out;
}
function mk(a, b, n, rooms, refs, free) {
  a = a.map(R); b = b.map(R);
  const [p, q] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  return { key: `${p}-${q}`, a, b, n, length: len(sub(b, a)), rooms, refs, free };
}

/** 3D placement of a floor or roof of the given height (top face Y) */
export const flatPlace = y => ({ origin: [0, y, 0], rotation: [[1, 0, 0], [0, 0, -1], [0, 1, 0]] });
/** 3D placement of a wall on the plan segment a->b, front face toward plan normal n (unit) */
export function wallPlace(a, b, n, thick = 0) {
  const w = [n[0], 0, -n[1]], u = [w[2], 0, -w[0]], e0 = dot(sub(b, a), [u[0], -u[2]]) > 0 ? a : b;   // s = 0 end
  return { origin: [e0[0] + n[0] * thick / 2, 0, -(e0[1] + n[1] * thick / 2)], rotation: [u, [0, 1, 0], w] };
}
/** a lone wall standing at the origin, viewed from +Z (wall mode) */
export const standingPlace = () => ({ origin: [0, 0, 0], rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] });
export const toWorld = (place, [s, t]) => place.origin.map((o, i) => o + s * place.rotation[0][i] + t * place.rotation[1][i]);

/** A wall surface for a lone wall (wall mode) or one derived wall. Local t is height (up). */
export const wallOutline = (length, height) => rect(0, 0, Math.round(length), Math.round(height));

/** Door and window holes. s = distance from the wall start (mm). Clamped to the wall. */
export const OPENINGS = { door: { w: 900, h: 2100, sill: 0 }, window: { w: 1200, h: 1200, sill: 900 } };
export function openingRing(kind, s, wallLen, wallH, size = {}) {
  const o = { ...OPENINGS[kind], ...size }, w = Math.min(o.w, wallLen), h = Math.min(o.h, wallH - o.sill);
  const x = Math.max(0, Math.min(wallLen - w, s));
  return h > 0 ? rect(R(x), R(o.sill), R(w), R(h)) : null;
}
/** holes clipped to the outline and merged where they overlap; drops slivers */
export function fitHoles(outline, holes) {
  if (!holes || !holes.length) return [];
  try {
    return pc.union(...holes.map(h => [h])).flatMap(p => pc.intersection([outline], [p[0]]).map(q => q[0].slice(0, -1)))
      .map(r => r.map(([x, y]) => [R(x), R(y)])).filter(r => polyArea(r) > 100);
  } catch { return holes; }
}

/**
 * All surfaces of a building design. design = {building, surfaces (previous ones, for the user's edits)}.
 * Keeps name, fill, manual, other fields and (clipped) holes of a surface that still exists: matched by id, then for
 * walls by the room edge it came from (so dragging a corner keeps the doors). New ones get opts.fill.
 * Order: floors, walls, roofs. ponytail: a wall whose both ends move AND whose room gets a new vertex loses its edits.
 */
export function buildSurfaces(design, opts = {}) {
  const b = design.building, H = b.wallHeight, old = design.surfaces || [];
  const thickOf = fill => (typeof opts.thick === 'function' ? opts.thick(fill) : opts.thick || 60);
  const byId = new Map(old.map(s => [s.id, s])), used = new Set(), fresh = kind => structuredClone(typeof opts.fill === 'function' ? opts.fill(kind) : opts.fill || {});
  const pick = (id, refs = []) => {
    let s = byId.get(id);
    if (!s || used.has(s)) s = old.find(o => !used.has(o) && o.kind === 'wall' && (o.refs || []).some(r => refs.includes(r)));
    if (s) used.add(s);
    return s;
  };
  // holes are only re-fitted when the outline changed, so dragging a corner of a door does not reshuffle its points
  const take = (s, rest) => { const o = { ...s, ...rest }; o.holes = JSON.stringify(s.outline) === JSON.stringify(o.outline) ? s.holes : fitHoles(o.outline, s.holes); return o; };
  const make = (id, kind, name, rest) => {
    const s = pick(id, rest.refs), fill = s ? s.fill : fresh(kind), r = { ...rest, place: rest.place(thickOf(fill)) };
    return s ? take(s, { id, kind, ...r }) : { id, kind, name, holes: [], fill, ...r };
  };
  const floors = [], roofs = [];
  b.rooms.forEach((r, i) => {
    const id = roomId(r, i), out = r.outline.map(p => [...p]), nm = r.name || 'Room ' + (i + 1);
    floors.push(make('floor:' + id, 'floor', nm + ' floor', { outline: out, place: () => flatPlace(0), room: id }));
    roofs.push(make('roof:' + id, 'roof', nm + ' roof', { outline: out.map(p => [...p]), place: th => flatPlace(H + th), room: id, material: 'metal' }));   // metal sheet, no bricks
  });
  const dw = deriveWalls(b);
  for (const w of dw) { const s = byId.get('wall:' + w.key); if (s && !used.has(s)) { used.add(s); w.prev = s; } }   // exact matches first
  for (const w of dw) if (!w.prev) w.prev = pick('wall:' + w.key, w.refs);
  const walls = dw.map(w => {
    const rest = { id: 'wall:' + w.key, kind: 'wall', outline: wallOutline(w.length, H), key: w.key, refs: w.refs, rooms: w.rooms };
    const fill = w.prev ? w.prev.fill : fresh('wall'), place = wallPlace(w.a, w.b, w.n, thickOf(fill));
    return w.prev ? take(w.prev, { ...rest, place }) : { name: null, holes: [], fill, ...rest, place };
  });
  const names = new Set(walls.map(w => w.name).filter(Boolean)); let n = 0;
  for (const w of walls) if (!w.name) { while (names.has('Wall ' + ++n)); w.name = 'Wall ' + n; names.add(w.name); }
  return [...floors, ...walls, ...roofs];
}

/** The slab of a surface as a plan polygon plus a Y range (for overlap tests, exploded view and picking). */
export function slab(s, thick = 60) {
  const { origin: o, rotation: [u, v, n] } = s.place, bb = bbox(s.outline);
  if (Math.abs(n[1]) > 0.5) {   // flat: floor or roof
    const ring = s.outline.map(p => { const w = toWorld(s.place, p); return [w[0], w[2]]; });
    return n[1] > 0 ? { ring, y0: o[1] - thick, y1: o[1] } : { ring, y0: o[1], y1: o[1] + thick };
  }
  const at = (ss, k) => [o[0] + ss * u[0] - k * n[0], o[2] + ss * u[2] - k * n[2]];
  return { ring: [at(bb.x0, 0), at(bb.x1, 0), at(bb.x1, thick), at(bb.x0, thick)], y0: o[1] + bb.y0 * v[1], y1: o[1] + bb.y1 * v[1] };
}
/** true if the two slabs share volume (more than a sliver) */
export function slabsOverlap(p, q) {
  if (Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0) < 1) return false;
  try { return pc.intersection([p.ring], [q.ring]).some(r => polyArea(r[0]) > 1); } catch { return false; }
}

/**
 * Exploded view: offset [dx, dy, dz] per surface id for k from 0 (together) to 1 (fully apart).
 * Floors drop and roofs lift; every surface also moves away from the middle of the building in proportion to its
 * distance from it, so neighbours slide apart. ponytail: surfaces that cross at their exact middles (a plus of free walls) stay crossed.
 */
export function explodeOffsets(surfaces, building, k = 1, thick = 60) {
  const all = building.rooms.flatMap(r => r.outline).concat((building.walls || []).flatMap(w => [w.a, w.b]));
  if (!all.length) return {};
  const bb = bbox(all), cx = bb.x0 + bb.w / 2, cz = -(bb.y0 + bb.h / 2), D = Math.max(0.6 * building.wallHeight, 600), F = 0.5, out = {};
  for (const s of surfaces) {
    const q = bbox(slab(s, thick).ring), dy = s.kind === 'floor' ? -D : s.kind === 'roof' ? D : 0;
    out[s.id] = [(q.x0 + q.w / 2 - cx) * F * k, dy * k, (q.y0 + q.h / 2 - cz) * F * k];
  }
  return out;
}

export const surfaceArea = s => polyArea(s.outline, s.holes || []);
/** area by kind and in total (mm2) */
export function areas(surfaces) {
  const r = { floor: 0, wall: 0, roof: 0, total: 0 };
  for (const s of surfaces) { const a = surfaceArea(s); r[s.kind] = (r[s.kind] || 0) + a; r.total += a; }
  return r;
}

/**
 * Old drafts have one `surface`; new ones have `surfaces` + `building`. Returns the design in the new shape (mutates and returns d).
 */
export function migrate(d) {
  if (!Array.isArray(d.surfaces)) d.surfaces = d.surface ? [d.surface] : [];
  if (!['floor', 'wall', 'building'].includes(d.mode)) d.mode = 'floor';
  if (!d.building || !Array.isArray(d.building.rooms)) d.building = defaultBuilding();
  d.building.walls = Array.isArray(d.building.walls) ? d.building.walls : [];
  if (!(d.building.wallHeight > 0)) d.building.wallHeight = 2400;
  d.building.roof = 'flat';
  delete d.surface;
  return d;
}

/** estimate.js input for a list of surfaces: counts per surface come from fillMix(...).counts */
export const estimateRow = (s, counts) => ({ id: s.id, name: s.name, areaMm2: surfaceArea(s), counts });
