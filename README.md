# Ghost Entertainment website

Minimal dark site with Stripe ticketing, QR tickets and a door check-in app.

## Run it

```bash
cd site
npm install
npm start
```

Open http://localhost:3000.

With no Stripe key the site runs in **demo mode**: checkout skips payment and nothing is charged.

## Turn on Stripe (test mode first)

1. In the Stripe dashboard, switch on **Test mode** and copy the **Secret key** (`sk_test_…`) from Developers → API keys.
2. Open `site/.env` and paste it after `STRIPE_SECRET_KEY=`.
3. Restart the server. The console should say `Payments: Stripe TEST mode`.
4. Pay with Stripe's test card `4242 4242 4242 4242`, any future expiry date and any 3-digit CVC.

Only switch to a live key (`sk_live_…`) once the site is on a real domain with HTTPS. Then set `BASE_URL` in `.env` to that domain.

Webhooks are optional on localhost. The confirmation page checks Stripe directly, so tickets appear without them. Once the site is deployed, add a webhook for `checkout.session.completed` and `checkout.session.expired` pointing at `/api/stripe/webhook`, and put its signing secret in `STRIPE_WEBHOOK_SECRET`.

## Home page hero (scroll-scrubbed video)

The top of the home page is a tall scroll track (450vh desktop, 420vh phones) with a sticky full-screen video. Scrolling moves the video from its first frame to its last; it never autoplays, loops or plays sound.

| Scroll | Video | On screen |
|---|---|---|
| 0–36% | the pour | video + nav only |
| 36–60% | close-up inside the glass | "LIGHTS LOW. VOLUME UP." |
| 64–100% | hands, then the clink | "RAISE ONE · WITH US." either side of the glasses |
| 79%+ | holds on the clink | bottom links bar |

- Timing lives in `public/index.html` (`data-fade-in` / `data-fade-out` on each block). The logic is `public/js/scrub.js`.
- Phones load the 720p file (2 MB); desktops load 1080p (6 MB). The whole clip downloads once so scrubbing is smooth.
- People with "reduce motion" turned on get a single still of the clink with the final line.
- New video? Replace `../website_media/source/pour_toast_source.mp4` and run `npm run media` (needs ffmpeg; set `FFMPEG` if it isn't on your PATH).

## Build check

`npm run build` checks that all JavaScript parses, every local link and asset in the HTML exists, and the hero media is present.

## Hosting on Vercel

- `api/index.js` runs the same Express app (`app.js`) as a Vercel function; `public/` is served by Vercel's CDN; `vercel.json` maps `/events/:slug`, `/success` and `/door` to their pages.
- Orders go in **Postgres** when `DATABASE_URL` (or `POSTGRES_URL`) is set. Tables are created automatically on first request. Without it, orders go in `data/orders.json` (local only; Vercel can't keep files).
- Eventbrite numbers refresh on demand (when older than 2 minutes), so no background timer is needed.
- Set in Vercel → Project → Settings → Environment Variables: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `ADMIN_PASSWORD`, `EVENTBRITE_TOKEN`, and `DATABASE_URL` (added for you when you connect a Neon database). Optional: `BASE_URL=https://your-domain`.
- Stripe webhook: `https://your-domain/api/stripe/webhook`, events `checkout.session.completed` and `checkout.session.expired`.
- Project root directory on Vercel: `site`.

## Pages

| Page | What it is |
|---|---|
| `/` | Home: next event, countdown, past nights |
| `/events/tricks-or-treats` | Event page with ticket picker and checkout |
| `/success` | Confirmation with one QR ticket per person, calendar file, print |
| `/door` | Staff check-in: scan QR with the phone camera (Chrome/Android) or type the code. Password is `ADMIN_PASSWORD` in `.env` |

## Editing events and prices

Everything lives in `data/events.js`: names, dates, prices (in cents), quantities, sales windows, policies and FAQ. Restart the server after editing.

Prices are only ever read on the server, so nobody can change what they pay from their browser. Unpaid checkouts hold their tickets for 30 minutes so the last early-bird ticket can't be sold twice.

## Orders

Paid orders are stored in `data/orders.json`. That's fine for one machine. Use a real database before running the site on a host with more than one server.

## Eventbrite sales

Events with an `eventbriteId` in `data/events.js` pull their sales from Eventbrite. The site shows the combined number sold, and Eventbrite sales count against capacity and the early-bird cap, so the two shops can't oversell together.

- **Live:** put a private token from https://www.eventbrite.com/platform/api-keys in `EVENTBRITE_TOKEN` in `.env` and restart. The server refreshes every 2 minutes.
- **Without a token:** the site uses the last saved numbers in `data/eventbrite.json`.

Each tier's `eventbriteName` must match the ticket name on Eventbrite exactly (case and punctuation are ignored).

Eventbrite buyers get Eventbrite tickets, so scan those with the Eventbrite Organizer app at the door. The `/door` app scans tickets bought on this site.
