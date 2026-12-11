// Run: node site/assets/quote/test-catalogue.mjs   (brick catalogue from the server, standard bricks, the wall blacklist)
import assert from 'node:assert/strict';
import { PRESET_TYPES, isStandard, rect } from './geom.js';
import { DEFAULT_CATALOGUE, parseCatalogue, applyCatalogue, allowedOn, usableTypes, fixWallFill, describeFix } from './catalogue.js';

const clone = o => JSON.parse(JSON.stringify(o));
const T = () => clone(PRESET_TYPES);
const custom = { id: 'c1', name: 'My brick', outline: rect(0, 0, 200, 100), height: 60, color: '#123456' };
const fillOf = (types, extra = {}) => ({ mode: 'bond', types, spacing: 10, angle: 0, pattern: 'herringbone', mix: 'none', ratio: {}, seed: 1, zones: [], motif: 'flower', motifN: 4, cell: 0, ...extra });
const wall = (types, extra = {}, manual = []) => ({ id: 'wall', kind: 'wall', fill: fillOf(types, extra), manual });

// 1. built-in defaults: paver and the interlocking I are standard stock, the I shape is not for walls
assert.deepEqual(PRESET_TYPES.filter(isStandard).map(t => t.id), ['paver', 'ipaver'], 'standard: paver and ipaver');
assert.ok(PRESET_TYPES.every(t => t.preset), 'all four presets keep preset: true');
assert.ok(isStandard({ id: 'paver' }) && isStandard({ id: 'ipaver' }), 'an old draft with no flag: paver and ipaver count as standard');
assert.ok(!isStandard({ id: 'square' }) && !isStandard({ id: 'hex' }) && !isStandard(custom), 'square, hexagon and custom shapes are made to order');
assert.ok(!isStandard({ id: 'paver', standard: false }), 'a flag from the server wins over the id');
assert.deepEqual(DEFAULT_CATALOGUE.wallBlacklist, ['ipaver']);
assert.ok(allowedOn({ id: 'paver' }, 'wall', DEFAULT_CATALOGUE) && !allowedOn({ id: 'ipaver' }, 'wall', DEFAULT_CATALOGUE), 'default: ipaver is not for walls');
assert.ok(allowedOn({ id: 'ipaver' }, 'floor', DEFAULT_CATALOGUE) && allowedOn({ id: 'ipaver' }, 'roof', DEFAULT_CATALOGUE), 'floors and roofs are unaffected');
assert.ok(allowedOn(custom, 'wall', DEFAULT_CATALOGUE), 'custom shapes are allowed on walls unless their id is listed');

// 2. parsing what the server sends: only {presets:[{id,standard}], wallBlacklist:[ids]} is read, nothing else is kept
const srv = { presets: [{ id: 'paver', name: 'Paver', w: 200, d: 100, h: 60, standard: true }, { id: 'square', name: 'Square', w: 200, d: 200, h: 60, standard: true }, { id: 'ipaver', standard: false }], wallBlacklist: ['hex', 'c1'], price: 99, plasticPerKg: 40 };
const c = parseCatalogue(srv);
assert.equal(c.fromServer, true); assert.deepEqual(c.wallBlacklist, ['hex', 'c1']);
assert.equal(c.standard.square, true); assert.equal(c.standard.ipaver, false);
assert.ok(!('price' in c) && !('plasticPerKg' in c) && !JSON.stringify(c).includes('99'), 'no price field survives parsing');
for (const bad of [null, undefined, {}, 'x', 5, [], { presets: 'no' }, { presets: [null, 7, { id: 5 }], wallBlacklist: 'x' }, { ok: false }]) {
  const d = parseCatalogue(bad);
  assert.equal(d.fromServer, false, 'fallback for ' + JSON.stringify(bad));
  assert.deepEqual(d.wallBlacklist, DEFAULT_CATALOGUE.wallBlacklist); assert.deepEqual(d.standard, DEFAULT_CATALOGUE.standard);
}
// a half-valid answer keeps what is valid, falls back for the rest
const half = parseCatalogue({ presets: [{ id: 'hex', standard: true }, { id: 3 }, { standard: true }], wallBlacklist: 'oops' });
assert.equal(half.fromServer, true); assert.equal(half.standard.hex, true); assert.equal(half.standard.paver, true, 'unlisted presets keep the default'); assert.deepEqual(half.wallBlacklist, ['ipaver']);
assert.deepEqual(parseCatalogue({ wallBlacklist: [] }).wallBlacklist, [], 'an empty blacklist from the server means nothing is blocked');
assert.deepEqual(parseCatalogue({ wallBlacklist: ['a', 'a', 7, '', 'b'.repeat(100), 'ok'] }).wallBlacklist, ['a', 'ok'], 'ids are strings, short, once each');
assert.ok(parseCatalogue({ presets: Array.from({ length: 500 }, (_, i) => ({ id: 'p' + i, standard: true })) }).fromServer, 'a long list does not break it');
assert.ok(Object.keys(parseCatalogue({ presets: Array.from({ length: 500 }, (_, i) => ({ id: 'p' + i, standard: true })) }).standard).length <= 60, 'capped');

// 3. merging onto the presets: only the standard flag changes, never the outline, size or colour
const types = T(), before = clone(types);
applyCatalogue(types, c);
assert.ok(isStandard(types.find(t => t.id === 'square')) && !isStandard(types.find(t => t.id === 'ipaver')) && isStandard(types.find(t => t.id === 'paver')));
for (const t of types) { const o = before.find(x => x.id === t.id); assert.deepEqual(t.outline, o.outline); assert.equal(t.height, o.height); assert.equal(t.color, o.color); assert.equal(t.name, o.name); }
types.push(clone(custom)); applyCatalogue(types, DEFAULT_CATALOGUE);
assert.ok(isStandard(types.find(t => t.id === 'paver')) && isStandard(types.find(t => t.id === 'ipaver')) && !isStandard(types.find(t => t.id === 'square')), 'back to the defaults');
assert.equal(types.find(t => t.id === 'c1').standard, undefined, 'a custom brick gets no flag');

// 4. which bricks a wall may use, in the given order
assert.deepEqual(usableTypes(T(), 'wall', DEFAULT_CATALOGUE).map(t => t.id), ['paver', 'square', 'hex']);
assert.deepEqual(usableTypes(T(), 'floor', DEFAULT_CATALOGUE).map(t => t.id), ['paver', 'square', 'hex', 'ipaver']);

// 5. fixing a wall that uses a blocked brick
let r = fixWallFill(wall(['paver']), T(), DEFAULT_CATALOGUE);
assert.equal(r.changed, false, 'a fine wall is left alone');
r = fixWallFill(wall(['ipaver']), T(), DEFAULT_CATALOGUE);
assert.equal(r.changed, true); assert.deepEqual(r.fill.types, ['paver'], 'replaced by the first allowed brick');
assert.deepEqual(r.replaced, [{ from: 'ipaver', to: 'paver' }]);
r = fixWallFill(wall(['ipaver', 'square', 'hex']), T(), DEFAULT_CATALOGUE);
assert.deepEqual(r.fill.types, ['square', 'hex'], 'the first allowed brick of the fill itself is preferred');
assert.equal(r.fill.cell, 0, 'the interlock choice is reset with the brick');
r = fixWallFill(wall(['ipaver'], { mode: 'tessellate', cell: 3 }), T(), DEFAULT_CATALOGUE);
assert.deepEqual(r.fill.types, ['paver']); assert.equal(r.fill.cell, 0);
// the main brick is the first one in the fill: a blocked main brick is replaced by the next allowed one
r = fixWallFill(wall(['ipaver', 'paver'], { mix: 'patches', ratio: { ipaver: 10, paver: 2 } }), T(), DEFAULT_CATALOGUE);
assert.deepEqual(r.fill.types, ['paver']); assert.deepEqual(r.fill.ratio, { paver: 2 }, 'the blocked brick leaves the ratio');
// zones
r = fixWallFill(wall(['paver'], { mix: 'zones', zones: [{ outline: rect(0, 0, 500, 500), fill: { mode: 'repeat', types: ['ipaver'], spacing: 5 } }, { outline: rect(1000, 0, 500, 500), fill: { mode: 'repeat', types: ['hex'], spacing: 5 } }] }), T(), DEFAULT_CATALOGUE);
assert.equal(r.changed, true); assert.deepEqual(r.fill.zones.map(z => z.fill.types[0]), ['paver', 'hex']); assert.equal(r.zones, 1);
// hand-placed bricks of a blocked type are dropped, by index, and counted
const man = [{ type: 'paver', x: 0, y: 0, rot: 0 }, { type: 'ipaver', x: 300, y: 0, rot: 0 }, { type: 'paver', x: 600, y: 0, rot: 0 }, { type: 'ipaver', x: 900, y: 0, rot: 0 }];
r = fixWallFill(wall(['paver'], { mode: 'manual' }, man), T(), DEFAULT_CATALOGUE);
assert.equal(r.changed, true); assert.deepEqual(r.dropManual, [1, 3]); assert.deepEqual(r.fill.types, ['paver']);
// the input is never changed
const w0 = wall(['ipaver', 'paver'], { mix: 'zones', zones: [{ outline: rect(0, 0, 500, 500), fill: { mode: 'repeat', types: ['ipaver'] } }] }, clone(man)), snapshot = JSON.stringify(w0);
fixWallFill(w0, T(), DEFAULT_CATALOGUE); assert.equal(JSON.stringify(w0), snapshot, 'fixWallFill is pure');
// floors and roofs are never touched, whatever they use
assert.equal(fixWallFill({ id: 'f', kind: 'floor', fill: fillOf(['ipaver']), manual: [] }, T(), DEFAULT_CATALOGUE).changed, false);
assert.equal(fixWallFill({ id: 'r', kind: 'roof', fill: fillOf(['ipaver']), manual: [] }, T(), DEFAULT_CATALOGUE).changed, false);
// a custom brick on the list is blocked too, and the list from the server is what counts
const cat2 = parseCatalogue({ wallBlacklist: ['c1', 'hex'] });
r = fixWallFill(wall(['c1', 'hex']), [...T(), clone(custom)], cat2);
assert.deepEqual(r.fill.types, ['paver'], 'the first allowed brick overall when none of the fill is allowed');
assert.equal(fixWallFill(wall(['ipaver']), T(), cat2).changed, false, 'with the server list ipaver is fine on a wall');
// nothing allowed at all: leave it, say so
const none = parseCatalogue({ wallBlacklist: ['paver', 'square', 'hex', 'ipaver'] });
r = fixWallFill(wall(['paver']), T(), none);
assert.equal(r.changed, false); assert.equal(r.blocked, true, 'no brick is allowed on walls: reported, not looped');
// an unknown id in the fill is not this module's business
assert.equal(fixWallFill(wall(['gone']), T(), DEFAULT_CATALOGUE).changed, false);

// 6. the sentence shown to the visitor
const names = { ipaver: 'Interlocking I 200 x 100', paver: 'Paver 200 x 100', hex: 'Hexagon 200' };
r = fixWallFill(wall(['ipaver'], {}, man), T(), DEFAULT_CATALOGUE);
const msg = describeFix(r, names);
assert.ok(msg.includes('Interlocking I 200 x 100') && msg.includes('Paver 200 x 100') && /not.*walls/i.test(msg), msg);
assert.ok(/2 hand-placed bricks/.test(msg), msg);
assert.ok(!/1 hand-placed bricks/.test(describeFix({ ...r, dropManual: [1] }, names)) && /1 hand-placed brick\b/.test(describeFix({ ...r, dropManual: [1] }, names)), 'singular');
assert.equal(describeFix({ changed: false }, names), '');

console.log('catalogue tests ok');
