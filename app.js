// The Ghost Entertainment web app. Used by server.js locally and by api/index.js on Vercel.
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
dotenv.config({ path: fileURLToPath(new URL('.env', import.meta.url)) });
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import Stripe from 'stripe';
import { events, pastEvents, findEvent } from './data/events.js';
import { PAST_BUYERS, HISTORY } from './data/history.js';
import { squareMoney, squareReason } from './lib/square.js';
import { getStore, ticketCode } from './lib/store.js';
import { emailProblem } from './lib/email-check.js';
import { eventbriteSales } from './lib/eventbrite.js';
import { normCode, validCodeShape, listPromos, savePromos, promoUses, discountFor, promoLabel, findPromo, publicPromo } from './lib/promos.js';

export const STRIPE_KEY = (process.env.STRIPE_SECRET_KEY || '').trim();
const WEBHOOK_SECRET = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const MAX_PER_ORDER = 10;
// Flat service fee per ticket, paid by the buyer. Covers Stripe's card fee
// (2.9% + 30¢ per charge) and the cost of running the website.
export const SERVICE_FEE_PER_TICKET = 132; // cents
export const serviceFee = (subtotal, tickets) => (subtotal > 0 ? SERVICE_FEE_PER_TICKET * tickets : 0);
const HOLD_MINUTES = 30; // Stripe's minimum Checkout expiry
const CHECKOUT_TRIES = 30;       // per address per 10 minutes
const MAX_HELD_PER_ADDRESS = 30; // unpaid tickets held from one address for one event
// Wrong promo codes per address per 10 minutes: a 100%-off code issues tickets without Stripe.
const PROMO_FAILS = 10;
const PROMO_WINDOW = 10 * 60_000;

export const stripe = STRIPE_KEY ? new Stripe(STRIPE_KEY) : null;
const onVercel = !!process.env.VERCEL;
const hasDb = !!(process.env.DATABASE_URL || process.env.POSTGRES_URL);
// Demo checkout (no payment) only ever runs on a local machine, never online.
export const demoMode = !stripe && !onVercel;
// Online sales need Stripe and, on Vercel, a database. Otherwise buyers are sent to Eventbrite.
export const salesOpen = (!!stripe || demoMode) && (!onVercel || hasDb);
export const paymentMode = demoMode
  ? 'DEMO MODE (no Stripe key, nothing is charged)'
  : /^(sk|rk)_test_/.test(STRIPE_KEY) ? 'Stripe TEST mode' : 'Stripe LIVE mode';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

// Where Stripe sends buyers back to. BASE_URL wins; otherwise use the address they came in on.
const baseUrl = (req) => (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// ---------- Availability ----------

function tierWindow(tier, now) {
  if (tier.salesStart && now < Date.parse(tier.salesStart)) return 'scheduled';
  if (tier.salesEnd && now >= Date.parse(tier.salesEnd)) return 'ended';
  return 'on_sale';
}

// Tickets sold outside the site and Eventbrite (Interac / cash), recorded in data/events.js.
function manualCounts(event) {
  const byTier = {}; let total = 0;
  for (const m of event.manualSales || []) { byTier[m.tierId] = (byTier[m.tierId] || 0) + m.qty; total += m.qty; }
  return { byTier, total };
}

async function availability(event, now = Date.now()) {
  const store = await getStore();
  // Eventbrite sales + manual (Interac) sales + this site's paid and still-held orders.
  const [eb, site] = await Promise.all([eventbriteSales(event), store.holds(event.slug, now)]);
  const manual = manualCounts(event);
  const held = { ...(eb?.tiers || {}) };
  for (const [tier, qty] of Object.entries(manual.byTier)) held[tier] = (held[tier] || 0) + qty;
  for (const [tier, qty] of Object.entries(site.byTier)) held[tier] = (held[tier] || 0) + qty;
  const heldTotal = (eb?.total || 0) + manual.total + site.total;
  const eventLeft = Math.max(0, event.capacity - heldTotal);
  // Linked to Eventbrite but no numbers yet: don't publish counts we can't vouch for.
  const countsKnown = !event.eventbriteId || !!eb;

  const tiers = event.tiers.map((t) => {
    const tierLeft = t.quantity != null ? Math.max(0, t.quantity - (held[t.id] || 0)) : Infinity;
    const left = Math.min(tierLeft, eventLeft);
    let state = tierWindow(t, now);
    // soldOut locks a tier; soldOutAt locks it automatically from that moment (a timed reopen)
    const locked = !!t.soldOut || (!!t.soldOutAt && now >= Date.parse(t.soldOutAt));
    if (locked || (state === 'on_sale' && left <= 0)) state = 'sold_out';
    return {
      id: t.id, name: t.name, label: t.label, description: t.description, price: t.price,
      state, salesStart: t.salesStart || null, salesEnd: t.salesEnd || null,
      eventbriteOnly: !!t.eventbriteOnly,
      quantity: t.quantity ?? null,
      // Only reveal exact counts when they are low enough to matter.
      left: locked ? 0 : countsKnown && Number.isFinite(left) && left <= 30 ? left : null,
      maxPerOrder: locked ? 0 : Math.min(MAX_PER_ORDER, Number.isFinite(left) ? left : MAX_PER_ORDER),
      overBy: Math.max(0, (held[t.id] || 0) - (t.quantity ?? Infinity)),
      opensWhen: null,
    };
  });
  // Tiers that only open once another tier sells out (Last Call after Treats or Tricks).
  for (const t of event.tiers) {
    if (!t.opensWhenSoldOut) continue;
    const a = tiers.find((x) => x.id === t.id);
    const open = t.opensWhenSoldOut.some((id) => tiers.find((x) => x.id === id)?.state === 'sold_out');
    if (!open && a.state === 'on_sale') {
      a.state = 'scheduled';
      a.opensWhen = `Opens when ${t.opensWhenSoldOut.map((id) => event.tiers.find((x) => x.id === id)?.name).join(' or ')} sell out`;
    }
  }
  // Sold out when capacity is reached or every tier is locked/sold out (e.g. Last Call closed by hand).
  const allGone = tiers.every((t) => t.state === 'sold_out');
  return { tiers, soldOut: eventLeft <= 0 || allGone, overCapacity: Math.max(0, heldTotal - event.capacity) };
}

// What a guy holding a ladies (Treats) ticket pays at the door: the gap to today's guys' price
// (Tricks while it lasts, Last Call once Tricks is gone).
async function upgradeFee(event) {
  const { tiers } = await availability(event);
  const treats = tiers.find((t) => t.id === 'treats');
  const tricks = tiers.find((t) => t.id === 'tricks');
  const last = tiers.find((t) => t.id === 'last-call');
  if (!treats || !tricks) return 0;
  const guys = tricks.state === 'sold_out' && last ? last.price : tricks.price;
  return Math.max(0, guys - treats.price);
}

// Public view: the venue's maximum capacity, but no sales numbers: no tier quantities, no "N left",
// and the per-order max is the flat order cap, so the picker can't be used to probe what's left.
async function publicEvent(e) {
  const { tiers, eventbriteId, eventbriteName, eventbriteFinal, manualSales, ...rest } = e;
  const a = await availability(e);
  return {
    ...rest,
    capacity: Number(e.capacity),
    tiers: a.tiers.map(({ overBy, left, quantity, maxPerOrder, ...t }) => ({ ...t, left: null, quantity: null, maxPerOrder: maxPerOrder > 0 ? MAX_PER_ORDER : 0 })),
    soldOut: a.soldOut,
    ended: Date.now() >= Date.parse(e.endsAt), // the night is over: pages switch to recap mode
  };
}

// ---------- Tickets ----------

// Buyer details asked for before any ticket is issued, so every order has a name and an email.
const EMAIL_FIX = { 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com',
  'gmail.co': 'gmail.com', 'hotmial.com': 'hotmail.com', 'hotmail.co': 'hotmail.com', 'yaho.com': 'yahoo.com', 'icloud.co': 'icloud.com', 'outlok.com': 'outlook.com' };
async function buyerDetails(body) {
  const name = String(body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const email = String(body?.email || '').trim().toLowerCase();
  if (name.length < 2) return { error: 'Enter your full name.', field: 'name' };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) return { error: 'Enter a valid email so we can send your tickets.', field: 'email' };
  const domain = email.split('@')[1];
  const fixed = EMAIL_FIX[domain] || (/\.(con|cmo|comm)$/.test(domain) ? domain.replace(/\.[a-z]+$/, '.com') : null);
  if (fixed) return { error: `Check your email. Did you mean ${email.split('@')[0]}@${fixed}?`, field: 'email' };
  const problem = await emailProblem(email);
  if (problem) return { error: problem, field: 'email' };
  return { name, email };
}

async function markPaid(order, extra = {}) {
  const store = await getStore();
  // A refund is final: a late webhook or an old success link must never bring the tickets back.
  if (order.status === 'refunded') return order;
  if (order.status !== 'paid') {
    order = await store.updateOrder(order.id, { status: 'paid', paidAt: new Date().toISOString(), ...extra });
  }
  if (!order.tickets.length) {
    let n = 0;
    const tickets = order.items.flatMap((it) =>
      Array.from({ length: it.qty }, () => ({ code: ticketCode(order.id, n++), tierId: it.tierId, tierName: it.name, checkedInAt: null })));
    order = await store.updateOrder(order.id, { tickets });
  }
  return order;
}

// Everything worth keeping from a paid Checkout Session.
const paidDetails = (session) => ({
  ...(session.customer_details?.email ? { email: session.customer_details.email.toLowerCase() } : {}),
  paymentIntent: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || null,
});

// Private link to an order's tickets. It goes on the Stripe receipt so buyers can
// always get their QR codes back.
const ticketsLink = (base, order) => `${base}/success?order=${order.id}&t=${order.accessToken}`;

async function orderView(order) {
  const event = findEvent(order.eventSlug);
  const tickets = await Promise.all(
    order.tickets.map(async (t) => ({
      code: t.code,
      tierName: t.tierName,
      qr: await QRCode.toDataURL(t.code, { margin: 1, width: 360, errorCorrectionLevel: 'M' }),
    })),
  );
  return {
    id: order.id,
    status: order.status,
    demo: !!order.demo,
    comp: order.items.length > 0 && order.items.every((i) => i.comp),
    guest: order.items.find((i) => i.guest)?.guest || null,
    guestRole: order.items.find((i) => i.guest)?.role || null,
    email: order.email || null,
    name: order.name || null,          // printed on the buyer's own tickets (private ticket link only)
    total: order.total,
    items: order.items,
    event: event && {
      name: event.name, slug: event.slug, startsAt: event.startsAt, endsAt: event.endsAt,
      venue: event.venue, city: event.city, mapUrl: event.mapUrl, ageLimit: event.ageLimit,
      venueChanged: event.venueChanged || null,
    },
    tickets,
  };
}

// ---------- Stripe webhook (needs the raw body, so it goes before express.json) ----------

app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), wrap(async (req, res) => {
  if (!stripe || !WEBHOOK_SECRET) return res.status(400).send('Webhook not configured');
  let evt;
  try {
    evt = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Signature check failed: ${err.message}`);
  }
  const store = await getStore();
  const obj = evt.data.object;

  if (evt.type === 'charge.refunded') {
    // A full refund voids the order's tickets at the door.
    const pi = typeof obj.payment_intent === 'string' ? obj.payment_intent : obj.payment_intent?.id;
    let order = pi ? await store.findByPaymentIntent(pi) : null;
    if (!order && pi) {
      const intent = await stripe.paymentIntents.retrieve(pi);
      if (intent.metadata?.orderId) order = await store.getOrder(intent.metadata.orderId);
    }
    if (order && obj.refunded) await store.updateOrder(order.id, { status: 'refunded' });
    return res.json({ received: true });
  }

  const order = obj?.metadata?.orderId ? await store.getOrder(obj.metadata.orderId) : null;
  if (order) {
    if (evt.type === 'checkout.session.completed' && obj.payment_status === 'paid') {
      await markPaid(order, paidDetails(obj));
    } else if (evt.type === 'checkout.session.expired' && order.status === 'pending') {
      await store.updateOrder(order.id, { status: 'expired' });
    }
  }
  res.json({ received: true });
}));

app.use(express.json({ limit: '20kb' }));

// ---------- Public API ----------

app.get('/api/config', (_req, res) => res.json({ demoMode, salesOpen, fee: { perTicket: SERVICE_FEE_PER_TICKET } }));

app.get('/api/events', wrap(async (_req, res) => {
  res.json({ events: await Promise.all(events.map(publicEvent)), pastEvents });
}));

app.get('/api/events/:slug', wrap(async (req, res) => {
  const e = findEvent(req.params.slug);
  if (!e) return res.status(404).json({ error: 'Event not found' });
  res.json(await publicEvent(e));
}));

// The ticket page checks a promo code before checkout (the server applies it again at checkout).
app.post('/api/promo', wrap(async (req, res) => {
  const event = findEvent(String(req.body?.eventSlug || ''));
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const store = await getStore();
  const guessKey = `promo:${addressOf(req)}`;
  // Count first and take it back on success, so a burst of parallel guesses can't all slip under the limit.
  const seen = await store.hit(guessKey, PROMO_WINDOW);
  if (seen.n > PROMO_FAILS) return tooMany(res, seen.resetAt, 'Too many wrong codes.');
  try {
    const { rule, remaining } = await findPromo(event, req.body?.code);
    await store.hit(guessKey, PROMO_WINDOW, -1);
    res.json(publicPromo(rule, remaining, event));
  } catch (err) {
    if (err.status === 400) await store.hit(guessKey, PROMO_WINDOW, -1);
    res.status(err.status || 400).json({ error: err.message });
  }
}));

// The order's private access token, compared in constant time.
function tokenMatches(order, t) {
  const a = Buffer.from(order?.accessToken || '');
  const b = Buffer.from(String(t || ''));
  return !!order && a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Release a pending order's hold (the buyer backed out, or started a new checkout).
async function releaseOrder(store, order) {
  if (stripe && order.stripeSessionId) {
    try { await stripe.checkout.sessions.expire(order.stripeSessionId); } catch { /* already done */ }
  }
  await store.updateOrder(order.id, { status: 'canceled' });
}

app.post('/api/checkout', wrap(async (req, res) => {
  const store = await getStore();
  const address = addressOf(req);
  const attempts = await store.hit(`checkout:${address}`, 10 * 60_000);
  if (attempts.n > CHECKOUT_TRIES) return tooMany(res, attempts.resetAt, 'Too many checkout attempts from this network.');
  const event = findEvent(String(req.body?.eventSlug || ''));
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  if (Date.now() >= Date.parse(event.endsAt)) return res.status(409).json({ error: 'This night is over. Follow @ghost_.entertainment for the next one.' });
  if (!salesOpen) {
    return res.status(503).json({ error: 'Online checkout opens soon. Get your tickets on Eventbrite.', url: event.eventbriteUrl || null });
  }

  const buyer = await buyerDetails(req.body);
  if (buyer.error) return res.status(400).json({ error: buyer.error, field: buyer.field });

  const requested = Array.isArray(req.body?.items) ? req.body.items : [];
  const avail = await availability(event);
  const items = [];
  let count = 0;
  for (const r of requested) {
    const qty = Number(r?.qty);
    if (!Number.isInteger(qty) || qty <= 0) continue;
    const tier = event.tiers.find((t) => t.id === r.tierId);
    const a = avail.tiers.find((t) => t.id === r.tierId);
    if (!tier || !a) return res.status(400).json({ error: 'That ticket type does not exist.' });
    if (a.state !== 'on_sale') return res.status(409).json({ error: `${tier.name} is not on sale right now.` });
    if (tier.eventbriteOnly) return res.status(409).json({ error: `${tier.name} is sold on Eventbrite.`, url: event.eventbriteUrl || null });
    if (qty > a.maxPerOrder) {
      return res.status(409).json({
        error: a.maxPerOrder > 0 ? `Not that many ${tier.name} left. Pick fewer.` : `${tier.name} just sold out.`,
      });
    }
    items.push({ tierId: tier.id, name: tier.name, label: tier.label, unitPrice: tier.price, qty });
    count += qty;
  }
  if (!items.length) return res.status(400).json({ error: 'Pick at least one ticket.' });
  if (items.some((i) => i.tierId === 'treats') && req.body?.ladiesConfirmed !== true) {
    return res.status(400).json({ error: "Please confirm you understand TREATS is a ladies' ticket." });
  }
  if (count > MAX_PER_ORDER) return res.status(400).json({ error: `Max ${MAX_PER_ORDER} tickets per order.` });
  // Real buyers share one campus Wi-Fi address during a drop, so this stays generous on purpose.
  if ((await store.heldByAddress(event.slug, address)) + count > MAX_HELD_PER_ADDRESS) {
    return res.status(429).json({ error: 'Too many unpaid tickets are on hold from your network right now. Try again in a minute, or switch to mobile data.' });
  }

  // Promo code: a discount on each eligible ticket (the service fee stays).
  let promo = null;
  if (req.body?.promo) {
    const guessKey = `promo:${address}`;
    const seen = await store.hit(guessKey, PROMO_WINDOW);
    if (seen.n > PROMO_FAILS) return tooMany(res, seen.resetAt, 'Too many wrong codes.', { promo: true });
    try {
      promo = await findPromo(event, req.body.promo);
      await store.hit(guessKey, PROMO_WINDOW, -1);
    } catch (err) {
      if (err.status === 400) await store.hit(guessKey, PROMO_WINDOW, -1);
      return res.status(err.status === 400 ? 400 : 409).json({ error: err.message, promo: true });
    }
    const { rule, remaining } = promo;
    const eligibleQty = items.filter((i) => discountFor(rule, i.tierId, i.unitPrice) > 0).reduce((s, i) => s + i.qty, 0);
    if (!eligibleQty) return res.status(409).json({ error: `${rule.code} only works on ${promoLabel(rule, event).replace(/^.*? off /, '')}.`, promo: true });
    if (remaining != null && eligibleQty > remaining) {
      return res.status(409).json({ error: `${rule.code} only has ${remaining} use${remaining === 1 ? '' : 's'} left. Take some tickets off and try again.`, promo: true });
    }
    for (const i of items) {
      const off = discountFor(rule, i.tierId, i.unitPrice);
      if (off) Object.assign(i, { listPrice: i.unitPrice, unitPrice: i.unitPrice - off, promo: rule.code });
    }
  }

  const subtotal = items.reduce((s, i) => s + i.unitPrice * i.qty, 0);
  const fee = demoMode ? 0 : serviceFee(subtotal, count);
  const total = subtotal + fee;
  const expiresAt = new Date(Date.now() + HOLD_MINUTES * 60_000 + 30_000).toISOString();
  // Starting over releases this browser's own earlier hold, proved by its access token (emails are not verified).
  // Only once this attempt is valid.
  const prev = req.body?.hold;
  if (prev?.order) {
    const old = await store.getOrder(String(prev.order));
    if (old?.status === 'pending' && old.eventSlug === event.slug && tokenMatches(old, prev.t)) await releaseOrder(store, old);
  }
  const order = await store.createOrder({ eventSlug: event.slug, items, total, expiresAt, name: buyer.name, email: buyer.email, ipHash: address });

  // Re-check after holding: if two buyers raced for the last tickets on different
  // servers, the later one is released instead of overselling.
  const after = await availability(event);
  const over = after.overCapacity > 0 || items.some((i) => after.tiers.find((t) => t.id === i.tierId)?.overBy > 0);
  if (over) {
    await store.updateOrder(order.id, { status: 'failed', error: 'oversold on re-check' });
    return res.status(409).json({ error: 'Those tickets just sold out. Pick again.' });
  }
  if (promo?.rule.maxUses != null && ((await promoUses(event))[promo.rule.code] || 0) > promo.rule.maxUses) {
    await store.updateOrder(order.id, { status: 'failed', error: 'promo limit hit on re-check' });
    return res.status(409).json({ error: `${promo.rule.code} was just used up.`, promo: true });
  }

  // A code that makes the whole order free skips Stripe.
  if (total === 0) {
    await markPaid(order);
    return res.json({ url: `/success?order=${order.id}&t=${order.accessToken}` });
  }

  if (demoMode) {
    await markPaid(order, { demo: true });
    return res.json({ url: `/success?order=${order.id}&t=${order.accessToken}` });
  }

  try {
    const base = baseUrl(req);
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      currency: 'cad',
      line_items: [
        ...items.map((i) => ({
          quantity: i.qty,
          price_data: {
            currency: 'cad',
            unit_amount: i.unitPrice,
            product_data: {
              name: `${event.name} · ${i.name} (${i.label})${i.promo ? ` · ${i.promo}` : ''}`,
              description: `${new Date(event.startsAt).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Toronto' })} · ${event.venue}, ${event.city}`,
            },
          },
        })),
        ...(fee ? [{
          quantity: count,
          price_data: { currency: 'cad', unit_amount: SERVICE_FEE_PER_TICKET, product_data: { name: 'Service fee' } },
        }] : []),
      ],
      submit_type: 'pay',
      customer_email: buyer.email,
      metadata: { orderId: order.id, eventSlug: event.slug, buyerName: buyer.name },
      payment_intent_data: {
        metadata: { orderId: order.id, eventSlug: event.slug },
        // Shows on the Stripe receipt email, so buyers can always get back to their QR codes.
        description: `${event.name} tickets. View your tickets: ${ticketsLink(base, order)}`,
        // Card statements name the event, so nobody disputes a charge they don't recognise.
        statement_descriptor_suffix: (event.statementSuffix || event.name).toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 22),
      },
      custom_text: {
        submit: { message: `${event.ageLimit}. All sales final.` },
        after_submit: { message: 'Your QR tickets appear on the next screen. Your receipt email has a link back to them.' },
      },
      expires_at: Math.floor(Date.parse(expiresAt) / 1000) - 30,
      success_url: `${base}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/events/${event.slug}?canceled=1&order=${order.id}`,
    });
    await store.updateOrder(order.id, { stripeSessionId: session.id });
    res.json({ url: session.url, hold: { order: order.id, t: order.accessToken } });
  } catch (err) {
    await store.updateOrder(order.id, { status: 'failed', error: err.message });
    console.error('Stripe error:', err.message);
    res.status(502).json({ error: 'Payment could not be started. Try again in a moment.' });
  }
}));

// Release the hold right away if the buyer backs out of Stripe Checkout.
app.post('/api/checkout/cancel', wrap(async (req, res) => {
  const store = await getStore();
  const order = await store.getOrder(String(req.body?.orderId || ''));
  if (order && order.status === 'pending') await releaseOrder(store, order);
  res.json({ ok: true });
}));

// The confirmation page calls this. Checking Stripe directly means tickets appear
// even before (or without) the webhook.
app.get('/api/orders/confirm', wrap(async (req, res) => {
  const store = await getStore();
  let order = null;
  if (req.query.session_id && stripe) {
    const session = await stripe.checkout.sessions.retrieve(String(req.query.session_id));
    order = await store.getOrder(session.metadata?.orderId);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (session.payment_status !== 'paid') {
      return res.status(402).json({ error: 'Payment not completed yet.', status: session.payment_status });
    }
    order = await markPaid(order, paidDetails(session));
  } else if (req.query.order && req.query.t) {
    order = await store.getOrder(String(req.query.order));
    if (!tokenMatches(order, req.query.t)) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    // Opened from the receipt link: make sure it was actually paid.
    if (order.status === 'pending' && stripe && order.stripeSessionId) {
      const session = await stripe.checkout.sessions.retrieve(order.stripeSessionId);
      if (session.payment_status === 'paid') order = await markPaid(order, paidDetails(session));
    }
  } else {
    return res.status(400).json({ error: 'Missing order reference.' });
  }
  if (order.status === 'refunded') return res.status(410).json({ error: 'This order was refunded, so its tickets are no longer valid.' });
  if (order.status !== 'paid') return res.status(402).json({ error: 'This order has not been paid.' });
  res.json(await orderView(order));
}));

// ---------- Admin (door check-in + sales) ----------

// Two passwords:
//  - the OWNER password (ADMIN_PASSWORD on Vercel) opens everything and is the only one that can change the door password;
//  - the DOOR password (kv `doorpass`, scrypt hash, changed from Admin → Door access) opens only the door:
//    check-in, walk-ins, Square at the door. Changing it locks out everyone using the old one on their next request.
const DOORPASS = 'doorpass';
let doorPassCache = { at: 0, v: null };
async function doorPassRecord(fresh = false) {
  if (!fresh && Date.now() - doorPassCache.at < 10_000) return doorPassCache.v;
  const v = await (await getStore()).kvGet(DOORPASS);
  doorPassCache = { at: Date.now(), v };
  return v;
}
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 32);
const sameBytes = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
async function roleFor(key) {
  const given = String(key || '');
  if (!given) return null;
  if (ADMIN_PASSWORD && sameBytes(Buffer.from(given), Buffer.from(ADMIN_PASSWORD))) return 'owner';
  const dp = await doorPassRecord();
  if (dp?.hash && dp?.salt && sameBytes(hashPw(given, dp.salt), Buffer.from(dp.hash, 'hex'))) return 'door';
  return null;
}

// Sign-in tokens: `role.expiry.signature`, checked on any server instance with no shared memory.
// The owner key comes from ADMIN_PASSWORD (scrypt, so a token can't be used to guess the password offline);
// the door key also mixes in the door password's hash and salt. Changing ADMIN_PASSWORD voids every token,
// changing or removing the door password voids every door token (on other instances within the 10 s cache).
const TOKEN_MS = 7 * 86400_000;
const OWNER_KEY = ADMIN_PASSWORD ? crypto.scryptSync(ADMIN_PASSWORD, `ge-staff-token:${process.env.TICKET_SECRET || ''}`, 32) : null;
async function tokenKey(role) {
  if (!OWNER_KEY) return null;
  if (role === 'owner') return crypto.createHmac('sha256', OWNER_KEY).update('owner').digest();
  const dp = await doorPassRecord();
  return dp?.hash && dp?.salt ? crypto.createHmac('sha256', OWNER_KEY).update(`door:${dp.salt}:${dp.hash}`).digest() : null;
}
const tokenSig = (key, body) => crypto.createHmac('sha256', key).update(body).digest('base64url');
async function signToken(role, exp) {
  const body = `${role}.${exp}`;
  return `${body}.${tokenSig(await tokenKey(role), body)}`;
}
async function roleForToken(token) {
  const parts = String(token || '').split('.');
  const [role, exp, sig] = parts;
  if (parts.length !== 3 || !['owner', 'door'].includes(role) || !(Number(exp) > Date.now())) return null;
  const key = await tokenKey(role);
  return key && sameBytes(Buffer.from(sig), Buffer.from(tokenSig(key, `${role}.${exp}`))) ? role : null;
}

// Vercel sets x-real-ip itself, overwriting anything the client sent; req.ip is the local fallback.
const clientIp = (req) => String(req.get('x-real-ip') || req.ip || '');
// Counters and orders keep a keyed hash of the address, never the address.
const IP_KEY = crypto.createHash('sha256').update(`ge-address:${process.env.TICKET_SECRET || ''}:${ADMIN_PASSWORD}`).digest();
const addressOf = (req) => crypto.createHmac('sha256', IP_KEY).update(clientIp(req)).digest('base64url').slice(0, 22);
function tooMany(res, resetAt, msg, extra = {}) {
  const s = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
  const m = Math.ceil(s / 60);
  res.set('Retry-After', String(s));
  return res.status(429).json({ error: `${msg} Try again in ${m} minute${m === 1 ? '' : 's'}.`, ...extra });
}

// Staff sign in once and get a token, so a signed-in door phone keeps working even while its shared
// venue address is locked out by someone else's wrong guesses.
const LOGIN_FAILS = 10;
app.post('/api/admin/login', wrap(async (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Set ADMIN_PASSWORD to use the door app.' });
  const store = await getStore();
  const key = `login:${addressOf(req)}`;
  // Count every attempt first (so parallel guesses can't all slip under the limit); a right password takes it back.
  const seen = await store.hit(key, 15 * 60_000);
  // Locked: answer before looking at the password, so a guess made now can't succeed.
  if (seen.n > LOGIN_FAILS) return tooMany(res, seen.resetAt, 'Too many wrong passwords from this network.');
  const role = await roleFor(req.body?.password);
  if (!role) {
    // Log a spread-out attack, never lock everyone: that would also shut the door staff out.
    if ((await store.hit('login:all', 3600_000)).n === 101) console.warn('Staff sign-in: more than 100 wrong passwords in the last hour.');
    return res.status(401).json({ error: 'Wrong password.' });
  }
  await store.hit(key, 15 * 60_000, -1);
  const exp = Date.now() + TOKEN_MS;
  res.json({ role, token: await signToken(role, exp), expiresAt: new Date(exp).toISOString() });
}));

// Every other admin route takes the token only, never a raw password.
// owner only
function requireAdmin(req, res, next) {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Set ADMIN_PASSWORD to use the door app.' });
  roleForToken(req.headers['x-admin-key']).then((role) => {
    if (role === 'owner') { req.role = role; return next(); }
    if (role === 'door') return res.status(403).json({ error: 'The door password only opens the Door page.', role });
    res.status(401).json({ error: 'Wrong password.' });
  }).catch(next);
}
// owner or door staff
function requireDoor(req, res, next) {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Set ADMIN_PASSWORD to use the door app.' });
  roleForToken(req.headers['x-admin-key']).then((role) => {
    if (!role) return res.status(401).json({ error: 'Wrong password.' });
    req.role = role;
    next();
  }).catch(next);
}

app.get('/api/admin/whoami', requireDoor, (req, res) => res.json({ role: req.role }));

// Admin → Door access: is a door password set, when was it changed, and change or remove it (owner only).
app.get('/api/admin/doorpass', requireAdmin, wrap(async (_req, res) => {
  const dp = await doorPassRecord(true);
  res.json({ set: !!dp?.hash, updatedAt: dp?.updatedAt || null, updatedBy: dp?.updatedBy || null });
}));
app.post('/api/admin/doorpass', requireAdmin, wrap(async (req, res) => {
  const store = await getStore();
  const pw = String(req.body?.password ?? '');
  const by = String(req.get('x-door-staff') || '').trim().slice(0, 40);
  if (req.body?.remove === true) {
    await store.kvSet(DOORPASS, { hash: null, salt: null, updatedAt: new Date().toISOString(), updatedBy: by });
    doorPassCache = { at: 0, v: null };
    return res.json({ set: false });
  }
  if (pw.length < 6) return res.status(400).json({ error: 'Use at least 6 characters.' });
  if (pw.length > 64) return res.status(400).json({ error: 'Keep it under 64 characters.' });
  if (ADMIN_PASSWORD && pw === ADMIN_PASSWORD) return res.status(400).json({ error: "That's your owner password. Pick a different one for the door." });
  const salt = crypto.randomBytes(16).toString('hex');
  const rec = { hash: hashPw(pw, salt).toString('hex'), salt, updatedAt: new Date().toISOString(), updatedBy: by };
  await store.kvSet(DOORPASS, rec);
  doorPassCache = { at: 0, v: null };
  res.json({ set: true, updatedAt: rec.updatedAt, updatedBy: by });
}));

// Contact list for a paid event's ticket buyers (for urgent notices like a venue change). Admin only.
app.get('/api/admin/buyers', requireAdmin, wrap(async (req, res) => {
  const store = await getStore();
  const slug = String(req.query.event || events[0].slug);
  const paid = await store.paidOrders(slug);
  const byEmail = new Map();
  for (const o of paid) {
    if (!o.email) continue;
    const key = o.email.trim().toLowerCase();
    const b = byEmail.get(key) || { name: null, email: key, tickets: 0, firstBought: o.paidAt };
    b.name = b.name || o.name || o.items.find((i) => i.guest)?.guest || null;
    b.tickets += o.items.reduce((a, i) => a + i.qty, 0);
    byEmail.set(key, b);
  }
  const buyers = [...byEmail.values()];
  if (req.query.format === 'csv') {
    // A buyer types their own name and email, so a cell that starts with = + - @ (or a tab/return) would run as a
    // formula in Excel or Sheets. A leading apostrophe makes the spreadsheet treat it as plain text.
    const cell = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}-buyers.csv"`);
    return res.send(['Name,Email,Tickets,First bought', ...buyers.map((b) => [b.name, b.email, b.tickets, b.firstBought].map(cell).join(','))].join('\n'));
  }
  res.json({ event: slug, orders: paid.length, buyers });
}));

app.get('/api/admin/summary', requireDoor, wrap(async (_req, res) => {
  const store = await getStore();
  const out = await Promise.all(events.map(async (e) => {
    const [paid, eb] = await Promise.all([store.paidOrders(e.slug), eventbriteSales(e)]);
    const manual = manualCounts(e);
    const byTier = e.tiers.map((t) => {
      const lines = paid.flatMap((o) => o.items.filter((i) => i.tierId === t.id));
      const qty = lines.reduce((a, i) => a + i.qty, 0);
      const revenue = lines.reduce((a, i) => a + i.unitPrice * i.qty, 0); // after promo discounts
      const ebQty = eb?.tiers?.[t.id] || 0;
      const manualQty = manual.byTier[t.id] || 0;
      return {
        id: t.id, name: t.name, label: t.label, price: t.price, sold: qty, eventbrite: ebQty, manual: manualQty,
        revenue, eventbriteRevenue: ebQty * t.price, manualRevenue: manualQty * t.price,
        totalRevenue: revenue + (ebQty + manualQty) * t.price, cap: t.quantity ?? null,
      };
    });
    const tickets = paid.flatMap((o) => o.tickets);
    const ups = (await store.kvGet(`upgrades:${e.slug}`)) || [];
    // People let in without a QR scan (cash at the door, Eventbrite/Interac names), counted by staff with +1
    const walkins = (await store.kvGet(`walkins:${e.slug}`)) || 0;
    // who scanned each ticket (door staff name, recorded at check-in)
    const scanBy = (await store.kvGet(`scanby:${e.slug}`)) || {};
    const scanned = paid.flatMap((o) => o.tickets.filter((t) => t.checkedInAt).map((t) => ({
      code: t.code, tierName: t.tierName, guest: o.items.find((i) => i.guest)?.guest || o.name || null, at: t.checkedInAt,
      by: scanBy[t.code] || null,
    })));
    const recentCheckins = [...scanned].sort((x, y) => y.at.localeCompare(x.at)).slice(0, 20);
    const byStaff = {};
    for (const s of scanned) { const k = s.by || 'Before names were recorded'; byStaff[k] = (byStaff[k] || 0) + 1; }
    const scannedBy = Object.entries(byStaff).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    // what a walk-in pays at the door right now (Last Call, else the dearest ticket), for the Square button
    const lastCall = e.tiers.find((t) => t.id === 'last-call');
    const doorPrice = lastCall ? lastCall.price : Math.max(...e.tiers.map((t) => t.price));
    const doorSales = (await store.kvGet(`doorsales:${e.slug}`)) || [];
    return {
      walkins, recentCheckins, scannedBy, doorPrice,
      squareDoor: { count: doorSales.length, amount: doorSales.reduce((a, d) => a + d.amount, 0), recent: doorSales.slice(-5).reverse() },
      upgrades: ups.length,
      upgradeCash: ups.reduce((s, u) => s + (u.fee ?? 500), 0),
      slug: e.slug, name: e.name, capacity: e.capacity,
      sold: tickets.length,
      eventbriteSold: eb?.total || 0,
      manualSold: manual.total,
      compSold: paid.reduce((s, o) => s + o.items.filter((i) => i.comp).reduce((a, i) => a + i.qty, 0), 0),
      eventbriteUpdatedAt: eb?.updatedAt || null,
      checkedIn: tickets.filter((t) => t.checkedInAt).length,
      revenue: byTier.reduce((s, t) => s + t.revenue, 0),                  // this site (after promo discounts)
      eventbriteRevenue: byTier.reduce((s, t) => s + t.eventbriteRevenue, 0), // ticket price x tickets (buyers paid Eventbrite's fees)
      manualRevenue: byTier.reduce((s, t) => s + t.manualRevenue, 0),         // Interac / cash
      totalRevenue: byTier.reduce((s, t) => s + t.totalRevenue, 0),
      byTier,
      orders: paid.slice(-25).reverse()
        .map((o) => ({ id: o.id, name: o.name || o.items.find((i) => i.guest)?.guest || null, email: o.email, total: o.total, qty: o.tickets.length, paidAt: o.paidAt, demo: !!o.demo })),
    };
  }));
  if (_req.role === 'door') {
    // door staff see counts only: no revenue, prices paid, order totals or buyer emails
    for (const e of out) {
      for (const k of ['revenue', 'eventbriteRevenue', 'manualRevenue', 'totalRevenue', 'upgradeCash', 'orders']) delete e[k];
      e.byTier = e.byTier.map(({ id, name, label, sold, eventbrite, manual, cap }) => ({ id, name, label, sold, eventbrite, manual, cap }));
      if (e.squareDoor) e.squareDoor = { count: e.squareDoor.count, amount: e.squareDoor.amount };
    }
  }
  res.json({ demoMode, storage: store.kind, events: out, role: _req.role });
}));

// ---------- Admin: insights for the Revenue page ----------
// Profit (Stripe fees, refunds, payouts + the costs the owner types in), sales over time, the door night, buyers,
// promo results, party vs party. Stripe numbers are cached for 10 minutes (?fresh=1 refetches).
const hashEmail = (e) => crypto.createHash('sha256').update(String(e || '').trim().toLowerCase()).digest('hex').slice(0, 24);
const torontoDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });

async function stripeMoney(store, slug, since, fresh) {
  if (!stripe) return { available: false, reason: 'Stripe is not connected on this copy of the site.' };
  const cacheKey = `stripecache:${slug}`;
  const cached = await store.kvGet(cacheKey);
  if (!fresh && cached && Date.now() - Date.parse(cached.at) < 10 * 60 * 1000) return cached;
  const created = { gte: Math.floor(Date.parse(since) / 1000) - 86400 };
  let gross = 0, fees = 0, refunded = 0, refundCount = 0, charges = 0;
  for await (const bt of stripe.balanceTransactions.list({ created, limit: 100 })) {
    if (bt.type === 'charge' || bt.type === 'payment') { gross += bt.amount; fees += bt.fee; charges++; }
    else if (bt.type === 'refund' || bt.type === 'payment_refund') { refunded += -bt.amount; fees += bt.fee; refundCount++; }
    else if (bt.type === 'stripe_fee' || bt.type === 'application_fee') fees += -bt.amount;
  }
  const payouts = [];
  for await (const po of stripe.payouts.list({ created, limit: 100 })) {
    payouts.push({ amount: po.amount, status: po.status, arrival: new Date(po.arrival_date * 1000).toISOString() });
    if (payouts.length >= 20) break;
  }
  const bal = await stripe.balance.retrieve();
  const sum = (arr) => (arr || []).filter((b) => b.currency === 'cad').reduce((a, b) => a + b.amount, 0);
  const out = {
    available: true, at: new Date().toISOString(), gross, fees, refunded, refundCount, charges,
    net: gross - fees - refunded,
    paidOut: payouts.filter((p) => p.status === 'paid').reduce((a, p) => a + p.amount, 0),
    payouts, balanceAvailable: sum(bal.available), balancePending: sum(bal.pending),
  };
  await store.kvSet(cacheKey, out);
  return out;
}

app.get('/api/admin/insights', requireAdmin, wrap(async (req, res) => {
  const store = await getStore();
  const e = findEvent(String(req.query.slug || '')) || events[0];
  const paid = await store.paidOrders(e.slug);
  const tickets = paid.flatMap((o) => o.tickets);
  const lineSum = (o) => o.items.reduce((a, i) => a + i.unitPrice * i.qty, 0);

  // ---- sales over time (website orders by day, Toronto time), with sold-out moments and the owner's notes
  const perDay = {};
  for (const o of paid) { const d = torontoDay(o.paidAt || o.createdAt); perDay[d] = (perDay[d] || 0) + o.tickets.length; }
  const days = Object.keys(perDay).sort();
  let run = 0;
  const sales = days.map((d) => ({ day: d, tickets: perDay[d], total: (run += perDay[d]) }));
  const soldOut = e.tiers.filter((t) => t.soldOutAt).map((t) => ({ day: torontoDay(t.soldOutAt), label: `${t.name} sold out` }));
  const notes = (await store.kvGet(`marks:${e.slug}`)) || [];

  // ---- the door night
  const walkLog = (await store.kvGet(`walkinlog:${e.slug}`)) || [];
  const scans = tickets.filter((t) => t.checkedInAt).map((t) => t.checkedInAt);
  const entries = [...scans.map((at) => ({ at, kind: 'scan' })), ...walkLog.map((at) => ({ at, kind: 'walk' }))].sort((a, b) => a.at.localeCompare(b.at));
  const slot = (iso) => { const d = new Date(iso); d.setMinutes(Math.floor(d.getMinutes() / 15) * 15, 0, 0); return d.toISOString(); };
  const buckets = {};
  for (const x of entries) { const k = slot(x.at); buckets[k] = buckets[k] || { at: k, scans: 0, walkins: 0 }; buckets[k][x.kind === 'scan' ? 'scans' : 'walkins']++; }
  const perQuarter = Object.values(buckets).sort((a, b) => a.at.localeCompare(b.at));
  const busiest = perQuarter.reduce((b, q) => (q.scans + q.walkins > (b ? b.scans + b.walkins : -1) ? q : b), null);
  const walkinsTotal = (await store.kvGet(`walkins:${e.slug}`)) || 0;
  const ups = (await store.kvGet(`upgrades:${e.slug}`)) || [];
  const scanBy = (await store.kvGet(`scanby:${e.slug}`)) || {};
  const byStaff = {};
  for (const t of tickets.filter((x) => x.checkedInAt)) { const k = scanBy[t.code] || 'Before names were recorded'; byStaff[k] = (byStaff[k] || 0) + 1; }
  const doorSales = (await store.kvGet(`doorsales:${e.slug}`)) || [];
  const door = {
    squareDoor: {
      count: doorSales.length, amount: doorSales.reduce((a, d) => a + d.amount, 0),
      walkins: doorSales.filter((d) => d.kind === 'walkin').length,
      upgrades: doorSales.filter((d) => d.kind === 'upgrade').length,
      upgradeAmount: doorSales.filter((d) => d.kind === 'upgrade').reduce((a, d) => a + d.amount, 0),
    },
    scanned: scans.length, walkins: walkinsTotal, inside: scans.length + walkinsTotal,
    firstIn: entries[0]?.at || null, lastIn: entries.at(-1)?.at || null,
    busiest, perQuarter,
    noShows: Math.max(0, tickets.length - scans.length),
    showRate: tickets.length ? Math.round((scans.length / tickets.length) * 100) : 0,
    upgrades: ups.length, upgradeCash: ups.reduce((a, u) => a + (u.fee ?? 500), 0),
    walkinsLogged: walkLog.length,
    staff: Object.entries(byStaff).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
  };

  // ---- buyers
  const byTierQty = {};
  for (const o of paid) for (const i of o.items) byTierQty[i.tierId] = (byTierQty[i.tierId] || 0) + i.qty;
  const emails = new Map();
  for (const o of paid) {
    const k = String(o.email || '').trim().toLowerCase();
    if (!k) continue;
    const b = emails.get(k) || { name: o.name || o.items.find((i) => i.guest)?.guest || null, tickets: 0, orders: 0, repeat: PAST_BUYERS.has(hashEmail(k)) };
    b.tickets += o.tickets.length; b.orders++;
    emails.set(k, b);
  }
  const buyerList = [...emails.values()];
  const groups = paid.filter((o) => o.tickets.length >= 3);
  const buyers = {
    tiers: e.tiers.map((t) => ({ id: t.id, name: t.name, label: t.label, qty: byTierQty[t.id] || 0 })),
    upgradedGuys: ups.length,
    people: buyerList.length,
    repeat: buyerList.filter((b) => b.repeat).length,
    groups: { orders: groups.length, tickets: groups.reduce((a, o) => a + o.tickets.length, 0) },
    biggest: buyerList.sort((a, b) => b.tickets - a.tickets).slice(0, 5).map((b) => ({ name: b.name || 'No name', tickets: b.tickets, repeat: b.repeat })),
  };

  // ---- promo codes
  const promo = {};
  for (const o of paid) for (const i of o.items) {
    if (!i.promo) continue;
    const p = promo[i.promo] || (promo[i.promo] = { code: i.promo, tickets: 0, revenue: 0, discount: 0 });
    p.tickets += i.qty; p.revenue += i.unitPrice * i.qty; p.discount += Math.max(0, ((i.listPrice ?? i.unitPrice) - i.unitPrice) * i.qty);
  }

  // ---- money: what buyers paid on the site, Stripe's side, and the owner's costs
  const siteGross = paid.filter((o) => !o.demo).reduce((a, o) => a + (o.total || 0), 0);
  const ticketMoney = paid.reduce((a, o) => a + lineSum(o), 0);
  let stripeInfo;
  try { stripeInfo = await stripeMoney(store, e.slug, paid[0]?.paidAt || e.startsAt, req.query.fresh === '1'); }
  catch (err) {
    // short, plain wording for the page; never Stripe's raw message (long links break the phone layout, and it names the account)
    const perm = err?.type === 'StripePermissionError' || /permission/i.test(err?.message || '');
    console.error('insights stripe', err?.type, err?.message);
    stripeInfo = { available: false, reason: perm
      ? "Stripe fees and payouts need one more permission on the site's Stripe key: Balance (read) and Payouts (read)."
      : 'Stripe did not answer just now. Try "Refresh Stripe and Square" in a minute.' };
  }
  let square;
  try { square = await squareMoney(store, e, req.query.fresh === '1'); }
  catch (err) { console.error('insights square', err?.status, err?.code, err?.message); square = { connected: false, error: true, reason: squareReason(err) }; }
  const costs = (await store.kvGet(`costs:${e.slug}`)) || [];
  const cash = (await store.kvGet(`cash:${e.slug}`)) || [];

  res.json({
    slug: e.slug, name: e.name, startsAt: e.startsAt,
    sales, soldOut, notes, door, buyers,
    promos: Object.values(promo).sort((a, b) => b.tickets - a.tickets),
    money: { siteGross, ticketMoney, serviceFees: siteGross - ticketMoney, stripe: stripeInfo, square, costs, cash },
    history: HISTORY,
  });
}));

// Costs the owner types in (venue, DJs, security, prize, ads...) and notes he pins on the sales chart.
const cleanList = (arr, map) => (Array.isArray(arr) ? arr : []).slice(0, 40).map(map).filter(Boolean);
app.post('/api/admin/costs', requireAdmin, wrap(async (req, res) => {
  const e = findEvent(String(req.body?.slug || '')) || events[0];
  const items = cleanList(req.body?.items, (c) => {
    const label = String(c?.label || '').trim().slice(0, 60);
    const amount = Math.round(Number(c?.amount) || 0);
    return label && amount > 0 && amount < 10_000_000 ? { label, amount } : null;
  });
  const store = await getStore();
  await store.kvSet(`costs:${e.slug}`, items);
  res.json({ costs: items });
}));
// Cash taken at the door that never went through Square or the site: typed in per party.
app.post('/api/admin/cash', requireAdmin, wrap(async (req, res) => {
  const e = findEvent(String(req.body?.slug || '')) || events[0];
  const items = cleanList(req.body?.items, (c) => {
    const label = String(c?.label || '').trim().slice(0, 60) || 'Door cash';
    const amount = Math.round(Number(c?.amount) || 0);
    const by = String(c?.by || '').trim().slice(0, 40);
    const at = typeof c?.at === 'string' && !Number.isNaN(Date.parse(c.at)) ? c.at : new Date().toISOString();
    return amount > 0 && amount < 10_000_000 ? { label, amount, by, at } : null;
  });
  const store = await getStore();
  await store.kvSet(`cash:${e.slug}`, items);
  res.json({ cash: items });
}));
app.post('/api/admin/marks', requireAdmin, wrap(async (req, res) => {
  const e = findEvent(String(req.body?.slug || '')) || events[0];
  const items = cleanList(req.body?.items, (m) => {
    const day = String(m?.day || '').slice(0, 10);
    const label = String(m?.label || '').trim().slice(0, 60);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && label ? { day, label } : null;
  });
  const store = await getStore();
  await store.kvSet(`marks:${e.slug}`, items);
  res.json({ notes: items });
}));

// ---------- Admin: walk-in counter ----------
// +1 / -1 for people let in without scanning a QR, so the door knows the real headcount.
app.post('/api/admin/walkin', requireDoor, wrap(async (req, res) => {
  const event = findEvent(String(req.body?.eventSlug || '')) || events[0];
  const delta = Math.max(-1, Math.min(1, Math.trunc(Number(req.body?.delta) || 0)));
  const store = await getStore();
  const n = await store.kvUpdate(`walkins:${event.slug}`, (v) => Math.max(0, (v || 0) + delta));
  const at = new Date().toISOString();
  await store.kvUpdate(`walkinlog:${event.slug}`, (log) => {
    log = log || [];
    if (delta > 0) log.push(at); else if (delta < 0) log.pop();
    return log;
  });
  res.json({ walkins: n });
}));

// ---------- Square payments taken from the door page ----------
// 1. The door page (browser or the Ghost Staff app) registers the sale here and gets a random id (state).
// 2. It opens the Square Point of Sale app with that id. The guest pays (Tap to Pay or a reader).
// 3. Square sends the result to /door in Safari, which may NOT be the app that started it (an installed app and Safari
//    keep separate storage), so the result is reported here by id with no password: the unguessable id is the proof.
// 4. The app asks for the result by id when it comes back to the screen.
// A sale is only ever counted once; a paid walk-in also counts +1 inside.
const SQ_PENDING_MS = 2 * 3600 * 1000;
async function recordDoorSale(store, event, pend, res) {
  const sale = { state: pend.state, kind: pend.kind, amount: pend.amount, code: pend.code || '', tx: String(res.tx || '').slice(0, 80),
    clientTx: String(res.clientTx || '').slice(0, 80), by: pend.by || '', at: new Date().toISOString() };
  let duplicate = false;
  // The duplicate check runs inside the locked update, so two reports of one sale count it once.
  await store.kvUpdate(`doorsales:${event.slug}`, (list) => {
    list = list || [];
    duplicate = list.some((d) => d.state === pend.state);
    if (!duplicate) list.push(sale);
    return list;
  });
  if (duplicate || pend.kind !== 'walkin') {
    const walkins = (await store.kvGet(`walkins:${event.slug}`)) || 0;
    return duplicate ? { duplicate, walkins } : { sale, walkins };
  }
  const walkins = await store.kvUpdate(`walkins:${event.slug}`, (v) => (v || 0) + 1);
  await store.kvUpdate(`walkinlog:${event.slug}`, (log) => [...(log || []), sale.at]);
  return { sale, walkins };
}

app.post('/api/admin/doorsale/start', requireDoor, wrap(async (req, res) => {
  const b = req.body || {};
  const event = findEvent(String(b.eventSlug || '')) || events[0];
  const amount = Math.round(Number(b.amount) || 0);
  if (!(amount > 0) || amount > 100_000) return res.status(400).json({ error: 'Enter an amount.' });
  const pend = {
    state: `ds_${crypto.randomBytes(12).toString('base64url')}`, eventSlug: event.slug,
    kind: b.kind === 'upgrade' ? 'upgrade' : 'walkin', amount, code: String(b.code || '').slice(0, 20),
    by: String(req.get('x-door-staff') || '').trim().slice(0, 40), at: new Date().toISOString(),
  };
  const store = await getStore();
  await store.kvSet(`sqpend:${pend.state}`, pend);
  res.json({ state: pend.state });
}));

app.post('/api/doorsale/return', wrap(async (req, res) => {
  const b = req.body || {};
  const state = String(b.state || '');
  if (!/^ds_[A-Za-z0-9_-]{16}$/.test(state)) return res.status(400).json({ error: 'Not a door sale.' });
  const store = await getStore();
  const pend = await store.kvGet(`sqpend:${state}`);
  if (!pend) return res.status(404).json({ error: 'This sale was not started from the door page.' });
  const done = await store.kvGet(`sqres:${state}`);
  if (done) return res.json({ ...done, duplicate: true });
  if (Date.now() - Date.parse(pend.at) > SQ_PENDING_MS) return res.status(410).json({ error: 'This sale is too old to count. Check the Square app.' });
  const event = findEvent(pend.eventSlug) || events[0];
  let out;
  if (b.ok === true) {
    const r = await recordDoorSale(store, event, pend, b);
    out = { ok: true, kind: pend.kind, amount: pend.amount, code: pend.code, walkins: r.walkins };
  } else {
    out = { ok: false, kind: pend.kind, amount: pend.amount, code: pend.code, error: String(b.error || 'unknown').slice(0, 60) };
  }
  await store.kvSet(`sqres:${state}`, out);
  res.json(out);
}));

app.get('/api/admin/doorsale/status', requireDoor, wrap(async (req, res) => {
  const state = String(req.query.state || '');
  const store = await getStore();
  const done = await store.kvGet(`sqres:${state}`);
  if (done) return res.json(done);
  const pend = await store.kvGet(`sqpend:${state}`);
  res.json(pend ? { pending: true, old: Date.now() - Date.parse(pend.at) > SQ_PENDING_MS } : { unknown: true });
}));

// ---------- Admin: complimentary tickets ----------
// A free ticket for a named guest. Returns the private link to send them.
app.post('/api/admin/comp', requireAdmin, wrap(async (req, res) => {
  const b = req.body || {};
  const event = findEvent(String(b.eventSlug || ''));
  const tier = event?.tiers.find((t) => t.id === b.tierId);
  const guest = String(b.guest || '').trim().slice(0, 60);
  if (!event || !tier) return res.status(404).json({ error: 'Event or ticket type not found.' });
  if (!guest) return res.status(400).json({ error: 'Enter the guest name.' });
  const a = (await availability(event)).tiers.find((t) => t.id === tier.id);
  if (!a || a.maxPerOrder < 1) return res.status(409).json({ error: `${tier.name} has no tickets left.` });
  const store = await getStore();
  const order = await store.createOrder({
    eventSlug: event.slug,
    items: [{ tierId: tier.id, name: tier.name, label: tier.label, unitPrice: 0, listPrice: tier.price, qty: 1, comp: true, guest, role: String(b.role || '').trim().slice(0, 60) || null }],
    total: 0,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const paid = await markPaid(order);
  res.json({ ok: true, orderId: paid.id, code: paid.tickets[0].code, link: ticketsLink(baseUrl(req), paid) });
}));

// ---------- Admin: promo codes ----------

app.get('/api/admin/promos', requireAdmin, wrap(async (_req, res) => {
  const store = await getStore();
  const out = await Promise.all(events.map(async (e) => {
    const [promos, uses, paid] = await Promise.all([listPromos(e), promoUses(e), store.paidOrders(e.slug)]);
    const sold = {};
    for (const o of paid) {
      for (const i of o.items) {
        if (!i.promo) continue;
        sold[i.promo] ??= { tickets: 0, revenue: 0, discount: 0 };
        sold[i.promo].tickets += i.qty;
        sold[i.promo].revenue += i.unitPrice * i.qty;
        sold[i.promo].discount += ((i.listPrice ?? i.unitPrice) - i.unitPrice) * i.qty;
      }
    }
    return {
      slug: e.slug, name: e.name,
      tiers: e.tiers.filter((t) => !t.soldOut).map((t) => ({ id: t.id, name: t.name, label: t.label, price: t.price })),
      promos: promos.map((p) => ({ ...p, label: promoLabel(p, e), used: uses[p.code] || 0, ...(sold[p.code] || { tickets: 0, revenue: 0, discount: 0 }) })),
    };
  }));
  res.json({ events: out });
}));

// Create a code, or update one that exists (same code).
app.post('/api/admin/promos', requireAdmin, wrap(async (req, res) => {
  const b = req.body || {};
  const event = findEvent(String(b.eventSlug || ''));
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const code = normCode(b.code);
  if (!validCodeShape(code)) return res.status(400).json({ error: 'Codes are 3 to 24 letters or numbers (dashes are fine), e.g. GHOST20.' });
  const kind = b.kind === 'amount' ? 'amount' : 'percent';
  const value = Math.round(Number(b.value));
  if (kind === 'percent' && !(value >= 1 && value <= 100)) return res.status(400).json({ error: 'Percent off must be between 1 and 100.' });
  if (kind === 'amount' && !(value >= 1 && value <= 10000)) return res.status(400).json({ error: 'Amount off must be between $0.01 and $100.' });
  const tierIds = event.tiers.map((t) => t.id);
  const tiers = Array.isArray(b.tiers) ? b.tiers.filter((t) => tierIds.includes(t)) : [];
  const maxUses = b.maxUses === '' || b.maxUses == null ? null : Math.round(Number(b.maxUses));
  if (maxUses != null && !(maxUses >= 1 && maxUses <= 2000)) return res.status(400).json({ error: 'Max tickets must be between 1 and 2000, or empty for no limit.' });
  const expiresAt = b.expiresAt ? new Date(b.expiresAt) : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) return res.status(400).json({ error: 'That end date is not valid.' });

  const promos = await listPromos(event);
  const existing = promos.find((p) => p.code === code);
  const rule = {
    code, kind, value, tiers: tiers.length ? tiers : null, maxUses,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    note: String(b.note || '').slice(0, 120),
    active: existing ? existing.active : true,
    createdAt: existing?.createdAt || new Date().toISOString(),
  };
  await savePromos(event, existing ? promos.map((p) => (p.code === code ? rule : p)) : [...promos, rule]);
  res.json({ ok: true, promo: { ...rule, label: promoLabel(rule, event) }, updated: !!existing });
}));

app.post('/api/admin/promos/active', requireAdmin, wrap(async (req, res) => {
  const event = findEvent(String(req.body?.eventSlug || ''));
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const code = normCode(req.body?.code);
  const promos = await listPromos(event);
  if (!promos.some((p) => p.code === code)) return res.status(404).json({ error: 'No code like that.' });
  await savePromos(event, promos.map((p) => (p.code === code ? { ...p, active: !!req.body?.active } : p)));
  res.json({ ok: true });
}));

// Delete only codes nobody has used; used ones are paused so the sales history stays readable.
app.post('/api/admin/promos/delete', requireAdmin, wrap(async (req, res) => {
  const event = findEvent(String(req.body?.eventSlug || ''));
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const code = normCode(req.body?.code);
  if ((await promoUses(event))[code]) return res.status(409).json({ error: `${code} has been used, so it can not be deleted. Pause it instead.` });
  await savePromos(event, (await listPromos(event)).filter((p) => p.code !== code));
  res.json({ ok: true });
}));

// Lost their QR? Door staff can look a buyer up by email.
app.get('/api/admin/lookup', requireDoor, wrap(async (req, res) => {
  const store = await getStore();
  const email = String(req.query.email || '').trim();
  if (!email.includes('@')) return res.status(400).json({ error: 'Enter the email they paid with.' });
  const found = await Promise.all(events.map((e) => store.findByEmail(e.slug, email)));
  res.json({
    orders: found.flat().map((o) => ({
      id: o.id, status: o.status, paidAt: o.paidAt, total: o.total,
      tickets: o.tickets.map((t) => ({ code: t.code, tierName: t.tierName, checkedInAt: t.checkedInAt })),
    })),
  });
}));

app.post('/api/admin/checkin', requireDoor, wrap(async (req, res) => {
  const store = await getStore();
  const code = String(req.body?.code || '').trim().toUpperCase();
  // Codes are looked up across all events, so the door page names the night it is scanning for.
  const doorEvent = findEvent(String(req.body?.eventSlug || ''));
  if (!doorEvent) return res.status(400).json({ error: 'The door page does not know which night it is scanning. Reload the page.' });
  const found = await store.findTicket(code);
  if (found?.order && found.order.eventSlug !== doorEvent.slug) {
    const other = findEvent(found.order.eventSlug);
    return res.status(409).json({ result: 'wrong-event', error: `${code} is a ticket for ${other?.name || 'another night'}, not ${doorEvent.name}. Not valid tonight.` });
  }
  if (found?.order?.status === 'refunded') return res.status(410).json({ result: 'invalid', error: `${code} was refunded. Not valid.` });
  // Ladies tickets are not admitted on the scan alone: staff confirm who is holding it.
  const ladies = String(req.body?.ladies || '');
  const isTreats = found?.order?.status === 'paid' && found.ticket.tierId === 'treats';
  const event = isTreats ? findEvent(found.order.eventSlug) : null;
  const fee = event ? await upgradeFee(event) : 0;
  if (isTreats && !found.ticket.checkedInAt && !['lady', 'upgraded'].includes(ladies)) {
    return res.json({ result: 'verify', code, tierName: found.ticket.tierName, upgradeFee: fee });
  }
  const hit = found?.order?.status === 'paid' ? await store.checkIn(code) : null;
  if (!hit || hit.order?.status !== 'paid') return res.status(404).json({ result: 'invalid', error: 'No valid ticket with that code.' });
  const upgraded = ladies === 'upgraded' && hit.ticket.tierId === 'treats';
  // who scanned it (door staff type their name on unlock): shown when the same ticket comes back
  const staff = String(req.get('x-door-staff') || '').trim().slice(0, 40);
  const byKey = `scanby:${hit.order.eventSlug}`;
  const byMap = !hit.already && staff
    ? await store.kvUpdate(byKey, (m) => (m?.[code] ? m : { ...m, [code]: staff }))
    : (await store.kvGet(byKey)) || {};
  if (!hit.already && upgraded) {
    const at = new Date().toISOString();
    await store.kvUpdate(`upgrades:${hit.order.eventSlug}`, (list) =>
      ((list || []).some((u) => u.code === code) ? list : [...(list || []), { code, fee, at }]));
  }
  res.json({
    upgraded,
    upgradeFee: upgraded ? fee : 0,
    result: hit.already ? 'duplicate' : 'admitted',
    code,
    tierName: hit.ticket.tierName,
    guest: hit.order.items.find((i) => i.guest)?.guest || hit.order.name || null,
    comp: hit.order.items.some((i) => i.comp),
    checkedInAt: hit.already || hit.ticket.checkedInAt,
    checkedInBy: hit.already ? (byMap[code] || null) : (staff || null),
    ladiesTicket: hit.ticket.tierId === 'treats',
  });
}));

// Door mistake fix: clears a scan so the ticket can be admitted again.
app.post('/api/admin/checkin/undo', requireDoor, wrap(async (req, res) => {
  const store = await getStore();
  const code = String(req.body?.code || '').trim().toUpperCase();
  const hit = await store.undoCheckIn(code);
  if (!hit) return res.status(404).json({ error: 'No ticket with that code.' });
  await store.kvUpdate(`upgrades:${hit.order.eventSlug}`, (list) => (list || []).filter((u) => u.code !== code));
  res.json({ code, checkedInAt: hit.ticket.checkedInAt });
}));

// Re-checks one order against Stripe and marks it refunded if Stripe says so.
// For refunds made before the webhook existed (Stripe won't resend those).
app.post('/api/admin/orders/sync-refund', requireAdmin, wrap(async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Stripe is not configured.' });
  const store = await getStore();
  const order = await store.getOrder(String(req.body?.order || ''));
  if (!order?.paymentIntent) return res.status(404).json({ error: 'No paid order with that id.' });
  const intent = await stripe.paymentIntents.retrieve(order.paymentIntent, { expand: ['latest_charge'] });
  const refunded = !!intent.latest_charge?.refunded;
  if (refunded && order.status !== 'refunded') await store.updateOrder(order.id, { status: 'refunded' });
  res.json({ order: order.id, stripeRefunded: refunded, status: refunded ? 'refunded' : order.status });
}));

// ---------- Pages (local only; Vercel serves public/ itself and uses vercel.json rewrites) ----------

const pub = path.join(import.meta.dirname, 'public');
// Read once so the bundler ships it with the serverless function.
let notFoundHtml = '<!doctype html><title>Not found</title><p>Page not found. <a href="/">Go home</a></p>';
try { notFoundHtml = fs.readFileSync(path.join(import.meta.dirname, 'public', '404.html'), 'utf8'); } catch { /* keep fallback */ }
// Revalidate on every load (ETag) so edits show up straight away; images and video can cache.
app.use(express.static(pub, {
  extensions: ['html'],
  setHeaders: (res, file) => res.setHeader('Cache-Control', /\.(webp|png|jpg|svg|mp4)$/.test(file) ? 'public, max-age=86400' : 'no-cache'),
}));
app.get('/events/:slug', (req, res, next) => (findEvent(req.params.slug) ? res.sendFile(path.join(pub, 'event.html')) : next()));
app.get('/success', (_req, res) => res.sendFile(path.join(pub, 'success.html')));
app.get('/door', (_req, res) => res.sendFile(path.join(pub, 'door.html')));
app.get('/admin', (_req, res) => res.sendFile(path.join(pub, 'admin.html')));
app.get('/revenue', (_req, res) => res.sendFile(path.join(pub, 'revenue.html')));
app.get('/staff', (_req, res) => res.sendFile(path.join(pub, 'staff.html')));
app.get('/access', (_req, res) => res.sendFile(path.join(pub, 'access.html')));
// A missing page falls through to the 404 page instead of an error.
app.get('/privacy', (_req, res, next) => res.sendFile(path.join(pub, 'privacy.html'), (err) => err && next()));
app.get('/terms', (_req, res, next) => res.sendFile(path.join(pub, 'terms.html'), (err) => err && next()));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((_req, res) => res.status(404).type('html').send(notFoundHtml));

// Errors: log the detail, show the buyer something calm.
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Try again in a moment.' });
});

export default app;
