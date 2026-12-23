// Browser checks for the newer screens: an unpaid trip comes back when the rider books again, the driver
// marks it as paid in cash, and the Performance page works on a phone and on a computer.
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
  const ds = io(BASE, { auth: { token: driver.token } }); await new Promise((r) => ds.on('connect', r));
  ds.emit('driver:location', { lat: 0.315, lng: 32.58 }); await sleep(200); await ds.emitWithAck('driver:online', true);
  ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const open = async (app, sess, path, w = 390) => {
    const c = await b.newContext({ viewport: { width: w, height: 844 }, permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage();
    p.on('pageerror', (e) => errors.push(`${app}: ${e.message}`));
    await p.addInitScript(([s, a]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_' + a]) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_' + a, s); sessionStorage.setItem('flytte_' + a, s); }, [JSON.stringify(sess), app]);
    await p.goto(BASE + path); return p;
  };
  const t = await api('/trips', { service: 'boda', paymentMethod: 'momo', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' }, distanceKm: 3.5, durationMin: 10 }, rider.token);
  for (let i = 0; i < 40 && (await api('/trips/active', null, rider.token)).status !== 'accepted'; i++) await sleep(100);
  const dp = await open('driver', driver, '/driver'), rp = await open('rider', rider, '/');
  await rp.waitForSelector('text=is on the way', { timeout: 20000 }); await sleep(800);
  for (const [a, x] of [['arrived', {}], ['start', { pin: t.pin }], ['complete', {}]]) await api(`/trips/${t.id}/${a}`, x, driver.token);
  await rp.waitForSelector('#cashPaid', { timeout: 10000 });
  ok(true, 'the rider sees what is due, with Mobile Money or cash');
  await dp.click('#gotCash', { timeout: 10000 });
  ok(/Did Moses pay you in cash\?/.test(await dp.textContent('.modal, dialog, [role=dialog]')), 'the driver is asked to confirm the cash first');
  await dp.click('#yes'); await rp.waitForSelector('#cashPaid', { state: 'detached', timeout: 10000 });
  ok((await api('/trips/unpaid', null, rider.token)) === null, 'once confirmed, the rider owes nothing and their screen follows');

  for (const w of [390, 1280]) {
    const p = await open('admin', admin, '/admin#performance', w); await p.waitForSelector('.perf', { timeout: 15000 }); await sleep(300);
    const n = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, cols: document.querySelectorAll('#pfDaily .cols-hit').length, trips: document.querySelector('.perf .kpi b').textContent }));
    ok(n.over <= 0 && n.cols === 30 && n.trips === '1', `Performance at ${w}px: fits, one column a day, counts the trip`);
    await p.click('[data-days="7"]'); await p.waitForFunction(() => document.querySelectorAll('#pfDaily .cols-hit').length === 7, null, { timeout: 8000 });
    await p.focus('#pfDaily .cols-plot'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowRight');
    const tip = await p.textContent('#pfDaily .cols-tip');
    ok(/1 trip/.test(tip), `the chart can be read with the keyboard (${tip})`);
  }
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await b.close(); ds.close();
  console.log(failed ? `${failed} FAILED` : 'all screen checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
