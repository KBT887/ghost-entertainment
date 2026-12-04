// Local server. On Vercel the same app runs from api/index.js instead.
import app, { paymentMode, ADMIN_PASSWORD, STRIPE_KEY, salesOpen } from './app.js';
import { getStore } from './lib/store.js';
import { eventbriteMode } from './lib/eventbrite.js';

const PORT = Number(process.env.PORT) || 3000;
const BASE = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

if (/^(sk|rk)_live_/.test(STRIPE_KEY)) {
  console.warn('\n  ⚠  Live Stripe key detected. Real cards will be charged.\n');
}

const store = await getStore();
app.listen(PORT, () => {
  console.log(`\n  👻 Ghost Entertainment running at ${BASE}`);
  console.log(`  Payments: ${paymentMode}${salesOpen ? '' : ' (checkout closed: sending buyers to Eventbrite)'}`);
  console.log(`  Orders stored in: ${store.kind === 'postgres' ? 'Postgres (DATABASE_URL)' : 'data/orders.json'}`);
  console.log(`  Door app: ${ADMIN_PASSWORD ? `${BASE}/door` : 'disabled (set ADMIN_PASSWORD)'}`);
  console.log(`  Eventbrite sales: ${eventbriteMode()}\n`);
});
