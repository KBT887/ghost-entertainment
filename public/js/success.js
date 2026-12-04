import { api, esc, money, fmtDay, fmtTime, icons, initChrome, hydrateIcons } from './common.js';

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
initChrome();
const out = document.getElementById('out');
const qs = new URLSearchParams(location.search);
const query = qs.get('session_id')
  ? `session_id=${encodeURIComponent(qs.get('session_id'))}`
  : `order=${encodeURIComponent(qs.get('order') || '')}&t=${encodeURIComponent(qs.get('t') || '')}`;

load();

async function load(attempt = 0) {
  try {
    render(await api(`/api/orders/confirm?${query}`));
  } catch (err) {
    // Stripe can take a moment to mark a payment as paid. Retry briefly.
    if (err.status === 402 && attempt < 6 && qs.get('session_id')) return setTimeout(() => load(attempt + 1), 1500);
    out.removeAttribute('aria-busy');
    out.innerHTML = `
      <div class="confirm-head">
        <h1 class="confirm-title">We couldn't load your tickets.</h1>
        <p class="lede">${esc(err.message)} If you were charged, email <a href="mailto:ghostsentertain@gmail.com">ghostsentertain@gmail.com</a> and we'll sort it out.</p>
        <div class="confirm-actions"><a class="btn btn--ghost" href="/">Back home</a></div>
      </div>`;
  }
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

function render(o) {
  const e = o.event;
  const n = o.tickets.length;
  out.removeAttribute('aria-busy');
  out.innerHTML = `
    ${o.comp ? vipHead(o, e) : `<div class="confirm-head">
      <h1 class="confirm-title">You're in.</h1>
      ${o.demo ? '<p class="confirm-sub">Demo order · nothing charged</p>' : ''}
      <p class="lede">${n} ticket${n > 1 ? 's' : ''} for ${esc(e.name)}. Each person shows their own QR code at the door. Screenshot this page or keep the tab open.</p>
      <dl class="receipt">
        <div><dt>When</dt><dd>${fmtDay(e.startsAt)}, ${fmtTime(e.startsAt)}</dd></div>
        <div><dt>Where</dt><dd><a href="${esc(e.mapUrl)}" target="_blank" rel="noopener">${esc(e.venue)}</a></dd></div>
        <div><dt>Paid</dt><dd class="tabular">${money(o.total)}</dd></div>
      </dl>
    </div>`}

    <div class="ticket-grid ${o.comp ? 'ticket-grid--vip' : ''}">
      ${o.tickets.map((t, i) => o.comp ? vipTicket(o, e, t) : `
        <article class="band" style="${bandFor(t.tierName)}" aria-label="Ticket ${i + 1} of ${n}, ${esc(t.tierName)}">
          <div class="band-body">
            <p class="band-tier">${esc(t.tierName)}</p>
            <p class="band-event">${esc(e.name)}</p>
            <p class="band-line">${fmtDay(e.startsAt)}, doors ${fmtTime(e.startsAt)}</p>
            <p class="band-line">${esc(e.venue)}</p>
            ${o.name ? `<p class="band-name">${esc(o.name)}</p>` : ''}
            ${n > 1 ? `<p class="band-count">${i + 1} of ${n}</p>` : ''}
          </div>
          <div class="band-tab">
            <div class="band-qr"><img src="${t.qr}" alt="QR code for ticket ${esc(t.code)}" width="360" height="360"></div>
            <code>${esc(t.code)}</code>
            <p class="band-admit">Admit one</p>
          </div>
        </article>`).join('')}
    </div>

    <section class="share-card" aria-labelledby="share-title">
      <div>
        <h2 class="share-title" id="share-title">Who's pulling up with you?</h2>
        <p>Send them the event link.</p>
      </div>
      <div class="share-actions">
        <button class="btn btn--primary" type="button" id="share">Share the event</button>
        <button class="btn btn--ghost" type="button" id="copy"><span>Copy link</span></button>
      </div>
    </section>

    <div class="confirm-actions">
      <button class="btn btn--light" type="button" id="ics">Add to calendar</button>
      <button class="btn btn--ghost" type="button" id="print">Print tickets</button>
      <a class="btn btn--ghost" href="/events/${esc(e.slug)}">Back to event</a>
    </div>
    ${o.email && !o.comp ? `<p style="margin-top:24px;font-size:14px">Stripe sent your receipt to ${esc(o.email)}.</p>` : ''}`;
  hydrateIcons(out);
  document.getElementById('print').addEventListener('click', () => print());
  document.getElementById('ics').addEventListener('click', () => downloadIcs(e));
  wireShare(e);
}

// Share the public event page, never this page: its URL is the buyer's private ticket link.
function wireShare(e) {
  const url = `${location.origin}/events/${e.slug}`;
  const text = `${e.name} · ${fmtDay(e.startsAt)} · ${e.venue}. I got my ticket, get yours:`;
  const shareBtn = document.getElementById('share');
  const copyBtn = document.getElementById('copy');
  const copy = async () => {
    const label = copyBtn.querySelector('span');
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      label.textContent = 'Link copied';
    } catch {
      label.textContent = url.replace(/^https?:\/\//, '');
    }
    setTimeout(() => { label.textContent = 'Copy link'; }, 2400);
  };
  copyBtn.addEventListener('click', copy);
  if (!navigator.share) {
    shareBtn.hidden = true; // desktop browsers without a share sheet: the copy button does the job
    copyBtn.classList.replace('btn--ghost', 'btn--primary');
    return;
  }
  shareBtn.addEventListener('click', () => navigator.share({ title: e.name, text, url }).catch(() => {}));
}

// Complimentary guest ticket: a named, premium card instead of a receipt.
function vipHead(o, e) {
  return `
    <div class="confirm-head vip-head">
      <h1 class="confirm-title">Welcome, <em>${esc(o.guest || 'guest')}</em>.</h1>
      <p class="confirm-sub">Guest of Ghost Entertainment</p>
      <p class="lede">You're on the house for ${esc(e.name)}. Show the pass below at the door. Screenshot this page or keep the tab open.</p>
      <dl class="receipt">
        <div><dt>When</dt><dd>${fmtDay(e.startsAt)}, ${fmtTime(e.startsAt)}</dd></div>
        <div><dt>Where</dt><dd><a href="${esc(e.mapUrl)}" target="_blank" rel="noopener">${esc(e.venue)}</a></dd></div>
        <div><dt>Entry</dt><dd>Complimentary</dd></div>
      </dl>
    </div>`;
}

function vipTicket(o, e, t) {
  return `
    <article class="vip-ticket" aria-label="Guest pass for ${esc(o.guest || 'guest')}, ${esc(t.tierName)}">
      <div class="vip-top">
        <img class="vip-logo" src="/assets/logo-alpha.webp" alt="Ghost Entertainment" width="140" height="38">
        <span class="vip-tag">Guest pass</span>
      </div>
      <p class="vip-name">${esc(o.guest || 'Guest')}</p>
      ${o.guestRole ? `<p class="vip-role">${esc(o.guestRole)}</p>` : ''}
      <div class="vip-qr"><img src="${t.qr}" alt="QR code for guest pass ${esc(t.code)}" width="360" height="360"></div>
      <code>${esc(t.code)}</code>
      <dl class="vip-meta">
        <div><dt>Event</dt><dd>${esc(e.name)}</dd></div>
        <div><dt>Admission</dt><dd>${esc(t.tierName)} · Complimentary</dd></div>
        <div><dt>Date</dt><dd>${fmtDay(e.startsAt)} · ${fmtTime(e.startsAt)}</dd></div>
        <div><dt>Venue</dt><dd>${esc(e.venue)}</dd></div>
      </dl>
    </article>`;
}

function downloadIcs(e) {
  const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const end = e.endsAt || new Date(Date.parse(e.startsAt) + 5 * 3600_000).toISOString();
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ghost Entertainment//Tickets//EN',
    'BEGIN:VEVENT',
    `UID:${e.slug}-${Date.now()}@ghostentertainment`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(e.startsAt)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${e.name} · Ghost Entertainment`,
    `LOCATION:${e.venue}\\, ${e.city.replace(',', '\\,')}`,
    `DESCRIPTION:${e.ageLimit}. Bring your QR ticket.`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = `${e.slug}.ics`;
  a.click();
  URL.revokeObjectURL(a.href);
}

