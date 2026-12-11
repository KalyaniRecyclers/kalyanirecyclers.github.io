// Run: node site/assets/quote/test-design.mjs   (normalising any saved design so the page and QuoteApp.load can draw it)
import assert from 'node:assert/strict';
import { PRESET_TYPES, presetShape, rect } from './geom.js';
import { fillMix } from './mix.js';
import { addRoom, defaultBuilding } from './building.js';
import { normalizeDesign, okRing, MAX_SURFACES } from './design.js';

const J = o => JSON.parse(JSON.stringify(o));
const floor = (extra = {}) => ({ id: 'floor', name: 'Floor', kind: 'floor', outline: presetShape('rect', 4000, 3000), holes: [], fill: { mode: 'repeat', types: ['paver'], spacing: 5, angle: 0 }, ...extra });
const types = () => J(PRESET_TYPES);

// 1. the old one-surface draft becomes one floor, with every field the page needs
const old = { units: 'metric', mode: 'floor', types: types(), surface: floor(), active: 'floor' };
const before = JSON.stringify(old);
const d = normalizeDesign(old);
assert.equal(JSON.stringify(old), before, 'the caller\'s object is never changed');
assert.notEqual(d, old);
assert.equal(d.surfaces.length, 1); assert.equal(d.surface.id, 'floor', 'd.surface is the active surface');
assert.ok(!Object.keys(d).includes('surface'), 'the surface getter is not saved');
assert.equal(d.mode, 'floor'); assert.equal(d.building.rooms.length, 0); assert.equal(d.building.wallHeight, 2400);
const f = d.surfaces[0].fill;
assert.equal(f.mix, 'none'); assert.equal(f.seed, 1); assert.equal(f.motif, 'flower'); assert.equal(f.ringN, 1); assert.deepEqual(f.zones, []); assert.deepEqual(d.surfaces[0].manual, []);
assert.equal(JSON.stringify(normalizeDesign(J(d))), JSON.stringify(d), 'normalising twice changes nothing');
assert.ok(fillMix({ ...d.surface, holes: d.surface.holes }, d.types, d.surface.fill).total.full > 100, 'the result can be laid out');

// 2. the new shape: several surfaces, a building, a stash; bad parts are dropped, good parts kept
const b = addRoom(addRoom({ ...defaultBuilding(), wallHeight: 99999 }, 'Hall', rect(0, 0, 4000, 3000)), 'Bad', [[0, 0], [1, 1]]);
b.walls = [{ a: [0, 0], b: [10, 0] }, { a: 'x', b: [1, 1] }];
const nb = normalizeDesign({ units: 'imperial', mode: 'building', types: types(), surfaces: [floor({ id: 'floor:r0' })], active: 'nope', building: b,
  stash: { wall: { surfaces: [floor({ id: 'w' })] }, floor: { surfaces: [{ outline: [[0, 0]] }] }, junk: 5 } });
assert.equal(nb.units, 'imperial'); assert.equal(nb.mode, 'building');
assert.equal(nb.building.rooms.length, 1, 'a room with fewer than 3 dots is dropped'); assert.equal(nb.building.rooms[0].name, 'Hall');
assert.equal(nb.building.wallHeight, 10000, 'wall height is clamped'); assert.equal(nb.building.walls.length, 1, 'a wall with a bad end is dropped');
assert.equal(nb.active, 'floor:r0', 'an unknown active surface falls back to the first');
assert.deepEqual(Object.keys(nb.stash), ['wall'], 'only valid stashed modes are kept');

// 3. types: presets are always there; unknown brick ids fall back; bad types, zones and hand-placed bricks are dropped
const custom = { id: 'c1', name: 'Mine', outline: rect(0, 0, 300, 100), height: 60, color: '#123456' };
const t3 = normalizeDesign({ types: [custom, { id: 'bad', outline: [[0, 0]], height: 60 }, null, { id: 'nh', outline: rect(0, 0, 10, 10), height: 0 }], mode: 'floor',
  surfaces: [floor({ fill: { mode: 'manual', types: ['ghost'], spacing: 5, angle: 0, zones: [{ outline: rect(0, 0, 10, 10), fill: { types: ['ghost'] } }, { outline: rect(0, 0, 10, 10), fill: { types: ['c1'] } }] },
    manual: [{ type: 'c1', x: 1, y: 2, rot: 0 }, { type: 'ghost', x: 1, y: 2, rot: 0 }, { type: 'c1', x: NaN, y: 2, rot: 0 }] })] });
assert.deepEqual(t3.types.map(t => t.id).sort(), ['c1', ...PRESET_TYPES.map(t => t.id)].sort(), 'custom brick kept, presets added, broken types dropped');
assert.deepEqual(t3.surface.fill.types, ['paver'], 'a brick that does not exist falls back to the paver');
assert.equal(t3.surface.fill.zones.length, 1); assert.equal(t3.surface.manual.length, 1);
assert.equal(normalizeDesign({ surface: floor(), mode: 'floor' }).types.length, PRESET_TYPES.length, 'a design with no types gets the presets');

// 4. a building with rooms but no saved surfaces is accepted (the page derives them); one that cannot be derived is refused
const hall = addRoom(defaultBuilding(), 'Hall', rect(0, 0, 4000, 3000));
const fromRooms = normalizeDesign({ mode: 'building', types: types(), building: hall, surfaces: [] });
assert.ok(fromRooms && fromRooms.building.rooms.length === 1 && fromRooms.surfaces.length === 0);
const bow = addRoom(defaultBuilding(), 'Bow', [[0, 0], [4000, 3000], [4000, 0], [0, 3000]]);   // crosses itself
assert.equal(normalizeDesign({ mode: 'building', types: types(), building: bow, surfaces: [] }), null);

// 5. rubbish is refused, never thrown on
for (const bad of [null, undefined, 5, 'x', [], {}, { surfaces: [] }, { surfaces: 'x' }, { surface: { outline: [[0, 0], [1, 1]] } },
  { surfaces: [{ outline: rect(0, 0, 100, 100), id: 'a' }, { outline: [[NaN, 0], [1, 1], [2, 2]] }] }]) assert.equal(normalizeDesign(bad), null, JSON.stringify(bad));
const circular = {}; circular.self = circular; assert.equal(normalizeDesign(circular), null);
assert.equal(normalizeDesign({ surfaces: Array.from({ length: MAX_SURFACES + 1 }, (_, i) => floor({ id: 's' + i })) }), null, 'too many surfaces');
assert.ok(okRing(rect(0, 0, 1, 1)) && !okRing([[0, 0], [1, 1]]) && !okRing('x'));

console.log('design normalisation: all passed');
