// Length formatting and parsing. Everything is stored in mm; units only change what people see and type.
const IN = 25.4, FT = 304.8;
const trim = n => String(+n.toFixed(2));

/** big = floor-scale lengths (m / ft), small = brick-scale lengths (mm / in) */
export function fmtLen(mm, units, big = true) {
  if (units === 'imperial') {
    if (!big) return trim(mm / IN) + ' in';
    const inches = Math.round(mm / IN), f = Math.floor(inches / 12), i = inches % 12;
    return f ? (i ? `${f} ft ${i} in` : `${f} ft`) : `${i} in`;
  }
  return big ? trim(mm / 1000) + ' m' : Math.round(mm) + ' mm';
}
export function fmtArea(mm2, units) {
  return units === 'imperial' ? trim(mm2 / (FT * FT)) + ' sq ft' : trim(mm2 / 1e6) + ' m²';
}
/** the number shown in an input box, without the unit */
export const toField = (mm, units, big = true) => trim(units === 'imperial' ? mm / (big ? FT : IN) : mm / (big ? 1000 : 1));
export const unitName = (units, big = true) => units === 'imperial' ? (big ? 'ft' : 'in') : (big ? 'm' : 'mm');

const FACTOR = { mm: 1, cm: 10, m: 1000, in: IN, inch: IN, inches: IN, '"': IN, ft: FT, feet: FT, foot: FT, "'": FT };
/** "12'6", "3 1/2 in", "2.5 m", "1200" -> mm. A bare number uses the default unit for the field. Returns null if unreadable. */
export function parseLen(text, units, big = true) {
  const def = units === 'imperial' ? (big ? FT : IN) : (big ? 1000 : 1);
  const s = String(text).trim().toLowerCase();
  if (!s) return null;
  const re = /(\d+(?:\.\d+)?(?:\s+\d+\/\d+)?|\d+\/\d+|\.\d+)\s*(mm|cm|m|feet|foot|ft|inches|inch|in|"|')?/g;
  let total = 0, n = 0, last = 0, m;
  while ((m = re.exec(s))) {
    if (s.slice(last, m.index).replace(/[\s,]/g, '')) return null;
    last = re.lastIndex;
    let v;
    if (m[1].includes('/')) { const parts = m[1].split(/\s+/), fr = parts.pop().split('/'); v = (parts[0] ? +parts[0] : 0) + fr[0] / fr[1]; } else v = +m[1];
    // a bare number after feet ("12'6") counts as inches
    total += v * (m[2] ? FACTOR[m[2]] : (n > 0 && units === 'imperial' ? IN : def));
    n++;
  }
  if (!n || s.slice(last).replace(/[\s,"]/g, '')) return null;
  return total;
}
