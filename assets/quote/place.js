// Manual brick placing for the quote designer: ghost pose, snapping, overlap + interlock test, and cutting the auto-fill.
// Pure (no DOM) so Node can test it. Units: millimetres, y up. A pose {type, x, y, rot}: the brick's bounding-box centre
// is at (x, y) and the brick is turned `rot` degrees anticlockwise about it.
import pc from '../vendor/polygon-clipping.esm.js';
import { area, bbox, centroid, normalize, rotate, translate, inRing, polyArea, ringArea } from './geom.js';

export const OVERLAP_MM2 = 1;     // overlap below this is "touching", not overlapping
export const TOUCH_MM = 1.5;      // two parallel edges this close (plus the joint gap) share boundary
export const SNAP_MM = 150;       // snap to edges within this distance of the cursor
export const ROT_WINDOW = 60;     // snap only to poses within this many degrees of the rotation the visitor chose
const MIN_SHARED = 5;             // a shared stretch shorter than this is a corner touch, not an edge
const MAGNET = 25;                // slide the ghost flush with a target edge's end when this close

const rad = d => d * Math.PI / 180;
const ccw = r => ringArea(r) < 0 ? [...r].reverse() : r;
const boxHit = (a, b) => !(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0);
const centered = type => { const b = ccw(normalize(type.outline)), [cx, cy] = centroid(b); return translate(b, -cx, -cy); };

/** World ring (anticlockwise) of a brick of `type` at pose {x, y, rot}. */
export const brickRing = (type, p) => translate(rotate(centered(type), rad(p.rot || 0), 0, 0), p.x, p.y);

/** Area of overlap between two simple rings. */
export function overlap(a, b) {
  if (!boxHit(bbox(a), bbox(b))) return 0;
  let r; try { r = pc.intersection([a], [b]); } catch { return 0; }
  return r.reduce((s, p) => s + polyArea(p[0], p.slice(1)), 0);
}

/**
 * Shared boundary between rings a and b: edges that point opposite ways, lie within `tol` of each other and overlap lengthwise.
 * Returns [{p, q, len}], the shared stretch on a's edge.
 */
export function sharedEdges(a, b, tol = TOUCH_MM) {
  const out = [];
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = a[(i + 1) % a.length], dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
    if (L < 1e-9) continue;
    const ux = dx / L, uy = dy / L;
    for (let j = 0; j < b.length; j++) {
      const r = b[j], s = b[(j + 1) % b.length], ex = s[0] - r[0], ey = s[1] - r[1], M = Math.hypot(ex, ey);
      if (M < 1e-9 || Math.abs(ux * ey - uy * ex) / M > 1e-4 || ux * ex + uy * ey > 0) continue;
      if (Math.abs((r[0] - p[0]) * -uy + (r[1] - p[1]) * ux) > tol) continue;
      const t0 = (r[0] - p[0]) * ux + (r[1] - p[1]) * uy, t1 = (s[0] - p[0]) * ux + (s[1] - p[1]) * uy;
      const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(L, Math.max(t0, t1));
      if (hi - lo >= MIN_SHARED) out.push({ p: [p[0] + ux * lo, p[1] + uy * lo], q: [p[0] + ux * hi, p[1] + uy * hi], len: hi - lo });
    }
  }
  return out;
}

/** number of distinct lines the shared stretches lie on (stretches on one line count once) */
export function nonCollinear(edges, tol = TOUCH_MM * 4) {
  const lines = [];
  for (const e of edges) {
    const dx = e.q[0] - e.p[0], dy = e.q[1] - e.p[1], L = Math.hypot(dx, dy);
    let ang = Math.atan2(dy, dx); if (ang < 0) ang += Math.PI; if (ang >= Math.PI - 1e-9) ang = 0; // direction without sign
    const c = (-Math.sin(ang)) * e.p[0] + Math.cos(ang) * e.p[1];
    if (!lines.some(l => Math.min(Math.abs(l.ang - ang), Math.PI - Math.abs(l.ang - ang)) < 1e-3 && Math.abs(l.c - c) < tol)) lines.push({ ang, c });
  }
  return lines.length;
}

/** true if the ring does not touch the floor at all (a gentle note only: such a brick is still allowed) */
export function offFloor(ring, floor) {
  try { return pc.intersection([floor.outline, ...(floor.holes || [])], [ring]).reduce((s, p) => s + polyArea(p[0], p.slice(1)), 0) <= Math.max(OVERLAP_MM2, 0.002 * area(ring)); } catch { return false; }
}

/**
 * Indices of hand-placed bricks that lie wholly off the floor (outside the outline, or inside a hole). Cheap tests first: a brick
 * whose centre stands on the floor is never "off", and one whose box misses the floor's box always is.
 */
export function offFloorIndices(manual, types, floor) {
  const fb = bbox(floor.outline), out = [];
  (manual || []).forEach((m, i) => {
    if (!types[m.type]) return;
    const ring = brickRing(types[m.type], m), c = [m.x, m.y], b = bbox(ring);
    if (b.x1 < fb.x0 || b.x0 > fb.x1 || b.y1 < fb.y0 || b.y0 > fb.y1) return out.push(i);
    if (inRing(c, floor.outline) && !(floor.holes || []).some(h => inRing(c, h))) return;
    if (offFloor(ring, floor)) out.push(i);
  });
  return out;
}

export const HISTORY_CAP = 100;
/**
 * Undo / redo for hand-placed bricks. Session only (the page never saves it). Every change goes through add() or remove() so it is
 * recorded as one step: remove() takes a list of indices (one step, e.g. "Remove them" or a right-click). Cap: `cap` steps.
 * undo(list) / redo(list) change `list` in place and return the step they applied ('add' | 'del'), or null when there is nothing to do.
 */
export function makeHistory(cap = HISTORY_CAP) {
  let past = [], future = [];
  const put = (list, items) => { for (const [i, m] of items) list.splice(i, 0, m); };                      // ascending indices
  const take = (list, items) => { for (let k = items.length - 1; k >= 0; k--) list.splice(items[k][0], 1); };
  const rec = op => { past.push(op); if (past.length > cap) past.shift(); future = []; };
  return {
    add(list, m) { list.push(m); rec({ kind: 'add', items: [[list.length - 1, m]] }); },
    remove(list, idx) {
      const items = [...new Set(idx)].filter(i => i >= 0 && i < list.length).sort((a, b) => a - b).map(i => [i, list[i]]);
      if (!items.length) return 0;
      take(list, items); rec({ kind: 'del', items }); return items.length;
    },
    undo(list) { const op = past.pop(); if (!op) return null; (op.kind === 'add' ? take : put)(list, op.items); future.push(op); return op.kind; },
    redo(list) { const op = future.pop(); if (!op) return null; (op.kind === 'add' ? put : take)(list, op.items); past.push(op); return op.kind; },
    clear() { past = []; future = []; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    get steps() { return past.length; },
  };
}

/**
 * Judge a candidate ring against the placed manual bricks (rings). The ONLY refusal is overlapping a placed brick: the floor
 * edge and holes do not matter (floor edges and holes are still snap targets and count as `walls`).
 * Interlock = no overlap, and the shared boundary with other bricks lies on at least 2 different lines.
 * -> { ok, reason: ''|'overlaps', interlock, contacts, walls }
 */
export function judge(ring, rings, floor, gap = 0) {
  const tol = TOUCH_MM + gap, bb = bbox(ring), box = { x0: bb.x0 - tol, y0: bb.y0 - tol, x1: bb.x1 + tol, y1: bb.y1 + tol };
  let ov = 0, shared = [];
  for (const b of rings) {
    if (!boxHit(box, bbox(b))) continue;       // (box is grown by tol so bricks that only touch are still checked)
    ov += overlap(ring, b); shared = shared.concat(sharedEdges(ring, b, tol));
  }
  if (ov > OVERLAP_MM2) return { ok: false, reason: 'overlaps', interlock: false, contacts: 0, walls: 0 };
  const walls = nonCollinear([[...ccw(floor.outline)].reverse(), ...(floor.holes || []).map(ccw)].flatMap(r => sharedEdges(ring, r, TOUCH_MM)));
  const contacts = nonCollinear(shared);
  return { ok: true, reason: '', interlock: contacts >= 2, contacts, walls };
}

const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

/**
 * Snap candidates: for each nearby edge of a placed brick (or the floor / a hole) and each edge of the ghost, turn the ghost so
 * the two edges are antiparallel (ghost outside the brick, inside the floor), slide it along the edge to the cursor, and make
 * it flush with the target edge's end if that is within MAGNET mm. `gap` is the joint kept between bricks.
 * Returns [{x, y, rot, near, turn}] (near = cursor distance to the target edge, turn = degrees away from the chosen rotation).
 */
export function snapCandidates(type, cursor, rot, rings, floor, gap = 0, reach = SNAP_MM) {
  const base = centered(type), out = [];
  const targets = rings.map(r => ({ r, g: gap }));
  targets.push({ r: [...ccw(floor.outline)].reverse(), g: 0 });          // the floor is "inside out": its free side is inside
  for (const h of floor.holes || []) targets.push({ r: ccw(h), g: 0 });
  for (const { r, g } of targets) {
    const b = bbox(r);
    if (cursor[0] < b.x0 - reach || cursor[0] > b.x1 + reach || cursor[1] < b.y0 - reach || cursor[1] > b.y1 + reach) continue;
    for (let j = 0; j < r.length; j++) {
      const s = r[j], e = r[(j + 1) % r.length], ex = e[0] - s[0], ey = e[1] - s[1], M = Math.hypot(ex, ey);
      if (M < MIN_SHARED) continue;
      const ux = ex / M, uy = ey / M, nx = -uy, ny = ux, c = (cursor[0] - s[0]) * ux + (cursor[1] - s[1]) * uy;
      const near = Math.hypot(cursor[0] - (s[0] + ux * Math.max(0, Math.min(M, c))), cursor[1] - (s[1] + uy * Math.max(0, Math.min(M, c))));
      if (near > reach) continue;
      const tAng = Math.atan2(ey, ex);
      for (let i = 0; i < base.length; i++) {
        const bp = base[i], bq = base[(i + 1) % base.length], a = tAng + Math.PI - Math.atan2(bq[1] - bp[1], bq[0] - bp[0]);
        const deg = ((a * 180 / Math.PI) % 360 + 360) % 360, turn = angDiff(deg, rot);
        if (turn > ROT_WINDOW) continue;
        const R = rotate(base, a, 0, 0), p = R[i], q = R[(i + 1) % R.length];
        const pu = (p[0] - s[0]) * ux + (p[1] - s[1]) * uy, qu = (q[0] - s[0]) * ux + (q[1] - s[1]) * uy;   // ghost edge runs pu -> qu (qu < pu)
        const tau0 = c + s[0] * ux + s[1] * uy;           // shift that puts the ghost centre level with the cursor along the edge
        let tau = tau0, best = MAGNET;
        for (const t of [-qu, M - pu, -pu, M - qu]) if (Math.abs(t - tau0) < best) { best = Math.abs(t - tau0); tau = t; }
        tau = Math.max(MIN_SHARED - pu, Math.min(M - MIN_SHARED - qu, tau));
        if (!Number.isFinite(tau) || MIN_SHARED - pu > M - MIN_SHARED - qu) continue;
        const nu = (s[0] - p[0]) * nx + (s[1] - p[1]) * ny - g;                                                // put the edge on the target line, less the joint
        out.push({ x: nu * nx + tau * ux, y: nu * ny + tau * uy, rot: deg, near, turn });
      }
    }
  }
  return out;
}

/**
 * Pick the pose for the ghost under the cursor. mode 'free' uses the cursor as is. mode 'snap' takes the best snap pose that
 * is placeable (interlocking first, then more contact lines, then nearer), else the cursor.
 * -> { pose:{x,y,rot}, ring, ok, reason, interlock, contacts, snapped }
 */
export function chooseGhost({ type, types, cursor, rot, mode, manual, floor, gap = 0 }) {
  const rings = manual.filter(m => types[m.type]).map(m => brickRing(types[m.type], m));
  const at = (pose, snapped) => { const ring = brickRing(type, pose); return { pose: { x: pose.x, y: pose.y, rot: pose.rot }, ring, snapped, ...judge(ring, rings, floor, gap) }; };
  if (mode === 'snap') {
    const cands = snapCandidates(type, cursor, rot, rings, floor, gap).sort((a, b) => a.near + a.turn - b.near - b.turn).slice(0, 48);
    let best = null;
    for (const c of cands) {
      const g = at(c, true);
      if (!g.ok) continue;
      const score = (g.interlock ? 0 : 1e6) - g.contacts * 1e4 - g.walls * 2e3 + c.near + c.turn * 0.5;
      if (!best || score < best.score) best = { ...g, score };
    }
    if (best) return { ...best, off: best.ok && best.interlock === false && offFloor(best.ring, floor) };
  }
  const g = at({ x: cursor[0], y: cursor[1], rot }, false);
  return { ...g, off: g.ok && !g.interlock && offFloor(g.ring, floor) };
}

export const STEP = 15, FINE = 1;
/** degrees to turn the ghost: dir sign gives the way, Ctrl = 1 degree (else 15), Shift reverses */
export const turnBy = (dir, { ctrl = false, shift = false } = {}) => (dir < 0 ? -1 : 1) * (shift ? -1 : 1) * (ctrl ? FINE : STEP);
export const norm360 = a => ((a % 360) + 360) % 360;

/**
 * Manual mode: the visitor lays EVERY brick, so there is no auto-fill. Returns the same shape as fillMix() in mix.js:
 *  { layers:[{type, res}], counts:{typeId:{full, cut:0}}, total:{full, cut:0}, tooMany:false, note:'', areaMm2 }
 * with one (empty) layer per brick type placed by hand, so the page's 3D loop and price code work unchanged. The hand-placed
 * bricks themselves are drawn by the place-mode code. Each brick counts as one whole brick, never cut.
 * areaMm2 = laid area, for mortar and labour (the page uses it instead of the floor area).
 */
export function manualResult(manual, types) {
  const layers = [], counts = {}; let n = 0, areaMm2 = 0;
  for (const m of manual || []) {
    const t = types[m.type]; if (!t) continue;
    if (!counts[m.type]) {
      counts[m.type] = { full: 0, cut: 0 };
      layers.push({ type: t, res: { frame: { ang: 0, cx: 0, cy: 0 }, shapes: [], full: [], cut: [], counts: { full: 0, cut: 0 }, tooMany: false } });
    }
    counts[m.type].full++; layers.find(l => l.type.id === m.type).res.counts.full++; n++; areaMm2 += area(t.outline);
  }
  return { layers, counts, total: { full: n, cut: 0 }, tooMany: false, note: '', areaMm2 };
}

/** index of the topmost manual brick under world point pt, or -1 */
export function pick(manual, types, pt) {
  for (let i = manual.length - 1; i >= 0; i--) if (types[manual[i].type] && inRing(pt, brickRing(types[manual[i].type], manual[i]))) return i;
  return -1;
}
