// Driver cash outs sent by Relworx ("send payment") to the driver's MTN or Airtel Mobile Money.
//
// A withdrawal goes pending -> sending -> paid, or -> failed (the money goes back to the driver's
// earnings). Only Relworx's own status check moves it on: the payout webhook and the background check
// just trigger that check. If Relworx can't be reached while sending, the payout stays "sending" and is
// looked up by our reference, so it is never sent twice. Relworx refusing outright (nothing sent) puts it
// back to "pending" with the reason, for an admin to retry or reject.
//
// Payouts come out of the Relworx business account's UGX wallet. RELWORX_PAYOUTS=off turns them off
// (admins then send by hand and mark paid, as before). RELWORX_AUTO_PAYOUT_MAX sends cash outs up to
// that amount without waiting for an admin (off by default).
const crypto = require('crypto');
const db = require('./db');
const payments = require('./payments');

const MIN = 500, MAX = 5000000;   // Relworx's UGX limits per payment
const available = () => payments.relworx() && !/^(off|false|0|no)$/i.test(process.env.RELWORX_PAYOUTS || '');
const autoMax = () => (available() ? Math.max(0, Number(process.env.RELWORX_AUTO_PAYOUT_MAX) || 0) : 0);
const REF = /^FLY-PAY-\d+-[0-9a-f]{8}$/;
const msisdn = (n) => {
  const d = String(n || '').replace(/\D/g, '').replace(/^256/, '').replace(/^0/, '');
  const p = '+256' + d;
  return payments.NET_PREFIX.mtn.test(p) || payments.NET_PREFIX.airtel.test(p) ? p : null;
};
const ugx = (n) => 'UGX ' + Number(n).toLocaleString('en-US');

// The driver's cash-out fee: free while they have free cash outs left in the last 7 days, otherwise
// pct of the amount plus the fixed part, rounded up to UGX 50 and never more than half of it.
async function quote(q, driverId, amount, cfg) {
  const c = cfg || { pct: 0, fixed: 0, freePerWeek: 0 };
  const used = c.freePerWeek ? (await q.one("SELECT COUNT(*)::int n FROM withdrawals WHERE driver_id = $1 AND driver_fee = 0 AND status NOT IN ('failed','rejected') AND created_at > NOW() - INTERVAL '7 days'", [driverId])).n : 0;
  const freeLeft = Math.max(0, c.freePerWeek - used);
  const raw = amount * (Number(c.pct) || 0) / 100 + (Number(c.fixed) || 0);
  const fee = freeLeft || !(amount > 0) ? 0 : Math.min(Math.floor(amount / 2), Math.ceil(raw / 50) * 50);
  return { fee, receive: Math.max(0, amount - fee), freeLeft, pct: Number(c.pct) || 0, fixed: Number(c.fixed) || 0 };
}
// What actually goes to the driver's phone.
const net = (w) => w.amount - (w.driver_fee || 0);

// Send one pending withdrawal. `by` is who sent it ('admin:<id>' or 'auto'). Returns the withdrawal,
// or { error } for the admin.
async function send(id, by) {
  if (!available()) return { error: 'Payouts through Relworx aren’t set up. Send it by hand and mark it paid.' };
  const ref = `FLY-PAY-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const w = await db.tx(async (t) => {
    const x = await t.one("SELECT * FROM withdrawals WHERE id = $1 AND status = 'pending' FOR UPDATE", [id]);
    if (!x) return null;
    if ((await t.one('SELECT frozen_at FROM company_state WHERE id = 1 FOR UPDATE')).frozen_at) return { error: 'Money going out is frozen. A super admin can turn it back on in Security.' };
    const phone = msisdn(x.momo_number);
    if (!phone) return { error: `${x.momo_number} isn’t an MTN or Airtel Uganda number. Ask the driver to fix their Mobile Money number, or reject it.` };
    if (net(x) < MIN || net(x) > MAX) return { error: `Mobile Money payouts must be between ${ugx(MIN)} and ${ugx(MAX)}.` };
    await t.query("UPDATE withdrawals SET status = 'sending', provider_ref = $1, provider_internal = NULL, message = NULL, sent_at = NOW(), checked_at = NULL, sent_by = $2 WHERE id = $3", [ref, by, id]);
    return { ...x, phone };
  });
  if (!w) return { error: 'This cash out was already handled.' };
  if (w.error) return w;
  let res;
  try {
    res = await payments.relworxCall('/api/mobile-money/send-payment', { method: 'POST', body: { account_no: payments.relworxAccount(), reference: ref, msisdn: w.phone, currency: 'UGX', amount: net(w), description: `Flytte driver cash out #${w.id}` } });
  } catch (e) {
    // Unknown whether Relworx got it: stay "sending"; the status check finds out by our reference.
    console.error('Relworx payout unreachable', w.id, e.message);
    await db.query("UPDATE withdrawals SET message = 'Waiting for Relworx to confirm.' WHERE id = $1", [w.id]);
    return one(w.id);
  }
  const d = res.data || {};
  if (res.status >= 400 || !d.success) {
    // Refused: nothing was sent. Back to pending so an admin can retry or reject.
    const why = String(d.message || `Relworx answered ${res.status}`).slice(0, 200);
    console.error('Relworx refused the payout', w.id, res.status, why);
    await db.query("UPDATE withdrawals SET status = 'pending', message = $2 WHERE id = $1 AND status = 'sending'", [w.id, `Not sent: ${why}`]);
    const back = await one(w.id);
    return { error: `Relworx didn’t send it: ${why}`, withdrawal: back };
  }
  if (d.internal_reference) await db.query('UPDATE withdrawals SET provider_internal = $1 WHERE id = $2', [String(d.internal_reference).slice(0, 80), w.id]);
  return one(w.id);
}

const one = (id) => db.one('SELECT * FROM withdrawals WHERE id = $1', [id]);

// Ask Relworx how a "sending" payout went and settle it. `done(w)` is told when it becomes paid or failed.
async function check(id, done) {
  const w = await one(id);
  if (!w || w.status !== 'sending' || !w.provider_ref) return w;
  let res;
  try { res = await payments.relworxCall(`/api/mobile-money/check-request-status?${new URLSearchParams({ internal_reference: w.provider_internal || w.provider_ref, account_no: payments.relworxAccount() })}`); }
  catch (e) { console.error('Relworx payout check failed', w.id, e.message); return w; }
  await db.query('UPDATE withdrawals SET checked_at = NOW() WHERE id = $1', [w.id]);
  const d = res.data || {};
  if (d.customer_reference && String(d.customer_reference) !== w.provider_ref) { console.error('Relworx payout status was for another request', w.id, d.customer_reference); return w; }
  const status = String(d.status || d.request_status || '').toLowerCase();
  if (d.success && status === 'success') {
    if (String(d.currency || 'UGX').toUpperCase() !== 'UGX' || Number(d.amount) !== net(w)) {
      console.error('Relworx payout amount did not match', w.id, d.currency, d.amount, net(w));
      await db.query("UPDATE withdrawals SET message = 'Relworx reported a different amount. Check it in Relworx before doing anything.' WHERE id = $1", [w.id]);
      return one(w.id);
    }
    const out = await db.tx(async (t) => {
      const x = await t.one("SELECT * FROM withdrawals WHERE id = $1 AND status = 'sending' FOR UPDATE", [w.id]);
      if (!x) return null;
      await t.query("UPDATE withdrawals SET status = 'paid', processed_at = NOW(), message = $2, fee = $3 WHERE id = $1", [w.id, d.provider_transaction_id ? `Mobile Money ref ${String(d.provider_transaction_id).slice(0, 60)}` : null, payments.feeOf(d)]);
      return { ...x, status: 'paid' };
    });
    if (out && done) done(out);
    return one(w.id);
  }
  if (status === 'failed' || status === 'cancelled' || status === 'declined') {
    const why = String(d.message || 'The Mobile Money payout didn’t go through.').slice(0, 200);
    const out = await db.tx(async (t) => {
      const x = await t.one("SELECT * FROM withdrawals WHERE id = $1 AND status = 'sending' FOR UPDATE", [w.id]);
      if (!x) return null;
      await t.query("UPDATE withdrawals SET status = 'failed', processed_at = NOW(), message = $2 WHERE id = $1", [w.id, why]);
      await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [x.amount, x.driver_id]);
      await t.query("INSERT INTO transactions(user_id, type, amount, note) VALUES ($1,'refund',$2,$3)", [x.driver_id, x.amount, 'Cash out didn’t go through, back in your balance']);
      return { ...x, status: 'failed', message: why };
    });
    if (out && done) done(out);
    return one(w.id);
  }
  return w;   // still processing
}

// Background: settle payouts that are still sending (every 15 s each at most).
async function checkSending(done) {
  if (!available()) return;
  const { rows } = await db.query("SELECT id FROM withdrawals WHERE status = 'sending' AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '15 seconds') ORDER BY sent_at LIMIT 25");
  for (const r of rows) await check(r.id, done).catch((e) => console.error('payout check', e.message));
}

// The payout webhook names our reference; look the withdrawal up and ask Relworx.
async function checkRef(ref, done) {
  if (!REF.test(String(ref || ''))) return null;
  const w = await db.one('SELECT id FROM withdrawals WHERE provider_ref = $1', [ref]);
  return w ? check(w.id, done) : null;
}

// The UGX balance on the Relworx account, which payouts come out of.
async function balance() {
  if (!available()) return null;
  try {
    const res = await payments.relworxCall(`/api/mobile-money/check-wallet-balance?${new URLSearchParams({ account_no: payments.relworxAccount(), currency: 'UGX' })}`);
    const d = res.data || {};
    return d.success && d.balance != null ? Number(d.balance) : null;
  } catch { return null; }
}

module.exports = { quote, net, available, autoMax, send, check, checkSending, checkRef, balance, msisdn, MIN, MAX };
