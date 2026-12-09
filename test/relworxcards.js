// Relworx extras, against a simulated Relworx (its own Flytte server and data folder, RELWORX_CARDS=on, the default):
//   - cards: a card top-up opens Relworx's Visa/Mastercard page; coming back credits once, after asking
//     Relworx; a status answer for another payment credits nothing; when the status check doesn't know
//     the reference, the account's transaction list confirms it; cards under UGX 2,000 are refused;
//   - "check the number": the name Mobile Money has for a number, shortened ("John D."); unknown numbers
//     are flagged; when Relworx refuses (API off) nothing is said.
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };

// ---------- simulated Relworx ----------
const MOCK_PORT = 3404, APP_PORT = 3403, BASE = `http://localhost:${APP_PORT}`;
const sessions = new Map();   // our reference -> { amount, status, statusKnown, lie }
let validateMode = 'ok';
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const send = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (req.headers.authorization !== 'Bearer test-key' || req.headers.accept !== 'application/vnd.relworx.v2') return send(401, { success: false, message: 'Unauthorized' });
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname === '/api/visa/request-session') {
      const b = JSON.parse(body || '{}');
      if (b.account_no !== 'RELTEST123' || b.currency !== 'UGX') return send(422, { success: false });
      sessions.set(b.reference, { amount: b.amount, status: 'pending', statusKnown: true });
      return send(200, { success: true, message: 'Visa/Mastercard payment url generated successfully.', payment_url: 'https://payments.relworx.com/merchant-payment/' + rnd() + '/visa-mastercard' });
    }
    if (req.method === 'GET' && u.pathname === '/api/mobile-money/check-request-status') {
      const ref = u.searchParams.get('internal_reference'), s = sessions.get(ref);
      if (!s || !s.statusKnown) return send(404, { success: false, message: 'Not found' });
      return send(200, { success: true, status: s.status, customer_reference: s.lie || ref, internal_reference: 'int' + ref, amount: s.amount, currency: 'UGX', provider: 'VISA' });
    }
    if (req.method === 'GET' && u.pathname === '/api/payment-requests/transactions') {
      return send(200, { success: true, transactions: [...sessions.entries()].map(([ref, s]) => ({ customer_reference: ref, provider: 'Visa Mastercard', msisdn: '', transaction_type: 'collection', currency: 'UGX', amount: s.amount, status: s.status })) });
    }
    if (req.method === 'POST' && u.pathname === '/api/mobile-money/validate') {
      const b = JSON.parse(body || '{}');
      if (validateMode === 'off') return send(403, { success: false, message: 'API disabled for this account.' });
      if (b.msisdn === '+256772000000') return send(422, { success: false, message: 'Invalid msisdn.' });
      return send(200, { success: true, message: `Msisdn ${b.msisdn} successfully validated.`, customer_name: 'JOHN BAPTIST DOE' });
    }
    send(404, { success: false });
  });
});

async function call(p, body, token, method) {
  const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  return { status: r.status, location: r.headers.get('location'), body: await r.json().catch(() => ({})) };
}
// Relworx's Auto Return posts a form.
const comeBack = (ref) => fetch(BASE + '/api/payments/relworx/return', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ status: 'success', customer_reference: ref, internal_reference: 'x' }), redirect: 'manual' });
const balance = async (t) => (await call('/wallet', null, t)).body.balance;

(async () => {
  await new Promise((r) => mock.listen(MOCK_PORT, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-relworx-cards-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(APP_PORT), RELWORX_API_KEY: 'test-key', RELWORX_ACCOUNT_NO: 'RELTEST123', RELWORX_CARDS: 'on', RELWORX_URL: `http://localhost:${MOCK_PORT}`, RELWORX_POLL_MS: '1500', DATABASE_URL: '', PAYMENTS_DEMO: '', FLW_SECRET_KEY: '' },
  });
  let log = ''; app.stdout.on('data', (d) => { log += d; }); app.stderr.on('data', (d) => { log += d; });
  try {
    for (let i = 0; i < 60 && !/running on/.test(log); i++) await sleep(250);
    const cfg = (await call('/config')).body;
    ok(cfg.paymentsLive && cfg.cardPayments === true, 'with Relworx set, cards are offered');

    const rider = (await call('/auth/register', { name: 'Card Rider', phone: '0772' + rnd().slice(0, 6), password: 'secret1' })).body;

    // 1. A card top-up, paid, then the payer comes back.
    let out = (await call('/wallet/topup', { amount: 5000, method: 'card' }, rider.token)).body;
    ok(out.link && /^https:\/\/payments\.relworx\.com\/merchant-payment\//.test(out.link) && out.tx_ref, 'a card top-up opens Relworx’s card page');
    ok(sessions.get(out.tx_ref) && sessions.get(out.tx_ref).amount === 5000, 'for the right amount, with our reference');
    let back = await comeBack(out.tx_ref);
    ok(back.status === 303 && /payment=pending/.test(back.headers.get('location')) && await balance(rider.token) === 0, 'coming back before paying credits nothing');
    sessions.get(out.tx_ref).status = 'success';
    back = await comeBack(out.tx_ref);
    ok(back.status === 303 && back.headers.get('location') === '/?payment=success', 'coming back after paying lands on “payment received”');
    ok(await balance(rider.token) === 5000, 'and the wallet has UGX 5,000');
    await comeBack(out.tx_ref); await call('/payments/relworx/webhook', { status: 'success', customer_reference: out.tx_ref });
    await sleep(3200);
    ok(await balance(rider.token) === 5000, 'a second return, the webhook and the background check never credit twice');

    // 2. Relworx's answer names another payment: nothing is credited.
    out = (await call('/wallet/topup', { amount: 3000, method: 'card' }, rider.token)).body;
    Object.assign(sessions.get(out.tx_ref), { status: 'success', lie: 'FLY-TOP-1-deadbeef' });
    await comeBack(out.tx_ref);
    ok(await balance(rider.token) === 5000, 'a status answer for another payment credits nothing');
    delete sessions.get(out.tx_ref).lie;

    // 3. The status check doesn't know the reference; the transaction list does.
    const out3 = (await call('/wallet/topup', { amount: 4000, method: 'card' }, rider.token)).body;
    Object.assign(sessions.get(out3.tx_ref), { status: 'success', statusKnown: false });
    for (let i = 0; i < 30 && await balance(rider.token) < 12000; i++) await sleep(1000);   // each payment is re-asked every 15 s
    ok(await balance(rider.token) === 12000, 'the background check confirms cards from the transaction list (and the one from step 2)');

    // 4. Limits.
    const small = await call('/wallet/topup', { amount: 1500, method: 'card' }, rider.token);
    ok(small.status === 503 && /2,000/.test(small.body.error || ''), 'cards under UGX 2,000 are refused with the reason');

    // 5. Check the number.
    let n = await call('/payments/momo-name', { phone: '0772 123 456' }, rider.token);
    ok(n.status === 200 && n.body.name === 'John B. D.', 'a number shows its registered name, shortened (John B. D.)');
    n = await call('/payments/momo-name', { phone: '0772 000 000' }, rider.token);
    ok(n.body.invalid === true, 'a number Mobile Money doesn’t know is flagged');
    n = await call('/payments/momo-name', { phone: '0791 234 567' }, rider.token);
    ok(n.body.invalid === true, 'a number that isn’t MTN or Airtel Uganda is flagged without asking Relworx');
    validateMode = 'off';
    n = await call('/payments/momo-name', { phone: '0701 222 333' }, rider.token);
    ok(n.status === 200 && n.body.name === null && !n.body.invalid, 'when Relworx refuses, nothing is said (and the prompt can still be sent)');
    ok((await call('/payments/momo-name', { phone: '0772 123 456' })).status === 401, 'the name check needs a signed-in account');
  } finally {
    app.kill(); mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (failed) console.log(log.split('\n').filter((l) => /error|Relworx/i.test(l)).slice(-10).join('\n'));
  console.log(failed ? `${failed} FAILED` : 'all Relworx card and number checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
