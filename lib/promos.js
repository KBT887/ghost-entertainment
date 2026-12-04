// Promo codes. Kept per event in the kv table (`promos:<slug>`), managed from /admin.
// A code takes a percent or a fixed amount off each eligible ticket (never the service fee),
// optionally only for some ticket types, a limited number of tickets, or until a date.
import { getStore } from './store.js';

export const normCode = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
export const validCodeShape = (c) => /^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(c);

const key = (event) => `promos:${event.slug}`;

export async function listPromos(event) {
  const store = await getStore();
  return (await store.kvGet(key(event))) || [];
}

export async function savePromos(event, promos) {
  const store = await getStore();
  await store.kvSet(key(event), promos);
}

export async function promoUses(event) {
  const store = await getStore();
  return store.promoUses(event.slug);
}

/** Cents off one ticket of `price` (never more than the ticket costs). */
export function discountFor(rule, tierId, price) {
  if (!rule || (rule.tiers?.length && !rule.tiers.includes(tierId))) return 0;
  const off = rule.kind === 'percent' ? Math.round((price * rule.value) / 100) : rule.value;
  return Math.max(0, Math.min(price, off));
}

const money = (c) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;

/** "20% off" / "$5 off Tricks tickets" */
export function promoLabel(rule, event) {
  const amount = rule.kind === 'percent' ? (rule.value >= 100 ? 'Free' : `${rule.value}% off`) : `${money(rule.value)} off`;
  const names = (rule.tiers || []).map((id) => event.tiers.find((t) => t.id === id)?.name).filter(Boolean);
  return names.length ? `${amount} ${names.join(' and ')} ticket${names.length > 1 || rule.kind !== 'percent' ? 's' : ''}` : amount;
}

/**
 * Look a code up for a buyer. Returns { rule, remaining } or throws an Error with a
 * buyer-friendly message (and .status) when it can't be used.
 */
export async function findPromo(event, rawCode, now = Date.now()) {
  const code = normCode(rawCode);
  const fail = (msg, status = 404) => Object.assign(new Error(msg), { status });
  if (!code) throw fail('Enter a promo code.', 400);
  const rule = (await listPromos(event)).find((p) => p.code === code);
  if (!rule || !rule.active) throw fail(`${code} isn't a valid code.`);
  if (rule.expiresAt && Date.parse(rule.expiresAt) <= now) throw fail(`${code} has expired.`, 410);
  let remaining = null;
  if (rule.maxUses != null) {
    const used = (await promoUses(event))[code] || 0;
    remaining = Math.max(0, rule.maxUses - used);
    if (!remaining) throw fail(`${code} has been used up.`, 410);
  }
  return { rule, remaining };
}

/** Public view of a code for the ticket page (no usage numbers beyond what's left). */
export const publicPromo = (rule, remaining, event) => ({
  code: rule.code, kind: rule.kind, value: rule.value, tiers: rule.tiers || null,
  label: promoLabel(rule, event), remaining,
});
