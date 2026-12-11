// Quote designer: 3D floor with editable dots, brick fill and a rough price. Vanilla ES module + Three.js.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { PRESET_TYPES, fillSurface, presetShape, bbox, perimeter, polyArea, normalize, rect, selfIntersects } from './geom.js';
import { estimate, DEFAULT_BASELINE, rupees } from './estimate.js';
import { solve } from './tiler.js';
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
    fill: { mode: 'repeat', types: ['paver'], spacing: 5, angle: 0, pattern: 'herringbone' } },
});
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    const okPt = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
    if (!d || !d.surface || !Array.isArray(d.surface.outline) || d.surface.outline.length < 3 || !d.surface.outline.every(okPt)) return null;
    for (const p of PRESET_TYPES) if (!d.types.some(t => t.id === p.id)) d.types.push(clone(p));
    if (!d.types.some(t => t.id === d.surface.fill.types[0])) d.surface.fill.types = ['paver'];
    return d;
  } catch { return null; }
}
let S = load() || fresh();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* private window: fine */ } };
const typeOf = () => S.types.find(t => t.id === S.surface.fill.types[0]) || S.types[0];
const U = () => S.units;
let BL = DEFAULT_BASELINE;
let invalid = false, result = null, editOn = true, topView = false, dirty = true;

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
const top = () => typeOf().height + 4;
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
  if (editOn) {
    const dots = new THREE.Points(new THREE.BufferGeometry().setFromPoints(pts.map(v => v.clone().setY(top() + 2))),
      new THREE.PointsMaterial({ map: dotTex, size: 20, sizeAttenuation: false, transparent: true, alphaTest: .3, depthTest: false }));
    dots.renderOrder = 10; floorGroup.add(dots);
  }
  dirty = true;
}

const brickMat = new THREE.MeshStandardMaterial({ roughness: .85, metalness: 0 }); brickMat.shared = true;
function buildBricks() {
  clear(brickGroup);
  if (!result || result.tooMany) { dirty = true; return; }
  const t = typeOf(), base = new THREE.Color(t.color), { ang, cx, cy } = result.frame, cos = Math.cos(ang), sin = Math.sin(ang);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang), one = new THREE.Vector3(1, 1, 1), M = new THREE.Matrix4();
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  result.shapes.forEach((shape, k) => {
    const items = result.full.filter(f => f.k === k);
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
  for (const c of result.cut) brickGroup.add(new THREE.Mesh(extrude(c.ring, c.holes, t.height), cutMat));
  dirty = true;
}

/* edge-length labels and the area label sit in the page, projected from 3D every frame */
const labelBox = $('qd-labels');
let labels = [], areaLabel = null;
function buildLabels() {
  labelBox.innerHTML = '';
  labels = S.surface.outline.map(() => { const d = document.createElement('div'); d.className = 'qd-label'; labelBox.appendChild(d); return d; });
  areaLabel = document.createElement('div'); areaLabel.className = 'qd-label qd-label--area'; labelBox.appendChild(areaLabel);
}
function toScreen(p, y = 0) {
  const v = new THREE.Vector3(p[0], y, -p[1]).project(camera);
  return [(v.x + 1) / 2 * stage.clientWidth, (1 - v.y) / 2 * stage.clientHeight];
}
function updateLabels() {
  const o = S.surface.outline;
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
  const o = S.surface.outline;
  $('qd-dots').innerHTML = o.map((p, i) => {
    const q = o[(i + 1) % o.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const cell = (k, v) => `<td><input data-i="${i}" data-k="${k}" value="${toField(v, U())}" inputmode="decimal" aria-label="Dot ${i + 1} ${k === 'len' ? 'distance to next dot' : k === 'x' ? 'across' : 'up'}"></td>`;
    return `<tr><th scope="row">${i + 1}</th>${cell('x', p[0])}${cell('y', p[1])}${cell('len', len)}</tr>`;
  }).join('');
}
function syncDotValues() { // keep typing focus: only touch inputs that are not being edited
  const o = S.surface.outline, rows = $('qd-dots').rows;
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
  $('qd-lay-note').textContent =
    f.mode === 'pattern' && !rectLike && !solved ? 'Patterns need a rectangular brick. This one is laid as running bond.' :
    f.mode === 'tessellate' && !t.lattice && !rectLike && !solved ? (t.cellMsg || 'This shape has no interlock, so it is laid on a straight grid. Check the gaps.') :
    solved && (f.mode === 'tessellate' || f.mode === 'pattern') ? 'These bricks interlock with each other. Pick another choice to change how they fit together.' :
    f.mode === 'tessellate' && rectLike ? 'Plain rectangles interlock as running bond. Try the hexagon or the I-shaped brick.' :
    `Brick size ${fmtLen(b.w, U(), false)} x ${fmtLen(b.h, U(), false)} x ${fmtLen(t.height, U(), false)}`;
}

function updateSummary() {
  const sf = S.surface, o = sf.outline, t = typeOf();
  $('qd-shape-sum').textContent = invalid ? '' : `Floor area ${fmtArea(polyArea(o, sf.holes), U())}. Edges add up to ${fmtLen(perimeter(o), U())}.`;
  $('qd-shape-warn').hidden = !invalid;
  const box = $('qd-est'); box.className = 'qd-est';
  $('qd-placeholder').hidden = !BL.placeholder;
  if (invalid || !result) { box.innerHTML = '<p>Fix the outline to see a price.</p>'; return; }
  if (result.tooMany) { box.innerHTML = '<p>That is too many bricks to show. Make the floor smaller or the bricks bigger.</p>'; return; }
  const A = polyArea(o, sf.holes), c = result.counts;
  const E = estimate([{ id: sf.id, name: sf.name, areaMm2: A, counts: { [t.id]: { full: c.full, cut: c.cut } } }], { [t.id]: t }, BL);
  const row = (a, b, cls = '') => `<tr class="${cls}"><td>${a}</td><td>${b}</td></tr>`;
  box.innerHTML = `<p class="qd-big">${rupees(E.low)} to ${rupees(E.high)}</p>
    <p class="qd-range">Best guess ${rupees(E.total)}, with tax. About ${Math.round(E.plasticKg).toLocaleString('en-IN')} kg of recycled plastic.</p>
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
  result = invalid ? null : fillSurface(sf, typeOf(), sf.fill);
  buildFloor(); buildBricks(); updateSummary();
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
  S.surface.outline.forEach((p, i) => { const s = toScreen(p, top()), d = Math.hypot(s[0] - x, s[1] - y); if (d < bd) { bd = d; best = i; } });
  return best;
}
function nearestEdge(e) {
  const [x, y] = local(e), o = S.surface.outline; let best = -1, bd = Infinity; // always the nearest edge, so a new dot never makes the outline cross itself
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
    if (p) { S.surface.outline[drag] = p; shapeChanged(false); }
  } else if (editOn) canvas.style.cursor = pickDot(e) >= 0 ? 'grab' : 'crosshair';
});
canvas.addEventListener('pointerup', e => {
  if (drag >= 0) { drag = -1; controls.enabled = true; shapeChanged(true); return; }
  if (!down || down.right || !editOn || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
  down = null;
  const p = ground(e), o = S.surface.outline;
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
  const i = pickDot(e), o = S.surface.outline;
  if (i < 0) return;
  if (o.length <= 3) return toast('A floor needs at least 3 dots');
  o.splice(i, 1); shapeChanged(true);
});

/* ---------- the numbers table ---------- */
function parseSigned(s) { const neg = /^\s*-/.test(s), v = parseLen(s.replace(/^\s*-/, ''), U(), true); return v == null ? null : neg ? -v : v; }
$('qd-dots').addEventListener('change', e => {
  const el = e.target, i = +el.dataset.i, k = el.dataset.k, o = S.surface.outline, v = parseSigned(el.value);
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
  const w = parseLen($('qd-w').value, U(), true), h = parseLen($('qd-l').value, U(), true), b = bbox(S.surface.outline);
  if (!w || !h || w > 100000 || h > 100000) { toast('Could not read that number'); return syncShapeFields(); }
  S.surface.outline = S.surface.outline.map(([x, y]) => [Math.round(b.x0 + (x - b.x0) * w / (b.w || 1)), Math.round(b.y0 + (y - b.y0) * h / (b.h || 1))]);
  shapeChanged(true); frame();
});
document.querySelectorAll('[data-shape]').forEach(btn => btn.addEventListener('click', () => {
  const w = parseLen($('qd-w').value, U(), true) || 4000, h = parseLen($('qd-l').value, U(), true) || 3000;
  S.surface.outline = presetShape(btn.dataset.shape, clamp(w, 300, 100000), clamp(h, 300, 100000));
  shapeChanged(true); frame();
}));

/* ---------- brick + fill controls ---------- */
const fill = () => S.surface.fill;
$('qd-type').addEventListener('change', e => { fill().types = [e.target.value]; syncBrickFields(); save(); recompute(); });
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
  let h = '';
  for (let g = 50; g < 400; g += 50) h += `<path d="M${g} 0V400M0 ${g}H400" stroke="#dde5d8" stroke-width=".6"/>`;
  h += `<polygon points="${bd.pts.map(p => p[0] + ',' + sy(p[1])).join(' ')}" fill="${esc($('qd-brick-color').value)}" fill-opacity=".6" stroke="#14401f" stroke-width="1.5"/>`;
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
  S.types.push(t); fill().types = [t.id];
  if (sol.cells.length) { fill().mode = 'tessellate'; fill().cell = 0; }
  else toast(sol.message || 'This shape has no interlock.');
  dlgBrick.close(); renderTypes(); syncBrickFields(); save(); recompute();
});

/* ---------- tutorial ---------- */
const STEPS = [
  ['#qd-settings', 'Settings: switch between metric and imperial units.'],
  ['#qd-edit', 'Edit dots: click the floor to add a dot, drag a dot to move it, right-click a dot to delete it. The floor is highlighted in green.'],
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

everythingChanged(); resize(); frame();
