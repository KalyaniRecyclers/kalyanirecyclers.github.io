// Run: node site/assets/quote/test-quoteview.mjs   (fails if the customer quote view model, escaping or meeting validation break)
import assert from 'node:assert/strict';
import { parseLink, wantsQuote, meetingReply, esc, rs, buildModel, renderBreakdown, buildMeeting, friendlyError, quoteUrl, meetingUrlOk } from './quoteview.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, want ${b} +/- ${tol}`);

const good = () => ({ ok: true, quote: {
  id: 'R-1', sentAt: '2026-12-11T10:00:00Z', validUntil: '2027-01-10T00:00:00Z', customerName: 'Asha', ratePerKg: 40,
  lines: [
    { surfaceId: 's1', name: 'North wall', bricks: 400, amount: 10000, kind: 'wall', areaM2: 12 },
    { surfaceId: 's2', name: 'Floor', bricks: 600, amount: 15000 },
    { surfaceId: 's3', name: 'Roof', bricks: 500, amount: 10000 },
  ],
  bricks: [{ typeId: 'paver', name: 'Paver', count: 1000, unit: 25, amount: 25000 }, { typeId: 'c1', name: 'My L', count: 500, unit: 8, amount: 4000 }],
  moulds: [{ typeId: 'c1', name: 'My L', cost: 5000 }], extras: [{ label: 'Transport', amount: 1000 }],
  subtotal: 41000, discountPct: 5, discount: 2050, gstPct: 18, gst: 7011, total: 45961, note: 'Delivery in 3 weeks',
}, design: { surfaces: [{ id: 's2', kind: 'floor' }, { id: 's3', kind: 'roof' }] } });
// subtotal 41000 = 10000+15000+10000 + 5000 + 1000; gst = (41000-2050)*18% = 7011; total = 41000-2050+7011 = 45961

// 1. link parsing
assert.deepEqual(parseLink('?r=R-1&t=abc123'), { r: 'R-1', t: 'abc123' });
assert.equal(parseLink(''), null); assert.equal(parseLink('?r=R-1'), null); assert.equal(parseLink('?t=x'), null);
assert.equal(parseLink('?r=' + 'a'.repeat(200) + '&t=x'), null, 'absurdly long id');
assert.equal(parseLink('?r=<b>&t=x'), null, 'markup in the id');
assert.equal(parseLink('?r=R-1&t=a b'), null);

// 2. model from a good response: rows and arithmetic
let m = buildModel(good());
assert.equal(m.ok, true);
assert.equal(m.surfaces.length, 3); assert.equal(m.bricks.length, 2); assert.equal(m.moulds.length, 1);
near(m.surfaces.reduce((s, r) => s + r.total, 0) + m.moulds[0].cost + m.extras[0].amount, m.subtotal, 0.5, 'rows add up to subtotal');
near(m.subtotal - m.discount + m.gst, m.total, 0.5, 'total');
assert.equal(m.rounding, 0, 'no rounding note when numbers agree');
assert.equal(m.bricksTotal, 1500, 'brick qty');
assert.equal(m.surfaces[0].kind, 'wall'); assert.equal(m.surfaces[1].kind, 'floor', 'kind looked up in the design'); assert.equal(m.surfaces[2].kind, 'roof');

// 2b. a meeting already requested is reported (page shows the thank-you straight away)
assert.equal(m.meetingRequested, false);
assert.equal(buildModel({ ...good(), meeting: { requested: true } }).meetingRequested, true);
assert.equal(buildModel({ ...good(), meeting: null }).meetingRequested, false);

// 3. disagreeing numbers: shown as given, but flagged
const bad = good(); bad.quote.total = 50000;
m = buildModel(bad);
assert.equal(m.total, 50000); assert.ok(Math.abs(m.rounding) > 1, 'flags mismatch');

// 4. missing fields never crash
for (const r of [{ ok: true }, { ok: true, quote: {} }, { ok: true, quote: { lines: null, bricks: 'x', moulds: [null, 5, {}] } },
  { ok: true, quote: { total: 'abc', subtotal: NaN, gst: Infinity } }, null, undefined, 'str', 42, [], { ok: true, quote: [] }]) {
  const mm = buildModel(r);
  if (mm.ok) { assert.ok(Number.isFinite(mm.total)); assert.ok(Array.isArray(mm.surfaces)); renderBreakdown(mm); } else assert.ok(mm.error);
}
m = buildModel({ ok: true, quote: {} });
assert.equal(m.ok, true); assert.equal(m.total, 0); assert.equal(m.surfaces.length, 0);
// total missing -> derived from parts
m = buildModel({ ok: true, quote: { subtotal: 1000, discount: 100, gst: 162 } });
near(m.total, 1062, 0.01, 'derived total');
// numeric strings from a spreadsheet are accepted
m = buildModel({ ok: true, quote: { subtotal: '1000', total: '1000', lines: [{ name: 'W', amount: '1000' }] } });
assert.equal(m.surfaces[0].total, 1000);
// negative or absurd numbers are clamped to 0 (a customer should never see a negative brick count)
m = buildModel({ ok: true, quote: { lines: [{ name: 'W', bricks: -5, amount: -1 }] } });
assert.equal(m.surfaces[0].bricks, 0); assert.equal(m.surfaces[0].total, 0);

// 5. error responses map to friendly text, never raw server strings
for (const code of ['bad_link', 'not_ready', 'expired', 'server', 'busy', 'invalid']) {
  const e = buildModel({ ok: false, error: code }); assert.equal(e.ok, false); assert.equal(e.error, code);
  const f = friendlyError(code); assert.ok(f.title && f.text && !f.text.includes(code), code);
}
assert.equal(buildModel({ ok: false, error: '<script>' }).error, 'server', 'unknown server error is generic');
assert.equal(buildModel({ ok: false }).error, 'server');
assert.equal(buildModel({ ok: false, error: 'notfound' }).error, 'bad_link', 'notfound = bad link');
assert.equal(friendlyError('notfound').title, friendlyError('bad_link').title);
assert.equal(friendlyError(new TypeError('Failed to fetch')).title.length > 0, true);
assert.match(friendlyError(new TypeError('Failed to fetch')).text, /connection|internet|network/i);
assert.match(friendlyError('not_ready').text, /not.*(ready|sent)/i);
assert.match(friendlyError('bad_link').text, /link/i);
assert.ok(friendlyError('anything-else').text, 'unknown code still has a message');
assert.ok(friendlyError(undefined).text);

// 6. hostile strings are escaped everywhere they can land
const X = '<img src=x onerror=alert(1)>"\'&';
const h = good();
h.quote.customerName = X; h.quote.note = X; h.quote.id = X;
h.quote.lines[0].name = X; h.quote.bricks[0].name = X; h.quote.moulds[0].name = X; h.quote.extras[0].label = X;
h.quote.lines[0].kind = X;
const html = renderBreakdown(buildModel(h));
assert.ok(!html.includes('<img'), 'no raw tag');
assert.ok(!/onerror=alert\(1\)>/.test(html.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, '')), 'attribute payload only appears escaped');
assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'), 'escaped form present');
assert.equal(esc('<>&"\''), '&lt;&gt;&amp;&quot;&#39;');
assert.equal(esc(null), ''); assert.equal(esc(undefined), ''); assert.equal(esc(5), '5');
const dotdot = renderBreakdown(buildModel({ ok: true, quote: { lines: [{ name: '}{`${1+1}`', kind: 'wall', amount: 5 }] } }));
assert.ok(dotdot.includes('}{`${1+1}`') || dotdot.includes('`${1+1}`'), 'template-like text kept literal');

// 7. rendering content
const out = renderBreakdown(buildModel(good()));
for (const s of ['North wall', 'Floor', 'Roof', 'Paver', 'My L', 'Transport', 'Delivery in 3 weeks', '₹45,961', '₹2,050', '5%', '18%']) assert.ok(out.includes(s), 'shows ' + s);
assert.ok(/Mould/i.test(out), 'mould section');
assert.ok(!/qv-kind/.test(renderBreakdown(buildModel({ ok: true, quote: { lines: [{ name: 'W', amount: 5 }] } }))), 'no kind chip when the kind is unknown');
assert.ok(!/<th class="num">Area/.test(renderBreakdown(buildModel({ ok: true, quote: { lines: [{ name: 'W', amount: 5 }] } }))), 'no empty Area column');
assert.ok(/Area/.test(out) , 'Area column when a line has an area');
const none = renderBreakdown(buildModel({ ok: true, quote: { lines: [{ name: 'W', amount: 5 }] } }));
assert.ok(!/Mould/i.test(none), 'no empty mould table');
assert.ok(!/Discount/i.test(renderBreakdown(buildModel({ ok: true, quote: { subtotal: 100, total: 118, gst: 18 } }))), 'no discount row when zero');
assert.equal(rs(1234567.4), '₹12,34,567', 'Indian grouping'); assert.equal(rs(NaN), '₹0'); assert.equal(rs('x'), '₹0');

// 7b. roofs are metal sheet (priced per m2, no bricks) and unpriced "furniture or other" boxes read "To be quoted"
{
  const g = good();
  g.quote.lines = [{ surfaceId: 'floor', name: 'Hall floor', bricks: 600, amount: 15000, areaM2: 20 },
    { surfaceId: 'roof:r1', name: 'Hall <b>roof</b>', bricks: 0, amount: 10400, areaM2: 20, unit: 'm2', rate: 520 }];
  g.quote.bricks = []; g.quote.moulds = [];
  g.quote.extras = [{ label: 'Sofa set', amount: 0 }, { label: 'Water tank', amount: 5000 }, { label: 'Wardrobe' }];
  g.quote.subtotal = 30400; g.quote.discount = 0; g.quote.discountPct = 0; g.quote.gst = 5472; g.quote.total = 35872;
  const mm = buildModel(g);
  assert.deepEqual(mm.surfaces.map(x => [x.kind, x.metal, x.bricks, x.areaM2, x.rate]), [['surface', false, 600, 20, 0], ['roof', true, 0, 20, 520]]);
  assert.deepEqual(mm.extras.map(x => x.toBeQuoted), [true, false, true]);
  const o = renderBreakdown(mm);
  assert.ok(o.includes('Metal sheet, ₹520 per m²') && o.includes('20.0 m²') && o.includes('₹10,400'), 'roof line shows sheet, rate, area and amount');
  assert.ok(!o.includes('<b>roof</b>') && o.includes('Hall &lt;b&gt;roof&lt;/b&gt;'), 'roof name escaped');
  assert.ok(!/<td class="num">0<\/td>/.test(o), 'no "0 bricks" for a roof');
  assert.equal((o.match(/To be quoted/g) || []).length, 2, 'two unpriced boxes');
  assert.ok(o.includes('Sofa set') && o.includes('Water tank') && o.includes('₹5,000'));
  assert.equal(mm.surfaces.reduce((a, x) => a + x.total, 0) + 5000, 30400, 'lines + priced extras = subtotal');
  // an old quote without unit/rate keeps the brick column; a bad unit is not trusted as metal
  assert.equal(buildModel({ ok: true, quote: { lines: [{ name: 'R', unit: 'kg', bricks: 5, amount: 1 }] } }).surfaces[0].metal, false);
  assert.ok(!/Metal sheet/.test(renderBreakdown(buildModel(good()))));
  assert.ok(/Metal sheet/.test(renderBreakdown(buildModel({ ok: true, quote: { lines: [{ name: 'R', unit: 'm2', areaM2: 5, amount: 100 }] } }))) && !/per m²/.test(renderBreakdown(buildModel({ ok: true, quote: { lines: [{ name: 'R', unit: 'm2', areaM2: 5, amount: 100 }] } }))), 'no rate given: no rate shown');
}

// 8. meeting request body
const link = { r: 'R-1', t: 'tok' };
let b = buildMeeting({ message: '  Please call me  ', preferred: 'Tue after 4', phone: '+91 98765 43210' }, link, 12000);
assert.equal(b.ok, true);
assert.deepEqual(JSON.parse(b.body), { action: 'meeting', r: 'R-1', t: 'tok', message: 'Please call me', preferred: 'Tue after 4', phone: '+91 98765 43210', elapsed: 12000, website: '' });
b = buildMeeting({ message: 'hi', preferred: 'x', phone: '', website: 'spam' }, link, 5000);
assert.equal(JSON.parse(b.body).website, 'spam', 'honeypot value passed through, server decides');
assert.equal(buildMeeting({ message: '', preferred: 'x' }, link, 5000).ok, false, 'message required');
assert.equal(buildMeeting({ message: '   ', preferred: '' }, link, 5000).ok, false);
assert.equal(buildMeeting({ message: 'hi', preferred: '' }, link, 5000).ok, false, 'preferred time required');
assert.equal(buildMeeting({ message: 'a'.repeat(1001), preferred: 'x' }, link, 5000).ok, false, 'message too long');
assert.equal(buildMeeting({ message: 'a'.repeat(1000), preferred: 'x' }, link, 5000).ok, true);
assert.equal(buildMeeting({ message: 'hi', preferred: 'x'.repeat(301) }, link, 5000).ok, false);
assert.equal(buildMeeting({ message: 'hi', preferred: 'x', phone: 'abc' }, link, 5000).ok, false, 'phone must look like a phone');
assert.equal(buildMeeting({ message: 'hi', preferred: 'x', phone: '12345' }, link, 5000).ok, false, 'same phone rule as the server');
assert.equal(buildMeeting({ message: 'hi', preferred: 'x', phone: '9876543210' }, link, 5000).ok, true);
assert.equal(buildMeeting({ message: 'hi', preferred: 'x' }, null, 5000).ok, false, 'no link');
assert.equal(buildMeeting({ message: 'hi', preferred: 'x' }, { r: '', t: '' }, 5000).ok, false);
b = buildMeeting({ message: 'hi', preferred: 'x' }, link, NaN); assert.equal(JSON.parse(b.body).elapsed, 0);
b = buildMeeting(null, link, 5000); assert.equal(b.ok, false);
b = buildMeeting({ message: 'hi', preferred: 'x' }, link, 5000);
assert.equal(JSON.parse(b.body).phone, '', 'optional phone sent as empty');
const errs = buildMeeting({ message: '', preferred: '', phone: 'zz' }, link, 5000).errors;
assert.ok(errs.message && errs.preferred && errs.phone, 'one error per field');
for (const v of Object.values(errs)) assert.ok(!/[<>]/.test(v));
// control characters are stripped, newlines kept in the message
b = buildMeeting({ message: 'a\u0000b\nc', preferred: 'x\ty' }, link, 5000);
assert.equal(JSON.parse(b.body).message, 'ab\nc'); assert.equal(JSON.parse(b.body).preferred, 'x y');

// 9. request URLs: token goes in the query of the GET only, GAS url must be https
const u = quoteUrl('https://script.google.com/macros/s/ABC/exec', link);
assert.equal(new URL(u).searchParams.get('action'), 'quote'); assert.equal(new URL(u).searchParams.get('r'), 'R-1'); assert.equal(new URL(u).searchParams.get('t'), 'tok');
assert.equal(new URL(quoteUrl('https://x.test/exec', { r: 'a&b=1', t: 'c d' })).searchParams.get('r'), 'a&b=1', 'ids are URL-encoded');
assert.equal(meetingUrlOk('https://script.google.com/macros/s/ABC/exec'), true);
assert.equal(meetingUrlOk(''), false); assert.equal(meetingUrlOk(undefined), false); assert.equal(meetingUrlOk('javascript:alert(1)'), false);
assert.equal(meetingUrlOk('http://127.0.0.1:9000/gas'), true, 'local fake GAS for the smoke test');
assert.equal(meetingUrlOk('http://evil.example/'), false);

// 10. the page switches to the customer view when BOTH r and t are in the address (even a broken link gets the friendly page, not the designer)
assert.equal(wantsQuote('?r=R-1&t=abc'), true); assert.equal(wantsQuote('?t=abc&r=R-1&x=1'), true); assert.equal(wantsQuote('?r=<b>&t=x'), true, 'a mangled link still gets the friendly page');
for (const no of ['', '?r=R-1', '?t=abc', '?embed=1', '?r=&t=', '?r=1', null, undefined, '?xr=1&xt=2']) assert.equal(wantsQuote(no), false, String(no));

// 11. meeting reply -> what the page does next
assert.deepEqual(meetingReply({ ok: true }), { done: true });
assert.deepEqual(meetingReply({ ok: true, already: true }), { done: true, already: true });
let mr = meetingReply({ ok: false, error: 'invalid', field: 'phone' }); assert.equal(mr.done, false); assert.equal(mr.field, 'phone'); assert.match(mr.text, /phone/i);
mr = meetingReply({ ok: false, error: 'invalid', field: '<script>' }); assert.equal(mr.field, ''); assert.ok(mr.text);
for (const code of ['bad_link', 'notfound', 'busy', 'server']) { mr = meetingReply({ ok: false, error: code }); assert.equal(mr.done, false); assert.ok(mr.title && mr.text && !mr.text.includes(code), code); }
for (const junk of [null, undefined, 'x', 5, [], {}, { ok: 'yes' }, { ok: false }]) { mr = meetingReply(junk); assert.equal(mr.done, false, JSON.stringify(junk)); assert.ok(mr.text); }
assert.equal(meetingReply(new TypeError('Failed to fetch')).done, false); assert.match(meetingReply(new TypeError('Failed to fetch')).text, /connection|internet/i);

// 12. the rendered breakdown has no markup that could carry a token or script, and says money in rupees
const full = renderBreakdown(buildModel(good()));
assert.ok(!/<script|javascript:|on\w+=|href=|src=/i.test(full), 'no scripts, links or handlers in the breakdown');

console.log('quoteview tests passed');
