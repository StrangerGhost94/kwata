// Small jobs that keep things moving without anyone watching. Each runs every SWEEP_MS and does its
// work at most once per trip or per day, so restarts never repeat a message.
const db = require('./db');
const rt = require('./realtime');
const dtools = require('./drivers');
const payments = require('./payments');
const { getSettings } = require('./pricing');

const ugx = (n) => 'UGX ' + Number(n).toLocaleString('en-US');
const place = (a) => String(a || 'your destination').split(',')[0];
const kampala = () => new Date(Date.now() + 3 * 3600e3);

// A finished Mobile Money or card trip that wasn't paid: one reminder, ten minutes after it ended.
async function remindUnpaid() {
  if (!payments.available()) return;
  const { rows } = await db.query(`UPDATE trips SET pay_reminded_at = NOW() WHERE status = 'completed' AND payment_status = 'pending' AND payment_method IN ('momo','card')
      AND NOT merchant AND cash_state IS DISTINCT FROM 'claimed' AND pay_reminded_at IS NULL AND completed_at < NOW() - INTERVAL '10 minutes' AND completed_at > NOW() - INTERVAL '2 days'
    RETURNING id, rider_id, fare, discount, goods_total, drop_address`);
  for (const t of rows) {
    const due = ugx(t.fare - (t.discount || 0) + (t.goods_total || 0));
    const title = `Pay for your trip to ${place(t.drop_address)}`;
    if (!rt.riderAway(t.rider_id)) rt.notify(t.rider_id, 'toast', { text: `${title}: ${due}` });
    else dtools.push(t.rider_id, { app: 'rider', type: 'unpaid', tag: `pay-${t.id}`, title, body: `${due} is still due to your driver. Open Flytte to pay.`, tripId: t.id }, { ttl: 86400, urgency: 'normal' }).catch(() => {});
  }
}

// The rider said they paid cash and the driver never answered yes or no: after a day it counts as paid.
async function settleClaims() {
  const { rows } = await db.query("SELECT id FROM trips WHERE status = 'completed' AND payment_status = 'pending' AND cash_state = 'claimed' AND cash_claimed_at < NOW() - INTERVAL '24 hours' LIMIT 50");
  for (const t of rows) {
    let done; await db.tx(async (tx) => { done = await require('./ledger').settleAsCash(tx, t.id, true); });
    if (done) await rt.broadcast(t.id).catch(() => {});
  }
}

// Mobile Money rides nobody paid for: given up ten minutes after the last request. And a safety net: money
// held for a trip that was cancelled, or found no driver, always goes back to the rider's wallet.
async function settleHolds() {
  const { rows } = await db.query(`UPDATE trips t SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'Not paid' WHERE status = 'awaiting_payment' AND created_at < NOW() - INTERVAL '10 minutes'
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.trip_id = t.id AND p.created_at > NOW() - INTERVAL '10 minutes') RETURNING id`);
  for (const t of rows) await rt.broadcast(t.id).catch(() => {});
  const { rows: held } = await db.query("SELECT id, rider_id FROM trips WHERE prepaid > 0 AND status IN ('cancelled','no_drivers') LIMIT 50");
  for (const t of held) {
    const back = await db.tx((tx) => require('./ledger').releaseHold(tx, t.id));
    if (back) { rt.notify(t.rider_id, 'toast', { text: `${ugx(back)} is back in your Flytte Wallet.` }); await rt.broadcast(t.id).catch(() => {}); }
  }
}

// Commission owed on cash trips: one reminder in the evening, when drivers have the day's cash. Only
// for drivers past half their limit, so a small balance isn't nagged about.
const DEBT_HOUR = 19;
async function remindDebt(now = kampala()) {
  const hour = now.getUTCHours();
  if (!payments.available() || hour < DEBT_HOUR || hour >= DEBT_HOUR + 2) return;
  const today = now.toISOString().slice(0, 10), s = await getSettings();
  const { rows } = await db.query("SELECT user_id, earnings_balance, vehicle_type, approved_at FROM drivers WHERE status = 'approved' AND earnings_balance < 0 AND debt_reminded_on IS DISTINCT FROM $1", [today]);
  for (const d of rows) {
    const limit = dtools.debtLimit(s, d), owed = -d.earnings_balance;
    if (!limit || owed < limit / 2) continue;
    const mine = await db.one('UPDATE drivers SET debt_reminded_on = $1 WHERE user_id = $2 AND debt_reminded_on IS DISTINCT FROM $1 RETURNING user_id', [today, d.user_id]);
    if (!mine) continue;
    dtools.push(d.user_id, { app: 'driver', type: 'debt', tag: 'debt', title: `Pay today’s commission: ${ugx(owed)}`,
      body: owed >= limit ? 'Cash trips are paused until you pay. It takes a minute with Mobile Money.' : `Cash trips pause at ${ugx(limit)}. Pay by Mobile Money to keep them coming.` }, { ttl: 4 * 3600, urgency: 'normal' }).catch(() => {});
  }
}

// Trip messages are only needed for a while, in case of a lost item or a complaint.
const KEEP_MESSAGES_DAYS = 90;
const forgetMessages = () => db.query("DELETE FROM trip_messages WHERE created_at < NOW() - ($1 || ' days')::interval", [String(KEEP_MESSAGES_DAYS)]);

function every(ms, name, fn) {
  let running = false;
  setInterval(async () => {
    if (running) return;   // never two at once
    running = true;
    try { await fn(); } catch (e) { console.error(`upkeep ${name}:`, e.message); } finally { running = false; }
  }, ms);
}
function start() {
  const rain = async () => { if ((await getSettings()).dynamic.weather) await require('./surge').refreshRain(); };
  rain().catch(() => {}); every(10 * 60e3, 'weather', rain);
  const tick = Number(process.env.SWEEP_MS) || 15e3;
  every(tick, 'searches', rt.resumeSearches);
  every(tick, 'waiting riders', rt.tellWaiting);
  every(process.env.SWEEP_MS ? tick : 60e3, 'unpaid trips', remindUnpaid);
  every(process.env.SWEEP_MS ? tick : 5 * 60e3, 'cash claims', settleClaims);
  every(tick, 'paid-first rides', settleHolds);
  every(5 * 60e3, 'commission', () => remindDebt());
  every(6 * 3600e3, 'messages', forgetMessages);
}

module.exports = { start, remindDebt, remindUnpaid, settleClaims, settleHolds, KEEP_MESSAGES_DAYS };
