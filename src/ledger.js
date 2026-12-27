// Money movements. Every balance change also writes a row in `transactions`
// so the books can always be reconciled.
const { getSettings } = require('./pricing');

async function commissionFor(fare) {
  const s = await getSettings();
  return Math.round((fare * s.commissionPct) / 100);
}

// Called inside a db transaction when a driver completes a trip.
// `fare` is the full price; the rider pays `fare - discount` and Flytte covers the
// discount, so the driver always earns on the full fare.
async function settleCompletedTrip(t, trip) {
  const commission = await commissionFor(trip.fare);
  const discount = trip.discount || 0;
  const payable = trip.fare - discount;
  const goods = trip.goods_total || 0;   // an errand's goods: paid back to the courier in full, no commission
  let method = trip.payment_method;
  let paymentStatus = 'pending';

  if (method === 'business') {
    await require('./business').chargeTrip(t, trip, commission);
    paymentStatus = 'paid';
  }

  if (method === 'wallet') {
    const rider = await t.one('SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE', [trip.rider_id]);
    if (rider.wallet_balance >= payable + goods) {
      await t.query('UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2', [payable + goods, trip.rider_id]);
      await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'trip_payment',$2,$3,'Paid from wallet')",
        [trip.rider_id, -payable, trip.id]);
      await creditDriver(t, trip, commission);
      await creditGoods(t, trip, goods, 'Paid from wallet');
      paymentStatus = 'paid';
    } else {
      method = 'cash'; // not enough balance at the end: driver collects cash
    }
  }

  // Mobile Money paid before the ride: Flytte already holds it (trips.prepaid). What isn't used goes to the wallet.
  if (method === 'momo' && trip.prepaid > 0) {
    await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'trip_payment',$2,$3,'Paid by Mobile Money before the trip')", [trip.rider_id, -payable, trip.id]);
    await creditDriver(t, trip, commission);
    await creditGoods(t, trip, goods, 'Paid by Mobile Money');
    const change = Math.max(0, trip.prepaid - payable - goods);
    await t.query('UPDATE trips SET prepaid = 0, prepaid_back = $1 WHERE id = $2', [change, trip.id]);
    if (change) await backToWallet(t, trip.rider_id, trip.id, change, `Change from trip #${trip.id}`);
    paymentStatus = 'paid';
  }

  if (method === 'cash') {
    // Driver already holds the cash (fare minus any discount). We take our commission
    // from their balance and pay them back the discount Flytte gave the rider.
    await t.query('UPDATE drivers SET earnings_balance = earnings_balance - $1 + $2 WHERE user_id = $3', [commission, discount, trip.driver_id]);
    await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'commission',$2,$3,'Commission on cash trip')",
      [trip.driver_id, -commission, trip.id]);
    if (discount) await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'promo_cover',$2,$3,'Rider discount paid by Flytte')",
      [trip.driver_id, discount, trip.id]);
    paymentStatus = 'paid';
  }

  await t.query(
    'UPDATE trips SET commission = $1, payment_method = $2, payment_status = $3 WHERE id = $4',
    [commission, method, paymentStatus, trip.id]
  );
  const growth = require('./growth');
  const referral = await growth.afterCompleted(t, trip);
  return { commission, method, paymentStatus, referral };
}

// Tip after the trip: from the wallet (goes straight to the driver, no commission)
// or in cash (recorded so the driver sees it).
async function tipDriver(t, trip, amount, method) {
  // One tip per trip, however many times the button is tapped.
  const now = await t.one('SELECT tip FROM trips WHERE id = $1 FOR UPDATE', [trip.id]);
  if (!now || now.tip) return { error: 'You already tipped on this trip. Thank you!' };
  if (method === 'wallet') {
    const rider = await t.one('SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE', [trip.rider_id]);
    if (rider.wallet_balance < amount) return { error: 'Not enough in your wallet for that tip.' };
    await t.query('UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2', [amount, trip.rider_id]);
    await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'tip',$2,$3,'Tip for your driver')", [trip.rider_id, -amount, trip.id]);
    await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [amount, trip.driver_id]);
    await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'tip',$2,$3,'Tip from rider')", [trip.driver_id, amount, trip.id]);
  } else {
    await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'tip_cash',0,$2,$3)", [trip.driver_id, trip.id, `Cash tip UGX ${amount.toLocaleString()}`]);
  }
  await t.query('UPDATE trips SET tip = $1, tip_method = $2 WHERE id = $3', [amount, method, trip.id]);
  return { ok: true };
}

// An errand's goods: the rider pays them, the courier who bought them gets them back in full.
async function creditGoods(t, trip, goods, how) {
  if (!goods) return;
  await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'errand_goods',$2,$3,$4)", [trip.rider_id, -goods, trip.id, `Items bought for you (${how.toLowerCase()})`]);
  await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [goods, trip.driver_id]);
  await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'errand_goods',$2,$3,'Items you bought for the customer, paid back')", [trip.driver_id, goods, trip.id]);
}

async function creditDriver(t, trip, commission) {
  const net = trip.fare - commission;
  await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [net, trip.driver_id]);
  await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'trip_earning',$2,$3,$4)",
    [trip.driver_id, net, trip.id, `Fare ${trip.fare} less commission ${commission}`]);
}

// Rider paid the driver in cash after all (e.g. Mobile Money isn't available or failed).
// Same books as a cash trip: the driver holds the money, so we take our commission from
// their balance and give back any discount Flytte covered.
// Only the driver's word settles it (or a day without an answer: src/upkeep.js). The rider saying so is just a claim.
async function settleAsCash(t, tripId, claimedOnly = false) {
  const trip = await t.one('SELECT * FROM trips WHERE id = $1 FOR UPDATE', [tripId]);
  if (!trip || trip.status !== 'completed' || trip.payment_status === 'paid' || !['momo', 'card'].includes(trip.payment_method)) return null;
  if (claimedOnly && trip.cash_state !== 'claimed') return null;
  const commission = trip.commission || await commissionFor(trip.fare);
  const discount = trip.discount || 0;
  await t.query('UPDATE drivers SET earnings_balance = earnings_balance - $1 + $2 WHERE user_id = $3', [commission, discount, trip.driver_id]);
  await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'commission',$2,$3,'Commission on cash trip (rider switched to cash)')", [trip.driver_id, -commission, trip.id]);
  if (discount) await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'promo_cover',$2,$3,'Rider discount paid by Flytte')", [trip.driver_id, discount, trip.id]);
  await t.query("UPDATE trips SET payment_method = 'cash', payment_status = 'paid', cash_state = 'confirmed', commission = $1 WHERE id = $2", [commission, trip.id]);
  return { ...trip, payment_method: 'cash', payment_status: 'paid' };
}

// A Mobile Money / card trip paid from the Flytte Wallet at the end instead (e.g. with friends'
// shares of a split fare). Same books as a wallet trip.
async function payFromWallet(t, tripId) {
  const trip = await t.one('SELECT * FROM trips WHERE id = $1 FOR UPDATE', [tripId]);
  if (!trip || trip.status !== 'completed' || trip.payment_status === 'paid' || !['momo', 'card'].includes(trip.payment_method)) return { error: 'Nothing to pay on this trip.' };
  const payable = trip.fare - (trip.discount || 0), goods = trip.goods_total || 0;
  const rider = await t.one('SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE', [trip.rider_id]);
  if (rider.wallet_balance < payable + goods) return { error: `Your wallet has UGX ${rider.wallet_balance.toLocaleString()}. Pay by ${trip.payment_method === 'card' ? 'card' : 'Mobile Money'} instead.` };
  const commission = trip.commission || await commissionFor(trip.fare);
  await t.query('UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2', [payable + goods, trip.rider_id]);
  await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'trip_payment',$2,$3,'Paid from wallet')", [trip.rider_id, -payable, trip.id]);
  await creditDriver(t, trip, commission);
  await creditGoods(t, trip, goods, 'Paid from wallet');
  await t.query("UPDATE trips SET payment_method = 'wallet', payment_status = 'paid', commission = $1 WHERE id = $2", [commission, trip.id]);
  return { ok: true, trip };
}

// For mobile money / card trips once the payment is confirmed.
async function markTripPaid(t, tripId) {
  const trip = await t.one('SELECT * FROM trips WHERE id = $1 FOR UPDATE', [tripId]);
  if (!trip || trip.payment_status === 'paid' || trip.status !== 'completed') return trip;
  await t.query("UPDATE trips SET payment_status = 'paid' WHERE id = $1", [tripId]);
  await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'trip_payment',$2,$3,$4)",
    [trip.rider_id, -(trip.fare - (trip.discount || 0)), trip.id, `Paid by ${trip.payment_method}`]);
  await creditDriver(t, trip, trip.commission);
  await creditGoods(t, trip, trip.goods_total || 0, `Paid by ${trip.payment_method === 'card' ? 'card' : 'Mobile Money'}`);
  return { ...trip, payment_status: 'paid' };
}

// ---------- Mobile Money before the ride ----------
// The trip waits as 'awaiting_payment' (no driver is asked) until the money is here. Flytte then holds it in
// trips.prepaid, never in the wallet, so it can't be spent twice. It leaves the hold exactly once: to the
// driver when the trip ends (settleCompletedTrip), or to the rider's wallet when it doesn't happen (releaseHold).
const holdAmount = (trip) => trip.fare - (trip.discount || 0) + (trip.errand ? JSON.parse(trip.errand).budget || 0 : 0);

async function backToWallet(t, userId, tripId, amount, note) {
  await t.query('UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2', [amount, userId]);
  await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'refund',$2,$3,$4)", [userId, amount, tripId, note]);
}
// The payment for a waiting trip arrived. False when the trip can't go ahead any more: the money is the rider's.
async function holdForTrip(t, tripId, amount) {
  const trip = await t.one('SELECT * FROM trips WHERE id = $1 FOR UPDATE', [tripId]);
  if (!trip || trip.status !== 'awaiting_payment') return false;
  const later = trip.scheduled_for && new Date(trip.scheduled_for).getTime() > Date.now();
  const busy = !later && await t.one("SELECT id FROM trips WHERE rider_id = $1 AND id <> $2 AND NOT merchant AND status IN ('requested','accepted','arrived','in_progress')", [trip.rider_id, tripId]);
  if (busy) { await t.query("UPDATE trips SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'Not paid' WHERE id = $1", [tripId]); return false; }
  await t.query('UPDATE trips SET status = $1, prepaid = $2, search_started_at = NOW() WHERE id = $3', [later ? 'scheduled' : 'requested', amount, tripId]);
  return true;
}
// A paid trip that won't happen: all of it back to the wallet. Safe to call twice, and on any trip.
async function releaseHold(t, tripId) {
  const r = await t.one("UPDATE trips SET prepaid_back = prepaid, prepaid = 0 WHERE id = $1 AND prepaid > 0 AND status IN ('cancelled','no_drivers') RETURNING rider_id, prepaid_back", [tripId]);
  if (!r) return 0;
  await backToWallet(t, r.rider_id, tripId, r.prepaid_back, `Trip #${tripId} didn’t go ahead: your Mobile Money payment`);
  return r.prepaid_back;
}

async function creditWallet(t, userId, amount, note) {
  await t.query('UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2', [amount, userId]);
  await t.query("INSERT INTO transactions(user_id, type, amount, note) VALUES ($1,'topup',$2,$3)", [userId, amount, note]);
}

module.exports = { settleCompletedTrip, markTripPaid, creditWallet, tipDriver, settleAsCash, payFromWallet, holdAmount, holdForTrip, releaseHold };
