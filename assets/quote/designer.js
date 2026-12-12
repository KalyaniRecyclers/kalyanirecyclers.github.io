// Quote designer: 3D floor, wall and building with editable dots and brick fill, and a summary of areas and brick counts (no prices are shown). Vanilla ES module + Three.js.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { PRESET_TYPES, isStandard, presetShape, bbox, perimeter, polyArea, normalize, rect, selfIntersects, inRing, isRect } from './geom.js';
import { mixSummary } from './estimate.js';
import { fillMix, sharedFootprint, MOTIFS } from './mix.js';
import { manualResult, brickRing, chooseGhost, pick, turnBy, norm360, offFloorIndices, makeHistory } from './place.js';
import { addRoom, roomId, deriveWalls, buildSurfaces, openingRing, fitHoles, explodeOffsets, standingPlace, wallOutline, OPENINGS } from './building.js';
import { solve, repair, MAX_VERTS } from './tiler.js';
import { okRing, newFill, freshFill, wrap, normalizeDesign } from './design.js';
import { cleanExtra, newExtra, extraRing, MAX_EXTRAS, MAX_LABEL, MAX_NOTE } from './extras.js';
import { DEFAULT_CATALOGUE, parseCatalogue, applyCatalogue, allowedOn, fixWallFill, describeFix } from './catalogue.js';
import { fmtLen, fmtArea, toField, unitName, parseLen } from './units.js';
import './requestdialog.js';
import { wantsQuote } from './quoteview.js';
import './quotepage.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const snap = (v, g = 10) => Math.round(v / g) * g;

/* ===== BEGIN embed / read-only renderer, part 1 (Q6 hologram). Part 2 (window.QuoteApp) is at the end of this file. =====
   ?embed=1 shows only the 3D canvas (the page CSS hides everything else) and waits for QuoteApp.load(design). ?holo=1 draws it as a
   translucent cyan hologram on a transparent background. Read-only means: nothing is edited, nothing is written to localStorage
   (so the visitor's own saved draft is never touched), no tutorial prompt. */
const QP = new URLSearchParams(location.search), EMBED = QP.get('embed') === '1' || wantsQuote(location.search);   // ?r=&t= (the customer's quote, see quotepage.js) is read-only too
let readonly = EMBED;                                              // QuoteApp.load turns this on for any design it draws
let look = EMBED && QP.get('holo') === '1' ? 'holo' : 'normal';    // 'holo' | 'normal' (the brick material)
let blank = EMBED;                                                 // embed: draw nothing until a design is loaded
/* ===== END embed / read-only renderer, part 1 ===== */

/* ---------- state (saved in this browser so a refresh does not lose the design) ---------- */
// design = { units, mode: floor|wall|building, types, surfaces:[{id, kind, name, outline, holes, fill, manual, place?}], active, building:{rooms, walls, wallHeight, roof}, stash }
// S.surface (not saved) is the surface being edited. In building mode the surfaces are derived from the rooms (building.js) and the
// visitor's edits to them (fill, holes, manual) are kept. `stash` keeps the surfaces of the modes that are not shown.
const KEY = 'quoteDraft1';
const floorSurface = () => ({ id: 'floor', name: 'Floor', kind: 'floor', outline: presetShape('rect', 4000, 3000), holes: [], fill: newFill() });
const wallSurface = () => ({ id: 'wall', name: 'Wall', kind: 'wall', outline: wallOutline(4800, 2400), holes: [], fill: freshFill('wall'), place: standingPlace() });
const fresh = () => wrap({ units: 'metric', mode: 'floor', types: clone(PRESET_TYPES), surfaces: [floorSurface()], active: 'floor', extras: [] });
function load() {   // the draft saved in this browser (not in embed mode: see the read-only block below)
  try { return EMBED ? null : normalizeDesign(JSON.parse(localStorage.getItem(KEY))); } catch { return null; }
}
let S = load() || fresh();
let CAT = DEFAULT_CATALOGUE;   // brick catalogue rules: standard bricks and the wall blacklist (the server may replace it, see the catalogue block)
applyCatalogue(S.types, CAT);
const okHere = t => allowedOn(t, S.surface.kind, CAT);   // may this brick be used on the surface being edited?
const NOT_FOR_WALLS = ' (Not for walls)';
const save = () => { if (readonly) return; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* private window: fine */ } };
const typeFor = s => S.types.find(t => t.id === s.fill.types[0]) || S.types[0];
const typeOf = () => typeFor(S.surface);
const U = () => S.units;
let invalid = false, result = null, editOn = true, topView = false, dirty = true, topH = 64;
let editZone = null;   // index of the zone whose dots are being edited, or null
let editHole = null;   // index of the opening (door, window) whose dots are being edited, or null
let drawBox = false, boxDrag = null;   // building blueprint: a furniture / other box is being dragged out ({a, b} plan corners, mm)
let bview = 'plan', prevView = 'plan';   // building mode: 'plan' (blueprint), 'house' (3D) or 'focus' (one surface); focus returns to prevView
let explodeK = 0, explodeT = 0, offs = {};   // exploded view: current and target amount (0 to 1), offsets at 1 per surface id
let gver = 0, cver = 0;   // bumped when a brick type changes in a way that changes the laying (gap, new brick) or only the look (colour, depth)
const isBuilding = () => S.mode === 'building';
const roomOfSurf = sf => (isBuilding() && sf.room ? S.building.rooms.find(r => r.id === sf.room) : null);
/** the outline the dot editor works on: the room outline for a floor or roof of a building, else the surface outline */
const ol = () => { const r = roomOfSurf(S.surface); return r ? r.outline : S.surface.outline; };
const setOl = v => { const r = roomOfSurf(S.surface); if (r) r.outline = v; else S.surface.outline = v; };
const eo = () => {
  const sf = S.surface;
  if (editHole != null && sf.holes[editHole]) return sf.holes[editHole];
  if (editZone != null && sf.fill.zones[editZone]) return sf.fill.zones[editZone].outline;
  return ol();
};
/** a wall of a building has its outline set by the rooms; only its zones and openings can be drawn */
const derivedWall = () => isBuilding() && S.surface.kind === 'wall' && editZone == null && editHole == null;
const canDots = () => editOn && !readonly && !derivedWall() && !drawBox && !(isBuilding() && bview === 'house');
const isRoof = s => !!s && s.kind === 'roof';   // roofs are metal sheet: no brick fill, no brick counts, no brick tools

/* ---------- 3D scene ---------- */
const stage = $('qd-stage'), canvas = $('qd-canvas');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch { renderer = null; }
if (!renderer) {
  stage.insertAdjacentHTML('beforeend', '<p class="qd-hint" style="top:12px;bottom:auto">Your browser could not start the 3D view. You can still use the numbers on the right, or call us.</p>');
}
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xeef2ea);
const camera = new THREE.PerspectiveCamera(45, 1, 50, 300000);
const controls = new OrbitControls(camera, canvas);
controls.maxPolarAngle = Math.PI / 2 - 0.02;
controls.addEventListener('change', () => { dirty = true; });
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a9a8a, 1.15));
const sun = new THREE.DirectionalLight(0xffffff, 1.8);
sun.position.set(4000, 9000, 3000); scene.add(sun);
const grid = new THREE.GridHelper(60000, 60, 0x9bb09b, 0xc9d6c7); grid.position.y = -2; scene.add(grid);
const floorGroup = new THREE.Group(), brickGroup = new THREE.Group(), planGroup = new THREE.Group(), activeFrame = new THREE.Group();
activeFrame.matrixAutoUpdate = false; activeFrame.add(floorGroup);   // dots, outline and hand-placed bricks of the surface being edited ride in its own placed frame
scene.add(activeFrame, brickGroup, planGroup);
if (renderer) renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  if (renderer) renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true;
}
new ResizeObserver(resize).observe(stage);

/* a surface's own space is "floor space": x = across, y = out of the surface, z = -up (so 2D (x, y) sits at 3D (x, h, -y)).
   frameMatrix puts that space into the world; the bricks then extend from the back of the slab out to its front face. */
const V3 = a => new THREE.Vector3(a[0], a[1], a[2]);
const depthOf = s => typeFor(s).height;
function frameMatrix(s, off = [0, 0, 0]) {
  const m = new THREE.Matrix4();
  if (!s.place) return m;   // a plain floor
  const [u, v, n] = s.place.rotation, o = s.place.origin, h = depthOf(s);
  m.makeBasis(V3(u), V3(n), V3(v).negate());
  m.setPosition(o[0] - n[0] * h + off[0], o[1] - n[1] * h + off[1], o[2] - n[2] * h + off[2]);
  return m;
}
const isVertical = s => !!s.place && Math.abs(s.place.rotation[2][1]) < 0.5;
const kEff = () => (isBuilding() && bview === 'house' ? explodeK : 0);
const offFor = s => { const o = offs[s.id] || [0, 0, 0], k = kEff(); return [o[0] * k, o[1] * k, o[2] * k]; };
const visibleIn = s => !isBuilding() || (bview === 'plan' ? s.kind !== 'roof' : bview === 'focus' ? s.id === S.active : true);
const planFlat = () => isBuilding() && bview === 'plan';

function frame() {
  const sf = S.surface;
  controls.enableRotate = true;
  if (isBuilding() && bview !== 'focus') {
    const pts = S.building.rooms.flatMap(r => r.outline).concat(S.building.walls.flatMap(w => [w.a, w.b])), b = bbox(pts.length ? pts : [[0, 0], [4000, 3000]]);
    const cx = b.x0 + b.w / 2, cy = b.y0 + b.h / 2, H = S.building.wallHeight, d = Math.max(b.w, b.h, H * 1.5, 2000) * 1.15;
    if (bview === 'plan') {   // a straight-down view with a very narrow lens: it looks like a flat blueprint
      const dist = d * 4.8 + H;
      camera.fov = 12; camera.near = dist * 0.2; camera.far = dist * 4; controls.enableRotate = false;
      controls.target.set(cx, 0, -cy); camera.position.set(cx, dist, -cy + 1);
    } else {
      camera.fov = 45; camera.near = 50; camera.far = 300000;
      controls.target.set(cx, H / 3, -cy); camera.position.set(cx + d * .6, d * .85, -cy + d * 1.1);
    }
  } else {
    camera.fov = 45; camera.near = 50; camera.far = 300000; controls.enableRotate = !topView;
    const b = bbox(ol()), cx = b.x0 + b.w / 2, cy = b.y0 + b.h / 2, d = Math.max(b.w, b.h, 1000) * 1.15, vert = isVertical(sf), M = frameMatrix(sf, offFor(sf));
    const off = vert ? (topView ? [0, 1.6, 0] : [0.45, 0.9, -0.2]) : (topView ? [0, 1.5, 1 / d] : [0.5, 0.85, 0.9]);
    controls.target.copy(new THREE.Vector3(cx, 0, -cy).applyMatrix4(M));
    camera.position.copy(new THREE.Vector3(cx + off[0] * d, off[1] * d, -cy + off[2] * d).applyMatrix4(M));
  }
  camera.updateProjectionMatrix(); controls.update(); dirty = true;
}

/* 2D plan (x, y in mm, y up) -> 3D (x, height, -y) */
const top = () => topH;
function extrude(ring, holes, h) {
  const sh = new THREE.Shape(ring.map(p => new THREE.Vector2(p[0], p[1])));
  for (const hole of holes || []) sh.holes.push(new THREE.Path(hole.map(p => new THREE.Vector2(p[0], p[1]))));
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}
function clear(group) {
  for (const o of [...group.children]) {
    group.remove(o);
    o.geometry && o.geometry.dispose();
    if (o.material && !o.material.shared) o.material.dispose();
  }
}
const dotTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.beginPath(); g.arc(32, 32, 27, 0, 7); g.fill(); g.lineWidth = 7; g.strokeStyle = '#c62828'; g.stroke();
  return new THREE.CanvasTexture(c);
})();

const shapeOf = (o, holes) => {
  const sh = new THREE.Shape(o.map(p => new THREE.Vector2(p[0], p[1])));
  for (const h of holes || []) if (h.length >= 3) sh.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], p[1]))));
  return sh;
};
function buildFloor() {
  clear(floorGroup);
  const sf = S.surface, o = ol(), holes = sf.holes || [];
  if (o.length >= 3 && !invalid) {
    const g = new THREE.ShapeGeometry(shapeOf(o, holes)); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x27813a, transparent: true, opacity: isBuilding() && bview === 'house' ? .25 : .45, side: THREE.DoubleSide }));
    m.position.y = 1; floorGroup.add(m);
  }
  const line = (ring, color, y) => {
    const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ring.map(p => new THREE.Vector3(p[0], y, -p[1]))), new THREE.LineBasicMaterial({ color }));
    l.renderOrder = 5; floorGroup.add(l); return l;
  };
  line(o, invalid ? 0xc62828 : 0x14401f, top());
  if (sf.fill.mix === 'zones' && sf.fill.mode !== 'manual') sf.fill.zones.forEach((z, i) => {
    const bad = selfIntersects(z.outline), on = i === editZone;
    line(z.outline, bad ? 0xc62828 : on ? 0xe65100 : 0x1565c0, top() + 1).renderOrder = 6;
  });
  holes.forEach((h, i) => { line(h, i === editHole ? 0xe65100 : 0x6a1b9a, top() + 1).renderOrder = 6; });
  const target = eo();
  if (canDots()) {
    const dots = new THREE.Points(new THREE.BufferGeometry().setFromPoints(target.map(p => new THREE.Vector3(p[0], top() + 2, -p[1]))),
      new THREE.PointsMaterial({ map: dotTex, size: 20, sizeAttenuation: false, transparent: true, alphaTest: .3, depthTest: false }));
    dots.renderOrder = 10; floorGroup.add(dots);
  }
  buildPlan(); dirty = true;
}

/* blueprint overlay (world space): every wall as a line on top of the wall slabs, the picked wall in orange */
function buildPlan() {
  clear(planGroup);
  if (!planFlat()) return;
  const y = S.building.wallHeight + 6;
  for (const w of deriveWalls(S.building)) {
    const on = S.surface.kind === 'wall' && S.surface.id === 'wall:' + w.key;
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(w.a[0], y, -w.a[1]), new THREE.Vector3(w.b[0], y, -w.b[1])]),
      new THREE.LineBasicMaterial({ color: on ? 0xe65100 : w.free ? 0x6a1b9a : w.rooms.length === 2 ? 0x1565c0 : 0x14401f }));
    l.renderOrder = 4; planGroup.add(l);
  }
}

const brickMat = new THREE.MeshStandardMaterial({ roughness: .85, metalness: 0 }); brickMat.shared = true;
const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }); pickMat.shared = true;
/* ===== BEGIN furniture / other boxes (building mode). extras.js holds the data rules (tested in Node); this is the drawing and the panel. =====
   S.extras = [{id, kind, label, note, x, y, w, d, h}] (mm, plan coordinates). Each is a translucent box on the floor with a name label.
   They never change brick counts: the floor under a box is still laid. In the exploded view a box moves with the floor of its room. */
const xs = () => S.extras || (S.extras = []);
const extrasShown = () => isBuilding() && (bview === 'plan' || bview === 'house');
const extraGroup = new THREE.Group(); scene.add(extraGroup);
const xBox = document.createElement('div'); xBox.className = 'qd-xlabels'; xBox.setAttribute('aria-hidden', 'true'); $('qd-labels').after(xBox);
const extraNodes = new Map(), extraEls = [];
const xMat = { furniture: new THREE.MeshBasicMaterial({ color: 0xe0952b, transparent: true, opacity: .38, depthWrite: false }), other: new THREE.MeshBasicMaterial({ color: 0x3c7bd9, transparent: true, opacity: .38, depthWrite: false }) };
const xLine = { furniture: new THREE.LineBasicMaterial({ color: 0xa8630a }), other: new THREE.LineBasicMaterial({ color: 0x1f4f99 }) };
for (const m of [...Object.values(xMat), ...Object.values(xLine)]) m.shared = true;
const extraOff = e => { const o = (e.room && offs['floor:' + e.room]) || [0, 0, 0], k = kEff(); return [o[0] * k, o[1] * k, o[2] * k]; };
function applyExtraFrames() {
  extraGroup.visible = extrasShown();
  for (const e of xs()) { const g = extraNodes.get(e.id), o = extraOff(e); if (g) g.position.set(o[0], o[1], o[2]); }
  dirty = true;
}
function buildExtras() {
  for (const g of extraNodes.values()) { extraGroup.remove(g); for (const o of g.children) o.geometry.dispose(); }
  extraNodes.clear();
  if (isBuilding()) for (const e of xs()) {
    const geo = new THREE.BoxGeometry(e.w, e.h, e.d); geo.translate(e.x + e.w / 2, e.h / 2 + 1, -(e.y + e.d / 2));
    const mesh = new THREE.Mesh(geo, look === 'holo' ? holoMat : xMat[e.kind]), edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), look === 'holo' ? holoLine : xLine[e.kind]);
    mesh.renderOrder = 3; const g = new THREE.Group(); g.add(mesh, edges); extraGroup.add(g); extraNodes.set(e.id, g);
  }
  applyExtraFrames();
}
function updateExtraLabels() {
  const list = extrasShown() ? xs() : [];
  while (extraEls.length < list.length) { const d = document.createElement('div'); d.className = 'qd-label qd-label--extra'; xBox.appendChild(d); extraEls.push(d); }
  extraEls.forEach((d, i) => {
    const e = list[i]; d.hidden = !e;
    if (!e) return;
    const o = extraOff(e), sp = proj(new THREE.Vector3(e.x + e.w / 2 + o[0], e.h + 2 + o[1], -(e.y + e.d / 2) + o[2]));
    d.style.left = sp[0] + 'px'; d.style.top = sp[1] + 'px'; d.classList.toggle('other', e.kind === 'other');
    if (d.textContent !== e.label) d.textContent = e.label;
  });
}
let boxGhost = null;
function drawBoxGhost() {
  if (boxGhost) { scene.remove(boxGhost); boxGhost.geometry.dispose(); boxGhost.material.dispose(); boxGhost = null; }
  if (boxDrag) {
    const { a, b } = boxDrag, w = Math.abs(a[0] - b[0]), d = Math.abs(a[1] - b[1]), g = new THREE.BoxGeometry(Math.max(w, 1), 900, Math.max(d, 1));
    g.translate(Math.min(a[0], b[0]) + w / 2, 450, -(Math.min(a[1], b[1]) + d / 2));
    boxGhost = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xe65100, transparent: true, opacity: .3, depthWrite: false })); boxGhost.renderOrder = 8; scene.add(boxGhost);
  }
  dirty = true;
}
/* ===== END furniture / other boxes (scene part) ===== */

/* corrugated metal sheet: ONE thin extruded slab per roof. The ribs are a repeating stripe texture (also used as a bump map), so there is
   no per-rib geometry. In the stripe texture u = x / 100 mm, so a rib is 100 mm wide. */
const METAL_MM = 30;   // drawn thickness of the sheet
const ribTex = (() => {
  const c = document.createElement('canvas'); c.width = 64; c.height = 4; const g = c.getContext('2d');
  for (let x = 0; x < 64; x++) { const v = Math.round(150 + 90 * Math.cos(x / 64 * 2 * Math.PI)); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, 4); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.01, 1); return t;
})();
const metalMat = new THREE.MeshStandardMaterial({ color: 0xc9d2da, metalness: .2, roughness: .45, map: ribTex, bumpMap: ribTex, bumpScale: 3 }); metalMat.shared = true;
function metalSheet(s, h) {
  const t = Math.min(METAL_MM, h), m = new THREE.Mesh(extrude(s.outline, null, t), look === 'holo' ? holoMat : metalMat);
  m.position.y = h - t; return m;
}
const nodes = new Map();      // surface id -> { group, sig, pick }: the bricks of every surface, each in its own placed group
const results = new Map();    // surface id -> { sig, res, area }: fill results, recomputed only for surfaces that changed
function fillNode(n, s, res) {
  clear(n.group);
  const h = depthOf(s);
  if (okRing(s.outline)) { // an invisible plane on the front face: this is what a click in the 3D house hits
    const pg = new THREE.ShapeGeometry(shapeOf(s.outline, s.holes)); pg.rotateX(-Math.PI / 2);
    const pm = new THREE.Mesh(pg, pickMat); pm.position.y = h; pm.userData.sid = s.id; n.group.add(pm); n.pick = pm;
  }
  if (look === 'holo' && okRing(s.outline)) n.group.add(holoEdges(s, h));
  if (isRoof(s)) { if (okRing(s.outline)) n.group.add(metalSheet(s, h)); return; }   // metal sheet: one thin ribbed slab, no bricks
  if (s.fill.mode === 'manual' && (readonly || s.id !== S.active)) { // the surface being edited draws its hand-placed bricks itself (place.js)
    const ty = typeMap();
    for (const m of s.manual || []) { const t = ty[m.type]; if (t) n.group.add(new THREE.Mesh(extrude(brickRing(t, m), null, t.height), bodyMat(t.color))); }
  }
  if (!res || res.tooMany) return;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, one = new THREE.Vector3(1, 1, 1), M = new THREE.Matrix4();
  for (const { type: t, res: r } of res.layers) {
    const base = new THREE.Color(t.color), { ang, cx, cy } = r.frame, cos = Math.cos(ang), sin = Math.sin(ang);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
    r.shapes.forEach((shape, k) => {
      const items = r.full.filter(f => f.k === k);
      if (!items.length) return;
      const mesh = new THREE.InstancedMesh(extrude(shape, null, t.height), look === 'holo' ? holoMat : brickMat, items.length);
      items.forEach((f, i) => {
        const dx = f.x - cx, dy = f.y - cy;
        M.compose(new THREE.Vector3(cx + dx * cos - dy * sin, 0, -(cy + dx * sin + dy * cos)), q, one);
        mesh.setMatrixAt(i, M);
        if (look !== 'holo') mesh.setColorAt(i, base.clone().offsetHSL(0, 0, (rnd() - .5) * .07));
      });
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      n.group.add(mesh);
    });
    const cutMat = look === 'holo' ? holoMat : new THREE.MeshStandardMaterial({ color: base.clone().offsetHSL(0, 0, .08), roughness: .85 });
    for (const c of r.cut) n.group.add(new THREE.Mesh(extrude(c.ring, c.holes, t.height), cutMat));
  }
}
function buildBricks() {
  if (!readonly) place.build();   // Q3: hand-placed bricks (manual mode) live in their own group
  const ids = new Set(S.surfaces.map(s => s.id));
  for (const [id, n] of nodes) if (!ids.has(id)) { clear(n.group); brickGroup.remove(n.group); nodes.delete(id); }
  for (const s of S.surfaces) {
    let n = nodes.get(s.id);
    if (!n) { n = { group: new THREE.Group(), sig: '', pick: null }; n.group.matrixAutoUpdate = false; brickGroup.add(n.group); nodes.set(s.id, n); }
    const c = results.get(s.id), sig = (c ? c.sig : '') + '|' + cver + '|' + (s.id === S.active ? 'a' : '') + look + readonly;
    if (n.sig !== sig) { n.sig = sig; fillNode(n, s, c && c.res); }
  }
  applyFrames();
}
/** move every surface to its place (and apart, in the exploded view), show only what the current view shows */
function applyFrames() {
  for (const s of S.surfaces) {
    const n = nodes.get(s.id);
    if (!n) continue;
    n.group.matrix.copy(frameMatrix(s, offFor(s))); n.group.matrixWorldNeedsUpdate = true; n.group.visible = visibleIn(s);
  }
  applyExtraFrames();
  const a = S.surface;
  activeFrame.matrix.copy(frameMatrix(a, offFor(a))); activeFrame.matrixWorldNeedsUpdate = true;
  dirty = true;
}

/* edge-length labels and the area label sit in the page, projected from 3D every frame */
const labelBox = $('qd-labels');
let labels = [], areaLabel = null, roomEls = [];
function buildLabels() {
  labelBox.innerHTML = ''; roomEls = [];
  labels = eo().map(() => { const d = document.createElement('div'); d.className = 'qd-label'; labelBox.appendChild(d); return d; });
  areaLabel = document.createElement('div'); areaLabel.className = 'qd-label qd-label--area'; labelBox.appendChild(areaLabel);
}
const proj = v => { v.project(camera); return [(v.x + 1) / 2 * stage.clientWidth, (1 - v.y) / 2 * stage.clientHeight]; };
const projWorld = (p, y = 0) => proj(new THREE.Vector3(p[0], y, -p[1]));
function toScreen(p, y = 0) { return proj(new THREE.Vector3(p[0], y, -p[1]).applyMatrix4(activeFrame.matrix)); }
function updateLabels() {
  const o = eo(), show = canDots();
  if (labels.length !== o.length) buildLabels();
  o.forEach((p, i) => {
    const q = o[(i + 1) % o.length], s = toScreen([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], top()), d = labels[i];
    d.style.left = s[0] + 'px'; d.style.top = s[1] + 'px';
    const t = fmtLen(Math.hypot(q[0] - p[0], q[1] - p[1]), U()); if (d.textContent !== t) d.textContent = t;
    d.hidden = !show;
  });
  const b = bbox(o), s = toScreen([b.x0 + b.w / 2, b.y0 + b.h / 2], top()), hideArea = readonly || invalid || derivedWall() || (isBuilding() && bview === 'house');
  areaLabel.style.left = s[0] + 'px'; areaLabel.style.top = s[1] + 'px';
  areaLabel.textContent = hideArea ? '' : fmtArea(polyArea(o, o === S.surface.outline ? S.surface.holes : []), U()); areaLabel.hidden = hideArea;
  const rooms = planFlat() ? S.building.rooms : [];   // blueprint: every room is named on the plan
  while (roomEls.length < rooms.length) { const d = document.createElement('div'); d.className = 'qd-label qd-label--room'; labelBox.appendChild(d); roomEls.push(d); }
  roomEls.forEach((d, i) => {
    const r = rooms[i]; d.hidden = !r;
    if (!r) return;
    const rb = bbox(r.outline), sp = projWorld([rb.x0 + rb.w / 2, rb.y0 + rb.h / 2], 0), t = r.name + ' · ' + fmtArea(polyArea(r.outline), U());
    d.style.left = sp[0] + 'px'; d.style.top = sp[1] + 'px'; if (d.textContent !== t) d.textContent = t;
    d.classList.toggle('on', r.id === S.surface.room);
  });
  updateExtraLabels();
}
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
(function tick() {
  if (explodeK !== explodeT) {   // the exploded view slides in and out
    const d = explodeT - explodeK, step = reduced ? 1 : 0.05;
    explodeK = Math.abs(d) <= step ? explodeT : explodeK + Math.sign(d) * step; applyFrames();
  }
  if (dirty && renderer) { dirty = false; camera.updateMatrixWorld(); if (blank) renderer.clear(); else renderer.render(scene, camera); updateLabels(); }
  requestAnimationFrame(tick);
})();

/* ---------- panels ---------- */
let toastTimer;
function toast(msg) {
  const t = $('qd-toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3500);
}

function renderDots() {
  const o = eo();
  $('qd-dots').innerHTML = o.map((p, i) => {
    const q = o[(i + 1) % o.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const cell = (k, v) => `<td><input data-i="${i}" data-k="${k}" value="${toField(v, U())}" inputmode="decimal" aria-label="Dot ${i + 1} ${k === 'len' ? 'distance to next dot' : k === 'x' ? 'across' : 'up'}"></td>`;
    return `<tr><th scope="row">${i + 1}</th>${cell('x', p[0])}${cell('y', p[1])}${cell('len', len)}</tr>`;
  }).join('');
}
function syncDotValues() { // keep typing focus: only touch inputs that are not being edited
  const o = eo(), rows = $('qd-dots').rows;
  if (rows.length !== o.length) return renderDots();
  o.forEach((p, i) => {
    const q = o[(i + 1) % o.length], v = { x: p[0], y: p[1], len: Math.hypot(q[0] - p[0], q[1] - p[1]) };
    for (const inp of rows[i].querySelectorAll('input')) if (inp !== document.activeElement) inp.value = toField(v[inp.dataset.k], U());
  });
}
function syncShapeFields() {
  const b = bbox(ol());
  for (const [id, v] of [['qd-w', b.w], ['qd-l', b.h]]) if ($(id) !== document.activeElement) $(id).value = toField(v, U());
}
function syncUnitLabels() {
  document.querySelectorAll('.qd-u-big').forEach(e => { e.textContent = '(' + unitName(U(), true) + ')'; });
  document.querySelectorAll('.qd-u-small').forEach(e => { e.textContent = unitName(U(), false); });
}
function renderTypes() { // the standard brick first, then the made-to-order ones
  const sel = $('qd-type'); sel.innerHTML = '';
  for (const [label, std] of [['Standard (in stock)', true], ['Made to order', false]]) {
    const g = document.createElement('optgroup'); g.label = label;
    for (const t of S.types) if (isStandard(t) === std) { const o = document.createElement('option'); o.value = t.id; o.disabled = !okHere(t); o.textContent = t.name + (o.disabled ? NOT_FOR_WALLS : ''); g.appendChild(o); }
    if (g.children.length) sel.appendChild(g);
  }
  sel.value = typeOf().id;
}
function syncBrickFields() {
  const t = typeOf(), f = S.surface.fill;
  $('qd-type').value = t.id; $('qd-color').value = t.color;
  $('qd-height').value = toField(t.height, U(), false);
  $('qd-spacing').value = toField(f.spacing, U(), false);
  $('qd-angle').value = f.angle;
  $('qd-mode').value = f.mode; $('qd-pattern').value = f.pattern;
  const cells = t.cells || [], solved = cells.length > 0;
  $('qd-pattern-wrap').hidden = f.mode !== 'pattern' || solved;
  $('qd-cell-wrap').hidden = !solved || (f.mode !== 'tessellate' && f.mode !== 'pattern');
  $('qd-cell').innerHTML = cells.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join('');
  $('qd-cell').value = Math.min(f.cell | 0, Math.max(0, cells.length - 1));
  const b = bbox(t.outline), rectLike = t.outline.length === 4;
  $('qd-lay-note').textContent = f.mode === 'manual' ? `You place every brick yourself, so nothing is laid for you. Brick size ${fmtLen(b.w, U(), false)} x ${fmtLen(b.h, U(), false)} x ${fmtLen(t.height, U(), false)}` :
    f.mode === 'pattern' && !rectLike && !solved ? 'Patterns need a rectangular brick. This one is laid as running bond.' :
    f.mode === 'tessellate' && !t.lattice && !rectLike && !solved ? (t.cellMsg || 'This shape has no interlock, so it is laid on a straight grid. Check the gaps.') :
    solved && (f.mode === 'tessellate' || f.mode === 'pattern') ? 'These bricks interlock with each other. Pick another choice to change how they fit together.' :
    f.mode === 'tessellate' && rectLike ? 'Plain rectangles interlock as running bond. Try the hexagon or the I-shaped brick.' :
    `Brick size ${fmtLen(b.w, U(), false)} x ${fmtLen(b.h, U(), false)} x ${fmtLen(t.height, U(), false)}`;
  renderMix(); renderWallWarn();
}

const KINDS = { floor: 'Floor', wall: 'Wall', roof: 'Metal sheet roof' };
function updateSummary() {
  const sf = S.surface, o = ol(), b = isBuilding(), wallMode = !b && sf.kind === 'wall', bb = bbox(o), cur = results.get(sf.id);
  const area = cur ? (cur.res && cur.res.areaMm2 != null ? cur.res.areaMm2 : cur.area) : polyArea(o, sf.holes);
  $('qd-shape-sum').textContent = invalid ? '' : wallMode ? `Wall ${fmtLen(bb.w, U())} long, ${fmtLen(bb.h, U())} high. Area ${fmtArea(area, U())}, doors and windows taken off.` :
    `${b ? KINDS[sf.kind] || 'Floor' : 'Floor'} area ${fmtArea(polyArea(o, sf.kind === 'floor' || sf.kind === 'roof' ? [] : sf.holes), U())}. Edges add up to ${fmtLen(perimeter(o), U())}.`;
  $('qd-shape-warn').hidden = !invalid;
  const sums = { floor: 0, wall: 0, roof: 0 };
  for (const s of S.surfaces) { const c = results.get(s.id); if (c) sums[s.kind] = (sums[s.kind] || 0) + c.area; }
  $('qd-bsum').textContent = !b ? '' : `${S.building.rooms.length} room${S.building.rooms.length === 1 ? '' : 's'}, ${S.surfaces.filter(s => s.kind === 'wall').length} walls. Floor ${fmtArea(sums.floor, U())}, walls ${fmtArea(sums.wall, U())} (openings taken off), metal sheet roofs ${fmtArea(sums.roof, U())}.`;
  const box = $('qd-est'); box.className = 'qd-est';
  if (invalid) { box.innerHTML = `<p>${b ? 'A room outline crosses itself. Move a dot to see the summary.' : 'Fix the outline to see the summary.'}</p>`; return; }
  const list = b ? S.surfaces : [sf], parts = [], roofs = [], perType = {}, names = {}, total = { full: 0, cut: 0 };
  let many = false, totalArea = 0;
  for (const t of S.types) names[t.id] = t;
  for (const s of list) {
    const c = results.get(s.id);
    if (!c || !c.res) continue;
    if (isRoof(s)) { roofs.push({ s, a: c.area }); continue; }   // metal sheet: area only, never bricks
    if (c.res.tooMany) { many = true; continue; }
    const a = c.res.areaMm2 != null ? c.res.areaMm2 : c.area;
    parts.push({ s, a, counts: c.res.counts, full: c.res.total.full, cut: c.res.total.cut }); totalArea += a;
    total.full += c.res.total.full; total.cut += c.res.total.cut;
    for (const id in c.res.counts) { const p = perType[id] || (perType[id] = { id, used: 0, full: 0, cut: 0 }); p.full += c.res.counts[id].full; p.cut += c.res.counts[id].cut; p.used += c.res.counts[id].full + c.res.counts[id].cut; }
  }
  if (many) { box.innerHTML = '<p>That is too many bricks to show. Make the surface smaller or the bricks bigger.</p>'; return; }
  if (!parts.length) { box.innerHTML = '<p>Fix the outline to see the summary.</p>'; return; }
  const n = v => v.toLocaleString('en-IN'), types = Object.values(perType), row = (a, b, cls = '') => `<tr class="${cls}"><td>${a}</td><td>${b}</td></tr>`;
  box.innerHTML = `<p class="qd-big">${n(total.full + total.cut)} bricks</p>
    <p class="qd-range">Laid over ${fmtArea(totalArea, U())}${b ? ` in ${parts.length} parts` : ''}.</p>
    ${types.length > 1 ? `<p class="qd-mixline">Mix, bricks laid: ${esc(mixSummary(types, Object.fromEntries(S.types.map(t => [t.id, t.name]))))}</p>` : ''}
    <table><tbody>
      ${row(`Bricks: ${n(total.full)} whole + ${n(total.cut)} cut`, n(total.full + total.cut))}
      ${types.map(p => row(`<span class="qd-sw" style="background:${esc(names[p.id].color)}"></span>${esc(names[p.id].name)}${isStandard(names[p.id]) ? '' : ' (made to order)'}: ${n(p.full)} whole + ${n(p.cut)} cut`, n(p.used))).join('')}
      ${roofs.length ? row('Metal sheet roof (no bricks)', fmtArea(roofs.reduce((t, r) => t + r.a, 0), U())) : ''}
    </tbody></table>
    ${b ? `<table class="qd-surfs"><caption>Each part of the building</caption><thead><tr><th scope="col">Part</th><th scope="col">Area</th><th scope="col">Bricks (whole + cut)</th></tr></thead><tbody>${
      parts.map(p => `<tr><td><button type="button" class="qd-link" data-sid="${esc(p.s.id)}">${esc(p.s.name)}</button></td><td>${fmtArea(p.a, U())}</td><td>${n(p.full)} + ${n(p.cut)}</td></tr>`).join('')}${
      roofs.map(r => `<tr><td><button type="button" class="qd-link" data-sid="${esc(r.s.id)}">Metal sheet roof${S.building.rooms.length > 1 ? ': ' + esc(r.s.name.replace(/ roof$/, '')) : ''}</button></td><td>${fmtArea(r.a, U())}</td><td>Metal sheet, no bricks</td></tr>`).join('')}</tbody></table>` : ''}
    ${b && xs().length ? `<table class="qd-surfs qd-xsum"><caption>Furniture and other (the floor under them is still laid)</caption><thead><tr><th scope="col">Item</th><th scope="col">Size (across x deep x high)</th></tr></thead><tbody>${
      xs().map(e => `<tr><td>${esc(e.label)} <span class="qd-note">(${e.kind})</span>${e.note ? `<br><span class="qd-note">${esc(e.note)}</span>` : ''}</td><td>${fmtLen(e.w, U())} x ${fmtLen(e.d, U())} x ${fmtLen(e.h, U())}</td></tr>`).join('')}</tbody></table>` : ''}`;
}

/* ---------- laying + redraw ---------- */
const typeMap = () => Object.fromEntries(S.types.map(t => [t.id, t]));
/** the bricks of one surface. Cached: only a surface whose outline, openings, fill or bricks changed is laid again. */
function resultOf(s) {
  const sig = JSON.stringify([s.outline, s.holes, s.fill, s.manual, gver]), c = results.get(s.id);
  if (c && c.sig === sig) return c.res;
  const bad = !okRing(s.outline) || selfIntersects(s.outline);
  let res = null, area = 0;
  if (!bad) {
    const surf = { ...s, holes: fitHoles(s.outline, s.holes || []) };   // an opening that sticks out of the wall is cut to the wall
    area = polyArea(surf.outline, surf.holes);
    res = isRoof(s) ? fillMix(surf, S.types, s.fill) : s.fill.mode === 'manual' ? manualResult(s.manual, typeMap()) : fillMix(surf, S.types, s.fill);   // Q3: manual mode = only hand-placed bricks. A roof is metal: fillMix gives it no bricks, whatever an old draft's fill says
  }
  results.set(s.id, { sig, res, area });
  return res;
}
/** building mode: walls, floors and roofs follow the rooms; the visitor's edits to them are kept */
function syncDerived() {
  if (!isBuilding() || S.building.rooms.some(r => !okRing(r.outline) || selfIntersects(r.outline))) return;
  if (!readonly) S.extras = xs().map(e => cleanExtra(e, S.building.rooms) || e);   // which room a box is in follows the rooms
  const was = S.surface || {}, depth = f => (S.types.find(t => t.id === (f.types || [])[0]) || S.types[0]).height;
  S.surfaces = buildSurfaces({ building: S.building, surfaces: S.surfaces }, { fill: freshFill, thick: depth });
  offs = explodeOffsets(S.surfaces, S.building, 1, Math.max(...S.types.map(t => t.height)));
  if (!S.surfaces.some(s => s.id === S.active)) {
    // the picked wall moved with its room: find it again by name, else fall back to the first floor
    const again = S.surfaces.find(s => s.name === was.name) || S.surfaces.find(s => s.kind === 'floor') || S.surfaces[0];
    S.active = again.id; editZone = editHole = null;
  }
}
let raf = 0, surfKey = '';
function recompute() {
  raf = 0;
  const sf0 = S.surface;
  invalid = isBuilding() ? S.building.rooms.some(r => !okRing(r.outline) || selfIntersects(r.outline)) : !okRing(sf0.outline) || selfIntersects(sf0.outline);
  if (!invalid) syncDerived();
  enforceWalls();
  const sf = S.surface, ids = new Set(S.surfaces.map(s => s.id));
  for (const id of [...results.keys()]) if (!ids.has(id)) results.delete(id);
  for (const s of S.surfaces) resultOf(s);
  const c = results.get(sf.id);
  result = invalid || !c ? null : c.res;
  topH = Math.max(typeOf().height, ...(result ? result.layers.map(l => l.type.height) : [0])) + 4;
  buildFloor(); buildBricks(); buildExtras(); updateSummary(); renderMixNote();
  const key = S.surfaces.map(s => s.id + s.name).join('|') + '|' + S.active;
  if (key !== surfKey) { surfKey = key; renderBuildingUI(); }
}
const schedule = () => { if (!raf) raf = requestAnimationFrame(recompute); };
function shapeChanged(structural) {
  save();
  if (structural) { renderDots(); buildLabels(); if (isBuilding()) renderBuildingUI(); } else syncDotValues();
  syncShapeFields(); buildFloor(); schedule();
}
function everythingChanged() {
  if (isBuilding() && !invalid) syncDerived();
  enforceWalls();
  syncModeUI(); syncUnitLabels(); renderTypes(); syncBrickFields(); renderDots(); syncShapeFields(); buildLabels(); renderBuildingUI(); renderExtras(); save(); recompute(); dirty = true;
}

/* ---------- dot editing on the surface being edited ---------- */
const ray = new THREE.Raycaster(), flat0 = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3(), invM = new THREE.Matrix4();
function aimRay(e) {
  const r = canvas.getBoundingClientRect();
  camera.updateMatrixWorld();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
}
/** pointer -> [x, y] in mm on the surface being edited (its own plane: the floor, or the wall seen from the front), unsnapped */
function localHit(e) {
  aimRay(e);
  const q = ray.ray.clone().applyMatrix4(invM.copy(activeFrame.matrix).invert());
  return q.intersectPlane(flat0, hit) ? [hit.x, -hit.z] : null;
}
function ground(e) {
  const p = localHit(e);
  return p && [clamp(snap(p[0]), -100000, 100000), clamp(snap(p[1]), -100000, 100000)];
}
/** pointer -> plan [x, y] on the ground (blueprint view) */
function planHit(e) { aimRay(e); return ray.ray.intersectPlane(flat0, hit) ? [hit.x, -hit.z] : null; }
const local = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function pickDot(e) {
  const [x, y] = local(e); let best = -1, bd = 16;
  eo().forEach((p, i) => { const s = toScreen(p, top()), d = Math.hypot(s[0] - x, s[1] - y); if (d < bd) { bd = d; best = i; } });
  return best;
}
function nearestEdge(e) {
  const [x, y] = local(e), o = eo(); let best = -1, bd = Infinity; // always the nearest edge, so a new dot never makes the outline cross itself
  o.forEach((p, i) => {
    const a = toScreen(p, top()), b = toScreen(o[(i + 1) % o.length], top()), dx = b[0] - a[0], dy = b[1] - a[1];
    const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
let drag = -1, down = null;
canvas.addEventListener('pointerdown', e => {
  if (readonly) return;   // the orbit controls still work
  if (e.button === 2) { down = { x: e.clientX, y: e.clientY, right: true }; return; }
  if (e.button !== 0) return;
  if (drawBox) {   // blueprint: drag out a furniture / other box
    const p = bview === 'plan' && planHit(e);
    if (!p) return;
    const q = [snap(p[0]), snap(p[1])]; boxDrag = { a: q, b: q };
    controls.enabled = false; canvas.setPointerCapture(e.pointerId); e.preventDefault(); drawBoxGhost(); return;
  }
  const i = canDots() && !drawWall ? pickDot(e) : -1;
  if (i >= 0) { drag = i; controls.enabled = false; canvas.setPointerCapture(e.pointerId); e.preventDefault(); return; }
  down = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointermove', e => {
  if (boxDrag) {
    const p = planHit(e);
    if (p) { boxDrag.b = [snap(p[0]), snap(p[1])]; drawBoxGhost(); $('qd-hint').textContent = `${fmtLen(Math.abs(boxDrag.b[0] - boxDrag.a[0]), U())} x ${fmtLen(Math.abs(boxDrag.b[1] - boxDrag.a[1]), U())}. Let go to make the box.`; }
    return;
  }
  if (drag >= 0) {
    const p = ground(e);
    if (p) { eo()[drag] = p; shapeChanged(false); }
  } else if (canDots() && !drawWall) canvas.style.cursor = pickDot(e) >= 0 ? 'grab' : 'crosshair';
});
canvas.addEventListener('pointerup', e => {
  if (boxDrag) {
    const { a, b } = boxDrag; boxDrag = null; controls.enabled = true; drawBoxGhost();
    if (Math.abs(a[0] - b[0]) < 100 || Math.abs(a[1] - b[1]) < 100) { $('qd-hint').textContent = hintFor(); return toast('That box is too small. Drag a bigger rectangle.'); }
    return addExtra(a, b);
  }
  if (drag >= 0) { drag = -1; controls.enabled = true; shapeChanged(true); return; }
  if (!down || down.right || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
  down = null;
  if (clickBuilding(e)) return;
  if (!canDots()) return;
  const p = ground(e), o = eo();
  if (!p) return;
  if (o.length >= 60) return toast('That is plenty of dots');
  const edge = nearestEdge(e);
  o.splice(edge >= 0 ? edge + 1 : o.length, 0, p);
  shapeChanged(true);
});
canvas.addEventListener('contextmenu', e => {
  e.preventDefault();
  const moved = down && down.right && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5;
  down = null;
  if (!canDots() || moved) return;
  const i = pickDot(e), o = eo();
  if (i < 0) return;
  if (o.length <= 3) return toast('An outline needs at least 3 dots');
  o.splice(i, 1); shapeChanged(true);
});

/* ---------- the numbers table ---------- */
function parseSigned(s) { const neg = /^\s*-/.test(s), v = parseLen(s.replace(/^\s*-/, ''), U(), true); return v == null ? null : neg ? -v : v; }
$('qd-dots').addEventListener('change', e => {
  const el = e.target, i = +el.dataset.i, k = el.dataset.k, o = eo(), v = parseSigned(el.value);
  if (v == null || Math.abs(v) > 100000) { toast('Could not read that number'); return shapeChanged(true); }
  if (k === 'x') o[i][0] = Math.round(v); else if (k === 'y') o[i][1] = Math.round(v);
  else {
    const p = o[i], j = (i + 1) % o.length, q = o[j];
    if (v <= 0) { toast('A side must be longer than zero'); return shapeChanged(true); }
    const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy), ux = d ? dx / d : 1, uy = d ? dy / d : 0;
    o[j] = [Math.round(p[0] + ux * v), Math.round(p[1] + uy * v)];
  }
  shapeChanged(true);
});
const wallShape = (name, w, h) => {
  const R = v => Math.round(v / 10) * 10;
  const pts = name === 'gable' ? [[0, 0], [w, 0], [w, h * .7], [w / 2, h], [0, h * .7]] : name === 'lean' ? [[0, 0], [w, 0], [w, h], [0, h * .6]] : rect(0, 0, w, h);
  return pts.map(([x, y]) => [R(x), R(y)]);
};
const refit = () => { const sf = S.surface; if (sf.kind === 'wall') sf.holes = fitHoles(sf.outline, sf.holes); };
for (const id of ['qd-w', 'qd-l']) $(id).addEventListener('change', () => {
  if (editZone != null || editHole != null) setEdit(null);
  const w = parseLen($('qd-w').value, U(), true), h = parseLen($('qd-l').value, U(), true), o = ol(), b = bbox(o);
  if (!w || !h || w > 100000 || h > 100000) { toast('Could not read that number'); return syncShapeFields(); }
  setOl(o.map(([x, y]) => [Math.round(b.x0 + (x - b.x0) * w / (b.w || 1)), Math.round(b.y0 + (y - b.y0) * h / (b.h || 1))]));
  refit(); shapeChanged(true); frame();
});
document.querySelectorAll('[data-shape],[data-wshape]').forEach(btn => btn.addEventListener('click', () => {
  if (editZone != null || editHole != null) setEdit(null);
  const wall = btn.dataset.wshape != null, w = parseLen($('qd-w').value, U(), true) || (wall ? 4800 : 4000), h = parseLen($('qd-l').value, U(), true) || (wall ? 2400 : 3000);
  setOl(wall ? wallShape(btn.dataset.wshape, clamp(w, 300, 100000), clamp(h, 300, 100000)) : presetShape(btn.dataset.shape, clamp(w, 300, 100000), clamp(h, 300, 100000)));
  refit(); shapeChanged(true); frame();
}));

/* ---------- brick + fill controls ---------- */
const fill = () => S.surface.fill;
$('qd-type').addEventListener('change', e => { const v = e.target.value; fill().types = mixOf() === 'none' ? [v] : [v, ...fill().types.filter(x => x !== v)]; syncBrickFields(); save(); recompute(); });
$('qd-color').addEventListener('input', e => { typeOf().color = e.target.value; cver++; save(); buildBricks(); });
$('qd-height').addEventListener('change', e => {
  const v = parseLen(e.target.value, U(), false);
  if (!v || v < 10 || v > 300) toast('Thickness must be between 10 and 300 mm'); else { typeOf().height = v; cver++; }
  syncBrickFields(); save(); recompute();
});
$('qd-spacing').addEventListener('change', e => {
  const v = parseLen(e.target.value, U(), false);
  if (v == null || v > 50) toast('The gap must be between 0 and 50 mm'); else fill().spacing = v;
  syncBrickFields(); save(); recompute();
});
$('qd-angle').addEventListener('change', e => {
  const v = parseFloat(e.target.value);
  if (!Number.isFinite(v)) toast('Could not read that number'); else fill().angle = clamp(v, -180, 180);
  syncBrickFields(); save(); recompute();
});
$('qd-mode').addEventListener('change', e => { fill().mode = e.target.value; syncBrickFields(); save(); recompute(); });
$('qd-pattern').addEventListener('change', e => { fill().pattern = e.target.value; save(); recompute(); });
$('qd-cell').addEventListener('change', e => { fill().cell = +e.target.value || 0; save(); recompute(); });

/* ---------- mixing bricks: zones, patches, patterns ---------- */
const mixOf = () => fill().mix || 'none';
const siblings = t => S.types.filter(x => x.id !== t.id && okHere(x) && sharedFootprint([t, x]));
const MODES = [['repeat', 'Grid'], ['bond', 'Running bond'], ['tessellate', 'Tessellate'], ['herringbone', 'Herringbone'], ['basketweave', 'Basket weave']];
const modeOf = f => (f.mode === 'pattern' ? f.pattern : f.mode);
const setMode = (f, v) => { if (v === 'herringbone' || v === 'basketweave') { f.mode = 'pattern'; f.pattern = v; } else f.mode = v; };
const typeOpts = sel => S.types.map(t => `<option value="${esc(t.id)}"${t.id === sel ? ' selected' : ''}${okHere(t) ? '' : ' disabled'}>${esc(t.name)}${okHere(t) ? '' : NOT_FOR_WALLS}</option>`).join('');
const gapOf = t => (t.gap != null ? t.gap : fill().spacing);
const SHARED_GAP = 'In patches and patterns all bricks share the first brick grid, so its gap is used.';
function typeRows(list, parts) { // colour, name, parts (patches only) and own gap for each brick in the mix
  return `<table class="qd-mixtab"><thead><tr><th scope="col">Colour</th><th scope="col">Brick</th>${parts ? '<th scope="col">Parts</th>' : ''}<th scope="col">Gap <span class="qd-u-small">${unitName(U(), false)}</span></th></tr></thead><tbody>` +
    list.map((t, i) => `<tr data-t="${esc(t.id)}"><td><input type="color" data-k="color" value="${esc(t.color)}" aria-label="Colour of ${esc(t.name)}"></td><td>${esc(t.name)}</td>` +
      (parts ? `<td><input data-k="parts" inputmode="numeric" size="3" value="${fill().ratio[t.id] || 0}" aria-label="Parts of ${esc(t.name)}"></td>` : '') +
      `<td><input data-k="gap" inputmode="decimal" size="4" value="${toField(gapOf(t), U(), false)}" aria-label="Gap for ${esc(t.name)}"${i ? ` disabled title="${SHARED_GAP}"` : ''}></td></tr>`).join('') + '</tbody></table>';
}
function renderMix() {
  const f = fill(), mix = mixOf(), main = typeOf(), sib = siblings(main);
  const man = f.mode === 'manual';   // manual mode: you place every brick, so the mix choices are hidden
  $('qd-mix').value = mix; $('qd-mix').closest('label').hidden = man; $('qd-mix-ui').hidden = mix === 'none' || man;
  for (const k of ['patches', 'pattern', 'zones']) $('qd-mix-' + k).hidden = mix !== k;
  $('qd-mode-wrap').hidden = mix === 'pattern' && f.motif !== 'course' && f.motif !== 'ring' && !man;
  if (mix === 'patches') {
    $('qd-mix-rows').innerHTML = typeRows([main, ...sib], true);
    $('qd-seed').hidden = sib.length === 0;
  } else if (mix === 'pattern') {
    const acc = S.types.find(t => t.id === f.types[1]) || sib[0];
    $('qd-motif').innerHTML = MOTIFS.map(m => `<option value="${m.id}"${m.id === f.motif ? ' selected' : ''}>${esc(m.name)}</option>`).join('');
    $('qd-motif-n-wrap').hidden = f.motif !== 'course'; $('qd-motif-n').value = f.motifN;
    $('qd-ring-n-wrap').hidden = f.motif !== 'ring'; $('qd-ring-n').value = f.ringN;
    $('qd-accent').innerHTML = sib.map(t => `<option value="${esc(t.id)}"${acc && t.id === acc.id ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
    $('qd-accent-wrap').hidden = sib.length === 0;
    $('qd-pat-rows').innerHTML = typeRows(acc ? [main, acc] : [main], false);
  } else if (mix === 'zones') {
    $('qd-zones').innerHTML = f.zones.map((z, i) => {
      const zt = S.types.find(t => t.id === z.fill.types[0]) || main;
      return `<div class="qd-zone${i === editZone ? ' on' : ''}" data-z="${i}"><strong>Zone ${i + 1}</strong>
        <label>Brick <select data-k="type">${typeOpts(zt.id)}</select></label>
        <label>Laid <select data-k="mode">${MODES.map(([v, n]) => `<option value="${v}"${v === modeOf(z.fill) ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Colour <input type="color" data-k="color" value="${esc(zt.color)}"></label>
        <label>Gap <input data-k="gap" inputmode="decimal" size="4" value="${toField(gapOf(zt), U(), false)}"></label>
        <span class="qd-row"><button type="button" class="qd-chip" data-act="edit" aria-pressed="${i === editZone}">${i === editZone ? 'Done drawing' : 'Draw its corners'}</button>
        <button type="button" class="qd-chip" data-act="del">Remove</button></span></div>`;
    }).join('');
    $('qd-zones-empty').hidden = f.zones.length > 0;
  }
  renderMixNote();
}
function renderMixNote() { // why a mix did not apply, shown under the mix controls
  const mix = mixOf(), w = $('qd-mix-warn'), n = result && result.note, sib = siblings(typeOf());
  let msg = '';
  if ((mix === 'patches' || mix === 'pattern') && !sib.length) msg = 'No other brick has the same shape as this one, so it cannot be mixed in patches or patterns. Design a second brick with the same shape, or use zones.';
  else if (n === 'footprint') msg = 'These bricks are different shapes, so they cannot share one grid. Use zones instead.';
  else if (n === 'motif') msg = 'This pattern needs ' + (MOTIFS.find(m => m.id === fill().motif) || {}).needs + '. Pick another pattern.';
  else if (mix === 'patches' && result && Object.keys(result.counts).length < 2) msg = 'Give at least two bricks some parts to see patches.';
  else if (mix === 'pattern' && fill().motif === 'ring' && result && !result.tooMany && result.layers.length && Object.keys(result.counts).length < 2) msg = 'The border does not show: the floor is too small for a border that wide, or it is all border. Try a narrower border.';
  else if (mix === 'pattern' && result && !result.tooMany && result.layers.length && Object.keys(result.counts).length < 2) msg = 'This pattern cannot be laid with this brick and gap, so only the first brick shows. Basket weave needs a brick twice as long as it is wide, joint included.';
  w.hidden = !msg; w.textContent = msg;
  $('qd-mix-zonebtn').hidden = !(msg && mix !== 'zones');
}
function setEdit(i) {
  editZone = i; editHole = null; editOn = true; $('qd-edit').setAttribute('aria-pressed', 'true'); $('qd-hint').hidden = false; editRefresh();
}
function setHole(i) { editHole = i; editZone = null; editOn = true; $('qd-edit').setAttribute('aria-pressed', 'true'); $('qd-hint').hidden = false; editRefresh(); }
function editRefresh() { $('qd-hint').textContent = hintFor(); syncModeUI(); renderDots(); buildLabels(); buildFloor(); renderMix(); renderOpenings(); dirty = true; }
function startMix(mix) {
  const f = fill(), main = typeOf(), sib = siblings(main);
  if (editZone != null) setEdit(null);
  f.mix = mix; f.types = [main.id, ...f.types.filter(x => x !== main.id)];
  if (mix === 'patches') {
    if (!Object.values(f.ratio).some(n => n > 0)) f.ratio = { [main.id]: 10, ...(sib[0] ? { [sib[0].id]: 2 } : {}) };
    f.ratio[main.id] = f.ratio[main.id] || 10;
    f.types = [main.id, ...sib.map(t => t.id).filter(id => f.ratio[id] > 0)];
  }
  if (mix === 'pattern') {
    f.types = [main.id, ...(sib[0] ? [sib[0].id] : [])];
    if (f.motif === 'flower' && !(main.lattice && main.lattice.uniform)) f.motif = 'course';
  }
  if (mix === 'zones' && !f.zones.length) addZone();
  syncBrickFields(); save(); recompute();
}
function addZone() {
  const f = fill(), b = bbox(ol()), R = v => Math.round(v / 10) * 10, x = b.x0 + b.w * .25, y = b.y0 + b.h * .25, w = b.w * .5, h = b.h * .5;
  const other = (S.types.find(t => t.id !== typeOf().id) || typeOf()).id;
  f.zones.push({ outline: [[R(x), R(y)], [R(x + w), R(y)], [R(x + w), R(y + h)], [R(x), R(y + h)]], fill: { mode: 'repeat', types: [other], spacing: f.spacing, angle: 0, pattern: 'herringbone', cell: 0 } });
  setEdit(f.zones.length - 1);
}
$('qd-mix').addEventListener('change', e => startMix(e.target.value));
$('qd-mix-zonebtn').addEventListener('click', () => startMix('zones'));
$('qd-zone-add').addEventListener('click', () => { addZone(); save(); recompute(); });
$('qd-zones').addEventListener('click', e => {
  const b = e.target.closest('button'), row = e.target.closest('[data-z]');
  if (!b || !row) return;
  const i = +row.dataset.z, f = fill();
  if (b.dataset.act === 'edit') setEdit(editZone === i ? null : i);
  else if (b.dataset.act === 'del') { if (editZone != null) setEdit(null); f.zones.splice(i, 1); renderMix(); save(); recompute(); }
});
$('qd-zones').addEventListener('change', e => {
  const row = e.target.closest('[data-z]'), z = row && fill().zones[+row.dataset.z], k = e.target.dataset.k;
  if (!z) return;
  const t = S.types.find(x => x.id === z.fill.types[0]) || typeOf();
  if (k === 'type') { z.fill.types = [e.target.value]; z.fill.cell = 0; }
  else if (k === 'mode') setMode(z.fill, e.target.value);
  else if (k === 'gap') { const v = parseLen(e.target.value, U(), false); if (v == null || v > 50) toast('The gap must be between 0 and 50 mm'); else { t.gap = v; gver++; } }
  renderMix(); save(); recompute();
});
$('qd-zones').addEventListener('input', e => {
  if (e.target.dataset.k !== 'color') return;
  const z = fill().zones[+e.target.closest('[data-z]').dataset.z], t = z && S.types.find(x => x.id === z.fill.types[0]);
  if (t) { t.color = e.target.value; cver++; save(); buildBricks(); }
});
function rowsChanged(e) { // colour, parts and gap of the bricks in a patches / pattern table
  const row = e.target.closest('[data-t]'), t = row && S.types.find(x => x.id === row.dataset.t), k = e.target.dataset.k, f = fill();
  if (!t) return;
  if (k === 'color') { if (e.type === 'input') { t.color = e.target.value; cver++; save(); buildBricks(); } return; }
  if (e.type !== 'change') return;
  if (k === 'gap') { const v = parseLen(e.target.value, U(), false); if (v == null || v > 50) toast('The gap must be between 0 and 50 mm'); else { t.gap = v; gver++; } }
  if (k === 'parts') {
    const n = Math.round(+e.target.value); f.ratio[t.id] = Number.isFinite(n) ? clamp(n, 0, 100000) : 0;
    const main = typeOf();
    f.types = [main.id, ...siblings(main).map(x => x.id).filter(id => f.ratio[id] > 0)];
  }
  renderMix(); save(); recompute();
}
for (const id of ['qd-mix-rows', 'qd-pat-rows']) { $(id).addEventListener('change', rowsChanged); $(id).addEventListener('input', rowsChanged); }
$('qd-seed').addEventListener('click', () => { fill().seed = (fill().seed | 0) + 1; save(); recompute(); });
$('qd-motif').addEventListener('change', e => { fill().motif = e.target.value; renderMix(); save(); recompute(); });
$('qd-motif-n').addEventListener('change', e => { const n = Math.round(+e.target.value); if (n >= 2 && n <= 50) fill().motifN = n; else toast('Use a number from 2 to 50'); renderMix(); save(); recompute(); });
$('qd-ring-n').addEventListener('change', e => { const n = Math.round(+e.target.value); if (n >= 1 && n <= 20) fill().ringN = n; else toast('Use a number from 1 to 20'); renderMix(); save(); recompute(); });
$('qd-accent').addEventListener('change', e => { fill().types = [typeOf().id, e.target.value]; renderMix(); save(); recompute(); });

/* ---------- toolbar + settings ---------- */
$('qd-edit').addEventListener('click', e => {
  editOn = !editOn; e.currentTarget.setAttribute('aria-pressed', editOn);
  canvas.style.cursor = editOn ? 'crosshair' : 'grab'; syncModeUI(); buildFloor(); dirty = true;
});
$('qd-view').addEventListener('click', e => {
  topView = !topView; e.currentTarget.setAttribute('aria-pressed', topView); controls.enableRotate = !topView; frame();
});
// The request form is a separate dialog (built later). It listens for this event and calls preventDefault() to say it took over.
// summary(): brick counts and areas per surface, no prices. snapshot(): renders now, so the canvas can be copied in the same frame.
function requestSummary() {
  const surfaces = [], perType = {};
  for (const s of (isBuilding() ? S.surfaces : [S.surface])) {
    const c = results.get(s.id);
    if (!c || !c.res || c.res.tooMany) continue;
    if (isRoof(s)) { surfaces.push({ id: s.id, name: s.name, areaMm2: c.area, material: 'metal', counts: {} }); continue; }   // metal sheet: no bricks
    surfaces.push({ id: s.id, name: s.name, areaMm2: c.res.areaMm2 != null ? c.res.areaMm2 : c.area, counts: c.res.counts });
    for (const id in c.res.counts) { const p = perType[id] || (perType[id] = { id, used: 0, cut: 0 }); p.cut += c.res.counts[id].cut; p.used += c.res.counts[id].full + c.res.counts[id].cut; }
  }
  const types = Object.values(perType);
  return { surfaces, estimate: { bricks: types.reduce((n, p) => n + p.used, 0), perType: types } };
}
$('qd-request').addEventListener('click', () => {
  const snapshot = () => { if (renderer) { camera.updateMatrixWorld(); renderer.render(scene, camera); } return canvas; };
  if (document.dispatchEvent(new CustomEvent('qd:request', { cancelable: true, detail: { design: S, summary: requestSummary, snapshot } }))) toast('The request form is not ready yet. Please call us and we will take your design.');
});
$('qd-reset').addEventListener('click', () => {
  if (!confirm('Start again with a plain rectangle? Your changes will be lost.')) return;
  place.off(); S = fresh(); applyCatalogue(S.types, CAT); editZone = editHole = null; drawWall = null; topView = false; bview = prevView = 'plan'; explodeK = explodeT = 0; results.clear();
  everythingChanged(); frame();
});
const dlgSet = $('qd-dlg-settings');
$('qd-settings').addEventListener('click', () => {
  dlgSet.querySelector(`[name=units][value=${U()}]`).checked = true;
  dlgSet.querySelector(`[name=mode][value=${S.mode}]`).checked = true;
  dlgSet.showModal();
});
dlgSet.addEventListener('close', () => {
  const u = dlgSet.querySelector('[name=units]:checked'), m = dlgSet.querySelector('[name=mode]:checked');
  if (u && u.value !== S.units) { S.units = u.value; everythingChanged(); }
  if (m && m.value !== S.mode) switchMode(m.value);
});

/* ---------- design your own brick (small 2D editor in a dialog) ---------- */
const bd = { pts: [], drag: -1 }, svg = $('qd-brick-svg'), dlgBrick = $('qd-dlg-brick');
const sy = y => 400 - y;
function bdDraw() {
  if (bd.rep && bd.rep !== JSON.stringify(bd.pts)) repairUi('off');   // any edit of the dots withdraws the repair offer
  let h = '';
  for (let g = 50; g < 400; g += 50) h += `<path d="M${g} 0V400M0 ${g}H400" stroke="#dde5d8" stroke-width=".6"/>`;
  h += `<polygon points="${bd.pts.map(p => p[0] + ',' + sy(p[1])).join(' ')}" fill="${esc($('qd-brick-color').value)}" fill-opacity=".6" stroke="#14401f" stroke-width="1.5"/>`;
  if (bd.proposal) h += `<polygon points="${bd.proposal.map(p => p[0] + ',' + sy(p[1])).join(' ')}" fill="#1565c0" fill-opacity=".22" stroke="#1565c0" stroke-width="2" stroke-dasharray="6 4"/>`;   // 'Make it interlock' preview
  bd.pts.forEach((p, i) => { h += `<circle data-i="${i}" cx="${p[0]}" cy="${sy(p[1])}" r="7" fill="#fff" stroke="#c62828" stroke-width="2"/>`; });
  svg.innerHTML = h;
  const b = bd.pts.length ? bbox(bd.pts) : { w: 0, h: 0 }, bad = bd.pts.length < 3 || selfIntersects(bd.pts);
  $('qd-brick-size').textContent = `Brick size ${fmtLen(b.w, U(), false)} x ${fmtLen(b.h, U(), false)}`;
  const w = $('qd-brick-warn'); w.hidden = !bad; w.textContent = bd.pts.length < 3 ? 'A brick needs at least 3 dots.' : 'The edges cross each other. Move a dot.';
}
function bdPoint(e) {
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const q = pt.matrixTransform(svg.getScreenCTM().inverse());
  return [clamp(snap(q.x, 5), 0, 400), clamp(snap(400 - q.y, 5), 0, 400)];
}
svg.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const c = e.target.closest('circle');
  if (c) { bd.drag = +c.dataset.i; svg.setPointerCapture(e.pointerId); return; }
  const p = bdPoint(e); let at = bd.pts.length, best = Infinity;
  bd.pts.forEach((a, i) => { // insert on the nearest edge
    const b = bd.pts[(i + 1) % bd.pts.length], dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const d = Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]); if (d < best) { best = d; at = i + 1; }
  });
  bd.pts.splice(at, 0, p); bdDraw();
});
svg.addEventListener('pointermove', e => { if (bd.drag >= 0) { bd.pts[bd.drag] = bdPoint(e); bdDraw(); } });
svg.addEventListener('pointerup', () => { bd.drag = -1; });
svg.addEventListener('contextmenu', e => {
  e.preventDefault();
  const c = e.target.closest('circle');
  if (c && bd.pts.length > 3) { bd.pts.splice(+c.dataset.i, 1); bdDraw(); }
});
$('qd-brick-color').addEventListener('input', bdDraw);
$('qd-newbrick').addEventListener('click', () => {
  bd.pts = [[100, 150], [300, 150], [300, 250], [100, 250]];
  $('qd-brick-name').value = 'My brick ' + (S.types.filter(t => !t.preset).length + 1);
  $('qd-brick-height').value = toField(60, U(), false);
  syncUnitLabels(); bdDraw(); dlgBrick.showModal();
});
$('qd-brick-save').addEventListener('click', () => {
  const h = parseLen($('qd-brick-height').value, U(), false), warn = $('qd-brick-warn');
  if (bd.pts.length < 3 || selfIntersects(bd.pts) || polyArea(bd.pts) < 400) return bdDraw();
  if (!h || h < 10 || h > 300) { warn.hidden = false; warn.textContent = 'Thickness must be between 10 and 300 mm.'; return; }
  const t = { id: 'c' + Date.now().toString(36), name: $('qd-brick-name').value.trim().slice(0, 40) || 'My brick',
    outline: normalize(bd.pts), height: h, color: $('qd-brick-color').value };
  // ponytail: solved on the main thread (budget 2 s, usually under 150 ms); move to a Worker if it ever janks
  const sol = solve(t.outline); t.cells = sol.cells; t.cellMsg = sol.message;
  if (!sol.cells.length && bd.pts.length <= MAX_VERTS && !bd.rep) return repairUi('offer', sol.message + ' Press Make it interlock to look for a nearby shape that does, or save it as drawn.');   // first press only; the second saves as drawn
  S.types.push(t); gver++; fill().types = [t.id]; fill().mix = 'none';
  if (sol.cells.length) { fill().mode = 'tessellate'; fill().cell = 0; }
  else toast(sol.message || 'This shape has no interlock.');
  dlgBrick.close(); renderTypes(); syncBrickFields(); save(); recompute();
});

/* ===== BEGIN "Make it interlock" (gap Q1b). tiler.js repair() does the work; this block is only the dialog wiring. =====
   When Save finds no tiling the dialog stays open and offers the repair; repair() only PROPOSES a shape (dashed blue). The visitor
   accepts it (it replaces the dots; they still press Save) or keeps theirs. Nothing changes the user's shape without that click. */
function repairUi(state, msg = '') { // state: 'off' | 'offer' | 'preview' | 'done'
  bd.rep = state === 'off' ? null : JSON.stringify(bd.pts);
  if (state !== 'preview') bd.proposal = null;
  $('qd-repair').hidden = state === 'off'; $('qd-repair-msg').textContent = msg;
  $('qd-repair-go').hidden = state !== 'offer';
  $('qd-repair-ok').hidden = $('qd-repair-no').hidden = state !== 'preview';
  $('qd-brick-save').disabled = state === 'preview';
  $('qd-brick-save').textContent = state === 'offer' ? 'Save as drawn' : 'Save brick';
  bdDraw();
}
$('qd-repair-go').addEventListener('click', () => {
  // ponytail: runs on the main thread (a few hundred ms, hard stop 1.5 s); move to a Worker if it ever janks
  const r = repair(bd.pts, { budget: 1500, grid: 5, maxSize: 400, skipCheck: true }), a = bd.pts;
  if (!r.ok || !r.changed) return repairUi('offer', r.message || 'No nearby shape that interlocks was found.');
  const pc = (x, y) => { const d = Math.round((x / y - 1) * 100); return (d > 0 ? '+' : '') + d + '%'; }, b0 = bbox(a), b1 = bbox(r.outline);
  bd.proposal = r.outline;
  repairUi('preview', `The blue dashed shape interlocks. Compared with yours: area ${pc(polyArea(r.outline), polyArea(a))}, width ${pc(b1.w, b0.w)}, height ${pc(b1.h, b0.h)}. Use it, or keep yours.`);
});
$('qd-repair-ok').addEventListener('click', () => { bd.pts = bd.proposal.map(p => p.slice()); repairUi('done', 'Your shape now interlocks. Press Save brick.'); });
$('qd-repair-no').addEventListener('click', () => repairUi('offer', 'Kept as you drew it. You can save it as drawn.'));
dlgBrick.addEventListener('close', () => repairUi('off'));
/* ===== END "Make it interlock" ===== */

/* ---------- tutorial ---------- */
const STEPS = [   // a step whose button is not on screen in this mode is left out of the tour
  ['#qd-settings', 'Settings: switch between metric and imperial units, and between designing a Floor, a Wall or a whole Building.'],
  ['#qd-edit', 'Edit dots: click the floor to add a dot, drag a dot to move it, right-click a dot to delete it. The floor is highlighted in green.'],
  ['#qd-place', 'Place bricks: lay every brick yourself. Click to place one, right-click a brick to remove it. R or the mouse wheel turns it 15 degrees, hold Ctrl for 1 degree. Snap lines it up with its neighbours, Free puts it exactly where you point. Green means it interlocks, red means it overlaps. Ctrl+Z undoes, Ctrl+Y redoes.'],
  ['#qd-view', 'Top view looks straight down on the floor. Press it again for the 3D view. Drag to turn the view, scroll to zoom.'],
  ['#qd-b-plan', 'Blueprint: your building seen from above. Add rooms, drag their dots, type exact lengths. Turn off Edit dots, then click a wall to open it or a room to pick its floor.'],
  ['#qd-b-house', '3D house: your whole building. Click any wall or floor to edit it with the brick tools. Roofs are metal sheet, not bricks.'],
  ['#qd-explode', 'Break the house apart: pulls the walls, floors and roofs away from each other so you can see every part.'],
  ['#qd-p-building', 'Rooms and walls: add as many rooms as you like, set the wall height and draw interior walls. A wall between two rooms is shared. Every floor, wall and roof is listed here: click one to edit it.'],
  ['#qd-p-shape', 'Pick a ready-made shape, or type exact distances between the dots.'],
  ['#qd-p-open', 'Doors and windows: add one, then type where it sits and how big it is, or draw its corners. Bricks are cut around it, so fewer are needed.'],
  ['#qd-p-roof', 'Metal sheet roof: roofs are made of metal sheet, not bricks, so there are no brick tools here. The roof follows the shape of its room.'],
  ['#qd-p-bricks', 'Choose a brick, its colour, the gap and how the bricks are laid. You can design your own brick shape too.'],
  ['#qd-xdraw', 'Draw a box: for furniture or anything else that should fit in the building, such as a kitchen counter or a water tank. Press it, then drag a rectangle on the blueprint.'],
  ['#qd-xadd', 'Add a box: the same without dragging. The box appears in the room you are editing. Then give it a name, an optional note, and type its exact place and size. Boxes do not change the brick count: the floor under them is still laid.'],
  ['#qd-p-est', 'Your design: the area and the number of bricks of each kind, for every part. When you are happy, press Request a quote and a person will work out the exact price.'],
  ['#qd-reset', 'Start again clears everything.'],
];
let step = -1, tour = [];
const tip = $('qd-tip');
const onScreen = ([sel]) => { const el = document.querySelector(sel); return !!el && !el.closest('[hidden]'); };
function showStep(i) {
  document.querySelectorAll('.qd-spot').forEach(e => e.classList.remove('qd-spot'));
  if (i === 0) tour = STEPS.filter(onScreen);
  if (i >= tour.length) { step = -1; tip.hidden = true; return; }
  step = i;
  const el = document.querySelector(tour[i][0]);
  el.classList.add('qd-spot'); el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  $('qd-tip-text').textContent = tour[i][1];
  $('qd-tip-next').textContent = i === tour.length - 1 ? 'Done' : 'Next';
  tip.style.left = '50%'; tip.style.bottom = '16px'; tip.style.transform = 'translateX(-50%)'; tip.hidden = false;
  $('qd-tip-next').focus({ preventScroll: true });
}
$('qd-tip-next').addEventListener('click', () => showStep(step + 1));
$('qd-tip-skip').addEventListener('click', () => showStep(tour.length));
$('qd-help').addEventListener('click', () => showStep(0));
const dlgTut = $('qd-dlg-tut');
dlgTut.addEventListener('close', () => { if (dlgTut.returnValue === 'yes') showStep(0); });
try {
  if (!EMBED && !localStorage.getItem('quoteTut')) { localStorage.setItem('quoteTut', '1'); setTimeout(() => dlgTut.showModal(), 500); }
} catch { /* storage blocked: skip the first-visit prompt, the Tutorial button still works */ }

/* ===== BEGIN catalogue rules (standard bricks, wall blacklist). catalogue.js holds the logic and is tested in Node. =====
   The page asks the server for the catalogue (no prices in it); if that fails the built-in rules stay. A wall that uses a brick
   that is not for walls is fixed here, with a notice in the panel and a toast, never silently. */
let wallNote = null;   // {id, text}: what was changed on that wall, shown while it is the surface being edited
function enforceWalls() {
  if (readonly) return;   // a design that is only being shown (hologram, customer view) is drawn exactly as it was sent
  const order = [...S.types].sort((a, b) => isStandard(b) - isStandard(a)), names = Object.fromEntries(S.types.map(t => [t.id, t.name]));
  let any = false;
  for (const s of S.surfaces) {
    const r = fixWallFill(s, order, CAT);
    if (!r.changed) continue;
    any = true; Object.assign(s.fill, r.fill);
    let undoable = false;
    if (r.dropManual.length) {
      if (s.id === S.active && place.removeManual) undoable = place.removeManual(r.dropManual);   // one undo step
      else s.manual = s.manual.filter((m, i) => !r.dropManual.includes(i));
    }
    wallNote = { id: s.id, text: describeFix(r, names) + (undoable ? ' Undo brings the bricks back.' : '') };
    toast(wallNote.text);
  }
  if (any) { save(); renderTypes(); renderWallWarn(); }
}
function renderWallWarn() {
  if (wallNote && wallNote.id !== S.active) wallNote = null;
  const w = $('qd-wall-warn'); w.hidden = !wallNote; w.textContent = wallNote ? wallNote.text : '';
}
if (window.CALLBACK_URL && !EMBED) {
  fetch(window.CALLBACK_URL + '?action=baseline').then(r => r.json()).then(j => {
    const c = parseCatalogue(j && j.baseline);
    if (!c.fromServer) return;
    CAT = c; applyCatalogue(S.types, CAT); everythingChanged();
  }).catch(() => { /* offline or not published yet: the built-in rules stay */ });
}
/* ===== END catalogue rules ===== */

/* ===== BEGIN wall and building modes (Q4). building.js holds the maths (derived walls, placement, exploded view) and is tested in Node. =====
   Wall mode: one wall standing in 3D, edited in its own vertical plane, with openings (doors and windows) as holes.
   Building mode: rooms drawn on a blueprint (plan view), walls derived from the room edges, a floor and a flat roof per room.
   bview: 'plan' = blueprint, 'house' = 3D with click-to-pick, 'focus' = one picked surface edited with the normal tools. */
let drawWall = null;   // blueprint: an interior wall is being drawn, {a: first click or null}
const floorIdOf = sf => 'floor:' + (sf.room || (sf.rooms && sf.rooms[0]) || (S.building.rooms[0] && S.building.rooms[0].id));
const surfOf = id => S.surfaces.find(s => s.id === id);

function hintFor() {
  const sf = S.surface;
  if (drawBox) return 'Drag a rectangle on the blueprint to make a box. Then name it and type its exact position and size in the panel on the right.';
  if (drawWall) return drawWall.a ? 'Click where the interior wall ends.' : 'Click where the interior wall starts. Corners of rooms are snapped to.';
  if (editZone != null) return `Zone ${editZone + 1}: click to add a dot, drag a dot to move it, right-click a dot to delete it. Press Done drawing when finished.`;
  if (editHole != null) return `Opening ${editHole + 1}: click to add a dot, drag a dot to move it, right-click a dot to delete it. Press Done drawing when finished.`;
  if (isBuilding() && bview === 'house') return 'Click any wall or floor to edit it with the brick tools (roofs are metal sheet). Drag to turn the house, scroll to zoom. Use Break the house apart to see inside.';
  if (isBuilding() && bview === 'plan') return 'Blueprint: click inside a room to pick it, click near its edge to add a dot, drag a dot to move it. Turn off Edit dots, then click a wall to open it.';
  if (isRoof(sf)) return 'This roof is metal sheet, not bricks, so it has no brick tools. It follows the shape of its room: change the room in the blueprint and the roof follows.';
  if (sf.kind === 'wall') return derivedWall() ? 'This wall follows the rooms. Add doors and windows, or draw zones, with the panel on the right.' : 'Click the wall to add a dot. Drag a dot to move it. Right-click a dot to delete it. Add doors and windows with the panel on the right.';
  return 'Click the floor to add a dot. Drag a dot to move it. Right-click a dot to delete it.';
}
const kindName = { floor: 'floor', wall: 'wall', roof: 'roof' };
/** show the controls that belong to the mode and view */
function syncModeUI() {
  const b = isBuilding(), sf = S.surface, wall = sf.kind === 'wall', focus = b && bview === 'focus', house = b && bview === 'house', dw = derivedWall();
  $('qd-b-plan').hidden = $('qd-b-house').hidden = $('qd-explode').hidden = !b;
  $('qd-b-plan').setAttribute('aria-pressed', b && (bview === 'plan' || (focus && prevView === 'plan')));
  $('qd-b-house').setAttribute('aria-pressed', b && (house || (focus && prevView === 'house')));
  $('qd-explode').setAttribute('aria-pressed', explodeT > 0);
  $('qd-back').hidden = !focus; $('qd-back').textContent = prevView === 'house' ? 'Back to the 3D house' : 'Back to the blueprint';
  $('qd-view').hidden = b && !focus; $('qd-view').setAttribute('aria-pressed', topView);
  $('qd-edit').hidden = house; $('qd-edit').setAttribute('aria-pressed', editOn);
  const roof = b && isRoof(sf), pb = $('qd-place'); if (pb) pb.hidden = house || roof;
  if (drawBox && !(b && bview === 'plan')) { drawBox = false; boxDrag = null; drawBoxGhost(); }   // the box tool only works on the blueprint
  $('qd-p-building').hidden = !b;
  $('qd-p-roof').hidden = !roof; $('qd-p-bricks').hidden = roof;   // a roof is metal sheet: no brick tools
  $('qd-p-extras').hidden = !b || readonly; $('qd-xdraw').setAttribute('aria-pressed', drawBox); $('qd-xdraw').textContent = drawBox ? 'Cancel drawing' : 'Draw a box on the blueprint';
  $('qd-est-h').textContent = b ? '4. Your design' : '3. Your design';
  $('qd-p-open').hidden = !wall;
  $('qd-p-shape').hidden = house || (dw && editZone == null && editHole == null);
  $('qd-shape-tools').hidden = b ? wall : false;
  $('qd-shapes-floor').hidden = wall; $('qd-shapes-wall').hidden = !(wall && !b);
  $('qd-shape-h').textContent = b ? 'Shape of this room' : wall ? 'Shape of the wall' : 'Shape of the floor';
  $('qd-w-t').textContent = wall ? 'Length' : 'Width'; $('qd-l-t').textContent = wall ? 'Height' : 'Length';
  $('qd-bricks-h').textContent = b ? 'Bricks for: ' + sf.name : '2. Bricks';
  if (!place.isOn()) { $('qd-hint').textContent = hintFor(); $('qd-hint').hidden = !(editOn || house || drawWall || drawBox); }
  if (wall) renderOpenings();
}

function renderBuildingUI() {
  renderOpenings();
  if (!isBuilding()) return;
  const b = S.building, f = document.activeElement;
  $('qd-wallh').value = toField(b.wallHeight, U());
  $('qd-sname').value = S.surface.name;
  $('qd-rooms').innerHTML = b.rooms.map(r => `<div class="qd-room${r.id === S.surface.room ? ' on' : ''}" data-r="${esc(r.id)}"><input data-k="name" value="${esc(r.name)}" maxlength="40" aria-label="Room name">
    <span class="qd-note">${fmtArea(polyArea(r.outline), U())}</span><span class="qd-row"><button type="button" class="qd-chip" data-act="sel">Edit</button><button type="button" class="qd-chip" data-act="del"${b.rooms.length < 2 ? ' disabled' : ''}>Remove</button></span></div>`).join('');
  const cell = (k, v, l) => `<label>${l} <input data-k="${k}" value="${toField(v, U())}" inputmode="decimal" size="5" aria-label="${l}"></label>`;
  $('qd-fwalls').innerHTML = b.walls.map((w, i) => `<div class="qd-room" data-f="${i}"><strong>Interior wall ${i + 1}</strong>${cell('a0', w.a[0], 'From across')}${cell('a1', w.a[1], 'From up')}${cell('b0', w.b[0], 'To across')}${cell('b1', w.b[1], 'To up')}
    <span class="qd-row"><button type="button" class="qd-chip" data-act="del">Remove</button></span></div>`).join('');
  $('qd-fwall-add').textContent = drawWall ? 'Cancel drawing' : 'Draw an interior wall';
  const group = (kind, title) => { const l = S.surfaces.filter(s => s.kind === kind); return l.length ? `<p class="qd-note"><strong>${title}</strong></p><div class="qd-row">${l.map(s => `<button type="button" class="qd-chip" data-sid="${esc(s.id)}" aria-pressed="${s.id === S.active}">${esc(s.name)}</button>`).join('')}</div>` : ''; };
  $('qd-surfs').innerHTML = group('floor', 'Floors') + group('wall', 'Walls') + group('roof', 'Roofs (metal sheet)');
  if (f && f.id && $(f.id)) $(f.id).focus({ preventScroll: true });
}

/* openings: doors and windows are holes in a wall */
function renderOpenings() {
  const sf = S.surface;
  if (!sf || sf.kind !== 'wall') return;
  if ($('qd-opens').contains(document.activeElement)) return;   // do not pull the field away from someone typing
  $('qd-opens').innerHTML = sf.holes.map((h, i) => {
    const bb = bbox(h), on = i === editHole, field = (k, v, l) => `<label>${l} <input data-k="${k}" value="${toField(v, U())}" inputmode="decimal" size="5"></label>`;
    return `<div class="qd-zone${on ? ' on' : ''}" data-h="${i}"><strong>Opening ${i + 1}</strong>` +
      (isRect(h) ? field('s', bb.x0, 'From the left') + field('w', bb.w, 'Width') + field('sill', bb.y0, 'Up from the floor') + field('h', bb.h, 'Height') : '<span class="qd-note">Drawn by hand</span>') +
      `<span class="qd-row"><button type="button" class="qd-chip" data-act="edit" aria-pressed="${on}">${on ? 'Done drawing' : 'Draw its corners'}</button><button type="button" class="qd-chip" data-act="del">Remove</button></span></div>`;
  }).join('');
  $('qd-opens-empty').hidden = sf.holes.length > 0;
}
function addOpening(kind) {
  const sf = S.surface, bb = bbox(sf.outline), w = OPENINGS[kind].w, taken = sf.holes.map(bbox);
  let s = (bb.w - w) / 2;
  for (let x = 300; x + w + 300 <= bb.w; x += 100) if (!taken.some(t => x < t.x1 + 300 && x + w + 300 > t.x0)) { s = x; break; }
  const ring = openingRing(kind, Math.round(s / 10) * 10, bb.w, bb.h);
  if (!ring) return toast('This wall is too low for that');
  sf.holes.push(ring); save(); renderOpenings(); recompute();
}
$('qd-open-door').addEventListener('click', () => addOpening('door'));
$('qd-open-window').addEventListener('click', () => addOpening('window'));
$('qd-opens').addEventListener('click', e => {
  const b = e.target.closest('button'), row = e.target.closest('[data-h]');
  if (!b || !row) return;
  const i = +row.dataset.h, sf = S.surface;
  if (b.dataset.act === 'edit') setHole(editHole === i ? null : i);
  else if (b.dataset.act === 'del') { if (editHole != null) setHole(null); sf.holes.splice(i, 1); save(); renderOpenings(); recompute(); }
});
$('qd-opens').addEventListener('change', e => {
  const row = e.target.closest('[data-h]'), sf = S.surface, i = row && +row.dataset.h;
  if (!row || !sf.holes[i]) return;
  const v = {}; for (const inp of row.querySelectorAll('input')) v[inp.dataset.k] = parseLen(inp.value, U(), true);
  if (Object.values(v).some(x => x == null) || v.w < 100 || v.h < 100) { toast('Could not read that number'); return renderOpenings(); }
  sf.holes[i] = rect(Math.round(Math.max(0, v.s)), Math.round(Math.max(0, v.sill)), Math.round(v.w), Math.round(v.h));
  document.activeElement.blur(); save(); renderOpenings(); buildFloor(); recompute();
});

/* the mode, and what is shown in building mode */
function switchMode(m) {
  if (m === S.mode || !['floor', 'wall', 'building'].includes(m)) return;
  place.off(); editZone = editHole = null; drawWall = null; topView = false;
  S.stash[S.mode] = { surfaces: S.surfaces, active: S.active };
  S.mode = m;
  const st = S.stash[m];
  S.surfaces = st ? st.surfaces : m === 'wall' ? [wallSurface()] : m === 'floor' ? [floorSurface()] : [];
  S.active = st ? st.active : S.surfaces[0] ? S.surfaces[0].id : '';
  if (m === 'building') {
    if (!S.building.rooms.length) S.building = addRoom(S.building, 'Room 1', rect(0, 0, 4000, 3000));
    bview = prevView = 'plan'; explodeK = explodeT = 0; syncDerived();
    if (!S.surface || S.surface.kind !== 'floor') S.active = S.surfaces.find(s => s.kind === 'floor').id;
  }
  everythingChanged(); frame();
}
function setView(v) {
  if (!isBuilding()) return;
  place.off(); editZone = editHole = null; drawWall = null;
  if (v === 'plan' && S.surface.kind !== 'floor') S.active = floorIdOf(S.surface);
  if (v !== 'focus') prevView = v;
  bview = v; everythingChanged(); frame();
}
function selectSurface(id, focus = true) {
  const s = surfOf(id);
  if (!s) return;
  place.off(); editZone = editHole = null; drawWall = null;
  S.active = id;
  if (focus && !(bview === 'plan' && s.kind === 'floor')) { if (bview !== 'focus') prevView = bview; bview = 'focus'; }   // a floor is edited right in the blueprint
  everythingChanged(); frame();
}
const roomAt = p => S.building.rooms.filter(r => inRing(p, r.outline)).sort((a, b) => polyArea(a.outline) - polyArea(b.outline))[0];
function snapPlan(p) {   // an interior wall snaps to room corners and to the ends of other interior walls
  let best = [snap(p[0]), snap(p[1])], bd = 150;
  for (const c of [...S.building.rooms.flatMap(r => r.outline), ...S.building.walls.flatMap(w => [w.a, w.b])]) { const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < bd) { bd = d; best = [c[0], c[1]]; } }
  return best;
}
function pickSurface(e) {   // 3D house: the surface under the pointer
  aimRay(e); scene.updateMatrixWorld(true);
  const hits = ray.intersectObjects([...nodes.values()].filter(n => n.group.visible && n.pick).map(n => n.pick), false);
  if (hits.length) selectSurface(hits[0].object.userData.sid, true);
}
function selectPlan(e, p) {   // blueprint with Edit dots off: a wall near the pointer opens, else the room under it is picked
  const [x, y] = local(e), H = S.building.wallHeight; let best = null, bd = 12;
  for (const w of deriveWalls(S.building)) {
    const a = projWorld(w.a, H), b = projWorld(w.b, H), dx = b[0] - a[0], dy = b[1] - a[1];
    const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
    if (d < bd) { bd = d; best = w; }
  }
  if (best) return selectSurface('wall:' + best.key, true);
  const room = roomAt(p);
  if (room) selectSurface('floor:' + room.id, false);
}
/** a click on the canvas in building mode; true if it was used (so it does not also add a dot) */
function clickBuilding(e) {
  if (!isBuilding()) return false;
  if (bview === 'house') { pickSurface(e); return true; }
  if (bview !== 'plan') return false;
  const p = planHit(e);
  if (!p) return true;
  if (drawWall) {
    const q = snapPlan(p);
    if (!drawWall.a) drawWall.a = q;
    else if (Math.hypot(q[0] - drawWall.a[0], q[1] - drawWall.a[1]) < 300) return toast('That wall is too short'), true;
    else { S.building.walls.push({ a: drawWall.a, b: q }); drawWall = null; everythingChanged(); return true; }
    $('qd-hint').textContent = hintFor(); return true;
  }
  if (!canDots()) { selectPlan(e, p); return true; }
  const room = roomAt(p), cur = roomOfSurf(S.surface);
  if (room && cur && room.id !== cur.id && !inRing(p, cur.outline)) { selectSurface('floor:' + room.id, false); return true; }
  return false;
}
function addDefaultRoom() {
  const b = S.building;
  if (b.rooms.length >= 30) return toast('That is plenty of rooms');
  const bb = bbox(b.rooms.flatMap(r => r.outline));
  S.building = addRoom(b, 'Room ' + (b.rooms.length + 1), rect(Math.round(bb.x1), Math.round(bb.y0), 3000, 3000));   // next to the others, sharing a wall
  place.off(); editZone = editHole = null; bview = prevView = 'plan';
  S.active = 'floor:' + S.building.rooms[S.building.rooms.length - 1].id;
  everythingChanged(); frame();
}
$('qd-room-add').addEventListener('click', addDefaultRoom);
$('qd-rooms').addEventListener('click', e => {
  const b = e.target.closest('button'), row = e.target.closest('[data-r]');
  if (!b || !row) return;
  if (b.dataset.act === 'sel') { if (bview !== 'plan') { prevView = bview = 'plan'; } selectSurface('floor:' + row.dataset.r, false); frame(); }
  else if (b.dataset.act === 'del' && S.building.rooms.length > 1) {
    S.building.rooms = S.building.rooms.filter(r => r.id !== row.dataset.r);
    if (S.surface.room === row.dataset.r || (S.surface.rooms || []).includes(row.dataset.r)) S.active = '';
    editZone = editHole = null; if (bview === 'focus') bview = prevView; everythingChanged(); frame();
  }
});
$('qd-rooms').addEventListener('change', e => {
  const row = e.target.closest('[data-r]'), r = row && S.building.rooms.find(x => x.id === row.dataset.r);
  if (!r || e.target.dataset.k !== 'name') return;
  r.name = e.target.value.trim().slice(0, 40) || r.name; save(); dirty = true;
});
$('qd-wallh').addEventListener('change', e => {
  const v = parseLen(e.target.value, U(), true);
  if (v == null || v < 1000 || v > 10000) toast('Walls must be between 1 m and 10 m high'); else S.building.wallHeight = Math.round(v);
  everythingChanged(); frame();
});
$('qd-sname').addEventListener('change', e => { const v = e.target.value.trim().slice(0, 40); if (v) S.surface.name = v; save(); renderBuildingUI(); updateSummary(); syncModeUI(); });
$('qd-fwall-add').addEventListener('click', () => {
  if (drawWall) drawWall = null; else { if (bview !== 'plan') setView('plan'); drawWall = { a: null }; }
  renderBuildingUI(); $('qd-hint').textContent = hintFor(); $('qd-hint').hidden = false;
});
$('qd-fwalls').addEventListener('click', e => {
  const b = e.target.closest('button'), row = e.target.closest('[data-f]');
  if (b && row && b.dataset.act === 'del') { S.building.walls.splice(+row.dataset.f, 1); everythingChanged(); }
});
$('qd-fwalls').addEventListener('change', e => {
  const row = e.target.closest('[data-f]'), w = row && S.building.walls[+row.dataset.f], k = e.target.dataset.k, v = parseSigned(e.target.value);
  if (!w || !k) return;
  if (v == null || Math.abs(v) > 100000) { toast('Could not read that number'); return renderBuildingUI(); }
  (k[0] === 'a' ? w.a : w.b)[+k[1]] = Math.round(v); everythingChanged();
});
for (const id of ['qd-surfs', 'qd-est']) $(id).addEventListener('click', e => { const b = e.target.closest('[data-sid]'); if (b) selectSurface(b.dataset.sid, true); });
$('qd-b-plan').addEventListener('click', () => setView('plan'));
$('qd-b-house').addEventListener('click', () => setView('house'));
$('qd-back').addEventListener('click', () => setView(prevView));
$('qd-explode').addEventListener('click', () => {
  if (bview !== 'house') { setView('house'); explodeT = 1; } else explodeT = explodeT ? 0 : 1;
  syncModeUI();
});
/* ----- furniture / other boxes: the panel (the scene part is near buildBricks) ----- */
function renderExtras() {
  const list = xs(), num = (k, v, l) => `<label>${l} <input data-k="${k}" value="${toField(v, U())}" inputmode="decimal" size="5" aria-label="${l}"></label>`;
  $('qd-xlist').innerHTML = list.map(e => `<div class="qd-room qd-x" data-x="${esc(e.id)}">
    <label>What is it? <select data-k="kind"><option value="furniture"${e.kind === 'furniture' ? ' selected' : ''}>Furniture</option><option value="other"${e.kind === 'other' ? ' selected' : ''}>Other</option></select></label>
    <label>Name <input data-k="label" value="${esc(e.label)}" maxlength="${MAX_LABEL}" size="18" placeholder="kitchen counter, water tank"></label>
    <label class="qd-xnote">Note (optional) <textarea data-k="note" maxlength="${MAX_NOTE}" rows="2">${esc(e.note)}</textarea></label>
    ${num('x', e.x, 'Across')}${num('y', e.y, 'Up')}${num('w', e.w, 'Width')}${num('d', e.d, 'Depth')}${num('h', e.h, 'Height')}
    <span class="qd-row"><button type="button" class="qd-chip" data-act="del">Remove</button></span></div>`).join('');
  $('qd-xcount').textContent = list.length ? `${list.length} of ${MAX_EXTRAS} boxes. Across and Up are the lower left corner of the box on the blueprint.` : 'No boxes yet.';
}
function extrasChanged(rerender) { save(); if (rerender) renderExtras(); buildExtras(); updateSummary(); syncModeUI(); }
function addExtra(a, b) {
  const e = newExtra(xs(), a, b, 'furniture', 900, S.building.rooms);
  if (!e) return toast('That is plenty of boxes');
  xs().push(e); drawBox = false; extrasChanged(true);
  const inp = $('qd-xlist').querySelector(`[data-x="${e.id}"] [data-k=label]`); if (inp) inp.focus({ preventScroll: false });
  toast('Box added. Give it a name in the list on the right.');
}
$('qd-xdraw').addEventListener('click', () => {
  if (drawBox) { drawBox = false; boxDrag = null; drawBoxGhost(); } else {
    if (xs().length >= MAX_EXTRAS) return toast('That is plenty of boxes');
    place.off(); editZone = editHole = null; drawWall = null; if (bview !== 'plan') setView('plan'); drawBox = true;
  }
  syncModeUI(); buildFloor();
});
$('qd-xadd').addEventListener('click', () => {
  const r = roomOfSurf(S.surface) || S.building.rooms[0];
  if (!r) return;
  const bb = bbox(r.outline), k = (xs().length % 5) * 200, a = [snap(bb.x0 + bb.w / 2 - 500) + k, snap(bb.y0 + bb.h / 2 - 300) + k];
  addExtra(a, [a[0] + 1000, a[1] + 600]);
});
$('qd-xlist').addEventListener('click', e => {
  const b = e.target.closest('button'), row = e.target.closest('[data-x]');
  if (!b || !row || b.dataset.act !== 'del') return;
  S.extras = xs().filter(x => x.id !== row.dataset.x); extrasChanged(true);
});
$('qd-xlist').addEventListener('change', e => {
  const row = e.target.closest('[data-x]'), k = e.target.dataset.k, i = row ? xs().findIndex(x => x.id === row.dataset.x) : -1;
  if (i < 0 || !k) return;
  const next = { ...xs()[i] };
  if (k === 'kind' || k === 'label' || k === 'note') next[k] = e.target.value;
  else {
    const v = k === 'x' || k === 'y' ? parseSigned(e.target.value) : parseLen(e.target.value, U(), true);
    if (v == null || !(Math.abs(v) <= 100000)) { toast('Could not read that number'); return renderExtras(); }
    if ((k === 'w' || k === 'd' || k === 'h') && v < 10) { toast('A box must be at least 1 cm each way'); return renderExtras(); }
    next[k] = v;
  }
  const c = cleanExtra({ ...next, room: undefined }, S.building.rooms);
  if (!c) { toast('Could not read that'); return renderExtras(); }
  xs()[i] = c;
  for (const inp of row.querySelectorAll('[data-k]')) { const kk = inp.dataset.k; inp.value = kk === 'kind' || kk === 'label' || kk === 'note' ? c[kk] : toField(c[kk], U()); }   // show what was kept (capped, rounded)
  extrasChanged(false);
});
canvas.addEventListener('pointercancel', () => { if (boxDrag) { boxDrag = null; controls.enabled = true; drawBoxGhost(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawBox && !document.querySelector('dialog[open]')) { drawBox = false; boxDrag = null; controls.enabled = true; drawBoxGhost(); syncModeUI(); buildFloor(); } });
/* ===== END wall and building modes ===== */

/* ===== BEGIN manual brick place mode (Q3). place.js holds the maths and is tested in Node; this block is only page wiring. =====
   "Place by hand" is a fill mode (fill.mode === 'manual'): the visitor lays EVERY brick, nothing is auto-laid and nothing is cut.
   Stored as S.surface.manual = [{type, x, y, rot}] (mm, degrees); the bricks and counts are recomputed from it. The only
   refusal is overlapping another placed brick. Manual mode coexists with the mix controls: they are hidden while it is on. */
function initPlaceMode(ctx) {
  const { THREE, scene, stage, canvas, camera, controls, $ } = ctx, r2 = v => Math.round(v * 100) / 100;
  const group = new THREE.Group(); scene.add(group);
  const label = document.createElement('div');
  label.className = 'qd-label'; label.hidden = true; label.style.pointerEvents = 'none'; stage.appendChild(label);
  const hint = $('qd-hint'), hintText = hint.textContent, modeSel = $('qd-mode');
  let on = false, snapOn = true, rot = 0, ghost = null, ghostEdge = null, last = null, lastPt = null, pd = null;
  modeSel.add(new Option('Place every brick by hand', 'manual'));
  const isManual = () => { const sf = ctx.S().surface; return sf.kind !== 'roof' && sf.fill.mode === 'manual'; };   // a roof is metal: no hand-placed bricks, whatever an old draft says

  const mk = (id, text, title) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'qd-btn'; b.id = id; b.textContent = text; b.title = title; return b; };
  const bPlace = mk('qd-place', 'Place bricks', 'Lay every brick by hand. Click to place one, right-click a placed brick to remove it.');
  const bSnap = mk('qd-snap', 'Snap: on', 'Snap pulls the brick flush against the nearest brick edge. Free puts it exactly where the pointer is.');
  const bRot = mk('qd-rot', 'Turn 15°', 'Turn the brick 15 degrees (keyboard: R, or the mouse wheel).');
  const bFine = mk('qd-rot1', 'Turn 1°', 'Turn the brick 1 degree (keyboard: Ctrl + R, or Ctrl + mouse wheel).');
  const bUndo = mk('qd-undo', 'Remove last', 'Remove the brick you placed last.');
  const bHU = mk('qd-hundo', 'Undo', 'Undo the last brick you placed or removed (Ctrl + Z).'), bHR = mk('qd-hredo', 'Redo', 'Redo what you undid (Ctrl + Shift + Z, or Ctrl + Y).');
  const hist = makeHistory(); let histArr = null;   // undo / redo of hand-placed bricks: this visit only, never saved, last 100 steps
  const chip = document.createElement('span'); chip.id = 'qd-rotval'; chip.className = 'qd-chip'; chip.style.cssText = 'display:inline-flex;align-items:center;cursor:default';
  chip.title = 'Angle of the brick'; chip.setAttribute('aria-live', 'polite');
  bPlace.setAttribute('aria-pressed', 'false'); bSnap.setAttribute('aria-pressed', 'true');
  const extras = [bSnap, bRot, bFine, chip, bUndo, bHU, bHR];
  for (const b of extras) b.hidden = true;
  $('qd-edit').after(bPlace, ...extras);
  const showAngle = a => { chip.textContent = 'Angle ' + +norm360(a).toFixed(1) + '°'; };
  showAngle(0);

  const where = e => { // pointer -> millimetres on the surface being edited (its own plane)
    const p = ctx.localHit(e);
    return p ? [Math.max(-1e5, Math.min(1e5, p[0])), Math.max(-1e5, Math.min(1e5, p[1]))] : null;
  };
  function placeLabel() {
    if (!last || !ghost || !ghost.visible || label.hidden) return;
    const v = new THREE.Vector3(last.pose.x, ctx.typeOf().height + 8, -last.pose.y).applyMatrix4(ctx.frame().matrix).project(camera);
    label.style.left = (v.x + 1) / 2 * stage.clientWidth + 'px'; label.style.top = (1 - v.y) / 2 * stage.clientHeight + 'px';
  }
  controls.addEventListener('change', placeLabel);
  function hideGhost() { last = null; label.hidden = true; if (ghost) ghost.visible = ghostEdge.visible = false; showAngle(rot); ctx.markDirty(); }
  function aim(e) { // move the ghost to the pointer; returns the judged ghost or null
    lastPt = { clientX: e.clientX, clientY: e.clientY };
    const c = where(e), sf = ctx.S().surface;
    if (!c) { hideGhost(); return null; }
    const t = ctx.typeOf(), g = chooseGhost({ type: t, types: typeMap(), cursor: c, rot, mode: snapOn ? 'snap' : 'free', manual: sf.manual || [], floor: sf, gap: sf.fill.spacing });
    last = g;
    if (!ghost) {
      ghost = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: .65, depthWrite: false })); ghost.renderOrder = 6;
      ghostEdge = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x14401f })); ghostEdge.renderOrder = 7;
      scene.add(ghost, ghostEdge);
    }
    ghost.geometry.dispose(); ghost.geometry = ctx.extrude(g.ring, null, t.height + 8);
    ghostEdge.geometry.dispose(); ghostEdge.geometry = new THREE.EdgesGeometry(ghost.geometry);
    ghost.material.color.set(!g.ok ? 0xc62828 : g.interlock ? 0x2e9e4f : 0xf4f1e6);   // red = overlaps (refused), green = interlocks, cream = fine but just touching / free
    ghost.visible = ghostEdge.visible = true;
    label.textContent = !g.ok ? 'Overlaps another brick' : g.interlock ? 'interlocks' : g.off ? 'Off the floor' : '';
    label.hidden = !label.textContent; showAngle(g.pose.rot); placeLabel(); ctx.markDirty();
    return g;
  }
  function setOn(v) {
    on = v; bPlace.setAttribute('aria-pressed', v);
    for (const b of extras) b.hidden = !v;
    if (v) ctx.leaveZone();                      // zone drawing and placing cannot both be active
    if (v && !isManual()) { modeSel.value = 'manual'; modeSel.dispatchEvent(new Event('change')); }   // the page's own handler lays nothing and recomputes
    if (v && ctx.isEdit()) $('qd-edit').click();   // dot editing and placing both use the pointer
    hint.textContent = v ? 'Place every brick yourself: click to place one. R or the wheel turns it 15°, hold Ctrl for 1° (Alt + wheel zooms). Snap lines it up with its neighbours; switch to Free for any angle. Right-click a brick to remove it.' : ctx.hintFor();
    hint.hidden = v ? false : !ctx.isEdit();
    if (!v) { hideGhost(); canvas.style.cursor = ctx.isEdit() ? 'crosshair' : 'grab'; } else canvas.style.cursor = 'cell';
  }
  const turn = d => { rot = norm360(rot + d); if (lastPt && on) aim(lastPt); else showAngle(rot); };
  const save = () => { ctx.save(); ctx.recompute(); };

  bPlace.addEventListener('click', () => setOn(!on));
  $('qd-edit').addEventListener('click', () => { if (on && ctx.isEdit()) setOn(false); });   // runs after the editor's own handler
  modeSel.addEventListener('change', () => { if (modeSel.value === 'manual') { if (!on) setOn(true); } else if (on) setOn(false); });   // after the page's own handler
  bSnap.addEventListener('click', () => { snapOn = !snapOn; bSnap.textContent = 'Snap: ' + (snapOn ? 'on' : 'off'); bSnap.setAttribute('aria-pressed', snapOn); if (lastPt) aim(lastPt); });
  bRot.addEventListener('click', () => turn(turnBy(1)));
  bFine.addEventListener('click', () => turn(turnBy(1, { ctrl: true })));
  bUndo.addEventListener('click', () => { const m = ctx.S().surface.manual; if (m && m.length) { hist.remove(m, [m.length - 1]); save(); } });
  const stepHist = redo => { const m = ctx.S().surface.manual; if (m && isManual() && (redo ? hist.redo(m) : hist.undo(m))) { save(); if (lastPt && on) aim(lastPt); } };
  bHU.addEventListener('click', () => stepHist(false));
  bHR.addEventListener('click', () => stepHist(true));
  $('qd-off-go').addEventListener('click', () => {   // the visitor chose to drop the bricks that are wholly off the floor (one undo step)
    const sf = ctx.S().surface;
    if (hist.remove(sf.manual, offFloorIndices(sf.manual, typeMap(), sf))) { save(); ctx.toast('Removed. Undo brings them back.'); }
  });

  canvas.addEventListener('pointermove', e => { if (!on) return; if (e.buttons) hideGhost(); else aim(e); });
  canvas.addEventListener('pointerleave', () => { if (on) hideGhost(); });
  canvas.addEventListener('pointerdown', e => { if (on) pd = { x: e.clientX, y: e.clientY, b: e.button }; });
  canvas.addEventListener('pointercancel', () => { pd = null; });
  canvas.addEventListener('pointerup', e => {
    if (!on || !pd || pd.b !== 0 || e.button !== 0) return;
    const moved = Math.hypot(e.clientX - pd.x, e.clientY - pd.y) > 5; pd = null;
    if (moved) return;                                    // that was an orbit drag, not a click
    const g = aim(e), sf = ctx.S().surface;
    if (!g) return;
    if (!g.ok) return ctx.toast('That spot is taken by another brick.');
    sf.manual = sf.manual || [];
    if (sf.manual.length >= 3000) return ctx.toast('That is plenty of hand-placed bricks.');
    hist.add(sf.manual, { type: ctx.typeOf().id, x: r2(g.pose.x), y: r2(g.pose.y), rot: r2(g.pose.rot) });
    save(); aim(e);
  });
  canvas.addEventListener('contextmenu', e => {
    if (!on) return;
    e.preventDefault();
    const moved = !pd || pd.b !== 2 || Math.hypot(e.clientX - pd.x, e.clientY - pd.y) > 5; pd = null;
    const sf = ctx.S().surface, c = where(e);
    if (moved || !c || !sf.manual) return;
    const i = pick(sf.manual, typeMap(), c);
    if (i >= 0) { hist.remove(sf.manual, [i]); save(); aim(e); }
  });
  stage.addEventListener('wheel', e => {                  // wheel turns 15 degrees, Ctrl + wheel 1 degree (so zoom is on the buttons and the right mouse drag)
    if (!on || e.altKey || e.target !== canvas) return;   // Alt + wheel still zooms
    e.preventDefault(); e.stopPropagation();
    const d = e.deltaY || e.deltaX;                       // Shift + wheel can arrive as deltaX
    if (d) turn(turnBy(d, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey && !!e.deltaY }));
  }, { capture: true, passive: false });
  document.addEventListener('keydown', e => {
    if (e.altKey || document.querySelector('dialog[open]')) return;
    const ae = document.activeElement, tag = ae ? ae.tagName : '', k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y') && isManual()) {   // Ctrl+Z undo, Ctrl+Shift+Z / Ctrl+Y redo; text fields keep their own undo
      if (/^(INPUT|TEXTAREA)$/.test(tag) || (ae && ae.isContentEditable)) return;
      e.preventDefault(); stepHist(k === 'y' || e.shiftKey); return;
    }
    if (!on || /^(INPUT|SELECT|TEXTAREA)$/.test(tag)) return;
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); turn(turnBy(1, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })); }   // Ctrl+R: 1 degree, not a page reload
    else if (e.key === 'Escape') setOn(false);
  });

  return { // called from recompute(): redraw the hand-placed bricks (only in manual mode), and leave place mode if the mode was changed elsewhere
    isOn: () => on,
    removeManual(idx) { const m = ctx.S().surface.manual; return !!(m && isManual() && hist.remove(m, idx)); },   // catalogue rules: drop bricks, one undo step
    off() { if (on) setOn(false); },
    build() {
      ctx.clear(group);
      const sf = ctx.S().surface;
      if (!isManual() || histArr !== sf.manual) { hist.clear(); histArr = isManual() ? sf.manual : null; }   // another surface or fill mode: no history
      bHU.disabled = !hist.canUndo; bHR.disabled = !hist.canRedo;
      const off = isManual() && !ctx.isInvalid() ? offFloorIndices(sf.manual, typeMap(), sf) : [];   // bricks wholly off the floor: say so, never delete silently
      $('qd-off').hidden = !off.length;
      $('qd-off-text').textContent = off.length ? `${off.length} hand-placed brick${off.length === 1 ? ' is' : 's are'} off the floor.` : '';
      if (on && !isManual()) setOn(false);
      if (!isManual()) return ctx.markDirty();
      const ty = typeMap();
      for (const m of ctx.S().surface.manual || []) {
        const t = ty[m.type];
        if (!t) continue;
        const geo = ctx.extrude(brickRing(t, m), null, t.height);
        group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: t.color, roughness: .85 })),
          new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x14401f })));
      }
      ctx.markDirty();
    },
  };
}
const place = initPlaceMode({ THREE, scene: activeFrame, stage, canvas, camera, controls, $, S: () => S, typeOf, save, recompute, toast, extrude, clear, typeMap, localHit, hintFor, frame: () => activeFrame,
  isEdit: () => editOn, isInvalid: () => invalid, leaveZone: () => { if (editZone != null) setEdit(null); if (editHole != null) setHole(null); }, markDirty: () => { dirty = true; } });
/* ===== END manual brick place mode ===== */

/* ===== BEGIN embed / read-only renderer, part 2: window.QuoteApp (Q6). Reused by the customer quote view (?r=&t=) with material 'normal'. =====
   QuoteApp.load(design, {readonly = true, material = 'holo' | 'normal'}) draws any saved design (floor, wall or building; the new
   surfaces[] draft or the old single {surface} one) in its own mode and returns true, or false if the design cannot be drawn.
   Building designs open as the whole house. It never writes to localStorage while read-only. */
const holoMat = new THREE.MeshBasicMaterial({ color: 0x35d6ff, transparent: true, opacity: .3, depthWrite: false, blending: THREE.AdditiveBlending }); holoMat.shared = true;
const holoLine = new THREE.LineBasicMaterial({ color: 0x8cf0ff, transparent: true, opacity: .85 }); holoLine.shared = true;
const holoGrid = new THREE.GridHelper(30000, 60, 0x1b8fb0, 0x0f4c63); holoGrid.position.y = -2; holoGrid.material.transparent = true; holoGrid.material.opacity = .28; holoGrid.visible = false; scene.add(holoGrid);
const bodyMat = color => (look === 'holo' ? holoMat : new THREE.MeshStandardMaterial({ color, roughness: .85 }));
/** the outline of a surface's slab (so walls show their doors and windows) */
function holoEdges(s, h) {
  const g = extrude(s.outline, s.holes, h), e = new THREE.EdgesGeometry(g); g.dispose();
  return new THREE.LineSegments(e, holoLine);
}
function applyLook() {
  const holo = look === 'holo';
  scene.background = holo ? null : new THREE.Color(0xeef2ea);
  if (renderer) renderer.setClearColor(0x000000, 0);
  grid.visible = !holo; holoGrid.visible = holo;
  activeFrame.visible = !readonly; planGroup.visible = !readonly;   // dots, outlines and the blueprint overlay are editing aids
  labelBox.hidden = readonly; dirty = true;
}
function loadDesign(raw, opts = {}) {
  const d = normalizeDesign(raw);
  if (!d) return false;
  readonly = EMBED || opts.readonly !== false;
  look = opts.material === 'holo' || opts.material === 'normal' ? opts.material : look;
  blank = false; editOn = !readonly;
  place.off(); S = d; editZone = editHole = null; drawWall = null; topView = false;
  bview = prevView = isBuilding() ? 'house' : 'plan';
  explodeK = explodeT = 0; results.clear(); gver++; cver++;
  applyLook(); everythingChanged(); frame();
  return true;
}
const surfaceInfo = s => { const c = results.get(s.id), r = c && c.res; return { id: s.id, name: s.name, kind: s.kind, material: isRoof(s) ? 'metal' : 'brick', bricks: r && !r.tooMany ? r.total.full + r.total.cut : 0, areaMm2: c ? c.area : 0 }; };
window.QuoteApp = {
  load: loadDesign,
  /** break the house apart (building designs only) */
  setExploded(on) { if (!isBuilding()) return false; if (bview !== 'house') setView('house'); explodeT = on ? 1 : 0; syncModeUI(); return true; },
  /** show one wall, floor or roof by its id (see info().surfaces); focus(null) goes back to the whole house */
  focus(id) { if (!isBuilding()) return false; if (!id) { setView('house'); return true; } if (!surfOf(id)) return false; selectSurface(id, true); return true; },
  view(v) { if (!isBuilding() || !['plan', 'house'].includes(v)) return false; setView(v); return true; },
  info: () => ({ mode: S.mode, units: S.units, readonly, look, webgl: !!renderer, blank, view: bview, exploded: explodeT > 0, active: S.active,
    extras: isBuilding() ? xs().map(e => ({ id: e.id, kind: e.kind, label: e.label, w: e.w, d: e.d, h: e.h })) : [], surfaces: S.surfaces.map(surfaceInfo), bricks: S.surfaces.reduce((n, x) => n + surfaceInfo(x).bricks, 0) }),
};
document.dispatchEvent(new CustomEvent('quoteapp:ready'));
/* ===== END embed / read-only renderer, part 2 ===== */

applyLook(); everythingChanged(); resize(); frame();
