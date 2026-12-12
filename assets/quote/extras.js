// "Add furniture or other" boxes in building mode. Pure (no DOM), tested in Node: test-extras.mjs. Units: mm, plan coordinates (y up).
// design.extras = [{id, kind:'furniture'|'other', label, note, x, y, w, d, h, room?}]   (x,y = the corner with the smallest x and y)
// A box never changes brick counts: the floor under it still has to be laid. It is only drawn and listed.
import { inRing, ringArea } from './geom.js';

export const MAX_EXTRAS = 100, MAX_LABEL = 80, MAX_NOTE = 300;
export const KINDS = ['furniture', 'other'];
const LIM = { xy: 100000, min: 10, w: 100000, h: 20000 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// angle brackets and control characters removed (the text is shown in the page and in emails), whitespace squeezed
const clean = (v, max, keepNewlines) => String(v == null ? '' : v).replace(/[<>]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '')
  .replace(keepNewlines ? /[ \t]+/g : /\s+/g, ' ').trim().slice(0, max).trim();

/** the room (id) whose outline holds the middle of the box, or undefined */
export function roomOf(e, rooms) {
  const c = [e.x + e.w / 2, e.y + e.d / 2];
  const r = (rooms || []).find(r => r && Array.isArray(r.outline) && r.outline.length >= 3 && inRing(c, r.outline));
  return r ? r.id : undefined;
}

/** one box, cleaned: numbers rounded and clamped, text capped, an empty label becomes the kind. Never throws; null for rubbish. */
export function cleanExtra(raw, rooms) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const num = (v, a, b) => (Number.isFinite(+v) && v !== null && v !== '' ? clamp(Math.round(+v), a, b) : null);
  const x = num(raw.x, -LIM.xy, LIM.xy), y = num(raw.y, -LIM.xy, LIM.xy), w = num(raw.w, LIM.min, LIM.w), d = num(raw.d, LIM.min, LIM.w), h = num(raw.h, LIM.min, LIM.h);
  if ([x, y, w, d, h].includes(null)) return null;
  const kind = KINDS.includes(raw.kind) ? raw.kind : 'other';
  const e = { id: clean(raw.id, 40) || '', kind, label: clean(raw.label, MAX_LABEL) || (kind === 'furniture' ? 'Furniture' : 'Other'), note: clean(raw.note, MAX_NOTE, true), x, y, w, d, h };
  const room = roomOf(e, rooms); if (room) e.room = room;
  return e;
}

/** a list of boxes: rubbish dropped, at most MAX_EXTRAS, every id unique (ids are scene keys) */
export function cleanExtras(raw, rooms) {
  const out = [], seen = new Set();
  for (const r of Array.isArray(raw) ? raw : []) {
    if (out.length >= MAX_EXTRAS) break;
    const e = cleanExtra(r, rooms); if (!e) continue;
    let id = e.id || 'x' + (out.length + 1); while (seen.has(id)) id += '_';
    seen.add(id); e.id = id; out.push(e);
  }
  return out;
}

/** a new box from a dragged rectangle (corners in plan mm), or null when full / too small. Returns the new list via add(). */
export function newExtra(list, corner1, corner2, kind = 'furniture', height = 900, rooms) {
  if (list.length >= MAX_EXTRAS) return null;
  const x = Math.min(corner1[0], corner2[0]), y = Math.min(corner1[1], corner2[1]), w = Math.abs(corner1[0] - corner2[0]), d = Math.abs(corner1[1] - corner2[1]);
  let n = list.length + 1; const ids = new Set(list.map(e => e.id)); while (ids.has('x' + n)) n++;
  return cleanExtra({ id: 'x' + n, kind, label: '', note: '', x, y, w, d, h: height }, rooms);
}

/** what the request carries: [{label, kind, w, d, h}] (mm), text capped again, no prices */
export const extrasSummary = list => (Array.isArray(list) ? list : []).slice(0, MAX_EXTRAS).filter(e => e && typeof e === 'object').map(e => ({
  label: clean(e.label, MAX_LABEL) || 'Other', kind: KINDS.includes(e.kind) ? e.kind : 'other',
  w: Math.max(0, Math.round(+e.w) || 0), d: Math.max(0, Math.round(+e.d) || 0), h: Math.max(0, Math.round(+e.h) || 0) }));

/** the plan rectangle of a box as a ring (for drawing) */
export const extraRing = e => [[e.x, e.y], [e.x + e.w, e.y], [e.x + e.w, e.y + e.d], [e.x, e.y + e.d]];
export const extraAreaMm2 = e => Math.abs(ringArea(extraRing(e)));
