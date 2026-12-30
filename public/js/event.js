import { api, esc, money, fmtDay, fmtTime, fmtDate, icons, initChrome, hydrateIcons, toast, contestHtml } from './common.js';

const slug = location.pathname.split('/').filter(Boolean).pop();
const qs = new URLSearchParams(location.search);
const MAX_PER_ORDER = 10;

const els = {
  media: document.getElementById('event-flyer'),
  head: document.getElementById('details-head'),
  details: document.getElementById('details-body'),
  tiers: document.getElementById('tier-list'),
  total: document.getElementById('total'),
  totalLabel: document.getElementById('total-label'),
  btn: document.getElementById('checkout'),
  err: document.getElementById('form-error'),
  bar: document.getElementById('mobile-bar'),
  barLabel: document.getElementById('mb-label'),
  barTotal: document.getElementById('mb-total'),
  barBtn: document.getElementById('mb-btn'),
  ladies: document.getElementById('ladies-check'),
  ladiesOk: document.getElementById('ladies-ok'),
  terms: document.getElementById('terms-check'),
  termsOk: document.getElementById('terms-ok'),
  buyer: document.getElementById('buyer'),
  name: document.getElementById('buyer-name'),
  email: document.getElementById('buyer-email'),
};

// Name and email are required before checkout. Remembered on this device for next time.
const BUYER_KEY = 'ge-buyer';
try { const b = JSON.parse(localStorage.getItem(BUYER_KEY) || 'null'); if (b) { els.name.value = b.name || ''; els.email.value = b.email || ''; } } catch {}
const buyer = () => ({ name: els.name.value.replace(/\s+/g, ' ').trim(), email: els.email.value.trim().toLowerCase() });
function buyerProblem() {
  const { name, email } = buyer();
  if (name.length < 2) return ['name', 'Enter your full name.'];
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) return ['email', 'Enter a valid email so we can send your tickets.'];
  return null;
}
function markField(field) {
  for (const f of ['name', 'email']) els[f].toggleAttribute('aria-invalid', f === field);
  if (field) { els[field].focus({ preventScroll: true }); els[field].scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}
for (const f of ['name', 'email']) els[f].addEventListener('input', () => { els[f].removeAttribute('aria-invalid'); hideError(); });
const hasTreats = () => (cart.get('treats') || 0) > 0;
const needsLadiesOk = () => hasTreats() && !els.ladiesOk.checked;
els.ladiesOk.addEventListener('change', () => { hideError(); update(); });
els.termsOk.addEventListener('change', () => { hideError(); update(); });

let event = null;
const cart = new Map(); // tierId -> qty
const count = () => [...cart.values()].reduce((a, b) => a + b, 0);
const total = () => event.tiers.reduce((s, t) => s + (cart.get(t.id) || 0) * t.price, 0);

const configReady = initChrome();

// Coming back from Stripe without paying: free the held tickets straight away.
if (qs.get('canceled')) {
  api('/api/checkout/cancel', { method: 'POST', body: { orderId: qs.get('order') } }).catch(() => {});
  history.replaceState(null, '', location.pathname);
  toast('Checkout canceled. Nothing was charged.');
}

let external = null; // Eventbrite link when online checkout is closed
let feeCfg = null;   // { perTicket } from the server
const feeFor = (sub, n) => (feeCfg && sub > 0 ? (feeCfg.perTicket || 0) * n : 0);
// The price a buyer sees on a card: the ticket (after any promo) plus its share of the fee, as the server will charge it.
const allIn = (t) => { const p = t.price - offFor(t.id, t.price); return p > 0 && feeCfg ? p + (feeCfg.perTicket || 0) : p; };

// ---------- Promo codes ----------
// The server checks the code again and applies it at checkout; this only previews the price.
const pr = {
  toggle: document.getElementById('promo-toggle'),
  form: document.getElementById('promo-form'),
  input: document.getElementById('promo-code'),
  apply: document.getElementById('promo-apply'),
  applied: document.getElementById('promo-applied'),
  name: document.getElementById('promo-name'),
  label: document.getElementById('promo-label'),
  remove: document.getElementById('promo-remove'),
  msg: document.getElementById('promo-msg'),
  line: document.getElementById('discount-line'),
  amount: document.getElementById('discount'),
};
const promoKey = `ge-promo:${slug}`;
let promo = null; // { code, kind, value, tiers, label, remaining }
const store = { get: () => { try { return sessionStorage.getItem(promoKey); } catch { return null; } },
  set: (v) => { try { v ? sessionStorage.setItem(promoKey, v) : sessionStorage.removeItem(promoKey); } catch {} } };

const offFor = (tierId, price) => {
  if (!promo || (promo.tiers && !promo.tiers.includes(tierId))) return 0;
  const off = promo.kind === 'percent' ? Math.round((price * promo.value) / 100) : promo.value;
  return Math.max(0, Math.min(price, off));
};
const discount = () => (event ? event.tiers.reduce((s, t) => s + offFor(t.id, t.price) * (cart.get(t.id) || 0), 0) : 0);
const eligibleCount = () => (event ? event.tiers.reduce((s, t) => s + (offFor(t.id, t.price) ? cart.get(t.id) || 0 : 0), 0) : 0);

function promoMessage(text, bad = false) {
  pr.msg.textContent = text || '';
  pr.msg.hidden = !text;
  pr.msg.classList.toggle('is-bad', bad);
}

function showPromo() {
  pr.applied.hidden = !promo;
  pr.toggle.hidden = !!promo;
  if (promo) {
    pr.form.hidden = true;
    pr.name.textContent = promo.code;
    pr.label.textContent = ` · ${promo.label}`;
  }
}

async function applyPromo(code, { quiet = false } = {}) {
  code = String(code || '').trim().toUpperCase();
  if (!code) return;
  pr.apply.disabled = true;
  try {
    promo = await api('/api/promo', { method: 'POST', body: { eventSlug: slug, code } });
    store.set(promo.code);
    promoMessage('');
    showPromo();
  } catch (err) {
    promo = null;
    store.set(null);
    showPromo();
    if (!quiet || err.status !== 404) {
      pr.form.hidden = false;
      pr.toggle.setAttribute('aria-expanded', 'true');
      pr.input.value = code;
      promoMessage(err.message, true);
    }
  } finally {
    pr.apply.disabled = false;
  }
  if (event) update();
}

function clearPromo() {
  promo = null;
  store.set(null);
  pr.input.value = '';
  promoMessage('');
  showPromo();
  update();
}

pr.toggle.addEventListener('click', () => {
  pr.form.hidden = !pr.form.hidden;
  pr.toggle.setAttribute('aria-expanded', String(!pr.form.hidden));
  if (!pr.form.hidden) pr.input.focus();
});
pr.form.addEventListener('submit', (e) => { e.preventDefault(); applyPromo(pr.input.value); });
pr.remove.addEventListener('click', clearPromo);

// Shared links (?code=GHOST20) apply the code; it is remembered if someone backs out of Stripe.
const linkCode = qs.get('code') || qs.get('promo') || store.get();
if (linkCode) applyPromo(linkCode, { quiet: !qs.get('code') && !qs.get('promo') });

async function load(quiet = false) {
  try {
    event = await api(`/api/events/${encodeURIComponent(slug)}`);
  } catch (err) {
    if (!quiet) {
      els.head.removeAttribute('aria-busy');
      els.head.innerHTML = `<h1 class="event-title">Event not found</h1><p class="lede">${esc(err.message)}</p><p style="margin-top:28px"><a class="btn btn--ghost" href="/">Back home</a></p>`;
      els.media.remove();
      document.getElementById('tickets').remove();
    }
    return;
  }
  if (event.ended) { renderEnded(); return; }
  const cfg = await configReady;
  external = cfg && cfg.salesOpen === false ? event.eventbriteUrl || null : null;
  document.querySelector('.tickets')?.classList.toggle('is-external', !!external);
  const note = document.querySelector('.tickets header p');
  // No fee on Eventbrite (it sets its own) or in demo mode (the server charges none).
  feeCfg = external || cfg?.demoMode ? null : cfg?.fee || null;
  if (note) note.textContent = external ? 'Tickets are sold through Eventbrite.' : feeCfg ? `Prices include a ${money(feeCfg.perTicket)} service fee per ticket.` : '';
  if (!quiet) renderDetails();
  // Drop anything from the cart that is no longer buyable.
  for (const t of event.tiers) {
    const q = cart.get(t.id) || 0;
    if (t.state !== 'on_sale') cart.delete(t.id);
    else if (q > t.maxPerOrder) cart.set(t.id, t.maxPerOrder);
  }
  renderTiers();
  update();
}

// The night is over: no ticket picker, just the result, the contest and where the next one drops.
function renderEnded() {
  renderDetails();
  els.details.innerHTML = '';
  document.title = `${event.name} · Ghost Entertainment`;
  document.querySelector('.nav-cta')?.remove();
  els.bar.remove();
  const box = document.querySelector('#tickets .tickets');
  box.innerHTML = `
    <div class="ended-panel">
      <p class="h3">Sold out.<br>That's a wrap.</p>
      <p>${esc(event.name)} went down ${fmtDay(event.startsAt)}.</p>
      <a class="story-link" href="/#tot">Read how the night went</a>
      ${contestHtml(event)}
      <a class="btn btn--primary btn--block" href="https://www.instagram.com/ghost_.entertainment" target="_blank" rel="noopener">Follow for the next drop<span class="visually-hidden"> (opens in a new tab)</span></a>
      <p class="fine">Bought a ticket? The link in your receipt email still opens it.</p>
    </div>`;
  hydrateIcons(box);
}

function renderDetails() {
  document.title = `${event.name} · Tickets · Ghost Entertainment`;
  els.media.classList.remove('skeleton');
  els.media.style.setProperty('--poster', `url("${event.image}")`);
  els.media.innerHTML = `<img src="${esc(event.image)}" alt="${esc(event.imageAlt)}" width="${event.imageWidth}" height="${event.imageHeight}" fetchpriority="high" decoding="async">`;

  const ends = fmtTime(event.endsAt);
  els.head.removeAttribute('aria-busy');
  els.head.innerHTML = `
    <h1 class="event-title">${esc(event.name)}</h1>
    <p class="tagline">${esc(event.tagline)}</p>
    <p class="lede">${esc(event.summary)}</p>
    ${event.venueChanged && !event.ended ? `<p class="venue-changed" role="status"><span data-icon="pin"></span><span>${esc(event.venueChanged)}</span></p>` : ''}
    <dl class="facts">
      <div><dt>When</dt><dd>${fmtDay(event.startsAt)}, ${fmtTime(event.startsAt)} to ${ends}</dd></div>
      <div><dt>Where</dt><dd>${esc(event.venue)}, ${esc(event.city)}<a href="${esc(event.mapUrl)}" target="_blank" rel="noopener">Maps<span class="visually-hidden"> (opens in a new tab)</span></a></dd></div>
      ${event.prize ? `<div><dt>Contest</dt><dd>${esc(event.prize)}</dd></div>` : ''}
    </dl>
    ${event.proof ? `<p class="proof">${esc(event.proof)}</p>` : ''}`;
  hydrateIcons(els.head);

  els.details.innerHTML = `
    <section class="block" aria-labelledby="good-h">
      <h2 id="good-h">Good to know</h2>
      <ul class="checks">${event.policies.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
    </section>

    <section class="block faq" aria-labelledby="faq-h">
      <h2 id="faq-h">Questions</h2>
      ${event.faq.filter((f) => !(external && /fee/i.test(f.q))).map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}
    </section>`;
  hydrateIcons(els.details);
}

// "Sun 12AM" reads like Sunday night, so a midnight cutoff is shown as "midnight Sat".
const when = (iso) => (fmtTime(iso) === '12AM'
  ? `midnight ${fmtDate(new Date(Date.parse(iso) - 60_000).toISOString(), { weekday: 'short' })}`
  : `${fmtDate(iso, { weekday: 'short' })} ${fmtTime(iso)}`);

function statusFor(t) {
  if (t.state === 'sold_out') return { text: 'Sold out', cls: '' };
  if (t.state === 'ended') return { text: 'Sales ended', cls: '' };
  if (t.state === 'scheduled') return { text: t.opensWhen || `On sale ${when(t.salesStart)}`, cls: '' };
  if (t.salesEnd) return { text: `Until ${when(t.salesEnd)}`, cls: '' };
  return { text: '', cls: '' };
}

// Wristband colours sampled from the Tricks or Treats flyer: TRICKS orange, TREATS purple, the lips' mauve,
// the teeth's bone white. Each band carries its own text colour so small text stays readable.
const BAND = {
  tricks: ['#fd7605', '#0b0808'], treats: ['#ad45fa', '#0b0808'],
  'first-blood': ['#8e4e88', '#faf4e4'], 'last-call': ['#faf4e4', '#0b0808'],
};
const bandFor = (idOrName) => {
  const [bg, ink] = BAND[String(idOrName || '').toLowerCase().replace(/\s+/g, '-')] || ['#faf4e4', '#0b0808'];
  return `--band:${bg};--on-band:${ink}`;
};

function renderTiers() {
  els.tiers.innerHTML = event.tiers.map((t) => {
    const on = t.state === 'on_sale';
    const q = cart.get(t.id) || 0;
    const s = statusFor(t);
    const gone = t.state === 'sold_out';
    // a ticket: the details on the left, a tear-off stub with the price (and the count) on the right
    return `
      <div class="tier tk ${on ? '' : 'is-off'} ${q ? 'is-picked' : ''}" data-tier="${esc(t.id)}" style="${bandFor(t.id)}">
        <div class="tk-main">
          <div class="tier-name">${esc(t.name)}</div>
          ${t.label ? `<span class="tier-label">${esc(t.label)}</span>` : ''}
          <p class="tier-desc">${esc(t.description)}</p>
          ${s.text && !gone ? `<div class="tier-status ${s.cls}">${esc(s.text)}</div>` : ''}
        </div>
        <div class="tk-stub">
          <div class="tier-price">${money(allIn(t))}</div>
          ${gone ? '<span class="tk-stamp">Sold out</span>' : ''}
          ${!on && !gone && s.text ? `<span class="tk-when">${esc(s.text)}</span>` : ''}
          ${on && !external && t.eventbriteOnly && event.eventbriteUrl ? `
          <a class="btn btn--ghost btn--sm" href="${esc(event.eventbriteUrl)}" target="_blank" rel="noopener">Eventbrite</a>` : ''}
          ${on && !external && !t.eventbriteOnly ? `
          <div class="stepper">
            <button class="icon-btn" type="button" data-act="dec" aria-label="Remove one ${esc(t.name)} ticket" ${q === 0 ? 'disabled' : ''}>${icons.minus}</button>
            <output aria-live="polite" aria-label="${esc(t.name)} tickets">${q}</output>
            <button class="icon-btn" type="button" data-act="inc" aria-label="Add one ${esc(t.name)} ticket" ${q >= t.maxPerOrder || count() >= MAX_PER_ORDER ? 'disabled' : ''}>${icons.plus}</button>
          </div>` : ''}
        </div>
      </div>`;
  }).join('');
}

els.tiers.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn || btn.disabled) return;
  const id = btn.closest('[data-tier]').dataset.tier;
  const t = event.tiers.find((x) => x.id === id);
  const q = cart.get(id) || 0;
  const next = btn.dataset.act === 'inc' ? Math.min(q + 1, t.maxPerOrder) : Math.max(q - 1, 0);
  next ? cart.set(id, next) : cart.delete(id);
  hideError();
  renderTiers();
  update();
  // Keep keyboard focus on the same control after re-render.
  els.tiers.querySelector(`[data-tier="${id}"] [data-act="${btn.dataset.act}"]`)?.focus();
});

function update() {
  if (external) {
    els.total.textContent = '';
    els.totalLabel.textContent = 'Secure checkout on Eventbrite';
    els.btn.disabled = false;
    els.btn.innerHTML = `Get tickets on Eventbrite ${icons.arrow}`;
    els.barLabel.textContent = 'Tickets';
    els.barTotal.textContent = 'On Eventbrite';
    els.barBtn.textContent = 'Get tickets';
    return;
  }
  els.ladies.hidden = !hasTreats();
  if (!hasTreats()) els.ladiesOk.checked = false;
  const n = count();
  els.buyer.hidden = els.terms.hidden = n === 0;
  const off = discount();
  const sub = total() - off;
  const fee = feeFor(sub, n);
  const sum = sub + fee;
  pr.line.hidden = !off;
  pr.amount.textContent = `−${money(off)}`;
  if (promo && n && !eligibleCount()) promoMessage(`${promo.code} doesn't cover these tickets (${promo.label}).`);
  else if (promo && promo.remaining != null && eligibleCount() > promo.remaining) promoMessage(`${promo.code} only has ${promo.remaining} use${promo.remaining === 1 ? '' : 's'} left.`, true);
  else if (promo) promoMessage('');
  els.total.textContent = money(sum);
  els.totalLabel.textContent = n ? `${n} ticket${n > 1 ? 's' : ''}${fee ? ` ${money(sub)} + ${money(fee)} fee` : ''}` : 'Total';
  els.btn.disabled = n === 0 || needsLadiesOk() || !els.termsOk.checked;
  els.btn.innerHTML = n && needsLadiesOk() ? "Tick the ladies' ticket box to continue"
    : n && !els.termsOk.checked ? 'Agree to the Terms to continue'
    : n && sum === 0 ? `Get free tickets ${icons.arrow}`
    : n ? `Checkout · ${money(sum)} ${icons.arrow}` : event?.soldOut ? 'Sold out' : 'Select tickets';

  for (const t of event.tiers) { const el = els.tiers.querySelector(`[data-tier="${t.id}"] .tier-price`); if (el) el.textContent = money(allIn(t)); } // a promo changes the card prices
  const onSale = event.tiers.filter((t) => t.state === 'on_sale');
  els.barLabel.textContent = n ? `${n} ticket${n > 1 ? 's' : ''}` : onSale.length ? 'Tickets from' : 'Tickets';
  els.barTotal.textContent = n ? money(sum) : onSale.length ? money(Math.min(...onSale.map(allIn))) : 'Sold out';
  els.barBtn.textContent = n ? 'Checkout' : 'Get tickets';
}

// Mobile bar shows while the ticket panel is off screen.
const panel = document.getElementById('tickets');
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([en]) => {
    const show = !en.isIntersecting;
    els.bar.classList.toggle('is-visible', show);
    els.bar.setAttribute('aria-hidden', String(!show));
    els.barBtn.tabIndex = show ? 0 : -1;
    document.body.classList.toggle('has-bar', show && matchMedia('(max-width: 980px)').matches);
  }, { threshold: 0.15 }).observe(panel);
}
const goExternal = () => { if (external) { location.assign(external); return true; } return false; };
els.barBtn.addEventListener('click', () => { if (goExternal()) return; count() ? checkout() : panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
els.btn.addEventListener('click', () => { if (!goExternal()) checkout(); });

let busy = false;
async function checkout() {
  if (busy || !count()) return;
  if (needsLadiesOk()) {
    showError("Please confirm you understand TREATS is a ladies' ticket.");
    els.ladies.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return;
  }
  if (!els.termsOk.checked) {
    showError('Tick the box to agree to the Terms, then check out.');
    els.terms.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return;
  }
  const problem = buyerProblem();
  if (problem) {
    els.buyer.hidden = false;
    showError(problem[1]);
    markField(problem[0]);
    return;
  }
  busy = true;
  hideError();
  markField(null);
  try { localStorage.setItem(BUYER_KEY, JSON.stringify(buyer())); } catch {}
  const label = els.btn.innerHTML;
  els.btn.disabled = true;
  els.btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Opening secure checkout…';
  els.btn.setAttribute('aria-busy', 'true');
  try {
    const items = [...cart.entries()].map(([tierId, qty]) => ({ tierId, qty }));
    // This browser's last unpaid checkout: sent back so the server can release that hold (and only that one).
    const holdKey = `ge-hold:${slug}`;
    let hold;
    try { hold = JSON.parse(localStorage.getItem(holdKey) || 'null') || undefined; } catch {}
    const r = await api('/api/checkout', { method: 'POST', body: { eventSlug: slug, items, ...buyer(), ladiesConfirmed: els.ladiesOk.checked, termsAccepted: els.termsOk.checked, promo: promo?.code || undefined, hold } });
    try { if (r.hold) localStorage.setItem(holdKey, JSON.stringify(r.hold)); } catch {}
    location.assign(r.url);
  } catch (err) {
    if (err.data?.promo) { promo = null; store.set(null); showPromo(); update(); }
    showError(err.message);
    if (err.data?.field) markField(err.data.field);
    els.btn.innerHTML = label;
    els.btn.disabled = false;
    els.btn.removeAttribute('aria-busy');
    busy = false;
    if (err.status === 409) load(true);
  }
}

function showError(msg) {
  els.err.textContent = msg;
  els.err.hidden = false;
  if (!panel.getBoundingClientRect().top || panel.getBoundingClientRect().bottom < 0) panel.scrollIntoView({ block: 'start' });
}
function hideError() { els.err.hidden = true; }

// Restore the button when the page comes back from bfcache (Back from Stripe).
addEventListener('pageshow', (e) => { if (e.persisted) { busy = false; update(); } });

await load();
setInterval(() => load(true), 60_000); // keep "X left" honest while the page is open
