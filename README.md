# Flytte 🏍️🚗📦✈️

Ride-hailing built for Kampala: **boda, car, comfort, parcel delivery and airport rides**, paid with **cash, MTN/Airtel Mobile Money, card or an in-app wallet**. Drivers keep **92%** of every fare.

One Node.js app serves everything:

| Address | What it is |
|---|---|
| `/` | Front page for new visitors; the rider app for signed-in riders, the installed icon, and invite, payment and Business links |
| `/rider` | The Flytte app itself: logo splash → phone sign in / sign up → services. Installable to the home screen (PWA). |
| `/driver` | Flytte Driver app (installs separately, teal icon) |
| `/about` | Marketing page for sharing on social media |
| `/admin` | Operations console (approve drivers, live map, pricing, SOS, payouts) |
| `/t/<code>` | Live trip link a rider shares with family |

## Brand

Logo concept 01: the **Flytte F**, two swept wings split by a single feather cut, next to the word **flytte** in Plus Jakarta Sans 700. Tagline: *Ride light. Arrive sure.*

| Colour | Hex | Used for |
|---|---|---|
| Deep Teal | `#073B42` | buttons, selection, dark cards, the driver app icon |
| Lagoon | `#0E6E73` | the F's lower wing on light backgrounds, links and tinted text |
| Saffron Gold | `#F2B544` | the F on teal or photos, stars and highlights, the rider app icon; the accent in dark mode |

The F lives in `public/js/common.js` (`K.markSvg`, `K.wordmark`). App icons, `public/icon.svg` and the email logo are drawn from it by `node tools/brand-icons.js` (needs Playwright's Chromium; set `CHROMIUM=/path/to/chrome` if it isn't found).

## What works today

**Riders** – the familiar premium flow: *Where to?* → choose a ride (each option shows price, live ETA and arrival time, with the fastest flagged) → confirm pickup on a draggable pin → matching → live trip. Saved Home and Work, recent places, full-screen search, top-down car and boda markers that glide and turn on the map, in-app chat with quick replies, call driver, 4-digit PIN to start, share-trip link, safety centre with SOS and emergency contact, ratings, wallet with top-ups, Activity and Account tabs. Parcel bookings capture recipient name, phone and item.

**Drivers** – sign up with vehicle and permit details, wait for approval, tap **GO**, ring + vibrate on new requests with a countdown ring, navigation banner with distance and one-tap Google Maps, chat and call the rider, *slide to arrive* → enter PIN → *slide to complete*, earnings pill, today/7-day stats, cash out to Mobile Money. If a driver cancels, the rider is automatically re-matched with someone else.

**Admin** – live KPIs and map, approve/suspend drivers, block riders, all trips, edit every fare (base, per km, per minute, minimum, busy multiplier) and the commission live, SOS alerts with sound, payout queue.

**Money rules**
- Cash trip: driver collects cash, Flytte's commission is deducted from their balance.
- Wallet trip: fare comes from the rider's wallet, driver is credited fare minus commission.
- Mobile Money / card trip: rider pays at the end through Relworx (Mobile Money prompt or card page); driver is credited once Flytte has confirmed the payment with Relworx itself (never trusting the browser or a webhook).
- Every balance change is written to a `transactions` ledger.

**Anti-fraud** – the server recalculates every fare itself and rejects fake short distances; PINs are never sent to drivers; phone numbers are only visible during a live trip.

## Store apps (Google Play and the App Store)

`apps/rider` (Flytte, `co.flytte.rider`) and `apps/driver` (Flytte Driver, `co.flytte.driver`) are Capacitor apps that load flytte.co and add native push, background location for online drivers, haptics and app links (`public/js/native.js`). Store graphics are in `store/`. Everything needed to publish them, including the Railway variables, reviewer sign-in, privacy answers and listing copy, is in **[docs/store/SUBMISSION.md](docs/store/SUBMISSION.md)**.

## Installing on a phone (PWA)

Open the Railway link in Chrome on Android: Flytte shows an **Install** card on the home screen, or use the browser menu → *Install app*. On iPhone, open it in Safari → Share → *Add to Home Screen*. It then opens full-screen from its own icon, with its own launch screen, like any app from the store. Drivers install `/driver` the same way and get a separate teal icon.

When you release changes to the app, bump `VERSION` at the top of `public/sw.js` so phones pick up the new version right away.

## Driver tools

Set in **Admin → Driver rules**:

- **Free waiting and no-show fee.** After the free waiting time the driver can leave as a no-show; the fee goes to the driver from the rider's wallet when it covers it. Defaults: 5 minutes, UGX 2,000.
- **Cash commission limit.** Commission on cash trips is taken from the driver's balance. When a driver owes more than the limit, they stop getting cash trips (Mobile Money and wallet trips continue) until they pay it from the app by Mobile Money. Limits (Admin → Driver rules): boda UGX 5,000, car & comfort UGX 15,000, and UGX 3,000 for a driver's first 14 days after approval; 0 means no limit.
- **Heading home.** A driver picks a place and only gets trips that take them closer, up to N times a day. Default: 2.
- **Next trip lined up.** A request close to where the current trip ends can be offered just before drop-off.
- **Bonuses.** Trip targets per day or week; Flytte pays the reward into the driver's balance when it's reached. None are switched on until you add them.
- **Document reminders** before a driving permit or insurance expires. Default: 14 days.

**Ride alerts:** drivers who turn them on get requests on a locked phone (Web Push). On iPhone this needs iOS 16.4+ and the app added to the Home Screen. A driver with alerts on stays online for 15 minutes after the app goes to the background.

Acceptance and cancellation rates (last 30 days) show on the driver's profile and in Admin → Drivers.

## Run it on your Mac

```bash
cd kwata   # the project folder keeps its old name until you rename it
npm install
npm start
```

Open http://localhost:3000. No database setup needed locally — it uses a built-in Postgres stored in `./data`.

Local test admin: phone **0700000000**, password **admin123**, authenticator key **JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP** (add it to an authenticator app to sign in by hand; tests compute the code). This account only exists on your own computer. On Railway the super admin is whatever you set in `ADMIN_PHONE` and `ADMIN_PASSWORD` (changing `ADMIN_PASSWORD` and redeploying changes the password), and the test admin is deleted automatically.

**Staff and the admin console.** Every staff member has their own account and a role: Super admin, Operations, Support or Finance (see `src/staff.js` for what each can do). Signing in needs the password **and** a 6-digit code from an authenticator app (Google or Microsoft Authenticator), or a one-time backup code. Staff can't sign in with an SMS code. Sessions end after 12 hours, or 30 minutes with nothing done. The super admin adds staff in Admin → Staff (one by one, or by uploading a CSV with `name, phone, role`); each person gets a one-time invite link, valid 48 hours, to choose their own password and set up the authenticator. Every change made in the console is in Admin → Audit log.

The first time the `ADMIN_PHONE` account signs in after this update, it sets up its authenticator; do that straight after deploying. If the super admin loses both the phone and the backup codes: set `ADMIN_RESET_2FA=1` in Railway, let it restart, sign in and set up a new authenticator, then remove the variable.

### The admin address (admin.flytte.co)

Set `ADMIN_HOST=admin.flytte.co` and the staff console moves to its own address. The browser keeps that address's sign-ins and storage apart from the rider and driver pages. With it set:

- `admin.flytte.co` shows only the console. Rider, driver and tracking pages, and the rider API, aren't there.
- `flytte.co/admin` forwards to `admin.flytte.co`, and the main address refuses the admin API.
- Staff can sign in, and use a staff sign-in, only on `admin.flytte.co`. Riders and drivers can't sign in there.
- Invite links point to `admin.flytte.co`.

To turn it on:

1. In Railway, open the web service → Settings → Networking → Custom Domain, and add `admin.flytte.co`. Railway shows a CNAME value.
2. Where flytte.co's DNS is managed, add a CNAME record: name `admin`, value from Railway. (On Cloudflare, use "DNS only" until Railway shows the certificate as ready.)
3. When Railway shows the domain as working, add the variable `ADMIN_HOST=admin.flytte.co`. Railway restarts the app.
4. Open `https://admin.flytte.co` and sign in. Everyone signs in again once, because staff sign-ins from flytte.co don't carry over.

Without `ADMIN_HOST` nothing changes, so setting up the domain first is safe. To undo, remove the variable.

Optional later: Cloudflare Access (Zero Trust, free for up to 50 people) in front of `admin.flytte.co`, so only listed email addresses reach the sign-in page at all.

To test a full ride on one computer: open `/admin` in one browser, `/driver` in a second browser (or incognito), `/rider` in a third. Register a driver, approve them in admin, go online, then book from the rider app. If location is blocked, the driver menu has **Set location on map (testing)**.

### Tests

- `npm test` runs everything except the browser checks, in about two minutes. It starts its own servers with empty databases, so nothing needs to be running and `./data` isn't touched. `npm test -- payments split` runs only the files whose names match; `JOBS=1` runs one at a time.
- `npm run test:ui` starts its own servers too. It drives a real browser through location denied → manual pickup → fares, payment options, offline banner, dialogs and sign-in (needs Chrome; set `CHROME=/path/to/chrome` if it isn't found).
- `test/nightshare.js` (part of `npm test`) also starts two short-lived servers of its own on ports 3117 and 3118: one with `SMS_DEMO=false` (like the live site without EgoSMS keys, so night trips fall back to a one-tap WhatsApp send) and one whose SMS sends fail.
- To check the "payments off" behaviour your live site has without Flutterwave keys, start a second server with `PORT=3101 PAYMENTS_DEMO=false npm start` and run the tests with `BASE=http://localhost:3101`.
- Sign-in and sign-up limits are 20x looser on a local server so a full test run fits; a live server keeps the real limits (e.g. 10 sign-ups per 10 minutes).

## Deploy to Railway

1. Push the folder to a new GitHub repo.
2. In Railway: **New Project → Deploy from GitHub repo**, pick it.
3. **+ New → Database → PostgreSQL**, then in your app service add the variable `DATABASE_URL = ${{Postgres.DATABASE_URL}}`.
4. Add variables: `JWT_SECRET` (long random text, **required**: a live server won't start without it), `ADMIN_PHONE`, `ADMIN_PASSWORD`, `PUBLIC_URL` (your Railway or custom domain), and `SUPPORT_PHONE` once you have a real support line (or set it in Admin → Pricing).
5. Deploy. Tables are created automatically on first start.

## Taking real payments (Relworx, Flutterwave)

**Relworx** (MTN and Airtel Mobile Money, and cards when switched on) is used whenever it is set up:

1. In Relworx, create an API key, edit it and authorize your business account, and add the server's outbound IPs under the business account's **API Authorized IPs**. Relworx support must also switch on API access and UGX for the account.
2. Set `RELWORX_API_KEY` and `RELWORX_ACCOUNT_NO` on Railway.
3. In the business account settings, set the webhook URL to `https://YOUR-DOMAIN/api/payments/relworx/webhook`.
4. Cards: ask Relworx to enable Visa/Mastercard and set **Auto Return** to `https://YOUR-DOMAIN/api/payments/relworx/return`. Cards are offered whenever Relworx is set up; `RELWORX_CARDS=off` hides them.

Payments are only credited after Flytte asks Relworx itself; webhooks and returns just trigger that check. Before a prompt is sent, the app shows the name Mobile Money has for the number.


Without keys, **local development** runs in test mode (payments succeed instantly so you can try every flow). A **live server** never fakes payments: until the keys are set, Mobile Money, card and wallet top-ups show as *Coming soon* and riders pay cash (or with wallet credit from rewards and invites). `PAYMENTS_DEMO=true` turns test mode on only for a server without a database; a live server (with `DATABASE_URL`) ignores it, so free test payments can never be switched on there.

Sign-in codes have a spend cap: at most `OTP_DAILY_MAX` different numbers (default 1,000) get a code in 24 hours. Past that, code sign-in pauses and passwords still work; the server logs a warning.

**Flutterwave** (Mobile Money only, when Relworx isn't set up; cards are Relworx only):

1. Open a Flutterwave business account for Uganda and enable Mobile Money Uganda.
2. Set `FLW_SECRET_KEY` on Railway.
3. In Flutterwave → Settings → Webhooks, set the URL to `https://YOUR-DOMAIN/api/payments/webhook` and a secret hash; put the same hash in `FLW_WEBHOOK_HASH`.

**Driver cash outs** are paid by Relworx ("send payment") from the business account's UGX wallet: in Admin → Cash outs, **Approve & send** sends it to the driver's MTN or Airtel number, and it shows *paid* only once Relworx confirms; a failed payout goes back to the driver's balance. Set the business account's **Send Payment Webhook** to `https://YOUR-DOMAIN/api/payments/relworx/payout`. `RELWORX_AUTO_PAYOUT_MAX=20000` sends cash outs up to that amount without waiting for an admin; `RELWORX_PAYOUTS=off` goes back to sending by hand and marking paid.

**Cash-out fee:** drivers pay for sending their money (Admin → Pricing: a % plus an optional fixed part, 3% by default, and optional free cash outs per week). The app shows what they'll receive before they confirm; the fee comes off what's sent, and a failed cash out returns all of it. **Payment fees:** what Relworx charges on each payment and payout is recorded, and the admin overview shows the totals and revenue after fees.

## Before public launch

- **Maps at scale**: the app uses OpenFreeMap vector maps (OpenStreetMap data), the public OSRM demo router, Nominatim for turning a dropped pin into an address, and the public Photon server for place search. These are fine for testing and a pilot but have usage limits and no uptime guarantee. Before heavy traffic, self-host Photon (set `PHOTON_URL`) or switch to a paid provider (Mapbox, Google Maps Platform), and self-host OSRM. The routing and map calls live in `public/js/common.js`, place search in `src/places.js`.
- **SMS verification**: add phone OTP at sign-up (e.g. Africa's Talking) so every number is real.
- **Driver vetting**: check permit, logbook, National ID and insurance in person before approving.
- **Legal**: confirm current Ministry of Works & Transport rules for digital ride-hailing operators and register as a data controller with Uganda's Personal Data Protection Office. Write terms of service and a privacy policy (the app has no Terms/Privacy pages yet, so sign-up doesn't link to any).
- **Support line**: set `SUPPORT_PHONE` (or Admin → Pricing). Until then, Help & Support and "Call support" buttons are hidden.
- **Service descriptions**: the blurbs in Admin settings (e.g. "Helmet provided", "Newer cars, AC, top-rated drivers") are shown to riders on the website; make sure every one is true for your fleet.
- **Name**: check that "Flytte" is free to trademark with URSB and grab the domain.
- **Secrets**: set a strong `JWT_SECRET` and change the default admin password.

## When things go wrong

- **Restarts and deploys.** Trips, messages, waiting searches and online drivers are kept in the database, so a deploy doesn't lose a ride, a chat or a driver whose phone is locked.
- **One request per driver.** A driver is asked about one trip at a time. If they decline or let it pass, the next waiting rider gets them straight away.
- **A driver cancels.** The search starts again with a fresh three minutes, however long ago the rider booked.
- **Nobody is free.** The rider can tap *Tell me when one is free* and gets one alert within the next hour when a driver is free nearby.
- **Mobile Money trips.** When the trip ends, Flytte sends the PIN prompt to the rider's number by itself, and both apps show "paid" once it's approved. If it fails or isn't answered within three minutes, the rider can send it again or choose another way to pay.
- **Unpaid Mobile Money or card trips.** The rider pays before booking again and gets one reminder ten minutes after the trip. The driver can mark the trip as paid in cash. After 30 minutes the rider can no longer do that themselves. A payment that arrives after a trip was settled another way goes to the rider's wallet.
- **Commission drivers owe.** One reminder around 7pm to drivers past half their limit.

The repeating jobs are in `src/upkeep.js`. `SWEEP_MS` sets how often they run (default 15 seconds; tests use less).

## Performance

Admin → Performance shows the last 7, 30 or 90 days against the same time before: trips, rider spend, what is left after direct costs, waiting times, returning riders, and where and when riders found nobody. It also checks fares, trips per driver, cash share and discounts against the operating plan (`PLAN` in `src/performance.js`). *Print or save as PDF* makes the monthly report. Super admin, Operations and Finance can open it.

## Code map

```
server.js            starts Express + Socket.io, seeds admin
src/db.js            Postgres (Railway) or built-in Postgres (local), schema
src/pricing.js       ride types, fare formula, admin settings
src/realtime.js      live driver locations, dispatch to nearest driver, trip events
src/routes.js        all API endpoints
src/ledger.js        wallet, earnings and commission bookkeeping
src/upkeep.js        repeating jobs: stalled searches, waiting riders, reminders
src/performance.js   the numbers behind Admin → Performance
src/payments.js      Relworx Mobile Money + cards (Flutterwave Mobile Money fallback)
src/places.js        place search: landmarks, popular places, OpenStreetMap (Photon)
src/landmarks.js     Kampala landmarks and their nicknames
public/              landing, rider, driver, admin, tracking pages
test/e2e.js          full ride simulation
```

## Pricing (how fares work)

Fares are upfront and calibrated to Kampala. Cars sit about 8–10% below Bolt's published route prices. Bodas are UGX 670 a km (raised from 570 in December 2026), below Faras on the trips compared:

`fare = max(minimum, base + per km × road km + per minute × minutes in traffic) × surge`

- **Traffic** – minutes come from free-flow route time × a Kampala time-of-day factor (rush hours 7:30–9:30 and 17:00–19:30 on weekdays, quieter at night). Bodas feel only about a third of the jam.
- **Dynamic surge** (`src/surge.js`) – per ~2 km area and per vehicle class (boda / car): ride requests in the last 10 minutes (plus people checking prices) vs free drivers within 3 km. Gentle curve, needs real requests, rises at most +0.3× per minute, falls −0.15× per minute, capped (1.8× boda, 2.0× car by default).
- **Rain** – live weather from Open-Meteo adds a small boost (more for boda). Open-Meteo's free API is for non-commercial use; for production set `OPEN_METEO_KEY` (their commercial plan) or switch rain off in Admin → Pricing.
- **Locked quotes** – every price shown is locked for 2 minutes; riders pay exactly what they accepted. If a lock expires and the price has risen more than 5%, the rider is shown the new price before booking.
- **Admin → Pricing** – edit rates, fixed boost, surge on/off, sensitivity, caps, rain boost, and see live conditions.

## Rider features added in October 2026

- **Driver checks before pickup.** The driver card shows "ID checked" (National ID on file, driver approved) and "Permit valid" (permit on file and not expired). Tapping the photo shows it full size with the plate and the month the driver joined.
- **Send arrival time.** During a trip, one tap opens WhatsApp with "I'll arrive at about 6:40 pm" and the live link.
- **Luganda.** Settings → Language now offers Luganda next to English and Kiswahili (`public/js/i18n.js`). It should be checked by a native speaker.
- **Rider cancellation fee.** If a rider cancels more than 2 minutes after a driver accepts, the driver gets UGX 1,000 from the rider's wallet (only if the wallet covers it). It's free if the driver has been on the way for 15+ minutes. Amounts are in Admin → Driver rules.
- **Woman driver.** Riders can ask for a woman driver on the ride options. Drivers say so at sign-up, and the team confirms it with the checkbox in the driver's documents.
- **Multiple stops.** Up to 2 stops per ride (not parcels). The fare covers the distance through every stop plus a per-stop fee (Admin → Pricing), and drivers tap "Done at stop" to go on.
- **Split the fare.** Riders send a link and friends pay their share by Mobile Money without an account. The money lands in the rider's Flytte Wallet, and Mobile Money/card trips can be paid from the wallet at the end.

## Account page

- **Header and stats.** Tap the header to edit: photo (only the rider sees it), name, and phone number. The new number is confirmed with a code sent to it. Below it: trips, rating, rider since, Rewards level. Flytte Wallet and Rewards are cards at the top.
- **Saved places.** Home, Work, and up to 10 places with the rider's own names. They show on Home and at the top of search.
- **Ride preferences.** Usual ride type, always ask for a woman driver, and a default pickup note. They're applied to every new booking.
- **Share night trips.** From a chosen time until 5 am, the emergency contact gets an SMS with the driver, plate and live link when a trip starts. It needs SMS set up (EgoSMS).
- **Monthly summary** with a CSV statement. **Signed-in devices** with sign out (sessions table, `sid` in the token). **Help centre** with answers, reports from all trips and contact options. **Rate Flytte** (Admin → Customer help shows ratings), **Share Flytte**, and the real app version.

## Place search

Riders search through Flytte's server (`/api/places/search`, `src/places.js`), which lists:

1. **Kampala landmarks** (`src/landmarks.js`): malls, markets, taxi parks, hospitals, campuses, hotels, stadiums and places of worship, found by the names people type ("owino", "mubs", "namboole", "ihk"). Positions come from OpenStreetMap and were checked by hand; the airport points at the passenger terminal.
2. **Places popular with riders**, learned from completed trips. A place is only suggested once 3 different riders have used it, and "Home", "Work" and similar are never learned, so nobody's own address is shown to others.
3. **OpenStreetMap results via Photon**, which allows search-as-you-type (Nominatim doesn't). Results within 80 km, nearest first. If Photon doesn't answer, landmarks and popular places still show.

To add a landmark, add a line to `src/landmarks.js` with coordinates from openstreetmap.org (right-click → "Show address").

## Growth features (bring riders in, bring them back)

- **First-ride discount** – automatic, default 50% off up to UGX 3,000 (Admin → Promotions).
- **Promo codes** – % or UGX off, max discount, min fare, total uses, uses per rider, expiry, ride type, first-rides-only; switch on/off any time. One discount per trip: the rider always gets the bigger one.
- **Invite friends** – every rider has a code and link (`/?ref=CODE`). When the friend finishes their first trip, both get wallet credit (default UGX 3,000 inviter / 2,000 friend).
- **Flytte Rewards** – 1 point per UGX 1,000 paid; 100 points = UGX 2,000 wallet credit; Bronze / Silver / Gold levels.
- **Tips** – after the trip, from the wallet (straight to the driver, no commission) or in cash.
- **Scheduled rides** – 20 minutes to 7 days ahead, never surge-priced, dispatch starts 10 minutes before (`SCHEDULE_LEAD_MIN`).
- **Book for someone else** – the driver sees and calls the passenger; the booker can text them the PIN and live link.
- **Parcel delivery code** – the recipient gives a 4-digit code to the rider; the delivery can't be completed without it.

Money rule: `fare` is the full price; the rider pays `fare − discount`; Flytte covers the discount, so the driver always earns on the full fare (cash trips: the discount is added to the driver's balance).

Tests: `node test/e2e.js` and `SCHEDULE_LEAD_MIN=30 node test/growth.js` (start the server with the same variable).
