# How this site works

This is the real website of Ghost Entertainment, an events brand in Windsor, Ontario. It sells tickets through Stripe, gives each buyer a QR code per ticket, and has a door app that staff use to scan those codes. I made the repo public so you can learn from it and build your own.

The front end is plain HTML, CSS and JavaScript, with no framework and no bundler.

![The home page: the Ghost Entertainment masthead over an event photo, with a link to tickets](img/home.jpg)

**Stack.** Node 20 or newer, Express 4, Stripe, `qrcode` and `pg` (`package.json`), hosted on Vercel with Postgres.

## File map

| Path | What it does |
|---|---|
| `app.js` | The whole server: public API, Stripe checkout and webhook, door and owner API, static pages for local use |
| `server.js` | Starts `app.js` on your machine and prints which modes are on |
| `api/index.js` | One line that re-exports `app.js` so Vercel runs it as a function |
| `vercel.json` | Rewrites, headers and the function time limit for Vercel |
| `data/events.js` | The events, ticket tiers, prices, capacity, policies and FAQ |
| `data/history.js` | Loads optional private data for the revenue page (`data/private.js`, which is git-ignored) |
| `lib/store.js` | Orders, tickets and a key-value table, with a Postgres backend and a JSON file backend |
| `lib/promos.js` | Promo code rules and lookups |
| `lib/eventbrite.js` | Pulls ticket sales from Eventbrite and caches them |
| `lib/square.js` | Reads Square payments for the revenue page |
| `lib/email-check.js` | Rejects throwaway and mistyped email domains before checkout |
| `public/event.html`, `public/js/event.js` | Event page, ticket picker, promo box |
| `public/success.html`, `public/js/success.js` | Confirmation page with the QR tickets |
| `public/door.html`, `public/js/door.js`, `public/js/qr-scan.js` | Door check-in app and camera scanner |
| `public/admin.html`, `public/revenue.html`, `public/access.html` | Owner pages |
| `public/app/`, `public/sw.js` | Installable staff app and its service worker |
| `scripts/build.mjs` | `npm run build`: syntax check and link check |
| `tests/` | `npm test`: end-to-end tests on the local file store |

## Buying a ticket, end to end

The buyer picks tickets on the event page and types a name and email. `public/js/event.js`, function `checkout()`, sends only tier ids, quantities, the buyer details and an optional promo code to `POST /api/checkout`.

![The event page: event details on the left, and on the right the ticket picker with two Tricks tickets selected](img/event-page.jpg)

The server (`app.js`, route `POST /api/checkout`) then does these steps:

1. Checks the event exists and has not ended.
2. Validates the name and email, fixes common typos such as `gmial.com`, and looks up the domain's MX record, the DNS entry that says where a domain receives mail (`buyerDetails()`, `lib/email-check.js`, `emailProblem()`).
3. Checks every requested tier is on sale and in stock (`availability()`).
4. Applies the promo code, if any, and adds a flat service fee per ticket (`serviceFee()`). The event page shows every price with that fee already in it, and the total lists the tickets and the fee on separate lines, as Canadian all-in pricing rules expect.
5. Creates a `pending` order (`store.createOrder()`).
6. Creates a Stripe Checkout Session, which is the payment page that Stripe hosts, and returns its URL. The browser then goes there.

The order then becomes `paid` by one of two routes. Both call `markPaid()` in `app.js`.

The first route is the webhook. A webhook is a web request that Stripe sends to your server when something happens. `POST /api/stripe/webhook` checks Stripe's signature with `stripe.webhooks.constructEvent()`, then calls `markPaid()` on `checkout.session.completed`. It sits before `express.json()` because the signature check needs the raw request body.

The second route is the confirmation page. Stripe sends the buyer back to `/success?session_id=...`. `public/js/success.js` calls `GET /api/orders/confirm`, and the server asks Stripe directly whether the session is paid, then calls `markPaid()`.

Both routes exist for a reason. The webhook still works if the buyer closes the tab, but it can arrive late and needs a public URL. The confirmation page gives instant tickets and works with no webhook set up. `success.js` retries up to six times while Stripe catches up.

Issuing tickets twice is avoided in three places:

- `markPaid()` only changes the status when it is not already `paid`, and only issues tickets when the order has none.
- Ticket codes come from the order id and ticket number, so the same order always produces the same codes (`lib/store.js`, `ticketCode()`). That function uses HMAC, a keyed hash, with `TICKET_SECRET`. The format is `GE-XXXX-XXXX`, and the alphabet leaves out `0`, `O`, `1` and `I` so staff can type codes by hand.
- The Postgres backend inserts tickets with `on conflict do nothing` (`lib/store.js`, `pgStore().updateOrder()`).

The confirmation page draws each QR image on the server. `orderView()` in `app.js` calls `QRCode.toDataURL()` on the ticket code, so the QR holds only that code. Buyers can return later with `/success?order=...&t=...`, where `t` is a random access token checked with `crypto.timingSafeEqual`. The link goes in the Stripe payment description so it reaches the receipt (`ticketsLink()`).

![The confirmation page in demo mode: the order summary and an orange ticket with its QR code and ticket code](img/success.jpg)

```mermaid
sequenceDiagram
  Browser->>Server: POST /api/checkout (tiers, qty, name, email)
  Server->>Store: create pending order, holds tickets
  Server->>Stripe: create Checkout Session
  Server-->>Browser: Stripe URL
  Browser->>Stripe: pays
  Stripe-->>Server: webhook checkout.session.completed
  Server->>Store: markPaid(), issue ticket codes
  Stripe-->>Browser: redirect to /success?session_id=...
  Browser->>Server: GET /api/orders/confirm
  Server->>Stripe: is this session paid?
  Server->>Store: markPaid() again, changes nothing
  Server-->>Browser: tickets with QR images
```

On a full refund, the `charge.refunded` webhook marks the order `refunded`, and the door app rejects its tickets (`app.js`, `POST /api/admin/checkin`). A refund is final: `markPaid()` leaves a refunded order alone, so a late `checkout.session.completed` webhook or an old `/success?session_id=...` link cannot turn it back into `paid`, and the confirmation page answers 410.

## Demo mode

With no `STRIPE_SECRET_KEY` and no `VERCEL` variable, the server runs in demo mode (`app.js`, `demoMode`). Checkout skips Stripe, the service fee is zero, and the order is marked paid straight away with `demo: true`. The confirmation page says "Demo order · nothing charged" (`public/js/success.js`). Demo mode never runs on Vercel. There, a missing Stripe key or a missing database makes `salesOpen` false, and checkout answers 503 with an Eventbrite link.

## How overselling is prevented

A pending order holds its tickets until it expires. `holding()` in `lib/store.js` counts an order when it is `paid`, or `pending` with a future `expiresAt`.

`availability()` in `app.js` adds Eventbrite sales, manual sales listed in `data/events.js` and the store's holds, then compares them with each tier's `quantity` and the event's `capacity`.

The hold lasts 30 minutes (`HOLD_MINUTES`). Backing out of Stripe calls `POST /api/checkout/cancel`, which frees the tickets. If the buyer walks away, Stripe sends `checkout.session.expired` and the order becomes `expired`. Starting a new checkout releases the browser's previous hold: `public/js/event.js` keeps the last order id and access token in `localStorage` (`ge-hold:<slug>`) and sends them back, and the server cancels that order only when the token matches (`tokenMatches()`). Knowing a buyer's email is not enough.

After creating the order, `POST /api/checkout` calls `availability()` a second time. If the numbers went over, the new order is set to `failed` and the buyer gets a "just sold out" message. This re-check is not a database lock. Two buyers who race for the last ticket can both be turned away.

## Why prices live on the server

The browser never sends a price. It sends a tier id and a quantity (`public/js/event.js`, `checkout()`). The server reads the price from `data/events.js` (`app.js`, route `POST /api/checkout`, `items.push(...)`) and builds Stripe's `price_data` itself. The event page totals are only a preview.

## Promo codes

Owners create codes on the admin page. Each code is a rule stored in the key-value table under `promos:<slug>` (`lib/promos.js`). A rule has a percent or fixed amount, optional tiers, an optional use limit and an optional end date.

- `POST /api/promo` previews a code for the event page (`findPromo()`).
- `POST /api/checkout` looks the code up again and applies `discountFor()` to each eligible ticket. The service fee is never discounted.
- Use counts include paid orders and unexpired pending ones (`promoUses()`), and the use limit is checked again after the hold is created.
- A code that makes the order free skips Stripe (`POST /api/checkout`, `total === 0`).
- `?code=...` on an event link applies a code (`public/js/admin.js`, `shareLink()`).
- A used code cannot be deleted, only paused (`POST /api/admin/promos/delete`).

## The door app

The door page asks for a password and a staff name. There are two passwords (`app.js`, `roleFor()`):

- **Owner:** the `ADMIN_PASSWORD` environment variable. It opens everything.
- **Door:** a second password the owner sets on the access page. It is stored as a salted scrypt hash in the key-value table under `doorpass` (`POST /api/admin/doorpass`). Changing it signs out every phone using the old one.

Signing in goes through `POST /api/admin/login`, which trades the password for a signed token that lasts seven days. The pages keep the token, never the password, and every other admin route accepts only the token in the `x-admin-key` header. The token's signing key is derived from `ADMIN_PASSWORD` and, for door tokens, from the door password's hash, so changing either password ends those sign-ins on every server. Ten wrong passwords from one network address lock that address out of the sign-in route for 15 minutes, while phones that are already signed in keep working.

`requireAdmin` guards owner routes. `requireDoor` accepts either role. Door staff can check in, undo, add walk-ins, look up buyers and take Square payments. They see counts but no revenue, because `GET /api/admin/summary` deletes the money fields for the door role. Staff names travel in an `x-door-staff` header and are saved with each scan.

![The door app on a phone: a count of people inside, a Scan tickets button and walk-in buttons](img/door-app.jpg)

**Scanning.** `public/js/qr-scan.js` uses the browser's `BarcodeDetector` when it reads QR codes, and falls back to the jsQR library otherwise. `door.js` ignores the same code for four seconds and runs one check at a time. Staff can also type a code, or look a buyer up by email (`GET /api/admin/lookup`).

**Check-in.** `door.js` sends the code with the slug of the night it is scanning. A ticket bought for another event gets 409 and a "Wrong night" screen that names its event; a request without a known slug gets 400. Otherwise `POST /api/admin/checkin` calls `store.checkIn()`. In Postgres this is one `update ... where checked_in_at is null`, so two phones cannot both admit one ticket.

![The door app after a valid ticket: a green screen with the word Admit, the guest's name and the ticket code](img/door-admit.jpg)

**Repeat scans.** The server answers `duplicate` with the first scan time and who scanned. The screen shows "Already in", plays an alarm tone and vibrates (`door.js`, `check()`, `alarm()`).

**Undo.** `POST /api/admin/checkin/undo` clears the scan and removes any upgrade record for that ticket.

**Walk-ins.** `POST /api/admin/walkin` adds or subtracts one from a counter, for guests without a QR.

**The Treats tier.** A Treats ticket is a ladies' ticket. The server will not admit it on the scan alone. It answers `verify`, and staff pick "Lady: admit", "Guy: collect" the price gap (`upgradeFee()`), or "Don't admit". The tier ids `treats`, `tricks` and `last-call` are written into `app.js`.

**Square.** For door sales, `door.js` registers the sale (`POST /api/admin/doorsale/start`) and gets a random id. It then opens the Square Point of Sale app with the amount, using an Android intent or the iOS URL scheme. Square returns the staff member to `/door`, and the page reports the result to `POST /api/doorsale/return`. That route takes no password because the unguessable id is the proof, and `recordDoorSale()` counts each id once.

```mermaid
sequenceDiagram
  Phone->>Server: POST /api/admin/checkin (code, eventSlug, x-admin-key)
  Server->>Server: roleFor(): owner or door
  Server->>Store: findTicket(code)
  Store-->>Server: ticket and order
  Server-->>Phone: another event? 409 wrong night
  Server-->>Phone: refunded? 410 invalid
  Server-->>Phone: Treats ticket? verify
  Phone->>Server: same call with ladies=lady
  Server->>Store: checkIn(code)
  Store-->>Server: first scan, or the earlier time
  Server-->>Phone: admitted, or duplicate with time and staff name
```

## Eventbrite numbers

The same night can also sell on Eventbrite. An event with an `eventbriteId` in `data/events.js` gets its sales pulled by `lib/eventbrite.js`. Each tier's `eventbriteName` is matched to Eventbrite's ticket class name, ignoring case and punctuation. The server refreshes when its saved copy is more than two minutes old, so no timer is needed on a serverless host. The numbers count against tier limits and capacity in `availability()`.

Once Eventbrite closes, `eventbriteFinal` in `data/events.js` freezes the numbers. Eventbrite buyers hold Eventbrite tickets, so the door app cannot scan them. Staff admit them by name and count them as walk-ins.

## Storage

`getStore()` in `lib/store.js` picks one of two backends with the same methods. With `DATABASE_URL` (or `POSTGRES_URL`) set, it uses Postgres and creates the `orders`, `tickets`, `kv` and `rl` (rate-limit counters) tables on first use. Without it, it writes `data/orders.json` and `data/kv.json`, saving through a temporary file and a rename. The key-value table holds everything else: promo rules, door counters, the door password hash and cached Stripe and Square figures. Door counters change through `kvUpdate()`, which locks the row, so two phones adding walk-ins at the same moment both count.

## The owner pages

- **Admin** (`public/js/admin.js`): create, pause and share promo codes.
- **Access** (`public/js/access.js`): set or remove the door password.
- **Revenue** (`public/revenue.html`, `public/js/revenue.js`, `public/js/insights.js`): calls `GET /api/admin/insights` for sales per day, the door night in 15-minute slots, buyers, promo results, and money from the site, Stripe and Square. Stripe figures are cached for ten minutes. The owner types in costs and door cash, and can download a buyer CSV.

## Hosting on Vercel

Vercel serves everything in `public/` from its CDN (`vercel.json`: `outputDirectory`). Any request to `/api/...` is rewritten to the `api` function, whose only content is `export { default } from '../app.js'`, so the same Express app runs there. Clean URLs such as `/events/:slug` and `/door` are rewrites to the matching HTML files. The function has a 15-second limit. Locally, `app.js` serves `public/` itself.

## The staff app and service worker

`public/app/manifest.webmanifest` lets staff install the door page on a phone. `public/app/app.js` registers `public/sw.js`. A service worker is a script the browser runs in the background that can answer network requests. This one handles only the staff pages and their files, tries the network first, and falls back to its saved copy when the signal drops. Every `/api/` call passes straight through.

## Make it your own

1. Copy `.env.example` to `.env` in the repo root. It lists every variable with a line on what it does: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `ADMIN_PASSWORD`, `TICKET_SECRET`, `DATABASE_URL` or `POSTGRES_URL`, `BASE_URL`, `EVENTBRITE_TOKEN`, `SQUARE_ACCESS_TOKEN`, `SQUARE_LOCATION_ID` and `PORT`.
2. Replace the event in `data/events.js`: slug, dates, venue, capacity, tiers (prices in cents), policies and FAQ.
3. Rename tier ids in the code that uses them: `treats`, `tricks` and `last-call` in `app.js`, and the wristband colours in `public/js/success.js`. Delete the ladies-ticket logic if you do not need it.
4. Replace the name, logo, photos, videos, flyers and email images in `public/` and `public/media/`. The ones in this repo are not licensed for reuse, and neither is the Ghost Entertainment name (see [NOTICE.md](../NOTICE.md)). Replace the Square application id in `public/js/door.js` with your own and the contact address in `public/js/success.js`.
5. Set `BASE_URL` to your domain, and change the host redirect in `vercel.json`.
6. Create a Stripe webhook that points to `/api/stripe/webhook` for `checkout.session.completed`, `checkout.session.expired` and `charge.refunded`, and set its secret in `STRIPE_WEBHOOK_SECRET`.
7. Set a long random `TICKET_SECRET`.

You can remove Eventbrite by deleting `eventbriteId`, `eventbriteName` and the `eventbriteSales` calls. You can remove Square by deleting `lib/square.js`, the Square code in `door.js` and the `doorsale` routes.

## Design decisions worth copying

1. **The server owns prices.** The client sends ids and counts, never money. See `data/events.js` and `app.js`, route `POST /api/checkout`.
2. **Unpaid orders hold stock for a limited time.** Two people cannot pay for the last ticket. See `lib/store.js`, `holding()`, and `app.js`, `availability()`.
3. **Ticket codes come from the order.** Replays cannot create new tickets. See `lib/store.js`, `ticketCode()`.
4. **Paying has two routes into one function.** The webhook is reliable, the page is fast, and `markPaid()` makes them safe together. See `app.js`, `markPaid()`.
5. **The public API hides sales numbers.** `publicEvent()` shows the venue's capacity but removes tier quantities and "left" numbers, and fixes `maxPerOrder` at ten, so the ticket picker cannot be used to probe stock. See `app.js`, `publicEvent()`.
6. **One store interface, two backends.** Develop on a JSON file, deploy on Postgres. See `lib/store.js`, `getStore()`.
7. **Door results work without colour.** Each state has its own icon, word, tone and vibration. See `public/js/door.js`, `ICON` and `tone()`.

## What this code does not do

- **Few tests.** `npm test` covers sign-in, the rate limits, checkout holds and the door counters on the local file store. The Postgres code paths have no automated tests.
- **Rate limits cover sign-in, checkout and promo codes only.** Limits are counted per network address in the database: 10 wrong passwords per 15 minutes, 30 checkout attempts per 10 minutes, 30 unpaid tickets held at once, 10 wrong promo codes per 10 minutes. The address comes from Vercel's `x-real-ip` header; on another host, change `clientIp()` in `app.js`.
- **Overselling re-check is not atomic.** See "How overselling is prevented".
- **The file store is for one process.** `fileStore()` loads orders into memory at start and has no locking. Vercel cannot keep files, so production needs Postgres.
- **The door and admin pages show the first event only.** They read `events[0]`.
- **Tier names are hard-coded.** `treats`, `tricks` and `last-call` appear in `app.js`.
- **Only full refunds are handled.** The webhook acts on `charge.refunded` when `refunded` is true. Refunds are made in the Stripe dashboard, since the site has no refund button.
- **The site sends no email itself.** The dependencies include no mail library. The ticket link rides on the Stripe receipt.
- **One shared password per role.** There are no individual accounts, and staff names are typed in.
- **`TICKET_SECRET` has a public default.** If you do not set it, `lib/store.js` falls back to a string that is in this repo.
