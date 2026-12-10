// Driver cash outs paid by Relworx ("send payment"), against a simulated Relworx, on a throwaway database:
//   - Approve & send: right account, number, amount and our reference; "sending" until Relworx confirms;
//   - confirmed: paid once, however often it's checked or the webhook arrives; the driver is told;
//   - failed: the money goes back to the driver's balance, once;
//   - Relworx refuses: nothing sent, back to pending with the reason; unreachable: stays sending and is
//     found by our reference (never sent twice); a different amount or another request's answer: nothing;
//   - numbers that aren't MTN/Airtel Uganda are refused; the Relworx balance is read;
//   - and, against the test server: the admin screen's data, the payout webhook answers 200.
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };

const sent = [], byRef = new Map();   // our reference -> { status, amount, internal, other }
let mode = 'ok';
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const send = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (req.headers.authorization !== 'Bearer test-key' || req.headers.accept !== 'application/vnd.relworx.v2') return send(401, { success: false });
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname === '/api/mobile-money/send-payment') {
      const b = JSON.parse(body || '{}'); sent.push(b);
      if (mode === 'refuse') return send(403, { success: false, message: 'Insufficient wallet balance.' });
      if (mode === 'hang') { byRef.set(b.reference, { status: 'success', amount: b.amount }); req.socket.destroy(); return; }
      const internal = 'int' + b.reference.slice(-8);
      byRef.set(b.reference, { status: 'pending', amount: b.amount, internal });
      return send(200, { success: true, message: 'Send payment in progress.', internal_reference: internal });
    }
    if (req.method === 'GET' && u.pathname === '/api/mobile-money/check-request-status') {
      const q = u.searchParams.get('internal_reference');
      const [ref, t] = [...byRef.entries()].find(([r, x]) => r === q || x.internal === q) || [];
      if (!t || u.searchParams.get('account_no') !== 'RELTEST123') return send(404, { success: false });
      return send(200, { success: true, status: t.status, message: t.status === 'failed' ? 'Recipient account is not active.' : 'ok', customer_reference: t.other || ref, amount: t.payAmount ?? t.amount, currency: 'UGX', charge: t.status === 'success' ? 750 : 0, provider_transaction_id: 'MP' + Date.now() });
    }
    if (req.method === 'GET' && u.pathname === '/api/mobile-money/check-wallet-balance') return send(200, { success: true, balance: 250000 });
    send(404, { success: false });
  });
});

(async () => {
  await new Promise((r) => mock.listen(0, r));
  Object.assign(process.env, { RELWORX_API_KEY: 'test-key', RELWORX_ACCOUNT_NO: 'RELTEST123', RELWORX_URL: `http://localhost:${mock.address().port}`, DATABASE_URL: '', RELWORX_PAYOUTS: '', RELWORX_AUTO_PAYOUT_MAX: '' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-payouts-'));
  const here = process.cwd(); process.chdir(dir);
  const db = require('../src/db');
  await db.connect();
  const payouts = require('../src/payouts');
  const settled = [];
  const done = (w) => settled.push(w);
  const driver = async (momo, balance) => {
    const u = await db.one("INSERT INTO users(name, phone, password_hash, role) VALUES ('Payout Driver', $1, 'x', 'driver') RETURNING id", ['+2567' + String(Math.random()).slice(2, 10)]);
    await db.query("INSERT INTO drivers(user_id, vehicle_type, services, plate, momo_number, status, earnings_balance) VALUES ($1,'boda','boda','UAA 1A',$2,'approved',$3)", [u.id, momo, balance]);
    return u.id;
  };
  // What /driver/withdraw does: take it off the balance and queue it.
  const withdraw = async (id, amount) => {
    await db.query('UPDATE drivers SET earnings_balance = earnings_balance - $1 WHERE user_id = $2', [amount, id]);
    const d = await db.one('SELECT momo_number FROM drivers WHERE user_id = $1', [id]);
    return (await db.one('INSERT INTO withdrawals(driver_id, amount, momo_number) VALUES ($1,$2,$3) RETURNING id', [id, amount, d.momo_number])).id;
  };
  const bal = async (id) => (await db.one('SELECT earnings_balance FROM drivers WHERE user_id = $1', [id])).earnings_balance;
  const st = async (id) => db.one('SELECT * FROM withdrawals WHERE id = $1', [id]);
  const refOf = async (id) => (await st(id)).provider_ref;
  try {
    ok(payouts.available() && payouts.autoMax() === 0, 'with Relworx set, payouts are on and nothing is sent automatically');
    ok(await payouts.balance() === 250000, 'the Relworx balance is read (UGX 250,000)');

    // 1. Sent and confirmed.
    const d1 = await driver('0772 123456', 30000);
    const w1 = await withdraw(d1, 20000);
    let w = await payouts.send(w1, 'admin:1');
    const s1 = sent[sent.length - 1];
    ok(w.status === 'sending' && /^FLY-PAY-\d+-[0-9a-f]{8}$/.test(w.provider_ref), 'Approve & send: it’s “sending”, with our own reference');
    ok(s1.account_no === 'RELTEST123' && s1.msisdn === '+256772123456' && s1.amount === 20000 && s1.currency === 'UGX' && s1.reference === w.provider_ref, 'Relworx is asked to send UGX 20,000 to +256 772 123456');
    ok((await payouts.send(w1, 'admin:1')).error && sent.length === 1, 'pressing it again sends nothing more');
    await payouts.check(w1, done);
    ok((await st(w1)).status === 'sending' && !settled.length, 'while Relworx is still sending, it stays “sending”');
    byRef.get(w.provider_ref).status = 'success';
    await payouts.check(w1, done);
    ok((await st(w1)).status === 'paid' && settled.length === 1 && settled[0].status === 'paid', 'once Relworx confirms, it’s paid and the driver is told');
    await payouts.checkRef(w.provider_ref, done); await payouts.check(w1, done);
    ok((await st(w1)).fee === 750, 'Relworx’s fee for the payout is recorded (UGX 750)');
    ok(settled.length === 1 && await bal(d1) === 10000, 'a repeated webhook or check changes nothing (balance stays UGX 10,000)');

    // 2. Failed: the money goes back.
    const w2 = await withdraw(d1, 5000);
    w = await payouts.send(w2, 'admin:1');
    byRef.get(w.provider_ref).status = 'failed';
    await payouts.checkRef(w.provider_ref, done); await payouts.check(w2, done);
    const f2 = await st(w2);
    ok(f2.status === 'failed' && /not active/.test(f2.message || '') && await bal(d1) === 10000, 'a failed payout goes back to the driver’s balance, once, with Relworx’s reason');

    // 3. Relworx refuses: nothing sent, back to pending.
    mode = 'refuse';
    const w3 = await withdraw(d1, 4000);
    const r3 = await payouts.send(w3, 'admin:1');
    ok(r3.error && /Insufficient/.test(r3.error) && (await st(w3)).status === 'pending' && /Not sent/.test((await st(w3)).message), 'when Relworx refuses, it’s back to pending with the reason');
    mode = 'ok';
    w = await payouts.send(w3, 'admin:1');
    ok(w.status === 'sending', 'and it can be sent again');

    // 4. Unreachable while sending: stays sending, found by our reference.
    mode = 'hang';
    const w4 = await withdraw(d1, 3000);
    w = await payouts.send(w4, 'admin:1');
    ok(w.status === 'sending' && !w.provider_internal, 'if Relworx can’t be reached, it stays “sending” (never sent twice)');
    mode = 'ok';
    await payouts.check(w4, done);
    ok((await st(w4)).status === 'paid', 'and the status check finds it by our reference');

    // 5. Answers that don't match.
    const w5 = await withdraw(d1, 2000);
    w = await payouts.send(w5, 'admin:1');
    Object.assign(byRef.get(w.provider_ref), { status: 'success', payAmount: 1500 });
    await payouts.check(w5, done);
    ok((await st(w5)).status === 'sending' && /different amount/.test((await st(w5)).message), 'a different amount is flagged, not marked paid');
    Object.assign(byRef.get(w.provider_ref), { payAmount: undefined, other: 'FLY-PAY-1-deadbeef' });
    await payouts.check(w5, done);
    ok((await st(w5)).status === 'sending', 'an answer about another request is ignored');

    // 6. Numbers.
    const d2 = await driver('0791 234567', 10000);
    const w6 = await withdraw(d2, 5000);
    const r6 = await payouts.send(w6, 'admin:1');
    ok(r6.error && /MTN or Airtel/.test(r6.error) && (await st(w6)).status === 'pending', 'a number that isn’t MTN or Airtel Uganda isn’t sent');
    ok(payouts.msisdn('256 701 234 567') === '+256701234567' && payouts.msisdn('0701-234-567') === '+256701234567', 'numbers are tidied to +256…');

    // 7. Background check settles what's still sending.
    const w7 = await withdraw(d1, 1000);
    w = await payouts.send(w7, 'auto');
    byRef.get(w.provider_ref).status = 'success';
    await payouts.checkSending(done);
    ok((await st(w7)).status === 'paid' && (await st(w7)).sent_by === 'auto', 'the background check settles payouts still sending');

    // Fees on incoming payments: read from Relworx's "charge", and filled in later for older ones.
    const pm = require('../src/payments');
    ok(pm.feeOf({ charge: 60 }) === 60 && pm.feeOf({ charge: '12.5' }) === 13 && pm.feeOf({}) === null && pm.feeOf({ charge: -1 }) === null, 'a fee is read from Relworx’s charge (and nothing when it isn’t given)');
    const pu = await db.one("SELECT id FROM users LIMIT 1");
    await db.query("INSERT INTO payments(tx_ref, user_id, amount, purpose, provider, status) VALUES ('FLY-TOP-1-aaaabbbb', $1, 2000, 'topup', 'relworx', 'successful')", [pu.id]);
    byRef.set('FLY-TOP-1-aaaabbbb', { status: 'success', amount: 2000 });
    await pm.checkPending(() => {});
    ok((await db.one("SELECT fee FROM payments WHERE tx_ref = 'FLY-TOP-1-aaaabbbb'")).fee === 750, 'an earlier payment’s fee is filled in by the background check');

    // Drivers pay the cash-out fee: worked out the same way everywhere, taken from what's sent.
    const d3 = await driver('0752 345678', 50000);
    const c3 = { pct: 3, fixed: 0, freePerWeek: 0 };
    let q = await payouts.quote(db, d3, 20000, c3);
    ok(q.fee === 600 && q.receive === 19400, '3% of UGX 20,000: the driver pays UGX 600 and gets UGX 19,400');
    q = await payouts.quote(db, d3, 7777, { pct: 3, fixed: 200, freePerWeek: 0 });
    ok(q.fee === 450, '3% + UGX 200 on UGX 7,777 is rounded up to UGX 450');
    ok((await payouts.quote(db, d3, 20000, { pct: 3, fixed: 0, freePerWeek: 1 })).fee === 0, 'the week’s free cash out costs nothing');
    await db.query('UPDATE drivers SET earnings_balance = earnings_balance - 20000 WHERE user_id = $1', [d3]);
    const w8 = (await db.one("INSERT INTO withdrawals(driver_id, amount, momo_number, driver_fee) VALUES ($1, 20000, '0752 345678', 600) RETURNING id", [d3])).id;
    ok((await payouts.quote(db, d3, 20000, { pct: 3, fixed: 0, freePerWeek: 1 })).fee === 0, 'a paid-for cash out doesn’t use up the free one');
    await db.query('UPDATE withdrawals SET driver_fee = 0 WHERE id = $1', [w8]);
    q = await payouts.quote(db, d3, 20000, { pct: 3, fixed: 0, freePerWeek: 1 });
    ok(q.fee === 600 && q.freeLeft === 0, 'once the free one is used, the fee applies');
    await db.query('UPDATE withdrawals SET driver_fee = 600 WHERE id = $1', [w8]);
    w = await payouts.send(w8, 'admin:1');
    ok(sent[sent.length - 1].amount === 19400, 'Relworx is asked to send UGX 19,400 (the cash out minus the driver’s fee)');
    byRef.get(w.provider_ref).status = 'success';
    await payouts.check(w8, done);
    ok((await st(w8)).status === 'paid', 'and it’s paid when Relworx confirms UGX 19,400');
    const w9 = (await db.one("INSERT INTO withdrawals(driver_id, amount, momo_number, driver_fee) VALUES ($1, 10000, '0752 345678', 300) RETURNING id", [d3])).id;
    w = await payouts.send(w9, 'admin:1');
    byRef.get(w.provider_ref).status = 'failed';
    await payouts.check(w9, done);
    ok(await bal(d3) === 40000, 'if it fails, the whole cash out comes back, the fee included');

    // Off switch.
    process.env.RELWORX_PAYOUTS = 'off';
    ok(!payouts.available() && (await payouts.send(w6, 'admin:1')).error, 'RELWORX_PAYOUTS=off: back to sending by hand');
    process.env.RELWORX_PAYOUTS = '';
  } finally {
    mock.close();
    process.chdir(here);
  }

  // Routes, against the running test server (Relworx isn't set up there).
  const BASE = process.env.BASE || 'http://localhost:3000';
  try {
    const call = async (p, body, token) => { const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
    const admin = (await call('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() })).body;
    const po = await call('/admin/payouts', null, admin.token);
    ok(po.status === 200 && po.body.available === false && po.body.balance === null, 'admin: without Relworx, payouts show as not set up');
    ok((await call('/admin/payouts')).status === 401, 'admin payout info needs an admin');
    const hook = await call('/payments/relworx/payout', { status: 'success', customer_reference: 'FLY-PAY-1-deadbeef' });
    ok(hook.status === 200, 'the payout webhook answers 200 (and trusts nothing it says)');
  } catch (e) { ok(false, 'route checks need the test server at ' + BASE + ': ' + e.message); }

  console.log(failed ? `${failed} FAILED` : 'all payout checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
