# Ghost Entertainment website

An event ticketing site. It sells tickets through Stripe Checkout, gives every ticket its own QR code, and has a door page that staff open on their phones to scan those codes. The server is Node.js with Express, and the pages are plain HTML, CSS and JavaScript with no framework and no build step.

This is the code behind [ghostentertainment.ca](https://ghostentertainment.ca), an events brand in Windsor, Ontario. I made it public so you can see how a small ticketing site works and reuse the code for your own events. The code is under the MIT licence. The Ghost Entertainment name, logo, photos and videos are not yours to reuse (see [Licence](#licence)).

It sold the tickets for one real event, a Halloween party in October 2026, and was last checked from a clean clone on 3 December 2026. It is one brand's working site, not a packaged product, and its tests cover only part of it (see [Status and limits](#status-and-limits)).

![The event page: event details on the left, and on the right the ticket picker with two Tricks tickets selected](docs/img/event-page.jpg)

## What it does

- Shows a home page and an event page with a ticket picker, promo codes and prices that include the service fee.
- Takes payment through Stripe Checkout. With no Stripe key it runs in demo mode and charges nothing.
- Gives the buyer a confirmation page with one QR ticket per person.
- Lets door staff scan or type a ticket code on a phone and see "Admit" or "Already in".
- Gives the owner pages for promo codes, the door password and revenue.
- Stores orders in a JSON file on your machine, or in Postgres when deployed.

[How this site works](docs/HOW-IT-WORKS.md) explains each part and names the file and function behind it.

## Why this one

- It is small enough to read. The server is one file of about 1,100 lines (`app.js`) plus five modules in `lib/`, and it has five dependencies: `express`, `stripe`, `pg`, `qrcode` and `dotenv`.
- It keeps going after the payment. The code covers the scan at the door, the alarm on a repeat scan, and refunds that cancel tickets.
- It comes with the event it was built for. `data/events.js` holds that Halloween party as the working example, with a venue change, ticket types that closed and reopened, and Eventbrite and e-transfer sales counted against the same capacity.

Compared with a ticketing platform such as Eventbrite, you set your own fee and keep your own buyer list. In exchange you host the site and look after it yourself.

## Try it

You need Git and [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/KBT887/ghost-entertainment.git
cd ghost-entertainment
npm install
npm start
```

The clone downloads about 120 MB, because the event photos and videos are in the repo. The terminal then prints this, and the site is at http://localhost:3000:

```text
  👻 Ghost Entertainment running at http://localhost:3000
  Payments: DEMO MODE (no Stripe key, nothing is charged)
  Orders stored in: data/orders.json
  Door app: disabled (set ADMIN_PASSWORD)
  Eventbrite sales: saved numbers only (set EVENTBRITE_TOKEN for live)
```

### Buy a demo ticket

The event in the repo is over and sold out, so its ticket picker is closed. To open it again, edit the `tricks-or-treats` event in `data/events.js`:

1. Change the year in `startsAt` and `endsAt` to a future year.
2. In the `tricks` tier, delete the `soldOutAt` line and change the year in `salesEnd` to the same future year.
3. Stop the server with Ctrl+C and run `npm start` again.

Open http://localhost:3000/events/tricks-or-treats, add a Tricks ticket, type a name and an email, and press Checkout. The confirmation page shows the QR ticket under the words "Demo order · nothing charged".

Use an email address at a real domain. The server checks that the domain can receive mail, and it turns away `example.com` and throwaway inboxes. In demo mode nothing is sent to the address.

### Open the door app

1. Copy `.env.example` to `.env` and set `ADMIN_PASSWORD` to any password.
2. Restart the server and open http://localhost:3000/door.
3. Sign in with a name and that password, choose "Find a ticket", and type the code printed under the QR. It looks like `GE-XXXX-XXXX`.

<img src="docs/img/door-app.jpg" alt="The door app on a phone: a count of people inside, a Scan tickets button and walk-in buttons" width="260"> <img src="docs/img/door-admit.jpg" alt="The door app after a valid ticket: a green screen with the word Admit, the guest's name and the ticket code" width="260">

To scan with the camera from a phone, the site has to be on HTTPS. Browsers only allow camera access on HTTPS pages and on localhost.

## Take real payments

1. In the Stripe dashboard, turn on test mode and copy the secret key (`sk_test_...`).
2. Put it in `.env` as `STRIPE_SECRET_KEY` and restart. The terminal now says `Payments: Stripe TEST mode`.
3. Pay with Stripe's test card `4242 4242 4242 4242`, any future expiry date and any CVC.

Before you sell real tickets, read [Make it your own](docs/HOW-IT-WORKS.md#make-it-your-own) and [Hosting on Vercel](docs/HOW-IT-WORKS.md#hosting-on-vercel). They cover the webhook, the database and the secrets you have to set.

## What is inside

| Path | What it holds |
|---|---|
| `app.js` | The whole server: public API, checkout, Stripe webhook, door and owner API |
| `data/events.js` | Events, ticket types, prices in cents, capacity, policies and FAQ |
| `lib/` | Order storage, promo codes, the email check, Eventbrite and Square |
| `public/` | The pages, their JavaScript and CSS, and the installable staff app |
| `api/index.js`, `vercel.json` | What Vercel needs to run the same app |
| `scripts/build.mjs` | `npm run build`: checks that the JavaScript parses and that local links resolve |
| `tests/` | `npm test`: end-to-end tests of sign-in, rate limits, checkout and the door counters |
| `docs/` | The walkthrough and its screenshots |

## Make it yours

Start with these, in this order:

1. Replace the event in `data/events.js` with your own.
2. Replace the name, logo, photos and videos in `public/`. They belong to Ghost Entertainment.
3. Rename the ticket type ids `treats`, `tricks` and `last-call`, which are written into `app.js`. Remove the ladies-ticket rule if you do not need it.
4. Put your own Square application id in `public/js/door.js` and your own contact address in `public/js/success.js`.
5. Set a long random `TICKET_SECRET` and a strong `ADMIN_PASSWORD`.

The full list is in [Make it your own](docs/HOW-IT-WORKS.md#make-it-your-own).

## Status and limits

Check these before you rely on the code:

- `npm test` runs on the local file store only. The Postgres code has no automated tests.
- Sign-in, checkout and promo codes are rate-limited per network address. The address comes from a header Vercel sets, so check `clientIp()` in `app.js` before you host anywhere else.
- The door and owner pages show only the first event in `data/events.js`.
- Only a full refund cancels tickets, and you make refunds in the Stripe dashboard.
- The site sends no email itself. The link back to the tickets is on the Stripe receipt.

The guide lists the rest under [What this code does not do](docs/HOW-IT-WORKS.md#what-this-code-does-not-do).

Last checked on 3 December 2026 with Node 24 and npm 11 on Windows 11, from a clean clone: the install, the start, the build check, a demo purchase and a door check-in all worked.

Found a mistake? [Open an issue](https://github.com/KBT887/ghost-entertainment/issues).

## Licence

The code and the guides are under the [MIT licence](LICENSE), © 2026 Kelvin Bonner.

The licence does not cover the Ghost Entertainment name and logo, or any image or video in this repository. Those stay with their owners and are here only so the site runs as it does in production. The photos show real guests, so do not republish them. [NOTICE.md](NOTICE.md) has the details, and the licence of the one bundled library, jsQR (Apache 2.0).
