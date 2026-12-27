// The driver's Earnings screen: one set of figures that always adds up (tips, fees and bonuses included, however
// many trips), a calm page that fits small phones in every language, and a clear cash out. Own server.
const { chromium } = require('playwright-core');
const PORT = 3468, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const N = (s) => +String(s).replace(/[^\d]/g, '');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-earnings-'));
  // The server runs inside this test, so the test can put trips straight into its own throwaway database.
  Object.assign(process.env, { PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' });
  const root = path.join(__dirname, '..'); process.chdir(dir); process.on('exit', () => { process.chdir(root); fs.rmSync(dir, { recursive: true, force: true }); });
  require(path.join(root, 'server.js'));
  const db = require(path.join(root, 'src/db.js'));
  const api = async (p, body, token) => { const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j; };
  for (let i = 0; i < 120; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } }
  await sleep(500);
  const phone = '070' + String(Date.now()).slice(-7);
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  await api('/admin/drivers', { name: 'OKELLO JAMES', phone, password: 'secret1', vehicleType: 'boda', plate: 'UFA 451K', licenseNo: 'DL7', vehicleMake: 'Bajaj Boxer', vehicleColor: 'Red' }, admin.token);
  const drv = await db.one('SELECT id FROM users WHERE phone LIKE $1', ['%' + phone.slice(-9)]), rid = await api('/auth/register', { name: 'Moses Okello', phone: '077' + String(Date.now()).slice(-7), password: 'secret1' });
  await db.query("UPDATE drivers SET status = 'approved', approved_at = NOW(), earnings_balance = 64500, momo_number = '+256772123456' WHERE user_id = $1", [drv.id]);
  const token = (await api('/auth/login', { phone, password: 'secret1' })).token;

  // Trips: today, the last days, and 420 in the last month (more than the 300 the screen loads at once).
  const kla0 = Date.parse(new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10) + 'T00:00:00Z') - 3 * 3600e3, day = 86400e3, soFar = Date.now() - kla0;
  const spots = ['Garden City Mall, Yusuf Lule Road', 'Makerere University Main Gate, Kampala', 'Ntinda Shopping Centre, Ntinda', 'Kabalagala, Ggaba Road', 'Entebbe International Airport, Entebbe', 'Acacia Mall, Kololo'];
  const trip = async (ms, o = {}) => (await db.one(`INSERT INTO trips(rider_id, driver_id, service, status, pickup_address, pickup_lat, pickup_lng, drop_address, drop_lat, drop_lng, distance_km, duration_min, fare, discount, commission, tip, tip_method, payment_method, payment_status, pin, share_token, created_at, completed_at)
    VALUES ($1,$2,$3,$4,$5,0.31,32.58,$6,0.33,32.6,5,15,$7,$8,$9,$10,$11,$12,$13,'1234',md5(random()::text),$14,$14) RETURNING id`, [rid.user.id, drv.id, o.service || 'boda', o.status || 'completed', spots[(o.i || 0) % 6], spots[((o.i || 0) + 1) % 6], o.fare || 5000, o.discount || 0, Math.round((o.fare || 5000) * .08), o.tip || 0, o.tip ? o.tipMethod || 'cash' : null, o.method || 'cash', o.unpaid ? 'pending' : 'paid', new Date(ms)])).id;
  const money = (ms, type, amount, note, id = null) => db.query('INSERT INTO transactions(user_id, type, amount, note, trip_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [drv.id, type, amount, note, id, new Date(ms)]);
  const at = (back, part) => (back ? kla0 - back * day + part * day : kla0 + soFar * part);
  await trip(at(0, .9), { i: 0, fare: 7000, discount: 3000, tip: 1000 }); await trip(at(0, .5), { i: 1, fare: 12000, method: 'momo', unpaid: true, service: 'parcel' });
  const gone = await trip(at(0, .3), { i: 2, status: 'cancelled' });   // the rider has Flytte Pass: Flytte paid this fee, the trip itself says 0
  await money(at(0, .3), 'cancel_fee', 1000, 'Cancellation fee, paid by Flytte (the rider has Flytte Pass)', gone);
  await money(at(1, .8), 'bonus', 3000, 'Bonus: Saturday target');
  for (let k = 1; k < 7; k++) for (let j = 0; j < 4 + (k % 3); j++) await trip(at(k, .3 + j / 12), { i: k + j, fare: 5000 + 1000 * j, method: j % 2 ? 'wallet' : 'cash', tip: j === 1 ? 2000 : 0, tipMethod: 'wallet' });
  await trip(kla0 - 6 * day - 20 * 60e3, { fare: 90000 });   // just before the 7 days begin: in none of the bars, so not in the total either
  await db.query(`INSERT INTO trips(rider_id, driver_id, service, status, pickup_address, pickup_lat, pickup_lng, drop_address, drop_lat, drop_lng, distance_km, duration_min, fare, discount, commission, payment_method, payment_status, pin, share_token, created_at, completed_at)
    SELECT $1::int, $2::int, 'boda', 'completed', 'Kabalagala, Ggaba Road', 0.31, 32.58, 'Acacia Mall, Kololo', 0.33, 32.6, 5, 15, 5000, 0, 400, 'cash', 'paid', '1234', md5(random()::text), x, x FROM (SELECT $3::timestamptz - (n || ' hours')::interval AS x FROM generate_series(1, 420) n) y`, [rid.user.id, drv.id, new Date(kla0 - 8 * day)]);
  await db.query("INSERT INTO withdrawals(driver_id, amount, momo_number, status, driver_fee, created_at) VALUES ($1, 20000, '+256772123456', 'pending', 0, $2), ($1, 35000, '+256772123456', 'paid', 0, $3)", [drv.id, new Date(at(0, .2)), new Date(at(4, .5))]);
  await money(at(0, .9), 'commission', -560, 'Commission on cash trip'); await money(at(1, .4), 'trip_earning', 5520, 'Fare 6000 less commission 480');

  await db.query('UPDATE trips SET driver_rating = 5');   // (nothing left to finish, so the app opens on its home screen)
  // 1. The figures.
  const e = await api('/driver/earnings', null, token), [d1, d7, d30] = await Promise.all([1, 7, 30].map((n) => api('/driver/trips?days=' + n, null, token)));
  const all = await api('/driver/trips?days=30&all=1', null, token), sum = (a, k = 'earning') => a.reduce((x, y) => x + (y[k] || 0), 0);
  const whole = (d) => sum(d.trips) + sum(d.bonuses, 'amount');
  ok(e.today.net === d1.totals.earning && e.week.net === d7.totals.earning && e.today.net === 6440 + 1000 + 11040 + 1000, 'the home screen, the page and the trips give one total, with tips and fees in it');
  ok(whole(d1) === d1.totals.earning && whole(d7) === d7.totals.earning && sum(d7.byDay, 'net') === d7.totals.earning && sum(e.days, 'net') === e.week.net, 'trips, bars and total add up to the same figure');
  const t = d7.totals; ok(t.fare - t.commission + t.tips + t.cancelFees + t.noShowFees + t.bonuses === t.earning && t.bonuses === 3000, 'fares less commission, plus tips, fees and bonuses, is what was earned');
  ok(d1.trips.some((x) => x.feeKind === 'cancel' && x.earning === 1000), 'a cancellation fee paid by Flytte is counted');
  ok(d1.totals.cash === 4000, 'cash collected leaves out a discount the rider never paid');
  ok(d30.trips.length < 310 && d30.more && all.trips.length > 420 && whole(all) === d30.totals.earning && d30.totals.trips === all.totals.trips, 'a busy month: every trip is in the total, and in the statement');

  // 2. The page.
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const session = await api('/auth/login', { phone, password: 'secret1' });
  const open = async ({ w = 390, h = 844, lang = 'en', theme = 'light', patch } = {}) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, serviceWorkers: 'block', acceptDownloads: true, permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage();
    p.on('pageerror', (x) => errors.push(x.message));
    if (patch) await patch(p);
    await p.addInitScript(([s, l, th]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_driver']) localStorage.setItem('flytte_' + k, '1'); for (const st of [localStorage, sessionStorage]) st.setItem('flytte_driver', JSON.stringify(s)); localStorage.setItem('flytte_lang', l); localStorage.setItem('flytte_theme', th); }, [session, lang, theme]);
    await p.goto(BASE + '/driver'); await p.waitForSelector('[data-tab="earnings"]', { timeout: 20000 });
    return p;
  };
  const go = async (p) => { await p.click('[data-tab="earnings"]'); await p.waitForSelector('.er-kv, [data-trips] .empty', { timeout: 15000 }); await sleep(500); };
  const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: path.join(process.env.SHOTS, 'earn-' + n + '.png') }) : null);
  const text = (p, s) => p.$$eval(s, (els) => els.map((x) => x.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  const page = '.page[data-tabpage="earnings"]';

  let p = await open(); await p.waitForSelector('.stats3'); await sleep(900); await shot(p, 'home');
  ok(!/★|\bNew\b/.test(await text(p, '#app')), 'a driver with no ratings sees no star and no “New”');
  await go(p); await shot(p, 'full');
  ok(N(await text(p, '.er-big')) === e.week.net && N(await text(p, '.er-kv .sum b')) === e.week.net, 'the big figure and “You earned” are the same');
  ok(await p.evaluate((s) => ![...document.querySelectorAll(s + ' *')].some((x) => getComputedStyle(x).textTransform === 'uppercase' || (!x.children.length && /★| · |→/.test(x.textContent))), page), 'no capitals, stars, arrows or strings of dots');
  await p.click('.er-chart button:nth-child(6)'); ok(N(await text(p, '.er-big')) === d7.byDay[5].net && /Yesterday/.test(await text(p, '[data-head]')), 'tapping a bar shows that day'); await shot(p, 'day');
  await p.click('.er-chart button:nth-child(6)'); ok(N(await text(p, '.er-big')) === e.week.net, 'tapping it again goes back to the whole week');
  await p.evaluate((s) => { document.querySelector(s).scrollTop = 520; }, page); await sleep(300); await shot(p, 'trips');
  ok(/Not paid yet/.test(await text(p, '.er-t')) && /Cancellation fee/.test(await text(p, '.er-t')), 'an unpaid trip says so, and a fee is called a fee');
  await p.click('.er-t[data-t="0"]'); await p.waitForSelector('.modal .kv'); await sleep(400); await shot(p, 'trip');
  ok(/Fare ?UGX 7,000.*Cash tip ?UGX 1,000.*You earned ?UGX 7,440.*Cash you collected ?UGX 4,000/.test(await text(p, '.modal')), 'a trip opens to its own sum'); await p.click('.modal [data-close]'); await sleep(500);
  await p.click('[data-p="1"]'); await p.waitForFunction((n) => document.querySelector('.er-big').textContent.replace(/\D/g, '') === n, String(e.today.net)); await p.waitForSelector('.er-kv'); await p.evaluate((s) => { document.querySelector(s).scrollTop = 0; }, page); await sleep(300); await shot(p, 'today');
  await p.click('[data-p="30"]'); await p.waitForFunction((n) => (document.querySelector('.er-big') || {}).textContent && document.querySelector('.er-big').textContent.replace(/\D/g, '') === n, String(d30.totals.earning)); await sleep(300); await shot(p, 'month');
  const before = await p.$$eval('[data-t]', (x) => x.length); await p.click('#moreT'); await sleep(300); ok(await p.$$eval('[data-t]', (x) => x.length) > before, 'more trips open where you are');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-a="csv"]')]); const lines = fs.readFileSync(await dl.path(), 'utf8').trim().split('\r\n');
  ok(lines.length === 1 + all.trips.length + all.bonuses.length && lines.slice(1).reduce((a, l) => a + N(l.split(',').pop()), 0) === all.totals.earning, 'the download holds every trip and adds up to the same total');
  await p.click('[data-a="stmt"]'); await p.waitForSelector('.st-table'); ok(N(await text(p, '.st-table tfoot td:last-child')) === all.totals.earning, 'so does the statement'); await p.click('.statement [data-x]'); await sleep(600);
  await p.click('[data-a="history"]'); await p.waitForSelector('h1:has-text("Balance history")'); await sleep(500); await shot(p, 'history'); ok(/(?=.*Waiting ?UGX 20,000)(?=.*Paid ?UGX 35,000)/.test(await text(p, '.push-in')) && /−UGX 560/.test(await text(p, '.push-in')), 'cash outs show where they stand, with every payment in and out'); await p.click('.push-in [data-x]'); await sleep(600);
  // A refresh in the background never wipes an amount being typed.
  await p.click('[data-p="7"]'); await sleep(300); await p.click('#cash'); await p.waitForSelector('#wamt'); await sleep(400); await shot(p, 'cashout'); await p.fill('#wamt', '100'); await p.click('#wd'); ok(/minimum cash out/.test(await text(p, '#err')), 'too little is explained before anything is sent');
  await p.fill('#wamt', '30000'); ok(/You get UGX/.test(await text(p, '#wfee')), 'the driver sees what will arrive'); await p.context().close();

  // 3. Other states and screens.
  const say = (f) => (q) => q.route('**/api/driver/earnings', async (r) => { const x = await r.fetch(), j = await x.json(); await r.fulfill({ response: x, json: f(j) }); });
  await Promise.all([
    (async () => { const p = await open({ patch: say((j) => ({ ...j, balance: -4200 })) }); await go(p); await shot(p, 'owes'); ok(/−UGX 4,200/.test(await text(p, '.er-bal')) && !(await p.$('#cash')) && /commission from cash trips/.test(await text(p, '.er-bal')), 'money owed is shown as owed, with why'); await p.context().close(); })(),
    (async () => { const zero = Object.fromEntries(Object.keys(t).map((k) => [k, 0])), none = { ...zero, net: 0 }; const flat = (x) => x.map((d) => ({ ...d, trips: 0, net: 0 }));
      const p = await open({ patch: async (q) => { await say((j) => ({ ...j, balance: 0, today: none, week: none, days: flat(j.days), withdrawals: [], transactions: [], summary: { ...j.summary, prevWeek: { trips: 0, net: 0 }, avgTrip: 0 } }))(q); await q.route('**/api/driver/trips*', async (r) => { const x = await r.fetch(), j = await x.json(); await r.fulfill({ response: x, json: { ...j, trips: [], bonuses: [], more: false, totals: zero, byDay: flat(j.byDay) } }); }); } });
      await go(p); await shot(p, 'empty'); ok(/No trips yet/.test(await text(p, '.empty')) && await p.$eval('#cash', (x) => x.disabled) && /cash out from/.test(await text(p, '.er-bal')), 'a new driver sees what comes next'); await p.context().close(); })(),
    ...[[320, 'en', 'light'], [360, 'lg', 'light'], [360, 'sw', 'dark'], [390, 'en', 'dark'], [1280, 'en', 'light']].map(async ([w, lang, theme]) => {
      const p = await open({ w, h: w > 700 ? 800 : 760, lang, theme }); await go(p); await shot(p, `${w}-${lang}-${theme}`);
      const r = await p.evaluate((sel) => {
        const g = document.querySelector(sel), out = [];
        if (g.scrollWidth > g.clientWidth + 1) out.push('page too wide');
        for (const x of g.querySelectorAll('.pf-card *, .act-h *, .er-note *')) { const a = x.getBoundingClientRect(), c = x.closest('.pf-card, .act-h, .er-note').getBoundingClientRect(); if (a.width > 1 && (a.right > c.right + 1 || a.left < c.left - 1)) out.push('sticks out: ' + x.textContent.trim().slice(0, 30)); }
        const lum = (c) => { const [a, b, d] = c.match(/[\d.]+/g).map(Number).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * a + .7152 * b + .0722 * d; };
        const bg = lum(getComputedStyle(g.querySelector('.pf-card')).backgroundColor);
        for (const s of ['.er-sum small', '.er-chart button', '.er-goal p', '.er-goal button', '.er-bal p', '.er-kv span', '.er-t small', '.pf-tag.warn']) { const x = g.querySelector(s); if (!x) { out.push('missing ' + s); continue; } const f = lum(getComputedStyle(x).color), k = (Math.max(f, bg) + .05) / (Math.min(f, bg) + .05); if (k < 4.5) out.push(`${s} is only ${k.toFixed(1)}:1`); }
        return out;
      }, page);
      ok(!r.length, `fits and is readable at ${w} wide, ${lang}, ${theme}${r.length ? ': ' + [...new Set(r)].slice(0, 4).join('; ') : ''}`);
      if (lang !== 'en') { const left = (await p.$eval(page, (x) => x.innerText)).match(/\b(days before|How it adds|Goes to|on its way|collected|weekly goal|Change|Fares|Tips|Bonuses|earned|Balance|Riders|from|Paid|Show more|Yesterday|Today|trips?)\b/g); ok(!left, `nothing left in English, ${lang}${left ? ': ' + [...new Set(left)].join(', ') : ''}`); }
      await p.context().close();
    }),
  ]);
  ok(!errors.length, `no errors in the page${errors.length ? ': ' + errors.slice(0, 3).join('; ') : ''}`);
  await b.close(); console.log(failed ? `${failed} FAILED` : 'earnings checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
