// Mobile Money refused, then cash: the trip is only paid when the driver says they have the money, whatever order
// things happen in, and no money is ever counted twice. And cash is the default way to pay. Own server, stand-in Relworx.
const { chromium } = require('playwright-core'), { io } = require('socket.io-client');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const PORT = 3471, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let n0 = Date.now() % 1e7; const num = () => String(++n0).padStart(7, '0');
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const until = async (f, ms = 12000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(100)) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; } return null; };
(async () => {
  const sent = [], tx = new Map();
  const mock = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }).on('end', () => {
    const u = new URL(req.url, 'http://x'), send = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname.endsWith('/request-payment')) { const j = JSON.parse(b), id = 'r' + sent.length; tx.set(id, { ...j, status: 'pending' }); sent.push(id); return send({ success: true, internal_reference: id }); }
    const t = tx.get(u.searchParams.get('internal_reference')); send(t ? { success: true, status: t.status, customer_reference: t.reference, currency: 'UGX', amount: t.amount } : { success: false });
  }); });
  await new Promise((r) => mock.listen(0, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-cash-')), root = path.join(__dirname, '..');
  Object.assign(process.env, { PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '', RELWORX_API_KEY: 'k', RELWORX_ACCOUNT_NO: 'A', RELWORX_URL: `http://127.0.0.1:${mock.address().port}`, RELWORX_POLL_MS: '1000', SWEEP_MS: '1000' });
  process.chdir(dir); process.on('exit', () => { process.chdir(root); fs.rmSync(dir, { recursive: true, force: true }); });
  require(path.join(root, 'server.js')); const db = require(path.join(root, 'src/db.js'));
  for (let i = 0; i < 120; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } } await sleep(500);
  const call = async (p, body, token) => { const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() }; };
  const api = async (...a) => { const r = await call(...a); if (r.status >= 400) throw new Error(a[0] + ': ' + r.body.error); return r.body; };
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  const rider = await api('/auth/register', { name: 'Moses Okello', phone: '077' + num(), password: 'secret1' }), dphone = '075' + num();
  await api('/admin/drivers', { name: 'Ivan Kato', phone: dphone, password: 'secret1', vehicleType: 'boda', plate: 'UFP 749P', licenseNo: 'DL7', vehicleMake: 'Bajaj', vehicleColor: 'Blue' }, admin.token);
  const driver = await api('/auth/login', { phone: dphone, password: 'secret1' });
  const ds = io(BASE, { auth: { token: driver.token } }); await new Promise((r) => ds.on('connect', r));
  ds.emit('driver:location', { lat: 0.315, lng: 32.58 }); await sleep(200); await ds.emitWithAck('driver:online', true); ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  const trip = (id) => db.one('SELECT * FROM trips WHERE id = $1', [id]), bal = async () => +(await db.one('SELECT earnings_balance b FROM drivers')).b, wallet = async () => +(await db.one('SELECT wallet_balance b FROM users WHERE id = $1', [rider.user.id])).b;
  const ride = async (method = 'momo') => {
    const t = await api('/trips', { service: 'boda', paymentMethod: 'cash', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' }, distanceKm: 3.5, durationMin: 10 }, rider.token);
    await until(async () => (await trip(t.id)).status === 'accepted'); if (method === 'momo') await db.query("UPDATE trips SET payment_method = 'momo' WHERE id = $1", [t.id]);   // a trip paid at the end, as before paying first (test/payfirst.js)
    for (const [a, x] of [['arrived', {}], ['start', { pin: t.pin }], ['complete', {}]]) await api(`/trips/${t.id}/${a}`, x, driver.token);
    if (method === 'momo') await until(async () => +(await db.one("SELECT COUNT(*) n FROM payments WHERE trip_id = $1 AND provider_internal IS NOT NULL", [t.id])).n === 1);
    return trip(t.id);
  };
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const open = async (app, sess) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage(); p.on('pageerror', (e) => errors.push(`${app}: ${e.message}`));
    await p.addInitScript(([s, a]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_' + a]) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_' + a, s); sessionStorage.setItem('flytte_' + a, s); }, [JSON.stringify(sess), app]);
    await p.goto(`${BASE}/${app}`); return p;
  };
  const shot = (p, n) => process.env.SHOTS && sleep(700).then(() => p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }));
  const rp = await open('rider', rider), dp = await open('driver', driver), says = (p, re, ms) => until(async () => re.test(await p.innerText('#sheet')), ms);
  await rp.waitForSelector('#whereBtn', { timeout: 20000 }); await sleep(2500);

  // Cash is the default, and choosing Mobile Money for one ride doesn't change that.
  await rp.click('#whereBtn'); await rp.waitForSelector('#res .lrow'); await rp.evaluate(() => [...document.querySelectorAll('#res .lrow')].find((r) => /Acacia Mall/.test(r.innerText)).click());
  await rp.waitForSelector('#payRow', { timeout: 15000 }); ok(/Cash/.test(await rp.innerText('#payRow')), 'a new rider pays in cash unless they choose something else');
  await rp.click('#payRow'); await rp.waitForSelector('[data-p="mtn"], [data-p="airtel"]'); await sleep(400); await shot(rp, 'cash-pick'); await rp.click('[data-p="mtn"], [data-p="airtel"]');
  ok(await until(async () => /MoMo|Airtel/.test(await rp.innerText('#payRow'))) && !(await db.one('SELECT pay_pref FROM users WHERE id = $1', [rider.user.id])).pay_pref, 'Mobile Money can be picked for this ride only');
  await rp.click('#backBtn'); await rp.waitForSelector('#whereBtn'); await sleep(300); await rp.click('#whereBtn'); await rp.waitForSelector('#res .lrow'); await rp.evaluate(() => [...document.querySelectorAll('#res .lrow')].find((r) => /Acacia Mall/.test(r.innerText)).click());
  await rp.waitForSelector('#payRow', { timeout: 15000 }); ok(/Cash/.test(await rp.innerText('#payRow')), 'the next ride is back to cash'); await rp.click('#backBtn');

  // What happened on the phone: the request was cancelled, then cash.
  const b0 = await bal(), t1 = await ride(); tx.get(sent[0]).status = 'failed'; await rp.waitForSelector('#pay', { timeout: 12000 });
  const toCash = async () => { await rp.click('#otherPay'); await rp.click('.modal [data-w="cash"]'); };
  await toCash();
  ok(await says(rp, /Give your driver UGX [\d,]+ in cash/) && !/Total paid|Paid in cash/.test(await rp.innerText('#sheet')) && await rp.$('.check-big.due') && !(await rp.$('.confetti')), 'cancelled, then cash: the rider is told to hand it over, and nothing says paid'); await shot(rp, 'cash-rider');
  ok((await trip(t1.id)).payment_status === 'pending' && await bal() === b0, 'it isn’t paid yet, and the driver is charged nothing');
  ok(await until(() => dp.$('#cashYes')) && /Did Moses pay you UGX [\d,]+ in cash\?/.test(await dp.innerText('#sheet')), 'the driver is asked'); await shot(dp, 'cash-driver');
  ok(await rp.$('#rate') && !(await rp.evaluate(() => document.querySelector('#rate').classList.contains('hidden'))), 'the rider isn’t stuck on this screen');
  await dp.click('#cashNo'); ok(await says(rp, /hasn’t received the cash yet/) && (await api('/trips/unpaid', null, rider.token)).id === t1.id, '“Not yet”: the rider is told, and still owes the trip'); await shot(rp, 'cash-denied');
  ok((await call(`/trips/${t1.id}/cash-received`, {}, rider.token)).status === 403 && (await call(`/trips/${t1.id}/cash-not-received`, {}, rider.token)).status === 403, 'a rider can’t answer for the driver');
  await toCash(); await until(() => dp.$('#cashYes')); await dp.click('#cashYes');
  ok(await says(rp, /Paid in cash/) && !(await rp.$('.check-big.due')), '“Yes, received”: now the rider sees it as paid'); await shot(rp, 'cash-paid');
  const com = Math.round(t1.fare * 0.08), after1 = b0 - com + t1.discount; ok(await bal() === after1 && (await trip(t1.id)).payment_method === 'cash', 'only the commission moves, once');
  ok((await call(`/trips/${t1.id}/cash-received`, {}, driver.token)).status === 400 && await bal() === after1, 'answering twice changes nothing');

  // The request goes through late.
  const t2 = await ride(); await api(`/trips/${t2.id}/pay-cash`, {}, rider.token); tx.get(sent[1]).status = 'success';
  ok(await until(async () => (await trip(t2.id)).payment_status === 'paid'), 'approved on the phone after saying cash: paid by Mobile Money');
  const s2 = await trip(t2.id); ok(s2.payment_method === 'momo' && await bal() === after1 + t2.fare - Math.round(t2.fare * 0.08) && (await call(`/trips/${t2.id}/cash-received`, {}, driver.token)).status === 400, 'the driver is credited once, and can’t also mark it as cash');
  const w0 = await wallet(), t3 = await ride(); await api(`/trips/${t3.id}/pay-cash`, {}, rider.token); await api(`/trips/${t3.id}/cash-received`, {}, driver.token); const b3 = await bal(); tx.get(sent[2]).status = 'success';
  ok(await until(async () => await wallet() === w0 + t3.fare - t3.discount) && await bal() === b3, 'approved after the driver took cash: the money goes to the rider’s wallet, not the driver twice');
  // Changing their mind, and a driver who never answers.
  const t4 = await ride(); await api(`/trips/${t4.id}/pay-cash`, {}, rider.token); ok(await api('/trips/unpaid', null, rider.token) === null, 'while the driver is asked, the rider can book again');
  await api(`/trips/${t4.id}/pay`, {}, rider.token); ok((await trip(t4.id)).cash_state === null, 'going back to Mobile Money stops asking the driver');
  await api(`/trips/${t4.id}/pay-cash`, {}, rider.token); await sleep(1500); ok((await trip(t4.id)).payment_status === 'pending', 'no answer yet: still not paid');
  const b4 = await bal(); await db.query("UPDATE trips SET cash_claimed_at = NOW() - INTERVAL '25 hours' WHERE id = $1", [t4.id]);
  ok(await until(async () => (await trip(t4.id)).payment_status === 'paid') && await bal() === b4 - Math.round(t4.fare * 0.08) + t4.discount, 'a driver who never answers for a day: it counts as cash');
  const t5 = await ride('cash'); ok(t5.payment_status === 'paid' && (await call(`/trips/${t5.id}/pay-cash`, {}, rider.token)).status === 400, 'an ordinary cash trip works as before');
  // The books: every driver balance change has its line.
  const sum = +(await db.one("SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE user_id = $1", [driver.user.id])).s; ok(sum === await bal(), `the driver’s balance matches the list of payments (${sum})`);
  ok(!errors.length, 'no page errors ' + errors.join(' | '));
  await b.close(); ds.close(); mock.close(); console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
