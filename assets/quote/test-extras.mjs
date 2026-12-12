// Run: node site/assets/quote/test-extras.mjs   (metal-sheet roofs and "furniture or other" boxes: logic, design JSON, request body)
import assert from 'node:assert/strict';
import { PRESET_TYPES, rect, presetShape } from './geom.js';
import { fillMix } from './mix.js';
import { addRoom, defaultBuilding, buildSurfaces, surfaceArea } from './building.js';
import { normalizeDesign } from './design.js';
import { packEstimate, buildRequest } from './requestform.js';
import { MAX_EXTRAS, cleanExtra, cleanExtras, newExtra, extrasSummary, roomOf } from './extras.js';

const J = o => JSON.parse(JSON.stringify(o));
const T = Object.fromEntries(PRESET_TYPES.map(t => [t.id, t]));
const BRICKS = { mode: 'repeat', types: ['paver'], spacing: 5, angle: 0, pattern: 'herringbone', mix: 'none', ratio: {}, seed: 1, zones: [] };
const hall = rect(0, 0, 4000, 3000);
const form = { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '', website: '' };
const surfaces = [{ id: 'floor:r0', name: 'Hall floor', areaMm2: 12e6, counts: { paver: { full: 5, cut: 1 } } },
  { id: 'roof:r0', name: 'Hall roof', areaMm2: 12e6, material: 'metal', counts: { paver: { full: 999, cut: 9 } } }];
const b1 = addRoom({ ...defaultBuilding(), wallHeight: 2400 }, 'Hall', hall);

// 1. roofs are metal: buildSurfaces flags them, floors and walls are not flagged
let ss = buildSurfaces({ building: b1, surfaces: [] }, { fill: () => J(BRICKS), thick: 60 });
const roof = ss.find(s => s.kind === 'roof');
assert.equal(roof.id, 'roof:r0'); assert.equal(roof.material, 'metal');
assert.ok(ss.filter(s => s.kind !== 'roof').every(s => s.material === undefined), 'only roofs carry the material');
assert.equal(surfaceArea(roof), 12e6, 'the roof area is the plan area of the room');
// an old draft: roof with bricks, no flag. Rebuilding keeps the user's fill data but flags the roof as metal.
const oldRoof = { ...roof, material: undefined, fill: J(BRICKS), manual: [{ type: 'paver', x: 1, y: 2, rot: 0 }] }; delete oldRoof.material;
ss = buildSurfaces({ building: b1, surfaces: [oldRoof] }, { fill: () => J(BRICKS), thick: 60 });
const kept = ss.find(s => s.kind === 'roof');
assert.equal(kept.material, 'metal'); assert.deepEqual(kept.fill, BRICKS, 'the old fill is kept, just not used'); assert.equal(kept.manual.length, 1);

// 2. fillMix lays NO bricks on a roof, whatever the fill says (also for a brick-filled old draft)
for (const fill of [BRICKS, { ...BRICKS, mode: 'bond' }, { ...BRICKS, mix: 'patches', types: ['paver', 'ipaver'], ratio: { paver: 1, ipaver: 1 } }, { ...BRICKS, mode: 'manual' }]) {
  const r = fillMix({ ...oldRoof, fill }, Object.values(T), fill);
  assert.deepEqual(r.counts, {}); assert.deepEqual(r.total, { full: 0, cut: 0 }); assert.deepEqual(r.layers, []); assert.equal(r.tooMany, false);
}
assert.ok(fillMix({ ...oldRoof, kind: 'floor' }, Object.values(T), BRICKS).total.full > 100, 'a floor with the same fill still gets bricks');

// 3. normalizeDesign: an old building draft with a brick-filled roof -> metal, zero bricks, data kept
const types = J(PRESET_TYPES);
const draft = { units: 'metric', mode: 'building', types, building: b1, active: 'roof:r0', surfaces: [{ ...oldRoof, material: undefined }], stash: {} };
const nd = normalizeDesign(draft);
assert.equal(nd.surfaces[0].material, 'metal', 'old roofs are metal'); assert.equal(nd.surfaces[0].manual.length, 1, 'nothing deleted silently');
assert.equal(fillMix(nd.surfaces[0], nd.types, nd.surfaces[0].fill).total.full, 0, 'zero roof bricks from an old draft');
assert.equal(draft.surfaces[0].material, undefined, 'caller object untouched');
const wallsAndRoof = normalizeDesign({ ...draft, surfaces: [{ ...oldRoof, material: 'brick' }] });
assert.equal(wallsAndRoof.surfaces[0].material, 'metal', 'a roof is metal even if the file says otherwise');

// 4. extras: clean one box
const e = cleanExtra({ id: 'x1', kind: 'furniture', label: '  kitchen <b>counter</b> ', note: 'n'.repeat(500), x: 100.4, y: 200, w: 1200, d: 600, h: 900 }, b1.rooms);
assert.deepEqual(Object.keys(e), ['id', 'kind', 'label', 'note', 'x', 'y', 'w', 'd', 'h', 'room']);
assert.equal(e.label, 'kitchen bcounter/b'); assert.equal(e.note.length, 300); assert.equal(e.x, 100); assert.equal(e.room, 'r0');
assert.equal(cleanExtra({ kind: 'weird', label: '', x: 0, y: 0, w: 5, d: 99999999, h: 5 }).kind, 'other');
assert.equal(cleanExtra({ kind: 'weird', label: '', x: 0, y: 0, w: 5, d: 99999999, h: 5 }).label, 'Other', 'empty label becomes the kind');
assert.equal(cleanExtra({ kind: 'furniture', label: '', x: 0, y: 0, w: 5, d: 99999999, h: 5 }).label, 'Furniture');
assert.equal(cleanExtra({ kind: 'other', label: 'x'.repeat(200), x: 0, y: 0, w: 5, d: 99999999, h: 5 }).label.length, 80);
assert.deepEqual([cleanExtra({ x: 0, y: 0, w: 5, d: 99999999, h: 5 }).w, cleanExtra({ x: 0, y: 0, w: 5, d: 99999999, h: 5 }).d], [10, 100000], 'sizes are clamped');
for (const bad of [null, 5, 'x', [], {}, { x: 'a', y: 0, w: 1, d: 1, h: 1 }, { x: null, y: 0, w: 1, d: 1, h: 1 }, { x: 0, y: 0, w: NaN, d: 1, h: 1 }]) assert.equal(cleanExtra(bad), null, JSON.stringify(bad));
assert.equal(cleanExtra({ x: 5000, y: 0, w: 100, d: 100, h: 100 }, b1.rooms).room, undefined, 'outside every room: no room id');
assert.equal(roomOf({ x: 0, y: 0, w: 100, d: 100 }, b1.rooms), 'r0');

// 5. a list: unique ids, at most 100, rubbish dropped
const many = cleanExtras(Array.from({ length: 150 }, () => ({ id: 'same', x: 0, y: 0, w: 100, d: 100, h: 100 })).concat([null]));
assert.equal(many.length, MAX_EXTRAS); assert.equal(new Set(many.map(m => m.id)).size, MAX_EXTRAS);
assert.deepEqual(cleanExtras('x'), []); assert.deepEqual(cleanExtras(undefined), []);
// new box from a dragged rectangle: corners in any order
const n1 = newExtra([], [3000, 2000], [1000, 500], 'furniture', 900, b1.rooms);
assert.deepEqual([n1.x, n1.y, n1.w, n1.d, n1.h, n1.kind, n1.id], [1000, 500, 2000, 1500, 900, 'furniture', 'x1']);
assert.equal(newExtra(many, [0, 0], [100, 100]), null, 'full');
assert.equal(newExtra([{ id: 'x1' }], [0, 0], [100, 100]).id, 'x2');

// 6. normalizeDesign keeps and cleans extras; old drafts get []
assert.deepEqual(nd.extras, [], 'old drafts have no extras');
const withX = normalizeDesign({ ...draft, extras: [{ id: 'a', kind: 'furniture', label: 'bed', note: '', x: 100, y: 100, w: 2000, d: 1000, h: 500 }, { junk: 1 }, 7] });
assert.equal(withX.extras.length, 1); assert.equal(withX.extras[0].room, 'r0');
assert.equal(normalizeDesign({ ...draft, extras: 'no' }).extras.length, 0);
const again = normalizeDesign(J(withX)); assert.equal(JSON.stringify(again), JSON.stringify(withX), 'normalising twice changes nothing');
const flo = normalizeDesign({ mode: 'floor', types, surfaces: [{ id: 'f', kind: 'floor', outline: presetShape('rect', 4000, 3000), holes: [], fill: BRICKS }], extras: [{ x: 0, y: 0, w: 100, d: 100, h: 100 }] });
assert.equal(flo.extras.length, 1, 'boxes are kept in the design in every mode ...');
const floReq = JSON.parse(buildRequest(form, { design: flo, surfaces, estimate: { bricks: 6 } }, 9000).body);
assert.ok(!('extras' in floReq.estimate), '... but only a building request carries them');

// 7. request body: roofs carry no counts, extras summary next to the counts, text capped, no prices
const p =packEstimate(surfaces, { bricks: 6, perType: [{ id: 'paver', used: 6, cut: 1 }] }, [{ label: 'x'.repeat(300), kind: 'furniture', w: 1200.4, d: 600, h: 900 }, { label: 'tank', kind: 'bad', w: 1, d: 2, h: 3 }]);
assert.deepEqual(p.surfaces[1].counts, {}, 'roof counts are dropped even if sent'); assert.equal(p.surfaces[1].material, 'metal'); assert.equal(p.surfaces[1].areaMm2, 12e6);
assert.equal(p.surfaces[0].material, undefined);
assert.equal(p.extras.length, 2); assert.equal(p.extras[0].label.length, 80); assert.equal(p.extras[0].w, 1200); assert.equal(p.extras[1].kind, 'other');
assert.deepEqual(Object.keys(p.extras[0]), ['label', 'kind', 'w', 'd', 'h']);
assert.ok(!('extras' in packEstimate(surfaces, { bricks: 1 })), 'no extras, no key');
assert.ok(!JSON.stringify(p).match(/price|cost|rate|rs\b/i), 'no prices');
const design ={ ...J(nd), extras: withX.extras };
const rq = buildRequest(form, { design, surfaces, estimate: { bricks: 6 }, extras: design.extras }, 9000);
assert.ok(rq.ok); const body = JSON.parse(rq.body);
assert.equal(body.design.extras.length, 1); assert.equal(body.estimate.extras[0].label, 'bed'); assert.deepEqual(body.estimate.surfaces[1].counts, {});
assert.ok(!('extras' in JSON.parse(buildRequest(form, { design: nd, surfaces, estimate: { bricks: 6 } }, 9000).body).estimate), 'a design without boxes sends none');
assert.deepEqual(extrasSummary([null, { label: 'a', kind: 'furniture', w: 1, d: 2, h: 3, note: 'secret' }]), [{ label: 'a', kind: 'furniture', w: 1, d: 2, h: 3 }]);

console.log('roof and extras tests: all passed');
