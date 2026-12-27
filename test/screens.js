// Browser checks for the newer screens, on its own server with a simulated Relworx: a Mobile Money trip asks
// for the PIN by itself and both phones follow, the driver can confirm cash, and the Performance page works on a phone and on a computer.
const { chromium } = require('playwright-core');
const { io } = require('socket.io-client');
const PORT = 3421, MOCK = 3422, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return require('fs').statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
async function api(path, body, token) {
  const r = await fetch(BASE + '/api' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!r.ok) throw new Error(`${path}: ${j.error}`); return j;
}
const tx = new Map(), sent = [];   // simulated Relworx: internal reference → payment
const mock = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x'), send = (j) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (u.pathname.endsWith('/request-payment')) { const b = JSON.parse(body), id = 'r' + sent.length; tx.set(id, { ...b, status: 'pending' }); sent.push(id); return send({ success: true, internal_reference: id }); }
    if (u.pathname.endsWith('/validate')) return send({ success: true, customer_name: 'MOSES OKELLO' });
    const t = tx.get(u.searchParams.get('internal_reference'));
    send(t ? { success: true, status: t.status, customer_reference: t.reference, currency: 'UGX', amount: t.amount } : { success: false });
  });
});
(async () => {
  await new Promise((r) => mock.listen(MOCK, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-screens-'));
  const root = path.join(__dirname, '..'); Object.assign(process.env, { PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '', RELWORX_API_KEY: 'k', RELWORX_ACCOUNT_NO: 'A', RELWORX_URL: `http://localhost:${MOCK}`, RELWORX_POLL_MS: '2000' });   // in this process, so a check can also set the scene in the database
  process.chdir(dir); process.on('exit', () => { process.chdir(root); fs.rmSync(dir, { recursive: true, force: true }); }); require(path.join(root, 'server.js'));
  for (let i = 0; i < 120; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } } await sleep(500);
  const shot = (p, n) => (process.env.SHOTS ? sleep(700).then(() => p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') })) : null);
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
  const dp = await open('driver', driver, '/driver'), rp = await open('rider', rider, '/rider');
  await rp.waitForSelector('#whereBtn', { timeout: 20000 }); await sleep(2500);   // past the splash
  const ride = async () => {
    const t = await api('/trips', { service: 'boda', paymentMethod: 'cash', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' }, distanceKm: 3.5, durationMin: 10 }, rider.token);
    await rp.waitForSelector('text=is on the way', { timeout: 20000 }); await require('../src/db').query("UPDATE trips SET payment_method = 'momo' WHERE id = $1", [t.id]);   // paid at the end, as before paying first
    for (const [a, x] of [['arrived', {}], ['start', { pin: t.pin }], ['complete', {}]]) await api(`/trips/${t.id}/${a}`, x, driver.token);
  };
  // 1. Approved on the phone.
  await ride(); await rp.waitForSelector('.pay-wait #otherPay, #otherPay', { timeout: 10000 });
  ok(sent.length === 1 && /Approve on your phone/.test(await rp.textContent('.pay-wait')) && !(await rp.$('#pay')) && !(await rp.$('#cashPaid')), 'Mobile Money trip: the request is already on the phone, with no pay or cash button to press');
  await dp.waitForSelector('text=Waiting for Moses to pay', { timeout: 8000 }); ok(true, 'the driver sees that the rider is paying');
  await shot(rp, 'p-wait'); await shot(dp, 'p-driver');
  await rp.click('#otherPay'); await shot(rp, 'p-other');
  tx.get(sent[0]).status = 'success';
  await rp.waitForSelector('text=Total paid', { timeout: 12000 }); await dp.waitForSelector('text=Added to your balance', { timeout: 8000 });
  await rp.waitForSelector('.modal [data-w]', { state: 'detached', timeout: 3000 }).catch(() => {});
  ok(!(await rp.$('.pay-wait')) && !(await rp.$('#otherPay')) && !(await rp.$('.modal [data-w]')), 'approved: both phones show it as paid, and nothing is asked again');
  await shot(rp, 'p-paid');
  await rp.click('#rate'); await dp.click('#next'); await sleep(600);
  // 2. Declined, then paid to the driver in cash.
  await ride(); await rp.waitForSelector('#otherPay', { timeout: 10000 }); tx.get(sent[1]).status = 'failed';
  await rp.waitForSelector('#pay', { timeout: 12000 });
  ok(/Try again/.test(await rp.textContent('#pay')) && /didn’t go through/.test(await rp.textContent('#err')), 'declined: the rider is told why and can try again');
  await shot(rp, 'p-failed');
  await dp.click('#gotCash', { timeout: 10000 }); await shot(dp, 'p-cash');
  ok(/Received UGX [\d,]+ in cash\?/.test(await dp.textContent('.modal')), 'the driver confirms cash with one short question');
  await dp.click('#yes'); await rp.waitForSelector('#pay', { state: 'detached', timeout: 10000 });
  ok((await api('/trips/unpaid', null, rider.token)) === null, 'and the rider owes nothing');

  // 3. Paying from scratch (a wallet top-up): the number is checked, a declined payment can be tried again, then paid.
  if (await rp.$('#rate')) await rp.click('#rate'); await sleep(500);
  for (const lang of ['en', 'lg', 'sw']) {
    const was = sent.length;
    const p = await open('rider', rider, '/rider');
    if (lang !== 'en') { await p.evaluate((l) => localStorage.setItem('flytte_lang', l), lang); await p.reload(); }
    await p.waitForSelector('[data-tab="account"]', { timeout: 20000 }); await sleep(2500);
    await p.click('[data-tab="account"]'); await p.click('[data-a="pay"]'); await p.waitForSelector('#momoCh'); await shot(p, `m-methods-${lang}`);
    if (lang === 'en') {
      await p.click('#momoCh'); await p.fill('#mmNum', '0752 123456'); await p.click('#sv'); await p.waitForSelector('#mmNum', { state: 'detached' });
      const all = (await p.locator('.pay-item').allTextContents()).join(' ');
      ok(/Airtel Money/.test(all) && /752 ?123 ?456/.test(all) && await p.$('.pay-item .paylogo.airtel'), 'the saved Mobile Money number can be changed, and shows with its network');
    }
    await p.click('#top'); await p.waitForSelector('#amt'); await shot(p, `m-wallet-${lang}`);
    await p.click('[data-m="momo"]'); await p.waitForSelector('#momoNum');
    await p.fill('#momoNum', '0772 12'); await p.click('#go'); await sleep(250);
    const note = await p.textContent('#momoNum-hint');
    ok(sent.length === was && note.length > 10 && (lang === 'en') === /too short/.test(note), `${lang}: a short number is explained, and nothing is sent (${note})`);
    await shot(p, `m-short-${lang}`);
    await p.fill('#momoNum', '0772 123456'); await p.waitForSelector('[data-who]:not([hidden])');
    ok(/Moses/i.test(await p.textContent('[data-who]')) && await p.$('[data-tag] .paylogo.mtn') && !(await p.$('[data-tag] .pay-duo')), `${lang}: an MTN number shows MTN’s logo and the registered name`);
    await shot(p, `m-number-${lang}`);
    await p.click('#go'); await p.waitForSelector('.pay-steps'); await sleep(1200); await shot(p, `m-wait-${lang}`);
    tx.get(sent[was]).status = 'failed'; await p.waitForSelector('[data-retry]', { timeout: 12000 }); await shot(p, `m-declined-${lang}`);
    await p.click('[data-retry]'); await p.waitForSelector('#momoNum');
    ok(/772 ?123 ?456/.test(await p.inputValue('#momoNum')), `${lang}: after a declined payment, Try again keeps the number`);
    await p.click('#go'); await p.waitForSelector('.pay-steps'); tx.get(sent[was + 1]).status = 'success';
    await p.waitForSelector('.pay-result.ok', { timeout: 12000 }); await shot(p, `m-paid-${lang}`);
    await p.waitForSelector('.pay-result', { state: 'detached', timeout: 6000 }); ok(sent.length === was + 2, `${lang}: paid, and the window closes by itself`);
    await p.context().close();
  }

  for (const w of [390, 1280]) {
    const p = await open('admin', admin, '/admin#performance', w); await p.waitForSelector('.perf', { timeout: 15000 }); await sleep(300);
    const n = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, cols: document.querySelectorAll('#pfDaily .cols-hit').length, trips: document.querySelector('.perf [data-show=trips] b').textContent }));
    ok(n.over <= 0 && n.cols === 30 && n.trips === '2', `Performance at ${w}px: fits, one column a day, counts the trips`);
    await p.click('[data-days="7"]'); await p.waitForFunction(() => document.querySelectorAll('#pfDaily .cols-hit').length === 7, null, { timeout: 8000 });
    await p.focus('#pfDaily .cols-plot'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowRight');
    const tip = await p.textContent('#pfDaily .cols-tip');
    ok(/2 trips/.test(tip), `the chart can be read with the keyboard (${tip})`);
  }
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await b.close(); ds.close(); mock.close();
  console.log(failed ? `${failed} FAILED` : 'all screen checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
