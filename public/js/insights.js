import { api, esc, money } from './common.js';

// Revenue insights:
// profit with costs, Stripe payouts, sales over time with pinned posts, the door night, buyers, promo codes,
// party vs party and a copy-or-print end-of-night report. Data: /api/admin/insights.
const $ = (id) => document.getElementById(id);
let key = '';
let summary = null;   // from revenue.js: the event summary + all-channel total
let data = null;
let lastFetch = 0;
const api2 = (path, opts = {}) => api(path, { ...opts, headers: { 'x-admin-key': key } });
const toronto = (iso, opts) => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', ...opts });
const dayLabel = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const signed = (c) => (c < 0 ? `−${money(-c)}` : money(c));

window.addEventListener('ge-revenue', (ev) => {
  key = ev.detail.key;
  summary = ev.detail;
  if (Date.now() - lastFetch > 60_000) load();
  else render();
});

async function load(fresh = false) {
  lastFetch = Date.now();
  data = await api2(`/api/admin/insights?slug=${encodeURIComponent(summary.event.slug)}${fresh ? '&fresh=1' : ''}`);
  render();
}

function render() {
  if (!data || !summary) return;
  renderProfit();
  renderSales();
  renderDoor();
  renderSquare();
  renderBuyers();
  renderPromos();
  renderCompare();
}

// ---------------- profit ----------------
function profitNumbers() {
  const m = data.money, s = m.stripe;
  const allTickets = summary.total;                 // every channel incl. door upgrades (ticket prices)
  const costs = m.costs.reduce((a, c) => a + c.amount, 0);
  const cash = (m.cash || []).reduce((a, c) => a + c.amount, 0);
  const stripeFees = s.available ? s.fees : 0;
  const refunds = s.available ? s.refunded : 0;
  const q = m.square || {};
  const sqOk = !!q.connected;
  const sqTaken = sqOk ? q.taken : 0, sqFees = sqOk ? q.fees : 0, sqRefunds = sqOk ? q.refunded : 0;
  const overlap = sqOk ? (data.door.squareDoor?.upgradeAmount || 0) : 0;
  const profit = allTickets + m.serviceFees + sqTaken - overlap + cash - stripeFees - refunds - sqFees - sqRefunds - costs;
  return { allTickets, serviceFees: m.serviceFees, stripeFees, refunds, costs, profit, stripeOk: s.available, sqOk, sqTaken, sqFees, sqRefunds, cash, overlap };
}
function renderProfit() {
  const p = profitNumbers();
  $('p-profit').textContent = signed(p.profit);
  $('p-profit').classList.toggle('is-loss', p.profit < 0);
  $('p-profit-sub').textContent = p.costs ? `After ${p.sqOk ? 'Stripe and Square fees' : 'Stripe fees'}, refunds and your costs.` : 'Add your costs below to see real profit.';
  const line = (label, amount, sign, note = '') => `<li><span>${esc(label)}${note ? ` <span class="muted">${esc(note)}</span>` : ''}</span><b>${sign}${money(Math.abs(amount))}</b></li>`;
  $('p-lines').innerHTML =
    line('Tickets, every channel', p.allTickets, '') +
    line('Service fees buyers paid', p.serviceFees, '+ ') +
    (p.stripeOk ? line('Stripe fees', p.stripeFees, '− ') + line('Refunds', p.refunds, '− ') : `<li><span class="muted">${esc(data.money.stripe.reason || 'Stripe numbers unavailable')}</span><b></b></li>`) +
    (p.cash ? line('Cash at the door', p.cash, '+ ') : '') +
    (p.sqOk ? line('Square at the door', p.sqTaken, '+ ') + (p.overlap ? line('Upgrades paid on Square', p.overlap, '− ', '(already in tickets)') : '') + line('Square fees', p.sqFees, '− ') + (p.sqRefunds ? line('Square refunds', p.sqRefunds, '− ') : '') : '') +
    line('Your costs', p.costs, '− ') +
    `<li class="profit-total"><span>Profit</span><b>${signed(p.profit)}</b></li>`;
  // costs list
  const costs = data.money.costs;
  $('costs-list').innerHTML = costs.length
    ? `<ul class="profit-lines">${costs.map((c, i) => `<li><span>${esc(c.label)}</span><b>${money(c.amount)} <button class="link-btn" type="button" data-rm-cost="${i}" aria-label="Remove ${esc(c.label)}">Remove</button></b></li>`).join('')}</ul>`
    : '<p class="muted">No costs added yet.</p>';
  // cash at the door
  const cashRows = data.money.cash || [];
  const when = (iso) => toronto(iso, { hour: 'numeric', minute: '2-digit' });
  $('cash-list').innerHTML = cashRows.length
    ? `<ul class="profit-lines">${cashRows.map((c, i) => `<li><span>${esc(c.label)} <span class="muted">${esc([c.by, when(c.at)].filter(Boolean).join(' · '))}</span></span><b>${money(c.amount)} <button class="link-btn" type="button" data-rm-cash="${i}" aria-label="Remove ${esc(c.label)}">Remove</button></b></li>`).join('')}
        <li class="profit-total"><span>Cash total</span><b>${money(p.cash)}</b></li></ul>`
    : '<p class="muted">No door cash added yet.</p>';
  // payouts
  const s = data.money.stripe;
  if (!s.available) { $('p-payouts').innerHTML = `<p class="muted">${esc(s.reason || 'Stripe numbers unavailable.')}</p>`; return; }
  const upcoming = s.payouts.filter((x) => x.status !== 'paid' && x.status !== 'failed' && x.status !== 'canceled');
  $('p-payouts').innerHTML = `<ul class="profit-lines">
      <li><span>Already in your bank</span><b>${money(s.paidOut)}</b></li>
      <li><span>On the way</span><b>${money(upcoming.reduce((a, x) => a + x.amount, 0))}</b></li>
      <li><span>Still in Stripe <span class="muted">(ready ${money(s.balanceAvailable)} · pending ${money(s.balancePending)})</span></span><b>${money(s.balanceAvailable + s.balancePending)}</b></li>
    </ul>
    ${upcoming[0] ? `<p class="muted">Next payout: ${money(upcoming[0].amount)} arriving ${toronto(upcoming[0].arrival, { weekday: 'short', month: 'short', day: 'numeric' })}.</p>` : ''}
    <p class="muted rev-note">From Stripe, checked ${toronto(s.at, { hour: 'numeric', minute: '2-digit' }).replace(/\.$/, "")}. Eventbrite and Interac money is paid to you separately.</p>`;
}
async function saveCosts(items) {
  const r = await api2('/api/admin/costs', { method: 'POST', body: { slug: data.slug, items } });
  data.money.costs = r.costs;
  renderProfit();
}
$('cost-add').addEventListener('click', async () => {
  const label = $('cost-label').value.trim();
  const amount = Math.round(parseFloat(String($('cost-amount').value).replace(/[$,]/g, '')) * 100);
  if (!label || !(amount > 0)) { $('cost-label').focus(); return; }
  await saveCosts([...data.money.costs, { label, amount }]);
  $('cost-label').value = ''; $('cost-amount').value = '';
});
async function saveCash(items) {
  const r = await api2('/api/admin/cash', { method: 'POST', body: { slug: data.slug, items } });
  data.money.cash = r.cash;
  render();
}
$('cash-add').addEventListener('click', async () => {
  const label = $('cash-label').value.trim() || 'Door cash';
  const amount = Math.round(parseFloat(String($('cash-amount').value).replace(/[$,]/g, '')) * 100);
  if (!(amount > 0)) { $('cash-amount').focus(); return; }
  let by = '';
  try { by = localStorage.getItem('ge-door-staff') || ''; } catch {}
  await saveCash([...(data.money.cash || []), { label, amount, by, at: new Date().toISOString() }]);
  $('cash-label').value = ''; $('cash-amount').value = '';
});
$('cash-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rm-cash]');
  if (b && confirm('Remove this cash entry?')) saveCash(data.money.cash.filter((_, i) => i !== Number(b.dataset.rmCash)));
});
$('costs-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rm-cost]');
  if (b) saveCosts(data.money.costs.filter((_, i) => i !== Number(b.dataset.rmCost)));
});

// ---------------- charts (plain SVG bars, labelled) ----------------
function bars(el, rows, { label, value, title, max }) {
  if (!rows.length) { el.innerHTML = '<p class="muted">Nothing to show yet.</p>'; return; }
  const W = 640, H = 220, padB = 34, padT = 18, gap = 4;
  const top = Math.max(1, max ?? Math.max(...rows.map(value)));
  const bw = (W - gap * (rows.length - 1)) / rows.length;
  const every = Math.ceil(rows.length / 10);
  const svg = rows.map((r, i) => {
    const v = value(r), h = (v / top) * (H - padB - padT), x = i * (bw + gap), y = H - padB - h;
    return `<g><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(h, v ? 2 : 0).toFixed(1)}" rx="3" class="${r.mark ? 'bar-mark' : 'bar-fill'}"><title>${esc(title(r))}</title></rect>
      ${v && rows.length <= 24 ? `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" class="bar-val">${v}</text>` : ''}
      ${i % every === 0 ? `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 12}" text-anchor="middle" class="bar-lab">${esc(label(r))}</text>` : ''}</g>`;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(rows.map(title).join('; '))}">${svg}</svg>`;
}

// ---------------- sales over time ----------------
function renderSales() {
  const markDays = new Set([...data.soldOut, ...data.notes].map((m) => m.day));
  bars($('sales-chart'), data.sales.map((s) => ({ ...s, mark: markDays.has(s.day) })), {
    label: (r) => dayLabel(r.day), value: (r) => r.tickets,
    title: (r) => `${dayLabel(r.day)}: ${r.tickets} ticket${r.tickets === 1 ? '' : 's'} (${r.total} total)`,
  });
  const marks = [...data.soldOut.map((m) => ({ ...m, auto: true })), ...data.notes.map((m, i) => ({ ...m, i }))].sort((a, b) => a.day.localeCompare(b.day));
  const sold = (d) => data.sales.find((s) => s.day === d)?.tickets || 0;
  $('sales-marks').innerHTML = marks.map((m) => `<li><b>${dayLabel(m.day)}</b> ${esc(m.label)} <span class="muted">· ${sold(m.day)} sold that day</span>${m.auto ? '' : ` <button class="link-btn" type="button" data-rm-mark="${m.i}">Remove</button>`}</li>`).join('')
    || '<li class="muted">Pin a post or flyer drop to its day to compare.</li>';
  const best = [...data.sales].sort((a, b) => b.tickets - a.tickets)[0];
  if (best) $('sales-marks').insertAdjacentHTML('afterbegin', `<li><b>Best day:</b> ${dayLabel(best.day)}, ${best.tickets} tickets</li>`);
}
async function saveMarks(items) {
  const r = await api2('/api/admin/marks', { method: 'POST', body: { slug: data.slug, items } });
  data.notes = r.notes;
  renderSales();
}
$('mark-add').addEventListener('click', () => {
  const day = $('mark-day').value, label = $('mark-label').value.trim();
  if (!day || !label) return;
  saveMarks([...data.notes, { day, label }]);
  $('mark-label').value = '';
});
$('sales-marks').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rm-mark]');
  if (b) saveMarks(data.notes.filter((_, i) => i !== Number(b.dataset.rmMark)));
});

// ---------------- the door night ----------------
const clock = (iso) => (iso ? toronto(iso, { hour: 'numeric', minute: '2-digit' }) : '–');
function renderDoor() {
  const d = data.door;
  const fact = (k, v) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`;
  $('door-facts').innerHTML =
    fact('Inside (scans + walk-ins)', d.inside) +
    fact('Showed up', `${d.showRate}%`) +
    fact('No-shows', d.noShows) +
    fact('Busiest 15 min', d.busiest ? `${clock(d.busiest.at)} · ${d.busiest.scans + d.busiest.walkins}` : '–') +
    fact('First in', clock(d.firstIn)) +
    fact('Last in', clock(d.lastIn));
  bars($('door-chart'), d.perQuarter, {
    label: (r) => clock(r.at), value: (r) => r.scans + r.walkins,
    title: (r) => `${clock(r.at)}: ${r.scans} scanned, ${r.walkins} walk-ins`,
  });
  $('door-staff').innerHTML = d.staff.map((s) => `<li><span>${esc(s.name)}</span><b>${s.count}</b></li>`).join('') || '<li class="muted">No scans yet.</li>';
  $('door-money').innerHTML = `
    <li><span>Guys on a ladies ticket <span class="muted">(${d.upgrades})</span></span><b>${money(d.upgradeCash)}</b></li>
    <li><span>Walk-ins let in <span class="muted">(${d.walkins}; amount not recorded)</span></span><b>${d.walkins}</b></li>
    ${d.squareDoor?.count ? `<li><span>Charged on Square from the door page <span class="muted">(${d.squareDoor.walkins} walk-ins, ${d.squareDoor.upgrades} upgrades)</span></span><b>${money(d.squareDoor.amount)}</b></li>` : ''}
    <li class="profit-total"><span>Cash you should have from upgrades</span><b>${money(Math.max(0, d.upgradeCash - (d.squareDoor?.upgradeAmount || 0)))}</b></li>
    ${(data.money.cash || []).length ? `<li><span>Cash counted at the door</span><b>${money(data.money.cash.reduce((a, c) => a + c.amount, 0))}</b></li>` : ''}
    ${data.money.square?.connected ? `<li><span>Taken on Square <span class="muted">(${data.money.square.count} sales)</span></span><b>${money(data.money.square.taken)}</b></li>` : ''}`;
}

// ---------------- Square at the door ----------------
function renderSquare() {
  const q = data.money.square || {};
  if (!q.connected) {
    $('sq-sub').textContent = q.reason || 'Square is not connected yet.';
    $('sq-body').innerHTML = '';
    return;
  }
  $('sq-sub').textContent = `Everything rung up on Square from ${clock(q.window.from)} to ${clock(q.window.to)}${q.mock ? ' (TEST DATA)' : ''}.`;
  const fact = (k, v) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`;
  const cash = q.bySource.find((x) => x.source === 'CASH');
  const line = (label, v, sign = '') => `<li><span>${label}</span><b>${sign}${money(Math.abs(v))}</b></li>`;
  $('sq-body').innerHTML = `
    <dl class="ins-facts">
      ${fact('Taken', money(q.taken))}
      ${fact('Sales', q.count)}
      ${fact('Cash in the box', money(cash ? cash.amount : 0))}
      ${fact('First sale', clock(q.firstAt))}
      ${fact('Last sale', clock(q.lastAt))}
      ${fact('You keep', money(q.net))}
    </dl>
    <div id="sq-chart" class="chart"></div>
    <div class="door-grid door-grid--tight">
      <div><h3>How they paid</h3><ul class="profit-lines">${q.bySource.map((x) => `<li><span>${esc(x.label)} <span class="muted">(${x.count})</span></span><b>${money(x.amount)}</b></li>`).join('') || '<li class="muted">No sales in this window.</li>'}</ul></div>
      <div><h3>What was rung up</h3><ul class="profit-lines">${q.items.map((x) => `<li><span>${esc(x.name)} <span class="muted">× ${x.qty}</span></span><b>${money(x.amount)}</b></li>`).join('') || `<li class="muted">${esc(q.itemsNote || 'No item names (quick amounts only).')}</li>`}</ul>
      ${q.items.length && q.itemsNote ? `<p class="muted">${esc(q.itemsNote)}</p>` : ''}</div>
    </div>
    <ul class="profit-lines">
      ${line('Sales', q.gross)}${q.tips ? line('Tips', q.tips, '+ ') : ''}${line('Square fees', q.fees, '− ')}${q.refunded ? line('Refunds', q.refunded, '− ') : ''}
      <li class="profit-total"><span>You keep</span><b>${money(q.net)}</b></li>
    </ul>
    <p class="muted rev-note">From Square, checked ${clock(q.at).replace(/\.$/, "")}. Refreshes every 5 minutes, or tap "Refresh Stripe and Square".</p>`;
  bars($('sq-chart'), q.perQuarter, {
    label: (r) => clock(r.at), value: (r) => r.count,
    title: (r) => `${clock(r.at)}: ${r.count} sale${r.count === 1 ? '' : 's'}, ${money(r.amount)}`,
  });
}

// ---------------- buyers ----------------
function renderBuyers() {
  const b = data.buyers;
  const fact = (k, v) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`;
  $('buy-facts').innerHTML =
    fact('Buyers', b.people) +
    fact('Came before', `${b.repeat} <span class="muted">(${pct(b.repeat, b.people)}%)</span>`) +
    fact('Group orders (3+)', `${b.groups.orders} <span class="muted">· ${b.groups.tickets} tickets</span>`) +
    fact('Guys who paid the difference', b.upgradedGuys);
  const total = Math.max(1, b.tiers.reduce((a, t) => a + t.qty, 0));
  $('buy-tiers').innerHTML = b.tiers.filter((t) => t.qty).map((t) => `
    <div class="rev-row"><div class="rev-row-top"><span><b>${esc(t.name)}</b> <span class="muted">· ${esc(t.label || '')}</span></span><b class="rev-amount">${t.qty} · ${pct(t.qty, total)}%</b></div>
    <div class="bar"><i style="width:${pct(t.qty, total)}%"></i></div></div>`).join('');
  $('buy-top').innerHTML = b.biggest.map((x) => `<li><span>${esc(x.name)}${x.repeat ? ' <span class="badge">came before</span>' : ''}</span><b>${x.tickets}</b></li>`).join('') || '<li class="muted">No website buyers yet.</li>';
}

// ---------------- promos + party vs party ----------------
function renderPromos() {
  $('promo-table').innerHTML = data.promos.length
    ? `<table class="table"><thead><tr><th>Code</th><th>Tickets</th><th>Brought in</th><th>Discount</th></tr></thead><tbody>${data.promos.map((p) => `<tr><td><code>${esc(p.code)}</code></td><td>${p.tickets}</td><td>${money(p.revenue)}</td><td>${money(p.discount)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted">No promo codes used for this party.</p>';
}
function renderCompare() {
  const p = profitNumbers();
  const rows = [...data.history.map((h) => ({ ...h, profit: null })),
    { name: data.name, date: String(data.startsAt).slice(0, 10), tickets: summary.event.sold + summary.event.eventbriteSold + (summary.event.manualSold || 0), revenue: summary.total, attended: String(data.door.inside), note: p.costs ? `Profit ${signed(p.profit)}` : 'Add costs for profit', current: true }];
  $('compare-table').innerHTML = `<table class="table"><thead><tr><th>Party</th><th>Tickets</th><th>Ticket money</th><th>Turnout</th></tr></thead><tbody>${rows.map((r) => `
    <tr${r.current ? ' class="rev-total-row"' : ''}><td><b>${esc(r.name)}</b><br><span class="muted">${esc(r.note || '')}</span></td><td>${r.tickets ?? '–'}</td><td>${r.revenue == null ? '–' : money(r.revenue)}</td><td>${esc(r.attended || '–')}</td></tr>`).join('')}</tbody></table>
    <p class="muted rev-note">Earlier parties sold on Eventbrite, so only what we know is shown.</p>`;
}

// ---------------- the end-of-night report ----------------
function reportText() {
  const p = profitNumbers(), d = data.door, b = data.buyers;
  const lines = [
    `GHOST ENTERTAINMENT · ${data.name} · end-of-night report`,
    `Generated ${toronto(new Date().toISOString(), { dateStyle: 'medium', timeStyle: 'short' })}`,
    '',
    'MONEY',
    `Tickets, every channel: ${money(p.allTickets)}`,
    `Service fees paid by buyers: ${money(p.serviceFees)}`,
    p.stripeOk ? `Stripe fees: -${money(p.stripeFees)} · Refunds: -${money(p.refunds)}` : 'Stripe fees/refunds: not available',
    p.cash ? `Cash at the door: +${money(p.cash)} (${data.money.cash.map((c) => `${c.label} ${money(c.amount)}`).join(', ')})` : 'Cash at the door: none entered',
    p.sqOk ? `Square at the door: +${money(p.sqTaken)} (${data.money.square.count} sales) · Square fees: -${money(p.sqFees)}${p.sqRefunds ? ` · Square refunds: -${money(p.sqRefunds)}` : ''}` : 'Square: not connected',
    `Costs: -${money(p.costs)}${data.money.costs.length ? ` (${data.money.costs.map((c) => `${c.label} ${money(c.amount)}`).join(', ')})` : ''}`,
    `PROFIT: ${signed(p.profit)}`,
    '',
    'DOOR',
    `Inside: ${d.inside} (${d.scanned} scanned + ${d.walkins} walk-ins) · showed up ${d.showRate}% · no-shows ${d.noShows}`,
    `Busiest 15 min: ${d.busiest ? `${clock(d.busiest.at)} (${d.busiest.scans + d.busiest.walkins})` : '–'} · first in ${clock(d.firstIn)} · last in ${clock(d.lastIn)}`,
    `Upgrades: ${d.upgrades} (${money(d.upgradeCash)} cash) · scans by staff: ${d.staff.map((s) => `${s.name} ${s.count}`).join(', ') || '–'}`,
    '',
    'BUYERS',
    `${b.people} buyers · ${b.repeat} came before · ${b.groups.orders} group orders (${b.groups.tickets} tickets)`,
    `Tickets: ${b.tiers.filter((t) => t.qty).map((t) => `${t.name} ${t.qty}`).join(', ')}`,
    data.promos.length ? `Promo codes: ${data.promos.map((x) => `${x.code} ${x.tickets} tickets`).join(', ')}` : 'Promo codes: none',
  ];
  return lines.join('\n');
}
$('rep-copy').addEventListener('click', async () => {
  if (!data) return;
  try { await navigator.clipboard.writeText(reportText()); $('rep-msg').textContent = 'Report copied. Paste it anywhere.'; }
  catch { $('rep-msg').textContent = 'Copy blocked by this browser: use Save as PDF.'; }
});
$('rep-print').addEventListener('click', () => window.print());
$('rep-fresh').addEventListener('click', async () => {
  $('rep-msg').textContent = 'Checking Stripe and Square…';
  try { await load(true); $('rep-msg').textContent = 'Stripe and Square numbers updated.'; } catch (err) { $('rep-msg').textContent = err.message; }
});
