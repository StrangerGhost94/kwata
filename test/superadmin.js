// The super admin's money and security, on a server and database of its own with a pretend Relworx:
//   - what Flytte can take never includes riders', drivers' or businesses' money;
//   - a withdrawal needs a passkey, a number saved for 24 hours, room in the day's limit, and an hour's wait;
//     it's sent once, can be cancelled, survives a lost answer, and is paid only when Relworx says so;
//   - freeze stops everything going out; a proof works for one request, once, by one person;
//   - finance has ceilings; staff, settings and big changes need proof; an altered audit log is noticed.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const code = require('./_staff').code, device = require('./_key');
let failed = 0; const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
const sent = [], asked = [], byRef = new Map(); let mode = 'ok', balance = 1000000;
const mock = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const send = (n, j) => { res.writeHead(n, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); }, u = new URL(req.url, 'http://x');
    if (u.pathname.endsWith('/send-payment')) {
      const b = JSON.parse(body); sent.push(b);
      if (mode === 'refuse') return send(403, { success: false, message: 'Not allowed.' });
      byRef.set(b.reference, { status: 'pending', amount: b.amount });
      if (mode === 'hang') return req.socket.destroy();
      return send(200, { success: true, internal_reference: 'int' + b.reference.slice(-8) });
    }
    if (u.pathname.endsWith('/request-payment')) {
      const b = JSON.parse(body); asked.push(b); byRef.set(b.reference, { status: 'pending', amount: b.amount });
      return send(200, { success: true, internal_reference: 'int' + b.reference.slice(-8) });
    }
    if (u.pathname.endsWith('/check-request-status')) {
      const q = u.searchParams.get('internal_reference'), [ref, t] = [...byRef].find(([r]) => r === q || 'int' + r.slice(-8) === q) || [];
      return t ? send(200, { success: true, status: t.status, customer_reference: ref, amount: t.amount, currency: 'UGX', charge: 500 }) : send(404, { success: false });
    }
    if (u.pathname.endsWith('/check-wallet-balance')) return balance == null ? send(500, {}) : send(200, { success: true, balance });
    if (u.pathname.endsWith('/validate')) return send(200, { success: true, customer_name: 'FLYTTE TECHNOLOGIES' });
    send(404, { success: false });
  });
});
(async () => {
  await new Promise((r) => mock.listen(0, r));
  const PORT = 3900 + (process.pid % 90), BASE = `http://localhost:${PORT}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-super-')), here = process.cwd();
  Object.assign(process.env, { RELWORX_API_KEY: 'test-key', RELWORX_ACCOUNT_NO: 'RELTEST123', RELWORX_URL: `http://localhost:${mock.address().port}`, RELWORX_PAYOUTS: '', DATABASE_URL: '', NODE_ENV: '', PORT: String(PORT), STEPUP: 'on', RELWORX_POLL_MS: '3600000' });
  process.chdir(dir); const log = console.log; console.log = () => {};
  require('../server.js');
  for (let i = 0; i < 160; i++) { try { if ((await fetch(BASE + '/health')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  console.log = (...a) => { if (!/^\[(sms|email) demo\]/.test(String(a[0]))) log(...a); };
  const db = require('../src/db'), money = require('../src/companymoney'), payouts = require('../src/payouts'), staff = require('../src/staff');
  const call = async (p, body, token, method, pass) => { const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(pass ? { 'X-Flytte-Pass': pass } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const signIn = async (phone, password, c) => (await call('/auth/login', { phone, password, code: c || code() })).body.token;
  const boss = await signIn('0700000000', 'admin123');
  const key = device(BASE);
  const pass = async (p, body, k = key, token = boss, method = 'POST', flags) => {
    const o = (await call('/me/staff/step/options', { method, path: p, body, level: 'key' }, token)).body.key; if (!o) return null;
    return (await call('/me/staff/step/prove', { credential: k.get(o, flags) }, token)).body.pass;
  };
  const codePass = async (p, body, token = boss, method = 'POST') => (await call('/me/staff/step/prove', { code: code(), method, path: p, body }, token)).body.pass;
  const proven = async (p, body) => call(p, body, boss, 'POST', await pass(p, body));
  const W = '/admin/company/withdraw', over = async () => (await call('/admin/company', null, boss)).body;
  try {
    // ---- what's Flytte's ----
    const person = (role, wallet) => db.one("INSERT INTO users(name, phone, password_hash, role, wallet_balance) VALUES ('Test Person',$1,'x',$2,$3) RETURNING id", ['+2567' + String(Math.random()).slice(2, 10), role, wallet]);
    const rider = (await person('rider', 200000)).id, drv = (await person('driver', 0)).id;
    await db.query("INSERT INTO drivers(user_id, vehicle_type, services, plate, momo_number, status, earnings_balance) VALUES ($1,'boda','boda','UAA 1A','0772123456','approved',150000)", [drv]);
    await db.query("INSERT INTO companies(name, wallet_balance) VALUES ('Test Company', 50000)");
    await db.query("INSERT INTO payments(tx_ref, user_id, purpose, amount, status) VALUES ('T1',$1,'topup',10000,'pending')", [rider]);
    let o = await over();
    ok(o.balance === 1000000 && o.riders === 200000 && o.drivers === 150000 && o.business === 50000 && o.checking === 10000, 'the balance is split: riders, drivers, businesses, payments still being checked');
    ok(o.fees === 4500 && o.left === 585500 && o.canTake === Math.floor(585500 / 1.03), 'Flytte can take only what’s left, after keeping some for fees');

    // ---- passkeys ----
    const acc = { label: 'Company MTN', phone: '0772 000111' };
    ok((await call('/admin/company/accounts', acc, boss)).body.code === 'NEED_KEY', 'without a passkey, company money can’t be touched');
    ok((await call('/me/staff/keys/options', { code: '000000' }, boss)).status === 400, 'adding a passkey needs the right authenticator code');
    const reg = (await call('/me/staff/keys/options', { code: code() }, boss)).body;
    const added = await call('/me/staff/keys', { credential: key.create(reg) }, boss);
    ok(added.status === 200 && (await over()).keys[0].ready, 'the very first passkey works at once');
    const key2 = device(BASE), reg2 = (await call('/me/staff/keys/options', { code: code() }, boss)).body;
    await call('/me/staff/keys', { credential: key2.create(reg2) }, boss);
    ok((await over()).keys.filter((k) => !k.ready).length === 1, 'the next one waits 24 hours before it can approve money');
    ok((await call('/me/staff/keys', { credential: key2.create(reg2) }, boss)).status === 400, 'an old set-up can’t be replayed');

    // ---- numbers ----
    ok((await call('/admin/company/accounts', acc, boss)).body.code === 'STEPUP_KEY', 'adding a number asks for the passkey');
    ok((await call('/admin/company/accounts', acc, boss, 'POST', await codePass('/admin/company/accounts', acc))).body.code === 'STEPUP_KEY', 'an authenticator code isn’t enough for company money');
    ok((await call('/admin/company/accounts', { ...acc, phone: '0772 000999' }, boss, 'POST', await pass('/admin/company/accounts', acc))).body.code === 'STEPUP_KEY', 'a proof for one number doesn’t work for another');
    ok(!(await pass('/admin/company/accounts', acc, key, boss, 'POST', 0x01)), 'a touch without a fingerprint or face isn’t enough');
    ok(!(await pass('/admin/company/accounts', acc, device(BASE))), 'someone else’s device isn’t enough');
    const p1 = await pass('/admin/company/accounts', acc), a1 = await call('/admin/company/accounts', acc, boss, 'POST', p1);
    ok(a1.status === 200 && new Date(a1.body.usableAt) - Date.now() > 23.9 * 3600e3, 'the number is saved, usable in 24 hours');
    ok((await call('/admin/company/accounts', { ...acc, phone: '0702 000222' }, boss, 'POST', p1)).status === 403, 'a proof works once');
    const accountId = (await over()).accounts[0].id, want = { amount: 100000, accountId, reason: 'Office rent' };
    ok((await over()).accounts[0].holder === 'FLYTTE TECHNOLOGIES' && /24 hours/.test((await call(W, want, boss)).body.error), 'the name on the number shows, and it can’t be used yet');
    await db.query("UPDATE company_accounts SET usable_at = NOW() - INTERVAL '1 minute'");

    // ---- asking ----
    for (const [b, re, m] of [[{ ...want, amount: 580000 }, /take up to/, 'more than Flytte’s share'], [{ ...want, amount: 100 }, /from UGX 500/, 'too little'], [{ ...want, amount: 1000.5 }, /amount/, 'part of a shilling'], [{ ...want, amount: -5000 }, /amount/, 'a minus amount'], [{ ...want, accountId: 99 }, /where/, 'an unknown number'], [{ ...want, reason: '' }, /for/, 'no reason']])
      ok((await call(W, b, boss)).status === 400 && re.test((await call(W, b, boss)).body.error), `refused: ${m}`);
    balance = null; ok(/can’t be read/.test((await call(W, want, boss)).body.error), 'refused when the balance can’t be read'); balance = 1000000;
    ok((await call(W, want, boss)).body.code === 'STEPUP_KEY', 'a good request asks for the passkey');
    ok(!(await call(W, want, boss, 'POST', await pass(W, want, key2))).body.ok, 'the new passkey can’t approve it yet');
    const w1 = await proven(W, want);
    ok(w1.body.ok && new Date(w1.body.sendAfter) - Date.now() > 59 * 60e3, 'it’s saved, to go in one hour');
    await money.tick(); ok(sent.length === 0, 'nothing is sent before the hour is up');
    const twice = await Promise.all([1, 2].map(async () => { const b = { ...want, amount: 300000 }; return call(W, b, boss, 'POST', await pass(W, b)); }));
    ok(twice.filter((x) => x.body.ok).length <= 1, 'two big requests at once can’t take the same money twice');
    ok(!(await call('/admin/company/withdrawals/999/cancel', {}, boss)).body.ok, 'cancelling one that doesn’t exist says so');
    const big = (await over()).withdrawals.find((x) => x.amount === 300000); if (big) ok((await call(`/admin/company/withdrawals/${big.id}/cancel`, {}, boss)).status === 200, 'cancelling is one tap');

    // ---- sending ----
    const due = () => db.query("UPDATE company_withdrawals SET send_after = NOW() - INTERVAL '1 second' WHERE status = 'waiting'"), again = () => db.query('UPDATE company_withdrawals SET checked_at = NULL');
    await due(); await Promise.all([money.tick(), money.tick()]);
    let w = await db.one('SELECT * FROM company_withdrawals WHERE id = $1', [w1.body.id]);
    ok(sent.length === 1 && sent[0].amount === 100000 && sent[0].msisdn === '+256772000111' && sent[0].reference === w.provider_ref && w.status === 'sending', 'after the hour it’s sent, once, to the right number');
    byRef.get(w.provider_ref).status = 'success'; await call('/payments/relworx/payout', { customer_reference: w.provider_ref }, '');
    w = await db.one('SELECT * FROM company_withdrawals WHERE id = $1', [w.id]);
    ok(w.status === 'paid', 'paid once Relworx confirms (the webhook only makes us ask)');
    const go = async (m, amount = 20000) => { mode = m; const id = (await proven(W, { ...want, amount })).body.id; await due(); await money.tick(); mode = 'ok'; return id; };
    const at = async (id) => (await db.one('SELECT status, message FROM company_withdrawals WHERE id = $1', [id]));
    const r1 = await go('refuse'); ok((await at(r1)).status === 'failed' && /Not allowed/.test((await at(r1)).message), 'refused by Relworx: marked not sent, with the reason');
    const n0 = sent.length, h1 = await go('hang'); ok((await at(h1)).status === 'sending', 'no answer: stays on its way');
    await again(); await money.tick(); ok(sent.length === n0 + 1, 'and is never sent again');
    byRef.get(sent[n0].reference).status = 'failed'; await again(); await money.tick(); ok((await at(h1)).status === 'failed', 'Relworx’s answer settles it');
    const s1 = (await proven(W, { ...want, amount: 50000 })).body.id; balance = 420000; await due(); await money.tick(); balance = 1000000;
    ok((await at(s1)).status === 'failed' && /enough/.test((await at(s1)).message), 'if the money is no longer Flytte’s when it’s time, it isn’t sent');

    // ---- limit and freeze ----
    ok((await call('/admin/company/limit', { limit: 150000 }, boss)).body.limit === 150000, 'lowering the daily limit is immediate, no proof');
    ok(/limit/.test((await call(W, { ...want, amount: 60000 }, boss)).body.error), 'today’s limit counts what already went');
    ok((await call('/admin/company/limit', { limit: 900000 }, boss)).body.code === 'STEPUP_KEY', 'raising it needs the passkey');
    const up = await proven('/admin/company/limit', { limit: 900000 }); ok(up.body.limit === 150000 && up.body.nextLimit === 900000, 'and waits 24 hours');
    await db.query("UPDATE company_state SET next_limit_at = NOW() - INTERVAL '1 second'"); ok((await over()).limit === 900000, 'then counts');
    const f1 = (await proven(W, { ...want, amount: 20000 })).body.id, co = (await db.one("INSERT INTO withdrawals(driver_id, amount, momo_number) VALUES ($1,5000,'0772123456') RETURNING id", [drv])).id;
    await call('/admin/company/freeze', {}, boss); const n1 = sent.length; await due(); await money.tick();
    ok((await at(f1)).status === 'cancelled' && /frozen/.test((await payouts.send(co, 'auto')).error) && sent.length === n1, 'freeze: waiting withdrawals are cancelled and driver cash outs stop, automatic ones too');
    ok(/frozen/.test((await call(W, want, boss)).body.error) && (await call('/admin/company/unfreeze', {}, boss)).body.code === 'STEPUP_KEY', 'nothing can be asked for, and unfreezing needs the passkey');
    ok((await proven('/admin/company/unfreeze', {})).body.frozenAt === null && !(await payouts.send(co, 'admin:1')).error, 'then money can go again');
    ok((await proven('/admin/company/record', { amount: 70000, label: 'Stanbic', reason: 'Licence' })).body.ok && (await over()).withdrawals[0].status === 'recorded', 'a bank withdrawal made in Relworx is recorded');

    // ---- adding money ----
    const A = '/admin/company/add', put = { amount: 300000, phone: '0772 000111', note: 'Owner’s money' }, was = await over();
    ok((await call(A, { ...put, amount: 100 }, boss)).status === 400 && (await call(A, { ...put, amount: 6000000 }, boss)).status === 400 && (await call(A, { ...put, phone: '0312 000111' }, boss)).status === 400 && !asked.length, 'too little, too much or a wrong number: nothing is asked for');
    const in1 = (await call(A, put, boss)).body; let now = await over();
    ok(in1.pending && asked.length === 1 && asked[0].amount === 300000 && asked[0].msisdn === '+256772000111' && now.added[0].status === 'pending' && now.checking === was.checking && now.left === was.left && now.addedAll === 0, 'adding money asks that phone for the PIN; until then nothing changes');
    byRef.get(in1.tx_ref).status = 'success'; balance += 299500;
    await Promise.all([1, 2].map(() => call('/payments/relworx/webhook', { customer_reference: in1.tx_ref }, ''))); now = await over();
    ok(now.added.length === 1 && now.added[0].status === 'successful' && now.added[0].reason === 'Owner’s money' && now.added[0].fee === 500 && now.addedAll === 300000, 'it counts once Relworx confirms, once');
    ok(now.left === was.left + 299500 && now.riders === was.riders && now.drivers === was.drivers && now.business === was.business, 'and it’s all Flytte’s: nobody’s wallet changes');
    const in2 = (await call(A, { ...put, amount: 50000 }, boss)).body; byRef.get(in2.tx_ref).status = 'failed';
    ok((await call(`/payments/${in2.tx_ref}/status`)).body.status === 'failed' && (await over()).addedAll === 300000, 'a refused PIN adds nothing');
    ok((await call('/admin/company/record', { way: 'in', amount: 80000, label: 'Stanbic', reason: 'Loan' }, boss)).body.code === 'STEPUP_KEY', 'writing down a bank deposit needs the passkey');
    ok((await proven('/admin/company/record', { way: 'in', amount: 80000, label: 'Stanbic', reason: 'Loan' })).body.ok && (await over()).addedAll === 380000, 'then it’s in the list');
    const books = (await call('/admin/payments', null, boss)).body.books; ok(books.inAmount === 380000 && books.inFees === 500, 'and the books count both');
    balance = 1000000;

    // ---- finance and other staff ----
    const bcrypt = require('bcryptjs'), secret = staff.b32encode(Buffer.from('finance-secret-12345')), fin = (await db.one("INSERT INTO users(name, phone, password_hash, role, staff_role, totp_on, totp_secret) VALUES ('Fiona Finance','+256700000077',$1,'admin','finance',TRUE,$2) RETURNING id", [await bcrypt.hash('finance-pass-1', 4), staff.seal(secret)])).id;
    const ftok = await signIn('0700000077', 'finance-pass-1', staff.totp(secret));
    for (const p of ['/admin/company', '/admin/security', '/admin/system']) ok((await call(p, null, ftok)).status === 403, `finance can’t open ${p}`);
    ok((await call(W, want, ftok)).status === 403, 'finance can’t withdraw company money');
    ok((await call('/admin/company/add', { amount: 1000, phone: '0772000111' }, ftok)).status === 403, 'or ask for money to be added');
    const adj = `/admin/users/${drv}/adjust`, ab = (amount) => ({ account: 'driver', amount, reason: 'Fuel refund' });
    ok((await call(adj, ab(150000), ftok)).status === 403, 'finance can’t change a balance by more than UGX 100,000');
    ok((await call(adj, ab(40000), ftok)).status === 200 && (await call(adj, ab(60000), ftok)).body.code === 'STEPUP', 'from UGX 50,000 they confirm it’s them');
    for (let i = 0; i < 6; i++) await call(adj, ab(45000), ftok);
    ok(/a day/.test((await call(adj, ab(45000), ftok)).body.error), 'and there’s a ceiling a day');
    const c2 = (await db.one("INSERT INTO withdrawals(driver_id, amount, momo_number) VALUES ($1,6000,'0772123456') RETURNING id", [drv])).id;
    ok((await call(`/admin/withdrawals/${c2}`, { status: 'send' }, ftok)).status === 403 && (await call(`/admin/withdrawals/${c2}`, { status: 'paid' }, ftok)).status === 403, 'they can’t pay out to a driver they just credited');
    ok((await call(`/admin/withdrawals/${c2}`, { status: 'send' }, boss)).status === 200, 'someone else can');
    ok((await call('/admin/settings', { commissionPct: 9 }, boss, 'PUT')).body.code === 'STEPUP', 'changing prices or commission needs proof');
    ok((await call('/admin/settings', { commissionPct: 8 }, boss, 'PUT', await codePass('/admin/settings', { commissionPct: 8 }, boss, 'PUT'))).status === 200, 'an authenticator code is enough for that');
    const ns = { name: 'New Super', phone: '0700000088', role: 'super' };
    ok((await call('/admin/staff', ns, boss)).body.code === 'STEPUP' && (await call(`/admin/staff/${fin}`, { role: 'super' }, boss)).body.code === 'STEPUP', 'adding staff or changing a role needs proof');
    ok((await call(`/admin/staff/${fin}`, { role: 'super' }, ftok)).status === 403, 'finance can’t promote themselves');

    // ---- security and system ----
    const sec = (await call('/admin/security', null, boss)).body;
    ok(sec.sessions.some((s) => s.here) && sec.sessions.some((s) => s.name === 'Fiona Finance') && !JSON.stringify(sec).includes(secret), 'signed-in staff devices are listed');
    ok(sec.alerts.some((a) => /asked to withdraw/.test(a.text)) && sec.alerts.some((a) => /froze/.test(a.text)), 'alerts are kept');
    await call(`/admin/security/sessions/${sec.sessions.find((s) => s.name === 'Fiona Finance').id}/end`, {}, boss);
    ok((await call('/admin/stats', null, ftok)).status === 401, 'signing a device out works at once');
    const home = (await call('/admin/home', null, boss)).body; const nums = (await call('/admin/home/numbers?span=week', null, boss)).body; ok(home.need && home.now && nums.span === 'week' && nums.series.length === 7 && nums.before, 'Home has what needs you and its numbers'); ok((await call('/admin/home/numbers')).status === 401, 'and only for staff');
    const sys = (await call('/admin/system', null, boss)).body; ok(sys.checks.find((c) => c.id === 'relworx').state === 'on' && sys.checks.find((c) => c.id === 'db').state === 'on', 'System shows what’s working');
    await new Promise((r) => setTimeout(r, 300));
    const good = (await call('/admin/security/log', null, boss)).body; ok(good.ok && good.lines > 20, `the audit log is whole (${good.lines} lines)`);
    await new Promise((r) => setTimeout(r, 200));
    const row = await db.one("SELECT id, detail FROM admin_audit WHERE hash IS NOT NULL AND detail IS NOT NULL ORDER BY id LIMIT 1 OFFSET 2");
    await db.query('UPDATE admin_audit SET detail = $1 WHERE id = $2', ['{"amount":1}', row.id]);
    ok((await staff.checkLog()).badId === row.id, 'a changed line is found');
    await db.query('UPDATE admin_audit SET detail = $1 WHERE id = $2', [row.detail, row.id]); ok((await staff.checkLog()).ok, '(put back: whole again)');
    await db.query('DELETE FROM admin_audit WHERE id = (SELECT MAX(id) FROM admin_audit)'); ok(!(await staff.checkLog()).ok, 'a removed last line is found');
  } catch (e) { ok(false, e.stack); }
  mock.close(); process.chdir(here); fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'all super admin checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
