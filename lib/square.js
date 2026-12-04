// Square point-of-sale money for one party.
// Read-only: lists the payments taken on Square around the night and, when it can, what was rung up.
// Needs SQUARE_ACCESS_TOKEN on Vercel. Optional SQUARE_LOCATION_ID limits it
// to one location. SQUARE_MOCK=1 (local testing only) returns made-up sales so the page can be checked without a token.
const API = 'https://connect.squareup.com/v2';
const VERSION = '2025-01-23';
const CACHE_MS = 5 * 60 * 1000;

const HOURS = 3600 * 1000;
// the window that counts as "this party": from 3 hours before doors to 2 hours after the end
export function squareWindow(e) {
  return {
    from: new Date(Date.parse(e.startsAt) - 3 * HOURS).toISOString(),
    to: new Date(Date.parse(e.endsAt || e.startsAt) + 2 * HOURS).toISOString(),
  };
}

async function sq(path, opts = {}) {
  const r = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.SQUARE_ACCESS_TOKEN}`,
      'Square-Version': VERSION,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(body?.errors?.[0]?.detail || `Square ${r.status}`);
    err.status = r.status;
    err.code = body?.errors?.[0]?.code || '';
    throw err;
  }
  return body;
}

function mockPayments(win) {
  const start = Date.parse(win.from) + 3 * HOURS;   // doors
  const rows = [];
  const kinds = [['CARD', 1500, 'Door entry (guys)'], ['CASH', 1000, 'Door entry (ladies)'], ['CARD', 2500, 'Last Call'], ['WALLET', 1500, 'Door entry (guys)']];
  for (let i = 0; i < 18; i++) {
    const [source, amount, item] = kinds[i % kinds.length];
    rows.push({
      id: `mock${i}`, status: 'COMPLETED', source_type: source, created_at: new Date(start + i * 9 * 60 * 1000).toISOString(),
      amount_money: { amount, currency: 'CAD' }, tip_money: i % 7 === 0 ? { amount: 200, currency: 'CAD' } : undefined,
      processing_fee: source === 'CASH' ? [] : [{ amount_money: { amount: Math.round(amount * 0.026 + 10), currency: 'CAD' } }],
      refunded_money: i === 5 ? { amount: 1500, currency: 'CAD' } : undefined, _item: item,
    });
  }
  return rows;
}

const SOURCE_LABEL = { CARD: 'Card', CASH: 'Cash', WALLET: 'Apple Pay / Google Pay', EXTERNAL: 'Other (recorded in Square)', BANK_ACCOUNT: 'Bank', SQUARE_ACCOUNT: 'Square account' };

export async function squareMoney(store, e, fresh = false) {
  const mock = process.env.SQUARE_MOCK === '1';
  if (!process.env.SQUARE_ACCESS_TOKEN && !mock) {
    return { connected: false, reason: 'Square is not connected yet. Add SQUARE_ACCESS_TOKEN on Vercel and it shows up here.' };
  }
  const cacheKey = `squarecache:${e.slug}`;
  const cached = await store.kvGet(cacheKey);
  if (!fresh && !mock && cached && Date.now() - Date.parse(cached.at) < CACHE_MS) return cached;

  const win = squareWindow(e);
  let payments = [];
  if (mock) payments = mockPayments(win);
  else {
    let cursor = '';
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({ begin_time: win.from, end_time: win.to, sort_order: 'ASC', limit: '100' });
      if (process.env.SQUARE_LOCATION_ID) q.set('location_id', process.env.SQUARE_LOCATION_ID);
      if (cursor) q.set('cursor', cursor);
      const r = await sq(`/payments?${q}`);
      payments.push(...(r.payments || []));
      cursor = r.cursor || '';
      if (!cursor) break;
    }
  }
  const done = payments.filter((p) => p.status === 'COMPLETED');
  const amt = (m) => (m && m.amount) || 0;

  let gross = 0, tips = 0, fees = 0, refunded = 0;
  const bySource = {};
  const buckets = {};
  for (const p of done) {
    const a = amt(p.amount_money), t = amt(p.tip_money);
    const f = (p.processing_fee || []).reduce((s, x) => s + amt(x.amount_money), 0);
    gross += a; tips += t; fees += f; refunded += amt(p.refunded_money);
    const src = p.source_type || 'OTHER';
    const s = bySource[src] || (bySource[src] = { source: src, label: SOURCE_LABEL[src] || 'Other', count: 0, amount: 0 });
    s.count++; s.amount += a + t;
    const d = new Date(p.created_at); d.setMinutes(Math.floor(d.getMinutes() / 15) * 15, 0, 0);
    const k = d.toISOString();
    const b = buckets[k] || (buckets[k] = { at: k, count: 0, amount: 0 });
    b.count++; b.amount += a + t;
  }

  // what was rung up (item names), from the orders behind the payments; skipped quietly if Square won't share them
  const items = {};
  let itemsNote = '';
  if (mock) {
    for (const p of done) { const it = items[p._item] || (items[p._item] = { name: p._item, qty: 0, amount: 0 }); it.qty++; it.amount += amt(p.amount_money); }
  } else {
    const ids = [...new Set(done.map((p) => p.order_id).filter(Boolean))];
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const r = await sq('/orders/batch-retrieve', { method: 'POST', body: JSON.stringify({ order_ids: ids.slice(i, i + 100) }) });
        for (const o of r.orders || []) for (const li of o.line_items || []) {
          const name = (li.name || li.variation_name || 'Custom amount').trim().slice(0, 60);
          const it = items[name] || (items[name] = { name, qty: 0, amount: 0 });
          it.qty += Number(li.quantity) || 1; it.amount += amt(li.total_money);
        }
      }
    } catch (err) {
      itemsNote = err.status === 401 || err.status === 403 ? 'Item names need Orders (read) on the Square token.' : 'Square did not send the item names this time.';
    }
  }

  const out = {
    connected: true, mock, at: new Date().toISOString(), window: win,
    count: done.length, gross, tips, fees, refunded, taken: gross + tips, net: gross + tips - fees - refunded,
    firstAt: done[0]?.created_at || null, lastAt: done.at(-1)?.created_at || null,
    bySource: Object.values(bySource).sort((a, b) => b.amount - a.amount),
    perQuarter: Object.values(buckets).sort((a, b) => a.at.localeCompare(b.at)),
    items: Object.values(items).sort((a, b) => b.amount - a.amount).slice(0, 15), itemsNote,
  };
  if (!mock) await store.kvSet(cacheKey, out);
  return out;
}

// plain wording for the page; never Square's raw message
export function squareReason(err) {
  if (err?.status === 401) return 'Square did not accept the token on Vercel. Make a new production access token and replace SQUARE_ACCESS_TOKEN.';
  if (err?.status === 403) return 'The Square token needs Payments (read). Item names also need Orders (read).';
  return 'Square did not answer just now. Try "Refresh Stripe and Square" in a minute.';
}
