// Driver cash-outs paid automatically through Relworx "Send Payment" (MTN / Airtel Mobile Money).
//
// A driver asks to cash out (POST /driver/withdraw): the amount leaves their balance and waits as
// "pending". An admin then either sends it here, marks it paid after sending it by hand, or rejects it
// (the money goes back). Sending it here:
//   1. asks Relworx whose name the Mobile Money number is registered in, and compares it with the
//      driver's name (the AML/KYC policy: payouts only to a number in the driver's own name). If it
//      doesn't match, or can't be checked, the admin must confirm before anything is sent;
//   2. checks the Relworx wallet has enough money;
//   3. sends it, and the cash-out shows as "sending" until Relworx's own status check says how it went:
//      "paid", or "failed", when the amount goes back to the driver's balance. A webhook only triggers
//      that check; nothing is decided from what a webhook says.
const crypto = require('crypto');
const db = require('./db');
const payments = require('./payments');

const REF = /^FLY-PAY-\d+-[0-9a-f]{8}$/;
const newRef = () => `FLY-PAY-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
const ugx = (n) => `UGX ${Number(n).toLocaleString('en-UG')}`;
class PayoutError extends Error { constructor(message, extra) { super(message); Object.assign(this, extra); } }

// "AYEBALE ELIJAH" matches "Elijah Ayebale". A match needs two names in common, or every name the
// driver gave (when they gave only one). Order, case and punctuation don't matter.
function nameMatches(driverName, momoName) {
  const words = (s) => [...new Set(String(s || '').toUpperCase().replace(/[^A-Z\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1))];
  const a = words(driverName), b = new Set(words(momoName));
  if (!a.length || !b.size) return false;
  const common = a.filter((w) => b.has(w)).length;
  return common >= 2 || common === a.length;
}

// Whose name a number is registered in. { name } or { error } (never throws).
async function registeredName(msisdn) {
  try {
    const r = await payments.relworxCall('/api/mobile-money/validate', { method: 'POST', body: { msisdn } });
    const d = r.data || {};
    if (r.status < 400 && d.success && d.customer_name) return { name: String(d.customer_name).trim().slice(0, 120) };
    return { error: String(d.message || 'The number could not be checked.').slice(0, 200) };
  } catch (e) { return { error: 'Relworx could not be reached to check the number.' }; }
}

// The money in Flytte's Relworx wallet, in UGX, or null if Relworx doesn't say.
async function walletBalance() {
  if (!payments.relworx()) return null;
  try {
    const q = new URLSearchParams({ account_no: payments.relworxAccount(), currency: 'UGX' });
    const r = await payments.relworxCall(`/api/mobile-money/check-wallet-balance?${q}`);
    const n = Number((r.data || {}).balance);
    return r.status < 400 && r.data.success && Number.isFinite(n) ? n : null;
  } catch { return null; }
}

// Send a pending cash-out. `confirmName`: the admin has seen the registered name and wants to send anyway.
// Returns the updated withdrawal; throws PayoutError (with .needsConfirm and the names when it's the name check).
async function send(id, { confirmName = false } = {}) {
  if (!payments.relworx()) throw new PayoutError('Automatic payouts need Relworx (RELWORX_API_KEY and RELWORX_ACCOUNT_NO).');
  const w = await db.one(`SELECT w.*, u.name AS driver_name FROM withdrawals w JOIN users u ON u.id = w.driver_id WHERE w.id = $1`, [Number(id)]);
  if (!w || w.status !== 'pending') throw new PayoutError('This cash-out has already been processed.');
  if (!payments.MSISDN.test(w.momo_number)) throw new PayoutError('Payouts go only to MTN or Airtel Uganda numbers. Send this one by hand, or reject it.');
  if (w.amount < payments.RW_MIN || w.amount > payments.RW_MAX) throw new PayoutError(`Relworx sends between UGX 500 and 5,000,000 at a time. Send ${ugx(w.amount)} by hand, or reject it.`);

  const reg = await registeredName(w.momo_number);
  await db.query('UPDATE withdrawals SET momo_name = $1 WHERE id = $2', [reg.name || null, w.id]);
  if (reg.name) await db.query('UPDATE drivers SET momo_name = $1, momo_checked_at = NOW() WHERE user_id = $2 AND momo_number = $3', [reg.name, w.driver_id, w.momo_number]);
  const matches = !!reg.name && nameMatches(w.driver_name, reg.name);
  if (!matches && !confirmName) {
    throw new PayoutError(reg.name
      ? `${w.momo_number} is registered to ${reg.name}, not ${w.driver_name}.`
      : `The name on ${w.momo_number} couldn’t be checked (${reg.error})`, { needsConfirm: true, momoName: reg.name || null, driverName: w.driver_name });
  }

  const balance = await walletBalance();
  if (balance !== null && balance < w.amount) throw new PayoutError(`The Relworx wallet has ${ugx(balance)}, not enough to send ${ugx(w.amount)}. Top it up in the Relworx dashboard first.`);

  // Claim it, so two admins (or two clicks) can't send it twice.
  const ref = newRef();
  const claimed = await db.one("UPDATE withdrawals SET status = 'sending', tx_ref = $1, sent_at = NOW(), message = NULL, name_confirmed = $2 WHERE id = $3 AND status = 'pending' RETURNING *",
    [ref, !matches, w.id]);
  if (!claimed) throw new PayoutError('This cash-out has already been processed.');

  let res;
  try {
    res = await payments.relworxCall('/api/mobile-money/send-payment', { method: 'POST',
      body: { account_no: payments.relworxAccount(), reference: ref, msisdn: w.momo_number, currency: 'UGX', amount: w.amount, description: `Flytte driver cash-out #${w.id}` } });
  } catch (e) {
    // We don't know whether Relworx got it. It stays "sending"; the status check finds out (section below).
    console.error('Relworx send failed', e.message);
    await db.query("UPDATE withdrawals SET message = 'Waiting for Relworx to confirm.' WHERE id = $1", [w.id]);
    return db.one('SELECT * FROM withdrawals WHERE id = $1', [w.id]);
  }
  const d = res.data || {};
  if (res.status >= 400 || !d.success || !d.internal_reference) {
    // Refused outright: nothing was sent. Back to pending so it can be sent again, paid by hand or rejected.
    const message = String(d.message || `Relworx refused it (${res.status}).`).slice(0, 200);
    await db.query("UPDATE withdrawals SET status = 'pending', tx_ref = NULL, sent_at = NULL, message = $1 WHERE id = $2", [message, w.id]);
    throw new PayoutError(`Relworx didn’t send it: ${message}`);
  }
  return db.one('UPDATE withdrawals SET provider_internal = $1 WHERE id = $2 RETURNING *', [String(d.internal_reference).slice(0, 80), w.id]);
}

// Ask Relworx how a "sending" cash-out went. Returns 'paid', 'failed', or null (still going).
async function check(ref) {
  if (!REF.test(String(ref)) || !payments.relworx()) return null;
  const w = await db.one("SELECT * FROM withdrawals WHERE tx_ref = $1 AND status = 'sending'", [ref]);
  if (!w) return null;
  let res;
  try {
    const q = new URLSearchParams({ internal_reference: w.provider_internal || w.tx_ref, account_no: payments.relworxAccount() });
    res = await payments.relworxCall(`/api/mobile-money/check-request-status?${q}`);
  } catch (e) { console.error('Relworx payout check failed', e.message); return null; }
  await db.query('UPDATE withdrawals SET checked_at = NOW() WHERE id = $1', [w.id]);
  const d = res.data || {};
  const status = String(d.status || d.request_status || '').toLowerCase();

  if (d.success && status === 'success') {
    if (String(d.currency).toUpperCase() !== 'UGX' || Number(d.amount) !== w.amount) {
      // Something was sent, but not what we asked. Leave it for a person; never refund automatically.
      console.error('Relworx payout did not match', ref, d.currency, d.amount, w.amount);
      await db.query("UPDATE withdrawals SET status = 'review', message = $1 WHERE id = $2 AND status = 'sending'", [`Relworx sent ${d.currency} ${d.amount}; check the Relworx dashboard.`, w.id]);
      return null;
    }
    const done = await db.one("UPDATE withdrawals SET status = 'paid', processed_at = NOW(), message = NULL, provider_ref = $1 WHERE id = $2 AND status = 'sending' RETURNING id",
      [String(d.provider_transaction_id || '').slice(0, 80) || null, w.id]);
    return done ? 'paid' : null;
  }
  if (status === 'failed' || status === 'cancelled' || status === 'declined') {
    const message = String(d.message || 'Mobile Money didn’t accept it.').slice(0, 200);
    const refunded = await db.tx(async (t) => {
      const row = await t.one("UPDATE withdrawals SET status = 'failed', processed_at = NOW(), message = $1 WHERE id = $2 AND status = 'sending' RETURNING *", [message, w.id]);
      if (!row) return false;
      await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [w.amount, w.driver_id]);
      await t.query("INSERT INTO transactions(user_id, type, amount, note) VALUES ($1,'refund',$2,'Cash-out didn’t go through')", [w.driver_id, w.amount]);
      return true;
    });
    return refunded ? 'failed' : null;
  }
  // Relworx has no record of a send we couldn't confirm: it never arrived, so it can be sent again.
  if (res.status === 404 && !w.provider_internal && Date.now() - new Date(w.sent_at).getTime() > 10 * 60e3) {
    await db.query("UPDATE withdrawals SET status = 'pending', tx_ref = NULL, sent_at = NULL, message = 'Relworx never received it. Send it again.' WHERE id = $1 AND status = 'sending'", [w.id]);
  }
  return null;
}

// Background check of cash-outs that are on their way. `settled(withdrawal, 'paid' | 'failed')` tells the driver.
async function checkSending(settled) {
  if (!payments.relworx()) return;
  const { rows } = await db.query("SELECT tx_ref FROM withdrawals WHERE status = 'sending' AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '15 seconds') ORDER BY sent_at LIMIT 25");
  for (const r of rows) {
    const out = await check(r.tx_ref).catch((e) => { console.error('payout check', e.message); return null; });
    if (out && settled) settled(await db.one('SELECT * FROM withdrawals WHERE tx_ref = $1', [r.tx_ref]), out);
  }
}

module.exports = { send, check, checkSending, walletBalance, registeredName, nameMatches, PayoutError, REF };
