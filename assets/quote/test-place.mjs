// Run: node site/assets/quote/test-place.mjs   (fails if ghost snapping, the overlap/interlock test or the auto-fill cut break)
import assert from 'node:assert/strict';
import { PRESET_TYPES, rect, area } from './geom.js';
import { estimate, DEFAULT_BASELINE } from './estimate.js';
import { brickRing, overlap, sharedEdges, nonCollinear, judge, chooseGhost, snapCandidates, manualResult, pick, turnBy, norm360, offFloor, offFloorIndices, makeHistory, HISTORY_CAP } from './place.js';

const T = Object.fromEntries(PRESET_TYPES.map(t => [t.id, t]));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, want ${b} +/- ${tol}`);
const floor = { outline: rect(0, 0, 2000, 2000), holes: [] };
const P = (type, x, y, rot = 0) => ({ type, x, y, rot });
const choose = (o) => chooseGhost({ types: T, floor, manual: [], gap: 0, rot: 0, mode: 'snap', ...o, type: T[o.type] });

// 1. pose: area kept, bbox centre at (x, y), turning 90 deg swaps width and height
let r = brickRing(T.paver, P('paver', 500, 300));
near(area(r), 20000, 1e-6); near(Math.min(...r.map(p => p[0])), 400, 1e-6); near(Math.max(...r.map(p => p[1])), 350, 1e-6);
r = brickRing(T.paver, P('paver', 500, 300, 90));
near(Math.max(...r.map(p => p[0])) - Math.min(...r.map(p => p[0])), 100, 1e-6);

// 2. overlap and shared boundary
const A = brickRing(T.paver, P('paver', 100, 50)), B = brickRing(T.paver, P('paver', 300, 50)), C = brickRing(T.paver, P('paver', 250, 50));
near(overlap(A, B), 0, 1e-6); near(overlap(A, C), 50 * 100, 1e-6);
assert.equal(sharedEdges(A, B).length, 1); near(sharedEdges(A, B)[0].len, 100, 1e-6);
assert.equal(sharedEdges(A, brickRing(T.paver, P('paver', 300, 90))).length, 1);     // slid sideways: still shares 60 mm
assert.equal(sharedEdges(A, brickRing(T.paver, P('paver', 300, 400))).length, 0);
assert.equal(nonCollinear(sharedEdges(A, B)), 1);
assert.equal(nonCollinear([{ p: [0, 0], q: [10, 0] }, { p: [30, 0], q: [50, 0] }]), 1);   // same line counts once
assert.equal(nonCollinear([{ p: [0, 0], q: [10, 0] }, { p: [0, 20], q: [10, 20] }]), 2);  // parallel but apart counts twice

// 3. interlock: two I-bricks one step apart along their lattice, a third dropped into the notch between them
const I = [P('ipaver', 100, 50), P('ipaver', 300, 50)], rings = I.map(m => brickRing(T.ipaver, m));
let j = judge(brickRing(T.ipaver, P('ipaver', 200, 130)), rings, floor);
assert.ok(j.ok && j.interlock, JSON.stringify(j)); assert.ok(j.contacts >= 2);
j = judge(brickRing(T.ipaver, P('ipaver', 200, 100)), rings, floor);                // pushed down into them
assert.ok(!j.ok && j.reason === 'overlaps');
// a plain paver beside one paver touches on one line: placeable, not an interlock
j = judge(brickRing(T.paver, P('paver', 300, 50)), [A], floor);
assert.ok(j.ok && !j.interlock && j.contacts === 1, JSON.stringify(j));
// the ONLY refusal is overlap: hanging over the floor edge, sitting over a hole or standing wholly off the floor are all fine
for (const [x, y] of [[50, 50], [-500, 3000], [1000, 1000]]) assert.ok(judge(brickRing(T.paver, P('paver', x, y)), [], floor).ok, `free brick at ${x},${y}`);
assert.ok(judge(brickRing(T.paver, P('paver', 500, 500)), [], { outline: floor.outline, holes: [rect(450, 450, 100, 100)] }).ok);
assert.ok(offFloor(brickRing(T.paver, P('paver', -500, 3000)), floor) && !offFloor(brickRing(T.paver, P('paver', 50, 50)), floor));

// 4. Free mode follows the cursor and goes red over a placed brick
let g = choose({ type: 'paver', cursor: [610, 777], mode: 'free', manual: [P('paver', 100, 50)] });
assert.deepEqual([g.pose.x, g.pose.y, g.snapped, g.ok], [610, 777, false, true]);
g = choose({ type: 'paver', cursor: [150, 50], mode: 'free', manual: [P('paver', 100, 50)] });
assert.ok(!g.ok && g.reason === 'overlaps');

g = choose({ type: 'paver', cursor: [-800, 3000], mode: 'free' });                     // wholly off the floor: allowed, with a gentle note
assert.ok(g.ok && g.off, 'off-floor brick is placeable and flagged');
assert.ok(!choose({ type: 'paver', cursor: [1000, 1000], mode: 'free' }).off);

// 5. Snap mode puts the ghost flush against a placed brick, slides it level with the cursor, and magnets to the end
const one = [P('paver', 400, 400)];                                                  // occupies x 300..500, y 350..450
g = choose({ type: 'paver', cursor: [520, 410], manual: one });                      // right of it
assert.ok(g.snapped && g.ok); near(g.pose.x, 600, 1e-6); near(g.pose.y, 400, 1e-6, 'flush with the end of the edge');
assert.equal(overlap(g.ring, brickRing(T.paver, one[0])) < 1, true);
g = choose({ type: 'paver', cursor: [520, 410], manual: one, gap: 5 });              // joint of 5 mm kept
near(g.pose.x, 605, 1e-6);
g = choose({ type: 'paver', cursor: [400, 520], manual: one, rot: 90 });             // above it, turned
assert.ok(g.snapped && g.ok); near(g.pose.y, 450 + 100, 1e-6); near(g.pose.rot % 180, 90, 1e-6);
g = choose({ type: 'paver', cursor: [1300, 1300], manual: one });                    // nothing near: follows the cursor
assert.ok(!g.snapped && g.pose.x === 1300);
g = choose({ type: 'paver', cursor: [3, 400], manual: [] });                         // the floor edge is a snap target too
assert.ok(g.snapped && g.ok); near(g.pose.x, 100, 1e-6);

// 6. Snap finds the interlocking pose between two I-bricks
g = choose({ type: 'ipaver', cursor: [200, 125], manual: I });
assert.ok(g.ok && g.interlock, JSON.stringify([g.pose, g.reason])); near(g.pose.x, 200, 1e-6); near(g.pose.y, 130, 1e-6);

// 7. Whatever the cursor does, a snapped ghost that is ok never overlaps anything
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const many = [];
for (let k = 0; k < 6; k++) { const gg = choose({ type: k % 2 ? 'ipaver' : 'paver', cursor: [600 + rnd() * 400, 600 + rnd() * 400], rot: k * 30, manual: many }); if (gg.ok) many.push(gg.pose && { type: k % 2 ? 'ipaver' : 'paver', ...gg.pose }); }
for (let n = 0; n < 150; n++) {
  const type = ['paver', 'ipaver', 'hex', 'square'][n % 4], cur = [400 + rnd() * 1200, 400 + rnd() * 1200];
  const gg = choose({ type, cursor: cur, rot: Math.floor(rnd() * 24) * 15, manual: many });
  if (!gg.ok) continue;
  for (const m of many) assert.ok(overlap(gg.ring, brickRing(T[m.type], m)) <= 1, `snap overlap at ${cur}`);
  if (gg.snapped && n % 3 === 0) many.push({ type, ...gg.pose });
}
assert.ok(many.length > 15, 'the random run placed bricks');
// ...and it is fast enough to run on every mouse move with ~100 bricks down
const t0 = performance.now(); for (let n = 0; n < 20; n++) choose({ type: 'ipaver', cursor: [800 + n, 900], manual: many });
assert.ok((performance.now() - t0) / 20 < 600, 'ghost update under 600 ms (10x the real budget, so only a blow-up fails)');

// 8. Manual mode: every brick is hand-placed, nothing is auto-laid, nothing is cut, and the counts are just the hand-placed bricks.
// The result has the same shape as fillMix() (layers / counts / total) so the page's 3D loop and price code work unchanged.
let res = manualResult([], T);
assert.deepEqual([res.layers.length, res.counts, res.total, res.areaMm2, res.tooMany], [0, {}, { full: 0, cut: 0 }, 0, false]);   // an empty floor stays empty
res = manualResult([P('paver', 1000, 500), P('paver', 1205, 500), P('square', 3000, 3000, 30), P('gone', 1, 1)], T);   // unknown type ignored
assert.deepEqual(res.counts, { paver: { full: 2, cut: 0 }, square: { full: 1, cut: 0 } });
assert.deepEqual(res.total, { full: 3, cut: 0 });
assert.deepEqual(res.layers.map(l => [l.type.id, l.res.counts.full, l.res.counts.cut, l.res.full.length, l.res.cut.length, l.res.shapes.length]), [['paver', 2, 0, 0, 0, 0], ['square', 1, 0, 0, 0, 0]]);
near(res.areaMm2, 2 * 20000 + 40000, 1e-6);
res = manualResult(JSON.parse(JSON.stringify([P('hex', 10, 10)])), T); assert.equal(res.total.full, 1);       // survives storing as JSON
// a single brick in the middle of the floor: one brick, nothing else
assert.equal(manualResult([P('paver', 1000, 1000)], T).total.full, 1);
// it prices through the same estimate() as the auto modes: one paver, hand-placed
const e1 = estimate([{ id: 's', name: 'F', areaMm2: manualResult([P('paver', 1, 1)], T).areaMm2, counts: manualResult([P('paver', 1, 1)], T).counts }], T, DEFAULT_BASELINE);
assert.equal(e1.bricks, 2);                                  // 1 brick + 5% spare, rounded up

// 8b. turning: 15 degrees by default, Ctrl = 1 degree, Shift reverses either
assert.deepEqual([turnBy(1), turnBy(-1), turnBy(1, { ctrl: true }), turnBy(-1, { ctrl: true }), turnBy(1, { shift: true }), turnBy(1, { ctrl: true, shift: true }), turnBy(-1, { shift: true })], [15, -15, 1, -1, -15, -1, 15]);
assert.equal(norm360(-1), 359); assert.equal(norm360(361), 1);

// 9. Right-click picking: topmost brick under the point
assert.equal(pick([P('paver', 100, 50), P('square', 120, 60)], T, [110, 55]), 1);
assert.equal(pick([P('paver', 100, 50)], T, [900, 900]), -1);
assert.ok(snapCandidates(T.paver, [520, 410], 0, [brickRing(T.paver, one[0])], floor).length > 0);

// 10. undo / redo of hand-placed bricks: one step per place or delete, redo after undo, a new action drops the redo steps
{
  const h = makeHistory(), list = [];
  assert.ok(!h.canUndo && !h.canRedo && h.undo(list) === null && h.redo(list) === null);
  const a = P('paver', 1, 1), b = P('paver', 2, 2), c = P('square', 3, 3);
  h.add(list, a); h.add(list, b); h.add(list, c);
  assert.deepEqual(list, [a, b, c]);
  assert.equal(h.remove(list, [1]), 1);                                       // delete the middle one
  assert.deepEqual(list, [a, c]);
  assert.equal(h.undo(list), 'del'); assert.deepEqual(list, [a, b, c], 'undo of a delete puts the brick back in its place');
  assert.equal(h.redo(list), 'del'); assert.deepEqual(list, [a, c]);
  h.undo(list); assert.equal(h.undo(list), 'add'); assert.deepEqual(list, [a, b]);
  assert.ok(h.canRedo); h.redo(list); assert.deepEqual(list, [a, b, c]);
  h.undo(list); h.add(list, P('hex', 9, 9)); assert.ok(!h.canRedo && h.redo(list) === null, 'a new action drops the redo steps');
  // several bricks removed at once (the "Remove them" button) come back together, in order
  const big = [P('paver', 0, 0), P('paver', 1, 0), P('paver', 2, 0), P('paver', 3, 0), P('paver', 4, 0)], keep = big.slice(), h2 = makeHistory();
  assert.equal(h2.remove(big, [3, 1, 1, 99, -1]), 2); assert.deepEqual(big, [keep[0], keep[2], keep[4]]);
  h2.undo(big); assert.deepEqual(big, keep); h2.redo(big); assert.equal(big.length, 3);
  assert.equal(h2.remove(big, []), 0); assert.equal(h2.steps, 1);
  // cap: only the last HISTORY_CAP steps can be undone, and the list is not corrupted
  const h3 = makeHistory(), l3 = [];
  for (let n = 0; n < HISTORY_CAP + 30; n++) h3.add(l3, P('paver', n, 0));
  assert.equal(h3.steps, HISTORY_CAP); let n = 0; while (h3.undo(l3)) n++;
  assert.equal(n, HISTORY_CAP); assert.equal(l3.length, 30); h3.clear(); assert.ok(!h3.canUndo && !h3.canRedo);
  assert.equal(HISTORY_CAP, 100);
  // random walk: whatever we do, undoing everything gives back the start and redoing everything gives back the end
  const h4 = makeHistory(1000), l4 = [P('hex', 0, 0), P('hex', 1, 1)], start = l4.slice();
  for (let n = 0; n < 60; n++) { if (rnd() < .6 || !l4.length) h4.add(l4, P('paver', n, n)); else h4.remove(l4, [Math.floor(rnd() * l4.length), Math.floor(rnd() * l4.length)]); }
  const end = l4.slice(); while (h4.undo(l4)); assert.deepEqual(l4, start); while (h4.redo(l4)); assert.deepEqual(l4, end);
}

// 11. hand-placed bricks left off the floor: counted, never deleted silently
{
  const mk = (x, y) => P('paver', x, y), types = T;
  const man = [mk(500, 500), mk(-500, 500), mk(2300, 500), mk(1990, 1000), mk(10, 10), mk(1000, 1000), mk(5000, 5000)];
  // (500,500) on the floor; (-500,500), (2300,500) and (5000,5000) wholly off; (1990,1000) and (10,10) hang over the edge but touch it
  assert.deepEqual(offFloorIndices(man, types, floor), [1, 2, 6]);
  assert.deepEqual(offFloorIndices([], types, floor), []);
  assert.deepEqual(offFloorIndices([P('gone', 0, 0)], types, floor), [], 'unknown types are ignored');
  const smaller = { outline: rect(0, 0, 1200, 2000), holes: [] };                // the floor outline shrinks: a brick that was fine is now off
  assert.deepEqual(offFloorIndices([mk(1500, 500), mk(500, 500)], types, floor), []);
  assert.deepEqual(offFloorIndices([mk(1500, 500), mk(500, 500)], types, smaller), [0]);
  const holed = { outline: floor.outline, holes: [rect(900, 900, 400, 400)] };       // a brick standing wholly in a hole is off the floor too
  assert.deepEqual(offFloorIndices([mk(1100, 1100), mk(1100, 920)], types, holed), [0]);
  // after "Remove them" the count is 0 and an undo brings every one back
  const h = makeHistory(), l = man.slice();
  assert.equal(h.remove(l, offFloorIndices(l, types, floor)), 3); assert.equal(offFloorIndices(l, types, floor).length, 0);
  h.undo(l); assert.deepEqual(offFloorIndices(l, types, floor), [1, 2, 6]);
  // fast enough to run on every redraw with 3000 bricks down
  const lots = Array.from({ length: 3000 }, (_, k) => mk((k % 60) * 33, Math.floor(k / 60) * 40)), t1 = performance.now();
  offFloorIndices(lots, types, floor); assert.ok(performance.now() - t1 < 1500, 'off-floor count under 1500 ms for 3000 bricks (10x the real budget)');
}

console.log('place tests ok');
