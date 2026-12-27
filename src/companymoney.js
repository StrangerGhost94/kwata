// Flytte's own money: how much of the Relworx balance is really Flytte's, adding to it and taking it out.
//
// Adding is an ordinary Mobile Money payment (purpose 'capital'): someone approves it with their PIN, and it
// counts once Relworx confirms. No wallet changes, so it's simply Flytte's.
//
// A withdrawal goes waiting (one hour, anyone who is a super admin can cancel) -> sending -> paid or failed.
// The rules for sending are the same as for driver cash outs (src/payouts.js): our reference is saved before
// Relworx is called, a lost answer stays "sending" and is looked up by that reference, so it's never sent twice,
// and only Relworx's own status check says "paid". Bank withdrawals are made in Relworx and recorded here.
const crypto = require('crypto');
const db = require('./db');
const payments = require('./payments');
const payouts = require('./payouts');
const { alert } = require('./stepup');

const { MIN, MAX } = payouts, MAX_LIMIT = 50000000, FEE_GUESS = 0.03;
const HOLD = 3600e3, DAY = 24 * 3600e3;   // the hour before money goes; the day before a new number or a higher limit counts
const REF = /^FLY-COM-\d+-[0-9a-f]{8}$/;
const ugx = (n) => 'UGX ' + Number(n).toLocaleString('en-US');
const LIVE_ST = "('waiting','sending')";
const dayStart = () => { const d = new Date(Date.now() + 3 * 3600e3); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - 3 * 3600e3); };   // midnight in Kampala
const one = (id) => db.one('SELECT * FROM company_withdrawals WHERE id = $1', [id]);

async function state(q = db) {
  const s = await q.one('SELECT * FROM company_state WHERE id = 1');
  const due = s.next_limit != null && new Date(s.next_limit_at).getTime() <= Date.now();
  return { limit: due ? s.next_limit : s.daily_limit, nextLimit: due ? null : s.next_limit, nextLimitAt: due ? null : s.next_limit_at, frozenAt: s.frozen_at, frozenBy: s.frozen_by };
}

// What people are owed, and what's left for Flytte. `skip`: leave this withdrawal out (it's the one being sent).
async function position(q = db, balance, skip = 0) {
  if (balance === undefined) balance = await payouts.balance().catch(() => null);
  const m = await q.one(`SELECT
      (SELECT COALESCE(SUM(wallet_balance),0)::bigint FROM users WHERE wallet_balance > 0) AS wallets,
      (SELECT COALESCE(SUM(prepaid),0)::bigint FROM trips WHERE prepaid > 0) AS prepaid,
      (SELECT COALESCE(SUM(wallet_balance),0)::bigint FROM companies WHERE wallet_balance > 0) AS business,
      (SELECT COALESCE(SUM(earnings_balance),0)::bigint FROM drivers WHERE earnings_balance > 0) AS drivers,
      (SELECT COALESCE(SUM(amount - driver_fee),0)::bigint FROM withdrawals WHERE status IN ('pending','sending')) AS cashouts,
      (SELECT COALESCE(SUM(amount),0)::bigint FROM payments WHERE status = 'pending' AND purpose <> 'capital') AS checking,
      (SELECT COALESCE(SUM(amount),0)::bigint FROM company_withdrawals WHERE status IN ${LIVE_ST} AND id <> $1) AS queued,
      (SELECT COALESCE(SUM(fee),0)::bigint FROM withdrawals WHERE status = 'paid' AND fee IS NOT NULL) AS "feePaid",
      (SELECT COALESCE(SUM(amount - driver_fee),0)::bigint FROM withdrawals WHERE status = 'paid' AND fee IS NOT NULL) AS "feeOn"`, [skip]);
  const n = (k) => Number(m[k]) || 0;
  // Relworx charges for every payment out: its real rate once there have been some, never less than the guess.
  const rate = Math.min(0.1, Math.max(FEE_GUESS, n('feeOn') ? n('feePaid') / n('feeOn') : 0));
  const riders = n('wallets') + n('prepaid'), drivers = n('drivers') + n('cashouts');
  const fees = Math.ceil((drivers + n('queued')) * rate);
  const held = riders + n('business') + drivers + n('checking') + n('queued') + fees;
  const left = balance == null ? null : balance - held;
  return { balance, riders, business: n('business'), drivers, checking: n('checking'), queued: n('queued'), fees, held, left, canTake: left == null ? 0 : Math.max(0, Math.floor(left / (1 + rate))) };
}
const usedToday = async (q) => Number((await q.one("SELECT COALESCE(SUM(amount),0)::bigint n FROM company_withdrawals WHERE kind = 'momo' AND status IN ('waiting','sending','paid') AND created_at >= $1", [dayStart()])).n);

async function overview() {
  const [s, pos, used, accounts, list, all, ins, inAll] = await Promise.all([state(), position(), usedToday(db),
    db.query('SELECT * FROM company_accounts WHERE removed_at IS NULL ORDER BY id'), db.query('SELECT * FROM company_withdrawals ORDER BY id DESC LIMIT 100'),
    db.one("SELECT COALESCE(SUM(amount),0)::bigint n, COALESCE(SUM(fee),0)::bigint fees FROM company_withdrawals WHERE status IN ('paid','recorded')"),
    db.query("SELECT p.tx_ref, p.amount, p.fee, p.status, p.provider, p.phone, p.payer_name, p.note, p.message, p.created_at, u.name AS by_name FROM payments p JOIN users u ON u.id = p.user_id WHERE p.purpose = 'capital' ORDER BY p.created_at DESC LIMIT 100"),
    db.one("SELECT COALESCE(SUM(amount),0)::bigint n FROM payments WHERE purpose = 'capital' AND status = 'successful'")]);
  return { ...s, ...pos, usedToday: used, leftToday: Math.max(0, s.limit - used), takenAll: Number(all.n), addedAll: Number(inAll.n), canAdd: canAdd(), addMin: ADD_MIN, addMax: MAX, min: MIN, max: MAX, available: payouts.available(),
    accounts: accounts.rows.map((a) => ({ id: a.id, label: a.label, phone: a.phone, holder: a.holder, addedAt: a.created_at, usableAt: a.usable_at, ready: new Date(a.usable_at).getTime() <= Date.now() })),
    withdrawals: list.rows.map(view), added: ins.rows.map(viewIn) };
}
const view = (w) => ({ id: w.id, kind: w.kind, label: w.label, phone: w.phone, amount: w.amount, reason: w.reason, status: w.status, by: w.created_name, at: w.created_at, sendAfter: w.send_after, sentAt: w.sent_at, doneAt: w.processed_at, fee: w.fee, message: w.message, endedBy: w.ended_by });

const viewIn = (p) => ({ ref: p.tx_ref, kind: p.provider === 'bank' ? 'bank' : 'momo', label: p.payer_name, phone: p.phone, amount: p.amount, reason: p.note, status: p.status, by: p.by_name, at: p.created_at, fee: p.fee, message: p.status === 'successful' || p.message === 'unreachable' ? null : p.message });

// ---------- Adding money ----------
const ADD_MIN = 500, canAdd = () => payments.relworx() || payments.demo();
// Sends the PIN prompt to that phone. The answer is what K.awaitPayment waits on.
async function add(user, { amount, phone, label, note }) {
  const out = await payments.createCheckout({ user, amount, purpose: 'capital', method: 'momo', payer: { phone, name: label } });
  if (note) await db.query('UPDATE payments SET note = $1 WHERE tx_ref = $2', [note, out.tx_ref]);
  return out;
}
const added = (p) => alert(`${ugx(p.amount)} was added to Flytte${p.phone ? ` from ${p.phone}` : ''}.`);
async function recordIn(user, { amount, label, reason, fee }) {   // put into Relworx another way: only written down
  const p = await db.one("INSERT INTO payments(tx_ref, user_id, purpose, amount, fee, status, provider, payer_name, note) VALUES ($1,$2,'capital',$3,$4,'successful','bank',$5,$6) RETURNING *", [payments.refFor('capital'), user.id, amount, fee, label, reason]);
  await alert(`${user.name} recorded ${ugx(amount)} added from ${label}.`);
  return p;
}

// Why this can't be asked for, or null. Checked before the fingerprint and again while saving.
async function problem(q, { amount, accountId, reason }, balance) {
  const s = await state(q);
  if (s.frozenAt) return 'Money going out is frozen. Turn it back on in Security first.';
  if (!payouts.available()) return 'Payouts through Relworx aren’t set up.';
  if (!Number.isInteger(amount) || amount < MIN || amount > MAX) return `Enter an amount from ${ugx(MIN)} to ${ugx(MAX)}.`;
  const a = await q.one('SELECT * FROM company_accounts WHERE id = $1 AND removed_at IS NULL', [accountId]);
  if (!a) return 'Choose where the money goes.';
  if (new Date(a.usable_at).getTime() > Date.now()) return 'New numbers can be used 24 hours after they’re added.';
  if (reason.length < 3) return 'Write what it’s for.';
  if (balance == null) return 'Relworx’s balance can’t be read right now, so nothing can be sent. Try again soon.';
  const pos = await position(q, balance);
  if (amount > pos.canTake) return pos.canTake ? `Flytte can take up to ${ugx(pos.canTake)}. The rest belongs to riders, drivers and businesses, or is kept for fees.` : 'There’s nothing for Flytte to take yet. All of the balance belongs to riders, drivers and businesses, or is kept for fees.';
  const left = s.limit - await usedToday(q);
  if (amount > left) return left > 0 ? `Today’s limit leaves ${ugx(left)}.` : 'Today’s limit is used up.';
  return null;
}
const read = (b, clean) => ({ amount: Number(b.amount), accountId: Math.trunc(Number(b.accountId)) || 0, reason: clean(b.reason, 120) });
async function ask(user, body) {
  const balance = await payouts.balance().catch(() => null);
  const out = await db.tx(async (t) => {
    await t.query('SELECT id FROM company_state WHERE id = 1 FOR UPDATE');   // one at a time
    const error = await problem(t, body, balance); if (error) return { error };
    const a = await t.one('SELECT * FROM company_accounts WHERE id = $1', [body.accountId]);
    return t.one(`INSERT INTO company_withdrawals(kind, account_id, label, phone, amount, reason, created_by, created_name, send_after) VALUES ('momo',$1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [a.id, a.label, a.phone, body.amount, body.reason, user.id, user.name, new Date(Date.now() + HOLD)]);
  });
  if (!out.error) await alert(`${user.name} asked to withdraw ${ugx(out.amount)} to ${out.label} (${out.phone}). It goes in one hour unless cancelled.`);
  return out;
}
async function cancel(id, by) {
  const w = await db.one("UPDATE company_withdrawals SET status = 'cancelled', processed_at = NOW(), ended_by = $2 WHERE id = $1 AND status = 'waiting' RETURNING *", [id, by]);
  if (w) await alert(`${by} cancelled the withdrawal of ${ugx(w.amount)} to ${w.label}.`);
  return w;
}

const end = async (id, status, message, from) => db.one('UPDATE company_withdrawals SET status = $2, message = $3, processed_at = NOW() WHERE id = $1 AND status = $4 RETURNING *', [id, status, String(message || '').slice(0, 200) || null, from]);
async function send(id) {
  const balance = await payouts.balance().catch(() => null);
  const ref = `FLY-COM-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const out = await db.tx(async (t) => {
    const s = await t.one('SELECT * FROM company_state WHERE id = 1 FOR UPDATE');
    const w = await t.one("SELECT * FROM company_withdrawals WHERE id = $1 AND status = 'waiting' AND send_after <= $2 FOR UPDATE", [id, new Date()]);
    if (!w || s.frozen_at) return null;
    const by = await t.one("SELECT id FROM users WHERE id = $1 AND role = 'admin' AND staff_role = 'super' AND NOT blocked AND deleted_at IS NULL", [w.created_by]);
    const a = await t.one('SELECT id FROM company_accounts WHERE id = $1 AND removed_at IS NULL', [w.account_id]);
    if (!by) return { w, stop: 'The person who asked is no longer a super admin.' };
    if (!a) return { w, stop: 'That number was removed.' };
    if (balance == null) return Date.now() - new Date(w.send_after).getTime() > 6 * 3600e3 ? { w, stop: 'Relworx’s balance couldn’t be read for six hours.' } : null;   // try again shortly
    if (w.amount > (await position(t, balance, w.id)).canTake) return { w, stop: 'There wasn’t enough left for Flytte when it was time to send.' };
    await t.query("UPDATE company_withdrawals SET status = 'sending', provider_ref = $2, sent_at = NOW() WHERE id = $1", [id, ref]);
    return { w };
  });
  if (!out) return;
  const { w, stop } = out;
  if (stop) { if (await end(id, 'failed', stop, 'waiting')) await alert(`The withdrawal of ${ugx(w.amount)} to ${w.label} wasn’t sent: ${stop}`); return; }
  let res;
  try { res = await payments.relworxCall('/api/mobile-money/send-payment', { method: 'POST', body: { account_no: payments.relworxAccount(), reference: ref, msisdn: w.phone, currency: 'UGX', amount: w.amount, description: `Flytte company withdrawal #${w.id}` } }); }
  catch (e) {   // Relworx may have it: stay "sending" and look it up by our reference
    console.error('company withdrawal unreachable', w.id, e.message);
    await db.query("UPDATE company_withdrawals SET message = 'Waiting for Relworx to confirm.' WHERE id = $1", [w.id]); return;
  }
  const d = res.data || {};
  if (res.status >= 500 || (res.status < 400 && !d.success && !d.message)) {   // no clear answer: also look it up
    await db.query("UPDATE company_withdrawals SET message = 'Waiting for Relworx to confirm.' WHERE id = $1", [w.id]); return;
  }
  if (res.status >= 400 || !d.success) {
    const why = String(d.message || `Relworx answered ${res.status}`);
    if (await end(id, 'failed', `Relworx didn’t send it: ${why}`, 'sending')) await alert(`The withdrawal of ${ugx(w.amount)} to ${w.label} wasn’t sent.`);
    return;
  }
  if (d.internal_reference) await db.query('UPDATE company_withdrawals SET provider_internal = $1 WHERE id = $2', [String(d.internal_reference).slice(0, 80), w.id]);
}

async function check(id) {
  const w = await one(id);
  if (!w || w.status !== 'sending' || !w.provider_ref) return w;
  let res;
  try { res = await payments.relworxCall(`/api/mobile-money/check-request-status?${new URLSearchParams({ internal_reference: w.provider_internal || w.provider_ref, account_no: payments.relworxAccount() })}`); }
  catch (e) { console.error('company withdrawal check failed', w.id, e.message); return w; }
  await db.query('UPDATE company_withdrawals SET checked_at = NOW() WHERE id = $1', [w.id]);
  const d = res.data || {}, status = String(d.status || d.request_status || '').toLowerCase();
  if (d.customer_reference && String(d.customer_reference) !== w.provider_ref) { console.error('company withdrawal status was for another request', w.id); return w; }
  if (d.success && status === 'success') {
    if (String(d.currency || 'UGX').toUpperCase() !== 'UGX' || Number(d.amount) !== w.amount) {
      await db.query("UPDATE company_withdrawals SET message = 'Relworx reported a different amount. Check it in Relworx.' WHERE id = $1", [w.id]); return one(w.id);
    }
    const x = await end(w.id, 'paid', d.provider_transaction_id ? `Mobile Money ref ${String(d.provider_transaction_id).slice(0, 60)}` : null, 'sending');
    if (x) { await db.query('UPDATE company_withdrawals SET fee = $2 WHERE id = $1', [w.id, payments.feeOf(d)]); await alert(`${ugx(w.amount)} was sent to ${w.label} (${w.phone}).`); }
  } else if (['failed', 'cancelled', 'declined'].includes(status)) {
    if (await end(w.id, 'failed', d.message || 'The Mobile Money payment didn’t go through.', 'sending')) await alert(`The withdrawal of ${ugx(w.amount)} to ${w.label} didn’t go through.`);
  }
  return one(w.id);
}
// Background: send what's due, settle what's on its way.
let busy = false;
async function tick() {
  if (busy || !payouts.available()) return;
  busy = true;
  try {
    const due = await db.query("SELECT id FROM company_withdrawals WHERE status = 'waiting' AND send_after <= $1 ORDER BY id LIMIT 10", [new Date()]);
    for (const x of due.rows) await send(x.id).catch((e) => console.error('company withdrawal', e.message));
    const out = await db.query("SELECT id FROM company_withdrawals WHERE status = 'sending' AND (checked_at IS NULL OR checked_at < NOW() - INTERVAL '15 seconds') ORDER BY id LIMIT 10");
    for (const x of out.rows) await check(x.id).catch((e) => console.error('company withdrawal check', e.message));
  } finally { busy = false; }
}
async function checkRef(ref) {
  if (!REF.test(String(ref || ''))) return null;
  const w = await db.one('SELECT id FROM company_withdrawals WHERE provider_ref = $1', [ref]);
  return w ? check(w.id) : null;
}

// Settling by hand, only for one that has been "sending" for a day without an answer from Relworx.
async function settle(id, status, by) {
  const w = await db.one("UPDATE company_withdrawals SET status = $2, processed_at = NOW(), ended_by = $3 WHERE id = $1 AND status = 'sending' AND sent_at < NOW() - INTERVAL '24 hours' RETURNING *", [id, status, by]);
  if (w) await alert(`${by} marked the withdrawal of ${ugx(w.amount)} to ${w.label} as ${status}.`);
  return w;
}
async function record(user, { amount, label, reason, fee }) {
  const w = await db.one("INSERT INTO company_withdrawals(kind, label, amount, reason, status, created_by, created_name, processed_at, fee) VALUES ('bank',$1,$2,$3,'recorded',$4,$5,NOW(),$6) RETURNING *", [label, amount, reason, user.id, user.name, fee]);
  await alert(`${user.name} recorded a bank withdrawal of ${ugx(amount)} to ${label}.`);
  return w;
}

// ---------- Numbers, limit, freeze ----------
async function addAccount(user, { label, phone, holder }) {
  const a = await db.one('INSERT INTO company_accounts(label, phone, holder, added_by, usable_at) VALUES ($1,$2,$3,$4,$5) RETURNING *', [label, phone, holder || null, user.id, new Date(Date.now() + DAY)]);
  await alert(`${user.name} added ${phone} (${label}) for company withdrawals. It can be used in 24 hours.`);
  return a;
}
async function removeAccount(id, by) {
  const a = await db.one('UPDATE company_accounts SET removed_at = NOW() WHERE id = $1 AND removed_at IS NULL RETURNING *', [id]);
  if (!a) return null;
  await db.query("UPDATE company_withdrawals SET status = 'cancelled', processed_at = NOW(), ended_by = $2, message = 'The number was removed.' WHERE account_id = $1 AND status = 'waiting'", [id, by]);
  await alert(`${by} removed ${a.phone} (${a.label}) from company withdrawals.`);
  return a;
}
// Lower: at once. Higher: after 24 hours.
async function setLimit(value, by) {
  const s = await state();
  if (value <= s.limit) await db.query('UPDATE company_state SET daily_limit = $1, next_limit = NULL, next_limit_at = NULL WHERE id = 1', [value]);
  else await db.query('UPDATE company_state SET daily_limit = $1, next_limit = $2, next_limit_at = $3 WHERE id = 1', [s.limit, value, new Date(Date.now() + DAY)]);
  await alert(`${by} set the daily withdrawal limit to ${ugx(value)}${value > s.limit ? ', from tomorrow' : ''}.`);
  return state();
}
// Freeze stops driver cash outs too (src/payouts.js looks at the same row) and cancels company withdrawals still waiting.
async function freeze(by) {
  const x = await db.tx(async (t) => {
    const f = await t.one('UPDATE company_state SET frozen_at = NOW(), frozen_by = $1 WHERE id = 1 AND frozen_at IS NULL RETURNING id', [by]);
    if (f) await t.query("UPDATE company_withdrawals SET status = 'cancelled', processed_at = NOW(), ended_by = $1, message = 'Cancelled by the freeze.' WHERE status = 'waiting'", [by]);
    return f;
  });
  if (x) await alert(`${by} froze all money going out.`);
  return state();
}
async function unfreeze(by) {
  if (await db.one('UPDATE company_state SET frozen_at = NULL, frozen_by = NULL WHERE id = 1 AND frozen_at IS NOT NULL RETURNING id')) await alert(`${by} let money go out again.`);
  return state();
}

module.exports = { MAX_LIMIT, ADD_MIN, MAX, canAdd, add, added, recordIn, overview, position, state, problem, read, ask, cancel, check, checkRef, tick, settle, record, addAccount, removeAccount, setLimit, freeze, unfreeze, dayStart };
