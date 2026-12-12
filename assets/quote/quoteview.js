// Customer quote view: pure helpers (no DOM, no fetch). Turns the GAS quote JSON into a breakdown model,
// renders it as escaped HTML, validates the meeting request and maps errors to friendly text.
// Every string that came from the server goes through esc() before it reaches HTML.
import { phoneOk } from './requestform.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const rs = n => '₹' + Math.round(num(n)).toLocaleString('en-IN');

// number from the server (may be a string from a spreadsheet); anything unusable or negative becomes 0
function num(v) { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
const arr = v => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];
const str = (v, max = 200) => typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '';
const KINDS = { wall: 'Wall', floor: 'Floor', roof: 'Roof' };

/** ?r=<id>&t=<token> -> {r, t} or null. Only plain id/token characters are accepted. */
export function parseLink(search) {
  const p = new URLSearchParams(search || ''), r = p.get('r') || '', t = p.get('t') || '';
  const ok = s => /^[A-Za-z0-9_.\-]{1,100}$/.test(s);
  return ok(r) && ok(t) ? { r, t } : null;
}

/** true when the address has both r and t: the page then shows the customer's quote, never the designer */
export function wantsQuote(search) { const p = new URLSearchParams(search || ''); return !!p.get('r') && !!p.get('t'); }

const MESSAGES = {
  bad_link: ['This link does not work', 'The link may be incomplete or out of date. Please open it again from your email, or write to us and we will send a new one.'],
  not_ready: ['Your quote is not ready yet', 'We have your request, but the quote has not been sent yet. You will get an email as soon as it is ready.'],
  expired: ['This quote has expired', 'Prices change over time. Please write to us and we will prepare a fresh quote for you.'],
  busy: ['We are busy right now', 'Please try again in a few minutes.'],
  invalid: ['Please check the form', 'Some details are missing or look wrong.'],
  network: ['No connection', 'We could not reach the server. Please check your internet connection and try again.'],
  server: ['Something went wrong on our side', 'Please try again in a few minutes. If it keeps happening, write to us and we will help.'],
};
/** code string, or an Error from fetch -> {title, text}. Never shows raw server text. */
export function friendlyError(e) {
  const code = e === 'notfound' ? 'bad_link' : typeof e === 'string' ? e : e instanceof Error ? 'network' : 'server';
  const [title, text] = MESSAGES[code] || MESSAGES.server;
  return { title, text };
}

/** GAS response -> {ok:false, error} or {ok:true, ...model}. Never throws. */
export function buildModel(resp) {
  if (!resp || typeof resp !== 'object' || Array.isArray(resp)) return { ok: false, error: 'server' };
  if (resp.ok === false) return { ok: false, error: resp.error === 'notfound' ? 'bad_link' : MESSAGES[resp.error] ? resp.error : 'server' };
  const q = resp.quote;
  if (!q || typeof q !== 'object' || Array.isArray(q)) return { ok: false, error: 'server' };
  // kind and area are optional on a line; the kind may also come from the design the server returns alongside
  const dKind = {}; for (const d of [...arr(resp.design?.surfaces), ...arr([resp.design?.surface])]) if (d.id != null) dKind[d.id] = d.kind;
  // a roof is metal sheet, priced per m2 (unit 'm2'): no bricks, it shows its area and the sheet rate instead
  const surfaces = arr(q.lines).map(s => { const metal = s.unit === 'm2', k = metal ? 'roof' : s.kind ?? dKind[s.surfaceId]; return { id: str(s.surfaceId, 60), name: str(s.name, 120) || 'Surface', kind: KINDS[k] ? k : 'surface', metal, rate: metal ? num(s.rate) : 0, areaM2: num(s.areaM2), bricks: metal ? 0 : Math.round(num(s.bricks)), total: num(s.amount) }; });
  const bricks = arr(q.bricks).map(b => ({ id: str(b.typeId, 60), name: str(b.name, 120) || 'Brick', qty: Math.round(num(b.count)), unitPrice: num(b.unit), amount: num(b.amount) }));
  const moulds = arr(q.moulds).map(m => ({ id: str(m.typeId, 60), name: str(m.name, 120) || 'New shape', cost: num(m.cost) }));
  const extras = arr(q.extras).map(l => ({ label: str(l.label, 120) || 'Extra', amount: num(l.amount), toBeQuoted: !(num(l.amount) > 0) }));   // a box the customer drew that is not priced yet
  const subtotal = num(q.subtotal), discount = num(q.discount), gst = num(q.gst);
  const derived = Math.max(0, subtotal - discount + gst);
  const total = 'total' in q && num(q.total) > 0 ? num(q.total) : derived;
  // shown as the server gave them; the page prints a small note only if its own sum disagrees by more than Rs 1
  const rounding = Math.abs(total - derived) > 1 ? total - derived : 0;
  return { ok: true, meetingRequested: resp.meeting?.requested === true, id: str(q.id, 60), customerName: str(q.customerName, 120), sentAt: str(q.sentAt, 40), validUntil: str(q.validUntil, 40), note: str(q.note, 2000),
    surfaces, bricks, bricksTotal: bricks.reduce((s, b) => s + b.qty, 0), moulds, extras,
    subtotal, discountPct: num(q.discountPct), discount, gstPct: num(q.gstPct), gst, total, rounding };
}

const date = s => { const d = new Date(s); return s && !isNaN(d) ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; };
const table = (cls, head, rows) => `<table class="qv-table ${cls}"><thead><tr>${head.map((h, i) => `<th${i ? ' class="num"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
const row = cells => `<tr>${cells.map((c, i) => `<td${i ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`;

/** model -> HTML string. All server text is escaped; kind is whitelisted before it is used as a class. */
export function renderBreakdown(m) {
  if (!m || !m.ok) return '';
  const h = [];
  const who = m.customerName ? `Hello ${esc(m.customerName)}, here is your quote.` : 'Here is your quote.';
  h.push(`<p class="qv-hello">${who}${m.sentAt ? ` <span class="qv-date">Sent ${esc(date(m.sentAt))}.</span>` : ''}${m.validUntil ? ` <span class="qv-date">Valid until ${esc(date(m.validUntil))}.</span>` : ''}</p>`);
  if (m.surfaces.length) {
    const area = m.surfaces.some(s => s.areaM2 > 0);   // the server sends no area; the column appears only when it is known
    const cols = row2 => area ? row2 : row2.filter((_, i) => i !== 1);
    h.push('<h3>By wall, floor and roof</h3>' + table('qv-surfaces', cols(['Part', 'Area', 'Bricks', 'Cost']),
      m.surfaces.map(s => row(cols([`${KINDS[s.kind] ? `<span class="qv-kind qv-kind-${s.kind}">${esc(KINDS[s.kind])}</span> ` : ''}${esc(s.name)}`, s.areaM2 ? esc(s.areaM2.toFixed(1)) + ' m²' : '', s.metal ? 'Metal sheet' + (s.rate ? `, ${rs(s.rate)} per m²` : '') : esc(s.bricks.toLocaleString('en-IN')), `<strong>${rs(s.total)}</strong>`])))));
  }
  if (m.bricks.length) h.push('<h3>Price per brick</h3>' + table('qv-bricks', ['Brick', 'Quantity', 'Each', 'Amount'],
    m.bricks.map(b => row([esc(b.name), esc(b.qty.toLocaleString('en-IN')), rs(b.unitPrice), rs(b.amount)]))));
  if (m.moulds.length) h.push('<h3>Mould costs (one time, for your own brick shapes)</h3>' + table('qv-moulds', ['Shape', 'Mould'], m.moulds.map(x => row([esc(x.name), rs(x.cost)]))));
  if (m.extras.length) h.push('<h3>Other charges</h3>' + table('qv-extras', ['Item', 'Amount'], m.extras.map(x => row([esc(x.label), x.toBeQuoted ? '<em class="qv-tbq">To be quoted</em>' : rs(x.amount)]))));
  const t = [row(['Subtotal', rs(m.subtotal)])];
  if (m.discount > 0) t.push(row([`Bulk discount${m.discountPct ? ` (${esc(+m.discountPct.toFixed(2))}%)` : ''}`, '−' + rs(m.discount)]));
  if (m.gst > 0) t.push(row([`GST${m.gstPct ? ` (${esc(+m.gstPct.toFixed(2))}%)` : ''}`, rs(m.gst)]));
  if (m.rounding) t.push(row(['Rounding and adjustments', (m.rounding < 0 ? '−' : '') + rs(Math.abs(m.rounding))]));
  t.push(`<tr class="qv-total"><td>Total</td><td class="num">${rs(m.total)}</td></tr>`);
  h.push(`<table class="qv-table qv-totals"><tbody>${t.join('')}</tbody></table>`);
  if (m.note) h.push(`<p class="qv-note">${esc(m.note).replace(/\n/g, '<br>')}</p>`);
  return h.join('');
}

const clean = (s, keepNewlines) => String(s ?? '').replace(keepNewlines ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, c => c === '\t' ? ' ' : '').trim();
/** form values + link + ms since page open -> {ok:true, body} or {ok:false, errors:{field: text}}. body is the JSON string to POST. */
export function buildMeeting(form, link, elapsed) {
  const f = form && typeof form === 'object' ? form : {};
  const message = clean(f.message, true), preferred = clean(f.preferred), phone = clean(f.phone);
  const errors = {};
  if (!message) errors.message = 'Please write a short message.'; else if (message.length > 1000) errors.message = 'Please keep the message under 1000 characters.';
  if (!preferred) errors.preferred = 'Please tell us when you are free.'; else if (preferred.length > 300) errors.preferred = 'Please keep this under 300 characters.';
  if (phone && !phoneOk(phone)) errors.phone = 'Please enter a valid phone number, or leave it empty.';
  if (!link || !link.r || !link.t) errors.link = 'This link is incomplete. Please open it again from your email.';
  if (Object.keys(errors).length) return { ok: false, errors };
  const e = Number(elapsed);
  return { ok: true, body: JSON.stringify({ action: 'meeting', r: link.r, t: link.t, message, preferred, phone, elapsed: Number.isFinite(e) && e > 0 ? Math.round(e) : 0, website: String(f.website ?? '') }) };
}

export const quoteUrl = (base, link) => base + (base.includes('?') ? '&' : '?') + new URLSearchParams({ action: 'quote', r: link.r, t: link.t });
/** https only, plus loopback http so the smoke test can use a fake GAS */
export function meetingUrlOk(u) {
  try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && (x.hostname === '127.0.0.1' || x.hostname === 'localhost')); } catch { return false; }
}

/** reply to the meeting POST (or the Error from fetch) -> {done:true, already?} or {done:false, title, text, field} */
export function meetingReply(j) {
  if (j && typeof j === 'object' && !(j instanceof Error) && j.ok === true) return j.already === true ? { done: true, already: true } : { done: true };
  const code = j && typeof j === 'object' && !(j instanceof Error) && typeof j.error === 'string' ? j.error : j instanceof Error ? j : 'server';
  const f = friendlyError(code), field = j && j.error === 'invalid' && j.field === 'phone' ? 'phone' : '';
  return { done: false, title: f.title, text: field ? 'Please check your phone number, or leave it empty.' : f.text, field };
}
