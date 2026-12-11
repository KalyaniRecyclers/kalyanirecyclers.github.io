// Rough price from counts. Pure. Every rate comes from the baseline, which Dad controls in the desktop app.
// The numbers below are placeholders until the baseline is set (the page says so while `placeholder` is true).
import { polyArea } from './geom.js';

export const DEFAULT_BASELINE = {
  placeholder: true,
  plasticPerKg: 40,            // Rs per kg of recycled plastic
  density: 950,                // kg per m3
  wastagePct: 5,               // extra bricks bought for breakage
  mortarPerM2: 90,             // mortar / sand bed, Rs per m2
  labourPerM2: 160,            // laying labour, Rs per m2
  fixingsPerBrick: 0.6,        // nails, pins, adhesive, Rs per brick
  contingencyPct: 5,
  oversizeCm3: 2500,           // a brick bigger than this (cm3) pays the oversize tax
  oversizeTaxPct: 10,
  gstPct: 18,
  rangePct: 15,                // the estimate is shown as total +/- this
  bulk: [{ minBricks: 1000, pct: 2 }, { minBricks: 5000, pct: 5 }, { minBricks: 20000, pct: 8 }],
};

export const brickVolumeM3 = t => polyArea(t.outline) * t.height / 1e9;
export const bulkPct = (n, bulk) => bulk.filter(t => n >= t.minBricks).reduce((m, t) => Math.max(m, t.pct), 0);

/**
 * surfaces: [{id, name, areaMm2, counts: {typeId: {full, cut}}}]; types: {id: type}
 * Returns per-surface and per-type lines plus totals (all in Rs).
 */
export function estimate(surfaces, types, bl = DEFAULT_BASELINE) {
  const unit = {};   // per brick type: kg and price of one brick
  for (const id in types) {
    const vol = brickVolumeM3(types[id]), kg = vol * bl.density, over = vol * 1e6 > bl.oversizeCm3;
    unit[id] = { kg, price: kg * bl.plasticPerKg * (over ? 1 + bl.oversizeTaxPct / 100 : 1), oversize: over };
  }
  const perType = {}, perSurface = [];
  let bricks = 0, brickCost = 0, plasticKg = 0, extras = 0;
  for (const s of surfaces) {
    let sb = 0, sc = 0;
    for (const id in s.counts) {
      const c = s.counts[id], used = c.full + c.cut, u = unit[id], buy = Math.ceil(used * (1 + bl.wastagePct / 100));
      const p = perType[id] || (perType[id] = { id, used: 0, cut: 0, buy: 0, kg: 0, cost: 0, unit: u.price, oversize: u.oversize });
      p.used += used; p.cut += c.cut; p.buy += buy; p.kg += buy * u.kg; p.cost += buy * u.price;
      sb += buy; sc += buy * u.price; plasticKg += buy * u.kg;
    }
    const ex = s.areaMm2 / 1e6 * (bl.mortarPerM2 + bl.labourPerM2) + sb * bl.fixingsPerBrick;
    perSurface.push({ id: s.id, name: s.name, areaM2: s.areaMm2 / 1e6, bricks: sb, bricksCost: sc, extras: ex, total: sc + ex });
    bricks += sb; brickCost += sc; extras += ex;
  }
  const sub = brickCost + extras, contingency = sub * bl.contingencyPct / 100, pct = bulkPct(bricks, bl.bulk);
  const discount = (sub + contingency) * pct / 100, net = sub + contingency - discount, gst = net * bl.gstPct / 100, total = net + gst;
  return { perType: Object.values(perType), perSurface, bricks, plasticKg, brickCost, extras, contingency, discountPct: pct, discount, gst, total,
    low: total * (1 - bl.rangePct / 100), high: total * (1 + bl.rangePct / 100) };
}
/** "10 A : 2 B : 100 C" for a mix: bricks laid per type (whole + cut), in the order of perType */
export const mixSummary = (perType, names) => perType.filter(p => p.used > 0).map(p => `${p.used.toLocaleString('en-IN')} ${names[p.id] || p.id}`).join(' : ');
export const rupees =n => '₹' + Math.round(n).toLocaleString('en-IN');
