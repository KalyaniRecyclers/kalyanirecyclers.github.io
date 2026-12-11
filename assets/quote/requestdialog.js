// "Request a quote" dialog. designer.js fires a cancelable `qd:request` event with detail {design, summary(), snapshot()};
// this module takes it over (preventDefault), asks for name, email and optional phone, and POSTs action 'request' to the Apps Script.
// No prices anywhere, and no token is ever shown or stored (the server never returns one).
import { buildRequest, requestError, snapshotPng, sendReady, SEND_DELAY_MS } from './requestform.js';

const $ = id => document.getElementById(id);
const dlg = $('qd-dlg-request');
const FIELDS = ['name', 'email', 'phone'];
let ctx = null, openedAt = 0, busy = false, timer = 0;

function setView(done) { $('qd-req-form').hidden = done; $('qd-req-done').hidden = !done; }
function showErrors(errors, general) {
  for (const f of FIELDS) { const e = $('qd-req-err-' + f); e.textContent = errors[f] || ''; $('qd-req-' + f).setAttribute('aria-invalid', errors[f] ? 'true' : 'false'); }
  const g = $('qd-req-msg'); g.textContent = general || errors.design || ''; g.hidden = !g.textContent;
  const first = FIELDS.find(f => errors[f]); if (first) $('qd-req-' + first).focus();
}
function arm() {   // the server silently ignores a form that was open for under 2 s, so Send waits
  const b = $('qd-req-send'); clearTimeout(timer);
  const left = SEND_DELAY_MS - (Date.now() - openedAt);
  if (sendReady(openedAt, Date.now())) { b.disabled = busy; return; }
  b.disabled = true; timer = setTimeout(arm, Math.max(50, left));
}

function open(ev) {
  ev.preventDefault();
  ctx = ev.detail || {};
  $('qd-req-form').reset(); showErrors({}, ''); setView(false); busy = false;
  openedAt = Date.now(); arm();
  if (!dlg.open) dlg.showModal();
}

async function send(ev) {
  ev.preventDefault();
  if (busy || !sendReady(openedAt, Date.now())) return;
  const f = $('qd-req-form');
  const sum = (ctx && typeof ctx.summary === 'function' && ctx.summary()) || {};
  let png = '';
  try { png = snapshotPng(ctx && typeof ctx.snapshot === 'function' ? ctx.snapshot() : null); } catch { /* no picture is fine */ }
  const r = buildRequest({ name: f.elements.name.value, email: f.elements.email.value, phone: f.elements.phone.value, website: f.elements.website.value },
    { design: ctx && ctx.design, surfaces: sum.surfaces, estimate: sum.estimate, png }, Date.now() - openedAt);
  if (!r.ok) return showErrors(r.errors, '');
  showErrors({}, ''); busy = true; $('qd-req-send').disabled = true; $('qd-req-send').textContent = 'Sending…';
  try {
    if (!window.CALLBACK_URL) throw 'server';
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 25000);
    const res = await fetch(window.CALLBACK_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: r.body, signal: ac.signal }).finally(() => clearTimeout(t));
    const j = await res.json();
    if (j && j.ok === true) { $('qd-req-who').textContent = f.elements.email.value.trim(); setView(true); return; }
    const e = requestError(j);
    showErrors(e.field ? { [e.field]: e.text } : {}, e.field ? '' : e.title + '. ' + e.text);
  } catch (err) {
    const e = requestError(err === 'server' ? 'server' : err instanceof Error ? err : 'server');
    showErrors({}, e.title + '. ' + e.text);
  } finally { busy = false; $('qd-req-send').textContent = 'Send request'; arm(); }
}

if (dlg) {
  document.addEventListener('qd:request', open);
  $('qd-req-form').addEventListener('submit', send);
  $('qd-req-form').addEventListener('input', () => showErrors({}, ''));   // an old error goes away as soon as they edit
  $('qd-req-cancel').addEventListener('click', () => dlg.close());
  $('qd-req-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => { clearTimeout(timer); ctx = null; });
}
