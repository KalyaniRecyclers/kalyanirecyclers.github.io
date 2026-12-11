// Run: node site/assets/quote/test-requestform.mjs   (fails if the request-a-quote form validation, body or error mapping break)
import assert from 'node:assert/strict';
import { emailOk, phoneOk, nameOk, buildRequest, packEstimate, requestError, snapshotPng, sendReady, SEND_DELAY_MS, MAX_DESIGN, MAX_PNG } from './requestform.js';
import { estimate, DEFAULT_BASELINE } from './estimate.js';
import { PRESET_TYPES } from './geom.js';

const design = () => ({ units: 'metric', mode: 'floor', types: [{ id: 'paver', name: 'Paver', outline: [[0, 0], [200, 0], [200, 100], [0, 100]], height: 50 }], surfaces: [{ id: 's1', name: 'Floor', kind: 'floor' }] });
const T = Object.fromEntries(PRESET_TYPES.map(t => [t.id, t]));
const surfaces = [{ id: 's1', name: 'Floor', areaMm2: 4e6, counts: { paver: { full: 190, cut: 10 } } }];
const E = estimate(surfaces, T, DEFAULT_BASELINE);
const PNG = 'iVBORw0KGgo' + 'A'.repeat(100);
const form = (o = {}) => ({ name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9876543210', website: '', ...o });
const build = (o, ctx = {}, el = 9000) => buildRequest(form(o), { design: design(), surfaces, estimate: E, png: PNG, ...ctx }, el);

// 1. email: same rules as the server (strict, no commas, spaces, quotes, newlines, display names)
assert.equal(emailOk('  Ravi@Example.COM '), 'ravi@example.com');
for (const bad of ['', 'a@b', 'a b@c.com', 'a,b@c.com', 'a@c.com,b@c.com', 'a@c.com\nBcc: x@y.com', '"a"@c.com', 'Ravi <a@c.com>', '.a@c.com', 'a.@c.com', 'a..b@c.com', 'a@c', 'a@-c.com', null, undefined, 5, 'x'.repeat(300) + '@c.com'])
  assert.equal(emailOk(bad), null, JSON.stringify(bad));
assert.equal(emailOk('first.last+tag@sub.example.co.in'), 'first.last+tag@sub.example.co.in');

// 2. phone: optional, same normalisation as the server (11..15 digits once the country code is added)
for (const ok of ['9876543210', '+91 98765 43210', '098765 43210', '0091 98765 43210', '98765-43210', '+1 (415) 555-2671']) assert.ok(phoneOk(ok), ok);
assert.equal(phoneOk('9876543210'), '+919876543210');
assert.equal(phoneOk('+44 20 7946 0958'), '+442079460958');
for (const bad of ['abc', '12345', '+91 98', '9'.repeat(16), '', null, undefined]) assert.equal(phoneOk(bad), null, String(bad));

// 3. name: 2 to 80 characters, markup brackets stripped, control characters removed
assert.equal(nameOk('  Ravi   Kumar '), 'Ravi Kumar'); assert.equal(nameOk('A'), null); assert.equal(nameOk('   '), null); assert.equal(nameOk(null), null);
assert.equal(nameOk('<b>Ravi</b>'), 'bRavi/b'); assert.equal(nameOk('x'.repeat(200)).length, 80);
assert.equal(nameOk('Ra\u0000vi\nK'), 'Ravi K', 'control characters never survive');

// 4. request body
let r = build();
assert.equal(r.ok, true);
let b = JSON.parse(r.body);
assert.deepEqual(Object.keys(b).sort(), ['action', 'design', 'elapsed', 'email', 'estimate', 'name', 'phone', 'png', 'website']);
assert.equal(b.action, 'request'); assert.equal(b.name, 'Ravi Kumar'); assert.equal(b.email, 'ravi@example.com'); assert.equal(b.phone, '9876543210');
assert.equal(b.website, ''); assert.equal(b.elapsed, 9000); assert.deepEqual(b.design, design()); assert.equal(b.png, PNG);
assert.ok(!('token' in b) && !('t' in b), 'no token anywhere');
// phone optional, sent empty
b = JSON.parse(build({ phone: '' }).body); assert.equal(b.phone, '');
// honeypot passes through for the server to judge
assert.equal(JSON.parse(build({ website: 'spam' }).body).website, 'spam');
// one error per bad field, friendly text, no markup
const bad = build({ name: '', email: 'nope', phone: 'zz' });
assert.equal(bad.ok, false); assert.ok(bad.errors.name && bad.errors.email && bad.errors.phone);
for (const v of Object.values(bad.errors)) assert.ok(!/[<>]/.test(v));
assert.ok(build({ phone: '' }).ok, 'phone optional');
assert.equal(build({ email: 'a@b.com, c@d.com' }).ok, false, 'two addresses refused');
// design: required, object, size capped
assert.equal(build({}, { design: null }).ok, false); assert.ok(build({}, { design: null }).errors.design);
assert.equal(build({}, { design: [] }).ok, false);
assert.equal(build({}, { design: 'x' }).ok, false);
const big = design(); big.junk = 'x'.repeat(MAX_DESIGN);
const tooBig = build({}, { design: big });
assert.equal(tooBig.ok, false); assert.match(tooBig.errors.design, /too (big|large|detailed)/i); assert.ok(!/[<>]/.test(tooBig.errors.design));
const justOk = design(); justOk.junk = 'x'.repeat(MAX_DESIGN - JSON.stringify(design()).length - 12);
assert.ok(JSON.stringify(justOk).length <= MAX_DESIGN); assert.equal(build({}, { design: justOk }).ok, true, 'exactly at the cap is fine');
// png: optional; wrong or too big is dropped, not fatal; data URL prefix tolerated
assert.equal(JSON.parse(build({}, { png: undefined }).body).png, '');
assert.equal(JSON.parse(build({}, { png: '' }).body).png, '');
assert.equal(JSON.parse(build({}, { png: 'data:image/png;base64,' + PNG }).body).png, PNG, 'prefix stripped');
assert.equal(JSON.parse(build({}, { png: 'not base64 !!' }).body).png, '', 'junk dropped');
assert.equal(JSON.parse(build({}, { png: 'iVBORw0KGgo' + 'A'.repeat(Math.ceil(MAX_PNG * 4 / 3)) }).body).png, '', 'oversize dropped');
assert.equal(build({}, { png: 'x'.repeat(2e6) }).ok, true);
// elapsed
assert.equal(JSON.parse(build({}, {}, NaN).body).elapsed, 0); assert.equal(JSON.parse(build({}, {}, -5).body).elapsed, 0);
assert.equal(JSON.parse(build({}, {}, 1234.7).body).elapsed, 1235);
// null form
assert.equal(buildRequest(null, { design: design() }, 5000).ok, false);

// 5. what we send about the design: counts and areas only, NO money (the public site shows no prices)
const est = JSON.parse(build().body).estimate;
assert.equal(est.bricks, E.bricks); assert.equal(est.plasticKg, E.plasticKg);
assert.deepEqual(est.surfaces, [{ id: 's1', name: 'Floor', areaMm2: 4e6, counts: { paver: { full: 190, cut: 10 } } }]);
assert.deepEqual(est.perType.map(p => [p.id, p.used, p.cut]), [['paver', 200, 10]]);
const keys = v => v && typeof v === 'object' ? Object.keys(v).concat(...Object.values(v).map(keys)) : [];
for (const k of keys(est)) assert.ok(!/total|low|high|price|cost|unit|discount|gst|tax|extras|contingency|rupee/i.test(k), 'money key ' + k);
const body = build().body;
for (const money of [E.total, E.low, E.high, E.brickCost]) assert.ok(!body.includes(String(Math.round(money))), 'no price figure in the body: ' + money);
const depth = (v, d = 0) => v && typeof v === 'object' ? Math.max(...Object.values(v).map(x => depth(x, d + 1)), d) : d;
assert.ok(depth(est) <= 5, 'depth ' + depth(est));
for (const k of keys(est)) if (isNaN(k)) assert.match(k, /^[A-Za-z0-9_-]{1,40}$/, 'key ' + k);
// hostile / odd input never breaks it and never leaks keys the server would reject, nor money keys
const p = packEstimate([{ id: 'a', name: '<b>x</b>', areaMm2: 5, counts: { 'we ird key!': { full: 1, cut: 0 }, ok_1: { full: 2, cut: 'x' } } }, null, 5], { total: 10, bricks: 3, perType: [{ id: 'bad id', used: 1 }, { id: 'ok', used: 2, cost: 99, unit: 9 }] });
assert.deepEqual(Object.keys(p.surfaces[0].counts), ['ok_1']); assert.deepEqual(p.surfaces[0].counts.ok_1, { full: 2, cut: 0 });
assert.equal(p.surfaces.length, 1); assert.ok(!('total' in p)); assert.deepEqual(p.perType, [{ id: 'ok', used: 2, cut: 0 }], 'unknown numbers are left out, not sent as 0');
assert.ok(!('plasticKg' in packEstimate([{ id: 'a', counts: {} }], { perType: [] })), 'no kg claimed when the page does not know it');
assert.equal(packEstimate([], null), null, 'no estimate -> omitted'); assert.equal(packEstimate([], {}), null, 'no surfaces -> omitted');
assert.equal(JSON.parse(build({}, { estimate: null }).body).estimate, null, 'estimate may be missing');
assert.ok(packEstimate(Array.from({ length: 900 }, (_, i) => ({ id: 's' + i, name: 'n', areaMm2: 1, counts: {} })), { bricks: 1 }).surfaces.length <= 500);

// 6. error mapping: friendly, never raw, field named for invalid
for (const code of ['invalid', 'toolarge', 'limit', 'busy', 'server']) { const f = requestError(code); assert.ok(f.title && f.text && !f.text.includes(code), code); }
assert.equal(requestError('invalid', 'email').field, 'email'); assert.match(requestError('invalid', 'email').text, /email/i);
assert.match(requestError('invalid', 'phone').text, /phone/i); assert.match(requestError('invalid', 'name').text, /name/i);
assert.equal(requestError('invalid', '<script>').field, '', 'unknown field is dropped');
assert.match(requestError('invalid', 'design').text, /design/i);
assert.match(requestError('limit').text, /3|three|24 hours|tomorrow/i);
assert.match(requestError('toolarge').text, /too (big|large|detailed)|smaller|simpler/i);
assert.match(requestError(new TypeError('Failed to fetch')).text, /connection|internet|network/i);
assert.ok(requestError('whatever').text); assert.ok(requestError(undefined).text); assert.ok(requestError({ ok: false, error: 'limit' }).text.length > 0);
assert.equal(requestError('limit').title, requestError({ ok: false, error: 'limit' }).title, 'accepts a whole reply too');

// 7. Send stays disabled for the first 2 seconds
assert.equal(SEND_DELAY_MS, 2000); assert.equal(sendReady(1000, 2999), false); assert.equal(sendReady(1000, 3000), true); assert.equal(sendReady(0, NaN), false); assert.equal(sendReady(NaN, 5000), false);
assert.ok(sendReady(0, 2000));

// 8. PNG snapshot: downscales until it fits, fake canvas (no DOM in Node)
function fake(sizeFor) {
  const made = [];
  const make = (w, h) => { const c = { width: w, height: h, getContext: () => ({ drawImage(src, ...a) { c.drew = [src, ...a]; }, fillRect() {}, set fillStyle(v) {} }), toDataURL: (t) => { c.type = t; return 'data:image/png;base64,' + 'A'.repeat(Math.ceil(sizeFor(w, h) * 4 / 3)); } }; made.push(c); return c; };
  return { make, made };
}
const src = { width: 2000, height: 1000, toDataURL: () => { throw new Error('source must not be exported directly'); } };
let f = fake(() => 1000);
let out = snapshotPng(src, { makeCanvas: f.make, maxWidth: 800 });
assert.ok(out && !out.startsWith('data:'), 'plain base64'); assert.equal(f.made[0].width, 800); assert.equal(f.made[0].height, 400, 'aspect kept'); assert.equal(f.made[0].type, 'image/png');
f = fake((w, h) => w * h);                       // 800x400 = 320000 B: fits
assert.ok(snapshotPng(src, { makeCanvas: f.make, maxWidth: 800, maxBytes: 400000 }));
f = fake((w, h) => w * h * 4);                   // 1.28 MB at 800x400 fits 1.5 MB, 1280 kB; force smaller
out = snapshotPng(src, { makeCanvas: f.make, maxWidth: 1600, maxBytes: 300000 });
assert.ok(out, 'shrinks until it fits'); assert.ok(f.made.length > 1); assert.ok(Buffer.from(out, 'base64').length <= 300000);
assert.ok(f.made.at(-1).width < f.made[0].width);
f = fake(() => 9e9);
assert.equal(snapshotPng(src, { makeCanvas: f.make, maxBytes: 1000 }), '', 'cannot fit -> empty, the request still goes without a picture');
assert.equal(snapshotPng(null, { makeCanvas: f.make }), ''); assert.equal(snapshotPng({ width: 0, height: 0 }, { makeCanvas: f.make }), '');
assert.equal(snapshotPng(src, { makeCanvas: () => { throw new Error('tainted'); } }), '', 'a canvas error never breaks the form');
const small = { width: 300, height: 200 }; f = fake(() => 100);
snapshotPng(small, { makeCanvas: f.make, maxWidth: 800 }); assert.equal(f.made[0].width, 300, 'never upscales');
assert.equal(MAX_PNG, 1500000); assert.equal(MAX_DESIGN, 500000);

console.log('requestform tests passed');
