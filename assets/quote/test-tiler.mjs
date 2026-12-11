// Run: node site/assets/quote/test-tiler.mjs   (freehand bricks must interlock: no overlap, no gaps, fast)
import assert from 'node:assert/strict';
import pc from '../vendor/polygon-clipping.esm.js';
import { fillSurface, fullRing, rect, area, bbox, polyArea, selfIntersects } from './geom.js';
import { solve, repair } from './tiler.js';

const SHAPES = {
  L: [[0, 0], [200, 0], [200, 100], [100, 100], [100, 200], [0, 200]],
  T: [[0, 0], [300, 0], [300, 100], [200, 100], [200, 200], [100, 200], [100, 100], [0, 100]],
  Z: [[0, 0], [200, 0], [200, 100], [300, 100], [300, 200], [100, 200], [100, 100], [0, 100]],
  S: [[100, 0], [300, 0], [300, 100], [200, 100], [200, 200], [0, 200], [0, 100], [100, 100]],
  dogbone: [[0, 0], [50, 0], [50, 20], [150, 20], [150, 0], [200, 0], [200, 100], [150, 100], [150, 80], [50, 80], [50, 100], [0, 100]],
  // drawn outlines are whole mm; unrounded float edges make polygon-clipping itself fail in this test
  hexagon: Array.from({ length: 6 }, (_, k) => [Math.round(100 * Math.cos(k * Math.PI / 3)), Math.round(100 * Math.sin(k * Math.PI / 3))]),
};
const floor = rect(0, 0, 1500, 900), want = polyArea(floor);
const pieces = r => [...r.full.map(f => fullRing(r, f)), ...r.cut.map(c => c.ring)];

for (const [name, outline] of Object.entries(SHAPES)) {
  const res = solve(outline, { budget: 20000 });
  assert.ok(res.cells.length > 0, `${name}: expected an interlock (${res.message})`);
  assert.ok(res.ms < 10000, `${name}: ${res.ms} ms`);
  const type = { id: name, outline, cells: res.cells };
  for (let ix = 0; ix < res.cells.length; ix++) {
    const r = fillSurface({ outline: floor }, type, { mode: 'tessellate', spacing: 0, angle: 0, cell: ix });
    const ps = pieces(r), sum = ps.reduce((s, p) => s + area(p), 0);
    assert.ok(Math.abs(sum / want - 1) <= 0.03, `${name} #${ix} coverage ${sum / want}`);
    const bs = ps.map(p => [p, bbox(p)]);
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i][1], b = bs[j][1];
      if (a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0) continue;
      const x = pc.intersection([bs[i][0]], [bs[j][0]]).reduce((s, q) => s + area(q[0]), 0);
      assert.ok(x < 1, `${name} #${ix}: bricks ${i},${j} overlap by ${x}`);
    }
  }
  console.log(name.padEnd(8), res.cells.map(c => `${c.name} ${c.density}`).join(' | '), `${res.ms.toFixed(0)} ms`);
}

// a blob that cannot tile: no crash, a message, inside the time budget
const blob = [[0, 0], [200, 30], [260, 150], [120, 260], [-40, 180], [30, 90]];
const t = solve(blob, { budget: 200 });      // the one clock check: a search that cannot finish still stops near its budget (25x slack for a loaded machine)
assert.ok(t.ms < 5000, `blob took ${t.ms} ms with a 200 ms budget`);
assert.ok(t.cells.length > 0 || t.message);
// self-crossing and oversize outlines are refused
assert.ok(solve([[0, 0], [100, 0], [20, 50], [100, 80]]).message.includes('crosses'));
assert.ok(solve(Array.from({ length: 30 }, (_, k) => [100 * Math.cos(k / 30 * 6.283), 100 * Math.sin(k / 30 * 6.283)])).message.includes('Too many'));

// "Make it interlock": blobs that do not tile are nudged into shapes that do, close to the original, within the time budget
const BLOBS = {
  blob,
  pentagon: [[0, 0], [200, 0], [250, 120], [100, 220], [-50, 120]],
  heptagon: [[50, 0], [200, 20], [280, 100], [250, 220], [120, 280], [0, 200], [-10, 90]],
  star: [[100, 0], [130, 70], [200, 80], [150, 130], [165, 200], [100, 165], [35, 200], [50, 130], [0, 80], [70, 70]],
  concave: [[0, 0], [250, 0], [260, 120], [160, 100], [120, 250], [0, 200]],
};
for (const [name, o] of Object.entries(BLOBS)) {
  const before = JSON.stringify(o);
  assert.equal(solve(o, { budget: 20000 }).cells.length, 0, `${name} should not tile as drawn`);
  const r = repair(o, { seed: 1, grid: 5, maxSize: 400, budget: 20000 });
  assert.equal(JSON.stringify(o), before, `${name}: the user's outline must not be changed`);
  assert.ok(r.ok && r.changed, `${name}: ${r.message}`);
  assert.ok(r.ms < 10000, `${name}: repair took ${r.ms} ms`);
  const a = area(o), b = bbox(o), q = bbox(r.outline);
  assert.ok(r.outline.length <= 24 && !selfIntersects(r.outline), `${name}: valid ring`);
  assert.ok(Math.abs(area(r.outline) / a - 1) <= 0.1 && Math.abs(q.w / b.w - 1) <= 0.1 && Math.abs(q.h / b.h - 1) <= 0.1, `${name}: area / box moved too far`);
  assert.ok(q.x0 >= 0 && q.y0 >= 0 && q.x1 <= 400 && q.y1 <= 400, `${name}: stays inside the 400 mm editor`);
  assert.ok(r.outline.every(p => p[0] % 5 === 0 && p[1] % 5 === 0), `${name}: on the 5 mm grid`);
  assert.deepEqual(repair(o, { seed: 1, grid: 5, maxSize: 400, budget: 20000 }).outline, r.outline, `${name}: same seed, same shape`);
  const s = solve(r.outline, { budget: 20000 });                                  // the repaired shape really interlocks: lay a floor with it
  assert.ok(s.cells.length > 0, `${name}: repaired shape has no tiling`);
  const f = fillSurface({ outline: floor }, { id: name, outline: r.outline, cells: s.cells }, { mode: 'tessellate', spacing: 0, angle: 0, cell: 0 });
  const sum = [...f.full.map(x => fullRing(f, x)), ...f.cut.map(c => c.ring)].reduce((t, p) => t + area(p), 0);
  assert.ok(Math.abs(sum / want - 1) <= 0.03, `${name}: repaired coverage ${sum / want}`);
  console.log('repair', name.padEnd(9), `${r.ms.toFixed(0)} ms, area x${(area(r.outline) / a).toFixed(2)}, ${r.outline.length} corners`);
}
// a shape that already tiles comes back unchanged, and refusals match solve()
const Lr = repair(SHAPES.L, { budget: 20000 });
assert.ok(Lr.ok && !Lr.changed && Lr.outline === SHAPES.L);
assert.ok(!repair([[0, 0], [100, 0], [20, 50], [100, 80]]).ok && repair([[0, 0], [100, 0], [20, 50], [100, 80]]).message.includes('crosses'));
assert.ok(!repair(Array.from({ length: 30 }, (_, k) => [100 * Math.cos(k / 30 * 6.283), 100 * Math.sin(k / 30 * 6.283)])).ok);
// a hopeless request (box limit far smaller than the shape) fails politely instead of changing the shape
const nope = repair(BLOBS.heptagon, { maxSize: 100, budget: 20000 });
assert.ok(!nope.ok && !nope.changed && nope.message);
console.log('tiler tests ok');
