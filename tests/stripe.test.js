// Stripe paths with a fake test key: the Stripe calls are stubbed, nothing goes over the network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { keepDataFiles } from './data-files.js';

for (const k of ['DATABASE_URL', 'POSTGRES_URL', 'VERCEL', 'EVENTBRITE_TOKEN', 'BASE_URL']) delete process.env[k];
process.env.STRIPE_SECRET_KEY = 'sk_test_fake_for_tests';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fake_for_tests';
process.env.ADMIN_PASSWORD = 'owner-pass-1';
const restoreData = keepDataFiles();

const { default: app, stripe } = await import('../app.js');
const { events } = await import('../data/events.js');
const { getStore } = await import('../lib/store.js');
const event = events[0];

let server, base;
before(async () => { server = app.listen(0); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); restoreData(); });

async function refundedOrder() {
  const store = await getStore();
  const o = await store.createOrder({
    eventSlug: event.slug, items: [{ tierId: 'tricks', name: 'Tricks', unitPrice: 1500, qty: 1 }], total: 1500,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), name: 'Refunded Buyer', email: 'ge.test.refund@gmail.com', ipHash: 'x' });
  return store.updateOrder(o.id, { status: 'refunded', stripeSessionId: `cs_test_${o.id}` });
}
const paidSession = (order) => ({
  id: order.stripeSessionId, object: 'checkout.session', payment_status: 'paid', payment_intent: 'pi_test_1',
  metadata: { orderId: order.id }, customer_details: { email: order.email },
});

test('a late checkout.session.completed webhook does not bring a refunded order back', async () => {
  const order = await refundedOrder();
  const payload = JSON.stringify({ id: 'evt_test_1', object: 'event', type: 'checkout.session.completed', data: { object: paidSession(order) } });
  const res = await fetch(`${base}/api/stripe/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET }) },
    body: payload,
  });
  assert.equal(res.status, 200);
  assert.equal((await (await getStore()).getOrder(order.id)).status, 'refunded');
});

test('the success link (session_id) answers 410 for a refunded order and leaves it refunded', async () => {
  const order = await refundedOrder();
  const realRetrieve = stripe.checkout.sessions.retrieve;
  stripe.checkout.sessions.retrieve = async () => paidSession(order);
  try {
    const res = await fetch(`${base}/api/orders/confirm?session_id=${order.stripeSessionId}`);
    assert.equal(res.status, 410);
  } finally { stripe.checkout.sessions.retrieve = realRetrieve; }
  assert.equal((await (await getStore()).getOrder(order.id)).status, 'refunded');
});
