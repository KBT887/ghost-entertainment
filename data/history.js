// Server-only numbers for the Revenue page (never sent to the public site).
// The real lists live in data/private.js, which is kept out of the git repo but deployed with the site.
// Without it (a fresh clone) the Revenue page simply shows no repeat customers and no past parties.
let p = {};
try { p = await import('./private.js'); } catch { /* no private file: empty lists */ }
export const PAST_BUYERS = p.PAST_BUYERS || new Set();
export const HISTORY = p.HISTORY || [];
