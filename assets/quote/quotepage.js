// Customer quote view: /quote/?r=<id>&t=<token>. A temporary, login-free page: the customer sees the priced quote a person at Kalyani made,
// the design in read-only 3D (window.QuoteApp from designer.js), and can ask for a meeting. After that the site's job is done.
// The token is only ever in the address and in the two requests to the server: never written to storage, never logged, never in the page.
import { parseLink, wantsQuote, buildModel, renderBreakdown, friendlyError, buildMeeting, meetingReply, quoteUrl, meetingUrlOk } from './quoteview.js';
import { sendReady, SEND_DELAY_MS } from './requestform.js';

const $ = id => document.getElementById(id);
const main = document.querySelector('.qd-main');
const link = wantsQuote(location.search) ? parseLink(location.search) : null;
const active = wantsQuote(location.search);
let shownAt = 0, busy = false, timer = 0;

function show(which) { for (const id of ['qv-loading', 'qv-msg', 'qv-quote']) $(id).hidden = id !== which; }
function problem(f, retry) {
  $('qv-msg-h').textContent = f.title; $('qv-msg-p').textContent = f.text;
  $('qv-retry').hidden = !retry; show('qv-msg');
  main.classList.add('qv-no3d');     // nothing to draw: the message gets the page
}
const post = async body => {   // text/plain keeps this a "simple" request: no CORS preflight (the Apps Script cannot answer one)
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 25000);
  try {
    const res = await fetch(window.CALLBACK_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, signal: ac.signal, referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store' });
    return await res.json();
  } finally { clearTimeout(t); }
};

async function loadQuote() {
  show('qv-loading');
  if (!link) return problem(friendlyError('bad_link'), false);
  if (!meetingUrlOk(window.CALLBACK_URL)) return problem(friendlyError('server'), false);
  let j;
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 25000);
  try {
    const res = await fetch(quoteUrl(window.CALLBACK_URL, link), { referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store', signal: ac.signal });
    j = await res.json();
  } catch (e) { return problem(friendlyError(e instanceof Error ? e : 'server'), true); } finally { clearTimeout(t); }
  const m = buildModel(j);
  if (!m.ok) return problem(friendlyError(m.error), m.error === 'not_ready' || m.error === 'server');
  $('qv-body').innerHTML = renderBreakdown(m);   // every server string is escaped inside renderBreakdown
  show('qv-quote');
  draw(j.design);
  if (m.meetingRequested) done(true); else armSend();
}

/** the design in 3D, exactly as it was sent; if it cannot be drawn the quote simply takes the whole page */
function draw(design) {
  const go = () => {
    const q = window.QuoteApp;
    if (!design || !q || !q.load(design, { readonly: true, material: 'normal' })) return main.classList.add('qv-no3d');
    $('qd-canvas').setAttribute('aria-label', '3D view of the design this quote is for. Drag to turn it.');
    if (q.info().mode === 'building') $('qv-3d').hidden = false;
  };
  if (window.QuoteApp) go(); else document.addEventListener('quoteapp:ready', go, { once: true });
}

function armSend() {   // the server ignores a form that was open for under 2 s, so Send waits
  shownAt = Date.now(); clearTimeout(timer);
  const tick = () => { const b = $('qv-send'); if (sendReady(shownAt, Date.now())) b.disabled = busy; else { b.disabled = true; timer = setTimeout(tick, 100); } };
  tick();
}
function done(already) {
  clearTimeout(timer); $('qv-form').hidden = true; $('qv-thanks').hidden = false;
  $('qv-thanks-p').textContent = already ? 'You have already asked for a meeting. We will email you soon to fix a time.' : 'We have your request. We will email you soon to fix a time for the meeting.';
}
function formErrors(errors, general) {
  for (const f of ['message', 'preferred', 'phone']) { $('qv-err-' + f).textContent = errors[f] || ''; $('qv-' + f).setAttribute('aria-invalid', errors[f] ? 'true' : 'false'); }
  const g = $('qv-form-msg'); g.textContent = general || errors.link || ''; g.hidden = !g.textContent;
  const first = ['message', 'preferred', 'phone'].find(f => errors[f]); if (first) $('qv-' + first).focus();
}

async function sendMeeting(ev) {
  ev.preventDefault();
  if (busy || !sendReady(shownAt, Date.now())) return;
  const f = $('qv-form').elements;
  const r = buildMeeting({ message: f.message.value, preferred: f.preferred.value, phone: f.phone.value, website: f.website.value }, link, Date.now() - shownAt);
  if (!r.ok) return formErrors(r.errors, '');
  formErrors({}, ''); busy = true; $('qv-send').disabled = true; $('qv-send').textContent = 'Sending…';
  try {
    const out = meetingReply(await post(r.body));
    if (out.done) return done(out.already);
    formErrors(out.field ? { [out.field]: out.text } : {}, out.field ? '' : out.title + '. ' + out.text);
  } catch (e) {
    const out = meetingReply(e instanceof Error ? e : 'server'); formErrors({}, out.title + '. ' + out.text);
  } finally { busy = false; $('qv-send').textContent = 'Request a meeting'; if (!$('qv-form').hidden) armSend(); }
}

if (active && $('qv')) {
  const h = document.querySelector('.page-header h1'); if (h) h.textContent = 'Your quote';
  document.title = 'Your quote | Kalyani Recyclers';
  $('qv-retry').addEventListener('click', loadQuote);
  $('qv-form').addEventListener('submit', sendMeeting);
  $('qv-form').addEventListener('input', () => formErrors({}, ''));
  $('qv-explode').addEventListener('click', e => {
    const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
    if (window.QuoteApp && window.QuoteApp.setExploded(on)) { e.currentTarget.setAttribute('aria-pressed', on); e.currentTarget.textContent = on ? 'Put the house together' : 'Break the house apart'; }
  });
  loadQuote();
}
