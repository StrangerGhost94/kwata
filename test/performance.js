// The Performance page: numbers checked by hand against a small, made-up set of trips.
// Runs in-process on a throwaway local database; no server needed.
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-perf-')); process.chdir(tmp);
  const db = require(path.join(ROOT, 'src/db')); await db.connect();
  const { report, home } = require(path.join(ROOT, 'src/performance'));
  const empty = await report(30);
  ok(empty.now.trips === 0 && empty.now.servedPct === null && empty.plan.rows.every((r) => r.ok === null), 'a brand-new Flytte with no trips shows blanks, not errors');
  const user = async (name, role, n) => (await db.one("INSERT INTO users(name, phone, password_hash, role) VALUES ($1,$2,'x',$3) RETURNING id", [name, '+25670000000' + n, role])).id;
  const [r1, r2] = [await user('R1', 'rider', 1), await user('R2', 'rider', 2)], [boda, car] = [await user('B', 'driver', 3), await user('C', 'driver', 4)];
  for (const [id, v, bal] of [[boda, 'boda', -2000], [car, 'car', 5000]]) await db.query("INSERT INTO drivers(user_id, vehicle_type, services, plate, status, earnings_balance) VALUES ($1,$2,$2,'UAA 1A','approved',$3)", [id, v, bal]);
  const at = (daysAgo, h = 9) => { const d = new Date(Date.now() + 3 * 3600e3 - daysAgo * 86400e3).toISOString().slice(0, 10); return new Date(`${d}T${String(h).padStart(2, '0')}:00:00+03:00`); };
  const trip = (rider, driver, when, o = {}) => db.query(`INSERT INTO trips(rider_id, driver_id, service, status, pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, distance_km, duration_min, fare, commission, discount, payment_method, payment_status, pin, share_token, created_at, accepted_at, arrived_at, completed_at, cancelled_by)
    VALUES ($1,$2,$3,$4,$5,32.58,$6,0.33,32.57,'B',3,9,$7,$8,$9,$10,$11,'1234','t',$12,$13,$14,$15,$16)`,
  [rider, driver, driver === car ? 'car' : 'boda', o.status || 'completed', o.lat || 0.31, o.from || 'Kampala Road, Kampala', o.fare || 4000, Math.round((o.fare || 4000) * 0.08), o.discount || 0, o.pay || 'cash', o.paid || 'paid', when,
    driver ? new Date(+when + 30e3) : null, driver ? new Date(+when + 270e3) : null, (o.status || 'completed') === 'completed' ? new Date(+when + 900e3) : null, o.by || null]);
  await trip(r1, boda, at(2)); await trip(r1, boda, at(2, 10), { pay: 'momo', paid: 'pending' }); await trip(r1, boda, at(3)); await trip(r2, car, at(3), { fare: 20000, discount: 1000 });
  await trip(r2, null, at(4, 18), { status: 'no_drivers', lat: 0.35, from: 'Ntinda, Kampala' }); await trip(r2, null, at(5, 18), { status: 'cancelled', by: 'rider', lat: 0.35, from: 'Ntinda, Kampala' });
  await trip(r1, boda, at(40));                                    // the 30 days before
  const p = await report(30), n = p.now;
  ok(n.trips === 4 && n.fares === 32000 && n.commission === 2560, 'completed trips, fares and commission');
  ok(n.left === 2560 - 1000, 'what’s left takes off the discounts Flytte paid');
  ok(n.boda.fare === 4000 && n.car.fare === 20000 && n.boda.perDay === 1.5, 'average fare and trips per working driver a day, by vehicle');
  ok(n.cashPct === 75 && n.discountPct === 3.1, 'cash share and discount share');
  ok(n.asked === 6 && n.unserved === 2 && n.servedPct === 66.7, 'riders who asked and found nobody');
  ok(n.newRiders === 1 && n.newRidersBackPct === 0, 'new riders are the ones whose first trip was in this window');
  ok(n.acceptSecs === 30 && n.pickupMins === 4, 'typical wait to be matched and picked up');
  ok(p.before.trips === 1 && p.series.length === 30 && p.series.reduce((a, x) => a + x.trips, 0) === 4, 'the days add up, and the window before is separate');
  ok(p.gaps.length === 1 && p.gaps[0].name === 'Ntinda' && p.gaps[0].unserved === 2 && p.hours[18].unserved === 2, 'where and when riders found nobody');
  ok(p.owed.total === 2000 && p.owed.drivers === 1 && p.unpaid.trips === 1 && p.unpaid.total === 4000, 'commission drivers owe, and trips not paid yet');
  const row = (k) => p.plan.rows.find((x) => x.key === k);
  ok(row('fareBoda').ok && row('fareCar').ok && row('tripsBoda').ok === false && row('tripsBoda').off === -85 && row('discountPct').ok === false, 'each plan line says whether it’s within 20%');
  const sm = (k) => p.series.reduce((a, x) => a + x[k], 0); ok(sm('fares') === n.fares && sm('commission') === n.commission && sm('unserved') === n.unserved, 'the chart adds up for fares, commission and riders with no driver too');
  // Home: the same trips for today, 7 days, 30 days and everything, looked at from half past three this afternoon.
  const now = +at(0, 15) + 30 * 60e3, sum = (d, k) => d.series.reduce((a, x) => a + x[k], 0);
  await db.query("UPDATE users SET created_at = $1 WHERE role = 'rider'", [at(50)]); await db.query('UPDATE users SET created_at = $1 WHERE id = $2', [at(0, 8), r2]);
  await trip(r2, boda, at(0, 7)); await trip(r2, boda, at(0, 13), { fare: 6000 }); await trip(r1, boda, at(1, 9)); await trip(r1, boda, at(1, 20), { fare: 50000 });
  const [d, w, m, a] = await Promise.all(['day', 'week', 'month', 'all'].map((s) => home(s, now)));
  ok(d.now.trips === 2 && d.now.fares === 10000 && d.now.joined === 1 && d.by === 'hour' && d.series.length === 16 && d.series[7].trips === 1 && d.series[13].fares === 6000, 'Home, today: hour by hour up to now');
  ok(d.before.trips === 1 && d.before.fares === 4000, 'compared with yesterday up to the same time, so tonight’s big fare isn’t held against today');
  ok(w.series.length === 7 && w.now.trips === 8 && w.before.trips === 0 && m.series.length === 30 && m.now.trips === 8 && m.before.trips === 1, '7 and 30 days count today and compare with the days before');
  ok(a.now.trips === 9 && a.before === null && a.by === 'week' && a.now.joined === 2 && +a.from === +at(50, 0), 'All starts at the first day and has nothing to compare with');
  ok([d, w, m, a].every((x) => ['trips', 'fares', 'commission', 'joined'].every((k) => sum(x, k) === x.now[k]) && x.services.reduce((t, y) => t + y.trips, 0) === x.now.trips), 'every chart adds up to the number above it, and so do the trip types');
  const same = await report(30, now), same7 = await report(7, now); ok(same.now.trips === m.now.trips && same.now.fares === m.now.fares && same.before.trips === m.before.trips && same7.now.trips === w.now.trips && +same.from === +m.from, 'Performance and Home count the same days');
  const later = await home('all', now + 300 * 86400e3); ok(later.by === 'month' && later.series.length >= 11 && later.series.length <= 13 && sum(later, 'trips') === 9, 'and after a year it’s month by month');
  console.log(failed ? `${failed} FAILED` : 'all performance checks passed');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
