// Eventbrite sales for events with an `eventbriteId`, so the site can count them
// against capacity (the two shops can't oversell together) and show early birds left.
//
// Works without timers (serverless-friendly): when a page asks for availability and
// the saved numbers are older than 2 minutes, it refreshes them from Eventbrite.
// Needs EVENTBRITE_TOKEN (private token from https://www.eventbrite.com/platform/api-keys).
// Without a token the last saved numbers are used.
import fs from 'node:fs';
import path from 'node:path';
import { getStore } from './store.js';

const FRESH_MS = 2 * 60_000;
const LEGACY = path.join(import.meta.dirname, '..', 'data', 'eventbrite.json');
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const inflight = new Map();

export const eventbriteMode = () =>
  process.env.EVENTBRITE_TOKEN ? `live (refreshes when older than ${FRESH_MS / 60_000} min)` : 'saved numbers only (set EVENTBRITE_TOKEN for live)';

async function pull(event, token) {
  const res = await fetch(`https://www.eventbriteapi.com/v3/events/${event.eventbriteId}/ticket_classes/`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`Eventbrite ${res.status}`);
  const { ticket_classes: classes = [] } = await res.json();
  const tiers = {};
  let total = 0;
  for (const c of classes) {
    const sold = Number(c.quantity_sold) || 0;
    total += sold;
    const tier = event.tiers.find((t) => norm(t.eventbriteName) === norm(c.name));
    if (tier) tiers[tier.id] = (tiers[tier.id] || 0) + sold;
  }
  return { tiers, total, updatedAt: new Date().toISOString(), source: 'live' };
}

export async function eventbriteSales(event) {
  if (!event.eventbriteId) return null;
  if (event.eventbriteFinal) return event.eventbriteFinal; // Eventbrite closed: fixed numbers, no API calls
  const store = await getStore();
  const key = `eventbrite:${event.slug}`;
  let snap = await store.kvGet(key);

  // One-time import of the old local snapshot file.
  if (!snap && store.kind === 'file') {
    try { snap = JSON.parse(fs.readFileSync(LEGACY, 'utf8'))[event.slug] || null; } catch { /* none */ }
  }

  const token = (process.env.EVENTBRITE_TOKEN || '').trim();
  const stale = !snap || Date.now() - Date.parse(snap.updatedAt) > FRESH_MS;
  if (token && stale) {
    if (!inflight.has(key)) {
      inflight.set(key, pull(event, token)
        .then(async (fresh) => { await store.kvSet(key, fresh); return fresh; })
        .catch((err) => { console.warn(`Eventbrite refresh failed for ${event.slug}: ${err.message}`); return null; })
        .finally(() => inflight.delete(key)));
    }
    snap = (await inflight.get(key)) || snap;
  }
  return snap;
}
