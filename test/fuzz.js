// Nothing a phone or a stranger sends may break the server: every route is called with missing, wrong and
// odd values (and ids that don't exist or aren't numbers). A refusal is fine; "Something went wrong" is not.
// BASE=http://localhost:3000
const fs = require('fs'), path = require('path');
const { io } = require('socket.io-client');
const BASE = process.env.BASE || 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
async function call(method, p, body, token) {
  const r = await fetch(BASE + p, { method, redirect: 'manual', headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j };
}
async function api(p, body, token, method) { const r = await call(method || (body ? 'POST' : 'GET'), '/api' + p, body, token); if (r.status >= 400) throw new Error(`${p}: ${r.body && r.body.error}`); return r.body; }

// Every route and every field name the server reads, from its own code.
const src = ['routes.js', 'bizroutes.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n');
const routes = [...src.matchAll(/\br\.(get|post|put|patch|delete|all)\('([^']+)'/g)].map((m) => ({ method: m[1] === 'all' ? 'POST' : m[1].toUpperCase(), path: m[2] }));
const fields = new Set(['password', 'pin', 'code', 'fee', 'photo']);
for (const m of src.matchAll(/(?:\bb|req\.body(?: \|\| \{\}\))?)\.(\w+)/g)) fields.add(m[1]);
for (const m of src.matchAll(/const \{([^}=]+)[^}]*\} = req\.body/g)) for (const x of m[1].split(',')) { const n = x.split(':')[0].trim(); if (/^\w+$/.test(n)) fields.add(n); }
const LAST = /\/me\/delete|\/auth\/logout|signout|revoke|\/me\/password|\/me\/phone|\/block|\/driver.*\/status|\/admin\/staff/;   // these end sign-ins: at the end

(async () => {
  const admin = (await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() })).token;
  const person = async (n) => api('/auth/register', { name: n, phone: '077' + rnd(), password: 'secret1' });
  const rider = await person('Moses Okello'), other = await person('Ruth Achan');
  const dphone = '075' + rnd();
  await api('/admin/drivers', { name: 'Ivan Kato', phone: dphone, password: 'secret1', vehicleType: 'car', plate: 'UFP 749P', licenseNo: 'DL7' }, admin);
  const driver = await api('/auth/login', { phone: dphone, password: 'secret1' });
  const A = { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, B = { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' };
  const ds = io(BASE, { auth: { token: driver.token } }); await new Promise((r) => ds.on('connect', r));
  ds.emit('driver:location', { lat: 0.315, lng: 32.58 }); await sleep(200); await ds.emitWithAck('driver:online', true);
  ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  const trip = await api('/trips', { service: 'car', paymentMethod: 'cash', pickup: A, drop: B }, rider.token);
  for (let i = 0; i < 40 && (await api('/trips/active', null, rider.token)).status !== 'accepted'; i++) await sleep(100);
  const co = await api('/business', { name: 'Kato Shop', kind: 'merchant', shop: A }, rider.token);
  const plan = await api('/school/plans', { child: 'Joy', home: A, school: B, days: [1, 2, 3, 4, 5, 6, 7], morning: '07:00' }, rider.token);

  // 1. Every route: ids of real things and of nothing, with every field set to the same odd value.
  const VALUES = [undefined, null, '', 'x', '\u0000', -1, 1e30, 3.7, true, [], [null], {}, { lat: 'x', id: {} }, '2026-13-45', 'constructor'];
  const IDS = ['real', '0', 'abc', '99999999999999', '1.5', '%00'];
  const tokens = [rider.token, driver.token, admin];
  const broke = new Map(); let n = 0;
  const hit = async (rt, id, value, token) => {
    const p = '/api' + rt.path.replace(/:(\w+)/g, (_, k) => (id !== 'real' ? id : k === 'id' && /business|companies/.test(rt.path) ? co.id : k === 'id' && /school/.test(rt.path) ? plan.id : k === 'id' && /users|riders/.test(rt.path) ? other.user.id : k === 'id' && /drivers/.test(rt.path) ? driver.user.id : k === 'id' ? trip.id : k === 'uid' ? rider.user.id : '1'));
    const body = value === undefined ? undefined : Object.fromEntries([...fields].map((f) => [f, value]));
    const q = rt.method === 'GET' && value !== undefined ? '?' + ['q', 'lat', 'lng', 'month', 'days', 'from', 'to', 'kind', 'status', 'page', 'limit', 'before', 'tx_ref', 'app', 'service', 'user', 'type', 'ids', 'offset', 'format'].map((k) => `${k}=${encodeURIComponent(typeof value === 'object' ? JSON.stringify(value) : String(value))}`).join('&') : '';
    const r = await call(rt.method, p + q, body, token); n++;
    if (r.status >= 500 && r.status !== 503 && r.status !== 502) { const key = `${rt.method} ${rt.path}`; if (!broke.has(key)) broke.set(key, []); broke.get(key).push(`${id}/${JSON.stringify(value)}`); }
  };
  const list = [...routes.filter((r) => !LAST.test(r.path)), ...routes.filter((r) => LAST.test(r.path) && !/logout|\/me\/delete|signout|revoke/.test(r.path))];
  const jobs = [];
  for (const rt of list) for (const id of /:/.test(rt.path) ? IDS : ['real']) for (const v of id === 'real' ? VALUES : [undefined, {}]) for (const tk of /\/admin/.test(rt.path) ? [admin] : tokens) jobs.push([rt, id, v, tk]);
  let next = 0; await Promise.all(Array.from({ length: 12 }, async () => { while (next < jobs.length) await hit(...jobs[next++]); }));
  for (const [k, v] of broke) console.log(`  breaks: ${k}  with ${v.slice(0, 4).join('  ')}${v.length > 4 ? ` (+${v.length - 4})` : ''}`);
  ok(!broke.size, `${routes.length} routes, ${n} odd requests: none breaks the server`);

  // 2. Good requests with one field wrong at a time: these get much further into the code.
  const who = await person('Grace Nabirye'), bad2 = new Map(); let m = 0;
  const GOOD = [
    ['POST', '/trips', { service: 'car', paymentMethod: 'cash', pickup: A, drop: B, stops: [], distanceKm: 3, durationMin: 9, notes: 'x', promoCode: 'ABC', quoteId: 'q', expectedFare: 5000, passenger: { name: 'Ann', phone: '0772123456' }, scheduledFor: new Date(Date.now() + 3 * 3600e3).toISOString() }],
    ['POST', '/trips', { service: 'parcel', paymentMethod: 'cash', pickup: A, drop: B, parcel: { recipientName: 'Ann', recipientPhone: '0772123456', item: 'Book' }, scheduledFor: new Date(Date.now() + 3 * 3600e3).toISOString() }],
    ['POST', '/trips', { service: 'errand', paymentMethod: 'cash', pickup: A, drop: B, errand: { items: ['Milk'], budget: 5000, substitutes: true }, scheduledFor: new Date(Date.now() + 3 * 3600e3).toISOString() }],
    ['POST', '/fare/estimate', { pickup: A, drop: B, stops: [B], distanceKm: 3, durationMin: 9, promoCode: 'X' }],
    ['PATCH', '/me', { name: 'Grace N', email: 'a@b.co', emergencyContact: '0772123456', savedPlaces: { home: A, c1: { ...A, label: 'Gym' } }, payPref: 'cash', payPhone: '0772123456', photo: null, ridePrefs: { service: 'boda', note: 'x' }, nightShare: { on: true, from: '21:00' } }],
    ['POST', '/business', { kind: 'merchant', name: 'Shop', email: 'a@b.co', shop: A }],
    ['POST', '/school/plans', { child: 'Joy', home: A, school: B, days: [1, 2], morning: '07:00', afternoon: '16:00', contactName: 'Ms A', contactPhone: '0772123456', payment: 'cash' }],
    ['PATCH', `/school/plans/${plan.id}`, { days: [1, 2], morning: '07:00', afternoon: '16:00' }, rider.token],
    ['PATCH', `/business/${co.id}`, { name: 'Shop', email: 'a@b.co', shop: A, allowedServices: ['boda'], requireReason: true }, rider.token],
    ['POST', `/business/${co.id}/members`, { phone: '0772123456', budget: 1000, role: 'staff' }, rider.token],
    ['POST', '/wallet/topup', { amount: 5000, method: 'momo', phone: '0772123456' }],
    ['POST', '/driver/home', { on: true, place: B }, driver.token],
    ['POST', '/driver/location', { lat: 0.31, lng: 32.58, heading: 10 }, driver.token],
    ['POST', '/driver/vehicle-change', { plate: 'UFB 123X', vehicleMake: 'Toyota', vehicleColor: 'Red', photo: 'data:image/png;base64,AAAA' }, driver.token],
    ['POST', '/push/subscribe', { subscription: { endpoint: 'https://example.com/x', keys: { p256dh: 'a', auth: 'b' } } }],
    ['POST', '/push/native', { token: 'x'.repeat(40), platform: 'android', app: 'rider' }],
    ['POST', '/admin/promos', { code: 'SAVE' + rnd(), kind: 'percent', value: 10, maxDiscount: 1000, maxUses: 5, perUser: 1, minFare: 0, expiresAt: '2027-01-01', services: ['boda'], firstRideOnly: false }, admin],
    ['PUT', '/admin/settings', await api('/admin/settings', null, admin), admin],
  ];
  const ODD = [null, '', 'x', '\u0000', -1, 1e30, true, [], [null], {}, [{}], { a: 1 }];
  const tries = [];
  const walk = (o, at = []) => Object.keys(o || {}).flatMap((k) => [[...at, k], ...(o[k] && typeof o[k] === 'object' && at.length < 3 ? walk(o[k], [...at, k]) : [])]);
  for (const [method, p, good, tk] of GOOD) for (const at of walk(good)) for (const v of p === '/admin/settings' ? [null, 'x', [], {}] : ODD) {
    const b = JSON.parse(JSON.stringify(good)); let o = b; for (const k of at.slice(0, -1)) o = o[k]; o[at[at.length - 1]] = v;
    tries.push([method, p, b, tk || who.token, at.join('.'), v]);
  }
  for (const [method, p, b, tk, at, v] of tries) {
    const r = await call(method, '/api' + p, b, tk); m++;
    if (r.status >= 500 && r.status !== 503 && r.status !== 502) { const key = `${method} ${p.replace(/\d+/, ':id')} ${at}`; bad2.set(key, [...(bad2.get(key) || []), JSON.stringify(v)]); }
  }
  for (const [k, v] of bad2) console.log(`  breaks: ${k} = ${v.join(' ')}`);
  ok(!bad2.size, `${m} good requests with one wrong field: none breaks the server`);

  // 3. After all that, a normal rider can still get a price and see their account.
  const last = await person('Peter Ssali');
  const q = await api('/fare/estimate', { pickup: A, drop: B }, last.token);
  ok(q.options.length > 1 && q.options.every((o) => Number.isFinite(o.fare) && o.fare > 0), 'prices are still right afterwards');

  // 4. Live messages with odd values.
  const rs = io(BASE, { auth: { token: rider.token } }); await new Promise((r) => rs.on('connect', r));
  const rtc = ['realtime.js', 'talk.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n');
  const events = [...new Set([...rtc.matchAll(/(?:\.on|handle)\('([\w:]+)'/g)].map((x) => x[1]))].filter((e) => !['connection', 'disconnect', 'error', 'close'].includes(e));
  for (const s of [rs, ds]) for (const e of events) for (const v of [undefined, null, 'x', -1, [], {}, { tripId: 'abc' }, { tripId: trip.id }, { tripId: 1e30, text: {}, lat: 'x' }]) { s.emit(e, v); s.emit(e, v, () => {}); }
  await sleep(1500);
  ok(events.length > 10 && (await call('GET', '/health')).status === 200 && (await api('/me', null, last.token)).user.name === 'Peter Ssali', `${events.length} kinds of live message with odd values: the server carries on`);
  rs.close(); ds.close();
  console.log(failed ? `${failed} FAILED` : 'all odd-input checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
