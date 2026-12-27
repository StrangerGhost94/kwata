// Mobile Money is paid before the ride: no driver is asked until the money is here, it is held for that ride, and it always
// ends up in exactly one place: with the driver, or in the rider's wallet. Own server, stand-in Relworx.
const { chromium } = require('playwright-core'), { io } = require('socket.io-client');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const PORT = 3472, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-first-')), root = path.join(__dirname, '..');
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
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const open = async (app, sess) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage(); p.on('pageerror', (e) => errors.push(`${app}: ${e.message}`));
    await p.addInitScript(([s, a]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_' + a]) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_' + a, s); sessionStorage.setItem('flytte_' + a, s); }, [JSON.stringify(sess), app]);
    await p.goto(`${BASE}/${app}`); return p;
  };
  const shot = (p, n) => process.env.SHOTS && sleep(700).then(() => p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }));

  const A = { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, B = { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' };
  let offers = 0; ds.on('trip:offer', () => offers++);
  const book = (extra = {}) => call('/trips', { service: 'boda', paymentMethod: 'momo', pickup: A, drop: B, distanceKm: 3.5, durationMin: 10, ...extra }, rider.token);
  const last = () => tx.get(sent[sent.length - 1]), is = (id, st) => until(async () => (await trip(id)).status === st), pays = () => { last().status = 'success'; return call('/payments/relworx/webhook', { customer_reference: last().reference }); };   // Relworx tells us at once
  const drive = async (t, steps = ['arrived', 'start', 'complete']) => { await is(t.id, 'accepted'); for (const a of steps) await api(`/trips/${t.id}/${a}`, a === 'start' ? { pin: t.pin } : a === 'complete' && t.dropCode ? { code: t.dropCode } : {}, driver.token); };
  const com = (t) => Math.round(t.fare * 0.08), held = async () => +(await db.one('SELECT COALESCE(SUM(prepaid),0) n FROM trips')).n;

  // Paid, then the ride.
  let w = await wallet(), d = await bal(), r = await book(), t = r.body;
  await sleep(1500); ok(r.status === 200 && t.status === 'awaiting_payment' && offers === 0 && sent.length === 1 && last().amount === t.fare - t.discount, 'booking asks for the PIN, for the price shown, and no driver is asked yet');
  const dup = await book(); ok(dup.body.id === t.id && sent.length === 1, 'tapping Request twice is one booking and one PIN request');
  ok((await api('/trips/active', null, rider.token)).id === t.id && !(await api('/trips/history', null, rider.token)).length, 'closing the app keeps it waiting, and it isn’t in the history yet');
  await pays(); ok(await is(t.id, 'accepted') && offers === 1 && (await trip(t.id)).prepaid === t.fare - t.discount && await wallet() === w, 'paid: now a driver is asked, and the money is held for this ride, not spendable');
  ok((await call(`/trips/${t.id}/pay`, {}, rider.token)).status === 400, 'it can’t be paid twice');
  await drive(t); let x = await trip(t.id); ok(x.payment_status === 'paid' && x.payment_method === 'momo' && x.prepaid === 0 && await bal() === d + t.fare - com(t) && await wallet() === w, 'at the end the driver is paid at once, and nobody is asked for anything');
  ok(sent.length === 1, 'and no second PIN request goes out');

  // Changing their mind.
  t = (await book()).body; ok((await call(`/trips/${t.id}/cancel`, {}, rider.token)).status === 200 && !(await api('/trips/history', null, rider.token)).some((h) => h.id === t.id), 'cancelled before paying: nothing owed, and no clutter in the history');
  w = await wallet(); last().status = 'success'; ok(await until(async () => await wallet() === w + last().amount, 25000) && (await trip(t.id)).status === 'cancelled', 'if they approve it after cancelling, the money goes to their wallet and no driver is sent');
  t = (await book()).body; await pays(); await is(t.id, 'accepted'); w = await wallet(); r = await call(`/trips/${t.id}/cancel`, {}, rider.token); ok(r.body.backToWallet === t.payable && await wallet() === w + t.payable && await held() === 0, 'cancelled after paying: all of it goes to the wallet');
  t = (await book()).body; await pays(); await is(t.id, 'accepted'); await db.query("UPDATE trips SET accepted_at = NOW() - INTERVAL '10 minutes' WHERE id = $1", [t.id]); w = await wallet(); d = await bal();
  r = await call(`/trips/${t.id}/cancel`, {}, rider.token); ok(await wallet() === w + t.payable - r.body.fee && await bal() === d + r.body.fee, `cancelled late: the driver’s fee (UGX ${r.body.fee}) comes out of it, the rest goes back`);
  const t1 = (await book()).body, p1 = last(); r = await book({ paymentMethod: 'cash' }); w = await wallet(); ok(r.status === 200 && (await trip(t1.id)).status === 'cancelled', 'not paid, then booked with cash instead: the cash booking takes its place');
  p1.status = 'success'; await call('/payments/relworx/webhook', { customer_reference: p1.reference }); ok(await until(async () => await wallet() === w + p1.amount), 'and a late approval of the first goes to the wallet'); await drive(r.body);

  // Nobody pays, or the payment is refused.
  t = (await book()).body; last().status = 'failed'; await call('/payments/relworx/webhook', { customer_reference: last().reference }); ok(await until(async () => ((await api('/trips/active', null, rider.token)).payPrompt || {}).state === 'failed'), 'refused: the rider is told');
  ok((await call(`/trips/${t.id}/pay-cash`, {}, rider.token)).status === 200 && (await trip(t.id)).payment_method === 'cash', '“Cash” instead: the ride goes ahead in cash'); d = await bal(); await drive(t); ok(await bal() === d - com(t) + t.discount, 'and counts as an ordinary cash ride');
  t = (await book()).body; await db.query("UPDATE payments SET created_at = NOW() - INTERVAL '11 minutes' WHERE trip_id = $1", [t.id]); await db.query("UPDATE trips SET created_at = NOW() - INTERVAL '11 minutes' WHERE id = $1", [t.id]); ok(await is(t.id, 'cancelled'), 'never answered: given up after ten minutes');
  await db.query('UPDATE users SET pay_phone = $1 WHERE id = $2', ['+254712345678', rider.user.id]); r = await book(); ok(r.status === 503 && /MTN or Airtel/.test(r.body.error) && !(await db.one("SELECT id FROM trips WHERE status = 'awaiting_payment'")), 'a number that can’t pay: a clear message, and nothing is left hanging'); await db.query('UPDATE users SET pay_phone = NULL WHERE id = $1', [rider.user.id]);

  // No driver, no-show, Flytte cancels.
  await ds.emitWithAck('driver:online', false); t = (await book()).body; await pays(); await is(t.id, 'requested'); w = await wallet(); await db.query("UPDATE trips SET search_started_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [t.id]);
  ok(await until(async () => (await trip(t.id)).status === 'no_drivers' && await wallet() === w + t.payable, 40000), 'no driver found: the money goes to the wallet'); await ds.emitWithAck('driver:online', true);
  t = (await book()).body; await pays(); await drive(t, ['arrived']); await db.query("UPDATE trips SET arrived_at = NOW() - INTERVAL '30 minutes' WHERE id = $1", [t.id]); w = await wallet(); r = await api(`/trips/${t.id}/noshow`, {}, driver.token); ok(await wallet() === w + t.payable - r.fee, `a no-show: the fee (UGX ${r.fee}) comes out of it, the rest goes back`);
  t = (await book()).body; await pays(); await is(t.id, 'accepted'); w = await wallet(); await api(`/admin/trips/${t.id}/cancel`, { reason: 'Driver phone died' }, admin.token); ok(await wallet() === w + t.payable, 'cancelled by Flytte: all of it goes back');

  // Errands: the budget is paid too, and what isn't spent comes back.
  t = (await book({ service: 'errand', errand: { items: ['Milk'], budget: 10000 } })).body; ok(last().amount === t.payable + 10000 && t.toPay === last().amount, 'an errand asks for the delivery and the budget together'); await pays(); await is(t.id, 'accepted');
  w = await wallet(); await api(`/trips/${t.id}/budget`, { budget: 12000 }, rider.token); ok(await wallet() === w - 2000 && (await trip(t.id)).prepaid === t.payable + 12000, 'raising the budget takes only the difference from the wallet');
  await db.query('UPDATE users SET wallet_balance = 0 WHERE id = $1', [rider.user.id]); ok((await call(`/trips/${t.id}/budget`, { budget: 20000 }, rider.token)).status === 400, 'without enough in the wallet it can’t be raised'); await db.query('UPDATE users SET wallet_balance = $1 WHERE id = $2', [w - 2000, rider.user.id]);
  await api(`/trips/${t.id}/arrived`, {}, driver.token); await api(`/trips/${t.id}/goods`, { total: 9000 }, driver.token); await api(`/trips/${t.id}/start`, {}, driver.token); w = await wallet(); d = await bal(); await api(`/trips/${t.id}/complete`, { code: t.dropCode }, driver.token);
  ok(await wallet() === w + 3000 && await bal() === d + t.fare - com(t) + 9000, 'the courier gets the goods back in full, and the UGX 3,000 left goes to the wallet');

  // Booked for later.
  t = (await book({ scheduledFor: new Date(Date.now() + 3 * 3600e3).toISOString() })).body; ok(t.status === 'awaiting_payment', 'a ride for later is paid when it’s booked'); await pays(); ok(await is(t.id, 'scheduled'), 'and is booked once paid'); w = await wallet(); await api(`/trips/${t.id}/cancel`, {}, rider.token); ok(await wallet() === w + t.payable, 'cancelling it gives the money back');

  // A restart between the payment and the search, or a crash before the money went back.
  t = (await book()).body; await db.query("UPDATE trips SET status = 'cancelled', prepaid = 4321 WHERE id = $1", [t.id]); w = await wallet(); ok(await until(async () => await wallet() === w + 4321), 'held money on a trip that ended is always found and returned'); await sleep(2500); ok(await wallet() === w + 4321, 'once only');

  // On screen.
  await db.query("UPDATE trips SET rider_rating = 0, driver_rating = 0 WHERE status = 'completed'");
  const rp = await open('rider', rider), dp = await open('driver', driver), says = (p, re, ms) => until(async () => re.test(await p.innerText('#sheet')), ms), ref = () => sent.length;
  await rp.waitForSelector('#whereBtn', { timeout: 20000 }); await sleep(2500);
  const choose = async () => { await rp.click('#whereBtn'); await rp.waitForSelector('#res .lrow'); await rp.evaluate(() => [...document.querySelectorAll('#res .lrow')].find((q) => /Acacia Mall/.test(q.innerText)).click()); await rp.waitForSelector('#payRow', { timeout: 15000 }); await rp.click('#payRow'); await rp.waitForSelector('[data-p="mtn"], [data-p="airtel"]'); await sleep(400); };
  await choose(); const order = await rp.evaluate(() => [...document.querySelectorAll('.pay-item')].map((q) => q.dataset.p || 'off')); ok(order[0] === 'cash' && /mtn|airtel/.test(order[1]) && order[2] === 'wallet' && order.length === 4, `the payment list: cash first, then Mobile Money, wallet, card (${order})`); await shot(rp, 'first-list');
  await rp.click('[data-p="mtn"], [data-p="airtel"]'); ok(await says(rp, /07\d\d \d{3} \d{3}, pay before the ride/) && !/\$\{/.test(await rp.innerText('#sheet')), 'the ride screen shows the number, and that it’s paid before the ride'); await shot(rp, 'first-quote'); await rp.click('#request');
  ok(await says(rp, /Approve on your phone[\s\S]*UGX [\d,]+[\s\S]*find your driver once it’s paid/), 'after Request: approve on your phone'); await shot(rp, 'first-wait');
  ok(await until(() => rp.evaluate(() => { const q = document.querySelector('#payStop').getBoundingClientRect(); return q.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; }), 3000), 'everything fits on the screen');
  last().status = 'failed'; ok(await says(rp, /Payment not completed/) && await rp.$('#payAgain'), 'refused: it says so, with Try again'); await shot(rp, 'first-failed');
  await rp.click('#payOther'); await rp.waitForSelector('.modal [data-w="cash"]'); await shot(rp, 'first-other'); await rp.click('.modal [data-close]'); await sleep(500);
  let n1 = ref(); await rp.click('#payAgain'); ok(await until(() => ref() === n1 + 1) && await says(rp, /Approve on your phone/), 'Try again sends a new request');
  await rp.reload(); ok(await says(rp, /Approve on your phone/, 20000), 'opening the app again comes back to the same screen'); await sleep(2500);
  await rp.click('#payOther'); await rp.waitForSelector('.modal [data-w="cash"]'); await sleep(400);
  await pays(); ok(await until(async () => !(await rp.$('.modal [data-w]'))), 'approved while “Other ways to pay” is open: it closes by itself'); ok(await until(() => rp.evaluate(() => /is on the way/.test(document.body.innerText)), 15000), 'approved: the screen moves on by itself and a driver is coming'); ok(await says(dp, /Already paid\. Don’t take cash/), 'the driver sees it’s already paid'); await shot(dp, 'first-driver');
  t = await db.one('SELECT * FROM trips ORDER BY id DESC LIMIT 1'); await drive({ id: t.id, pin: t.pin }); ok(await says(rp, /Total paid|Paid/) && !(await rp.$('#pay')) && !(await rp.$('#otherPay')), 'at the end the rider is only asked to rate'); await shot(rp, 'first-done');
  await db.query("UPDATE trips SET rider_rating = 0, driver_rating = 0 WHERE status = 'completed'"); await ds.emitWithAck('driver:online', false); await rp.reload(); await rp.waitForSelector('#whereBtn', { timeout: 20000 }); await sleep(2500);
  await choose(); await rp.click('[data-p="mtn"], [data-p="airtel"]'); await says(rp, /pay before the ride/); await rp.click('#request'); await says(rp, /Approve on your phone/); await rp.click('#payStop'); ok(await until(() => rp.$('#request')), 'Cancel goes back to the prices');
  await sleep(1200); await rp.waitForSelector('#request:not([disabled])'); await rp.click('#request'); await says(rp, /Approve on your phone/); await pays(); await says(rp, /Finding your driver/, 15000); await db.query("UPDATE trips SET search_started_at = NOW() - INTERVAL '1 hour' WHERE status = 'requested'");
  ok(await says(rp, /UGX [\d,]+ is in your Flytte Wallet/, 40000), 'no driver: the screen says the money is in the wallet'); await shot(rp, 'first-none');

  // The books: every shilling in is with a driver, in the wallet, or Flytte's.
  const sum = +(await db.one('SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE user_id = $1', [driver.user.id])).s; ok(sum === await bal(), `the driver’s balance matches the list of payments (${sum})`); ok(await held() === 0, 'nothing is left held');
  ok(!errors.length, 'no page errors ' + errors.join(' | '));
  await b.close(); ds.close(); mock.close(); console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
