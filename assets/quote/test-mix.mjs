// Run: node site/assets/quote/test-mix.mjs   (brick mixes: zones, patches, patterns must cover the surface, never overlap, hit the ratio, stay stable)
import assert from 'node:assert/strict';
import pc from '../vendor/polygon-clipping.esm.js';
import { PRESET_TYPES, fullRing, presetShape, rect, area, bbox, polyArea } from './geom.js';
import { fillMix, sharedFootprint, regions } from './mix.js';
import { estimate, mixSummary, DEFAULT_BASELINE } from './estimate.js';

const T = Object.fromEntries(PRESET_TYPES.map(t => [t.id, { ...t }]));
// a second rectangular brick with the same footprint as the paver, another colour
T.paver2 = { ...T.paver, id: 'paver2', name: 'Paver red', color: '#aa2222' };
const types = Object.values(T);
const base = { mode: 'repeat', types: ['paver'], spacing: 0, angle: 0, pattern: 'herringbone' };
const pieces = r => r.layers.flatMap(({ res }) => [...res.full.map(f => fullRing(res, f)), ...res.cut.map(c => c.ring)]);
const sum = r => pieces(r).reduce((s, p) => s + area(p), 0);
const Lshape = presetShape('L', 3950, 2730);

function noOverlap(r, label) {
  const rs = pieces(r).map(p => [p, bbox(p)]);
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
    const a = rs[i][1], b = rs[j][1];
    if (a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0) continue;
    const x = pc.intersection([rs[i][0]], [rs[j][0]]).reduce((s, q) => s + area(q[0]), 0);
    assert.ok(x < 5, `${label}: pieces ${i} and ${j} overlap by ${x} mm2`);
  }
}
const covers = (r, surface, label) => { const k = sum(r) / polyArea(surface.outline, surface.holes); assert.ok(Math.abs(k - 1) <= 0.03, `${label} coverage ${k}`); };
const share = (r, id) => (r.counts[id] ? r.counts[id].full + r.counts[id].cut : 0) / (r.total.full + r.total.cut);

// 0. old drafts: no mix field = plain fill, one layer, same count as before
const flat = { outline: rect(0, 0, 2000, 1000) };
let r = fillMix(flat, types, base);
assert.equal(r.layers.length, 1);
assert.deepEqual([r.total.full, r.total.cut], [100, 0]);

// 1. zones: a zone with its own brick, the surface fill covers the rest
const surf = { outline: Lshape, holes: [] };
const zoneA = rect(500, 500, 1200, 900), zoneB = rect(1500, 300, 1200, 800);    // they overlap: the first wins
const zf = { mix: 'zones', zones: [{ outline: zoneA, fill: { ...base, types: ['square'], mode: 'bond' } }, { outline: zoneB, fill: { ...base, types: ['hex'], mode: 'tessellate' } }] };
r = fillMix(surf, types, { ...base, ...zf });
assert.deepEqual(Object.keys(r.counts).sort(), ['hex', 'paver', 'square']);
covers(r, surf, 'zones'); noOverlap(r, 'zones');
const { zones, rest } = regions(surf, zf.zones);
const zArea = zones.flat().reduce((s, p) => s + polyArea(p.outline, p.holes), 0), rArea = rest.reduce((s, p) => s + polyArea(p.outline, p.holes), 0);
assert.ok(Math.abs(zArea + rArea - polyArea(Lshape)) < 1, 'zones + rest = surface');
// a zone outside the surface contributes nothing; a bad zone is ignored
r = fillMix(surf, types, { ...base, mix: 'zones', zones: [{ outline: rect(9000, 9000, 100, 100), fill: { ...base, types: ['square'] } }, { outline: [[0, 0], [1, 1]], fill: base }] });
assert.deepEqual(Object.keys(r.counts), ['paver']);
// a hole (door) inside a zone is respected
r = fillMix({ outline: rect(0, 0, 2000, 1000), holes: [rect(400, 200, 400, 200)] }, types, { ...base, mix: 'zones', zones: [{ outline: rect(0, 0, 1000, 1000), fill: { ...base, types: ['square'] } }] });
covers(r, { outline: rect(0, 0, 2000, 1000), holes: [rect(400, 200, 400, 200)] }, 'zone with hole');
// per-type gap is used in a mix
const gapped = { ...T.paver, gap: 10 };
r = fillMix(flat, { ...T, paver: gapped }, { ...base, mix: 'zones', zones: [{ outline: rect(0, 0, 1, 1), fill: base }] });
assert.ok(r.total.full + r.total.cut < 100 + 1 && r.total.full < 100, 'a gap of 10 mm fits fewer whole bricks');

// 2. patches: ratio hit, no overlap, stable seed, other seed differs
const rat = { mix: 'patches', types: ['paver', 'paver2'], ratio: { paver: 10, paver2: 2 }, seed: 5 };
r = fillMix(surf, types, { ...base, ...rat, spacing: 0 });
covers(r, surf, 'patches'); noOverlap(r, 'patches');
assert.ok(Math.abs(share(r, 'paver2') - 2 / 12) < 0.02, `patch share ${share(r, 'paver2')}`);
const sig = x => JSON.stringify(x.layers.map(l => [l.type.id, l.res.full.map(f => [f.i, f.j, f.k]), l.res.cut.length]));
assert.equal(sig(fillMix(surf, types, { ...base, ...rat, spacing: 0 })), sig(r), 'same seed, same layout');
assert.notEqual(sig(fillMix(surf, types, { ...base, ...rat, spacing: 0, seed: 6 })), sig(r), 'another seed, another layout');
// patches are clustered: neighbours of an accent brick are mostly accents too (random scatter would give about 1/6)
{
  const res = r.layers.find(l => l.type.id === 'paver2').res, main = r.layers.find(l => l.type.id === 'paver').res;
  const cs = res.full.map(f => bbox(fullRing(res, f))), cm = main.full.map(f => bbox(fullRing(main, f)));
  let near = 0, tot = 0;
  for (const a of cs) { const x = a.x0 + a.w / 2, y = a.y0 + a.h / 2; for (const b of [...cs, ...cm]) { const d = Math.hypot(b.x0 + b.w / 2 - x, b.y0 + b.h / 2 - y); if (d > 0 && d < 260) { tot++; if (cs.includes(b)) near++; } } }
  assert.ok(near / tot > 0.5, `accent bricks should cluster, got ${near / tot}`);
}
// three types
const T3 = { ...T, paver3: { ...T.paver, id: 'paver3', color: '#2255aa' } };
r = fillMix(surf, Object.values(T3), { ...base, mix: 'patches', types: ['paver', 'paver2', 'paver3'], ratio: { paver: 100, paver2: 10, paver3: 2 }, seed: 2 });
covers(r, surf, '3 types');
assert.ok(Math.abs(share(r, 'paver3') - 2 / 112) < 0.02 && Math.abs(share(r, 'paver2') - 10 / 112) < 0.02, '3-type ratio');
// different footprints cannot be patched: falls back to the first brick and says why
r = fillMix(surf, types, { ...base, mix: 'patches', types: ['paver', 'square'], ratio: { paver: 1, square: 1 } });
assert.equal(r.note, 'footprint'); assert.deepEqual(Object.keys(r.counts), ['paver']);
assert.ok(sharedFootprint([T.paver, T.paver2]) && !sharedFootprint([T.paver, T.square]));

// 3. patterns
const fl = { outline: rect(0, 0, 3000, 2000) };
r = fillMix(fl, types, { ...base, mix: 'pattern', motif: 'flower', types: ['hex', 'hex2'].map(x => x) });
assert.equal(r.layers.length, 1, 'one hex type only: no accent yet');
T.hex2 = { ...T.hex, id: 'hex2', color: '#cc3399' };
r = fillMix(fl, Object.values(T), { ...base, mix: 'pattern', motif: 'flower', types: ['hex', 'hex2'] });
covers(r, fl, 'flower'); noOverlap(r, 'flower');
assert.ok(Math.abs(share(r, 'hex2') - 1 / 7) < 0.03, `flower hubs are 1 in 7, got ${share(r, 'hex2')}`);
// every hub is wholly surrounded by 6 petals: each accent hex touches only main hexes
{
  const hubs = r.layers.find(l => l.type.id === 'hex2').res, others = r.layers.find(l => l.type.id === 'hex').res;
  const hc = hubs.full.map(f => bbox(fullRing(hubs, f))), oc = others.full.map(f => bbox(fullRing(others, f)));
  const mid = b => [b.x0 + b.w / 2, b.y0 + b.h / 2];
  for (const h of hc) { const [x, y] = mid(h); assert.ok(oc.filter(o => { const [p, q] = mid(o); return Math.hypot(p - x, q - y) < 215; }).length === 6 || hc.length < 2 || x < 400 || y < 300 || x > 2600 || y > 1700, 'a flower has 6 petals'); }
}
const pv = { outline: rect(0, 0, 1800, 1200) };
for (const motif of ['herringbone', 'basketweave']) {
  r = fillMix(pv, types, { ...base, mix: 'pattern', motif, types: ['paver', 'paver2'] });
  covers(r, pv, motif); noOverlap(r, motif);
  assert.equal(r.layers.length, 2, motif + ' uses both bricks');
  assert.ok(Math.abs(share(r, 'paver2') - 0.5) < 0.1, `${motif} is about half and half, got ${share(r, 'paver2')}`);
}
r = fillMix(pv, types, { ...base, mix: 'pattern', motif: 'course', motifN: 4, mode: 'bond', types: ['paver', 'paver2'] });
covers(r, pv, 'course'); noOverlap(r, 'course');
assert.ok(Math.abs(share(r, 'paver2') - 0.25) < 0.05, `every 4th row, got ${share(r, 'paver2')}`);
// ring: a border of the second brick all round (N rows deep), the main fill inside
{
  const edgeD = (p, o) => Math.min(...o.map((a, i) => { const b = o[(i + 1) % o.length], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]); }));
  const holed = { outline: rect(0, 0, 2000, 1400), holes: [rect(800, 500, 300, 300)] };
  let prev = 0;
  for (const [name, surfR] of [['rect', pv], ['L', surf], ['holed', holed]]) for (const N of [1, 2, 3]) {
    r = fillMix(surfR, types, { ...base, mix: 'pattern', motif: 'ring', ringN: N, mode: 'bond', types: ['paver', 'paver2'] });
    covers(r, surfR, `ring ${name} N=${N}`); noOverlap(r, `ring ${name} N=${N}`);
    assert.equal(r.layers.length, 2, `ring ${name} N=${N} uses both bricks`);
    assert.equal(r.total.full + r.total.cut, pieces(r).length, `ring ${name} N=${N} counts add up`);
    assert.equal(r.counts.paver.full + r.counts.paver.cut + r.counts.paver2.full + r.counts.paver2.cut, pieces(r).length);
    const rings = [surfR.outline, ...(surfR.holes || [])], band = (N - 0.5) * 100;
    for (const { type, res } of r.layers) for (const p of [...res.full.map(f => fullRing(res, f)), ...res.cut.map(c => c.ring)]) {
      const ds = p.map(q => Math.min(...rings.map(o => edgeD(q, o)))), near = ds.some(d => d < band);
      if (ds.some(d => Math.abs(d - band) < 1e-3)) continue;   // exactly on the band edge: either answer is fair
      assert.equal(near, type.id === 'paver2', `ring ${name} N=${N}: ${type.id} brick ${near ? 'inside' : 'outside'} the border`);
    }
    if (name === 'rect') { assert.ok(share(r, 'paver2') > prev, 'a wider ring has more border bricks'); prev = share(r, 'paver2'); }
  }
  // a plain 1-brick border on 1800 x 1200 (bond, no gap): 18 x 12 bricks of 100 mm rows -> the outer row all round is 2*18 + 2*(12-2) bricks (a brick of the side columns is 200 long, so fewer): at least the 18 along each long edge
  r = fillMix(pv, types, { ...base, mix: 'pattern', motif: 'ring', mode: 'bond', types: ['paver', 'paver2'] });   // ringN left out: default 1
  assert.ok(r.counts.paver2.full + r.counts.paver2.cut >= 2 * 9, 'default border is one brick wide');
  assert.deepEqual(fillMix(pv, types, { ...base, mix: 'pattern', motif: 'ring', mode: 'bond', types: ['paver', 'paver2'] }).counts, r.counts);
  // no second brick: the plain fill, one type, same count as without a ring
  r = fillMix(pv, types, { ...base, mix: 'pattern', motif: 'ring', ringN: 2, mode: 'bond', types: ['paver'] });
  assert.deepEqual(Object.keys(r.counts), ['paver']); assert.deepEqual(r.counts, fillMix(pv, types, { ...base, mode: 'bond' }).counts);
  // a border wider than the floor: everything is border, one layer, still covers
  r = fillMix(pv, types, { ...base, mix: 'pattern', motif: 'ring', ringN: 20, mode: 'bond', types: ['paver', 'paver2'] });
  covers(r, pv, 'ring N=20'); assert.deepEqual(Object.keys(r.counts), ['paver2']);
}
// a motif that does not fit the brick says so and lays the main brick
r = fillMix(pv, types, { ...base, mix: 'pattern', motif: 'flower', types: ['paver', 'paver2'] });
assert.equal(r.note, 'motif'); assert.deepEqual(Object.keys(r.counts), ['paver']);

// 4. price of a mix, by hand: 50 paver (1.14 kg, Rs 45.6) + 50 square (2.28 kg, Rs 91.2), 5% wastage = 53 each
const e = estimate([{ id: 's', name: 'F', areaMm2: 1e6, counts: { paver: { full: 50, cut: 0 }, square: { full: 45, cut: 5 } } }], T, DEFAULT_BASELINE);
assert.equal(e.bricks, 106); assert.equal(e.perType.length, 2);
assert.ok(Math.abs(e.brickCost - (53 * 45.6 + 53 * 91.2)) < 0.01, 'mix brick cost ' + e.brickCost);
assert.ok(Math.abs(e.plasticKg - (53 * 1.14 + 53 * 2.28)) < 0.01);
assert.equal(mixSummary(e.perType, { paver: 'A', square: 'B' }), '50 A : 50 B');
assert.equal(mixSummary([{ id: 'x', used: 1234 }], { x: 'Paver' }), '1,234 Paver');
console.log('mix tests ok');
