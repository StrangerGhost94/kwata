// The same thing asked twice at the same moment (a double tap, or the app sending again on a bad
// connection) must count once; and rides that are cancelled to be booked again really are booked again.
// Runs on the server test/run.js starts for it.
const { io } = require('socket.io-client');
const BASE = process.env.BASE || 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
const call = async (p, body, token, method) => {
  const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const api = async (...a) => { const r = await call(...a); if (r.status >= 400) throw new Error(`${a[0]}: ${r.status} ${r.body && r.body.error}`); return r.body; };
const twice = (...a) => Promise.all([call(...a), call(...a), call(...a)]);
const until = async (fn, ms = 9000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t > ms) return v; await sleep(100); } };

(async () => {
  const wp = (token) => require('./_wallet')(BASE, token);
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  const rider = await api('/auth/register', { name: 'Tap Rider', phone: '0772' + rnd().slice(0, 6), password: 'secret1' });
  const dPhone = '0752' + rnd().slice(0, 6);
  await api('/admin/drivers', { name: 'Tap Driver', phone: dPhone, password: 'secret1', vehicleType: 'boda', plate: 'UFT 222A', licenseNo: 'DLT', vehicleMake: 'Bajaj', vehicleColor: 'Red' }, admin.token);
  const driver = await api('/auth/login', { phone: dPhone, password: 'secret1' });
  await api(`/admin/users/${rider.user.id}/adjust`, { amount: 100000, reason: 'Test money' }, admin.token);
  const s = io(BASE, { auth: { token: driver.token } }); await new Promise((r) => s.on('connect', r));
  s.emit('driver:location', { lat: 0.315, lng: 32.58 }); await sleep(200); await s.emitWithAck('driver:online', true);
  s.on('trip:offer', (o) => s.emit('trip:respond', { tripId: o.id, accept: true }));
  const pickup = { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop = { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' };
  const base = { service: 'boda', paymentMethod: 'cash', pickup, drop, distanceKm: 3.5, durationMin: 10 };
  const active = () => api('/trips/active', null, rider.token);
  const wallet = async () => (await api('/wallet', null, rider.token)).balance;

  // Booking.
  const booked = await twice('/trips', base, rider.token);
  ok(booked.filter((r) => r.status < 300).length === 1, 'tapping Book three times books one ride');
  const t = booked.find((r) => r.status < 300).body;
  for (const r of booked) if (r.status < 300 && r.body.id !== t.id) await call(`/trips/${r.body.id}/cancel`, {}, rider.token);
  await until(async () => (await active()).status === 'accepted');
  await api(`/trips/${t.id}/arrived`, {}, driver.token);
  await api(`/trips/${t.id}/start`, { pin: (await active()).pin }, driver.token);

  // Finishing.
  const done = await twice(`/trips/${t.id}/complete`, {}, driver.token);
  ok(done.every((r) => r.status === 200), 'finishing a trip twice is no error for the driver');
  ok((await call(`/trips/${t.id}/complete`, {}, driver.token)).status === 200, 'nor is sending it again later, when the first answer was lost');
  const e = await api('/driver/earnings', null, driver.token);
  ok(e.transactions.filter((x) => x.trip_id === t.id && /commission|trip/.test(x.type)).length === 1, 'and it is settled once');

  // Tipping.
  const before = await wallet(), walletPass = await wp(rider.token);
  const tips = await twice(`/trips/${t.id}/tip`, { amount: 2000, method: 'wallet', walletPass }, rider.token);
  ok(tips.filter((r) => r.status === 200).length === 1, 'tapping a tip three times gives one tip');
  ok(before - await wallet() === 2000, 'and takes UGX 2,000 from the wallet once');

  // An older scheduled ride that starts comes before a newer trip that is only waiting for its rating.
  const later = await api('/trips', { ...base, scheduledFor: new Date(Date.now() + 5 * 3600e3).toISOString() }, rider.token);
  const now = await api('/trips', base, rider.token);
  await until(async () => (await active()).status === 'accepted');
  await api(`/trips/${now.id}/arrived`, {}, driver.token);
  await api(`/trips/${now.id}/start`, { pin: now.pin }, driver.token);
  await api(`/trips/${now.id}/complete`, {}, driver.token);
  await api(`/admin/trips/${later.id}/search-now`, {}, admin.token);
  const shown = await active();
  ok(shown.id === later.id, 'the ride under way is shown before a finished one that still needs a rating');
  await call(`/trips/${later.id}/cancel`, {}, rider.token);

  // Three scheduled rides at most, however fast they are booked.
  const many = await Promise.all([1, 2, 3, 4, 5].map((h) => call('/trips', { ...base, scheduledFor: new Date(Date.now() + (24 + h) * 3600e3).toISOString() }, rider.token)));
  ok(many.filter((r) => r.status < 300).length === 3, 'no more than 3 scheduled rides, even booked at the same moment');

  // The first-ride offer is for one ride.
  const newbie = await api('/auth/register', { name: 'First Rider', phone: '0772' + rnd().slice(0, 6), password: 'secret1' });
  const firsts = await Promise.all([30, 31].map((h) => call('/trips', { ...base, scheduledFor: new Date(Date.now() + h * 3600e3).toISOString() }, newbie.token)));
  ok(firsts.filter((r) => r.status < 300 && r.body.discount > 0).length === 1, 'two rides booked at the same moment share one first-ride discount');

  // An errand's budget: once a courier is on it, it only goes up.
  const er = await api('/trips', { ...base, service: 'errand', errand: { items: ['Sugar'], budget: 20000 } }, newbie.token).catch((x) => ({ error: x.message }));
  if (er.id) {
    await until(async () => (await api('/trips/active', null, newbie.token)).status === 'accepted');
    const taken = (await api('/trips/active', null, newbie.token)).status === 'accepted';
    ok(taken && (await call(`/trips/${er.id}/budget`, { budget: 5000 }, newbie.token)).status === 400, 'the budget can’t be lowered once a courier is shopping');
    ok((await call(`/trips/${er.id}/budget`, { budget: 30000 }, newbie.token)).status === 200, 'but it can be raised');
    // Bought and cancelled at the same moment: exactly one of them counts.
    const [g, c] = await Promise.all([call(`/trips/${er.id}/goods`, { total: 15000 }, driver.token), call(`/trips/${er.id}/cancel`, {}, newbie.token)]);
    ok((g.status === 200) !== (c.status === 200), 'an errand is either bought or cancelled, never both');
  } else ok(false, 'errand booked: ' + er.error);

  // School runs: a change books the rides again.
  const home = { lat: 0.3476, lng: 32.5825, address: 'Kamwokya' }, school = { lat: 0.3163, lng: 32.5822, address: 'City Primary' };
  const at = new Date(Date.now() + 3 * 3600e3 + 3 * 3600e3), hhmm = at.toISOString().slice(11, 16), dow = ((at.getUTCDay() + 6) % 7) + 1;
  const parent = await api('/auth/register', { name: 'Tap Parent', phone: '0772' + rnd().slice(0, 6), password: 'secret1' });
  const p = await api('/school/plans', { child: 'Amani', home, school, days: [dow], morning: hhmm, payment: 'cash' }, parent.token);
  ok(p.next.length === 1, 'a school run books its next ride');
  const patch = (b) => api(`/school/plans/${p.id}`, b, parent.token, 'PATCH');
  await patch({ active: false });
  ok((await patch({ active: true })).next.length === 1, 'pause then resume: the ride is booked again');
  const coded = await patch({ newCode: true });
  ok(coded.next.length === 1 && coded.handoverCode !== p.handoverCode, 'a new handover code keeps the ride, with the new code');
  ok((await patch({ days: [dow, (dow % 7) + 1] })).next.length >= 1, 'changing the days keeps the rides that still apply');
  // One ride the parent cancelled themselves stays cancelled.
  const mine = (await api('/trips/upcoming', null, parent.token))[0];
  await api(`/trips/${mine.id}/cancel`, {}, parent.token);
  const after = await patch({ days: [dow] });
  ok(after.next.length === 0, 'a ride the parent cancelled themselves is not booked again');

  s.close();
  console.log(failed ? `${failed} FAILED` : 'all double-tap checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
