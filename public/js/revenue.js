import { api, signIn, esc, money, hydrateIcons } from './common.js';
import { capPanel, renderCap } from './cap.js';

// Revenue, kept off the door screen. Owner password only.
hydrateIcons();
const $ = (id) => document.getElementById(id);
let key = sessionStorage.getItem('ge-door') || ''; // shared with the door and promo pages
const adminApi = (path, opts = {}) => api(path, { ...opts, headers: { 'x-admin-key': key } });

if (key) unlock();

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { key = await signIn($('pw').value); } catch (err) {
    $('login-err').textContent = err.message;
    $('login-err').hidden = false;
    return;
  }
  unlock(true);
});
$('lock').addEventListener('click', () => {
  sessionStorage.removeItem('ge-door');
  location.reload();
});

async function unlock(fromForm = false) {
  try {
    const { role } = await adminApi('/api/admin/whoami');
    if (role !== 'owner') throw Object.assign(new Error('The door password only opens the Door page. Use your owner password here.'), { door: true });
    try { localStorage.setItem('ge-role', 'owner'); } catch { /* ignore */ }
    await load();
    sessionStorage.setItem('ge-door', key);
    $('login').hidden = true;
    $('app').hidden = false;
    $('lock').hidden = false;
    setInterval(load, 30_000);
  } catch (err) {
    if (!err.door) sessionStorage.removeItem('ge-door');      // a door password stays signed in on the Door page
    if (fromForm || err.door) { $('login-err').textContent = err.message; $('login-err').hidden = false; }
  }
}

// Names and emails buyers typed at checkout, for follow-ups and the next drop. Fetched with the admin key, saved as a file.
$('csv').addEventListener('click', async () => {
  const btn = $('csv');
  btn.disabled = true;
  try {
    const res = await fetch('/api/admin/buyers?format=csv', { headers: { 'x-admin-key': key } });
    if (!res.ok) throw new Error('Could not download');
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: `ghost-buyers-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
});

const time = (iso) => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// Show enough of an email to recognise a buyer without printing it in full on a shared screen.
const maskEmail = (e) => { const [u, d] = String(e || '').split('@'); return d ? `${u.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, u.length - 2)))}@${d}` : ''; };

async function load() {
  const { events } = await adminApi('/api/admin/summary');
  const e = events[0];
  const manualQty = e.manualSold || 0;
  const tickets = e.sold + e.eventbriteSold + manualQty;
  const total = e.totalRevenue + (e.upgradeCash || 0);
  const paidTickets = Math.max(1, tickets - (e.compSold || 0));

  $('ev-name').textContent = `${e.name} · updated ${new Date().toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })}`;
  if (!$('cap-slot').children.length) $('cap-slot').innerHTML = capPanel;
  renderCap($('cap-slot'), e);
  $('r-total').textContent = money(total);
  $('r-sub').textContent = `${tickets} ticket${tickets === 1 ? '' : 's'} across every channel`;
  $('r-tickets').textContent = tickets;
  $('r-in').textContent = e.checkedIn;
  $('r-avg').textContent = money(Math.round(e.totalRevenue / paidTickets));
  $('r-comp').textContent = e.compSold || 0;

  const channels = [
    ['Website', 'Stripe', e.sold - (e.compSold || 0), e.revenue],
    ['Eventbrite', 'early birds', e.eventbriteSold, e.eventbriteRevenue],
    ['Interac / cash', 'sold by hand', manualQty, e.manualRevenue],
    ['Door upgrades', 'guys on a Treats ticket', e.upgrades || 0, e.upgradeCash || 0],
  ].filter((c) => c[2] || c[3]);
  const top = Math.max(1, ...channels.map((c) => c[3]));
  $('r-channels').innerHTML = channels.map(([name, sub, qty, amount]) => `
    <div class="rev-row">
      <div class="rev-row-top">
        <span><b>${esc(name)}</b> <span class="muted">· ${esc(sub)} · ${qty}</span></span>
        <b class="rev-amount">${money(amount)}</b>
      </div>
      <div class="bar"><i style="width:${(amount / top) * 100}%"></i></div>
    </div>`).join('');

  $('r-tiers').innerHTML = e.byTier.map((t) => `
    <tr><td>${esc(t.name)} <span class="muted">· ${money(t.price)}</span></td>
      <td>${t.sold + t.eventbrite + t.manual}</td><td>${money(t.totalRevenue)}</td></tr>`).join('')
    + `<tr class="rev-total-row"><td>Total</td><td>${tickets}</td><td>${money(e.totalRevenue)}</td></tr>`;

  $('r-orders').innerHTML = e.orders.length
    ? `<table class="table"><thead><tr><th>When</th><th>Buyer</th><th>Tickets</th><th>Paid</th></tr></thead><tbody>${
      e.orders.map((o) => `<tr><td>${time(o.paidAt)}</td><td>${o.name ? `<b>${esc(o.name)}</b><br>` : ''}<span class="muted">${esc(maskEmail(o.email))}</span>${o.demo ? ' <span class="badge">test</span>' : ''}</td><td>${o.qty}</td><td>${money(o.total)}</td></tr>`).join('')
    }</tbody></table>`
    : '<p class="muted">No website orders yet.</p>';
  // the insights below (profit, sales, door night...) load after the summary
  window.dispatchEvent(new CustomEvent('ge-revenue', { detail: { key, event: e, total } }));
}
