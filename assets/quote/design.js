// A saved design -> the shape the page draws. Pure (no DOM), tested in Node: test-design.mjs.
// Used by the designer (its own saved draft) and by QuoteApp.load (any design handed in, e.g. a customer's request in the desktop app).
// design = { units, mode: floor|wall|building, types, surfaces:[{id, kind, name, outline, holes, fill, manual, place?}], active, building:{rooms, walls, wallHeight, roof}, stash }
import { PRESET_TYPES, selfIntersects } from './geom.js';
import { MOTIFS } from './mix.js';
import { migrate, roomId } from './building.js';
import { cleanExtras } from './extras.js';

export const MAX_SURFACES = 400;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const clone = o => JSON.parse(JSON.stringify(o));
export const okPt = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
export const okRing = r => Array.isArray(r) && r.length >= 3 && r.every(okPt);
export const newFill = (mode = 'repeat', spacing = 5) => ({ mode, types: ['paver'], spacing, angle: 0, pattern: 'herringbone', mix: 'none', ratio: {}, seed: 1, zones: [], motif: 'flower', motifN: 4 });
export const freshFill = kind => (kind === 'wall' ? newFill('bond', 10) : newFill());

/** give a loaded or new design the shape the page needs (old one-surface drafts become one floor) */
export function wrap(d) {
  migrate(d);
  const b = d.building;
  b.rooms = b.rooms.filter(r => r && okRing(r.outline)).map((r, i) => ({ ...r, id: roomId(r, i), name: String(r.name || 'Room ' + (i + 1)).slice(0, 40) }));
  b.walls = b.walls.filter(w => w && okPt(w.a) && okPt(w.b));
  b.wallHeight = clamp(Math.round(b.wallHeight), 1000, 10000);
  d.stash = d.stash && typeof d.stash === 'object' ? d.stash : {};
  for (const k of Object.keys(d.stash)) { const st = d.stash[k]; if (!st || !Array.isArray(st.surfaces) || !st.surfaces.length || !st.surfaces.every(s => s && okRing(s.outline))) delete d.stash[k]; }
  if (!d.surfaces.some(s => s.id === d.active)) d.active = d.surfaces[0] && d.surfaces[0].id;
  Object.defineProperty(d, 'surface', { get: () => d.surfaces.find(s => s.id === d.active) || d.surfaces[0], enumerable: false, configurable: true });
  return d;
}

/** old drafts have no mix fields: fill them in, and drop anything that no longer makes sense */
export function normFill(d) {
  const has = id => d.types.some(t => t.id === id);
  for (const sf of [...d.surfaces, ...Object.values(d.stash).flatMap(x => x.surfaces)]) {
    sf.holes = (Array.isArray(sf.holes) ? sf.holes : []).filter(okRing);
    const f = sf.fill || (sf.fill = freshFill(sf.kind));
    f.types = (Array.isArray(f.types) ? f.types : []).filter(has); if (!f.types.length) f.types = ['paver'];
    if (!['none', 'zones', 'patches', 'pattern'].includes(f.mix)) f.mix = 'none';
    if (!f.ratio || typeof f.ratio !== 'object') f.ratio = {};
    if (!Number.isFinite(f.seed)) f.seed = 1;
    if (!MOTIFS.some(m => m.id === f.motif)) f.motif = 'flower';
    if (!(f.motifN >= 2)) f.motifN = 4;
    if (!(f.ringN >= 1 && f.ringN <= 20)) f.ringN = 1; f.ringN = Math.round(f.ringN);   // border width (pattern 'ring'), in bricks
    f.zones = (Array.isArray(f.zones) ? f.zones : []).filter(z => z && okRing(z.outline) && z.fill && has((z.fill.types || [])[0]));
    if (sf.kind === 'roof') sf.material = 'metal';   // a roof is metal sheet, never bricks; any old fill/manual data stays in the file but is not used
    sf.manual = (Array.isArray(sf.manual) ? sf.manual : []).filter(m => m && has(m.type) && [m.x, m.y, m.rot].every(Number.isFinite));   // hand-placed bricks (manual mode)
  }
  return d;
}

/**
 * Any design (the page's own draft, a request stored on the server, an old one-surface draft) -> a design the page can draw, or null.
 * Works on a copy: the caller's object is not changed. Never throws.
 */
export function normalizeDesign(raw) {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const d = clone(raw);
    const list = Array.isArray(d.surfaces) ? d.surfaces : d.surface ? [d.surface] : null;
    if (!list || list.length > MAX_SURFACES || !list.every(s => s && okRing(s.outline))) return null;
    d.types = (Array.isArray(d.types) ? d.types : []).filter(t => t && typeof t.id === 'string' && okRing(t.outline) && t.height > 0);
    for (const p of PRESET_TYPES) if (!d.types.some(t => t.id === p.id)) d.types.push(clone(p));
    const seen = new Set();   // every surface needs its own id: scene nodes are keyed by it
    list.forEach((s, i) => {
      let id = String(s.id == null ? 's' + i : s.id);
      while (seen.has(id)) id += '_';
      seen.add(id); s.id = id; s.kind = s.kind || 'floor'; s.name = String(s.name || s.kind).slice(0, 40);
    });
    wrap(d); normFill(d);
    d.extras = cleanExtras(d.extras, d.building.rooms);   // furniture / other boxes: kept in every mode (so a switch to floor mode and back loses nothing), shown and sent in building mode only
    if (!d.surfaces.length) {   // a building saved without its derived parts: the page derives them from the rooms, if the rooms allow it
      if (d.mode !== 'building' || !d.building.rooms.length || d.building.rooms.some(r => selfIntersects(r.outline))) return null;
    }
    return d;
  } catch { return null; }
}
