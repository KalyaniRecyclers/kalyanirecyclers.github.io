// "Request a human quote" form: pure helpers (no DOM except snapshotPng, which takes the canvas as an argument).
// Validation mirrors manager/gas/Code.gs (cleanEmail_, normalisePhone_, cleanName_, caps) so the server never says no to something we let through.

import { extrasSummary } from './extras.js';

export const MAX_DESIGN = 500000;      // chars of design JSON, as GAS CONFIG.MAX_DESIGN_CHARS
export const MAX_PNG = 1500000;         // bytes, as GAS CONFIG.MAX_PNG_BYTES
export const SEND_DELAY_MS = 2000;      // GAS silently stores nothing when elapsed is below this, so the Send button waits
const MAX_SURFACES = 500;

/** Send is allowed once the form has been open for SEND_DELAY_MS. */
export const sendReady = (openedAt, now) => Number.isFinite(openedAt) && Number.isFinite(now) && now - openedAt >= SEND_DELAY_MS;

/** lower-cased address or null. Same rules as GAS cleanEmail_: no commas, spaces, quotes, newlines or display names. */
export function emailOk(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (s.length < 6 || s.length > 254) return null;
  if (!/^[a-z0-9._%+\-]+@[a-z0-9](?:[a-z0-9\-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9\-]*[a-z0-9])?)*\.[a-z]{2,24}$/.test(s)) return null;
  const local = s.slice(0, s.indexOf('@'));
  if (local.length > 64 || local[0] === '.' || local.slice(-1) === '.' || local.includes('..')) return null;
  return s;
}

/** '+<digits>' or null. Same as GAS normalisePhone_: 9 or 10 digits get +91, total 11 to 15 digits. */
export function phoneOk(raw) {
  const s = String(raw == null ? '' : raw).trim();
  let d = s.replace(/\D/g, ''), intl = s.startsWith('+');
  if (!intl && d.startsWith('00')) { d = d.slice(2); intl = true; }
  if (!intl) { if (d[0] === '0') d = d.slice(1); if (d.length === 9 || d.length === 10) d = '91' + d; }
  return d.length >= 11 && d.length <= 15 ? '+' + d : null;
}

/** 2 to 80 characters, angle brackets and control characters removed; or null. */
export function nameOk(raw) {
  const s = String(raw == null ? '' : raw).replace(/[<>]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 80).trim();
  return s.length >= 2 ? s : null;
}

const cnt = v => Number.isFinite(+v) && +v > 0 ? +v : 0;
const opt = (o, src, keys) => { for (const k of keys) if (src[k] != null && src[k] !== '' && Number.isFinite(+src[k]) && +src[k] >= 0) o[k] = +src[k]; return o; };   // only what the page really knows
const ID = /^[A-Za-z0-9_\-]{1,40}$/;
/**
 * What the visitor designed, as numbers only: surfaces [{id,name,areaMm2,counts:{typeId:{full,cut}}}], bricks, plasticKg,
 * perType [{id,used,cut,buy,kg}]. NO prices: the public site shows none and a person quotes. Display-only for the server.
 * Only finite numbers, ids the server accepts as keys, at most 500 surfaces. null when there is nothing to send.
 */
export function packEstimate(surfaces, E, extras) {
  if (!E || typeof E !== 'object') return null;
  const surf = (Array.isArray(surfaces) ? surfaces : []).filter(s => s && typeof s === 'object').slice(0, MAX_SURFACES).map(s => {
    const counts = {}, metal = s.material === 'metal';   // metal sheet roofs have no bricks, whatever the caller sends
    if (!metal) for (const k of Object.keys(s.counts || {})) if (ID.test(k) && k !== '__proto__') counts[k] = { full: cnt(s.counts[k]?.full), cut: cnt(s.counts[k]?.cut) };
    return { id: String(s.id ?? '').slice(0, 40), name: (nameOk(s.name) || 'Surface'), areaMm2: cnt(s.areaMm2), ...(metal ? { material: 'metal' } : {}), counts };
  });
  if (!surf.length) return null;
  const ex = extrasSummary(extras);
  return { surfaces: surf, ...(ex.length ? { extras: ex } : {}), ...opt({}, E, ['bricks', 'plasticKg']),
    perType: (Array.isArray(E.perType) ? E.perType : []).slice(0, 100).filter(p => p && ID.test(String(p.id))).map(p => opt({ id: String(p.id), used: cnt(p.used), cut: cnt(p.cut) }, p, ['buy', 'kg'])) };
}

const B64 = /^[A-Za-z0-9+\/]+={0,2}$/;
const pngBytes = b64 => Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
/** plain base64 PNG, or '' when missing, malformed or too big (the request goes without a picture; the server drops it too). */
function cleanPng(raw) {
  if (typeof raw !== 'string') return '';
  const b = raw.replace(/^data:image\/png;base64,/, '');
  return b.startsWith('iVBORw0KGgo') && B64.test(b) && b.length <= MAX_PNG * 4 / 3 + 8 && pngBytes(b) <= MAX_PNG ? b : '';
}

/**
 * form {name, email, phone, website} + ctx {design, surfaces, estimate, png} + ms since the form opened
 * -> {ok:true, body} (JSON string to POST as text/plain) or {ok:false, errors:{name|email|phone|design: text}}.
 */
export function buildRequest(form, ctx, elapsed) {
  const f = form && typeof form === 'object' ? form : {}, c = ctx && typeof ctx === 'object' ? ctx : {};
  const errors = {};
  const name = nameOk(f.name), email = emailOk(f.email), phoneRaw = String(f.phone ?? '').trim();
  if (!name) errors.name = 'Please enter your name.';
  if (!email) errors.email = 'Please enter one valid email address. We send your quote there.';
  if (phoneRaw && !phoneOk(phoneRaw)) errors.phone = 'Please enter a valid phone number, or leave it empty.';
  const d = c.design;
  let json = '';
  if (!d || typeof d !== 'object' || Array.isArray(d)) errors.design = 'There is no design to send yet. Please make a design first.';
  else { json = JSON.stringify(d); if (json.length > MAX_DESIGN) errors.design = 'Your design is too big to send. Please make it simpler, for example with fewer hand-placed bricks, and try again.'; }
  if (Object.keys(errors).length) return { ok: false, errors };
  const e = Number(elapsed);
  return { ok: true, body: JSON.stringify({ action: 'request', name, email, phone: phoneRaw, design: d, estimate: packEstimate(c.surfaces, c.estimate, c.extras ?? (d && d.mode === 'building' ? d.extras : undefined)), png: cleanPng(c.png),
    website: String(f.website ?? ''), elapsed: Number.isFinite(e) && e > 0 ? Math.round(e) : 0 }) };
}

const MSG = {
  invalid: ['Please check the form', 'Some details are missing or look wrong.'],
  toolarge: ['Your design is too big', 'It is too large to send. Please make it simpler, for example with fewer hand-placed bricks, and try again.'],
  limit: ['You have asked for the maximum today', 'You can send 3 quote requests per email address in 24 hours. We already have yours, so please wait for our reply or try again tomorrow.'],
  busy: ['We are very busy right now', 'Please try again in a few hours.'],
  network: ['No connection', 'We could not reach the server. Please check your internet connection and try again. Your design is saved.'],
  server: ['Something went wrong on our side', 'Please try again in a few minutes. Your design is saved. If it keeps happening, write to us at the email address on this site.'],
};
const FIELD = { name: 'Please check your name.', email: 'Please check your email address.', phone: 'Please check your phone number, or leave it empty.', design: 'Please check your design: it could not be read.' };
/** code | whole server reply | Error from fetch -> {title, text, field}. Never shows raw server text. */
export function requestError(e, field) {
  let code = typeof e === 'string' ? e : e instanceof Error ? 'network' : e && typeof e === 'object' && typeof e.error === 'string' ? e.error : 'server';
  if (e && typeof e === 'object' && !(e instanceof Error) && field === undefined) field = e.field;
  if (!MSG[code]) code = 'server';
  const f = FIELD[field] ? field : '';
  const [title, text] = MSG[code];
  return { title, text: code === 'invalid' && f ? FIELD[f] : text, field: code === 'invalid' ? f : '' };
}

/**
 * PNG snapshot of the 3D canvas, scaled down until it fits maxBytes. Returns plain base64, or '' if it cannot (never throws).
 * The WebGL canvas must have been rendered in the same frame (or created with preserveDrawingBuffer) or the picture is blank.
 * makeCanvas(w, h) returns a 2D canvas; default uses the document.
 */
export function snapshotPng(src, { makeCanvas, maxWidth = 900, maxBytes = MAX_PNG } = {}) {
  try {
    if (!src || !(src.width > 0) || !(src.height > 0)) return '';
    const make = makeCanvas || ((w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }));
    let w = Math.min(src.width, maxWidth);
    for (let i = 0; i < 10; i++, w = Math.floor(w * 0.75)) {
      if (w < 64) break;
      const h = Math.max(1, Math.round(w * src.height / src.width)), c = make(w, h), g = c.getContext('2d');
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.drawImage(src, 0, 0, w, h);
      const b = c.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
      if (pngBytes(b) <= maxBytes) return b;
    }
  } catch { /* a tainted or lost canvas just means no picture */ }
  return '';
}
