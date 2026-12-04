// Order + ticket storage. Two backends behind one async interface:
//   - Postgres when DATABASE_URL is set (Vercel / production)
//   - a JSON file otherwise (local development)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(9).toString('base64url');
}

// Ticket codes avoid look-alike characters (0/O, 1/I) so door staff can type them.
// They are derived from the order id, so issuing the same order twice (webhook and
// confirmation page racing) always produces the same codes, never duplicates.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_SECRET = process.env.TICKET_SECRET || 'ghost-entertainment-tickets';
export function ticketCode(orderId, index) {
  const bytes = crypto.createHmac('sha256', CODE_SECRET).update(`${orderId}:${index}`).digest();
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `GE-${s.slice(0, 4)}-${s.slice(4)}`;
}

const newOrder = (data) => ({
  id: newId('ord'),
  accessToken: crypto.randomBytes(18).toString('base64url'),
  status: 'pending',
  createdAt: new Date().toISOString(),
  tickets: [],
  ...data,
});

// A pending order holds its tickets until it expires, so two people can't both pay
// for the last early-bird ticket.
const holding = (o, now) => o.status === 'paid' || (o.status === 'pending' && Date.parse(o.expiresAt) > now);

// ---------------------------------------------------------------------------
// File backend (local)
// ---------------------------------------------------------------------------
function fileStore() {
  const ORDERS = path.join(import.meta.dirname, '..', 'data', 'orders.json');
  const KV = path.join(import.meta.dirname, '..', 'data', 'kv.json');
  const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
  const write = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 2)); fs.renameSync(f + '.tmp', f); };
  let orders = read(ORDERS, []);
  const save = () => write(ORDERS, orders);
  const rl = new Map(); // rate-limit counters: key -> { n, resetAt }

  return {
    kind: 'file',
    async createOrder(data) { const o = newOrder(data); orders.push(o); save(); return o; },
    async updateOrder(id, patch) {
      const o = orders.find((x) => x.id === id);
      if (!o) return null;
      Object.assign(o, patch); save(); return o;
    },
    async getOrder(id) { return orders.find((o) => o.id === id) || null; },
    async holds(slug, now = Date.now()) {
      const byTier = {}; let total = 0;
      for (const o of orders) {
        if (o.eventSlug !== slug || !holding(o, now)) continue;
        for (const it of o.items) { byTier[it.tierId] = (byTier[it.tierId] || 0) + it.qty; total += it.qty; }
      }
      return { byTier, total };
    },
    // Tickets bought (or held at checkout) with each promo code.
    async promoUses(slug, now = Date.now()) {
      const uses = {};
      for (const o of orders) {
        if (o.eventSlug !== slug || !holding(o, now)) continue;
        for (const it of o.items) if (it.promo) uses[it.promo] = (uses[it.promo] || 0) + it.qty;
      }
      return uses;
    },
    async paidOrders(slug) { return orders.filter((o) => o.eventSlug === slug && o.status === 'paid'); },
    async findTicket(code) {
      for (const o of orders) { const t = o.tickets.find((x) => x.code === code); if (t) return { order: o, ticket: t }; }
      return null;
    },
    async checkIn(code) {
      const hit = await this.findTicket(code);
      if (!hit) return null;
      const already = hit.ticket.checkedInAt;
      if (!already) { hit.ticket.checkedInAt = new Date().toISOString(); save(); }
      return { ...hit, already };
    },
    async undoCheckIn(code) {
      const hit = await this.findTicket(code);
      if (!hit) return null;
      hit.ticket.checkedInAt = null; save();
      return hit;
    },
    async findByEmail(slug, email) {
      const e = email.trim().toLowerCase();
      return orders.filter((o) => o.eventSlug === slug && (o.email || '').toLowerCase() === e && ['paid', 'refunded'].includes(o.status));
    },
    async findByPaymentIntent(pi) { return orders.find((o) => o.paymentIntent === pi) || null; },
    async pendingByEmail(slug, email, now = Date.now()) {
      const e = email.trim().toLowerCase();
      return orders.filter((o) => o.eventSlug === slug && o.status === 'pending' && Date.parse(o.expiresAt) > now && (o.email || '').toLowerCase() === e);
    },
    async heldByAddress(slug, ipHash, now = Date.now()) {
      return orders.filter((o) => o.eventSlug === slug && o.ipHash === ipHash && o.status === 'pending' && Date.parse(o.expiresAt) > now)
        .reduce((s, o) => s + o.items.reduce((a, it) => a + it.qty, 0), 0);
    },
    // Fixed-window counters. shortcut: in memory, which is right for one local process; Postgres shares them.
    // by = -1 takes back an attempt that turned out fine (a right password or promo code).
    async hit(key, windowMs, by = 1) {
      const now = Date.now();
      let r = rl.get(key);
      if (!r || r.resetAt <= now) r = { n: 0, resetAt: now + windowMs };
      r.n = Math.max(0, r.n + by); rl.set(key, r);
      return { ...r };
    },
    async peek(key) { const r = rl.get(key); return r && r.resetAt > Date.now() ? { ...r } : { n: 0, resetAt: null }; },
    async kvGet(key) { return read(KV, {})[key] ?? null; },
    async kvSet(key, value) { const all = read(KV, {}); all[key] = value; write(KV, all); },
    // Synchronous read-change-write, so no other request can run in between. fn must not be async.
    async kvUpdate(key, fn) { const all = read(KV, {}); const v = fn(all[key] ?? null); all[key] = v; write(KV, all); return v; },
  };
}

// ---------------------------------------------------------------------------
// Postgres backend (Vercel / Neon)
// ---------------------------------------------------------------------------
async function pgStore(url) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 3, ssl: url.includes('localhost') ? false : { rejectUnauthorized: false } });
  const q = (text, params) => pool.query(text, params);

  await q(`
    create table if not exists orders (
      id text primary key,
      access_token text not null,
      event_slug text not null,
      status text not null,
      items jsonb not null,
      total integer not null,
      email text,
      demo boolean default false,
      stripe_session_id text,
      payment_intent text,
      error text,
      created_at timestamptz not null default now(),
      expires_at timestamptz,
      paid_at timestamptz
    );
    create index if not exists orders_event_status on orders (event_slug, status);
    alter table orders add column if not exists payment_intent text;
    alter table orders add column if not exists name text;
    create index if not exists orders_email on orders (lower(email));
    create index if not exists orders_payment_intent on orders (payment_intent);
    create table if not exists tickets (
      code text primary key,
      order_id text not null references orders(id) on delete cascade,
      tier_id text not null,
      tier_name text not null,
      checked_in_at timestamptz
    );
    create index if not exists tickets_order on tickets (order_id);
    create table if not exists kv (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
    alter table orders add column if not exists ip_hash text;
    create table if not exists rl (key text primary key, n integer not null, reset_at timestamptz not null);
  `);

  const iso = (d) => (d ? new Date(d).toISOString() : null);
  const toTicket = (r) => ({ code: r.code, tierId: r.tier_id, tierName: r.tier_name, checkedInAt: iso(r.checked_in_at) });
  async function hydrate(row) {
    if (!row) return null;
    const { rows } = await q('select * from tickets where order_id = $1 order by code', [row.id]);
    return {
      id: row.id, accessToken: row.access_token, eventSlug: row.event_slug, status: row.status,
      items: row.items, total: row.total, name: row.name, email: row.email, demo: row.demo,
      stripeSessionId: row.stripe_session_id, paymentIntent: row.payment_intent, error: row.error,
      createdAt: iso(row.created_at), expiresAt: iso(row.expires_at), paidAt: iso(row.paid_at),
      tickets: rows.map(toTicket),
    };
  }
  const cols = { status: 'status', name: 'name', email: 'email', demo: 'demo', stripeSessionId: 'stripe_session_id', paymentIntent: 'payment_intent', error: 'error', paidAt: 'paid_at', expiresAt: 'expires_at' };

  return {
    kind: 'postgres',
    async createOrder(data) {
      const o = newOrder(data);
      await q(
        `insert into orders (id, access_token, event_slug, status, items, total, expires_at, name, email, ip_hash)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [o.id, o.accessToken, o.eventSlug, o.status, JSON.stringify(o.items), o.total, o.expiresAt, o.name || null, o.email || null, o.ipHash || null],
      );
      return o;
    },
    async updateOrder(id, patch) {
      const sets = []; const vals = [];
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'tickets') continue;
        if (cols[k]) { vals.push(v); sets.push(`${cols[k]} = $${vals.length}`); }
      }
      if (sets.length) { vals.push(id); await q(`update orders set ${sets.join(', ')} where id = $${vals.length}`, vals); }
      if (patch.tickets?.length) {
        for (const t of patch.tickets) {
          await q('insert into tickets (code, order_id, tier_id, tier_name) values ($1,$2,$3,$4) on conflict do nothing',
            [t.code, id, t.tierId, t.tierName]);
        }
      }
      return this.getOrder(id);
    },
    async getOrder(id) {
      const { rows } = await q('select * from orders where id = $1', [id]);
      return hydrate(rows[0]);
    },
    async holds(slug) {
      const { rows } = await q(
        `select item->>'tierId' as tier, sum((item->>'qty')::int)::int as qty
           from orders, jsonb_array_elements(items) as item
          where event_slug = $1 and (status = 'paid' or (status = 'pending' and expires_at > now()))
          group by 1`, [slug]);
      const byTier = {}; let total = 0;
      for (const r of rows) { byTier[r.tier] = r.qty; total += r.qty; }
      return { byTier, total };
    },
    async promoUses(slug) {
      const { rows } = await q(
        `select item->>'promo' as code, sum((item->>'qty')::int)::int as qty
           from orders, jsonb_array_elements(items) as item
          where event_slug = $1 and item ? 'promo' and (status = 'paid' or (status = 'pending' and expires_at > now()))
          group by 1`, [slug]);
      return Object.fromEntries(rows.map((r) => [r.code, r.qty]));
    },
    async paidOrders(slug) {
      const { rows } = await q("select * from orders where event_slug = $1 and status = 'paid' order by paid_at", [slug]);
      return Promise.all(rows.map(hydrate));
    },
    async findTicket(code) {
      const { rows } = await q('select * from tickets where code = $1', [code]);
      if (!rows[0]) return null;
      return { ticket: toTicket(rows[0]), order: await this.getOrder(rows[0].order_id) };
    },
    async checkIn(code) {
      // Atomic: only the first scan sets the time, so two phones can't both admit one ticket.
      const { rows } = await q(
        'update tickets set checked_in_at = now() where code = $1 and checked_in_at is null returning *', [code]);
      const hit = await this.findTicket(code);
      if (!hit) return null;
      return { ...hit, already: rows.length ? null : hit.ticket.checkedInAt };
    },
    async undoCheckIn(code) {
      await q('update tickets set checked_in_at = null where code = $1', [code]);
      return this.findTicket(code);
    },
    async findByEmail(slug, email) {
      const { rows } = await q(
        "select * from orders where event_slug = $1 and lower(email) = lower($2) and status in ('paid','refunded') order by paid_at", [slug, email.trim()]);
      return Promise.all(rows.map(hydrate));
    },
    async findByPaymentIntent(pi) {
      const { rows } = await q('select * from orders where payment_intent = $1', [pi]);
      return hydrate(rows[0]);
    },
    async pendingByEmail(slug, email) {
      const { rows } = await q(
        "select * from orders where event_slug = $1 and lower(email) = lower($2) and status = 'pending' and expires_at > now()", [slug, email.trim()]);
      return Promise.all(rows.map(hydrate));
    },
    async heldByAddress(slug, ipHash) {
      const { rows } = await q(
        `select coalesce(sum((item->>'qty')::int), 0)::int as qty
           from orders, jsonb_array_elements(items) as item
          where event_slug = $1 and ip_hash = $2 and status = 'pending' and expires_at > now()`, [slug, ipHash]);
      return rows[0].qty;
    },
    // One atomic statement: count this hit, or start a new window when the old one has passed.
    // shortcut: old rows are never deleted (one small row per address and purpose); prune them if the table grows.
    async hit(key, windowMs, by = 1) {
      const { rows } = await q(
        `insert into rl (key, n, reset_at) values ($1, greatest(0, $3::integer), now() + $2::integer * interval '1 millisecond')
         on conflict (key) do update set
           n = case when rl.reset_at <= now() then greatest(0, $3::integer) else greatest(0, rl.n + $3::integer) end,
           reset_at = case when rl.reset_at <= now() then excluded.reset_at else rl.reset_at end
         returning n, reset_at`, [key, windowMs, by]);
      return { n: rows[0].n, resetAt: rows[0].reset_at.getTime() };
    },
    async peek(key) {
      const { rows } = await q('select n, reset_at from rl where key = $1 and reset_at > now()', [key]);
      return rows[0] ? { n: rows[0].n, resetAt: rows[0].reset_at.getTime() } : { n: 0, resetAt: null };
    },
    async kvGet(key) { const { rows } = await q('select value from kv where key = $1', [key]); return rows[0]?.value ?? null; },
    async kvSet(key, value) {
      await q('insert into kv (key, value, updated_at) values ($1,$2,now()) on conflict (key) do update set value = $2, updated_at = now()',
        [key, JSON.stringify(value)]);
    },
    // Two phones changing the same door counter at once: lock the row so neither update is lost.
    // fn must not be async: the transaction holds one of the pool's 3 connections until it commits.
    async kvUpdate(key, fn) {
      const c = await pool.connect();
      try {
        await c.query('begin');
        // `for update` locks nothing when the row is missing, so make sure it exists first.
        await c.query("insert into kv (key, value) values ($1, 'null'::jsonb) on conflict (key) do nothing", [key]);
        const { rows } = await c.query('select value from kv where key = $1 for update', [key]);
        const v = fn(rows[0]?.value ?? null);
        await c.query('update kv set value = $2, updated_at = now() where key = $1', [key, JSON.stringify(v)]);
        await c.query('commit');
        return v;
      } catch (err) {
        await c.query('rollback').catch(() => {});
        throw err;
      } finally {
        c.release();
      }
    },
  };
}

// One store per process (and per warm serverless instance).
let storePromise;
export function getStore() {
  if (!storePromise) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
    storePromise = url ? pgStore(url) : Promise.resolve(fileStore());
    storePromise.catch(() => { storePromise = null; }); // retry on next request if the DB was unreachable
  }
  return storePromise;
}
