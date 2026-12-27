// Opening a list must cost the same number of database queries whether it holds 3 rows or 12.
// (A query per row, "N+1", makes the app slower with every trip somebody takes.)
// Runs the real routes in this process on an empty database, counting every query.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-queries-'));
process.chdir(dir); process.env.DATABASE_URL = ''; process.env.NODE_ENV = '';
const { PGlite } = require('@electric-sql/pglite');
let count = 0;
const real = PGlite.prototype.query;
PGlite.prototype.query = function (...a) { count++; return real.apply(this, a); };
const db = require('../src/db'), auth = require('../src/auth'), pricing = require('../src/pricing');
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✓' : '✗'} ${msg}`); if (!cond) failed++; };

(async () => {
  await db.connect();
  const express = require('express'), app = express();
  app.use(express.json()); app.use('/api', require('../src/routes'));
  const srv = http.createServer(app); await new Promise((r) => srv.listen(0, r));
  const rt = require('../src/realtime'), base = `http://localhost:${srv.address().port}/api`;
  const user = (name, phone, role) => db.one("INSERT INTO users(name, phone, password_hash, role) VALUES ($1,$2,'x',$3) RETURNING *", [name, phone, role]);
  const rider = await user('Rita Rider', '+256700100001', 'rider'), driver = await user('Dan Driver', '+256700100002', 'driver');
  await db.query("INSERT INTO drivers(user_id, vehicle_type, plate, status, services, online, last_lat, last_lng, last_seen_at) VALUES ($1,'boda','UFB 123X','approved','boda',TRUE,0.31,32.58,NOW())", [driver.id]);
  await pricing.updateSettings({ bonuses: [1, 2, 3, 4].map((n) => ({ id: 'b' + n, title: 'Bonus ' + n, trips: n, reward: 1000, period: n % 2 ? 'day' : 'week', active: true })) });
  const get = async (p, u, body) => {
    const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth.sign(u) }, body: body && JSON.stringify(body) });
    if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  let n = 0;
  const trip = (o) => { const t = { rider_id: rider.id, driver_id: driver.id, service: 'boda', status: 'completed', pickup_lat: 0.31, pickup_lng: 32.58, pickup_address: 'A', drop_lat: 0.33, drop_lng: 32.6, drop_address: 'B', distance_km: 3, duration_min: 9, fare: 4000, payment_method: 'cash', pin: '1234', share_token: 'tok' + (++n), ...o };
    const k = Object.keys(t); return db.one(`INSERT INTO trips(${k}) VALUES (${k.map((_, i) => '$' + (i + 1))}) RETURNING id`, Object.values(t)); };
  // Adds `x` more of everything a list can hold.
  async function add(x) {
    for (let i = 0; i < x; i++) {
      const m = await user('Staff ' + n, '+2567002' + String(10000 + n), 'rider'), d = await user('Driver ' + n, '+2567003' + String(10000 + n), 'driver');
      await db.query("INSERT INTO drivers(user_id, vehicle_type, plate, status, services, online, last_lat, last_lng, last_seen_at) VALUES ($1,'boda','UFB 9','approved','boda',TRUE,0.31,32.58,NOW())", [d.id]);
      const c = await db.one("INSERT INTO companies(name, slug, kind, wallet_balance) VALUES ('Shop','shop' || $1::text,'merchant',50000) RETURNING id", [n]);
      if (!add.shop) add.shop = c.id;
      await db.query("INSERT INTO company_members(company_id, user_id, role) VALUES ($1,$2,'admin')", [c.id, rider.id]);
      await db.query("INSERT INTO company_members(company_id, user_id, role) VALUES ($1,$2,'staff') ON CONFLICT DO NOTHING", [add.shop, m.id]);
      const p = await db.one(`INSERT INTO ride_plans(parent_id, child_name, days, morning, home_address, home_lat, home_lng, school_address, school_lat, school_lng, payment_method, handover_code, preferred_driver_id)
        VALUES ($1,'Kid','1,2,3','07:00','H',0.31,32.58,'S',0.33,32.6,'cash','1234',$2) RETURNING id`, [rider.id, d.id]);
      await trip({ completed_at: new Date() });
      await trip({ status: 'in_progress', driver_id: d.id });
      await trip({ status: 'scheduled', driver_id: null, scheduled_for: new Date(Date.now() + 3e6 + n * 1000), plan_id: p.id });
      await trip({ merchant: true, company_id: add.shop, payment_method: 'business', rider_id: m.id, fare: 5000 });
    }
  }
  const quote = { pickup: { lat: 0.3136, lng: 32.5811, address: 'A' }, drop: { lat: 0.3476, lng: 32.6123, address: 'B' }, distanceKm: 6, durationMin: 15, peek: true, promoCode: 'SAVE' };
  await db.query("INSERT INTO promos(code, kind, value, active) VALUES ('SAVE','flat',500,TRUE)");
  await add(3);
  const lists = [
    ['trip history (rider)', () => get('/trips/history', rider), (r) => r.length],
    ['trip history (driver)', () => get('/trips/history', driver), (r) => r.length],
    ['scheduled rides', () => get('/trips/upcoming', rider), (r) => r.length],
    ['company accounts', () => get('/business/me', rider), (r) => r.companies.length],
    ['company dashboard', () => get('/business/' + add.shop, rider), (r) => (r.staff || r.members).length],
    ['shop deliveries', () => get(`/business/${add.shop}/deliveries`, rider), (r) => r.length],
    ['school runs', () => get('/school/plans', rider), (r) => r.length],
    ['drivers online after a restart', () => rt.restoreDrivers(), (r) => r],
  ];
  const cost = async (fn) => { count = 0; const r = await fn(); return [count, r]; };
  const before = [];
  for (const [, fn, len] of lists) { const [q, r] = await cost(fn); before.push([q, len(r)]); }
  await add(9);
  for (const [i, [name, fn, len]] of lists.entries()) {
    const [q, r] = await cost(fn), [q0, n0] = before[i];
    ok(len(r) > n0 && q <= q0, `${name}: ${n0} rows took ${q0} queries, ${len(r)} rows take ${q}`);
  }
  // Older trips come a page at a time, none missed or repeated; the month's figures count what was really paid, on the rider's own trips only.
  const mine = (await db.query('SELECT id FROM trips WHERE rider_id = $1 AND NOT merchant ORDER BY id DESC', [rider.id])).rows.map((r) => r.id), paged = [];
  for (let page = await get('/trips/history', rider); page.length; page = await get('/trips/history?before=' + page[page.length - 1].id, rider)) paged.push(...page.map((t) => t.id));
  ok(mine.length > 30 && paged.join() === mine.join(), `all ${mine.length} trips can be reached, 30 at a time`);
  ok((await get('/trips/history?before=1%20OR%201', rider)).length === 30, 'an odd "before" is ignored');
  const s0 = await get('/me/summary', rider);
  await trip({ completed_at: new Date(), service: 'errand', fare: 5000, discount: 1000, goods_total: 20000 }); await trip({ completed_at: new Date(), merchant: true, fare: 9000 });
  const s1 = await get('/me/summary', rider);
  ok(s1.totals.trips === s0.totals.trips + 1 && s1.totals.spent === s0.totals.spent + 24000, 'the monthly summary counts items bought, and leaves out shop deliveries');
  // The batch gives exactly what loading each trip gave, in the order asked for.
  const ids = (await db.query('SELECT id FROM trips ORDER BY id DESC LIMIT 20')).rows.map((r) => r.id), many = await rt.loadTrips(ids);
  const single = []; for (const id of ids) single.push(await rt.loadTrip(id));
  const real1 = await db.one("SELECT COUNT(*)::int AS n FROM trips WHERE rider_id = $1 AND status = 'completed'", [rider.id]);
  ok(JSON.stringify(many) === JSON.stringify(single) && many.map((t) => t.id).join() === ids.join(), 'many trips at once: same details, same order');
  ok(many.filter((t) => t.rider_id === rider.id).every((t) => t.r_trips === real1.n) && many.filter((t) => !t.driver_id).every((t) => t.d_trips === 0), 'finished-trip counts are right');
  ok((await rt.loadTrip(999999)) === null && (await rt.loadTrips([])).length === 0, 'a missing trip and an empty list are fine');
  // Prices: one look-up per rider and code, not one per ride type.
  const [qn, prices] = await cost(() => get('/fare/estimate', rider, quote));
  ok(prices.options.length >= 3 && qn <= 8, `prices for ${prices.options.length} ride types with a promo code take ${qn} queries`);
  // Bonuses: the same whether the team runs one or four.
  const dt = require('../src/drivers'), [bq, bonuses] = await cost(() => dt.bonusProgress(driver.id));
  ok(bonuses.length === 4 && bq === 2 && bonuses.every((b) => b.done === b.trips && !b.paid), `${bonuses.length} bonuses take ${bq} queries`);
  const paid = await db.tx((t) => dt.payBonuses(t, driver.id)), again = await db.tx((t) => dt.payBonuses(t, driver.id));
  ok(paid.length === 4 && again.length === 0 && (await dt.bonusProgress(driver.id)).every((b) => b.paid), 'each bonus is paid once');
  srv.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `\n${failed} failed` : '\nQuery checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
