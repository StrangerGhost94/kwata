# Super admin: company money, security, and one clear view of Flytte

**Why.** Ayebale wants one place to see and control all of Flytte, take out company money safely, and an Apple look.

**Agreed:** one person (a super admin) approves a withdrawal, with a one-hour wait and an alert so it can be cancelled.

## Approaches
1. **Two super admins approve each withdrawal.** Strongest, but needs a second super admin. Offered, not chosen.
2. **One super admin, with Face ID, a one-hour wait and an alert. Chosen.** Faster; the wait and the alert replace the second person.

## Company money
- What Flytte can take = Relworx balance − rider wallets − rides paid in advance − business wallets − driver earnings −
  driver cash outs on their way − payments still being checked − withdrawals already queued − 3% kept back for Relworx fees.
  If the balance can't be read, nothing can be taken.
- Money goes only to saved MTN or Airtel numbers. A new number waits 24 hours. UGX 500 to 5,000,000 a payment.
- A daily limit (Kampala day, UGX 5,000,000 to begin with). Lowering it is immediate; raising it waits 24 hours.
- A withdrawal waits an hour, is checked again, then sent. Any super admin can cancel it until then, with no Face ID.
- Freeze: one tap stops all money going out (driver cash outs too). Starting again needs Face ID.
- Bank withdrawals are made in Relworx by hand and recorded here, so the books stay right.
- Same sending rules as driver cash outs: never sent twice, "paid" only when Relworx confirms.

## Security
- `src/stepup.js`: a pass bound to one exact request, for two minutes, used once.
  Money, daily limit and unfreezing need a fingerprint/face key. Staff, settings, promo codes, balance changes from
  UGX 50,000, refunds from UGX 50,000 and cash outs from UGX 500,000 need a key or an authenticator code.
- Adding a key needs an authenticator code. After the first ever, a new key waits 24 hours before it can approve money.
- Finance: at most UGX 100,000 a balance change and 300,000 a day, and can't send a cash out to a driver they credited in the last 7 days.
- Each audit line carries a keyed fingerprint of the line before it, so an edited or removed line shows.
- Texts to super admins for money, keys, freezing, new staff and a sign-in from a new device.

## Screens
Home (what needs you, today, live map), Company money, Security, System, and every existing page in the same Apple style.

## Limits
Nobody can promise it can't be broken into. Someone holding both the server's secret and the database could rewrite the log.
Real money is never moved in tests; Ayebale makes the first real withdrawal.
