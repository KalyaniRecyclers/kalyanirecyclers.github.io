// Quote designer: 3D floor with editable dots, brick fill and a rough price. Vanilla ES module + Three.js.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { PRESET_TYPES, presetShape, bbox, perimeter, polyArea, normalize, rect, selfIntersects } from './geom.js';
import { estimate, mixSummary, DEFAULT_BASELINE, rupees } from './estimate.js';
import { fillMix, sharedFootprint, MOTIFS } from './mix.js';
import { manualResult, brickRing, chooseGhost, pick, turnBy, norm360, offFloorIndices, makeHistory } from './place.js';
import { solve, repair, MAX_VERTS } from './tiler.js';
import { fmtLen, fmtArea, toField, unitName, parseLen } from './units.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const snap = (v, g = 10) => Math.round(v / g) * g;

/* ---------- state (saved in this browser so a refresh does not lose the design) ---------- */
const KEY = 'quoteDraft1';
const fresh = () => ({
  units: 'metric', mode: 'floor', types: clone(PRESET_TYPES),
  surface: { id: 'floor', name: 'Floor', kind: 'floor', outline: presetShape('rect', 4000, 3000), holes: [],
    fill: { mode: 'repeat', types: ['paver'], spacing: 5, angle: 0, pattern: 'herringbone', mix: 'none', ratio: {}, seed: 1, zones: [], motif: 'flower', motifN: 4 } },
});
/** old drafts have no mix fields: fill them in, and drop anything that no longer makes sense */
function normFill(d) {
  const f = d.surface.fill, has = id => d.types.some(t => t.id === id), okPt = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  f.types = (Array.isArray(f.types) ? f.types : []).filter(has); if (!f.types.length) f.types = ['paver'];
  if (!['none', 'zones', 'patches', 'pattern'].includes(f.mix)) f.mix = 'none';
  if (!f.ratio || typeof f.ratio !== 'object') f.ratio = {};
  if (!Number.isFinite(f.seed)) f.seed = 1;
  if (!MOTIFS.some(m => m.id === f.motif)) f.motif = 'flower';
  if (!(f.motifN >= 2)) f.motifN = 4;
  if (!(f.ringN >= 1 && f.ringN <= 20)) f.ringN = 1; f.ringN = Math.round(f.ringN);   // border width (pattern 'ring'), in bricks
  f.zones = (Array.isArray(f.zones) ? f.zones : []).filter(z => z && Array.isArray(z.outline) && z.outline.length >= 3 && z.outline.every(okPt) && z.fill && has((z.fill.types || [])[0]));
  d.surface.manual = (Array.isArray(d.surface.manual) ? d.surface.manual : []).filter(m => m && has(m.type) && [m.x, m.y, m.rot].every(Number.isFinite));   // hand-placed bricks (manual mode)
  return d;
}
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    const okPt = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
    if (!d || !d.surface || !Array.isArray(d.surface.outline) || d.surface.outline.length < 3 || !d.surface.outline.every(okPt)) return null;
    for (const p of PRESET_TYPES) if (!d.types.some(t => t.id === p.id)) d.types.push(clone(p));
    return normFill(d);
  } catch { return null; }
}
let S = load() || fresh();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* private window: fine */ } };
const typeOf = () => S.types.find(t => t.id === S.surface.fill.types[0]) || S.types[0];
const U = () => S.units;
let BL = DEFAULT_BASELINE;
let invalid = false, result = null, editOn = true, topView = false, dirty = true, topH = 64;
let editZone = null;   // index of the zone whose dots are being edited, or null for the floor outline
const eo = () => (editZone != null && S.surface.fill.zones[editZone] ? S.surface.fill.zones[editZone].outline : S.surface.outline);

/* ---------- 3D scene ---------- */
const stage = $('qd-stage'), canvas = $('qd-canvas');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); } catch { renderer = null; }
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
const floorGroup = new THREE.Group(), brickGroup = new THREE.Group();
scene.add(floorGroup, brickGroup);
if (renderer) renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  if (renderer) renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true;
}
new ResizeObserver(resize).observe(stage);

function frame() {
  const b = bbox(S.surface.outline), cx = b.x0 + b.w / 2, cy = b.y0 + b.h / 2, d = Math.max(b.w, b.h, 1000) * 1.15;
  controls.target.set(cx, 0, -cy);
  if (topView) camera.position.set(cx, d * 1.5, -cy + 1); else camera.position.set(cx + d * .5, d * .85, -cy + d * .9);
  controls.update(); dirty = true;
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

function buildFloor() {
  clear(floorGroup);
  const o = S.surface.outline;
  if (o.length >= 3 && !invalid) {
    const g = new THREE.ShapeGeometry(new THREE.Shape(o.map(p => new THREE.Vector2(p[0], p[1])))); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x27813a, transparent: true, opacity: .45, side: THREE.DoubleSide }));
    m.position.y = 1; floorGroup.add(m);
  }
  const pts = o.map(p => new THREE.Vector3(p[0], top(), -p[1]));
  const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: invalid ? 0xc62828 : 0x14401f }));
  line.renderOrder = 5; floorGroup.add(line);
  if (S.surface.fill.mix === 'zones' && S.surface.fill.mode !== 'manual') S.surface.fill.zones.forEach((z, i) => {
    const zp = z.outline.map(p => new THREE.Vector3(p[0], top() + 1, -p[1])), bad = selfIntersects(z.outline), on = i === editZone;
    const zl = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(zp), new THREE.LineBasicMaterial({ color: bad ? 0xc62828 : on ? 0xe65100 : 0x1565c0 }));
    zl.renderOrder = 6; floorGroup.add(zl);
  });
  const dp = editZone != null ? eo().map(p => new THREE.Vector3(p[0], top(), -p[1])) : pts;
  if (editOn) {
    const dots = new THREE.Points(new THREE.BufferGeometry().setFromPoints(dp.map(v => v.clone().setY(top() + 2))),
      new THREE.PointsMaterial({ map: dotTex, size: 20, sizeAttenuation: false, transparent: true, alphaTest: .3, depthTest: false }));
    dots.renderOrder = 10; floorGroup.add(dots);
  }
  dirty = true;
}

const brickMat = new THREE.MeshStandardMaterial({ roughness: .85, metalness: 0 }); brickMat.shared = true;
function buildBricks() {
  place.build();   // Q3: hand-placed bricks (manual mode) live in their own group
  clear(brickGroup);
  if (!result || result.tooMany) { dirty = true; return; }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, one = new THREE.Vector3(1, 1, 1), M = new THREE.Matrix4();
  for (const { type: t, res } of result.layers) {
    const base = new THREE.Color(t.color), { ang, cx, cy } = res.frame, cos = Math.cos(ang), sin = Math.sin(ang);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
    res.shapes.forEach((shape, k) => {
      const items = res.full.filter(f => f.k === k);
      if (!items.length) return;
      const mesh = new THREE.InstancedMesh(extrude(shape, null, t.height), brickMat, items.length);
      items.forEach((f, i) => {
        const dx = f.x - cx, dy = f.y - cy;
        M.compose(new THREE.Vector3(cx + dx * cos - dy * sin, 0, -(cy + dx * sin + dy * cos)), q, one);
        mesh.setMatrixAt(i, M);
        mesh.setColorAt(i, base.clone().offsetHSL(0, 0, (rnd() - .5) * .07));
      });
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      brickGroup.add(mesh);
    });
    const cutMat = new THREE.MeshStandardMaterial({ color: base.clone().offsetHSL(0, 0, .08), roughness: .85 });
    for (const c of res.cut) brickGroup.add(new THREE.Mesh(extrude(c.ring, c.holes, t.height), cutMat));
  }
  dirty = true;
}

/* edge-length labels and the area label sit in the page, projected from 3D every frame */
const labelBox = $('qd-labels');
let labels = [], areaLabel = null;
function buildLabels() {
  labelBox.innerHTML = '';
  labels = eo().map(() => { const d = document.createElement('div'); d.className = 'qd-label'; labelBox.appendChild(d); return d; });
  areaLabel = document.createElement('div'); areaLabel.className = 'qd-label qd-label--area'; labelBox.appendChild(areaLabel);
}
function toScreen(p, y = 0) {
  const v = new THREE.Vector3(p[0], y, -p[1]).project(camera);
  return [(v.x + 1) / 2 * stage.clientWidth, (1 - v.y) / 2 * stage.clientHeight];
}
function updateLabels() {
  const o = eo();
  if (labels.length !== o.length) buildLabels();
  o.forEach((p, i) => {
    const q = o[(i + 1) % o.length], s = toScreen([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], top()), d = labels[i];
    d.style.left = s[0] + 'px'; d.style.top = s[1] + 'px';
    const t = fmtLen(Math.hypot(q[0] - p[0], q[1] - p[1]), U()); if (d.textContent !== t) d.textContent = t;
    d.hidden = !editOn;
  });
  const b = bbox(o), s = toScreen([b.x0 + b.w / 2, b.y0 + b.h / 2], top());
  areaLabel.style.left = s[0] + 'px'; areaLabel.style.top = s[1] + 'px';
  areaLabel.textContent = invalid ? '' : fmtArea(polyArea(o), U()); areaLabel.hidden = invalid;
}
(function tick() {
  if (dirty && renderer) { dirty = false; camera.updateMatrixWorld(); renderer.render(scene, camera); updateLabels(); }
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
  const b = bbox(S.surface.outline);
  for (const [id, v] of [['qd-w', b.w], ['qd-l', b.h]]) if ($(id) !== document.activeElement) $(id).value = toField(v, U());
}
function syncUnitLabels() {
  document.querySelectorAll('.qd-u-big').forEach(e => { e.textContent = '(' + unitName(U(), true) + ')'; });
  document.querySelectorAll('.qd-u-small').forEach(e => { e.textContent = unitName(U(), false); });
}
function renderTypes() {
  const sel = $('qd-type'); sel.innerHTML = '';
  for (const t of S.types) { const o = document.createElement('option'); o.value = t.id; o.textContent = t.name; sel.appendChild(o); }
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
  renderMix();
}

function updateSummary() {
  const sf = S.surface, o = sf.outline;
  $('qd-shape-sum').textContent = invalid ? '' : `Floor area ${fmtArea(polyArea(o, sf.holes), U())}. Edges add up to ${fmtLen(perimeter(o), U())}.`;
  $('qd-shape-warn').hidden = !invalid;
  const box = $('qd-est'); box.className = 'qd-est';
  $('qd-placeholder').hidden = !BL.placeholder;
  if (invalid || !result) { box.innerHTML = '<p>Fix the outline to see a price.</p>'; return; }
  if (result.tooMany) { box.innerHTML = '<p>That is too many bricks to show. Make the floor smaller or the bricks bigger.</p>'; return; }
  const A = result.areaMm2 ?? polyArea(o, sf.holes), c = result.total, used = Object.keys(result.counts), names = {};
  const E = estimate([{ id: sf.id, name: sf.name, areaMm2: A, counts: result.counts }], Object.fromEntries(S.types.filter(t => used.includes(t.id)).map(t => [t.id, t])), BL);
  for (const t of S.types) names[t.id] = t.name;
  const row = (a, b, cls = '') => `<tr class="${cls}"><td>${a}</td><td>${b}</td></tr>`;
  box.innerHTML = `<p class="qd-big">${rupees(E.low)} to ${rupees(E.high)}</p>
    <p class="qd-range">Best guess ${rupees(E.total)}, with tax. About ${Math.round(E.plasticKg).toLocaleString('en-IN')} kg of recycled plastic.</p>
    ${E.perType.length > 1 ? `<p class="qd-mixline">Mix, bricks laid: ${esc(mixSummary(E.perType, names))}</p>` : ''}
    <table><tbody>
      ${row(`Bricks: ${c.full.toLocaleString('en-IN')} whole + ${c.cut.toLocaleString('en-IN')} cut, plus ${BL.wastagePct}% spare (${E.bricks.toLocaleString('en-IN')} to buy)`, rupees(E.brickCost))}
      ${E.perType.some(p => p.oversize) ? row('Includes the oversize-brick tax', '') : ''}
      ${row('Mortar, nails and laying labour', rupees(E.extras))}
      ${row(`Contingency ${BL.contingencyPct}%`, rupees(E.contingency))}
      ${E.discount ? row(`Bulk discount ${E.discountPct}%`, '-' + rupees(E.discount)) : ''}
      ${row(`GST ${BL.gstPct}%`, rupees(E.gst))}
      ${row('Estimated total', rupees(E.total), 'total')}
    </tbody></table>`;
}

/* ---------- laying + redraw ---------- */
let raf = 0;
function recompute() {
  raf = 0;
  const sf = S.surface;
  invalid = sf.outline.length < 3 || selfIntersects(sf.outline);
  result = invalid ? null : sf.fill.mode === 'manual' ? manualResult(sf.manual, typeMap()) : fillMix(sf, S.types, sf.fill);   // Q3: manual mode = only hand-placed bricks
  topH = Math.max(typeOf().height, ...(result ? result.layers.map(l => l.type.height) : [0])) + 4;
  buildFloor(); buildBricks(); updateSummary(); renderMixNote();
}
const schedule = () => { if (!raf) raf = requestAnimationFrame(recompute); };
function shapeChanged(structural) {
  save();
  if (structural) { renderDots(); buildLabels(); } else syncDotValues();
  syncShapeFields(); buildFloor(); schedule();
}
function everythingChanged() {
  syncUnitLabels(); renderTypes(); syncBrickFields(); renderDots(); syncShapeFields(); buildLabels(); save(); recompute(); dirty = true;
}

/* ---------- dot editing on the 3D floor ---------- */
const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
function ground(e) {
  const r = canvas.getBoundingClientRect();
  camera.updateMatrixWorld();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  if (!ray.ray.intersectPlane(plane, hit)) return null;
  return [clamp(snap(hit.x), -100000, 100000), clamp(snap(-hit.z), -100000, 100000)];
}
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
  if (e.button === 2) { down = { x: e.clientX, y: e.clientY, right: true }; return; }
  if (e.button !== 0) return;
  const i = editOn ? pickDot(e) : -1;
  if (i >= 0) { drag = i; controls.enabled = false; canvas.setPointerCapture(e.pointerId); e.preventDefault(); return; }
  down = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointermove', e => {
  if (drag >= 0) {
    const p = ground(e);
    if (p) { eo()[drag] = p; shapeChanged(false); }
  } else if (editOn) canvas.style.cursor = pickDot(e) >= 0 ? 'grab' : 'crosshair';
});
canvas.addEventListener('pointerup', e => {
  if (drag >= 0) { drag = -1; controls.enabled = true; shapeChanged(true); return; }
  if (!down || down.right || !editOn || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
  down = null;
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
  if (!editOn || moved) return;
  const i = pickDot(e), o = eo();
  if (i < 0) return;
  if (o.length <= 3) return toast('A floor needs at least 3 dots');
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
for (const id of ['qd-w', 'qd-l']) $(id).addEventListener('change', () => {
  if (editZone != null) setEdit(null);
  const w = parseLen($('qd-w').value, U(), true), h = parseLen($('qd-l').value, U(), true), b = bbox(S.surface.outline);
  if (!w || !h || w > 100000 || h > 100000) { toast('Could not read that number'); return syncShapeFields(); }
  S.surface.outline = S.surface.outline.map(([x, y]) => [Math.round(b.x0 + (x - b.x0) * w / (b.w || 1)), Math.round(b.y0 + (y - b.y0) * h / (b.h || 1))]);
  shapeChanged(true); frame();
});
document.querySelectorAll('[data-shape]').forEach(btn => btn.addEventListener('click', () => {
  if (editZone != null) setEdit(null);
  const w = parseLen($('qd-w').value, U(), true) || 4000, h = parseLen($('qd-l').value, U(), true) || 3000;
  S.surface.outline = presetShape(btn.dataset.shape, clamp(w, 300, 100000), clamp(h, 300, 100000));
  shapeChanged(true); frame();
}));

/* ---------- brick + fill controls ---------- */
const fill = () => S.surface.fill;
$('qd-type').addEventListener('change', e => { const v = e.target.value; fill().types = mixOf() === 'none' ? [v] : [v, ...fill().types.filter(x => x !== v)]; syncBrickFields(); save(); recompute(); });
$('qd-color').addEventListener('input', e => { typeOf().color = e.target.value; save(); buildBricks(); });
$('qd-height').addEventListener('change', e => {
  const v = parseLen(e.target.value, U(), false);
  if (!v || v < 10 || v > 300) toast('Thickness must be between 10 and 300 mm'); else typeOf().height = v;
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
const siblings = t => S.types.filter(x => x.id !== t.id && sharedFootprint([t, x]));
const MODES = [['repeat', 'Grid'], ['bond', 'Running bond'], ['tessellate', 'Tessellate'], ['herringbone', 'Herringbone'], ['basketweave', 'Basket weave']];
const modeOf = f => (f.mode === 'pattern' ? f.pattern : f.mode);
const setMode = (f, v) => { if (v === 'herringbone' || v === 'basketweave') { f.mode = 'pattern'; f.pattern = v; } else f.mode = v; };
const typeOpts = sel => S.types.map(t => `<option value="${esc(t.id)}"${t.id === sel ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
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
  editZone = i; editOn = true; $('qd-edit').setAttribute('aria-pressed', 'true'); $('qd-hint').hidden = false;
  $('qd-hint').textContent = i == null ? 'Click the floor to add a dot. Drag a dot to move it. Right-click a dot to delete it.' : `Zone ${i + 1}: click to add a dot, drag a dot to move it, right-click a dot to delete it. Press Done drawing when finished.`;
  renderDots(); buildLabels(); buildFloor(); renderMix(); dirty = true;
}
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
  const f = fill(), b = bbox(S.surface.outline), R = v => Math.round(v / 10) * 10, x = b.x0 + b.w * .25, y = b.y0 + b.h * .25, w = b.w * .5, h = b.h * .5;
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
  else if (k === 'gap') { const v = parseLen(e.target.value, U(), false); if (v == null || v > 50) toast('The gap must be between 0 and 50 mm'); else t.gap = v; }
  renderMix(); save(); recompute();
});
$('qd-zones').addEventListener('input', e => {
  if (e.target.dataset.k !== 'color') return;
  const z = fill().zones[+e.target.closest('[data-z]').dataset.z], t = z && S.types.find(x => x.id === z.fill.types[0]);
  if (t) { t.color = e.target.value; save(); buildBricks(); }
});
function rowsChanged(e) { // colour, parts and gap of the bricks in a patches / pattern table
  const row = e.target.closest('[data-t]'), t = row && S.types.find(x => x.id === row.dataset.t), k = e.target.dataset.k, f = fill();
  if (!t) return;
  if (k === 'color') { if (e.type === 'input') { t.color = e.target.value; save(); buildBricks(); } return; }
  if (e.type !== 'change') return;
  if (k === 'gap') { const v = parseLen(e.target.value, U(), false); if (v == null || v > 50) toast('The gap must be between 0 and 50 mm'); else t.gap = v; }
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
  $('qd-hint').hidden = !editOn; canvas.style.cursor = editOn ? 'crosshair' : 'grab'; buildFloor(); dirty = true;
});
$('qd-view').addEventListener('click', e => {
  topView = !topView; e.currentTarget.setAttribute('aria-pressed', topView); controls.enableRotate = !topView; frame();
});
$('qd-reset').addEventListener('click', () => {
  if (!confirm('Start again with a plain rectangle? Your changes will be lost.')) return;
  S = fresh(); everythingChanged(); frame();
});
const dlgSet = $('qd-dlg-settings');
$('qd-settings').addEventListener('click', () => {
  dlgSet.querySelector(`[name=units][value=${U()}]`).checked = true;
  dlgSet.querySelector(`[name=mode][value=${S.mode}]`).checked = true;
  dlgSet.showModal();
});
dlgSet.addEventListener('close', () => {
  const u = dlgSet.querySelector('[name=units]:checked');
  if (u && u.value !== S.units) { S.units = u.value; everythingChanged(); }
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
  S.types.push(t); fill().types = [t.id]; fill().mix = 'none';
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
const STEPS = [
  ['#qd-settings', 'Settings: switch between metric and imperial units.'],
  ['#qd-edit', 'Edit dots: click the floor to add a dot, drag a dot to move it, right-click a dot to delete it. The floor is highlighted in green.'],
  ['#qd-place', 'Place bricks: lay every brick yourself. Click to place one, right-click a brick to remove it. R or the mouse wheel turns it 15 degrees, hold Ctrl for 1 degree. Snap lines it up with its neighbours, Free puts it exactly where you point. Green means it interlocks, red means it overlaps. Ctrl+Z undoes, Ctrl+Y redoes.'],
  ['#qd-view', 'Top view looks straight down on the floor. Press it again for the 3D view. Drag to turn the view, scroll to zoom.'],
  ['#qd-p-shape', 'Pick a ready-made shape, or type exact distances between the dots.'],
  ['#qd-p-bricks', 'Choose a brick, its colour, the gap and how the bricks are laid. You can design your own brick shape too.'],
  ['#qd-p-est', 'Your rough price appears here. When you are happy, send us the design and we will give you a proper quote.'],
  ['#qd-reset', 'Start again clears everything.'],
];
let step = -1;
const tip = $('qd-tip');
function showStep(i) {
  document.querySelectorAll('.qd-spot').forEach(e => e.classList.remove('qd-spot'));
  if (i >= STEPS.length) { step = -1; tip.hidden = true; return; }
  step = i;
  const el = document.querySelector(STEPS[i][0]);
  el.classList.add('qd-spot'); el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  $('qd-tip-text').textContent = STEPS[i][1];
  $('qd-tip-next').textContent = i === STEPS.length - 1 ? 'Done' : 'Next';
  tip.style.left = '50%'; tip.style.bottom = '16px'; tip.style.transform = 'translateX(-50%)'; tip.hidden = false;
  $('qd-tip-next').focus({ preventScroll: true });
}
$('qd-tip-next').addEventListener('click', () => showStep(step + 1));
$('qd-tip-skip').addEventListener('click', () => showStep(STEPS.length));
$('qd-help').addEventListener('click', () => showStep(0));
const dlgTut = $('qd-dlg-tut');
dlgTut.addEventListener('close', () => { if (dlgTut.returnValue === 'yes') showStep(0); });
try {
  if (!localStorage.getItem('quoteTut')) { localStorage.setItem('quoteTut', '1'); setTimeout(() => dlgTut.showModal(), 500); }
} catch { /* storage blocked: skip the first-visit prompt, the Tutorial button still works */ }

/* ---------- price list from the server (falls back to the built-in numbers) ---------- */
if (window.CALLBACK_URL) {
  fetch(window.CALLBACK_URL + '?action=baseline').then(r => r.json()).then(j => {
    if (j && j.baseline) { BL = { ...DEFAULT_BASELINE, ...j.baseline, placeholder: false }; updateSummary(); }
  }).catch(() => { /* offline or not published yet */ });
}

/* ===== BEGIN manual brick place mode (Q3). place.js holds the maths and is tested in Node; this block is only page wiring. =====
   "Place by hand" is a fill mode (fill.mode === 'manual'): the visitor lays EVERY brick, nothing is auto-laid and nothing is cut.
   Stored as S.surface.manual = [{type, x, y, rot}] (mm, degrees); the bricks, counts and price are recomputed from it. The only
   refusal is overlapping another placed brick. Manual mode coexists with the mix controls: they are hidden while it is on. */
const typeMap = () => Object.fromEntries(S.types.map(t => [t.id, t]));
function initPlaceMode(ctx) {
  const { THREE, scene, stage, canvas, camera, controls, $ } = ctx, r2 = v => Math.round(v * 100) / 100;
  const group = new THREE.Group(); scene.add(group);
  const label = document.createElement('div');
  label.className = 'qd-label'; label.hidden = true; label.style.pointerEvents = 'none'; stage.appendChild(label);
  const hint = $('qd-hint'), hintText = hint.textContent, modeSel = $('qd-mode');
  let on = false, snapOn = true, rot = 0, ghost = null, ghostEdge = null, last = null, lastPt = null, pd = null;
  modeSel.add(new Option('Place every brick by hand', 'manual'));
  const isManual = () => ctx.S().surface.fill.mode === 'manual';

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

  const where = e => { // pointer -> millimetres on the floor plane
    const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster(), hv = new THREE.Vector3();
    camera.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hv) ? [Math.max(-1e5, Math.min(1e5, hv.x)), Math.max(-1e5, Math.min(1e5, -hv.z))] : null;
  };
  function placeLabel() {
    if (!last || !ghost || !ghost.visible || label.hidden) return;
    const v = new THREE.Vector3(last.pose.x, ctx.typeOf().height + 8, -last.pose.y).project(camera);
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
    hint.textContent = v ? 'Place every brick yourself: click to place one. R or the wheel turns it 15°, hold Ctrl for 1° (Alt + wheel zooms). Snap lines it up with its neighbours; switch to Free for any angle. Right-click a brick to remove it.' : hintText;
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
const place = initPlaceMode({ THREE, scene, stage, canvas, camera, controls, $, S: () => S, typeOf, save, recompute, toast, extrude, clear,
  isEdit: () => editOn, isInvalid: () => invalid, leaveZone: () => { if (editZone != null) setEdit(null); }, markDirty: () => { dirty = true; } });
/* ===== END manual brick place mode ===== */

everythingChanged(); resize(); frame();
