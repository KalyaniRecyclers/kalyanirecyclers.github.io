// Run: node site/assets/quote/test.mjs   (smallest check that fails if the fill, units or price maths break)
import assert from 'node:assert/strict';
import pc from '../vendor/polygon-clipping.esm.js';
import { PRESET_TYPES, isStandard, fillSurface, fullRing, presetShape, rect, area, bbox, polyArea, selfIntersects } from './geom.js';
import { fmtLen, parseLen } from './units.js';
import { estimate, DEFAULT_BASELINE } from './estimate.js';

const T = Object.fromEntries(PRESET_TYPES.map(t => [t.id, t]));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, want ${b} +/- ${tol}`);
const lay = (outline, type, fill) => fillSurface({ outline }, T[type], { mode: 'repeat', spacing: 0, angle: 0, ...fill });
const pieces = (res) => [...res.full.map(f => fullRing(res, f)), ...res.cut.map(c => c.ring)];

// 1. exact fit: 2000 x 1000 floor, 200 x 100 bricks, no joint = 100 full, 0 cut
let r = lay(rect(0, 0, 2000, 1000), 'paver', {});
assert.deepEqual([r.counts.full, r.counts.cut], [100, 0]);

// 2. a joint makes the last column and row be cut
r = lay(rect(0, 0, 2000, 1000), 'paver', { spacing: 5 });
assert.equal(r.counts.full, 81);
assert.ok(r.counts.cut >= 10, 'cut bricks at the edge');

// 3. every mode tiles without overlap and without gaps (area of all pieces = area of the surface)
const L = presetShape('L', 3950, 2730), want = polyArea(L);
const modes = [['repeat', {}, 'paver'], ['bond', {}, 'paver'], ['pattern', { pattern: 'herringbone' }, 'paver'],
  ['pattern', { pattern: 'basketweave' }, 'paver'], ['tessellate', {}, 'hex'], ['tessellate', {}, 'ipaver'], ['repeat', {}, 'square']];
for (const [mode, extra, type] of modes) {
  for (const angle of [0, 30]) {
    r = lay(L, type, { mode, angle, ...extra });
    const sum = pieces(r).reduce((s, p) => s + area(p), 0);
    near(sum / want, 1, 0.03, `${mode} ${extra.pattern || ''} ${type} @${angle} coverage`);
    assert.ok(r.counts.cut > 0, `${mode} ${type}: an L shape needs cut bricks`);
  }
  // no two full bricks overlap
  const rs = pieces(lay(rect(0, 0, 1500, 900), type, { mode, ...extra })).map(p => [p, bbox(p)]);
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
    const a = rs[i][1], b = rs[j][1];
    if (a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0) continue;
    const x = pc.intersection([rs[i][0]], [rs[j][0]]).reduce((s, q) => s + area(q[0]), 0);
    assert.ok(x < 1, `${mode} ${type}: bricks ${i} and ${j} overlap by ${x} mm2`);
  }
}

// 4. a hole (door) removes bricks
r = fillSurface({ outline: rect(0, 0, 2000, 1000), holes: [rect(400, 200, 400, 200)] }, T.paver, { mode: 'repeat', spacing: 0 });
assert.equal(r.counts.full, 100 - 4);

// 5. the too-many-bricks guard
assert.ok(lay(rect(0, 0, 100000, 100000), 'paver', {}).tooMany);

// 6. units
near(parseLen("12'6", 'imperial'), 12 * 304.8 + 6 * 25.4, 0.01);
near(parseLen('3 1/2 in', 'imperial', false), 88.9, 0.01);
near(parseLen('2.5', 'metric'), 2500, 0.01);
near(parseLen('250 cm', 'metric'), 2500, 0.01);
near(parseLen('120', 'metric', false), 120, 0.01);
assert.equal(parseLen('abc', 'metric'), null);
assert.equal(parseLen('', 'metric'), null);
assert.equal(fmtLen(3810, 'imperial'), '12 ft 6 in');
assert.equal(fmtLen(2500, 'metric'), '2.5 m');

// 7. price against a hand calculation: 100 bricks of 200x100x60 (1.14 kg, Rs 45.6 each)
const e = estimate([{ id: 's', name: 'Floor', areaMm2: 2e6, counts: { paver: { full: 100, cut: 0 } } }], T, DEFAULT_BASELINE);
assert.equal(e.bricks, 105);                       // 5% wastage
near(e.brickCost, 105 * 1.14 * 40, 0.01);
near(e.extras, 2 * 250 + 105 * 0.6, 0.01);
near(e.total, (105 * 45.6 + 563) * 1.05 * 1.18, 0.01);
const big = estimate([{ id: 's', name: 'F', areaMm2: 1, counts: { paver: { full: 5000, cut: 0 } } }], T, DEFAULT_BASELINE);
assert.equal(big.discountPct, 5);                  // bulk tier
assert.ok(selfIntersects([[0, 0], [10, 10], [10, 0], [0, 10]]));   // bow-tie
assert.ok(!selfIntersects(presetShape('U', 4000, 3000)));
// brick catalogue: only the interlocking I brick is standard stock, everything else is made to order
assert.deepEqual(PRESET_TYPES.filter(isStandard).map(t => t.id), ['ipaver'], 'only ipaver is standard');
assert.ok(PRESET_TYPES.every(t => t.preset), 'all four presets keep preset: true');
assert.ok(isStandard({ id: 'ipaver' }), 'an old draft with no flag still counts ipaver as standard');
assert.ok(!isStandard({ id: 'c1abc', name: 'My brick', outline: [] }) && !isStandard({ id: 'hex' }), 'custom and other preset bricks are made to order');
console.log('quote tests ok');
