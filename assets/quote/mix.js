// Brick mixes: zones, patches and patterns on top of fillSurface(). Pure (no DOM). Units: mm.
// fillMix(surface, types, fill) -> { layers:[{type, res}], counts:{typeId:{full,cut}}, total:{full,cut}, tooMany, note }
// A layer is one fillSurface() result for one brick type, so the 3D view and the price loop over layers.
// fill.mix: 'none' | 'zones' | 'patches' | 'pattern'. Old drafts have no mix field, which means 'none'.
//   zones:   fill.zones [{outline, fill:{mode,types:[id],spacing,angle,pattern,cell}}]; earlier zones win, the surface fill covers the rest
//   patches: fill.types + fill.ratio {id:n} + fill.seed; all types must share one footprint
//   pattern: fill.motif 'flower'|'herringbone'|'basketweave'|'course'|'ring', fill.motifN (course), fill.ringN (ring), fill.types [main, accent]; same footprint rule
import pc from '../vendor/polygon-clipping.esm.js';
import { fillSurface, fullRing, polyArea, bbox, rotate, selfIntersects } from './geom.js';

export const MOTIFS = [
  { id: 'flower', name: 'Flower: one brick surrounded by six', needs: 'a hexagon brick' },
  { id: 'herringbone', name: 'Herringbone in two colours', needs: 'a rectangular brick' },
  { id: 'basketweave', name: 'Basket weave in two colours', needs: 'a brick twice as long as it is wide' },
  { id: 'course', name: 'A different row every N rows', needs: '' },
  { id: 'ring', name: 'Border: a course of the second brick all round', needs: '' },
];

const same = (p, q) => Math.abs(p[0] - q[0]) < 0.5 && Math.abs(p[1] - q[1]) < 0.5;
/** true when every type has the same outline (so one lattice serves them all) */
export function sharedFootprint(types) {
  const n = types.map(t => { const b = bbox(t.outline); return t.outline.map(([x, y]) => [x - b.x0, y - b.y0]); });
  return n.every(o => o.length === n[0].length && o.every((p, i) => same(p, n[0][i])));
}

const open = r => (r.length > 1 && same(r[0], r[r.length - 1]) ? r.slice(0, -1) : r);
const surfacesOf = (mp, ref) => mp.map(p => ({ outline: open(p[0]), holes: p.slice(1).map(open), ref })).filter(s => s.outline.length >= 3 && polyArea(s.outline, s.holes) > 1);

/** split a surface into zone regions (earlier zones win) and the rest */
export function regions(surface, zones) {
  let rest = [[surface.outline, ...(surface.holes || [])]];
  const out = [];
  for (const z of zones) {
    if (!z.outline || z.outline.length < 3 || selfIntersects(z.outline) || !rest.length) { out.push([]); continue; }
    try {
      out.push(surfacesOf(pc.intersection(rest, [z.outline]), z.outline));
      rest = pc.difference(rest, [z.outline]);
    } catch { out.push([]); }
  }
  return { zones: out, rest: surfacesOf(rest, surface.outline) };
}

/** fill settings of a zone or of the surface, with the type's own gap when a mix is on */
function fillFor(fill, type, mixOn) { return mixOn && type.gap != null ? { ...fill, spacing: type.gap } : fill; }
const MODE = { herringbone: { mode: 'pattern', pattern: 'herringbone' }, basketweave: { mode: 'pattern', pattern: 'basketweave' } };

function rng(seed) { // mulberry32
  let a = seed | 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** every brick of a result (whole and cut) as one list, with its centre in world coordinates */
function units(res) {
  const { ang, cx, cy } = res.frame, c = Math.cos(ang), s = Math.sin(ang), bs = res.shapes.map(bbox), out = [];
  for (const f of res.full) {
    const X = bs[f.k].x0 + bs[f.k].w / 2 + f.x - cx, Y = bs[f.k].y0 + bs[f.k].h / 2 + f.y - cy;
    out.push({ f, cut: false, x: cx + X * c - Y * s, y: cy + X * s + Y * c });
  }
  for (const f of res.cut) { const b = bbox(f.ring); out.push({ f, cut: true, x: b.x0 + b.w / 2, y: b.y0 + b.h / 2 }); }
  return out;
}

/** patches: grow blobs of the other types until each has its share. Same seed, same result. */
function patchSlots(us, ids, ratio, seed) {
  const N = us.length, slot = new Int8Array(N), sum = ids.reduce((s, id) => s + ratio[id], 0);
  const base = ids.reduce((m, id, i) => (ratio[id] > ratio[ids[m]] ? i : m), 0), rnd = rng(seed);
  slot.fill(base);
  if (!N) return slot;
  let free = Array.from({ length: N }, (_, i) => i);
  ids.forEach((id, si) => {
    if (si === base) return;
    const want = Math.min(free.length, Math.max(1, Math.round(N * ratio[id] / sum)));
    const blobs = Math.min(24, Math.max(1, Math.round(want / Math.max(6, 0.03 * N)))), noise = new Float64Array(N).map(() => rnd());
    let left = want;
    for (let b = 0; b < blobs && left > 0; b++) {
      const size = b === blobs - 1 ? left : Math.min(left, Math.ceil(want / blobs)), sp = us[free[Math.floor(rnd() * free.length)]];
      // nearest free bricks to the seed brick, with a little noise so the edge is not a perfect circle
      const d = new Map(free.map(i => [i, Math.hypot(us[i].x - sp.x, us[i].y - sp.y) * (1 + 0.5 * noise[i])]));
      // ponytail: full sort per blob, fine up to MAX_BRICKS; use a heap if blobs get slow
      const take = free.slice().sort((p, q) => d.get(p) - d.get(q)).slice(0, size);
      for (const i of take) slot[i] = si;
      const gone = new Set(take); free = free.filter(i => !gone.has(i)); left -= take.length;
    }
  });
  return slot;
}

/** pattern motifs give each brick a slot: 0 = main brick, 1 = accent */
function motifSlot(u, fill, kind) {
  const f = u.f;
  if (kind === 'flower') return (((f.i + 3 * f.j) % 7) + 7) % 7 === 0 ? 1 : 0;   // hub + its 6 neighbours tile the plane (7-cell code)
  if (kind === 'herringbone') return f.k & 1;
  if (kind === 'basketweave') return f.k >> 1 & 1;
  const n = Math.max(2, fill.motifN | 0 || 4);
  return ((f.j % n) + n) % n === 0 ? 1 : 0;
}

/** distance from point p to the nearest edge of the surface (its outline and its holes) */
function edgeDist(p, rings) {
  let m = Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
    m = Math.min(m, Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]));
  }
  return m;
}
/**
 * border ring: a brick (whole or cut) is an accent when any corner of it lies in the band along the surface edge
 * (and along the edge of every hole). The band is N rows deep: a brick of row N starts N-1 rows from the edge.
 */
function ringSlots(us, res, surface, N, gap, type) {
  const b = bbox(type.outline), pitch = Math.min(b.w, b.h) + gap, band = (Math.max(1, N) - 0.5) * pitch, edges = [surface.outline, ...(surface.holes || [])];
  return us.map(u => ((u.cut ? u.f.ring : fullRing(res, u.f)).some(p => edgeDist(p, edges) < band) ? 1 : 0));
}

/** split a fillSurface result into one result per slot */
function split(res, us, slotOf, nSlots) {
  const parts = Array.from({ length: nSlots }, () => ({ ...res, full: [], cut: [], counts: { full: 0, cut: 0 } }));
  us.forEach((u, n) => { const p = parts[slotOf(u, n)]; (u.cut ? p.cut : p.full).push(u.f); p.counts[u.cut ? 'cut' : 'full']++; });
  return parts;
}

export function fillMix(surface, types, fill) {
  const byId = Array.isArray(types) ? Object.fromEntries(types.map(t => [t.id, t])) : types;
  const first = byId[(fill.types || [])[0]] || Object.values(byId)[0];
  const out = { layers: [], counts: {}, total: { full: 0, cut: 0 }, tooMany: false, note: '' };
  if (surface && surface.kind === 'roof') return out;   // roofs are metal sheet, never bricks (whatever an old draft's fill says)
  const add =(type, res) => {
    if (res.tooMany) out.tooMany = true;
    if (!res.counts.full && !res.counts.cut) return;
    out.layers.push({ type, res });
    const c = out.counts[type.id] || (out.counts[type.id] = { full: 0, cut: 0 });
    c.full += res.counts.full; c.cut += res.counts.cut; out.total.full += res.counts.full; out.total.cut += res.counts.cut;
  };
  const plain = (surfs, type, fl, mixOn) => { for (const s of surfs) add(type, fillSurface(s, type, fillFor(fl, type, mixOn))); };
  const mix = fill.mix || 'none';
  const whole = [{ ...surface, ref: surface.outline }];

  if (mix === 'zones' && (fill.zones || []).length) {
    const R = regions(surface, fill.zones);
    fill.zones.forEach((z, i) => {
      plain(R.zones[i], byId[(z.fill.types || [])[0]] || first, z.fill, true);
    });
    plain(R.rest, first, fill, true);
    return out;
  }
  if (mix === 'patches' || mix === 'pattern') {
    const ts = (fill.types || []).map(id => byId[id]).filter(Boolean);
    let ids = ts.map(t => t.id), ratio = fill.ratio || {};
    if (mix === 'patches') ids = ids.filter(id => ratio[id] > 0); else ids = ids.slice(0, 2);
    const used = ids.map(id => byId[id]);
    if (used.length >= 2 && !sharedFootprint(used)) { out.note = 'footprint'; }
    else if (used.length >= 2) {
      const kind = fill.motif || 'flower';
      let fl = fill;
      if (mix === 'pattern') fl = { ...fill, ...(MODE[kind] || {}), ...(kind === 'flower' ? { mode: 'tessellate' } : {}) };
      if (mix === 'pattern' && kind === 'flower' && !used[0].lattice?.uniform) { out.note = 'motif'; }
      else {
        const res = fillSurface(whole[0], used[0], fillFor(fl, used[0], true));
        if (res.tooMany) { out.tooMany = true; return out; }
        const us = units(res);
        const slots = mix === 'patches' ? patchSlots(us, ids, ratio, fill.seed | 0 || 1) : mix === 'pattern' && kind === 'ring' ? ringSlots(us, res, surface, fill.ringN | 0 || 1, fillFor(fl, used[0], true).spacing, used[0]) : null;
        const parts = split(res, us, slots ? (u, n) => slots[n] : u => motifSlot(u, fill, kind), used.length);
        parts.forEach((p, i) => add(used[i], p));
        return out;
      }
    }
  }
  plain(whole, first, fill, false);
  return out;
}
