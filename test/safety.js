// Money and connection faults that need an exact moment, checked on the code itself (its own database):
// two tips from the same screen, a company bill paid twice, a payment that arrives late, the database
// restarting under a live server, and a slow answer about call relays.
const os = require('os'), fs = require('fs'), path = require('path'), http = require('http');
const { EventEmitter } = require('events');
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
const paid = new Map();   // our reference -> amount, what the pretend Relworx says was paid
let relayAsks = 0;
const mock = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (/generate-ice-servers/.test(req.url)) { if (++relayAsks === 1) return; return res.end('{"iceServers":[{"urls":["turn:relay"]}]}'); }   // the first one is never answered
  const ref = new URL(req.url, 'http://x').searchParams.get('internal_reference');
  res.end(JSON.stringify(paid.has(ref) ? { success: true, status: 'success', customer_reference: ref, amount: paid.get(ref), currency: 'UGX' } : { success: true, status: 'pending', customer_reference: ref }));
});

(async () => {
  await new Promise((r) => mock.listen(0, r));
  const url = `http://localhost:${mock.address().port}`;
  Object.assign(process.env, { DATABASE_URL: '', RELWORX_API_KEY: 'k', RELWORX_ACCOUNT_NO: 'A', RELWORX_URL: url, TURN_KEY_ID: 'x', TURN_KEY_API_TOKEN: 'y', TURN_API_BASE: url });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-safety-'));
  process.chdir(dir);
  const db = require('../src/db'), ledger = require('../src/ledger'), payments = require('../src/payments');
  await db.connect();
  const user = (role, wallet = 0) => db.one("INSERT INTO users(name, phone, password_hash, role, wallet_balance) VALUES ('Test', $1, 'x', $2, $3) RETURNING *", ['+2567' + String(Math.random()).slice(2, 10), role, wallet]);
  const rider = await user('rider', 10000), driver = await user('driver');
  await db.query("INSERT INTO drivers(user_id, vehicle_type, services, plate, momo_number, status) VALUES ($1,'boda','boda','UAA 1A','+256772000000','approved')", [driver.id]);
  const trip = await db.one(`INSERT INTO trips(rider_id, driver_id, service, pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, distance_km, duration_min, fare, payment_method, pin, share_token, status)
    VALUES ($1,$2,'boda',0.31,32.58,'A',0.33,32.58,'B',3,10,5000,'cash','1234','tok','completed') RETURNING *`, [rider.id, driver.id]);
  const wallet = async () => (await db.one('SELECT wallet_balance FROM users WHERE id = $1', [rider.id])).wallet_balance;

  // Both requests read the trip before either tip was saved.
  const a = await db.tx((t) => ledger.tipDriver(t, trip, 2000, 'wallet')), b = await db.tx((t) => ledger.tipDriver(t, trip, 2000, 'wallet'));
  ok(a.ok && b.error && await wallet() === 8000, 'a second tip from the same screen is refused, and nothing is taken');

  // Two people at a company pay the same bill.
  const co = await db.one("INSERT INTO companies(name, balance_due) VALUES ('Test Co', 30000) RETURNING *");
  const pay = async (ref, purpose, amount, more = {}) => { await db.query("INSERT INTO payments(tx_ref, user_id, purpose, amount, company_id, provider, status, message, created_at) VALUES ($1,$2,$3,$4,$5,'relworx',$6,$7,NOW() - ($8 || ' minutes')::interval)", [ref, rider.id, purpose, amount, more.company || null, more.status || 'pending', more.message || null, String(more.age || 0)]); return ref; };
  await payments._applyPayment(await pay('B1', 'company', 30000, { company: co.id }), 'x');
  await payments._applyPayment(await pay('B2', 'company', 30000, { company: co.id }), 'x');
  const after = await db.one('SELECT balance_due, wallet_balance FROM companies WHERE id = $1', [co.id]);
  ok(after.balance_due === 0 && after.wallet_balance === 30000, 'a company bill paid twice: the second payment goes into the company wallet');

  // Paid after we stopped waiting, and never paid.
  const w0 = await wallet(), settled = [];
  paid.set(await pay('LATE', 'topup', 3000, { status: 'expired', age: 45 }), 3000);
  await pay('NEVER', 'topup', 4000, { status: 'expired', age: 45 });
  paid.set(await pay('NO', 'topup', 5000, { status: 'failed', message: 'Insufficient balance.', age: 45 }), 5000);
  await payments.checkPending((p) => settled.push(p.tx_ref));
  await payments.checkPending((p) => settled.push(p.tx_ref));
  ok(await wallet() === w0 + 3000 && settled.join() === 'LATE', 'a prompt paid after it ran out is credited once, and only that one');
  ok((await db.one("SELECT status FROM payments WHERE tx_ref = 'NEVER'")).status === 'expired', 'one that was never paid stays as it was');

  // One slow answer about relays.
  const ice = await require('../src/talk').iceServers();
  ok(relayAsks === 2 && ice[0].urls[0] === 'turn:relay', 'no answer about call relays: asked once more, and the call gets one');

  // The database restarts while the server is running.
  const pools = [];
  require.cache[require.resolve('pg')] = { id: 'pg', loaded: true, exports: { Pool: class extends EventEmitter { constructor() { super(); pools.push(this); } async query() { return { rows: [], rowCount: 0 }; } } } };
  delete require.cache[require.resolve('../src/db')];
  process.env.DATABASE_URL = 'postgres://localhost/none';
  await require('../src/db').connect();
  let crashed = false; const quiet = console.error; console.error = () => {};
  try { pools[0].emit('error', new Error('terminating connection due to administrator command')); } catch { crashed = true; }
  console.error = quiet;
  ok(!crashed, 'the database closing a connection doesn’t stop the server');

  mock.closeAllConnections(); mock.close(); process.chdir(os.tmpdir()); fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'all safety checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
