// Brick catalogue rules for the quote designer. Pure (no DOM), tested in Node.
// The server (GET ?action=baseline) may send {presets:[{id, standard, ...sizes}], wallBlacklist:[ids]}. Only the `standard` flag and the
// blacklist are read; sizes are informational and no price is ever read or kept. If the answer is missing or wrong the defaults apply.
//   standard: a stock product (the rest are made to order, they need a new mould)
//   wallBlacklist: bricks that cannot be used on WALL surfaces (floors and roofs are unaffected)

export const DEFAULT_CATALOGUE = { fromServer: false, standard: { paver: true, ipaver: true }, wallBlacklist: ['ipaver'] };
const MAX_PRESETS = 40, MAX_BLACK = 50, MAX_ID = 64;
const okId = v => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID;
const clone = o => JSON.parse(JSON.stringify(o));

/** what the server sent, reduced to {fromServer, standard:{id:bool}, wallBlacklist:[id]}; anything unusable falls back to the defaults */
export function parseCatalogue(b) {
  const out = clone(DEFAULT_CATALOGUE);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return out;
  let found = false;
  if (Array.isArray(b.presets)) {
    for (const p of b.presets.slice(0, MAX_PRESETS)) if (p && typeof p === 'object' && okId(p.id) && typeof p.standard === 'boolean') { out.standard[p.id] = p.standard; found = true; }
  }
  if (Array.isArray(b.wallBlacklist)) {
    out.wallBlacklist = [...new Set(b.wallBlacklist.filter(okId))].slice(0, MAX_BLACK); found = true;
  }
  out.fromServer = found;
  return out;
}

/** put the standard flag of the catalogue on the preset bricks (outlines, sizes and colours are never touched). Custom bricks get no flag. */
export function applyCatalogue(types, cat) {
  for (const t of types) if (t.preset) t.standard = Object.hasOwn(cat.standard, t.id) ? cat.standard[t.id] : false;
  return types;
}

/** may this brick be used on a surface of this kind? */
export const allowedOn = (t, kind, cat) => kind !== 'wall' || !cat.wallBlacklist.includes(t.id);
export const usableTypes = (types, kind, cat) => types.filter(t => allowedOn(t, kind, cat));

/**
 * A wall whose fill, zones or hand-placed bricks use a brick that is not for walls.
 * Pure: returns { changed, blocked, fill (a fixed copy), replaced:[{from,to}], zones: n, dropManual:[indices] }.
 * The blocked brick is replaced by the first allowed brick of the fill itself, else the first allowed brick of `types`
 * (the caller passes them in the order they are offered). blocked: true means no brick at all is allowed on walls.
 */
export function fixWallFill(surface, types, cat) {
  const none = { changed: false, blocked: false };
  if (!surface || surface.kind !== 'wall' || !surface.fill) return none;
  const bad = id => !allowedOn({ id }, 'wall', cat), f = clone(surface.fill), ids = Array.isArray(f.types) ? f.types : [];
  const manual = Array.isArray(surface.manual) ? surface.manual : [], zones = Array.isArray(f.zones) ? f.zones : [];
  const dropManual = manual.map((m, i) => (m && bad(m.type) ? i : -1)).filter(i => i >= 0);
  const zoneBad = zones.filter(z => z && z.fill && bad((z.fill.types || [])[0]));
  if (!ids.some(bad) && !zoneBad.length && !dropManual.length) return none;
  const ok = usableTypes(types, 'wall', cat);
  if (!ok.length) return { ...none, blocked: true };
  let next = [...new Set(ids.filter(id => !bad(id)))];
  if (!next.length) next = [ok[0].id];
  const to = next[0], replaced = ids.filter(bad).map(from => ({ from, to }));
  if (ids.length && bad(ids[0])) f.cell = 0;                      // the interlock choice belongs to the old brick
  f.types = next;
  if (f.ratio && typeof f.ratio === 'object') for (const id of Object.keys(f.ratio)) if (bad(id)) delete f.ratio[id];
  for (const z of zoneBad) { z.fill.types = [to]; z.fill.cell = 0; }
  return { changed: true, blocked: false, fill: f, replaced, zones: zoneBad.length, dropManual };
}

/** the sentence shown to the visitor when a wall was fixed ('' if nothing changed) */
export function describeFix(r, names = {}) {
  if (!r || !r.changed) return '';
  const n = id => names[id] || id, parts = [];
  const from = [...new Set((r.replaced || []).map(x => n(x.from)))];
  if (from.length) parts.push(`${from.join(' and ')} ${from.length > 1 ? 'are' : 'is'} not for walls, so this wall now uses ${n(r.replaced[0].to)}.`);
  if (r.zones) parts.push(`${r.zones} zone${r.zones === 1 ? '' : 's'} changed the same way.`);
  const d = (r.dropManual || []).length;
  if (d) parts.push(`${d} hand-placed brick${d === 1 ? ' that was' : 's that were'} not for walls ${d === 1 ? 'was' : 'were'} removed.`);
  return parts.join(' ');
}
