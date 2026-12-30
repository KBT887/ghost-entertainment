// End to end against the real Express app on the file backend (demo mode, no Stripe, no database).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { keepDataFiles } from './data-files.js';

for (const k of ['DATABASE_URL', 'POSTGRES_URL', 'STRIPE_SECRET_KEY', 'VERCEL', 'EVENTBRITE_TOKEN', 'BASE_URL']) delete process.env[k];
process.env.ADMIN_PASSWORD = 'owner-pass-1';
const restoreData = keepDataFiles();

const { default: app } = await import('../app.js');
const { events } = await import('../data/events.js');
const { getStore } = await import('../lib/store.js');

// The sample event is over and sold out: reopen it in memory only.
const event = events[0];
event.endsAt = new Date(Date.now() + 30 * 86400_000).toISOString();
event.capacity = 100_000;
const tricks = event.tiers.find((t) => t.id === 'tricks');
Object.assign(tricks, { soldOut: false, soldOutAt: null, salesStart: null, salesEnd: null, quantity: 100_000 });

let server, base;
before(async () => { server = app.listen(0); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); restoreData(); });

let ipN = 0;
const newIp = () => `203.0.113.${++ipN}`;
async function call(path, { ip = '198.51.100.1', token, body, staff } = {}) {
  const headers = { 'content-type': 'application/json', 'x-real-ip': ip };
  if (token) headers['x-admin-key'] = token;
  if (staff) headers['x-door-staff'] = staff;
  const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
}
const login = (password, ip = newIp()) => call('/api/admin/login', { ip, body: { password } });
const checkout = (ip, email, qty = 1, extra = {}) => call('/api/checkout', { ip, body: {
  eventSlug: event.slug, name: 'Test Buyer', email, items: [{ tierId: 'tricks', qty }], termsAccepted: true, ...extra } });

test('public event shows the venue capacity but still no sales numbers', async () => {
  const { data } = await call(`/api/events/${event.slug}`);
  assert.equal(data.capacity, event.capacity);
  for (const t of data.tiers) { assert.equal(t.quantity, null); assert.equal(t.left, null); assert.equal(t.overBy, undefined); }
  assert.equal(data.manualSales, undefined);
});

test('counter: hit counts within a window and starts over after it', async () => {
  const store = await getStore();
  assert.equal((await store.hit('t:w', 60)).n, 1);
  assert.equal((await store.hit('t:w', 60)).n, 2);
  assert.equal((await store.peek('t:w')).n, 2);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await store.peek('t:w')).n, 0);
  const again = await store.hit('t:w', 60);
  assert.equal(again.n, 1);
  assert.ok(again.resetAt > Date.now());
});

test('login gives a token; admin routes take the token only, never the raw password', async () => {
  const r = await login('owner-pass-1');
  assert.equal(r.status, 200);
  assert.equal(r.data.role, 'owner');
  assert.ok(Date.parse(r.data.expiresAt) > Date.now() + 6.9 * 86400_000);
  assert.equal((await call('/api/admin/whoami', { token: r.data.token })).data.role, 'owner');
  assert.equal((await call('/api/admin/whoami', { token: 'owner-pass-1' })).status, 401);
  const forged = r.data.token.replace(/\.(\d+)\./, (_, exp) => `.${Number(exp) + 1}.`);
  assert.equal((await call('/api/admin/whoami', { token: forged })).status, 401);
  assert.equal((await login('nope')).status, 401);
});

test('a token stops working when it expires', async () => {
  const { token } = (await login('owner-pass-1')).data;
  const realNow = Date.now;
  Date.now = () => realNow() + 7 * 86400_000 + 60_000;
  try { assert.equal((await call('/api/admin/whoami', { token })).status, 401); } finally { Date.now = realNow; }
  assert.equal((await call('/api/admin/whoami', { token })).status, 200);
});

test('door tokens: door role, 403 on owner routes, void when the door password changes or is removed', async () => {
  const owner = (await login('owner-pass-1')).data.token;
  assert.equal((await call('/api/admin/doorpass', { token: owner, body: { password: 'door-pass-1' } })).status, 200);
  const door = (await login('door-pass-1')).data;
  assert.equal(door.role, 'door');
  assert.equal((await call('/api/admin/whoami', { token: door.token })).data.role, 'door');
  assert.equal((await call('/api/admin/insights', { token: door.token })).status, 403);

  await call('/api/admin/doorpass', { token: owner, body: { password: 'door-pass-2' } });
  assert.equal((await call('/api/admin/whoami', { token: door.token })).status, 401);
  const door2 = (await login('door-pass-2')).data.token;
  assert.equal((await call('/api/admin/whoami', { token: door2 })).status, 200);

  await call('/api/admin/doorpass', { token: owner, body: { remove: true } });
  assert.equal((await call('/api/admin/whoami', { token: door2 })).status, 401);
  assert.equal((await call('/api/admin/whoami', { token: owner })).status, 200);
});

test('a token from one ADMIN_PASSWORD fails on an instance with another, and works on one with the same', async () => {
  const { token } = (await login('owner-pass-1')).data;
  const whoamiOn = async (password) => {
    const free = net.createServer().listen(0);
    await once(free, 'listening');
    const { port } = free.address();
    free.close();
    const child = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, ADMIN_PASSWORD: password, PORT: String(port) } });
    try {
      let out = '';
      for await (const chunk of child.stdout) { out += chunk; if (out.includes('Door app')) break; }
      const res = await fetch(`http://127.0.0.1:${port}/api/admin/whoami`, { headers: { 'x-admin-key': token } });
      return res.status;
    } finally { child.kill(); }
  };
  assert.equal(await whoamiOn('owner-pass-1'), 200);
  assert.equal(await whoamiOn('owner-pass-CHANGED'), 401);
});

test('login lockout: 10 failures per address, then 429 without checking the password; a token keeps working', async () => {
  const ip = newIp();
  const { token } = (await login('owner-pass-1', ip)).data;
  for (let i = 0; i < 10; i++) assert.equal((await login('wrong', ip)).status, 401);
  const locked = await login('owner-pass-1', ip);
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  assert.match(locked.data.error, /Try again in 15 minutes/);
  assert.equal((await call('/api/admin/whoami', { ip, token })).status, 200);
  assert.equal((await call('/api/admin/walkin', { ip, token, body: { eventSlug: event.slug, delta: 0 } })).status, 200);
  assert.equal((await login('owner-pass-1')).status, 200); // other addresses are not locked
});

test('successful logins never count toward the lockout', async () => {
  const ip = newIp();
  for (let i = 0; i < 12; i++) assert.equal((await login('owner-pass-1', ip)).status, 200);
  for (let i = 0; i < 9; i++) await login('wrong', ip);
  assert.equal((await login('owner-pass-1', ip)).status, 200);
});

test('20 walk-ins from different phones at once all count', async () => {
  const { token } = (await login('owner-pass-1')).data;
  const store = await getStore();
  await store.kvSet(`walkins:${event.slug}`, 0);
  await store.kvSet(`walkinlog:${event.slug}`, []);
  const rs = await Promise.all(Array.from({ length: 20 }, () => call('/api/admin/walkin', { token, body: { eventSlug: event.slug, delta: 1 } })));
  assert.ok(rs.every((r) => r.status === 200));
  assert.equal(await store.kvGet(`walkins:${event.slug}`), 20);
  assert.equal((await store.kvGet(`walkinlog:${event.slug}`)).length, 20);
});

test('check-in: a ticket only admits at its own event, and undo still works', async () => {
  const { token } = (await login('owner-pass-1')).data;
  const r = await checkout(newIp(), 'ge.test.door@gmail.com');
  const store = await getStore();
  const { code } = (await store.getOrder(new URL(r.data.url, base).searchParams.get('order'))).tickets[0];
  const otherNight = { ...event, slug: 'test-other-night', name: 'Other Night' };
  events.push(otherNight);
  try {
    const scan = (eventSlug) => call('/api/admin/checkin', { token, body: { code, eventSlug } });
    const wrong = await scan(otherNight.slug);
    assert.equal(wrong.status, 409);
    assert.equal(wrong.data.result, 'wrong-event');
    assert.match(wrong.data.error, new RegExp(`for ${event.name}, not Other Night`));
    assert.equal((await scan(undefined)).status, 400);
    assert.equal((await store.findTicket(code)).ticket.checkedInAt, null); // refused scans admit nobody
    assert.equal((await scan(event.slug)).data.result, 'admitted');
    assert.equal((await call('/api/admin/checkin/undo', { token, body: { code } })).status, 200);
    assert.equal((await scan(event.slug)).data.result, 'admitted');
  } finally { events.splice(events.indexOf(otherNight), 1); }
});

test('checkout: 30 attempts per address per 10 minutes, then 429', async () => {
  const ip = newIp();
  for (let i = 0; i < 30; i++) assert.equal((await call('/api/checkout', { ip, body: { eventSlug: 'no-such-event' } })).status, 404);
  const r = await call('/api/checkout', { ip, body: { eventSlug: 'no-such-event' } });
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) > 0);
});

test('checkout works and saves a hashed address, never the raw one', async () => {
  const ip = newIp();
  const r = await checkout(ip, 'ge.test.buyer@gmail.com');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const order = await (await getStore()).getOrder(new URL(r.data.url, base).searchParams.get('order'));
  assert.equal(order.status, 'paid'); // demo mode
  assert.match(order.ipHash, /^[\w-]{22}$/);
  assert.ok(!JSON.stringify(order).includes(ip));
  assert.equal((await call(`/api/orders/confirm?order=${order.id}&t=${order.accessToken}`)).status, 200);
  assert.equal((await call(`/api/orders/confirm?order=${order.id}&t=${'x'.repeat(order.accessToken.length)}`)).status, 404);
});

// Demo checkouts are paid at once, so unpaid holds are made directly in the store.
async function addressHash(ip) {
  const r = await checkout(ip, 'ge.test.probe@gmail.com');
  return (await (await getStore()).getOrder(new URL(r.data.url, base).searchParams.get('order'))).ipHash;
}
const hold = async (ipHash, email, qty) => (await getStore()).createOrder({
  eventSlug: event.slug, items: [{ tierId: 'tricks', name: 'Tricks', unitPrice: 1500, qty }], total: 1500 * qty,
  expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), name: 'Holder', email, ipHash });

test('checkout: at most 30 unpaid tickets held from one address', async () => {
  const ip = newIp();
  const h = await addressHash(ip);
  await hold(h, 'ge.holder.one@gmail.com', 10);
  await hold(h, 'ge.holder.two@gmail.com', 10);
  await hold(h, 'ge.holder.three@gmail.com', 9);
  assert.equal((await checkout(ip, 'ge.test.fourth@gmail.com', 1)).status, 200); // 29 + 1 = 30 is allowed
  const r = await checkout(ip, 'ge.test.fifth@gmail.com', 2);
  assert.equal(r.status, 429);
  assert.match(r.data.error, /mobile data/);
  assert.equal((await checkout(newIp(), 'ge.test.fifth@gmail.com', 2)).status, 200); // another address is fine
});

test('checkout: only the browser holding the access token can release its older unpaid order', async () => {
  const ip = newIp();
  const old = await hold(await addressHash(ip), 'ge.test.again@gmail.com', 3);
  const other = await hold('someone-else', 'ge.test.other@gmail.com', 1);
  const store = await getStore();
  // Someone who only knows the email (or guesses a token) cannot cancel it.
  assert.equal((await checkout(newIp(), 'GE.Test.Again@gmail.com')).status, 200);
  assert.equal((await checkout(newIp(), 'ge.test.again@gmail.com', 1, { hold: { order: old.id, t: 'x'.repeat(old.accessToken.length) } })).status, 200);
  assert.equal((await store.getOrder(old.id)).status, 'pending');
  // The buyer's own browser sends the token back and releases it.
  assert.equal((await checkout(ip, 'ge.test.again@gmail.com', 1, { hold: { order: old.id, t: old.accessToken } })).status, 200);
  assert.equal((await store.getOrder(old.id)).status, 'canceled');
  assert.equal((await store.getOrder(other.id)).status, 'pending');
});

test('promo guessing: 10 wrong codes per address, then 429 (also inside checkout); right codes never count', async () => {
  const store = await getStore();
  await store.kvSet(`promos:${event.slug}`, [{ code: 'REALCODE', kind: 'percent', value: 10, tiers: null, maxUses: null, expiresAt: null, active: true }]);
  const promo = (ip, code) => call('/api/promo', { ip, body: { eventSlug: event.slug, code } });

  const good = newIp();
  for (let i = 0; i < 15; i++) assert.equal((await promo(good, 'REALCODE')).status, 200);
  assert.equal((await promo(good, 'WRONG1')).status, 404);

  const bad = newIp();
  for (let i = 0; i < 9; i++) assert.equal((await promo(bad, `GUESS${i}`)).status, 404);
  const tenth = await checkout(bad, 'ge.test.promo@gmail.com', 1, { promo: 'GUESS9' });
  assert.equal(tenth.status, 409);
  const locked = await promo(bad, 'REALCODE');
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  const inCheckout = await checkout(bad, 'ge.test.promo@gmail.com', 1, { promo: 'REALCODE' });
  assert.equal(inCheckout.status, 429);
  assert.equal(inCheckout.data.promo, true);
});

test('a burst of parallel guesses gets no more than 10 tries', async () => {
  const ip = newIp();
  const rs = await Promise.all(Array.from({ length: 30 }, () => login('wrong', ip)));
  assert.equal(rs.filter((r) => r.status === 401).length, 10);
  assert.equal(rs.filter((r) => r.status === 429).length, 20);
});

test('checkout needs the buyer to agree to the terms, and both pages load', async () => {
  for (const termsAccepted of [undefined, false, 'true']) {
    const r = await checkout(newIp(), 'ge.test.terms@gmail.com', 1, { termsAccepted });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Terms/);
  }
  // Agreeing gets past the terms check, on to whether the ticket is on sale.
  assert.doesNotMatch((await checkout(newIp(), 'ge.test.terms@gmail.com')).data.error || '', /Terms/);
  for (const p of ['/terms', '/privacy']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Last updated/);
  }
});
