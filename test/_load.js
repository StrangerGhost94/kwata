// How Flytte copes with a crowd: a database with a year of busy use, then more and more people at once, each
// opening the app, asking for prices, booking, and following a driver. Not part of `npm test` (takes a few minutes).
//   node test/_load.js                     100, 300 and 1,000 people
//   PEOPLE=500 TRIPS=300000 node test/_load.js
// The people, the server and a one-at-a-time database all run on this computer, so the numbers aren't the live
// site's. They are for comparing before and after a change, and for finding the slow part.
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), PORT = 3451, BASE = `http://localhost:${PORT}`;
const TRIPS = Number(process.env.TRIPS) || 150000, RIDERS = 20000, DRIVERS = 400;
const STEPS = process.env.PEOPLE ? process.env.PEOPLE.split(',').map(Number) : [100, 300, 1000];
const REPORT = path.join(os.tmpdir(), `flytte-load-${process.pid}.json`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The database in a thread of its own, one query after another.
if (!require('worker_threads').isMainThread) {
  const { parentPort, workerData } = require('worker_threads'), { PGlite } = require('@electric-sql/pglite'), db = new PGlite(workerData);
  let line = Promise.resolve();
  parentPort.on('message', ({ id, sql, params }) => { line = line.then(async () => {
    const t = performance.now();
    try { const r = await db.query(sql, params); parentPort.postMessage({ id, ms: performance.now() - t, r: { rows: r.rows, affectedRows: r.affectedRows } }); }
    catch (e) { parentPort.postMessage({ id, ms: performance.now() - t, e: { message: e.message, code: e.code } }); }
  }); });
// Loaded into the server (node -r). The built-in database normally runs inside the server and holds everything up
// while it works; on the live site it is a separate service. So here it gets a thread of its own. Every query is timed.
} else if (process.env.LOAD_PROBE) {
  const seen = new Map(), { Worker } = require('worker_threads');
  require('@electric-sql/pglite').PGlite.prototype.query = () => { throw new Error('not in this process'); };
  class Remote {
    constructor(dir) { this.w = new Worker(__filename, { workerData: dir, env: process.env }); this.n = 0; this.wait = new Map(); this.free = Promise.resolve();
      this.w.on('message', (m) => { const x = this.wait.get(m.id); this.wait.delete(m.id); const k = x.sql.replace(/\s+/g, ' ').trim().slice(0, 170), y = seen.get(k) || { n: 0, ms: 0, max: 0 }; y.n++; y.ms += m.ms; y.max = Math.max(y.max, m.ms); seen.set(k, y); if (m.e) x.no(Object.assign(new Error(m.e.message), m.e)); else x.ok(m.r); }); }
    raw(sql, params = []) { return new Promise((ok, no) => { const id = ++this.n; this.wait.set(id, { ok, no, sql: String(sql) }); this.w.postMessage({ id, sql, params }); }); }
    async query(sql, params) { await this.free; return this.raw(sql, params); }
    async transaction(fn) {   // nobody else's queries in between
      const before = this.free; let done; this.free = new Promise((r) => { done = r; }); await before;
      try { await this.raw('BEGIN'); const out = await fn({ query: (q, p) => this.raw(q, p) }); await this.raw('COMMIT'); return out; }
      catch (e) { await this.raw('ROLLBACK').catch(() => {}); throw e; } finally { done(); }
    }
  }
  const id = require.resolve('@electric-sql/pglite'); require.cache[id].exports = { ...require.cache[id].exports, PGlite: Remote };
  const lag = require('perf_hooks').monitorEventLoopDelay({ resolution: 10 }); lag.enable();
  process.on('SIGUSR2', () => { fs.writeFileSync(process.env.LOAD_PROBE, JSON.stringify({ lag: { p99: lag.percentile(99) / 1e6, max: lag.max / 1e6 }, mem: process.memoryUsage().rss / 1e6, sql: [...seen].map(([q, x]) => ({ q, ...x })) })); seen.clear(); lag.reset(); });
} else (async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-load-'));
  process.chdir(dir); process.env.DATABASE_URL = ''; process.env.NODE_ENV = '';
  const { PGlite } = require('@electric-sql/pglite'), q0 = PGlite.prototype.query; let pg;
  PGlite.prototype.query = function (...a) { pg = this; return q0.apply(this, a); };
  const db = require('../src/db'), auth = require('../src/auth');
  await db.connect();
  console.log(`filling the database: ${RIDERS} riders, ${DRIVERS} drivers, ${TRIPS} trips…`);
  await db.query(`INSERT INTO users(name, phone, password_hash, role, created_at) SELECT 'Rider ' || g, '+25677' || LPAD(g::text, 7, '0'), 'x', 'rider', NOW() - (random() * 365 || ' days')::interval FROM generate_series(1, ${RIDERS}) g`);
  await db.query(`INSERT INTO users(name, phone, password_hash, role) SELECT 'Driver ' || g, '+25675' || LPAD(g::text, 7, '0'), 'x', 'driver' FROM generate_series(1, ${DRIVERS}) g`);
  await db.query(`INSERT INTO drivers(user_id, vehicle_type, plate, status, services) SELECT id, 'boda', 'UFB ' || id, 'approved', 'boda,parcel' FROM users WHERE role = 'driver'`);
  const r0 = (await db.one("SELECT MIN(id) AS i FROM users WHERE role = 'rider'")).i, d0 = (await db.one("SELECT MIN(id) AS i FROM users WHERE role = 'driver'")).i;
  await db.query(`INSERT INTO trips(rider_id, driver_id, service, status, pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, distance_km, duration_min, fare, commission, payment_method, payment_status, pin, share_token, rider_rating, driver_rating, created_at, accepted_at, started_at, completed_at)
    SELECT ${r0} + (random() * ${RIDERS - 1})::int, ${d0} + (random() * ${DRIVERS - 1})::int, 'boda', CASE WHEN random() < 0.12 THEN 'cancelled' ELSE 'completed' END, 0.31 + random() * 0.05, 32.57 + random() * 0.05, 'Pickup ' || (g % 900), 0.31 + random() * 0.05, 32.57 + random() * 0.05, 'Drop ' || (g % 900),
      3, 9, 4000, 320, 'cash', 'paid', '1234', 'load' || g, 5, 5, x.at, x.at, x.at, x.at FROM generate_series(1, ${TRIPS}) g, LATERAL (SELECT NOW() - ((g::float / ${TRIPS}) * 365 || ' days')::interval AS at) x`);
  await db.query(`INSERT INTO transactions(user_id, type, amount, created_at) SELECT driver_id, 'fare', 3680, completed_at FROM trips WHERE status = 'completed'`).catch((e) => console.log('  (transactions skipped: ' + e.message + ')'));
  await db.query("UPDATE users SET photo = 'data:image/jpeg;base64,' || repeat(md5(id::text) || md5((id * 7)::text), 900) WHERE role = 'rider' AND id % 3 = 0 AND id <= 6000");   // a third have a photo
  await db.query('VACUUM ANALYZE');
  const who = async (role, n) => (await db.query('SELECT id, role FROM users WHERE role = $1 ORDER BY id LIMIT $2', [role, n])).rows.map((u) => ({ ...u, token: auth.sign(u) }));
  const riders = await who('rider', Math.max(...STEPS)), drivers = await who('driver', DRIVERS);
  await pg.close();

  const app = spawn(process.execPath, ['-r', __filename, path.join(ROOT, 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '', LOAD_PROBE: REPORT, WARM: '' } });
  let log = ''; for (const s of [app.stdout, app.stderr]) s.on('data', (c) => { log += c; });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(REPORT, { force: true }); });
  for (let i = 0; i < 240 && !/running on/.test(log); i++) await sleep(250);
  const { io } = require('socket.io-client');
  const probe = async () => { fs.rmSync(REPORT, { force: true }); app.kill('SIGUSR2'); for (let i = 0; i < 600 && !fs.existsSync(REPORT); i++) await sleep(50); await sleep(100); return JSON.parse(fs.readFileSync(REPORT, 'utf8')); };
  let times = new Map(), bad = new Map();
  // Requests share a pool of open connections, as they do behind Railway's front door. (A thousand brand-new
  // connections in the same instant hit a Mac's own limit of 128 waiting, whatever the server does.)
  const http = require('http'), agent = new http.Agent({ keepAlive: true, maxSockets: Number(process.env.POOL) || 100 });
  const ask = (p, token, body) => new Promise((ok, no) => {
    const q = http.request(BASE + '/api' + p, { agent, method: body ? 'POST' : 'GET', timeout: 30000, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } }, (r) => {
      let t = ''; r.setEncoding('utf8'); r.on('data', (c) => { t += c; }); r.on('end', () => { let json = null; try { json = JSON.parse(t); } catch {} ok({ ok: r.statusCode < 400, status: r.statusCode, json }); });
    });
    q.on('timeout', () => q.destroy(new Error('timeout'))); q.on('error', no); q.end(body ? JSON.stringify(body) : undefined);
  });
  const call = async (name, p, token, body) => {
    const t = performance.now();
    try {
      const r = await ask(p, token, body);
      const j = r.json; if (!times.has(name)) times.set(name, []); times.get(name).push(performance.now() - t);
      if (!r.ok) { const k = `${name}: ${r.status} ${j && j.error}`; bad.set(k, (bad.get(k) || 0) + 1); return null; } return j;
    } catch (e) { const k = `${name}: ${e.message === 'timeout' ? 'no answer in 30 seconds' : e.code || e.message}`; bad.set(k, (bad.get(k) || 0) + 1); return null; }
  };
  const near = () => ({ lat: 0.31 + Math.random() * 0.03, lng: 32.575 + Math.random() * 0.03, address: 'Kampala Road' }), far = () => ({ lat: 0.345 + Math.random() * 0.02, lng: 32.61 + Math.random() * 0.02, address: 'Acacia Mall' });
  // Drivers online, moving every three seconds; each accepts what it is offered.
  const socks = await Promise.all(drivers.map(async (d) => { const s = io(BASE, { auth: { token: d.token }, transports: ['websocket'] }); await new Promise((r) => { s.on('connect', r); setTimeout(r, 20000); }); s.emit('driver:location', near()); await sleep(100); s.emit('driver:online', true, () => {}); s.on('trip:offer', (o) => setTimeout(() => s.emit('trip:respond', { tripId: o.id, accept: true }), 500)); return s; }));
  const move = setInterval(() => { for (const s of socks) s.emit('driver:location', near()); }, 3000);
  const pct = (a, q) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))];
  await sleep(3000); await probe();
  let used = 0;
  for (const n of STEPS) {
    times = new Map(); bad = new Map(); const group = riders.slice(0, n), t0 = Date.now();
    await Promise.all(group.map(async (u, i) => {
      await sleep(Math.random() * 10000);   // they arrive over ten seconds
      const s = io(BASE, { auth: { token: u.token }, transports: ['websocket'] });
      await Promise.all([call('open: me', '/me', u.token), call('open: config', '/config', u.token), call('open: active trip', '/trips/active', u.token), call('open: past trips', '/trips/history', u.token)]);
      await call('unpaid trip', '/trips/unpaid', u.token);
      for (let k = 0; k < 2; k++) {
        await sleep(1000 + Math.random() * 3000);
        await call('drivers nearby', '/drivers/nearby?lat=0.32&lng=32.58', u.token);
        const a = near(), b = far();
        const q = await call('prices', '/fare/estimate', u.token, { pickup: a, drop: b, distanceKm: 4, durationMin: 11 });
        if (k === 1 && i % 8 === 0 && q) { const t = await call('book', '/trips', u.token, { service: 'boda', paymentMethod: 'cash', pickup: a, drop: b, quoteId: q.quoteId, distanceKm: 4, durationMin: 11 }); if (t) { await sleep(3000); await call('cancel', `/trips/${t.id}/cancel`, u.token, { reason: 'Load test' }); } }
      }
      s.close();
    }));
    const d = drivers.slice(0, Math.min(DRIVERS, Math.round(n / 4)));
    await Promise.all(d.map(async (x) => { await sleep(Math.random() * 3000); await Promise.all([call('driver: overview', '/driver/overview', x.token), call('driver: earnings', '/driver/earnings', x.token)]); }));
    const all = [...times.values()].flat(), rep = await probe();
    console.log(`\n${n} people at once: ${all.length} requests in ${Math.round((Date.now() - t0) / 1000)} s, ${[...bad.values()].reduce((a, b) => a + b, 0)} failed. Half answered within ${Math.round(pct(all, 0.5))} ms, 95 in 100 within ${Math.round(pct(all, 0.95))} ms, slowest ${Math.round(pct(all, 1))} ms. Server memory ${Math.round(rep.mem)} MB, held up ${Math.round(rep.lag.p99)} ms (99 in 100)`);
    for (const [k, v] of [...times].sort((a, b) => pct(b[1], 0.95) - pct(a[1], 0.95))) console.log(`   ${k.padEnd(20)} ${String(v.length).padStart(5)}   half ${String(Math.round(pct(v, 0.5))).padStart(6)} ms   95% ${String(Math.round(pct(v, 0.95))).padStart(6)} ms`);
    for (const [k, v] of bad) console.log(`   ✗ ${v} × ${k}`);
    console.log('   database work, most first:');
    for (const x of rep.sql.sort((a, b) => b.ms - a.ms).slice(0, 12)) console.log(`   ${String(Math.round(x.ms)).padStart(8)} ms  ${String(x.n).padStart(6)} ×  ${x.q}`);
    console.log('   longest the whole server stood still: ' + Math.round(rep.lag.max) + ' ms');
  }
  clearInterval(move);
  // The admin screens, one at a time.
  const admin = { token: null };
  try { const j = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '0700000000', password: 'admin123', code: require('./_staff').code() }) })).json(); admin.token = j.token; } catch (e) { console.log('admin sign-in failed: ' + e.message); }
  if (admin.token) { times = new Map(); bad = new Map(); console.log('\nadmin screens:');
    const src = fs.readFileSync(path.join(ROOT, 'src/routes.js'), 'utf8');
    for (const [, p] of src.matchAll(/^r\.get\('(\/admin\/[a-z/-]+)'/gm)) await call(p, p, admin.token);
    for (const [k, v] of [...times].sort((a, b) => b[1][0] - a[1][0]).slice(0, 12)) console.log(`   ${k.padEnd(34)} ${Math.round(v[0])} ms`);
    for (const [k] of bad) console.log('   ✗ ' + k);
    const rep = await probe(); for (const x of rep.sql.sort((a, b) => b.max - a.max).slice(0, 10)) console.log(`   ${String(Math.round(x.max)).padStart(6)} ms  ${x.q}`); }
  const errs = log.split('\n').filter((l) => /rror/.test(l)); if (errs.length) console.log(`\n${errs.length} lines of errors on the server, e.g. ${errs[0].slice(0, 200)}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
