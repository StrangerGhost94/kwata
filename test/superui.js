// The super admin's screens in a real browser, with a pretend Relworx and a pretend fingerprint reader:
// add a passkey, save a number, withdraw, cancel, freeze and turn back on, sign a device out, check the log, change light and dark.
// SNAP=folder keeps pictures of every page, on a computer and a phone, light and dark.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('playwright-core');
const code = require('./_staff').code, SNAP = process.env.SNAP;
let failed = 0; const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mock = http.createServer((req, res) => {
  req.resume(); req.on('end', () => {
    const u = req.url, out = u.includes('check-wallet-balance') ? { success: true, balance: 1000000 } : u.includes('/validate') ? { success: true, customer_name: 'FLYTTE TECHNOLOGIES' } : { success: false };
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
  });
});
(async () => {
  await new Promise((r) => mock.listen(0, r));
  const PORT = 3800 + (process.pid % 90), BASE = `http://localhost:${PORT}`, here = process.cwd();
  Object.assign(process.env, { RELWORX_API_KEY: 'test-key', RELWORX_ACCOUNT_NO: 'RELTEST123', RELWORX_URL: `http://localhost:${mock.address().port}`, RELWORX_PAYOUTS: '', DATABASE_URL: '', NODE_ENV: '', PORT: String(PORT), STEPUP: 'on', ...(SNAP ? { DEMO: '1' } : {}) });
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-superui-')));
  const log = console.log; console.log = () => {}; require(path.join(here, 'server.js'));
  for (let i = 0; i < 160; i++) { try { if ((await fetch(BASE + '/health')).ok) break; } catch {} await sleep(250); }
  console.log = (...a) => { if (!/^\[(sms|email) demo\]/.test(String(a[0]))) log(...a); };
  const db = require(path.join(here, 'src/db'));
  const signIn = async () => (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '0700000000', password: 'admin123', code: code() }) })).json();
  const me = await signIn(), other = await signIn();
  const rider = (await db.one("INSERT INTO users(name, phone, password_hash, role, wallet_balance) VALUES ('Amina Nakato','+256772000111','x','rider',200000) RETURNING id")).id;
  const drv = (await db.one("INSERT INTO users(name, phone, password_hash, role) VALUES ('Ivan Kato','+256752000111','x','driver') RETURNING id")).id;
  await db.query("INSERT INTO drivers(user_id, vehicle_type, services, plate, momo_number, status, earnings_balance) VALUES ($1,'boda','boda','UAA 1A','0772123456','pending',150000)", [drv]);
  await db.query("INSERT INTO payments(tx_ref, user_id, purpose, amount, status, created_at) VALUES ('T1',$1,'topup',10000,'pending', NOW() - INTERVAL '1 hour')", [rider]);
  // Seven weeks of finished trips, so Home has something to show.
  const boda = (await db.one("INSERT INTO users(name, phone, password_hash, role, created_at) VALUES ('Moses Okello','+256752000222','x','driver', NOW() - INTERVAL '50 days') RETURNING id")).id;
  await db.query("INSERT INTO drivers(user_id, vehicle_type, services, plate, status) VALUES ($1,'boda','boda','UFA 2B','approved')", [boda]);
  await db.query("UPDATE users SET created_at = NOW() - INTERVAL '50 days' WHERE id = $1", [rider]);
  await db.query(`INSERT INTO users(name, phone, password_hash, role, created_at) SELECT 'Rider ' || i, '+25677100' || (1000 + i), 'x', 'rider', NOW() - (i * 17 || ' hours')::interval FROM generate_series(1, 60) i`);
  await db.query(`INSERT INTO trips(rider_id, driver_id, service, status, pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, distance_km, duration_min, fare, commission, discount, payment_method, payment_status, pin, share_token, created_at, accepted_at, arrived_at, completed_at, driver_rating)
    SELECT $1, $2, CASE WHEN i % 9 = 0 THEN 'parcel' WHEN i % 5 = 0 THEN 'car' ELSE 'boda' END, 'completed', 0.31, 32.58, 'Kampala Road', 0.33, 32.59, 'Kololo', 4, 12, f, ROUND(f * 0.08), CASE WHEN i % 6 = 0 THEN 1000 ELSE 0 END, 'cash', 'paid', '1234', 'seed' || i, done - INTERVAL '20 minutes', done - INTERVAL '19 minutes', done - INTERVAL '15 minutes', done, 5
    FROM (SELECT i, 3000 + (i * 37 % 9) * 900 f, NOW() - ((i * i / 60.0) || ' hours')::interval - INTERVAL '5 minutes' AS done FROM generate_series(1, 260) i) x`, [rider, boda]);
  if (SNAP) {   // a real trip and some staff, so the pictures aren't empty
    const post = async (u, b, t) => (await fetch(BASE + '/api' + u, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: JSON.stringify(b) })).json();
    const g = await post('/auth/register', { name: 'Grace Nalubega', phone: '0772000222', password: 'secret1' });
    await post('/trips', { service: 'boda', paymentMethod: 'cash', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall, Kololo' } }, g.token);
    await db.query("INSERT INTO users(name, phone, password_hash, role, staff_role) VALUES ('Sarah Auma','+256772000333','x','admin','support')");
    await db.query("INSERT INTO withdrawals(driver_id, amount, momo_number) VALUES ($1, 50000, '0752000111')", [drv]);
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  const errors = [];
  const open = async (w, h, theme = 'light', hash = '', sess = me) => {
    const c = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: SNAP ? 2 : 1 });
    await c.addInitScript(([s, t]) => { localStorage.setItem('flytte_admin', s); localStorage.setItem('flytte_theme', t); }, [JSON.stringify(sess), theme]);
    const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (/Content Security Policy|Uncaught/.test(m.text())) errors.push(m.text()); });
    await p.goto(BASE + '/admin' + hash); await p.waitForSelector('main h1', { timeout: 20000 }); return p;
  };
  try {
    const p = await open(1280, 900);
    const cdp = await p.context().newCDPSession(p); await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
    const tab = async (id) => { await p.click(`nav.side [data-t="${id}"]`); await p.waitForFunction((t) => document.querySelector(`nav.side [data-t="${t}"]`).getAttribute('aria-current') === 'page' && document.querySelector('main h1') && !document.querySelector('main .sk'), id); await sleep(150); };
    const text = () => p.innerText('main'), sheet = () => p.locator('.overlay:not(.closing)').last(), toast = (re) => p.waitForFunction((s) => new RegExp(s, 'i').test((document.querySelector('#toast') || {}).textContent || ''), re.source, { timeout: 8000 }).then(() => true).catch(() => false);
    const gone = () => p.waitForFunction(() => !document.querySelector('.overlay'), null, { timeout: 8000 }).then(() => true).catch(() => false);
    const snap = async (n) => { if (SNAP) { await sleep(500); await p.screenshot({ path: `${SNAP}/${n}.png` }); } };
    ok(/driver to approve/.test(await text()) && /payment not confirmed/.test(await text()), 'Home starts with what needs you');

    const tile = async (k) => p.innerText(`[data-show="${k}"] b`), span = async (id) => { await p.click(`[data-span="${id}"]`); await p.waitForFunction((t) => { const n = document.querySelector('#hmNums'); return !n.classList.contains('wait') && document.querySelector(`[data-span="${t}"]`).getAttribute('aria-checked') === 'true'; }, id); };
    const seen = {}; for (const id of ['day', 'week', 'month', 'all']) { await span(id); seen[id] = Number((await tile('trips')).replace(/\D/g, '')); await snap('h-' + id); }
    ok(seen.day < seen.week && seen.week < seen.month && seen.month < seen.all && seen.all === 260, `Home’s numbers follow Today, 7 days, 30 days and All (${Object.values(seen).join(', ')})`);
    await p.click('[data-show="fares"]'); ok(/Highest|highest is UGX/.test(await p.getAttribute('.cols-plot', 'aria-label')) && await p.getAttribute('[data-show="fares"]', 'aria-pressed') === 'true', 'pressing a number puts it on the chart');
    await p.hover('.cols-hit >> nth=2'); ok(/UGX/.test(await p.innerText('.cols-tip')), 'and pointing at a bar says what it is'); await snap('h-tip');
    await p.focus('[data-span="all"]'); await p.keyboard.press('ArrowRight'); await p.waitForFunction(() => document.querySelector('[data-span="day"]').getAttribute('aria-checked') === 'true'); ok(true, 'the arrow keys change the period');

    await tab('company');
    ok(/UGX \d{3},\d{3}/.test(await p.innerText('.take strong')) && await p.isDisabled('#cmTake') && /Add a passkey first/.test(await text()), 'Company money shows what Flytte can take, and asks for a passkey first');
    await p.click('main [data-to="security"]'); await p.waitForSelector('[data-add]');
    await p.click('[data-add]'); await p.fill('.overlay input[name=code]', code()); await snap('s-code'); await sheet().locator('[type=submit]').click();
    await p.waitForSelector('.overlay [data-go]'); await snap('s-addkey'); await p.click('.overlay [data-go]');
    ok(await toast(/Passkey added/), 'a passkey is added with a code, then the fingerprint'); await gone();

    await tab('company'); await p.click('[data-add]'); await p.fill('.overlay input[name=phone]', '0772 000111'); await sheet().locator('[type=submit]').click();
    await p.waitForSelector('.ask'); ok(/FLYTTE TECHNOLOGIES/.test(await p.innerText('.ask')), 'a new number shows whose it is before it’s saved'); await snap('s-name');
    await p.click('.ask [data-yes]'); await p.waitForSelector('[data-key]:not([disabled])'); await snap('s-step'); await p.click('[data-key]');
    ok(await toast(/can be used in 24 hours/) && await gone(), 'saving it takes the fingerprint');
    await p.waitForFunction(() => /can be used from/.test(document.querySelector('main').innerText)); ok(await p.isDisabled('#cmTake'), 'it can’t be used yet');

    await db.query("UPDATE company_accounts SET usable_at = NOW() - INTERVAL '1 minute'"); await tab('system'); await tab('company');
    await p.click('#cmTake'); await p.fill('.overlay [name=amount]', '250000'); await p.fill('.overlay [name=reason]', 'Office rent, January');
    ok(await p.inputValue('.overlay [name=amount]') === '250,000', 'the amount is written with commas'); await snap('s-withdraw');
    await sheet().locator('.pk-bar [type=submit]').click(); await p.waitForSelector('.step [data-key]:not([disabled])'); ok(/Withdraw UGX 250,000/.test(await p.innerText('.step')), 'the fingerprint step says what it’s for'); await snap('s-step2');
    await p.keyboard.press('Escape'); await p.waitForFunction(() => /nothing changed/.test((document.querySelector('.overlay .error') || {}).textContent || ''));
    ok((await db.one('SELECT COUNT(*)::int n FROM company_withdrawals')).n === 0, 'closing it changes nothing, and the form is still there');
    await sheet().locator('.pk-bar [type=submit]').click(); await p.waitForSelector('.step [data-key]:not([disabled])'); await p.click('.step [data-key]');
    ok(await toast(/leaves in one hour/) && await gone(), 'a withdrawal is set for one hour from now'); await p.waitForSelector('[data-w]'); await snap('s-company-after');
    await p.click('[data-w]'); await snap('s-one'); await p.click('[data-stop]'); ok(await toast(/Cancelled/) && (await db.one('SELECT status FROM company_withdrawals')).status === 'cancelled', 'and can be cancelled with one tap');
    await gone(); await p.click('[data-limit]'); await p.fill('.overlay [name=limit]', '2000000'); await sheet().locator('[type=submit]').click(); ok(await toast(/Limit saved/), 'a lower limit starts at once, without proof'); await gone();
    await p.click('[data-freeze]'); await p.click('.ask [data-yes]'); await p.waitForSelector('[data-unfreeze]'); ok(true, 'freeze is one question'); await snap('s-frozen');
    await p.click('[data-unfreeze]'); await p.waitForSelector('.step [data-key]:not([disabled])'); await p.click('.step [data-key]'); await p.waitForSelector('[data-freeze]'); ok(true, 'turning payments back on takes the fingerprint'); await gone();

    await tab('security'); await p.click('[data-end]'); await p.click('.ask [data-yes]'); ok(await toast(/Signed out/), 'another device can be signed out');
    ok((await fetch(BASE + '/api/me', { headers: { Authorization: 'Bearer ' + other.token } })).status === 401, 'and it really is'); await gone();
    await p.click('[data-check]'); await p.waitForFunction(() => /nothing altered/.test(document.querySelector('#logSays').textContent)); ok(true, 'the audit log checks out');
    await tab('pricing'); await p.fill('#cp', '9'); await p.click('#save'); await p.waitForSelector('.step form:not([hidden])'); await snap('s-any'); await p.waitForSelector('.step [data-key]:not([disabled])'); await p.click('.step [data-key]'); ok(await toast(/Pricing saved/), 'changing prices asks for proof, then saves'); await gone();
    await p.click('#meBtn'); await snap('s-me'); await p.click('[data-th="dark"]'); ok(await p.evaluate(() => document.documentElement.classList.contains('theme-dark')), 'dark mode is in your account'); await p.keyboard.press('Escape'); await gone();
    // every page, on every size: opens, no errors, nothing hangs over the edge
    const ids = await p.$$eval('nav.side [data-t]', (b) => b.map((x) => x.dataset.t));
    const look = async (w, h, theme) => {
      const q = await open(w, h, theme), bad = [];
      for (const id of ids) {
        await q.evaluate((t) => { location.hash = t; }, id); await sleep(80); await q.waitForFunction(() => document.querySelector('main h1') && !document.querySelector('main .sk'), null, { timeout: 15000 }); await sleep(SNAP ? 600 : 150);
        const over = await q.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 1) bad.push(`${id} +${over}`);
        if (await q.locator('main > p.error').count()) bad.push(id + ' error');
        if (SNAP) await q.screenshot({ path: `${SNAP}/${id}-${w}-${theme}.png`, fullPage: true });
      }
      ok(!bad.length, `all ${ids.length} pages open and fit at ${w} wide, ${theme}${bad.length ? ': ' + bad.join(', ') : ''}`); await q.context().close();
    };
    await Promise.all([look(1280, 900, 'light'), look(1280, 900, 'dark'), look(390, 844, 'light'), look(375, 667, 'dark')]);
    const q = await open(390, 844); for (const id of ['month', 'week']) { await q.click(`[data-span="${id}"]`); await q.waitForSelector('.cols-plot'); await sleep(400); ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `on a phone the ${id} chart fits`); if (SNAP) { await q.evaluate(() => document.querySelector('.hm').scrollIntoView()); await q.screenshot({ path: `${SNAP}/h-phone-${id}.png` }); } }
    await q.click('[data-mt="more"]'); await sleep(500); if (SNAP) await q.screenshot({ path: `${SNAP}/s-more.png` });
    await q.click('[data-go="security"]'); await q.waitForFunction(() => /Security/.test((document.querySelector('main h1') || {}).textContent)); ok(true, 'on a phone, More opens the rest');
    ok(!errors.length, `no errors on any page${errors.length ? ': ' + [...new Set(errors)].join(' | ') : ''}`);
  } catch (e) { ok(false, e.stack); }
  await browser.close(); console.log(failed ? `${failed} FAILED` : 'all super admin screens passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('✗', e); process.exit(1); });
