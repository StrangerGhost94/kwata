// Driver cash-outs sent through Relworx (src/payouts.js), against a simulated Relworx, in-process with
// its own database folder:
//   - the name on the Mobile Money number is checked; a different name needs the admin to confirm;
//   - the Relworx wallet must have enough; a send goes to the right account, number and amount;
//   - paid only when Relworx's status check says so (a webhook alone decides nothing), never twice;
//   - a failed send gives the money back to the driver once; a refused send can be sent again;
//   - an amount Relworx didn't expect is left for a person to review, never refunded automatically;
//   - Mobile Money collections above UGX 5,000,000 are refused with a clear message.
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };

const MOCK_PORT = 3412;
const sends = [], tx = new Map();   // internal_reference -> { reference, msisdn, amount, status, payAmount }
let wallet = 1000000, refuseNext = null;
const names = { '+256772000001': 'AYEBALE ELIJAH', '+256772000002': 'SOMEBODY ELSE' };
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const send = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (req.headers.authorization !== 'Bearer test-key' || req.headers.accept !== 'application/vnd.relworx.v2') return send(401, { success: false, message: 'Unauthorized' });
    const u = new URL(req.url, 'http://x');
    const b = body ? JSON.parse(body) : {};
    if (req.method === 'POST' && u.pathname === '/api/mobile-money/validate') {
      return names[b.msisdn] ? send(200, { success: true, message: 'ok', customer_name: names[b.msisdn] }) : send(422, { success: false, message: 'Invalid msisdn.' });
    }
    if (req.method === 'GET' && u.pathname === '/api/mobile-money/check-wallet-balance') {
      return u.searchParams.get('account_no') === 'RELTEST123' && u.searchParams.get('currency') === 'UGX' ? send(200, { success: true, balance: wallet }) : send(404, { success: false });
    }
    if (req.method === 'POST' && u.pathname === '/api/mobile-money/send-payment') {
      sends.push(b);
      if (refuseNext) { const m = refuseNext; refuseNext = null; return send(422, { success: false, message: m }); }
      const id = require('crypto').randomBytes(16).toString('hex');
      tx.set(id, { ...b, status: 'pending' });
      return send(200, { success: true, message: 'Send payment in progress.', internal_reference: id });
    }
    if (req.method === 'GET' && u.pathname === '/api/mobile-money/check-request-status') {
      const t = tx.get(u.searchParams.get('internal_reference'));
      if (!t || u.searchParams.get('account_no') !== 'RELTEST123') return send(404, { success: false, message: 'Not found' });
      return send(200, { success: true, status: t.status, message: t.status === 'failed' ? 'Recipient account is barred.' : 'ok', customer_reference: t.reference, amount: t.payAmount ?? t.amount, currency: 'UGX', provider_transaction_id: 'MTN123' });
    }
    send(404, { success: false });
  });
});

(async () => {
  await new Promise((r) => mock.listen(MOCK_PORT, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-payouts-'));
  process.chdir(dir);
  Object.assign(process.env, { RELWORX_API_KEY: 'test-key', RELWORX_ACCOUNT_NO: 'RELTEST123', RELWORX_URL: `http://localhost:${MOCK_PORT}`, DATABASE_URL: '' });
  const db = require('../src/db');
  const payments = require('../src/payments');
  const payouts = require('../src/payouts');
  try {
    await db.connect();
    const driver = async (name, phone, momo) => {
      const u = await db.one("INSERT INTO users(name, phone, password_hash, role) VALUES ($1,$2,'x','driver') RETURNING id", [name, phone]);
      await db.query("INSERT INTO drivers(user_id, vehicle_type, services, plate, momo_number, status) VALUES ($1,'boda','boda','UAA 1A',$2,'approved')", [u.id, momo]);
      return u.id;
    };
    // A cash-out as /driver/withdraw makes it: the amount has already left the balance.
    const cashOut = async (id, amount, momo) => (await db.one('INSERT INTO withdrawals(driver_id, amount, momo_number) VALUES ($1,$2,$3) RETURNING id', [id, amount, momo])).id;
    const wd = (id) => db.one('SELECT * FROM withdrawals WHERE id = $1', [id]);
    const balance = async (id) => (await db.one('SELECT earnings_balance FROM drivers WHERE user_id = $1', [id])).earnings_balance;
    const fail = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };
    const byRef = (ref) => [...tx.values()].find((t) => t.reference === ref);

    ok(payouts.nameMatches('Elijah Ayebale', 'AYEBALE ELIJAH') && payouts.nameMatches('Daniel Mulaki Kasagga', 'KASAGGA DANIEL') && !payouts.nameMatches('Dan Kasagga', 'KASAGGA DANIEL MULAKI') && !payouts.nameMatches('Elijah Ayebale', 'SOMEBODY ELSE'),
      'names match regardless of order and case; a different person doesn’t');

    // 1. Name matches, wallet has enough: sent, then paid once Relworx confirms.
    const d1 = await driver('Elijah Ayebale', '+256772000101', '+256772000001');
    const w1 = await cashOut(d1, 20000, '+256772000001');
    let w = await payouts.send(w1);
    const s = sends[sends.length - 1];
    ok(w.status === 'sending' && w.momo_name === 'AYEBALE ELIJAH' && w.provider_internal, 'a cash-out to a number in the driver’s name is sent and shows as sending');
    ok(s.account_no === 'RELTEST123' && s.msisdn === '+256772000001' && s.amount === 20000 && s.currency === 'UGX' && /^FLY-PAY-\d+-[0-9a-f]{8}$/.test(s.reference) && s.reference.length <= 36, 'it goes to the right account, number and amount, with a valid reference');
    ok((await db.one('SELECT momo_name FROM drivers WHERE user_id = $1', [d1])).momo_name === 'AYEBALE ELIJAH', 'the registered name is remembered on the driver');
    ok((await fail(() => payouts.send(w1))) instanceof payouts.PayoutError && sends.length === 1, 'a second click sends nothing');
    ok(await payouts.check(w.tx_ref) === null && (await wd(w1)).status === 'sending', 'still sending while Relworx says pending (a webhook alone decides nothing)');
    byRef(w.tx_ref).status = 'success';
    const settled = [];
    await db.query('UPDATE withdrawals SET checked_at = NULL');
    await payouts.checkSending((x, outcome) => settled.push([x.id, outcome]));
    ok((await wd(w1)).status === 'paid' && settled.length === 1 && settled[0][0] === w1 && settled[0][1] === 'paid', 'the background check marks it paid and tells the driver');
    ok(await payouts.check(w.tx_ref) === null && (await wd(w1)).status === 'paid', 'checking again changes nothing');

    // 2. Name doesn't match: needs the admin to confirm.
    const d2 = await driver('Jesse Shekinah', '+256772000102', '+256772000002');
    const w2 = await cashOut(d2, 15000, '+256772000002');
    let e = await fail(() => payouts.send(w2));
    ok(e && e.needsConfirm && e.momoName === 'SOMEBODY ELSE' && /registered to SOMEBODY ELSE/.test(e.message) && sends.length === 1 && (await wd(w2)).status === 'pending', 'a number registered to someone else is not sent without confirmation');
    w = await payouts.send(w2, { confirmName: true });
    ok(w.status === 'sending' && w.name_confirmed === true, 'the admin can confirm and send, and that is recorded');

    // 3. Relworx says it failed: the money goes back to the driver, once.
    byRef(w.tx_ref).status = 'failed';
    ok(await payouts.check(w.tx_ref) === 'failed' && (await balance(d2)) === 15000 && /barred/.test((await wd(w2)).message), 'a failed send is refunded to the driver’s balance, with the reason');
    ok(await payouts.check(w.tx_ref) === null && (await balance(d2)) === 15000, 'and never refunded twice');

    // 4. A number Relworx can't check: needs confirmation.
    const d3 = await driver('Daniel Kasagga', '+256772000103', '+256772000009');
    const w3 = await cashOut(d3, 10000, '+256772000009');
    e = await fail(() => payouts.send(w3));
    ok(e && e.needsConfirm && !e.momoName && /couldn’t be checked/.test(e.message), 'a number whose name can’t be checked needs confirmation');

    // 5. Not enough money in the Relworx wallet.
    wallet = 5000;
    e = await fail(() => payouts.send(w3, { confirmName: true }));
    ok(e && /wallet has UGX 5,000/.test(e.message) && (await wd(w3)).status === 'pending', 'a send bigger than the Relworx wallet is refused before anything is sent');
    wallet = 1000000;

    // 6. Relworx refuses the send: back to pending with the reason, can be sent again.
    refuseNext = 'Invalid msisdn.';
    e = await fail(() => payouts.send(w3, { confirmName: true }));
    w = await wd(w3);
    ok(e && /Invalid msisdn/.test(e.message) && w.status === 'pending' && !w.tx_ref && /Invalid msisdn/.test(w.message), 'a refused send goes back to pending with the reason');
    w = await payouts.send(w3, { confirmName: true });
    ok(w.status === 'sending', 'and can be sent again');

    // 7. Relworx reports a different amount: left for review, not paid and not refunded.
    byRef(w.tx_ref).status = 'success'; byRef(w.tx_ref).payAmount = 1000;
    await payouts.check(w.tx_ref);
    ok((await wd(w3)).status === 'review' && (await balance(d3)) === 0, 'an unexpected amount is left for a person to review');

    // 8. Limits.
    const w4 = await cashOut(d1, 6000000, '+256772000001');
    e = await fail(() => payouts.send(w4));
    ok(e && /5,000,000/.test(e.message) && (await wd(w4)).status === 'pending', 'a cash-out above UGX 5,000,000 must be sent by hand');
    const rider = await db.one("INSERT INTO users(name, phone, password_hash) VALUES ('Big Payer', '+256772000200', 'x') RETURNING *");
    e = await fail(() => payments.createCheckout({ user: rider, amount: 6000000, purpose: 'company_topup', method: 'momo', payer: { phone: '+256772000200', name: 'Big Payer' } }));
    ok(e instanceof payments.PaymentsUnavailable && /up to UGX 5,000,000 at a time/.test(e.message), 'a Mobile Money payment above UGX 5,000,000 is refused with a clear message');
    ok(!(await db.one("SELECT 1 AS x FROM payments WHERE amount = 6000000")), 'and no payment is recorded for it');
  } finally {
    mock.close();
    process.chdir(os.tmpdir());
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} FAILED` : 'all Relworx payout checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
