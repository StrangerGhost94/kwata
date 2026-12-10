// Staff accounts: sign-in with a password AND an authenticator code (never an SMS code), short
// sessions, roles that limit what each person can do, invites, turning staff off, the audit log,
// and the super-admin tools (search, a person's page, refunds, balance changes, cancelling a
// stuck trip, payments, exports).
const { io } = require('socket.io-client');
const jwt = require('jsonwebtoken');
const staff = require('../src/staff');
const BASE = process.env.BASE || 'http://localhost:3000';
const SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
async function call(path, body, token, method) {
  const r = await fetch(BASE + '/api' + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json, text, headers: r.headers };
}
async function api(path, body, token, method) {
  const r = await call(path, body, token, method);
  if (r.status >= 400) throw new Error(path + ': ' + (r.body && r.body.error));
  return r.body;
}
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
const ADMIN = { phone: '0700000000', password: 'admin123' };

(async () => {
  // ---- Signing in ----
  let r = await call('/auth/login', ADMIN);
  ok(r.status === 200 && r.body.needCode && !r.body.token, 'a staff password alone doesn’t sign in: the authenticator code is asked for');
  r = await call('/auth/login', { ...ADMIN, code: '000000' === staff.totp(staff.DEV_TOTP_SECRET) ? '111111' : '000000' });
  ok(r.status === 401 && !r.body.token, 'a wrong authenticator code is refused');
  const admin = await api('/auth/login', { ...ADMIN, code: require('./_staff').code() });
  const left = jwt.decode(admin.token).exp - Math.floor(Date.now() / 1000);
  ok(left > 11 * 3600 && left <= 12 * 3600, 'a staff session lasts 12 hours, not months');
  ok(admin.user.staffRole === 'super' && admin.user.perms.includes('staff'), 'the first admin is a super admin');
  const me = await call('/me', null, admin.token);
  ok(me.status === 200 && !me.headers.get('x-session-token'), 'staff sessions are not renewed by themselves');

  r = await call('/auth/otp/send', { phone: ADMIN.phone });
  ok(r.status === 403, 'no SMS sign-in code is sent to a staff number');
  r = await call('/auth/otp/verify', { phone: ADMIN.phone, code: '123456' });
  ok(r.status >= 400 && !(r.body || {}).token, 'and an SMS code can’t open a staff account');
  const old = jwt.sign({ id: admin.user.id, role: 'admin' }, SECRET, { expiresIn: '180d' });
  r = await call('/admin/stats', null, old);
  ok(r.status === 401 && r.body.code === 'SESSION', 'an old-style admin sign-in (made without the code) no longer works');
  r = await call('/auth/resume', { app: 'admin' });
  ok(r.body.session === null, 'staff sessions are never restored from the cookie');

  // ---- Adding staff ----
  const sPhone = '078' + rnd().slice(1);
  const added = await api('/admin/staff', { name: 'Sam Support', phone: sPhone, role: 'support' }, admin.token);
  ok(/\/admin#invite=[\w-]{20,}$/.test(added.link), 'adding staff gives a one-time invite link');
  r = await call('/admin/staff', { name: 'Again', phone: sPhone, role: 'ops' }, admin.token);
  ok(r.status === 400 && /already/.test(r.body.error), 'the same number can’t be added twice');
  const token = added.link.split('#invite=')[1];
  const inv = await api('/auth/staff/invite', { token });
  ok(inv.name === 'Sam Support' && inv.role === 'Support', 'the invite link shows who it is for');
  r = await call('/auth/staff/invite/accept', { token, password: 'short' });
  ok(r.status === 400, 'staff passwords need at least 10 characters');
  const acc = await api('/auth/staff/invite/accept', { token, password: 'a-Long-staff-pass-1' });
  ok(!!acc.ticket, 'accepting the invite sets the password');
  r = await call('/auth/staff/invite', { token });
  ok(r.status === 404, 'an invite link works only once');
  const setup = await api('/auth/staff/setup/start', { ticket: acc.ticket });
  ok(setup.secret && /^otpauth:\/\/totp\//.test(setup.uri) && /^data:image\/svg\+xml;base64,/.test(setup.qr), 'authenticator setup shows a QR code and a key to type');
  const key = setup.secret.replace(/\s/g, '');
  r = await call('/auth/staff/setup/finish', { ticket: acc.ticket, code: '000000' === staff.totp(key) ? '111111' : '000000' });
  ok(r.status === 400, 'setup needs a correct code from the app');
  const firstCode = staff.totp(key);
  const fin = await api('/auth/staff/setup/finish', { ticket: acc.ticket, code: firstCode });
  ok(fin.token && fin.backupCodes.length === 10 && fin.user.staffRole === 'support', 'setup gives 10 backup codes and signs them in');
  const support = fin;
  r = await call('/auth/login', { phone: sPhone, password: 'a-Long-staff-pass-1', code: firstCode });
  ok(r.status === 401, 'an authenticator code can’t be used twice');
  r = await call('/auth/login', { phone: sPhone, password: 'a-Long-staff-pass-1', code: fin.backupCodes[0] });
  ok(r.status === 200 && r.body.token && r.body.backupLeft === 9, 'a backup code signs in once');
  r = await call('/auth/login', { phone: sPhone, password: 'a-Long-staff-pass-1', code: fin.backupCodes[0] });
  ok(r.status === 401, 'and not twice');

  // ---- Roles ----
  ok((await call('/admin/riders', null, support.token)).status === 200, 'support can see riders');
  ok((await call('/admin/issues', null, support.token)).status === 200, 'support can read customer help');
  ok((await call('/admin/payments', null, support.token)).status === 403, 'support can’t see payments');
  ok((await call('/admin/withdrawals', null, support.token)).status === 403, 'support can’t send driver cash outs');
  ok((await call('/admin/settings', { commissionPct: 1 }, support.token, 'PUT')).status === 403, 'support can’t change pricing or commission');
  ok((await call('/admin/staff', null, support.token)).status === 403, 'support can’t manage staff');
  ok((await call('/admin/export/trips', null, support.token)).status === 403, 'support can’t download exports');

  // Bulk upload
  const fPhone = '078' + rnd().slice(1), oPhone = '078' + rnd().slice(1);
  const bulk = await api('/admin/staff/bulk', { rows: [
    { name: 'Fiona Finance', phone: fPhone, role: 'Finance' },
    { name: 'Otto Ops', phone: oPhone, role: 'operations' },
    { name: 'Bad Number', phone: '123', role: 'support' },
    { name: 'Bad Role', phone: '078' + rnd().slice(1), role: 'boss' },
  ] }, admin.token);
  ok(bulk.results.filter((x) => x.link).length === 2 && bulk.results.filter((x) => x.error).length === 2, 'uploading a list adds the good rows and explains the bad ones');
  const list = await api('/admin/staff', null, admin.token);
  ok(list.staff.some((x) => x.phone.endsWith(fPhone.slice(1)) && x.role === 'finance' && !x.authenticator && x.inviteUntil), 'the staff list shows role, invite and authenticator status');

  // ---- Super-admin tools ----
  const rider = await api('/auth/register', { name: 'Refund Rider', phone: '077' + rnd().slice(1), password: 'secret1' });
  const found = await api('/admin/search?q=' + encodeURIComponent('Refund Rider'), null, support.token);
  ok(found.people.some((p) => p.id === rider.user.id), 'search finds a rider by name');
  const byPhone = await api('/admin/search?q=' + encodeURIComponent(rider.user.phone.slice(-9)), null, admin.token);
  ok(byPhone.people[0] && byPhone.people[0].id === rider.user.id, 'and by phone number');

  // A completed wallet trip to refund.
  const dPhone = '075' + rnd().slice(1);
  await api('/admin/drivers', { name: 'Staff Test Driver', phone: dPhone, password: 'secret1', vehicleType: 'boda', plate: 'UFS 101S', licenseNo: 'DLS1', vehicleMake: 'Bajaj', vehicleColor: 'Red' }, admin.token);
  const driver = await api('/auth/login', { phone: dPhone, password: 'secret1' });
  ok((await api('/admin/search?q=ufs101', null, admin.token)).people.some((p) => p.plate === 'UFS 101S'), 'search finds a driver by number plate');
  const ds = io(BASE, { auth: { token: driver.token } });
  await new Promise((res) => ds.on('connect', res));
  ds.emit('driver:location', { lat: 0.3150, lng: 32.5800 }); await sleep(150);
  await ds.emitWithAck('driver:online', true);
  ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  await api('/wallet/topup', { amount: 30000, method: 'momo' }, rider.token);
  const t = await api('/trips', { service: 'boda', paymentMethod: 'wallet', walletPass: await require('./_wallet')(BASE, rider.token), pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3326, lng: 32.5686, address: 'Wandegeya' }, distanceKm: 3.2, durationMin: 12 }, rider.token);
  for (let i = 0; i < 40 && (await api('/trips/active', null, rider.token)).status !== 'accepted'; i++) await sleep(100);
  await api(`/trips/${t.id}/arrived`, {}, driver.token);
  await api(`/trips/${t.id}/start`, { pin: t.pin }, driver.token);
  await api(`/trips/${t.id}/complete`, {}, driver.token);
  const before = (await api('/wallet', null, rider.token)).balance;

  r = await call(`/admin/trips/${t.id}/refund`, { amount: 25000, reason: 'Driver took a long route' }, support.token);
  ok(r.status === 403 || r.status === 400, 'support can’t refund more than UGX 20,000 at once');
  r = await call(`/admin/trips/${t.id}/refund`, { amount: 1000, reason: 'x' }, support.token);
  ok(r.status === 400, 'a refund needs a reason');
  const ref = await api(`/admin/trips/${t.id}/refund`, { amount: 1000, reason: 'Driver took a long route' }, support.token);
  ok(ref.refunded === 1000 && (await api('/wallet', null, rider.token)).balance === before + 1000, 'support refunds part of a trip to the rider’s wallet');
  r = await call(`/admin/trips/${t.id}/refund`, { amount: ref.left + 1, reason: 'Too much money' }, admin.token);
  ok(r.status === 400, 'a trip can’t be refunded for more than was paid');

  const page = await api(`/admin/users/${rider.user.id}`, null, admin.token);
  ok(page.user.name === 'Refund Rider' && page.trips[0].id === t.id && page.trips[0].refunded === 1000 && page.transactions.some((x) => x.type === 'refund'), 'a person’s page shows their trips, refunds and money');

  ok((await call(`/admin/users/${rider.user.id}/adjust`, { amount: 500, reason: 'Goodwill credit' }, support.token)).status === 403, 'support can’t change balances');
  const adj = await api(`/admin/users/${rider.user.id}/adjust`, { amount: -500, reason: 'Duplicate top-up' }, admin.token);
  ok(adj.after === adj.before - 500, 'a super admin can take money from a wallet with a reason');
  r = await call(`/admin/users/${rider.user.id}/adjust`, { amount: -10000000, reason: 'Way too much' }, admin.token);
  ok(r.status === 400, 'a wallet can’t go below zero');
  const dAdj = await api(`/admin/users/${driver.user.id}/adjust`, { account: 'driver', amount: 2000, reason: 'Fuel bonus paid by hand' }, admin.token);
  ok(dAdj.after === dAdj.before + 2000, 'and add to a driver’s balance');

  // Cancel a stuck trip.
  ds.removeAllListeners('trip:offer');
  ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  const t2 = await api('/trips', { service: 'boda', paymentMethod: 'cash', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3326, lng: 32.5686, address: 'Wandegeya' }, distanceKm: 3.2, durationMin: 12 }, rider.token);
  for (let i = 0; i < 40 && (await api('/trips/active', null, rider.token)).status !== 'accepted'; i++) await sleep(100);
  await api(`/trips/${t2.id}/arrived`, {}, driver.token);
  await api(`/trips/${t2.id}/start`, { pin: t2.pin }, driver.token);
  ok((await call(`/admin/trips/${t2.id}/cancel`, { reason: 'Driver phone died' }, support.token)).status === 403, 'support can’t cancel a trip');
  await api(`/admin/trips/${t2.id}/cancel`, { reason: 'Driver phone died mid-trip' }, admin.token);
  const after = await api(`/admin/users/${rider.user.id}`, null, admin.token);
  ok(after.trips.find((x) => x.id === t2.id).status === 'cancelled', 'a super admin can cancel a stuck trip');
  r = await call(`/admin/trips/${t2.id}/cancel`, { reason: 'Again please' }, admin.token);
  ok(r.status === 400, 'a finished trip can’t be cancelled again');
  ds.close();

  // Sign a person out of all phones.
  await api(`/admin/users/${rider.user.id}/signout`, {}, admin.token);
  ok((await call('/me', null, rider.token)).status === 401, 'staff can sign someone out of every phone');

  // Payments and exports.
  const pays = await api('/admin/payments', null, admin.token);
  ok(Array.isArray(pays.payments) && typeof pays.books.riderWallets === 'number' && 'expected' in pays.books, 'payments list with the money totals');
  const csv = await call('/admin/export/trips', null, admin.token);
  ok(csv.status === 200 && /text\/csv/.test(csv.headers.get('content-type')) && csv.text.includes(`\n${t.id},`), 'trips export as a CSV file');
  const tx = await call('/admin/export/transactions', null, admin.token);
  ok(tx.status === 200 && tx.text.includes('Flytte adjustment'), 'transactions export includes adjustments');

  // ---- Turning staff off ----
  const supId = support.user.id;
  r = await call(`/admin/staff/${admin.user.id}`, { active: false }, admin.token);
  ok(r.status === 400, 'a super admin can’t turn themselves off');
  await api(`/admin/staff/${supId}`, { active: false }, admin.token);
  ok((await call('/admin/riders', null, support.token)).status === 401, 'turning staff off signs them out at once');
  r = await call('/auth/login', { phone: sPhone, password: 'a-Long-staff-pass-1', code: fin.backupCodes[1] });
  ok(r.status === 403, 'and they can’t sign in again');
  await api(`/admin/staff/${supId}`, { active: true }, admin.token);

  // ---- New backup codes ----
  r = await call('/me/staff/backup-codes', { code: '12' }, admin.token);
  ok(r.status === 400, 'new backup codes need a current authenticator code');
  const nb = await api('/me/staff/backup-codes', { code: require('./_staff').code() }, admin.token);
  ok(nb.backupCodes.length === 10, 'staff can make 10 new backup codes');
  r = await call('/auth/login', { ...ADMIN, code: nb.backupCodes[0] });
  ok(r.status === 200 && r.body.backupLeft === 9, 'and sign in with one');

  // ---- Audit log ----
  const log = await api('/admin/audit', null, admin.token);
  const has = (a, f = () => true) => log.some((x) => x.action === a && f(x));
  ok(has('Added staff', (x) => x.staff.id === admin.user.id), 'the audit log records who added staff');
  ok(has('Refunded a trip', (x) => x.staff.name === 'Sam Support' && x.target === `trip ${t.id}` && x.detail.amount === 1000), 'and who refunded which trip, for how much');
  ok(has('Adjusted a balance', (x) => x.detail.before !== undefined && x.detail.after !== undefined), 'balance changes keep the before and after');
  ok(has('Cancelled a trip') && has('Downloaded an export') && has('Changed a staff member'), 'cancels, exports and staff changes are logged');
  ok(has('Wrong authenticator code') && has('Signed in with a backup code'), 'sign-ins and wrong codes are logged');
  ok(!JSON.stringify(log).includes('a-Long-staff-pass-1') && !JSON.stringify(log).includes(fin.backupCodes[1]), 'passwords and codes never appear in the log');
  const again = await api('/auth/login', { phone: sPhone, password: 'a-Long-staff-pass-1', code: fin.backupCodes[2] });
  ok((await call('/admin/audit', null, again.token)).status === 403, 'only super admins read the audit log');

  console.log(failed ? `\n${failed} FAILED` : '\nALL STAFF TESTS PASSED');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
