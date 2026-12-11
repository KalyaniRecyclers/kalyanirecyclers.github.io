// Run: node site/assets/quote/test-building.mjs   (wall + building mode core: derived walls, openings, placement, exploded view)
import assert from 'node:assert/strict';
import { PRESET_TYPES, fullRing, area, rect, polyArea } from './geom.js';
import { fillMix } from './mix.js';
import { estimate, DEFAULT_BASELINE } from './estimate.js';
import { defaultBuilding, addRoom, deriveWalls, buildSurfaces, openingRing, fitHoles, slab, slabsOverlap, explodeOffsets,
  areas, surfaceArea, toWorld, migrate, estimateRow, standingPlace } from './building.js';

const T = Object.fromEntries(PRESET_TYPES.map(t => [t.id, t]));
const FILL = { mode: 'bond', types: ['paver'], spacing: 0, angle: 0, pattern: 'herringbone', mix: 'none', ratio: {}, seed: 1, zones: [] };
const H = 2400, THICK = 60;
const bld = (...rooms) => rooms.reduce((b, o, i) => addRoom(b, 'Room ' + (i + 1), o), { ...defaultBuilding(), wallHeight: H });
const design = (b, surfaces = []) => ({ building: b, surfaces });
const make = (b, old) => buildSurfaces(design(b, old), { fill: FILL, thick: THICK });
const makeDepth = (b, old) => buildSurfaces(design(b, old), { fill: FILL, thick: f => f.depth || THICK });
const sumLen = ws => ws.reduce((s, w) => s + w.length, 0);
const by = (ss, k) => ss.filter(s => s.kind === k);

// 1. one room: 4 walls, 1 floor, 1 roof; areas add up
const A = rect(0, 0, 4000, 3000);
let b = bld(A), ss = make(b);
assert.equal(by(ss, 'wall').length, 4); assert.equal(by(ss, 'floor').length, 1); assert.equal(by(ss, 'roof').length, 1);
assert.deepEqual(ss.map(s => s.kind), ['floor', 'wall', 'wall', 'wall', 'wall', 'roof'], 'order: floors, walls, roofs');
let ar = areas(ss);
assert.equal(ar.floor, 12e6); assert.equal(ar.roof, 12e6); assert.equal(ar.wall, 14000 * H); assert.equal(ar.total, 24e6 + 14000 * H);
assert.equal(new Set(ss.map(s => s.id)).size, ss.length, 'ids are unique');
assert.equal(new Set(ss.map(s => s.name)).size, ss.length, 'names are unique');

// 1b. winding does not matter, and a vertex on a straight edge does not split the wall
const cw = [...A].reverse(), dotted = [[0, 0], [2000, 0], [4000, 0], [4000, 3000], [0, 3000]];
assert.equal(deriveWalls(bld(cw)).length, 4); assert.equal(deriveWalls(bld(dotted)).length, 4);
assert.equal(sumLen(deriveWalls(bld(dotted))), 14000);

// 2. two rooms sharing a whole edge: shared wall counted once
const B2 = rect(4000, 0, 3000, 3000);
b = bld(A, B2); let ws = deriveWalls(b);
assert.equal(ws.length, 7); assert.equal(sumLen(ws), 14000 + 12000 - 3000, 'perimeters minus the shared edge once');
const shared = ws.filter(w => w.rooms.length === 2); assert.equal(shared.length, 1); assert.equal(shared[0].length, 3000);
ss = make(b); assert.equal(areas(ss).wall, 23000 * H); assert.equal(by(ss, 'floor').length, 2); assert.equal(by(ss, 'roof').length, 2);

// 3. rooms that share only part of an edge: A's east wall is cut in three
const C = rect(0, 0, 6000, 4000), D = rect(6000, 1000, 3000, 2000);
b = bld(C, D); ws = deriveWalls(b);
assert.equal(ws.length, 9, 'A: 3 + 3 pieces, B: 3');
const sh3 = ws.filter(w => w.rooms.length === 2); assert.equal(sh3.length, 1); assert.equal(sh3[0].length, 2000);
assert.equal(sumLen(ws), 20000 + 10000 - 2000, 'perimeters minus the shared part once');
// the two exterior stubs of A's east edge are separate walls
assert.equal(ws.filter(w => w.a[0] === 6000 && w.b[0] === 6000).length, 3);

// 4. an L-shaped room, then a room that fills its notch
const L = [[0, 0], [6000, 0], [6000, 2000], [2000, 2000], [2000, 4000], [0, 4000]], N = rect(2000, 2000, 4000, 2000);
assert.equal(deriveWalls(bld(L)).length, 6); assert.equal(deriveWalls(bld([...L].reverse())).length, 6);
b = bld(L, N); ws = deriveWalls(b);
assert.equal(ws.length, 8, '6 + 4 - 2 shared'); assert.equal(ws.filter(w => w.rooms.length === 2).length, 2);
assert.equal(sumLen(ws), 20000 + 12000 - 6000, 'L 20000 + notch room 12000 - shared 6000');

// 5. free interior walls are added as they are
b = { ...bld(C), walls: [{ a: [3000, 0], b: [3000, 4000] }] }; ws = deriveWalls(b);
assert.equal(ws.length, 5); assert.ok(ws.some(w => w.free && w.length === 4000));

// 6. openings reduce the brick count, and bricks still cover the wall minus its holes
const flat = { outline: rect(0, 0, 4800, H), holes: [] };
const count = s => { const r = fillMix(s, T, FILL); return { r, n: r.total.full + r.total.cut }; };
const solid = count(flat), door = openingRing('door', 600, 4800, H), win = openingRing('window', 2800, 4800, H);
assert.deepEqual(door, rect(600, 0, 900, 2100)); assert.deepEqual(win, rect(2800, 900, 1200, 1200));
const withD = count({ ...flat, holes: [door] }), withDW = count({ ...flat, holes: [door, win] });
assert.ok(withD.n < solid.n && withDW.n < withD.n, `door ${withD.n} < solid ${solid.n}; window ${withDW.n} < door`);
const cover = (c, s) => { const k = c.r.layers.reduce((t, { res }) => t + res.full.reduce((u, f) => u + area(fullRing(res, f)), 0) + res.cut.reduce((u, f) => u + area(f.ring), 0), 0) / polyArea(s.outline, s.holes); return k; };
for (const [c, s] of [[solid, flat], [withD, { ...flat, holes: [door] }], [withDW, { ...flat, holes: [door, win] }]]) assert.ok(Math.abs(cover(c, s) - 1) < 0.03, 'coverage ' + cover(c, s));
assert.equal(openingRing('window', 99999, 1000, H).length, 4); assert.equal(openingRing('window', -50, 1000, H)[0][0], 0);
assert.equal(openingRing('door', 0, 4800, 2000)[2][1], 2000, 'door is cut to the wall height');
// a window that touches nothing, and an opening that crosses the wall end, are clipped to the wall
assert.equal(fitHoles(rect(0, 0, 1000, 1000), [rect(-500, 200, 1000, 400)]).length, 1);
assert.equal(area(fitHoles(rect(0, 0, 1000, 1000), [rect(-500, 200, 1000, 400)])[0]), 500 * 400);
assert.equal(fitHoles(rect(0, 0, 1000, 1000), [rect(2000, 0, 100, 100)]).length, 0, 'a hole outside is dropped');
assert.equal(fitHoles(rect(0, 0, 4000, 1000), [rect(0, 0, 1000, 500), rect(500, 0, 1000, 500)]).length, 1, 'overlapping holes merge');

// 7. placement is consistent
b = bld(A, B2); ss = make(b);
const dotv = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
for (const s of ss) {
  const [u, v, n] = s.place.rotation;
  for (const x of [u, v, n]) assert.ok(Math.abs(dotv(x, x) - 1) < 1e-9, 'unit vectors');
  assert.ok(Math.abs(dotv(u, v)) < 1e-9 && Math.abs(dotv(u, n)) < 1e-9 && Math.abs(dotv(v, n)) < 1e-9, 'orthogonal');
}
for (const f of by(ss, 'floor')) { const r = b.rooms.find(r => 'floor:' + r.id === f.id); const p = r.outline[2]; assert.deepEqual(toWorld(f.place, p), [p[0], 0, -p[1]], 'plan y is world -Z'); assert.deepEqual(f.place.rotation[2], [0, 1, 0]); }
for (const f of by(ss, 'roof')) assert.equal(toWorld(f.place, [0, 0])[1], H + THICK);
const mid = [3500, 1500];   // middle of the two-room building footprint
for (const w of by(ss, 'wall')) {
  const [u, , n] = w.place.rotation, L = w.outline[1][0], p0 = toWorld(w.place, [0, 0]), p1 = toWorld(w.place, [L, 0]), top = toWorld(w.place, [L, H]);
  assert.ok(Math.abs(Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) - L) < 1e-6, 'wall runs its own length'); assert.equal(p0[1], 0); assert.equal(top[1], H);
  // the slab is centred on the room edge: the edge midpoint is half a thickness behind the front plane
  const em = [(p0[0] + p1[0]) / 2 - n[0] * THICK / 2, (p0[2] + p1[2]) / 2 - n[2] * THICK / 2];
  const edge = deriveWalls(b).find(d => 'wall:' + d.key === w.id), m = [(edge.a[0] + edge.b[0]) / 2, (edge.a[1] + edge.b[1]) / 2];
  assert.ok(Math.hypot(em[0] - m[0], em[1] + m[1]) < 1.5, 'plane sits on the edge line');
  // the front face looks away from the room (single-room walls) and a viewer there sees s growing to the right
  if (edge.rooms.length === 1) { const rb = b.rooms.find(r => r.id === edge.rooms[0]).outline, cx = (Math.min(...rb.map(p => p[0])) + Math.max(...rb.map(p => p[0]))) / 2, cz = (Math.min(...rb.map(p => p[1])) + Math.max(...rb.map(p => p[1]))) / 2; assert.ok((m[0] - cx) * n[0] + (-m[1] + cz) * n[2] > 0, 'n points outward'); }
  // viewer looks along -n; right = forward x up must equal u
  const f = [-n[0], 0, -n[2]], right = [f[1] * 0 - f[2] * 1, f[2] * 0 - f[0] * 0, f[0] * 1 - f[1] * 0];
  assert.ok(Math.hypot(right[0] - u[0], right[2] - u[2]) < 1e-9, 's grows to the right seen from the front');
  // slab: stands on the floor line, within [0, H]
  const sl = slab(w, THICK); assert.equal(sl.y0, 0); assert.equal(sl.y1, H); assert.ok(Math.abs(area(sl.ring) - L * THICK) < 1);
}
for (const f of by(ss, 'floor')) { const sl = slab(f, THICK); assert.equal(sl.y1, 0); assert.equal(sl.y0, -THICK); }
for (const r of by(ss, 'roof')) { const sl = slab(r, THICK); assert.equal(sl.y0, H); assert.equal(sl.y1, H + THICK); }
// floors, walls and roofs touch but do not share volume (except the corner joints of two walls)
for (const f of [...by(ss, 'floor'), ...by(ss, 'roof')]) for (const w of by(ss, 'wall')) assert.ok(!slabsOverlap(slab(f, THICK), slab(w, THICK)), 'wall stands on the floor, not in it');
// a lone wall (wall mode)
assert.deepEqual(toWorld(standingPlace(), [1000, 500]), [1000, 500, 0]);
// handedness: u x v = n for every surface, so the designer can map them without mirroring walls
for (const s of ss) { const [u, v, n] = s.place.rotation, c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; assert.ok(c.every((x, i) => Math.abs(x - n[i]) < 1e-9), s.id + ': u x v = n'); }

// 8. exploded view
const cases = {
  oneRoom: bld(A), twoRooms: bld(A, B2), partial: bld(C, D), lNotch: bld(L, N),
  withFree: { ...bld(C), walls: [{ a: [3000, 0], b: [3000, 4000] }] },
};
for (const [name, bb] of Object.entries(cases)) {
  const sf = make(bb), z = explodeOffsets(sf, bb, 0, THICK), e = explodeOffsets(sf, bb, 1, THICK);
  assert.ok(Object.values(z).every(o => o.every(v => v === 0)), name + ': k=0 moves nothing');
  assert.equal(Object.keys(e).length, sf.length, name + ': an offset for every surface');
  const moved = sf.map(s => { const sl = slab(s, THICK), [dx, dy, dz] = e[s.id]; return { s, sl: { ring: sl.ring.map(([x, y]) => [x + dx, y + dz]), y0: sl.y0 + dy, y1: sl.y1 + dy } }; });
  for (let i = 0; i < moved.length; i++) for (let j = i + 1; j < moved.length; j++)
    assert.ok(!slabsOverlap(moved[i].sl, moved[j].sl), `${name}: ${moved[i].s.id} and ${moved[j].s.id} overlap when exploded`);
  // direction: floors go down, roofs up
  for (const s of sf) { if (s.kind === 'floor') assert.ok(e[s.id][1] < 0); if (s.kind === 'roof') assert.ok(e[s.id][1] > 0); if (s.kind === 'wall') assert.equal(e[s.id][1], 0); }
  const half = explodeOffsets(sf, bb, 0.5, THICK); for (const s of sf) for (let i = 0; i < 3; i++) assert.ok(Math.abs(half[s.id][i] * 2 - e[s.id][i]) < 1e-9, 'offsets scale linearly');
}
// the unexploded two-room building has wall corner joints, so it does overlap a little: exploding is what fixes it
{ const sf = make(cases.twoRooms), w = by(sf, 'wall'); let joints = 0; for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) if (slabsOverlap(slab(w[i], THICK), slab(w[j], THICK))) joints++; assert.ok(joints > 0, 'corner joints exist before exploding'); }

// 9. edits survive re-deriving
b = bld(A, B2); ss = make(b);
const w0 = by(ss, 'wall').find(w => w.rooms.length === 1 && w.outline[1][0] === 4000);   // a 4000 long wall of room 1
const edited = ss.map(s => s.id === w0.id ? { ...s, name: 'Front wall', holes: [openingRing('door', 500, 4000, H)], fill: { ...FILL, spacing: 8 } } : s);
// (a) add a third room elsewhere: the edited wall is untouched
let again = make(addRoom(b, 'Room 3', rect(10000, 0, 2000, 2000)), edited), w1 = again.find(s => s.id === w0.id);
assert.equal(w1.name, 'Front wall'); assert.equal(w1.fill.spacing, 8); assert.equal(w1.holes.length, 1); assert.equal(polyArea(w1.holes[0]), 900 * 2100);
assert.equal(by(again, 'wall').length, 7 + 4);
// (b) taller walls keep the door, shorter walls cut it
let tall = make({ ...b, wallHeight: 3000 }, edited).find(s => s.id === w0.id); assert.equal(polyArea(tall.holes[0]), 900 * 2100); assert.equal(polyArea(tall.outline), 4000 * 3000);
let short = make({ ...b, wallHeight: 1800 }, edited).find(s => s.id === w0.id); assert.equal(polyArea(short.holes[0]), 900 * 1800);
// (c) dragging a far corner of room 2 keeps the edits of room 1's wall, and a dragged edge keeps its door via its room edge
const moved = { ...b, rooms: [b.rooms[0], { ...b.rooms[1], outline: rect(4000, 0, 3500, 3000) }] };
assert.equal(make(moved, edited).find(s => s.id === w0.id).holes.length, 1);
// (d) drag the end of the wall itself (4000 -> 4500 long): the id changes, the door follows through the room edge
const wider = { ...b, rooms: [{ ...b.rooms[0], outline: rect(0, 0, 4500, 3000) }] };
const w2 = make(wider, edited).find(s => s.kind === 'wall' && s.outline[1][0] === 4500 && s.holes.length);
assert.ok(w2 && w2.name === 'Front wall', 'edits follow the room edge when the wall id changes');
// (e) new surfaces get the default fill, and fills are not shared objects
const fresh = make(b); assert.notEqual(fresh[0].fill, fresh[1].fill); assert.deepEqual(fresh[1].fill, FILL);

// 9b. thick can be a function of the surface's fill (the brick depth of that surface): a deeper brick moves the plane out
{ const sf = makeDepth(bld(A), []), w = by(sf, 'wall')[0], deeper = sf.map(x => (x.id === w.id ? { ...x, fill: { ...FILL, depth: 100 } } : x)), w2 = by(makeDepth(bld(A), deeper), 'wall').find(x => x.id === w.id);
  const gap = Math.hypot(...[0, 1, 2].map(i => w2.place.origin[i] - w.place.origin[i])); assert.ok(Math.abs(gap - 20) < 1e-6, 'plane moved out by half the extra depth: ' + gap);
  assert.equal(by(makeDepth(bld(A), deeper), 'roof')[0].place.origin[1], H + THICK, 'other surfaces keep their own depth'); }
// holes are not reshuffled while the wall is unchanged
{ const ss1 = make(bld(A)), w = by(ss1, 'wall')[0], hs = [[[100, 100], [400, 100], [400, 400], [100, 400]]], ed = ss1.map(x => (x.id === w.id ? { ...x, holes: hs } : x));
  assert.equal(by(make(bld(A), ed), 'wall').find(x => x.id === w.id).holes, hs, 'same holes object when the outline is unchanged'); }

// 10. old drafts load; mode is kept or defaulted
const old = { units: 'metric', mode: 'floor', types: [], surface: { id: 'floor', name: 'Floor', kind: 'floor', outline: A, holes: [], fill: FILL } };
const m = migrate(JSON.parse(JSON.stringify(old)));
assert.equal(m.surfaces.length, 1); assert.equal(m.surfaces[0].id, 'floor'); assert.equal(m.mode, 'floor'); assert.equal(m.surface, undefined);
assert.equal(m.building.rooms.length, 0); assert.equal(m.building.wallHeight, 2400);
assert.equal(migrate({ mode: 'weird', surfaces: [] }).mode, 'floor'); assert.equal(migrate(migrate(JSON.parse(JSON.stringify(old)))).surfaces.length, 1);

// 11. the estimate sums every surface and breaks it down
b = bld(A, B2); ss = make(b);
const rows = ss.map(s => estimateRow(s, fillMix(s, T, s.fill).counts)), est = estimate(rows, T, DEFAULT_BASELINE);
assert.equal(est.perSurface.length, ss.length);
assert.equal(est.bricks, est.perSurface.reduce((s, r) => s + r.bricks, 0));
assert.ok(Math.abs(est.perSurface.reduce((s, r) => s + r.areaM2, 0) - areas(ss).total / 1e6) < 1e-9);
assert.ok(Math.abs(est.perSurface.reduce((s, r) => s + r.total, 0) - (est.brickCost + est.extras)) < 1e-6);
// an opening makes its wall cheaper
const dsurf = ss.map(s => (s.id === w0.id ? { ...s, holes: [openingRing('door', 500, 4000, H)] } : s));
const est2 = estimate(dsurf.map(s => estimateRow(s, fillMix(s, T, s.fill).counts)), T, DEFAULT_BASELINE);
assert.ok(est2.total < est.total, 'a door makes the quote smaller');
assert.ok(est2.perSurface.find(r => r.id === w0.id).total < est.perSurface.find(r => r.id === w0.id).total);

// 12. speed: 12 rooms in a 4 x 3 grid
const grid = []; for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) grid.push(rect(i * 3000, j * 3000, 3000, 3000));
let t0 = Date.now(); const gb = bld(...grid), gs = make(gb); const dt = Date.now() - t0;
assert.equal(by(gs, 'wall').length, 4 * 3 * 4 - (3 * 3 + 4 * 2), '48 edges minus 17 shared'); assert.ok(dt < 10000, 'derive took ' + dt + ' ms');
console.log('building tests ok (' + dt + ' ms for 12 rooms)');
