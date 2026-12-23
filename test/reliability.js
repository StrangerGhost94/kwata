// What must survive a busy evening and a deploy: chat, waiting requests, online drivers, one offer at a
// time per driver, unpaid trips, and "tell me when a driver is free".
// Starts its own server on a fresh folder, restarts it part-way (like a deploy), and stands in for Firebase.
const { spawn } = require('child_process');
const http = require('http'), os = require('os'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { io } = require('socket.io-client');
const PORT = 4100 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) return v; await sleep(60); } };
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
const call = async (p, body, token, method) => {
  const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const api = async (...a) => { const r = await call(...a); if (r.status >= 400) throw new Error(`${a[0]}: ${r.status} ${r.body && r.body.error}`); return r.body; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-rel-'));
  const pushes = [];
  const mock = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/token') return res.end('{"access_token":"t","expires_in":3600}');
      try { pushes.push(JSON.parse(b).message); } catch {}
      res.end('{"name":"ok"}');
    });
  });
  await new Promise((r) => mock.listen(0, r));
  const fcm = `http://127.0.0.1:${mock.address().port}`;
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = { ...process.env, PORT: String(PORT), DATABASE_URL: '', ADMIN_HOST: '', ADMIN_PHONE: '', ADMIN_PASSWORD: '', SWEEP_MS: '700',
    FIREBASE_SERVICE_ACCOUNT: Buffer.from(JSON.stringify({ project_id: 'x', client_email: 'a@x.iam.gserviceaccount.com', private_key: pem })).toString('base64'), FCM_TOKEN_URL: fcm + '/token', FCM_API_BASE: fcm };
  let srv, log = '';
  const start = async () => {
    log = '';
    srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    srv.stdout.on('data', (c) => { log += c; }); srv.stderr.on('data', (c) => { log += c; });
    if (!await until(() => /running on/.test(log), 30000)) throw new Error('server did not start:\n' + log);
  };
  const stop = async () => { const gone = new Promise((r) => srv.on('exit', r)); srv.kill('SIGTERM'); await gone; };
  // Changes the database while the server is down (to make a trip look old, say).
  const offline = async (...sqls) => {
    const { PGlite } = require('@electric-sql/pglite');
    const c = new PGlite(path.join(dir, 'data', 'pglite'));
    for (const s of sqls) await c.query(s);
    await c.close();
  };
  const socks = [];
  const live = async (token) => { const s = io(BASE, { auth: { token }, forceNew: true, reconnection: false }); socks.push(s); await new Promise((r, j) => { s.on('connect', r); s.on('connect_error', j); }); return s; };
  const online = async (s, lat = 0.3150, lng = 32.5800) => { s.emit('driver:location', { lat, lng }); await sleep(120); return s.emitWithAck('driver:online', true); };
  const pushed = (re) => pushes.find((m) => re.test(JSON.stringify(m)));

  try {
    await start();
    const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
    let n = 0;
    const rider = (name) => api('/auth/register', { name, phone: '07720000' + String(10 + n++), password: 'secret1' });
    const driver = async (name) => { const phone = '07520000' + String(10 + n++); await api('/admin/drivers', { name, phone, password: 'secret1', vehicleType: 'boda', plate: 'UFR 1' + n + 'R', licenseNo: 'DL9', vehicleMake: 'Bajaj', vehicleColor: 'Red' }, admin.token); return api('/auth/login', { phone, password: 'secret1' }); };
    const book = (who, method = 'cash') => call('/trips', { service: 'boda', paymentMethod: method, pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3326, lng: 32.5686, address: 'Wandegeya' }, distanceKm: 3.2, durationMin: 12 }, who.token);
    const status = async (who, id) => ((await api('/trips/history', null, who.token)).find((t) => t.id === id) || {}).status;
    const [a, b] = [await rider('Aisha Rider'), await rider('Brian Rider')];
    const d1 = await driver('Dan Driver');
    for (const [who, app] of [[a, 'rider'], [d1, 'driver']]) await api('/push/native', { token: `tok-${app}-${'x'.repeat(40)}`, platform: 'android', app }, who.token);

    // 1. Two requests at the same moment, one driver
    let ds = await live(d1.token);
    const seen = []; ds.on('trip:offer', (o) => seen.push(o));
    ok((await online(ds)).ok, 'driver goes online');
    const [ta, tb] = (await Promise.all([book(a), book(b)])).map((r) => r.body);
    await until(() => seen.length); await sleep(1200);
    ok(seen.length === 1, `two riders book at once: the one free driver is asked about one trip at a time (${seen.length} offer)`);
    const first = seen[0].id === ta.id ? { t: ta, who: a } : { t: tb, who: b };
    const other = first.who === a ? { t: tb, who: b } : { t: ta, who: a };
    await api(`/trips/${other.t.id}/cancel`, {}, other.who.token);
    await ds.emitWithAck('trip:respond', { tripId: first.t.id, accept: true });
    // Aisha is the rider with a phone registered for alerts: make sure the trip under way is hers.
    let trip = first.t;
    if (first.who !== a) { await api(`/trips/${trip.id}/cancel`, {}, b.token); seen.length = 0; trip = (await book(a)).body; await until(() => seen.length); await ds.emitWithAck('trip:respond', { tripId: trip.id, accept: true }); }

    // 2. Chat reaches a phone that isn't showing Flytte, and survives a restart
    const sent = await ds.emitWithAck('chat:send', { tripId: trip.id, text: 'I am at the main gate' });
    ok(sent.ok, 'driver sends a message');
    ok(!!await until(() => pushed(/I am at the main gate/)), 'the rider’s phone shows the message with Flytte closed');
    ok(!pushes.some((m) => /tok-driver/.test(JSON.stringify(m)) && /main gate/.test(JSON.stringify(m))), 'the sender isn’t alerted about their own message');

    await stop();
    await offline(`UPDATE trips SET created_at = NOW() - INTERVAL '10 minutes' WHERE id = ${trip.id}`);
    await start();
    const msgs = await api(`/trips/${trip.id}/messages`, null, a.token);
    ok(msgs.length === 1 && msgs[0].text === 'I am at the main gate' && msgs[0].from === 'driver', 'messages are still there after a restart');
    const seenLive = await api('/admin/live', null, admin.token);
    ok(seenLive.drivers.some((x) => x.id === d1.user.id), 'a driver with a locked phone is still online after a restart');

    // 3. The driver cancels ten minutes after the booking: the search starts afresh
    await api(`/trips/${trip.id}/cancel`, {}, d1.token);
    await sleep(1200);
    ok(await status(a, trip.id) === 'requested', 'driver cancels late: Flytte keeps looking for another driver');
    await stop(); await start();
    await sleep(500);
    ok(await status(a, trip.id) === 'requested', 'and a restart in the middle doesn’t end the search');
    await api(`/trips/${trip.id}/cancel`, {}, a.token);

    // 4. A finished Mobile Money trip that was never paid
    ds = await live(d1.token); ds.on('trip:offer', (o) => seen.push(o)); await online(ds);
    const ride = async (who, method) => {
      seen.length = 0;
      const t = (await book(who, method)).body; if (t.error) throw new Error(t.error);
      await until(() => seen.some((o) => o.id === t.id)); await ds.emitWithAck('trip:respond', { tripId: t.id, accept: true });
      await api(`/trips/${t.id}/arrived`, {}, d1.token); await api(`/trips/${t.id}/start`, { pin: t.pin }, d1.token); await api(`/trips/${t.id}/complete`, {}, d1.token);
      return t;
    };
    const m1 = await ride(a, 'momo');
    const again = await book(a);
    ok(again.status === 409 && again.body.code === 'UNPAID_TRIP' && again.body.tripId === m1.id, 'an unpaid Mobile Money trip is paid before the next booking');
    const due = await api('/trips/unpaid', null, a.token);
    ok(due && due.id === m1.id && due.payable > 0, 'the app can open the unpaid trip');
    const bal = async () => (await api('/driver/earnings', null, d1.token)).balance;
    const before = await bal();
    ok((await call(`/trips/${m1.id}/cash-received`, {}, a.token)).status === 403, 'a rider can’t use the driver’s “paid me in cash”');
    await api(`/trips/${m1.id}/cash-received`, {}, d1.token);
    ok(before - await bal() === Math.round(m1.fare * 0.08) - (m1.discount || 0), 'the driver marks it paid in cash: only the commission moves');
    ok((await call(`/trips/${m1.id}/cash-received`, {}, d1.token)).status === 400, 'and only once');
    ok(await api('/trips/unpaid', null, a.token) === null, 'nothing is owed any more');

    const m2 = await ride(a, 'momo');
    await stop();
    await offline(`UPDATE trips SET completed_at = NOW() - INTERVAL '45 minutes' WHERE id = ${m2.id}`);
    pushes.length = 0;
    await start();
    const late = await call(`/trips/${m2.id}/pay-cash`, {}, a.token);
    ok(late.status === 409, 'long after the trip, “I paid in cash” needs the driver to confirm');
    ok(!!await until(() => pushed(/tok-rider.*(not paid|pay for)/i)), 'the rider is reminded about the unpaid trip');
    await sleep(1600);
    ok(pushes.filter((m) => /tok-rider/.test(JSON.stringify(m)) && /pay for/i.test(JSON.stringify(m))).length === 1, 'reminded once, not every time the server checks');
    await api(`/trips/${m2.id}/pay`, {}, a.token);
    ok(await api('/trips/unpaid', null, a.token) === null, 'paying by Mobile Money clears it');

    // 5. No drivers: tell me when one is free
    const none = (await book(b)).body;
    await stop();
    await offline(`UPDATE trips SET status = 'no_drivers' WHERE id = ${none.id}`, 'UPDATE drivers SET online = FALSE');
    await start();
    ok((await call(`/trips/${none.id}/notify-me`, {}, a.token)).status === 403, 'only the rider who asked can wait for a driver');
    await api(`/trips/${none.id}/notify-me`, {}, b.token);
    const bs = await live(b.token); let free = null; bs.on('driver:free', (x) => { free = x; });
    await sleep(1600);
    ok(!free, 'no alert while nobody is free');
    ds = await live(d1.token); await online(ds);
    await until(() => free);
    ok(free && free.tripId === none.id && free.service === 'boda', 'the rider hears as soon as a driver is free nearby');
    free = null; await sleep(1600);
    ok(!free, 'once only');
  } catch (e) { console.error(e); console.error(log.slice(-1500)); failed++; }
  socks.forEach((s) => s.close()); mock.close();
  if (srv && srv.exitCode == null) await stop().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'all reliability checks passed');
  process.exit(failed ? 1 : 0);
})();
