// Run: node site/assets/quote/test-tiler.mjs   (freehand bricks must interlock: no overlap, no gaps, fast)
import assert from 'node:assert/strict';
import pc from '../vendor/polygon-clipping.esm.js';
import { fillSurface, fullRing, rect, area, bbox, polyArea } from './geom.js';
import { solve } from './tiler.js';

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
  const res = solve(outline);
  assert.ok(res.cells.length > 0, `${name}: expected an interlock (${res.message})`);
  assert.ok(res.ms < 2500, `${name}: ${res.ms} ms`);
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
const t = solve(blob, { budget: 1000 });
assert.ok(t.ms < 1500, `blob took ${t.ms} ms`);
assert.ok(t.cells.length > 0 || t.message);
// self-crossing and oversize outlines are refused
assert.ok(solve([[0, 0], [100, 0], [20, 50], [100, 80]]).message.includes('crosses'));
assert.ok(solve(Array.from({ length: 30 }, (_, k) => [100 * Math.cos(k / 30 * 6.283), 100 * Math.sin(k / 30 * 6.283)])).message.includes('Too many'));
console.log('tiler tests ok');
