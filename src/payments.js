// Payments.
//   - MTN / Airtel Mobile Money through Relworx (RELWORX_API_KEY + RELWORX_ACCOUNT_NO): Relworx sends a
//     PIN prompt to the payer's phone; the payment stays "pending" until Relworx's own status check says
//     it succeeded. Its webhook and a background check only trigger that check; nothing is credited from
//     what a webhook says.
//   - Cards through Relworx's hosted Visa/Mastercard page whenever Relworx is set up (RELWORX_CARDS=off
//     turns them off). Relworx sends the payer back to /api/payments/relworx/return, and the
//     payment is confirmed by asking Relworx with our own reference.
//   - Mobile Money through Flutterwave Standard checkout (FLW_SECRET_KEY) only when Relworx isn't set up.
//     Cards are Relworx only.
// Without either, local development runs in DEMO mode (payments succeed instantly so every flow can be
// tested). A live server (DATABASE_URL set) never fakes payments. PAYMENTS_DEMO=true/false overrides this.
const crypto = require('crypto');
const db = require('./db');
const ledger = require('./ledger');

const FLW_KEY = process.env.FLW_SECRET_KEY || '';
const FLW_HASH = process.env.FLW_WEBHOOK_HASH || '';
const RW_KEY = process.env.RELWORX_API_KEY || '';
const RW_ACC = process.env.RELWORX_ACCOUNT_NO || '';
const RW_URL = (process.env.RELWORX_URL || 'https://payments.relworx.com').replace(/\/+$/, '');
const enabled = () => !!FLW_KEY;
const relworx = () => !!(RW_KEY && RW_ACC);
const relworxCards = () => relworx() && !/^(off|false|0|no)$/i.test(process.env.RELWORX_CARDS || '');   // on unless RELWORX_CARDS=off
const RW_MAX = 5000000;      // Relworx's per-payment limit in UGX, for Mobile Money and cards
const RW_CARD_MIN = 2000;    // Relworx's smallest card payment in UGX
const demo = () => {
  if (FLW_KEY || relworx()) return false;
  // Never on a live server, whatever PAYMENTS_DEMO says: fake payments there would be free money.
  if (process.env.DATABASE_URL || process.env.NODE_ENV === 'production') return false;
  if (process.env.PAYMENTS_DEMO === 'true') return true;
  if (process.env.PAYMENTS_DEMO === 'false') return false;
  return !process.env.DATABASE_URL && process.env.NODE_ENV !== 'production'; // same "live" rule as src/auth.js
};
// Can riders pay by Mobile Money / card or top up their wallet right now?
const available = () => enabled() || relworx() || demo();
const cards = () => relworxCards() || demo();   // cards are Relworx only
class PaymentsUnavailable extends Error {}

function newRef(prefix) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}
const refFor = (purpose) => newRef({ topup: 'FLY-TOP', debt: 'FLY-DBT', split: 'FLY-SPL', pass: 'FLY-PAS', company: 'FLY-BIZ', company_topup: 'FLY-BIZ', capital: 'FLY-CAP' }[purpose] || 'FLY-TRP');
const describe = (purpose, tripId) => ({ topup: 'Flytte wallet top-up', debt: 'Flytte commission', split: 'Share of a Flytte trip', pass: 'Flytte Pass', company: 'Flytte for Business bill', company_topup: 'Flytte for Business wallet', capital: 'Money added to Flytte' }[purpose] || `Flytte trip ${tripId}`);
const ugx = (n) => 'UGX ' + Number(n).toLocaleString('en-US');

// `payer`: someone other than the account holder pays (a friend's share of a split fare).
// The number the payer chose for this payment ("network" is mtn or airtel; the number must be on it).
// It's remembered as their Mobile Money number. Paying once this way never changes the default way to pay (cash). Returns { phone } (null when none was sent) or { error }.
const NET_PREFIX = { mtn: /^\+2567[678]\d{7}$/, airtel: /^\+2567[045]\d{7}$/ };
async function chosenPhone(user, body) {
  const b = body || {};
  if (!b.phone) return { phone: null };
  const d = String(b.phone).replace(/\D/g, '').replace(/^256/, '').replace(/^0/, '');
  const phone = /^7\d{8}$/.test(d) ? '+256' + d : null;
  const net = b.network === 'airtel' ? 'airtel' : b.network === 'mtn' ? 'mtn' : null;
  if (!phone) return { error: 'Enter a Ugandan mobile number, e.g. 0772 123456.' };
  if (net && !NET_PREFIX[net].test(phone)) return { error: net === 'mtn' ? 'That isn’t an MTN number. MTN numbers start with 076, 077 or 078.' : 'That isn’t an Airtel number. Airtel numbers start with 070, 074 or 075.' };
  if (!NET_PREFIX.mtn.test(phone) && !NET_PREFIX.airtel.test(phone)) return { error: 'Mobile Money works with MTN and Airtel Uganda numbers.' };
  const pref = NET_PREFIX.mtn.test(phone) ? 'mtn' : 'airtel';
  await db.query("UPDATE users SET pay_phone = $1, pay_pref = CASE WHEN pay_pref IN ('mtn','airtel') THEN $2 ELSE pay_pref END WHERE id = $3", [phone, pref, user.id]);
  user.pay_phone = phone;
  return { phone };
}

async function createCheckout({ user, amount, purpose, tripId, method, baseUrl, payer, companyId, phone }) {
  amount = Math.round(amount);
  if (!available()) throw new PaymentsUnavailable('Mobile Money and card payments aren’t available yet. Pay with cash for now.');
  if (!(amount > 0)) throw new PaymentsUnavailable('Nothing to pay.');
  if (method === 'card' && !cards()) throw new PaymentsUnavailable('Card payments aren’t available yet. Pay with MTN or Airtel Mobile Money.');
  if (method === 'card' && relworxCards()) return relworxCardSession({ user, amount, purpose, tripId, companyId });
  if (method !== 'card' && relworx()) return relworxRequest({ user, amount, purpose, tripId, payer: payer || (phone ? { phone, name: user.name } : null), companyId });
  const tx_ref = refFor(purpose);
  await db.query(
    'INSERT INTO payments(tx_ref, user_id, purpose, trip_id, amount, payer_name, company_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [tx_ref, user.id, purpose, tripId || null, amount, payer ? payer.name : null, companyId || null]
  );

  if (demo()) {
    await applyPayment(tx_ref, 'demo');
    return { demo: true, tx_ref, status: 'successful' };
  }

  const body = {
    tx_ref,
    amount,
    currency: 'UGX',
    redirect_url: `${baseUrl}/api/payments/callback`,
    payment_options: 'mobilemoneyuganda',
    customer: payer ? {
      email: `${payer.phone.replace('+', '')}@riders.flytte.app`,
      phonenumber: payer.phone,
      name: payer.name,
    } : {
      email: user.email || `${user.phone.replace('+', '')}@riders.flytte.app`,
      phonenumber: user.phone,
      name: user.name,
    },
    customizations: {
      title: 'Flytte',
      description: purpose === 'topup' ? 'Flytte wallet top-up' : purpose === 'debt' ? 'Flytte commission payment' : purpose === 'split' ? 'Your share of a Flytte trip' : purpose === 'pass' ? 'Flytte Pass, 30 days' : purpose === 'company' ? 'Flytte for Business statement' : `Flytte trip #${tripId}`,
    },
  };
  const r = await fetch('https://api.flutterwave.com/v3/payments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${FLW_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.status !== 'success' || !data.data || !data.data.link) {
    await db.query("UPDATE payments SET status = 'failed' WHERE tx_ref = $1 AND status = 'pending'", [tx_ref]);
    console.error('Flutterwave checkout failed', r.status, data.message);
    throw new PaymentsUnavailable('We couldn’t start the payment. Try again in a moment, or pay with cash.');
  }
  return { demo: false, tx_ref, link: data.data.link };
}

// Confirm with Flutterwave directly — never trust the redirect alone.
// again: ask even about one already marked failed (the admin's "Ask Relworx").
async function verifyAndApply(tx_ref, { again = false } = {}) {
  const p = await db.one('SELECT * FROM payments WHERE tx_ref = $1', [tx_ref]);
  if (!p) return { ok: false, reason: 'unknown payment' };
  if (p.status === 'successful') return { ok: true, payment: p };
  if (p.provider === 'relworx' || p.provider === 'relworx_card') return relworxVerify(p, again);
  if (!enabled()) return { ok: false, reason: 'payments disabled' };

  let data;
  try {
    const r = await fetch(`https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(tx_ref)}`, {
      headers: { Authorization: `Bearer ${FLW_KEY}` },
    });
    data = await r.json().catch(() => ({}));
  } catch (e) {
    console.error('Flutterwave verify failed', e.message);
    return { ok: false, reason: 'unreachable' }; // stays pending; the webhook or a retry confirms it later
  }
  const d = data.data || {};
  if (data.status === 'success' && d.status === 'successful' && d.currency === 'UGX' && Number(d.amount) >= p.amount) {
    const payment = await applyPayment(tx_ref, String(d.id));
    return { ok: true, payment };
  }
  if (d.status === 'failed') await db.query("UPDATE payments SET status = 'failed' WHERE tx_ref = $1 AND status = 'pending'", [tx_ref]);
  return { ok: false, reason: d.status || 'not confirmed' };
}

// Idempotent: safe to call from the redirect AND the webhook.
async function applyPayment(tx_ref, providerRef) {
  return db.tx(async (t) => {
    const p = await t.one('SELECT * FROM payments WHERE tx_ref = $1 FOR UPDATE', [tx_ref]);
    if (!p || p.status === 'successful') return p;
    await t.query("UPDATE payments SET status = 'successful', provider_ref = $1 WHERE tx_ref = $2", [providerRef, tx_ref]);
    let outcome = null;
    if (p.purpose === 'topup') {
      await ledger.creditWallet(t, p.user_id, p.amount, `Top-up ${tx_ref}`);
    } else if (p.purpose === 'debt') {
      // A driver paying the commission owed on cash trips.
      await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [p.amount, p.user_id]);
      await t.query("INSERT INTO transactions(user_id, type, amount, note) VALUES ($1,'debt_payment',$2,$3)", [p.user_id, p.amount, `Paid to Flytte by Mobile Money (${tx_ref})`]);
    } else if (p.purpose === 'split') {
      // A friend's share of a split fare goes into the rider's wallet; the trip itself is paid as usual.
      await ledger.creditWallet(t, p.user_id, p.amount, `Split from ${p.payer_name || 'a friend'} (trip #${p.trip_id})`);
      await t.query('UPDATE fare_splits SET paid = paid + 1 WHERE trip_id = $1', [p.trip_id]);
    } else if (p.purpose === 'pass') {
      await t.query("INSERT INTO transactions(user_id, type, amount, note) VALUES ($1,'pass',0,$2)", [p.user_id, `Flytte Pass paid by Mobile Money (${tx_ref})`]);
      await require('./pass').grant(t, p.user_id, p.amount, 'momo');
    } else if (p.purpose === 'company' || p.purpose === 'company_topup') {
      await require('./business').applyPayment(t, p);
    } else if (p.purpose === 'capital') {
      // Flytte's own money: it's in the Relworx balance now, and nobody's wallet changes (src/companymoney.js).
    } else if (p.purpose === 'trip' && p.trip_id) {
      const trip = await t.one('SELECT status, payment_status FROM trips WHERE id = $1 FOR UPDATE', [p.trip_id]);
      if (trip && trip.status === 'completed' && trip.payment_status !== 'paid') await ledger.markTripPaid(t, p.trip_id);
      else if (trip && await ledger.holdForTrip(t, p.trip_id, p.amount)) outcome = 'held';   // paid before the ride: now look for a driver
      // Already paid another way (cash, wallet, or a second Mobile Money prompt), or no longer booked: the money is theirs.
      else {
        outcome = 'wallet';
        await ledger.creditWallet(t, p.user_id, p.amount, trip && ['cancelled', 'no_drivers'].includes(trip.status) ? `Trip #${p.trip_id} wasn’t booked. Your payment is in your wallet (${tx_ref})` : `Trip #${p.trip_id} was already paid. Your payment is in your wallet (${tx_ref})`);
      }
    }
    return { ...p, status: 'successful', newly: true, outcome };
  });
}

// Flutterwave signs webhooks with the secret hash set in its dashboard.
// ---------- Relworx (MTN / Airtel Mobile Money) ----------
const MSISDN = /^\+256(7\d{8})$/;   // Relworx collects UGX from Ugandan MTN and Airtel numbers
async function relworxCall(path, { method = 'GET', body } = {}) {
  const r = await fetch(RW_URL + path, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/vnd.relworx.v2', Authorization: `Bearer ${RW_KEY}` },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

// Send the PIN prompt. Returns { pending, tx_ref, phone, amount }: the app then waits for the status.
async function relworxRequest({ user, amount, purpose, tripId, payer, companyId }) {
  const phone = String((payer && payer.phone) || user.pay_phone || user.phone || '');
  if (!MSISDN.test(phone)) throw new PaymentsUnavailable('Mobile Money needs a Ugandan MTN or Airtel number, e.g. 0772 123456. Change it in Payment methods.');
  if (amount < 500) throw new PaymentsUnavailable('Mobile Money payments start at UGX 500.');
  if (amount > RW_MAX) throw new PaymentsUnavailable(`Mobile Money payments go up to ${ugx(RW_MAX)}. Pay in parts, or pay with cash.`);
  const tx_ref = refFor(purpose);
  await db.query(
    "INSERT INTO payments(tx_ref, user_id, purpose, trip_id, amount, payer_name, company_id, provider, phone) VALUES ($1,$2,$3,$4,$5,$6,$7,'relworx',$8)",
    [tx_ref, user.id, purpose, tripId || null, amount, payer ? payer.name : null, companyId || null, phone]
  );
  const description = describe(purpose, tripId);
  let res;
  try { res = await relworxCall('/api/mobile-money/request-payment', { method: 'POST', body: { account_no: RW_ACC, reference: tx_ref, msisdn: phone, currency: 'UGX', amount, description } }); }
  catch (e) {
    console.error('Relworx request failed', e.message);
    await db.query("UPDATE payments SET status = 'failed', message = 'unreachable' WHERE tx_ref = $1", [tx_ref]);
    throw new PaymentsUnavailable('We couldn’t reach Mobile Money just now. Try again in a moment, or pay with cash.');
  }
  const d = res.data || {};
  if (res.status >= 400 || !d.success || !d.internal_reference) {
    console.error('Relworx refused the payment request', res.status, d.message);
    await db.query("UPDATE payments SET status = 'failed', message = $2 WHERE tx_ref = $1", [tx_ref, String(d.message || res.status).slice(0, 200)]);
    throw new PaymentsUnavailable(res.status === 429 ? 'Too many payment prompts to this number. Wait 10 minutes and try again.' : 'We couldn’t send the Mobile Money prompt. Check the number and try again, or pay with cash.');
  }
  await db.query('UPDATE payments SET provider_internal = $1 WHERE tx_ref = $2', [String(d.internal_reference).slice(0, 80), tx_ref]);
  return { pending: true, tx_ref, phone, amount };
}

// The PIN prompt for a Mobile Money trip goes out by itself the moment the trip ends: the rider chose
// Mobile Money when they booked, so they only approve it on their phone. If it can't be sent, the reason is
// kept on a failed payment, and the rider's screen shows it with "Try again".
const autoPrompts = (t) => relworx() && t.payment_method === 'momo' && !t.merchant && !t.prepaid && t.payment_status !== 'paid';
// Mobile Money is paid before a driver is asked. (Cards, and trips booked before this, are paid at the end.)
const payFirst = (method) => method === 'momo' && relworx();
async function autoPrompt(t) {
  if (!autoPrompts(t)) return;
  const user = await db.one('SELECT * FROM users WHERE id = $1', [t.rider_id]);
  const amount = Math.round(t.fare - (t.discount || 0) + (t.goods_total || 0));
  try { await createCheckout({ user, amount, purpose: 'trip', tripId: t.id, method: 'momo' }); }
  catch (e) {
    if (!(e instanceof PaymentsUnavailable)) console.error('auto prompt', e.message);
    const tried = await db.one("SELECT tx_ref FROM payments WHERE trip_id = $1 AND purpose = 'trip'", [t.id]);
    if (!tried) await db.query("INSERT INTO payments(tx_ref, user_id, purpose, trip_id, amount, status, message, provider) VALUES ($1,$2,'trip',$3,$4,'failed',$5,'flytte')", [refFor('trip'), user.id, t.id, amount, e instanceof PaymentsUnavailable ? e.message : 'unreachable']);
  }
}
// A prompt sent in the last minute to the same number is still on the phone: use it instead of another one.
async function freshPrompt(tripId, phone) {
  const p = await db.one("SELECT * FROM payments WHERE trip_id = $1 AND purpose = 'trip' AND provider = 'relworx' AND status = 'pending' AND provider_internal IS NOT NULL AND created_at > NOW() - INTERVAL '60 seconds' ORDER BY created_at DESC LIMIT 1", [tripId]);
  return p && (!phone || p.phone === phone) ? { pending: true, tx_ref: p.tx_ref, phone: p.phone, amount: p.amount } : null;
}
// How the latest prompt for a finished, unpaid Mobile Money trip is going (loadTrip's pay_last), for both apps.
const PROMPT_SECS = 180;   // after this without an answer, offer to send it again
const FAILED = 'The payment didn’t go through. Check your balance and PIN, then try again.';
function promptState(t) {
  if (!['completed', 'awaiting_payment'].includes(t.status) || t.payment_status === 'paid' || t.payment_method !== 'momo') return null;
  const p = t.pay_last;
  if (!p) return t.status === 'completed' && autoPrompts(t) && Date.now() - new Date(t.completed_at).getTime() < 30e3 ? { state: 'sending' } : null;
  if (p.status === 'pending') return { state: p.age < PROMPT_SECS ? 'waiting' : 'stale', secs: Math.max(0, Math.round(PROMPT_SECS - p.age)), txRef: p.ref, phone: p.phone };
  if (p.status === 'expired') return { state: 'stale', phone: p.phone };
  if (p.status === 'failed') return { state: 'failed', phone: p.phone, message: p.provider === 'flytte' && p.message !== 'unreachable' ? p.message : p.message === 'unreachable' ? 'We couldn’t reach Mobile Money just now. Try again in a moment.' : FAILED };
  return null;
}
// Told whenever a trip's payment fails, so both screens follow.
let tripPaymentFailed = () => {};
const onTripPaymentFailed = (fn) => { tripPaymentFailed = fn; };

// Card payment: Relworx gives a link to its own Visa/Mastercard page, which the app opens; Relworx sends the payer back to /api/payments/relworx/return (set as "Auto Return" on the
// business account), and the webhook and background check confirm it too.
async function relworxCardSession({ user, amount, purpose, tripId, companyId }) {
  if (amount < RW_CARD_MIN) throw new PaymentsUnavailable(`Card payments start at ${ugx(RW_CARD_MIN)}.`);
  if (amount > RW_MAX) throw new PaymentsUnavailable(`Card payments go up to ${ugx(RW_MAX)}.`);
  const tx_ref = refFor(purpose);
  await db.query(
    "INSERT INTO payments(tx_ref, user_id, purpose, trip_id, amount, company_id, provider) VALUES ($1,$2,$3,$4,$5,$6,'relworx_card')",
    [tx_ref, user.id, purpose, tripId || null, amount, companyId || null]
  );
  let res;
  try { res = await relworxCall('/api/visa/request-session', { method: 'POST', body: { account_no: RW_ACC, reference: tx_ref, currency: 'UGX', amount, description: describe(purpose, tripId) } }); }
  catch (e) {
    console.error('Relworx card session failed', e.message);
    await db.query("UPDATE payments SET status = 'failed', message = 'unreachable' WHERE tx_ref = $1", [tx_ref]);
    throw new PaymentsUnavailable('We couldn’t open the card payment just now. Try again in a moment, or pay another way.');
  }
  const d = res.data || {};
  if (res.status >= 400 || !d.success || !/^https:\/\/[^/]*relworx\.com\//.test(String(d.payment_url || ''))) {
    console.error('Relworx refused the card session', res.status, d.message);
    await db.query("UPDATE payments SET status = 'failed', message = $2 WHERE tx_ref = $1", [tx_ref, String(d.message || res.status).slice(0, 200)]);
    throw new PaymentsUnavailable('We couldn’t open the card payment. Try again, or pay with Mobile Money.');
  }
  return { demo: false, tx_ref, link: d.payment_url };
}

// The name registered to a Mobile Money number, so the payer can see the prompt goes to the right person.
// Only MTN and Airtel Uganda. Returns { name } (null when Relworx can't say) or { invalid: true }.
const nameCache = new Map();
async function momoName(phone) {
  if (!NET_PREFIX.mtn.test(phone) && !NET_PREFIX.airtel.test(phone)) return { invalid: true };
  if (!relworx()) return { name: null };
  const hit = nameCache.get(phone);
  if (hit && hit.at > Date.now() - 864e5) return hit.out;
  let res;
  try { res = await relworxCall('/api/mobile-money/validate', { method: 'POST', body: { msisdn: phone } }); }
  catch { return { name: null }; }
  const d = res.data || {};
  let out = { name: null };
  if (d.success && d.customer_name) out = { name: String(d.customer_name).trim().slice(0, 80) };
  else if (res.status === 422 || res.status === 404 || (res.status === 400 && /invalid|not registered|not found/i.test(String(d.message || '')))) out = { invalid: true };
  else return out;   // 401/403/5xx: say nothing, and ask again next time
  nameCache.set(phone, { at: Date.now(), out });
  if (nameCache.size > 5000) nameCache.delete(nameCache.keys().next().value);
  return out;
}

// Ask Relworx how the payment went. Only its "success" in UGX for at least the amount asked credits anything.
// A prompt can be paid after we stopped waiting (expired), or reach the phone although our request to
// Relworx got no answer (unreachable). Both are still asked about, so money that was paid is never lost.
const openEnded = (p) => p.status === 'expired' || (p.status === 'failed' && p.message === 'unreachable');
async function relworxVerify(p, again) {
  if (p.status !== 'pending' && !again && !openEnded(p)) return { ok: false, reason: p.status, message: p.message };
  const card = p.provider === 'relworx_card';
  // A card session gives back no reference of its own: Relworx looks it up by ours ("or customer reference").
  const ref = p.provider_internal || (card || p.status !== 'pending' ? p.tx_ref : null);
  if (!ref) return { ok: false, reason: 'pending' };
  let res;
  try { res = await relworxCall(`/api/mobile-money/check-request-status?${new URLSearchParams({ internal_reference: ref, account_no: RW_ACC })}`); }
  catch (e) { console.error('Relworx status check failed', e.message); return { ok: false, reason: 'unreachable' }; }
  await db.query('UPDATE payments SET checked_at = NOW() WHERE tx_ref = $1', [p.tx_ref]);
  let d = res.data || {};
  // Never let another payment's answer stand for this one.
  if (d.customer_reference && String(d.customer_reference) !== p.tx_ref) {
    console.error('Relworx status was for another payment', p.tx_ref, d.customer_reference);
    return { ok: false, reason: 'pending' };
  }
  // Cards: if the status check doesn't know our reference, look for it in the account's recent transactions.
  if (card && !(d.success && (d.status || d.request_status))) {
    try {
      const list = await relworxCall(`/api/payment-requests/transactions?${new URLSearchParams({ account_no: RW_ACC })}`);
      const tx = ((list.data || {}).transactions || []).find((x) => x && x.customer_reference === p.tx_ref && x.transaction_type !== 'payout');
      if (!tx) return { ok: false, reason: 'pending' };
      d = { success: true, status: tx.status, currency: tx.currency, amount: tx.amount, message: tx.status === 'failed' ? 'The card payment didn’t go through.' : '' };
    } catch (e) { console.error('Relworx transactions failed', e.message); return { ok: false, reason: 'unreachable' }; }
  }
  const status = String(d.status || d.request_status || '').toLowerCase();
  if (d.success && status === 'success') {
    if (String(d.currency).toUpperCase() !== 'UGX' || Number(d.amount) < p.amount) {
      console.error('Relworx payment did not match', p.tx_ref, d.currency, d.amount, p.amount);
      await db.query("UPDATE payments SET status = 'failed', message = 'amount mismatch' WHERE tx_ref = $1 AND status <> 'successful'", [p.tx_ref]);
      return { ok: false, reason: 'failed', message: 'The payment didn’t match. Contact Flytte support.' };
    }
    const fee = feeOf(d);
    if (fee != null) await db.query('UPDATE payments SET fee = $1 WHERE tx_ref = $2', [fee, p.tx_ref]);
    const payment = await applyPayment(p.tx_ref, String(d.provider_transaction_id || d.internal_reference || p.provider_internal || p.tx_ref));
    return { ok: true, payment };
  }
  if (status === 'failed' || status === 'cancelled' || status === 'declined') {
    const message = String(d.message || 'The payment didn’t go through.').slice(0, 200);
    await db.query("UPDATE payments SET status = 'failed', message = $2 WHERE tx_ref = $1 AND status <> 'successful'", [p.tx_ref, message]);
    if (p.purpose === 'trip' && p.trip_id) tripPaymentFailed(p.trip_id);
    return { ok: false, reason: 'failed', message };
  }
  return { ok: false, reason: 'pending' };
}

// Relworx's fee for a transaction ("charge" in its status answer), in whole UGX; null when it doesn't say.
const feeOf = (d) => { const n = Number(d && d.charge); return d && d.charge != null && d.charge !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n) : null; };

// Fees for payments confirmed before fees were recorded (or confirmed by the card fallback, which
// doesn't carry one): ask Relworx again, a few at a time, at most every 10 minutes per payment.
async function backfillFees() {
  const { rows } = await db.query(`SELECT tx_ref, provider, provider_internal FROM payments
    WHERE provider IN ('relworx','relworx_card') AND status = 'successful' AND fee IS NULL AND created_at > NOW() - INTERVAL '60 days'
      AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '10 minutes') ORDER BY created_at DESC LIMIT 5`);
  for (const p of rows) {
    const ref = p.provider_internal || p.tx_ref;
    let res;
    try { res = await relworxCall(`/api/mobile-money/check-request-status?${new URLSearchParams({ internal_reference: ref, account_no: RW_ACC })}`); }
    catch { return; }
    await db.query('UPDATE payments SET checked_at = NOW() WHERE tx_ref = $1', [p.tx_ref]);
    const d = res.data || {};
    if (d.customer_reference && String(d.customer_reference) !== p.tx_ref) continue;
    const fee = feeOf(d);
    if (d.success && fee != null) await db.query('UPDATE payments SET fee = $1 WHERE tx_ref = $2 AND fee IS NULL', [fee, p.tx_ref]);
  }
}

// Background check: pending Relworx payments are confirmed even if the app was closed; ones that never
// finish are given up on after 30 minutes. `settled(payment)` tells the app.
async function checkPending(settled) {
  if (!relworx()) return;
  await db.query("UPDATE payments SET status = 'expired' WHERE provider IN ('relworx','relworx_card') AND status = 'pending' AND created_at < NOW() - INTERVAL '30 minutes'");
  const { rows } = await db.query("SELECT tx_ref FROM payments WHERE provider IN ('relworx','relworx_card') AND status = 'pending' AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '15 seconds') ORDER BY created_at LIMIT 25");
  // The ones we stopped waiting for: often at first, then every 10 minutes for a day.
  const { rows: late } = await db.query(`SELECT tx_ref FROM payments WHERE provider IN ('relworx','relworx_card') AND (status = 'expired' OR (status = 'failed' AND message = 'unreachable')) AND created_at > NOW() - INTERVAL '1 day'
    AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '10 minutes' OR (created_at > NOW() - INTERVAL '10 minutes' AND checked_at < NOW() - INTERVAL '30 seconds')) ORDER BY checked_at NULLS FIRST LIMIT 10`);
  for (const r of [...rows, ...late]) {
    const out = await verifyAndApply(r.tx_ref).catch((e) => { console.error('payment check', e.message); return null; });
    if (out && out.ok && out.payment && out.payment.newly && settled) settled(out.payment);
  }
  await backfillFees().catch((e) => console.error('fee backfill', e.message));
}

function webhookAuthentic(req) {
  const got = Buffer.from(String(req.headers['verif-hash'] || ''));
  const want = Buffer.from(FLW_HASH);
  return FLW_HASH.length > 0 && got.length === want.length && crypto.timingSafeEqual(got, want);
}

module.exports = { feeOf, refFor, relworxCall, relworxAccount: () => RW_ACC, NET_PREFIX, chosenPhone, enabled, relworx, relworxCards, momoName, cards, checkPending, payFirst, autoPrompts, autoPrompt, freshPrompt, promptState, onTripPaymentFailed, demo, available, PaymentsUnavailable, createCheckout, verifyAndApply, webhookAuthentic, _applyPayment: applyPayment };
