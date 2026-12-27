// How the business is doing: one set of numbers for the Performance page in the console and the monthly
// report. Everything covers completed Kampala days or a rolling window, compared with the window before it.
// App-review demo accounts are left out.
const db = require('./db');
const review = require('./review');
const { getSettings } = require('./pricing');

// The operating plan the numbers are checked against. After the first 60 days, fares, trips per driver and
// the cash share should be within PLAN_TOLERANCE of it. Change PLAN here when the plan changes.
const PLAN = { fareBoda: 4000, fareCar: 17500, tripsBoda: 10, tripsCar: 7, cashPct: 60, discountPct: 2 };
const PLAN_TOLERANCE = 20;
const KLA = "AT TIME ZONE 'Africa/Kampala'";
const DAY = 86400e3;

const demoIds = () => (review.on() ? Object.values(review.ids).filter(Boolean) : []);
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
const round1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

async function windowStats(from, to) {
  const p = [from, to, demoIds()];
  const real = 'NOT (t.rider_id = ANY($3::int[]))';
  const done = `t.status = 'completed' AND t.completed_at >= $1 AND t.completed_at < $2 AND ${real}`;
  const [m, veh, req, wait, riders, money] = await Promise.all([
    db.one(`SELECT COUNT(*)::int trips, COALESCE(SUM(t.fare),0)::float8 fares, COALESCE(SUM(t.commission),0)::float8 commission, COALESCE(SUM(t.discount),0)::float8 discounts,
        COUNT(*) FILTER (WHERE t.payment_method = 'cash')::int cash, COALESCE(SUM(t.refunded),0)::float8 refunds,
        COUNT(DISTINCT t.rider_id)::int riders, COUNT(DISTINCT t.driver_id)::int drivers, AVG(t.rider_rating)::float8 rating
      FROM trips t WHERE ${done}`, p),
    db.query(`SELECT CASE WHEN d.vehicle_type = 'boda' THEN 'boda' ELSE 'car' END v, COUNT(*)::int trips, AVG(t.fare)::float8 fare,
        COUNT(DISTINCT (t.driver_id, (t.completed_at ${KLA})::date))::int days, COUNT(DISTINCT t.driver_id)::int drivers
      FROM trips t JOIN drivers d ON d.user_id = t.driver_id WHERE ${done} GROUP BY 1`, p),
    db.one(`SELECT COUNT(*)::int asked, COUNT(*) FILTER (WHERE t.status = 'no_drivers' OR (t.status = 'cancelled' AND t.accepted_at IS NULL AND t.cancelled_by = 'rider'))::int unserved,
        COUNT(*) FILTER (WHERE t.status = 'no_drivers')::int "noDriver", COUNT(*) FILTER (WHERE t.status = 'completed')::int completed
      FROM trips t WHERE t.created_at >= $1 AND t.created_at < $2 AND t.status IN ('completed','no_drivers','cancelled') AND COALESCE(t.cancelled_by,'') <> 'system'
        AND NOT (t.status = 'cancelled' AND t.scheduled_for IS NOT NULL AND t.accepted_at IS NULL) AND ${real}`, p),
    db.one(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM t.accepted_at - COALESCE(t.search_started_at, t.created_at)))::float8 AS accept,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM t.arrived_at - t.accepted_at)) FILTER (WHERE t.arrived_at IS NOT NULL)::float8 AS pickup
      FROM trips t WHERE ${done} AND t.accepted_at IS NOT NULL`, p),
    db.one(`WITH f AS (SELECT t.rider_id, MIN(t.completed_at) first, COUNT(*) FILTER (WHERE t.completed_at >= $1)::int n FROM trips t
          WHERE t.status = 'completed' AND t.completed_at < $2 AND ${real} GROUP BY 1)
      SELECT COUNT(*) FILTER (WHERE first >= $1)::int fresh, COUNT(*) FILTER (WHERE first >= $1 AND n >= 2)::int "freshBack" FROM f`, p),
    db.one(`SELECT (SELECT COALESCE(SUM(price),0)::float8 FROM passes WHERE created_at >= $1 AND created_at < $2) passes,
        (SELECT COALESCE(SUM(amount),0)::float8 FROM transactions WHERE type = 'reward' AND created_at >= $1 AND created_at < $2) rewards,
        (SELECT COALESCE(SUM(amount),0)::float8 FROM transactions WHERE type = 'bonus' AND created_at >= $1 AND created_at < $2) bonuses,
        (SELECT COALESCE(SUM(fee),0)::float8 FROM payments WHERE status = 'successful' AND created_at >= $1 AND created_at < $2)
          + (SELECT COALESCE(SUM(fee),0)::float8 FROM withdrawals WHERE status = 'paid' AND processed_at >= $1 AND processed_at < $2) fees,
        (SELECT COALESCE(SUM(driver_fee),0)::float8 FROM withdrawals WHERE status = 'paid' AND processed_at >= $1 AND processed_at < $2) "cashoutFees"`, [from, to]),
  ]);
  const v = (k) => { const x = veh.rows.find((r) => r.v === k); return x ? { trips: x.trips, drivers: x.drivers, fare: Math.round(x.fare), perDay: round1(x.trips / x.days) } : { trips: 0, drivers: 0, fare: null, perDay: null }; };
  const revenue = m.commission + money.passes + money.cashoutFees;
  const promos = m.discounts + money.rewards + money.bonuses;
  return {
    trips: m.trips, fares: m.fares, commission: m.commission, passes: money.passes, cashoutFees: money.cashoutFees, revenue,
    discounts: m.discounts, rewards: money.rewards, bonuses: money.bonuses, refunds: m.refunds, fees: money.fees,
    left: revenue - promos - m.refunds - money.fees,          // before salaries, marketing and other fixed costs
    avgFare: m.trips ? Math.round(m.fares / m.trips) : null, rating: m.rating ? Math.round(m.rating * 100) / 100 : null,
    cashPct: pct(m.cash, m.trips), discountPct: pct(m.discounts, m.fares),
    riders: m.riders, drivers: m.drivers, newRiders: riders.fresh, newRidersBackPct: pct(riders.freshBack, riders.fresh),
    asked: req.asked, unserved: req.unserved, noDriver: req.noDriver, servedPct: pct(req.asked - req.unserved, req.asked), completedPct: pct(req.completed, req.asked),
    acceptSecs: wait.accept == null ? null : Math.round(wait.accept), pickupMins: wait.pickup == null ? null : round1(wait.pickup / 60),
    boda: v('boda'), car: v('car'),
  };
}

// Riders who asked and got nobody. Requests the system ended, and unmatched bookings, don't count (as in windowStats).
const MISSED = `(t.status = 'no_drivers' OR (t.status = 'cancelled' AND t.accepted_at IS NULL AND t.cancelled_by = 'rider' AND t.scheduled_for IS NULL)) AND COALESCE(t.cancelled_by,'') <> 'system'`;
async function report(days, now = Date.now()) {
  // Whole days, today included, exactly as Home counts them. The time before runs up to the same time of day.
  const to = new Date(now), from = new Date(Date.parse(dayOf(now) + 'T00:00:00+03:00') - (days - 1) * DAY);
  const p = [from, to, demoIds()], real = 'NOT (t.rider_id = ANY($3::int[]))';
  const s = await getSettings();
  const [cur, prev, daily, gaps, hours, missed, owed, unpaid, first] = await Promise.all([
    windowStats(from, to), windowStats(new Date(+from - days * DAY), new Date(now - days * DAY)),
    db.query(`SELECT to_char(t.completed_at ${KLA}, 'YYYY-MM-DD') d, COUNT(*)::int trips, SUM(t.fare)::float8 fares, SUM(t.commission)::float8 commission FROM trips t
      WHERE t.status = 'completed' AND t.completed_at >= $1 AND t.completed_at < $2 AND ${real} GROUP BY 1`, p),
    // Where riders found nobody: about one square kilometre each, named after its most common pickup.
    db.query(`SELECT ROUND(t.pickup_lat::numeric, 2)::float8 lat, ROUND(t.pickup_lng::numeric, 2)::float8 lng, mode() WITHIN GROUP (ORDER BY split_part(t.pickup_address, ',', 1)) AS name,
        COUNT(*)::int asked, COUNT(*) FILTER (WHERE t.status = 'no_drivers' OR (t.status = 'cancelled' AND t.accepted_at IS NULL AND t.cancelled_by = 'rider'))::int unserved, COUNT(DISTINCT t.rider_id)::int riders
      FROM trips t WHERE t.created_at >= $1 AND t.created_at < $2 AND t.status IN ('completed','no_drivers','cancelled') AND ${real}
      GROUP BY 1, 2 HAVING COUNT(*) FILTER (WHERE t.status = 'no_drivers' OR (t.status = 'cancelled' AND t.accepted_at IS NULL AND t.cancelled_by = 'rider')) > 0 ORDER BY unserved DESC, asked DESC LIMIT 8`, p),
    db.query(`SELECT EXTRACT(HOUR FROM t.created_at ${KLA})::int h, COUNT(*)::int asked, COUNT(*) FILTER (WHERE t.status = 'no_drivers' OR (t.status = 'cancelled' AND t.accepted_at IS NULL AND t.cancelled_by = 'rider'))::int unserved
      FROM trips t WHERE t.created_at >= $1 AND t.created_at < $2 AND t.status IN ('completed','no_drivers','cancelled') AND ${real} GROUP BY 1`, p),
    db.query(`SELECT to_char(t.created_at ${KLA}, 'YYYY-MM-DD') d, COUNT(*)::int n FROM trips t WHERE t.created_at >= $1 AND t.created_at < $2 AND ${MISSED} AND ${real} GROUP BY 1`, p),
    db.one("SELECT COALESCE(SUM(-earnings_balance),0)::float8 total, COUNT(*)::int drivers FROM drivers WHERE earnings_balance < 0"),
    db.one("SELECT COALESCE(SUM(fare - discount + COALESCE(goods_total,0)),0)::float8 total, COUNT(*)::int trips FROM trips WHERE status = 'completed' AND payment_status = 'pending' AND payment_method IN ('momo','card')"),
    db.one(`SELECT MIN(t.completed_at) at FROM trips t WHERE t.status = 'completed' AND NOT (t.rider_id = ANY($1::int[]))`, [demoIds()]),
  ]);
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now + 3 * 3600e3 - i * DAY).toISOString().slice(0, 10), x = daily.rows.find((r) => r.d === d), m = missed.rows.find((r) => r.d === d);
    series.push({ day: d, trips: x ? x.trips : 0, fares: x ? x.fares : 0, commission: x ? x.commission : 0, unserved: m ? m.n : 0 });
  }
  const row = (key, label, planned, actual, unit) => {
    const off = actual == null ? null : Math.round((100 * (actual - planned)) / planned);
    return { key, label, plan: planned, actual, unit, off, ok: off == null ? null : Math.abs(off) <= PLAN_TOLERANCE };
  };
  return {
    days, from, to, now: cur, before: prev, series,
    gaps: gaps.rows, hours: Array.from({ length: 24 }, (_, h) => hours.rows.find((x) => x.h === h) || { h, asked: 0, unserved: 0 }),
    owed, unpaid, commissionPct: s.commissionPct,
    plan: { tolerance: PLAN_TOLERANCE, since: first && first.at, rows: [
      row('fareBoda', 'Average boda fare', PLAN.fareBoda, cur.boda.fare, 'ugx'), row('fareCar', 'Average car fare', PLAN.fareCar, cur.car.fare, 'ugx'),
      row('tripsBoda', 'Trips a day, per working boda driver', PLAN.tripsBoda, cur.boda.perDay, ''), row('tripsCar', 'Trips a day, per working car driver', PLAN.tripsCar, cur.car.perDay, ''),
      row('cashPct', 'Trips paid in cash', PLAN.cashPct, cur.cashPct, '%'),
      // Spending less on discounts than planned is fine, so this one only fails when it's over.
      { ...row('discountPct', 'Rider discounts, as a share of fares', PLAN.discountPct, cur.discountPct, '%'), ok: cur.discountPct == null ? null : cur.discountPct <= PLAN.discountPct * (1 + PLAN_TOLERANCE / 100), max: true },
    ] },
  };
}

// The numbers on the console's Home, for one span: today, the last 7 or 30 days (today included), or everything.
// The same figures as Performance. Compared with the same stretch before, up to the same time of day.
const KAMPALA = 3 * 3600e3, dayOf = (ms) => new Date(ms + KAMPALA).toISOString().slice(0, 10);
async function home(span, now = Date.now()) {
  const midnight = Date.parse(dayOf(now) + 'T00:00:00+03:00'), demo = demoIds();
  const back = { day: 1, week: 7, month: 30 }[span];
  let from = midnight - ((back || 1) - 1) * DAY;
  if (!back) {
    const first = await db.one(`SELECT LEAST((SELECT MIN(completed_at) FROM trips WHERE status = 'completed' AND NOT (rider_id = ANY($1::int[]))),
      (SELECT MIN(created_at) FROM users WHERE role = 'rider' AND NOT (id = ANY($1::int[])))) at`, [demo]);
    from = Date.parse(dayOf(first && first.at ? new Date(first.at).getTime() : now) + 'T00:00:00+03:00');
  }
  const to = new Date(now), start = new Date(from), p = [start, to, demo];
  const slot = (col) => `to_char(${col} ${KLA}, '${span === 'day' ? 'HH24' : 'YYYY-MM-DD'}')`;
  const joined = (a, b) => db.one(`SELECT COUNT(*) FILTER (WHERE u.role = 'rider')::int riders, COUNT(*) FILTER (WHERE u.role = 'driver')::int drivers
    FROM users u WHERE u.created_at >= $1 AND u.created_at < $2 AND NOT (u.id = ANY($3::int[]))`, [a, b, demo]);
  const before = back ? [new Date(from - back * DAY), new Date(now - back * DAY)] : null;
  const [cur, was, services, trips, signups, join, joinWas] = await Promise.all([
    windowStats(start, to), before ? windowStats(...before) : null,
    db.query(`SELECT service, COUNT(*)::int trips FROM trips WHERE status = 'completed' AND completed_at >= $1 AND completed_at < $2 AND NOT (rider_id = ANY($3::int[])) GROUP BY 1 ORDER BY 2 DESC, 1`, p),
    db.query(`SELECT ${slot('completed_at')} k, COUNT(*)::int trips, SUM(fare)::float8 fares, SUM(commission)::float8 commission FROM trips
      WHERE status = 'completed' AND completed_at >= $1 AND completed_at < $2 AND NOT (rider_id = ANY($3::int[])) GROUP BY 1`, p),
    db.query(`SELECT ${slot('created_at')} k, COUNT(*)::int n FROM users WHERE role = 'rider' AND created_at >= $1 AND created_at < $2 AND NOT (id = ANY($3::int[])) GROUP BY 1`, p),
    joined(start, to), before ? joined(...before) : null,
  ]);
  // Hours for today, days for up to six weeks, then weeks, then months.
  const days = Math.round((midnight - from) / DAY) + 1, by = span === 'day' ? 'hour' : days <= 45 ? 'day' : days <= 200 ? 'week' : 'month';
  const keys = by === 'hour' ? Array.from({ length: new Date(now + KAMPALA).getUTCHours() + 1 }, (_, h) => String(h).padStart(2, '0')) : Array.from({ length: days }, (_, i) => dayOf(from + i * DAY));
  const T = new Map(trips.rows.map((r) => [r.k, r])), N = new Map(signups.rows.map((r) => [r.k, r.n])), series = [];
  for (const k of keys) {
    const at = by === 'week' ? dayOf(Date.parse(k) - KAMPALA - ((new Date(k).getUTCDay() + 6) % 7) * DAY) : by === 'month' ? k.slice(0, 7) + '-01' : k;
    let x = series[series.length - 1]; if (!x || x.at !== at) series.push(x = { at, trips: 0, fares: 0, commission: 0, joined: 0 });
    const t = T.get(k); if (t) { x.trips += t.trips; x.fares += t.fares; x.commission += t.commission; } x.joined += N.get(k) || 0;
  }
  const pack = (w, j) => w && { ...w, joined: j.riders, newDrivers: j.drivers };
  return { span, from: start, to, by, now: pack(cur, join), before: pack(was, joinWas), services: services.rows, series };
}

module.exports = { report, home, PLAN, PLAN_TOLERANCE };
