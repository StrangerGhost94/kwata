// The trip on screen is always the true one: news missed while the phone had no connection is caught up on,
// a scheduled ride that starts takes over from a finished one, and a money button counts once.
// Real pages in Chrome, on the server test/run.js starts.
const { chromium } = require('playwright-core');
const { io } = require('socket.io-client');
const BASE = process.env.BASE || 'http://localhost:3000';
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return require('fs').statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
async function api(path, body, token) {
  const r = await fetch(BASE + '/api' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!r.ok) throw new Error(`${path}: ${j.error}`); return j;
}
(async () => {
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  const rider = await api('/auth/register', { name: 'Moses Okello', phone: '077' + rnd(), password: 'secret1' }), phone = '075' + rnd();
  await api('/admin/drivers', { name: 'Ivan Kato', phone, password: 'secret1', vehicleType: 'boda', plate: 'UFP 749P', licenseNo: 'DL7', vehicleMake: 'Bajaj', vehicleColor: 'Blue' }, admin.token);
  const driver = await api('/auth/login', { phone, password: 'secret1' });
  await api(`/admin/users/${driver.user.id}/adjust`, { account: 'driver', amount: 100000, reason: 'Test money' }, admin.token);
  const ds = io(BASE, { auth: { token: driver.token } }); await new Promise((r) => ds.on('connect', r));
  ds.emit('driver:location', { lat: 0.315, lng: 32.58 }); await sleep(200); await ds.emitWithAck('driver:online', true);
  ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const open = async (app, sess, path, w = 390) => {
    const c = await b.newContext({ viewport: { width: w, height: 844 }, permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage();
    p.on('pageerror', (e) => errors.push(`${app}: ${e.message}`));
    await p.addInitScript(([s, a]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_' + a]) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_' + a, s); sessionStorage.setItem('flytte_' + a, s); }, [JSON.stringify(sess), app]);
    // Keep hold of the page's live connection, to drop it and bring it back like a weak network does.
    await p.addInitScript(() => { let real; Object.defineProperty(window, 'io', { configurable: true, get: () => real && Object.assign((...a) => (window.__sock = real(...a)), real), set: (v) => { real = v; } }); });
    await p.goto(BASE + path); return p;
  };
  const dp = await open('driver', driver, '/driver'), rp = await open('rider', rider, '/rider');
  await rp.waitForSelector('#whereBtn', { timeout: 20000 }); await sleep(2500);   // past the splash
  const lose = (p) => p.evaluate(() => { window.__sock.disconnect(); }), back = (p) => p.evaluate(() => { window.__sock.connect(); });
  const body = { service: 'boda', paymentMethod: 'cash', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' }, distanceKm: 3.5, durationMin: 10 };
  const onWay = () => rp.waitForSelector('text=is on the way', { timeout: 20000 });
  const seen = (p, sel, ms = 8000) => p.waitForSelector(sel, { timeout: ms }).then(() => true, () => false);

  // 1. The rider cancels while the driver's phone has no connection.
  let t = await api('/trips', body, rider.token); await onWay();
  await dp.waitForSelector('#cancel', { timeout: 10000 });
  await lose(dp); await api(`/trips/${t.id}/cancel`, {}, rider.token); await sleep(500);
  ok(!!(await dp.$('#cancel')), 'without a connection the driver still sees the trip');
  await back(dp);
  ok(await seen(dp, 'text=cancelled this trip'), 'back online, the driver is told the customer cancelled');
  await sleep(400); ok(!(await dp.$('#cancel')), 'and the trip is off their screen');

  // 2. Flytte cancels a stuck trip while the rider's phone has no connection.
  await rp.waitForSelector('#whereBtn', { timeout: 10000 });
  t = await api('/trips', body, rider.token); await onWay();
  await lose(rp); await api(`/admin/trips/${t.id}/cancel`, { reason: 'Driver phone died' }, admin.token); await sleep(500);
  await back(rp);
  ok(await seen(rp, 'text=Flytte cancelled this trip'), 'back online, the rider is told Flytte cancelled it');
  ok(await seen(rp, '#whereBtn'), 'and can book again');

  // 3. With a connection: Flytte's own reason is shown, never "your driver cancelled".
  t = await api('/trips', body, rider.token); await onWay();
  await api(`/admin/trips/${t.id}/cancel`, { reason: 'Driver phone died' }, admin.token);
  ok(await seen(rp, 'text=Driver phone died'), 'the rider reads why Flytte cancelled, not that the driver did');

  // 4. A ride booked days ago starts while the last trip still waits for its rating.
  const later = await api('/trips', { ...body, scheduledFor: new Date(Date.now() + 5 * 3600e3).toISOString() }, rider.token);
  t = await api('/trips', body, rider.token); await onWay();
  await api(`/trips/${t.id}/arrived`, {}, driver.token); await api(`/trips/${t.id}/start`, { pin: t.pin }, driver.token); await api(`/trips/${t.id}/complete`, {}, driver.token);
  await rp.waitForSelector('#rate', { timeout: 10000 });
  await api(`/admin/trips/${later.id}/search-now`, {}, admin.token);
  ok(await onWay().then(() => true, () => false), 'the scheduled ride that starts takes over the screen');
  await api(`/trips/${later.id}/cancel`, {}, rider.token);

  // 5. Cash out tapped twice.
  await dp.reload(); await dp.waitForSelector('[data-tab="earnings"]', { state: 'attached', timeout: 20000 }); await sleep(2500);   // the last trip's screen may already cover it
  const next = await dp.$('#next'); if (next) { await next.click(); await sleep(500); }   // done with the last trip
  await dp.evaluate(() => document.querySelector('[data-tab="earnings"]').click());
  await dp.waitForSelector('#cash:not([disabled])', { timeout: 10000 }); await dp.click('#cash'); await dp.waitForSelector('#wd'); await dp.fill('#wamt', '20000');
  await dp.evaluate(() => { const w = document.querySelector('#wd'); w.click(); w.click(); });
  await dp.waitForSelector('text=is on its way', { timeout: 10000 }); await sleep(500);
  ok((await api('/driver/earnings', null, driver.token)).withdrawals.length === 1, 'tapping Cash out twice sends one cash out');

  ok(!errors.length, 'no errors on either page' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await b.close(); ds.close();
  console.log(failed ? `${failed} FAILED` : 'all catch-up checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
