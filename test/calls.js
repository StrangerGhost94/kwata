// A rider and a driver on two phones: calling inside the app with real sound, messages that can't be missed,
// and moving the pickup to the exact spot. Own server; Chrome's pretend microphone plays beeps.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { chromium } = require('playwright-core');
const { io } = require('socket.io-client');
const PORT = 3423, RELAY = 3424, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const call = async (p, body, token) => { const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() }; };
const api = async (...a) => { const r = await call(...a); if (r.status >= 400) throw new Error(`${a[0]}: ${r.body.error}`); return r.body; };
const live = async (token) => { const s = io(BASE, { auth: { token }, forceNew: true }); await new Promise((r) => s.on('connect', r)); return s; };
const next = (s, ev, ms = 8000) => new Promise((r, j) => { const t = setTimeout(() => j(new Error('no ' + ev)), ms); s.once(ev, (x) => { clearTimeout(t); r(x); }); });

(async () => {
  let relayAsked = 0;
  const relay = http.createServer((req, res) => { relayAsked++; res.writeHead(req.headers.authorization === 'Bearer relaykey' ? 201 : 401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ iceServers: [{ urls: ['stun:127.0.0.1:9'] }] })); });
  await new Promise((r) => relay.listen(RELAY, r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-calls-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '', CALL_RING_MS: '5000', CALL_GRACE_MS: '1500', TURN_KEY_ID: 'relayid', TURN_KEY_API_TOKEN: 'relaykey', TURN_API_BASE: `http://localhost:${RELAY}` } });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const s of [app.stdout, app.stderr]) s.on('data', (c) => { log += c; });
  for (let i = 0; i < 160 && !/running on/.test(log); i++) await sleep(250);
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  const rider = await api('/auth/register', { name: 'Amina Nakato', phone: '0772000111', password: 'secret1' });
  const stranger = await api('/auth/register', { name: 'Other Person', phone: '0772000112', password: 'secret1' });
  await api('/admin/drivers', { name: 'Ivan Kato', phone: '0752000111', password: 'secret1', vehicleType: 'boda', plate: 'UFP 749P', licenseNo: 'DL7', vehicleMake: 'Bajaj', vehicleColor: 'Blue' }, admin.token);
  const driver = await api('/auth/login', { phone: '0752000111', password: 'secret1' });

  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] }), errors = [];
  const open = async (who, sess, url, at) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1, hasTouch: true, permissions: ['geolocation', 'microphone'], geolocation: { ...at, accuracy: 8 }, serviceWorkers: 'block' }), p = await c.newPage();
    p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(`${who}: ${e.message} ${String(e.stack).split('\n').slice(1, 5).join(' < ').replace(/http:..localhost:\d+/g, '')}`));
    await p.addInitScript(([s, a]) => {
      for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_' + a]) localStorage.setItem('flytte_' + k, '1');
      localStorage.setItem('flytte_auto_nav', 'off'); localStorage.setItem('flytte_' + a, s);
      const PC = window.RTCPeerConnection; window.pcs = []; window.RTCPeerConnection = function (...x) { const pc = new PC(...x); window.pcs.push(pc); return pc; };
    }, [JSON.stringify(sess), who]);
    await p.goto(BASE + url); return p;
  };
  const shot = async (p, n) => { if (process.env.SHOTS) { await sleep(700); await p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); } };
  const dp = await open('driver', driver, '/driver', { latitude: 0.318, longitude: 32.583 });
  const rp = await open('rider', rider, '/rider', { latitude: 0.3141, longitude: 32.5816 });
  await rp.waitForSelector('#whereBtn', { timeout: 20000 });
  const ds = await live(driver.token), rs = await live(rider.token), xs = await live(stranger.token);
  ds.emit('driver:location', { lat: 0.318, lng: 32.583 }); await sleep(200); await ds.emitWithAck('driver:online', true);
  ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  ok(!(await rs.emitWithAck('call:start', { tripId: 1 })).ok, 'no calls without a trip');
  const trip = await api('/trips', { service: 'boda', paymentMethod: 'cash', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' }, distanceKm: 3.5, durationMin: 10 }, rider.token);
  await rp.waitForSelector('[data-call]', { timeout: 20000 }); await dp.waitForSelector('[data-call]', { timeout: 20000 });
  await rp.waitForSelector('#splash', { state: 'detached' }); await dp.waitForSelector('#splash', { state: 'detached' });
  await shot(rp, 't1-rider-trip'); await shot(dp, 't1-driver-trip');
  // The rider's trip: driver, plate and PIN at once, over a map you can still see; the rest is a pull up, and it stays up.
  const box = (q) => rp.evaluate((q) => { const e = document.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; }, q);
  const stop = async (n) => { await rp.evaluate((n) => document.querySelector('#sheet').snapTo(n), n); await sleep(700); };
  await sleep(700); const top = await box('#sheet'), acts = await box('.t-acts'), pin = await box('#sheet .pin-code');
  ok(top.top > top.h * .3 && pin.bottom < acts.top && acts.bottom <= acts.h && (await rp.textContent('.t-card .plate-chip')).length > 5, 'on the way: driver, plate, PIN and Call are in view, and so is the map');
  await stop('full'); const cancel = await box('#cancel'); ok(cancel.bottom <= cancel.h + 1 || await rp.evaluate(() => { const s = document.querySelector('#sheet'); return s.scrollHeight > s.clientHeight; }), 'pulled up, it reaches Cancel ride');
  await stop('peek'); const card = await box('.t-card .driver-card'); ok(card.bottom <= card.h, 'pulled down, the driver and plate stay in view'); await stop('mid');

  // ---- a call, both ways, with sound
  const heard = (p) => p.evaluate(async () => { const pc = window.pcs[window.pcs.length - 1]; if (!pc) return 0; let n = 0; (await pc.getStats()).forEach((s) => { if (s.type === 'inbound-rtp' && s.kind === 'audio') n = s.packetsReceived; }); return n; });
  await rp.click('[data-call]'); await rp.waitForSelector('.call-way');
  ok(/Call in Flytte/.test(await rp.textContent('.modal [data-b]')) && await rp.getAttribute('.modal [data-p]', 'href') === 'tel:' + (await api('/trips/active', null, rider.token)).driver.phone && !(await dp.$('#callCard')), 'Call asks first: free in Flytte, or a phone call with the number ready');
  await shot(rp, 't0-rider-choice');
  if (process.env.SHOTS) { await rp.evaluate(() => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/css/dark.css'; l.id = 'dk'; document.head.append(l); document.documentElement.classList.add('theme-dark'); }); await shot(rp, 't0-rider-choice-dark'); await rp.evaluate(() => { document.documentElement.classList.remove('theme-dark'); document.getElementById('dk').remove(); }); }
  await rp.click('.modal [data-close]'); await rp.waitForSelector('.modal', { state: 'detached' }); ok(!(await rp.$('#callCard')), 'Cancel calls nobody');
  const dial = async (p) => { await p.click('[data-call]'); await p.click('.modal [data-b]'); };
  await dial(rp); await dp.waitForSelector('[data-cc="answer"]', { timeout: 8000 });
  await rp.waitForFunction(() => /Ringing/.test(document.getElementById('callCard').textContent));
  ok(/Amina/.test(await dp.textContent('#callCard')) && /Ringing/.test(await rp.textContent('#callCard')), 'the rider calls: the driver’s app rings with the rider’s name');
  await shot(dp, 't2-driver-ringing'); await shot(rp, 't2-rider-ringing');
  ok(!(await xs.emitWithAck('call:start', { tripId: trip.id })).ok && !(await xs.timeout(2000).emitWithAck('chat:send', { tripId: trip.id, text: 'hi' })).ok, 'someone outside the trip can’t call or write');
  await dp.click('[data-cc="answer"]');
  await rp.waitForSelector('#ccTime', { timeout: 15000 }); await dp.waitForSelector('#ccTime', { timeout: 15000 }); await sleep(1500);
  const [hr, hd] = [await heard(rp), await heard(dp)];
  ok(hr > 20 && hd > 20, `they talk: sound arrives on both phones (${hr} and ${hd} packets)`);
  ok(relayAsked === 1, 'the relay is asked for once and reused');
  await rp.click('[data-cc="mute"]'); ok(await rp.getAttribute('[data-cc="mute"]', 'aria-pressed') === 'true', 'mute works'); await shot(rp, 't3-rider-talking');
  ok(await rp.isVisible('.call-full') && !(await dp.$('.call-full')), 'the caller sees the full call screen; the driver who answered keeps the map');
  await rp.goBack(); await rp.waitForSelector('.call-card #ccTime'); ok(!(await rp.$('.call-full')) && await rp.isVisible('#chatBtn'), 'Back makes the call small and it goes on'); await shot(rp, 't3-rider-small');
  await rp.click('[data-cc="full"]'); await rp.waitForSelector('.call-full #ccTime'); ok(await rp.getAttribute('[data-cc="mute"]', 'aria-pressed') === 'true', 'tapping it opens the call again, still muted');
  await rp.click('[data-cc="chat"]'); await rp.waitForSelector('#chatPage'); ok(await rp.isVisible('.call-card #ccTime'), 'Message opens the chat with the call still going'); await shot(rp, 't3-rider-chat-call'); await rp.click('#chatPage [data-x]'); await rp.waitForSelector('#chatPage', { state: 'detached' });
  await sleep(600); ok(await rp.isVisible('#ccTime') && /\/rider/.test(rp.url()), 'closing the chat stays in Flytte, and the call goes on');
  await dp.click('#chatBtn'); await dp.waitForSelector('#log'); ok(await dp.isVisible('#ccTime'), 'the call goes on while using the chat'); await dp.click('#chatPage [data-x]'); await dp.waitForSelector('#chatPage', { state: 'detached' });
  await dp.click('[data-cc="end"]'); await rp.waitForFunction(() => /Call ended/.test((document.getElementById('callCard') || {}).textContent || ''), null, { timeout: 5000 });
  ok(true, 'hanging up ends it on both phones');
  ok(await rp.evaluate(() => window.pcs.every((x) => x.connectionState === 'closed')), 'and the microphone line is closed');
  await rp.waitForSelector('#callCard', { state: 'detached', timeout: 6000 }); await dp.waitForSelector('#callCard', { state: 'detached', timeout: 6000 });

  await dp.click('[data-call]'); await dp.waitForSelector('.call-way'); await shot(dp, 't0-driver-choice'); await dp.click('.modal [data-b]'); await rp.waitForSelector('[data-cc="answer"]', { timeout: 8000 }); await rp.click('#callCard [data-cc="end"]');
  await dp.waitForFunction(() => /is unavailable right now/.test((document.getElementById('callCard') || {}).textContent || ''), null, { timeout: 5000 });
  await rp.waitForSelector('#callCard', { state: 'detached', timeout: 1500 }).catch(() => {}); const left = await rp.evaluate(() => (document.getElementById('callCard') || {}).textContent);
  ok(!left, 'the driver calls back and the rider declines ' + (left || ''));
  await dp.waitForSelector('#callCard', { state: 'detached', timeout: 6000 });

  await dial(rp); await rp.waitForFunction(() => /No answer/.test((document.getElementById('callCard') || {}).textContent || ''), null, { timeout: 12000 });
  ok(await rp.getAttribute('[data-cc="phone"]', 'href') === 'tel:' + (await api('/trips/active', null, rider.token)).driver.phone, 'no answer: a normal phone call is offered'); await shot(rp, 't4-rider-no-answer');
  await rp.click('[data-cc="close"]'); ok((await api(`/trips/${trip.id}/messages`, null, driver.token)).some((m) => m.kind === 'missed'), 'the missed call is noted in the chat');
  await dp.evaluate(() => { const x = document.querySelector('[data-cc="close"]'); if (x) x.click(); });

  // ---- messages
  await rp.click('#chatBtn'); await rp.waitForSelector('#ci'); await rp.fill('#ci', 'I am by the blue gate'); await rp.press('#ci', 'Enter');
  await dp.waitForSelector('#msgBanner', { timeout: 5000 }); ok(/blue gate/.test(await dp.textContent('#msgBanner')) && await dp.$('#chatBtn .dot.n'), 'a message shows on the driver’s screen, with a count'); await shot(dp, 't5-driver-message');
  await dp.click('#msgBanner'); await rp.waitForFunction(() => /Seen/.test(document.querySelector('#log').textContent), null, { timeout: 5000 }); ok(true, 'tapping it opens the chat, and the rider sees “Seen”');
  await dp.click('#chatPage [data-call]'); ok(await dp.isVisible('.modal [data-b]'), 'the choice opens from the chat too'); await dp.click('.modal [data-close]'); await dp.waitForSelector('.modal', { state: 'detached' });
  await dp.click('[data-spot]'); await rp.waitForSelector('[data-map]', { timeout: 5000 }); ok(/from you/.test(await rp.textContent('#log')), 'the driver sends their exact spot, with the distance'); await shot(rp, 't6-rider-chat');
  const cid = 'same-id'; const two = await Promise.all([rs.emitWithAck('chat:send', { tripId: trip.id, text: 'once', cid }), rs.emitWithAck('chat:send', { tripId: trip.id, text: 'once', cid })]);
  ok(two[0].message.id === two[1].message.id && (await api(`/trips/${trip.id}/messages`, null, rider.token)).filter((m) => m.text === 'once').length === 1, 'a message sent twice by a bad connection arrives once');
  await rp.click('#chatPage [data-x]'); await rp.waitForSelector('#chatPage', { state: 'detached' });
  await dp.click('#chatPage [data-x]'); await dp.waitForSelector('#chatPage', { state: 'detached' });

  // ---- the exact pickup
  await rp.click('#spotBtn'); await rp.waitForSelector('#spotGo:not([disabled])', { timeout: 8000 }); await sleep(1200);
  await rp.fill('#spotNote', 'Blue gate opposite the Total station'); await shot(rp, 't7-rider-spot');
  await rp.click('#spotGo'); await rp.waitForSelector('#spotPage', { state: 'detached', timeout: 8000 });
  const now = await api('/trips/active', null, driver.token);
  ok(Math.abs(now.pickup.lat - 0.3141) < 0.0002 && Math.abs(now.pickup.lng - 32.5816) < 0.0002 && now.fare === trip.fare, 'the pickup moves to where the rider stands, at the same fare');
  await dp.waitForSelector('text=Blue gate opposite', { timeout: 5000 }); ok(/moved the pickup/.test(await dp.textContent('#msgBanner')), 'the driver is told, with what to look for'); await shot(dp, 't8-driver-pickup-moved');
  const far = await call(`/trips/${trip.id}/pickup`, { lat: 0.33, lng: 32.60 }, rider.token), thief = await call(`/trips/${trip.id}/pickup`, { lat: 0.3137, lng: 32.5811 }, stranger.token);
  ok(far.status === 400 && /300 m/.test(far.body.error) && thief.status === 403, 'it can’t move far, or by anyone else');

  // ---- signal drops, and the end of the trip
  const inc = next(rs, 'call:incoming'), st = await ds.emitWithAck('call:start', { tripId: trip.id }); await inc;
  const busy = await rs.emitWithAck('call:start', { tripId: trip.id }); ok(busy.busy === 'incoming', 'both calling at once becomes one call');
  await rs.emitWithAck('call:answer', { id: st.id }); const over = next(rs, 'call:end'); ds.disconnect(); ok((await over).why === 'lost', 'a phone that vanishes ends the call after a moment');
  const ds2 = await live(driver.token), inc2 = next(rs, 'call:incoming'); await ds2.emitWithAck('call:start', { tripId: trip.id }); await inc2; const done = next(rs, 'call:end');
  await api(`/trips/${trip.id}/arrived`, {}, driver.token); await api(`/trips/${trip.id}/start`, { pin: trip.pin }, driver.token);
  await rp.waitForSelector('#sos', { timeout: 8000 }); await sleep(900); const sosAt = await box('#sos'); ok(sosAt.top > 0 && sosAt.bottom <= sosAt.h, 'on the ride, SOS is in view without pulling anything');
  ok((await call(`/trips/${trip.id}/pickup`, { lat: 0.3137, lng: 32.5811 }, rider.token)).status === 400, 'once the ride starts the pickup is fixed');
  await api(`/trips/${trip.id}/complete`, {}, driver.token); ok((await done).why === 'trip_over' && !(await rs.emitWithAck('call:start', { tripId: trip.id })).ok, 'calls stop when the trip is over');
  // Tapping Call or Message in the instant a trip ends (it is already gone from the screen's memory).
  const late = await b.newPage(); await late.goto(BASE + '/driver'); await late.waitForFunction(() => window.K && K.Talk);
  ok(await late.evaluate(() => ['driver', 'rider'].every((role) => { try { const S = { trip: null, messages: [] }, t = K.Talk({ S, role, sock: () => null, app: () => document.body, other: () => ({ name: S.trip[role === 'driver' ? 'rider' : 'driver'].name }), quick: () => [], redraw() {} }); t.call(); t.open(); S.trip = { id: 1, rider: null, driver: null }; t.call(); t.open(); return !document.querySelector('#chatPage'); } catch { return false; } })), 'tapping Call or Message just as the trip ends does nothing, instead of breaking the screen');
  ok(!errors.length, 'no page errors ' + errors.join(' | '));
  await b.close(); for (const s of [rs, xs, ds2]) s.close(); relay.close();
  console.log(failed ? `\n${failed} CALL CHECK(S) FAILED` : '\nALL CALL CHECKS PASSED'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
