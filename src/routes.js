const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');
const auth = require('./auth');
const rt = require('./realtime');
const ledger = require('./ledger');
const payouts = require('./payouts');
const payments = require('./payments');
const growth = require('./growth');
const dtools = require('./drivers');
const sms = require('./sms');
const night = require('./nightshare');
const wa = require('./whatsapp');
const tg = require('./telegram');
const { getSettings, updateSettings, quote } = require('./pricing');
const surge = require('./surge');
const places = require('./places');
const pass = require('./pass');
const biz = require('./business');
const review = require('./review');
const talk = require('./talk');
const fcm = require('./fcm');
const staff = require('./staff');
const adminhost = require('./adminhost');
const stepup = require('./stepup');
const company = require('./companymoney');
// An invite link: on the admin address when there is one.
const inviteLink = (req, token) => (adminhost.ORIGIN ? `${adminhost.ORIGIN}/#invite=${token}` : `${baseUrl(req)}/admin#invite=${token}`);
const { haversineKm: haversine } = require('./pricing');

const r = express.Router();
// Every admin change (and sensitive read) goes to the audit log once it succeeds (src/staff.js).
r.use((req, res, next) => (req.path.startsWith('/admin/') ? staff.auditTrail(req, res, next) : next()));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
// A number that can be a row in the database: 1 and up, no fractions. Anything else is null (nothing has that id).
const whole = (v) => { const n = Number(v); return v !== '' && typeof v !== 'boolean' && Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null; };
for (const name of ['id', 'uid', 'rid', 'tripId']) {
  r.param(name, (req, res, next, v) => (whole(v) || req.path.startsWith('/me/sessions/') ? next() : bad(res, 'Not found.', 404)));   // session ids are letters
}
const duplicate = (e) => !!e && e.code === '23505';   // the database refused a second row with the same phone, code…
// "1.0.0 (a1b2c3d)": the release plus the deploy it came from, shown at the bottom of Account.
const APP_VERSION = require('../package.json').version + ((process.env.RAILWAY_GIT_COMMIT_SHA || '') ? ` (${process.env.RAILWAY_GIT_COMMIT_SHA.slice(0, 7)})` : '');
// Links we send out (texts, emails, invites). On a live server never built from the request's Host header,
// which the sender controls; only local testing falls back to it.
const baseUrl = (req) => process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : process.env.DATABASE_URL ? 'https://flytte.co' : `${req.protocol}://${req.get('host')}`);

const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
function point(p) {
  if (!p || typeof p !== 'object') return null;
  const lat = Number(p.lat), lng = Number(p.lng);
  // Rough bounding box for East Africa — keeps junk coordinates out.
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -12 || lat > 6 || lng < 28 || lng > 42) return null;
  return { lat, lng, address: clean(p.address, 200) || 'Pinned location' };
}
// Pickup and destination must be real, different places. Up to MAX_STOPS stops in between.
const MAX_STOPS = 2;
function route(body, res) {
  const pickup = point(body.pickup), drop = point(body.drop);
  if (!pickup) { bad(res, 'Set your pickup point first.'); return null; }
  if (!drop) { bad(res, 'Choose where you’re going.'); return null; }
  if (haversine(pickup, drop) < 0.05) { bad(res, 'Your pickup and destination are the same place. Choose a different destination.'); return null; }
  const raw = Array.isArray(body.stops) ? body.stops : [];
  if (raw.length > MAX_STOPS) { bad(res, `You can add up to ${MAX_STOPS} stops.`); return null; }
  const stops = raw.map(point);
  if (stops.some((x) => !x)) { bad(res, 'One of your stops isn’t a valid place. Remove it and add it again.'); return null; }
  const pts = [pickup, ...stops, drop];
  for (let i = 1; i < pts.length; i++) if (haversine(pts[i - 1], pts[i]) < 0.05) { bad(res, 'Two places in a row are the same. Remove the extra stop.'); return null; }
  return { pickup, drop, stops };
}
const sameStops = (a = [], b = []) => a.length === b.length && a.every((x, i) => haversine(x, b[i]) < 0.15);

// Tiny in-memory rate limiter for login / register.
// A local test server allows 20x more, so a full `npm test` run doesn't hit the sign-up limit.
const LIVE = !!process.env.DATABASE_URL || process.env.NODE_ENV === 'production';
const LIMIT_SCALE = LIVE ? 1 : 20;
const hits = new Map();
setInterval(() => { const now = Date.now(); for (const [k, arr] of hits) if (!arr.length || now - arr[arr.length - 1] > 30 * 60e3) hits.delete(k); }, 10 * 60e3).unref();
// `by` keys the count on something other than the IP, e.g. the signed-in user: many phones in
// Uganda share one carrier IP, so per-IP limits on everyday actions would block whole networks.
function limit(max, windowMs, by) {
  return (req, res, next) => {
    const key = (by ? by(req) : req.ip) + req.path;
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    arr.push(now); hits.set(key, arr);
    if (arr.length > max * LIMIT_SCALE) return bad(res, 'Too many attempts. Wait a few minutes.', 429);
    next();
  };
}

// The support line comes from SUPPORT_PHONE or Admin → Pricing, else the company's own number
// (COMPANY_PHONE), so nobody is told to contact us without a way to. The old built-in
// placeholder (+256 700 000000) is not a real line, so it counts as "not set".
function supportPhone(s) {
  const env = String(process.env.SUPPORT_PHONE || '').trim();
  const v = (env && /^\+?[0-9][0-9 ]{7,17}$/.test(env) ? env : String(s.supportPhone || require('./company').showPhone(process.env.COMPANY_PHONE || '') || '')).trim();
  const digits = v.replace(/\D/g, '').replace(/^256/, '').replace(/^0/, '');
  return !v || digits === '700000000' ? null : v;
}

// ---------- Public ----------
// The store apps ask this on launch: the newest copy of their pages (src/appupdate.js).
r.get('/app/web', wrap(async (req, res) => {
  const app = req.query.app === 'driver' ? 'driver' : 'rider';
  res.set('Cache-Control', 'no-cache');
  res.json(require('./appupdate').info(app, baseUrl(req)));
}));

r.get('/config', wrap(async (req, res) => {
  const company = require('./company');
  const s = await getSettings();
  res.json({
    services: Object.entries(s.services).filter(([, v]) => v.enabled).map(([id, v]) => ({ id, name: v.name, icon: v.icon, vehicle: v.vehicle, seats: v.seats, blurb: v.blurb })),
    paymentsLive: payments.enabled() || payments.relworx(),   // real payments (Relworx Mobile Money and/or Flutterwave)
    cardPayments: payments.cards(),              // cards through Relworx (off with RELWORX_CARDS=off)
    paymentsAvailable: payments.available(),     // Mobile Money / card / top-ups can be used (live or local demo)
    paymentsDemo: payments.demo(),
    smsLogin: sms.enabled() || wa.enabled() || tg.enabled(), // sign in with a one-time code instead of a password
    nightShareSms: sms.enabled(),                  // night trips are texted automatically (otherwise one tap on WhatsApp)
    emailReceipts: require('./email').enabled(),   // riders can add an email for trip receipts
    codeChannels: [...(wa.enabled() ? ['whatsapp'] : []), ...(tg.enabled() ? ['telegram'] : []), ...(sms.enabled() ? ['sms'] : [])], // where the code can be sent
    commissionPct: s.commissionPct,
    version: APP_VERSION,
    supportPhone: supportPhone(s),
    companyPhone: company.showPhone(company.details('').phone) || null,   // COMPANY_PHONE, public on /company; the front page's call button for drivers
    apps: require('./apps').config(),          // store apps: oldest allowed version, store links, support email
    minWithdrawal: s.minWithdrawal,
    stopFee: s.stopFee || 0,
    errand: { shopFee: s.errand.shopFee, maxBudget: s.errand.maxBudget },
    pass: { enabled: s.pass.enabled, price: s.pass.price, days: s.pass.days, percent: s.pass.percent, maxDiscount: s.pass.maxDiscount },
    growth: { firstRide: s.growth.firstRide, referral: s.growth.referral, rewards: s.growth.rewards },
    searchSecs: rt.SEARCH_SECS,
    drivers: { freeWaitMin: s.drivers.freeWaitMin, noShowFee: s.drivers.noShowFee, cancelFee: s.drivers.cancelFee, cancelGraceMin: s.drivers.cancelGraceMin, debtBoda: s.drivers.debtBoda, debtCar: s.drivers.debtCar, debtNew: s.drivers.debtNew, newDays: s.drivers.newDays, headingHomePerDay: s.drivers.headingHomePerDay },
  });
}));

// Errors from the app on a phone (public/js/common.js), logged and sent to Sentry when it's set up.
r.post('/client-error', limit(30, 10 * 60e3), wrap(async (req, res) => {
  const h = req.headers.authorization || '';
  const p = h.startsWith('Bearer ') ? auth.verify(h.slice(7)) : null;
  require('./monitor').captureClient(req.body, p && !p.purpose ? { id: p.id } : null);
  res.status(204).end();
}));

r.get('/track/:token', wrap(async (req, res) => {
  const t = await db.one('SELECT id FROM trips WHERE share_token = $1', [req.params.token]);
  if (!t) return bad(res, 'Trip not found', 404);
  res.json(rt.view(await rt.loadTrip(t.id), 'public'));
}));

// ---------- Auth ----------
// End someone's sign-ins: all of them, only one, or all but this phone (keep). Those phones stop working
// at once: no more live trip news, no more lock-screen alerts, and a driver with no phone left goes offline.
async function endSessions(user, { only = null, keep = null } = {}) {
  const pick = only ? 'id = $2' : 'id <> $2', arg = only || keep || '';
  await db.query(`UPDATE sessions SET revoked = TRUE WHERE user_id = $1 AND ${pick}`, [user.id, arg]);
  if (!only) await db.query('UPDATE users SET signed_out_before = NOW() WHERE id = $1', [user.id]);   // older sign-ins without a session id too
  for (const t of ['push_subscriptions', 'native_push_tokens']) await db.query(`DELETE FROM ${t} WHERE user_id = $1 AND ${only ? 'sid = $2' : 'sid IS DISTINCT FROM $2'}`, [user.id, arg]);
  if (user.role === 'driver') {
    rt.markPush(user.id, await dtools.hasPush(user.id));
    if (!(await db.one('SELECT id FROM sessions WHERE user_id = $1 AND NOT revoked LIMIT 1', [user.id]))) rt.forceOffline(user.id);
  }
  rt.dropPhones(user.id, (sid) => (only ? sid === only : !keep || sid !== keep));
}
// The vehicle part of a driver's application, checked. Returns { error } or the details.
async function driverDetails(body, phone) {
  const { vehicleType, plate, vehicleMake, vehicleColor, licenseNo, momoNumber } = body;
  if (!['boda', 'car'].includes(vehicleType)) return { error: 'Choose boda or car.' };
  if (!plateOk(normPlate(plate))) return { error: 'Enter the full number plate, for example UFA 123X.' };
  const s = await getSettings();
  const services = Object.entries(s.services).filter(([, v]) => v.vehicle === vehicleType).map(([id]) => id);
  const cc = auth.ccOf(phone), momo = momoNumber ? auth.normalizePhone(momoNumber, cc) : phone;
  if (!momo) return { error: 'Enter a valid Mobile Money number, or leave it empty to use your phone number.' };
  return {
    vehicleType, services: services.join(','), plate: normPlate(plate),
    vehicleMake: clean(vehicleMake, 60), vehicleColor: clean(vehicleColor, 30),
    licenseNo: clean(licenseNo, 40) || null, momo,
    woman: body.woman === true,   // for riders who ask for a woman driver; the team confirms it against the ID
  };
}
// Builds a user (and driver profile) from a form. Returns { error } or { user }.
async function createAccount(body, role, { approved = false } = {}) {
  const { name, phone, password, email } = body || {};
  const p = auth.normalizePhone(phone);
  if (clean(name, 80).length < 2) return { error: 'Enter the full name.' };
  if (!p) return { error: 'Enter a valid phone number, e.g. 0772 123456.' };
  const pwBad = auth.passwordProblem(password);
  if (pwBad) return { error: pwBad };
  if (email && !auth.validEmail(email)) return { error: 'Enter a valid email address, or leave it empty.' };
  if (await db.one('SELECT id FROM users WHERE phone = $1', [p])) return { error: 'This phone number already has an account.' };

  let driverInfo = null;
  if (role === 'driver') {
    // An applicant gives the permit number with the photo of the permit. The team types it when adding a driver.
    if (approved && !body.licenseNo) return { error: 'Enter the driving permit number.' };
    driverInfo = await driverDetails(body, p);
    if (driverInfo.error) return driverInfo;
  }

  const hash = await bcrypt.hash(String(password), 10);
  const user = await db.tx(async (t) => {
    const u = await t.one('INSERT INTO users(name, phone, email, password_hash, role) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [clean(name, 80), p, email ? String(email).trim().slice(0, 120) : null, hash, role]);
    if (driverInfo) {
      await t.query(`INSERT INTO drivers(user_id, vehicle_type, services, plate, vehicle_make, vehicle_color, license_no, momo_number, status, woman, approved_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, CASE WHEN $9 = 'approved' THEN NOW() END)`,
      [u.id, driverInfo.vehicleType, driverInfo.services, driverInfo.plate, driverInfo.vehicleMake, driverInfo.vehicleColor, driverInfo.licenseNo, driverInfo.momo, approved ? 'approved' : 'pending', driverInfo.woman]);
    }
    return u;
  }).catch((e) => { if (duplicate(e)) return null; throw e; });   // two taps on “Create account” at the same moment
  if (!user) return { error: 'This phone number already has an account.' };
  if (role === 'rider') await require('./business').claimInvites(user.id, user.phone).catch((e) => console.error('invites', e.message));
  return { user };
}

// Riders sign up and ride straight away. Drivers can apply from the driver app,
// but stay 'pending' (can't go online) until the Flytte team checks their
// documents and approves them. The team can also add drivers directly.
r.post('/auth/register', limit(10, 10 * 60e3), wrap(async (req, res) => {
  const role = (req.body || {}).role || 'rider';
  if (!['rider', 'driver'].includes(role)) return bad(res, 'Invalid account type.');
  let referrer = null;
  if (role === 'rider' && req.body.inviteCode) {
    referrer = await growth.userByReferral(req.body.inviteCode);
    if (!referrer) return bad(res, 'That invite code isn’t valid. Check it, or leave it empty.');
  }
  const body = { ...(req.body || {}) };
  // With SMS sign-in on, a new account needs the code check first, and has no password.
  if (sms.configured() || wa.configured() || tg.configured() || body.phoneToken) {
    const p = auth.normalizePhone(body.phone);
    if (!p || !auth.verifyPhone(body.phoneToken, p)) return bad(res, 'Confirm your number with the SMS code first.', 401);
    body.password = crypto.randomBytes(24).toString('base64');
  }
  const out = await createAccount(body, role);
  if (out.error) return bad(res, out.error);
  if (role === 'rider') {
    if (referrer) await db.query('UPDATE users SET referred_by = $1 WHERE id = $2', [referrer.id, out.user.id]);
    out.user.referral_code = await growth.ensureReferralCode(out.user);
  }
  if (role === 'driver') rt.io.to('admin').emit('admin:new_driver', { id: out.user.id, name: out.user.name });
  res.json({ token: auth.issue(req, res, out.user), user: auth.publicUser(out.user) });
}));

// ---------- Driver documents ----------
// Every one of these is needed before the team can approve an application.
const DOC_KINDS = { license: 'Driving permit', national_id: 'National ID', vehicle: 'Vehicle front', vehicle_back: 'Vehicle back', photo: 'Profile photo' };
const OPTIONAL_DOCS = { insurance: 'Insurance sticker' };
const ALL_DOCS = { ...DOC_KINDS, ...OPTIONAL_DOCS };
// Expiry dates (YYYY-MM-DD) for the documents that run out.
function expiryDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  const t = Date.parse(m[0] + 'T00:00:00Z');
  if (!Number.isFinite(t) || +m[1] < 2000 || +m[1] > 2100) return null;
  return m[0];
}
// The required ones a driver hasn't sent. A profile photo waiting for the team's check counts as sent.
async function missingDocs(userId) {
  const { rows } = await db.query(`SELECT kind FROM driver_docs WHERE user_id = $1
    UNION SELECT kind FROM driver_changes WHERE driver_id = $1 AND kind = 'photo' AND status = 'pending'`, [userId]);
  return Object.keys(DOC_KINDS).filter((k) => !rows.some((x) => x.kind === k));
}
// Tells the team once, when the last document of an application arrives.
async function applicationSent(user, before) {
  if (before.length && !(await missingDocs(user.id)).length) rt.io.to('admin').emit('admin:new_driver', { id: user.id, name: user.name, ready: true });
}
// Someone still applying, or asked to fix something, can correct their details. Once approved, changes go
// through the team's check instead.
r.post('/driver/application', auth.requireAuth('driver'), wrap(async (req, res) => {
  const body = req.body || {}, name = clean(body.name, 80);
  if (name.length < 2) return bad(res, 'Enter the full name.');
  const d = await driverDetails(body, req.user.phone);
  if (d.error) return bad(res, d.error);
  const done = await db.tx(async (t) => {
    const row = await t.one(`UPDATE drivers SET vehicle_type = $1, services = $2, plate = $3, vehicle_make = $4, vehicle_color = $5, momo_number = $6, woman = $7
      WHERE user_id = $8 AND status IN ('pending','rejected') AND approved_at IS NULL RETURNING user_id`,
    [d.vehicleType, d.services, d.plate, d.vehicleMake, d.vehicleColor, d.momo, d.woman, req.user.id]);
    if (row) await t.query('UPDATE users SET name = $1 WHERE id = $2', [name, req.user.id]);
    return row;
  });
  if (!done) return bad(res, 'Your application was already checked. Contact the Flytte team to change these details.', 409);
  res.json({ ok: true });
}));
// Turned down with a reason, fixed, and sent to the team again.
r.post('/driver/application/again', auth.requireAuth('driver'), limit(10, 60 * 60e3), wrap(async (req, res) => {
  const gaps = await missingDocs(req.user.id);
  if (gaps.length) return bad(res, 'Upload the missing photos.');
  const d = await db.one("UPDATE drivers SET status = 'pending' WHERE user_id = $1 AND status = 'rejected' AND approved_at IS NULL RETURNING user_id", [req.user.id]);
  if (d) rt.io.to('admin').emit('admin:new_driver', { id: req.user.id, name: req.user.name, ready: true });
  res.json({ ok: true });
}));
r.post('/driver/documents/expiry', auth.requireAuth('driver'), wrap(async (req, res) => {
  const { kind } = req.body || {};
  if (!dtools.EXPIRING_KINDS.includes(kind)) return bad(res, 'That document has no expiry date.');
  const exp = expiryDate((req.body || {}).expiresOn);
  if (!exp) return bad(res, 'Choose the expiry date.');
  const row = await db.one('UPDATE driver_docs SET expires_on = $1 WHERE user_id = $2 AND kind = $3 RETURNING kind', [exp, req.user.id, kind]);
  if (!row) return bad(res, 'Upload the document first.');
  res.json({ ok: true });
}));
r.post('/driver/documents', auth.requireAuth('driver'), wrap(async (req, res) => {
  const { kind, image } = req.body || {};
  if (!ALL_DOCS[kind]) return bad(res, 'Unknown document.');
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(image || ''));
  if (!m) return bad(res, 'Upload a photo (JPG or PNG).');
  if (m[2].length > 2.8e6) return bad(res, 'That photo is too large. Try again.');
  const dv = await db.one('SELECT status, license_no, approved_at FROM drivers WHERE user_id = $1', [req.user.id]);
  const applying = !!dv && (dv.status === 'pending' || (dv.status === 'rejected' && !dv.approved_at)), before = applying ? await missingDocs(req.user.id) : [];
  if (kind === 'photo') {
    // Every profile photo, at sign-up too, is checked by the team against the ID before riders see it.
    // A driver who already has an approved photo keeps it until the new one is approved.
    await db.query("UPDATE driver_changes SET status = 'replaced', decided_at = NOW() WHERE driver_id = $1 AND kind = 'photo' AND status = 'pending'", [req.user.id]);
    await db.query("INSERT INTO driver_changes(driver_id, kind, data) VALUES ($1,'photo',$2)", [req.user.id, JSON.stringify({ mime: m[1], data: m[2] })]);
    rt.io.to('admin').emit('admin:change', { id: req.user.id, name: req.user.name, kind: 'photo' });
    await applicationSent(req.user, before);
    return res.json({ ok: true, pending: true });
  }
  if (dv && dv.status === 'approved' && (kind === 'vehicle' || (kind === 'vehicle_back' && await db.one("SELECT 1 AS x FROM driver_docs WHERE user_id = $1 AND kind = 'vehicle_back'", [req.user.id])))) return bad(res, 'To change your vehicle photo, use “Change vehicle or number plate” on your profile. The Flytte team checks it first.');
  const exp = dtools.EXPIRING_KINDS.includes(kind) ? expiryDate((req.body || {}).expiresOn) : null;
  if (kind === 'license' && applying) {
    const no = clean((req.body || {}).licenseNo, 40);
    if (!no && !dv.license_no) return bad(res, 'Enter the driving permit number.');
    if (exp && Date.parse(exp) < Date.now() - 864e5) return bad(res, 'This permit has expired. Upload a valid one.');
    if (no) await db.query('UPDATE drivers SET license_no = $1 WHERE user_id = $2', [no, req.user.id]);
  }
  await db.query(`INSERT INTO driver_docs(user_id, kind, mime, data, expires_on) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (user_id, kind) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, created_at = NOW(), expires_on = COALESCE(EXCLUDED.expires_on, driver_docs.expires_on)`, [req.user.id, kind, m[1], m[2], exp]);
  await applicationSent(req.user, before);
  res.json({ ok: true });
}));
r.get('/driver/documents', auth.requireAuth('driver'), wrap(async (req, res) => {
  const { rows } = await db.query('SELECT kind, created_at, expires_on FROM driver_docs WHERE user_id = $1', [req.user.id]);
  // A photo waiting for the team's check counts as uploaded, so sign-up can continue.
  if (!rows.some((x) => x.kind === 'photo')) {
    const pend = await db.one("SELECT created_at FROM driver_changes WHERE driver_id = $1 AND kind = 'photo' AND status = 'pending' ORDER BY id DESC LIMIT 1", [req.user.id]);
    if (pend) rows.push({ kind: 'photo', created_at: pend.created_at });
  }
  const day = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
  res.json({ kinds: DOC_KINDS, optional: OPTIONAL_DOCS, expiring: dtools.EXPIRING_KINDS,
    uploaded: Object.fromEntries(rows.map((x) => [x.kind, x.created_at])),
    expires: Object.fromEntries(rows.filter((x) => x.expires_on).map((x) => [x.kind, day(x.expires_on)])) });
}));
// Driver profile photos are shown to riders on the trip screen.
// Only approved drivers' photos are public; applicants' photos stay private.
r.get('/drivers/:id/photo', wrap(async (req, res) => {
  const d = await db.one(`SELECT dd.mime, dd.data FROM driver_docs dd JOIN drivers dr ON dr.user_id = dd.user_id
    WHERE dd.user_id = $1 AND dd.kind = 'photo' AND dr.status = 'approved'`, [Number(req.params.id)]);
  if (!d) return res.status(404).end();
  res.setHeader('Content-Type', d.mime);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.end(Buffer.from(d.data, 'base64'));
}));

r.get('/driver/photo', auth.requireAuth('driver'), wrap(async (req, res) => {
  const d = await db.one("SELECT mime, data FROM driver_docs WHERE user_id = $1 AND kind = 'photo'", [req.user.id]);
  if (d) return res.json({ url: `data:${d.mime};base64,${d.data}`, approved: true });
  // Before the first photo is approved, drivers see the one they sent.
  const p = await db.one("SELECT data FROM driver_changes WHERE driver_id = $1 AND kind = 'photo' AND status = 'pending' ORDER BY id DESC LIMIT 1", [req.user.id]);
  if (!p) return res.json({ url: null });
  const x = JSON.parse(p.data);
  res.json({ url: `data:${x.mime};base64,${x.data}`, approved: false });
}));

// Photo and vehicle changes waiting for the team, or decided in the last two weeks.
r.get('/driver/changes', auth.requireAuth('driver'), wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT id, kind, data, status, note, created_at, decided_at FROM driver_changes
    WHERE driver_id = $1 AND (status = 'pending' OR (status IN ('approved','rejected') AND decided_at > NOW() - INTERVAL '14 days'))
    ORDER BY id DESC`, [req.user.id]);
  const out = {};
  for (const r0 of rows) {
    if (out[r0.kind]) continue; // newest per kind
    const d = JSON.parse(r0.data);
    out[r0.kind] = { id: r0.id, status: r0.status, note: r0.note, at: r0.created_at, decidedAt: r0.decided_at,
      ...(r0.kind === 'photo' ? { url: r0.status === 'pending' ? `data:${d.mime};base64,${d.data}` : undefined } : { plate: d.plate, vehicleMake: d.make, vehicleColor: d.color }) };
  }
  res.json(out);
}));

// Plate (and make/colour) changes go to the team with a live photo of the vehicle showing the plate.
// "ufa123x", "UFA-123X" and "UFA 123 X" are all UFA 123X.
function normPlate(v) { const s = clean(v, 14).toUpperCase().replace(/-/g, ' ').replace(/\s+/g, ' ').trim(), m = /^([A-Z]{2,3})(\d{3})([A-Z]{1,2})$/.exec(s.replace(/ /g, '')); return m ? `${m[1]} ${m[2]}${m[3]}` : s.slice(0, 12); }
// A whole plate has at least two letters and three numbers (UFA 123X, UA 123AB). Same rule in public/js/common.js.
function plateOk(p) { return /^[A-Z0-9 ]{5,12}$/.test(p) && p.replace(/[^A-Z]/g, '').length >= 2 && p.replace(/[^0-9]/g, '').length >= 3; }
// Other drivers with the same plate, for the team to check: { driverId: [{ name, status }] }.
// plates: what each driver is asking to change to, instead of the plate they have now.
async function samePlate(ids, plates) {
  if (!ids.length) return {};
  const { rows } = await db.query(`SELECT a.id, u.name, o.status FROM (SELECT d.user_id AS id, COALESCE(w.plate, d.plate) AS plate FROM UNNEST($1::int[], $2::text[]) AS w(id, plate) JOIN drivers d ON d.user_id = w.id) a
    JOIN drivers o ON o.user_id <> a.id AND REPLACE(o.plate, ' ', '') = REPLACE(a.plate, ' ', '') AND o.status NOT IN ('rejected','deleted')
    JOIN users u ON u.id = o.user_id AND u.deleted_at IS NULL ORDER BY u.id`, [ids, plates || ids.map(() => null)]);
  const out = {}; for (const x of rows) (out[x.id] = out[x.id] || []).push({ name: x.name, status: x.status });
  return out;
}
r.post('/driver/vehicle-change', auth.requireAuth('driver'), wrap(async (req, res) => {
  const b = req.body || {};
  const plate = normPlate(b.plate);
  if (!plateOk(plate)) return bad(res, 'Enter the number plate exactly as it is on the vehicle, e.g. UFB 123X.');
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.photo || ''));
  if (!m) return bad(res, 'Take a photo of the vehicle with the number plate showing.');
  if (m[2].length > 2.8e6) return bad(res, 'That photo is too large. Try again.');
  const cur = await db.one('SELECT plate, vehicle_make, vehicle_color FROM drivers WHERE user_id = $1', [req.user.id]);
  const make = clean(b.vehicleMake, 40) || cur.vehicle_make || '', color = clean(b.vehicleColor, 20) || cur.vehicle_color || '';
  if (plate === cur.plate && make === (cur.vehicle_make || '') && color === (cur.vehicle_color || '')) return bad(res, 'Nothing has changed.');
  await db.query("UPDATE driver_changes SET status = 'replaced', decided_at = NOW() WHERE driver_id = $1 AND kind = 'vehicle' AND status = 'pending'", [req.user.id]);
  const row = await db.one("INSERT INTO driver_changes(driver_id, kind, data) VALUES ($1,'vehicle',$2) RETURNING id",
    [req.user.id, JSON.stringify({ plate, make, color, mime: m[1], photo: m[2] })]);
  rt.io.to('admin').emit('admin:change', { id: req.user.id, name: req.user.name, kind: 'vehicle' });
  res.json({ ok: true, id: row.id });
}));

r.post('/me/password', auth.requireAuth(), wrap(async (req, res) => {
  const { current, next } = req.body || {};
  if (!(await bcrypt.compare(String(current || ''), req.user.password_hash))) return bad(res, 'Your current password is wrong.');
  const pwBad = auth.passwordProblem(next);
  if (pwBad) return bad(res, 'New p' + pwBad.slice(1));
  await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(String(next), 10), req.user.id]);
  if (req.sid) await endSessions(req.user, { keep: req.sid });   // whoever knew the old password is signed out
  res.json({ ok: true });
}));

// Phone-first sign in: tells the app whether to ask for a password or show sign-up.
// Only says whether the number is registered and as what; never a name or anything else.
r.post('/auth/check', limit(30, 10 * 60e3), wrap(async (req, res) => {
  const p = auth.normalizePhone((req.body || {}).phone);
  if (!p) return bad(res, 'Enter a valid mobile number, e.g. 0772 123456.');
  const u = await db.one('SELECT role FROM users WHERE phone = $1', [p]);
  res.json({ phone: p, exists: !!u, role: u ? u.role : null });
}));

// ---------- Email for receipts (verified with a 6-digit code) ----------
const mailer = require('./email');
r.post('/me/email', auth.requireAuth('rider'), limit(10, 10 * 60e3), wrap(async (req, res) => {
  if (!mailer.enabled()) return bad(res, 'Email isn’t available yet.', 503);
  const addr = String((req.body || {}).email || '').trim().toLowerCase().slice(0, 120);
  if (!auth.validEmail(addr)) return bad(res, 'Enter a valid email address.');
  if (req.user.email_verified && req.user.email === addr) return res.json({ ok: true, already: true });
  const now = Date.now();
  const row = await db.one('SELECT * FROM email_codes WHERE user_id = $1', [req.user.id]);
  if (row && now - Number(row.sent_at) < OTP_RESEND) return bad(res, `Wait ${Math.ceil((OTP_RESEND - (now - Number(row.sent_at))) / 1000)} seconds before asking for another code.`, 429);
  const sameHour = row && now - Number(row.hour_start) < 3600e3;
  if (sameHour && row.sends_hour >= OTP_PER_HOUR) return bad(res, 'Too many codes. Try again in an hour.', 429);
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  await db.query(`INSERT INTO email_codes(user_id, email, code_hash, expires_at, attempts, sent_at, hour_start, sends_hour) VALUES ($1,$2,$3,$4,0,$5,$6,$7)
    ON CONFLICT (user_id) DO UPDATE SET email = $2, code_hash = $3, expires_at = $4, attempts = 0, sent_at = $5, hour_start = $6, sends_hour = $7`,
  [req.user.id, addr, auth.hashCode('email:' + addr, code), now + 15 * 60e3, now, sameHour ? Number(row.hour_start) : now, sameHour ? row.sends_hour + 1 : 1]);
  const first = String(req.user.name || '').trim().split(/\s+/)[0] || 'there';
  try {
    await mailer.send({ to: addr, tag: 'verify', subject: `${code} is your Flytte email code`,
      text: `Hi ${first},\n\nYour Flytte code is ${code}. Enter it in the app to confirm your email. It expires in 15 minutes.\n\nIf you didn’t ask for this, you can ignore this email.`,
      html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:440px;margin:0 auto;padding:28px 20px;color:#141414"><div style="background:#073B42;border-radius:14px;padding:18px 20px;margin-bottom:22px">${require('./receipts').logo()}</div><p style="font-size:15px;margin:0 0 14px">Hi ${first.replace(/[<>&"]/g, '')}, enter this code in the app to confirm your email:</p><p style="font-size:34px;font-weight:800;letter-spacing:.18em;margin:0 0 14px">${code}</p><p style="font-size:13px;color:#6b6b70;margin:0">It expires in 15 minutes. If you didn’t ask for this, you can ignore this email.</p></div>` });
  } catch (e) {
    await db.query('DELETE FROM email_codes WHERE user_id = $1', [req.user.id]);
    return bad(res, 'We couldn’t send the email. Check the address and try again.', 502);
  }
  res.json({ ok: true, email: addr, resendIn: OTP_RESEND / 1000, ...(mailer.demo() ? { demoCode: code } : {}) });
}));
r.post('/me/email/verify', auth.requireAuth('rider'), limit(20, 10 * 60e3), wrap(async (req, res) => {
  const code = String((req.body || {}).code || '').replace(/\D/g, '');
  if (code.length !== 6) return bad(res, 'Enter the 6-digit code.');
  // Counted before it's checked, so many guesses at the same moment still get only five tries.
  const row = await db.one('UPDATE email_codes SET attempts = attempts + 1 WHERE user_id = $1 AND attempts < $2 AND expires_at >= $3 RETURNING *', [req.user.id, OTP_TRIES, Date.now()]);
  if (!row) {
    const x = await db.one('SELECT attempts, expires_at FROM email_codes WHERE user_id = $1', [req.user.id]);
    return bad(res, x && x.attempts >= OTP_TRIES && Date.now() <= Number(x.expires_at) ? 'Too many wrong tries. Ask for a new code.' : 'That code has expired. Ask for a new one.');
  }
  const a = Buffer.from(auth.hashCode('email:' + row.email, code)), b = Buffer.from(row.code_hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return bad(res, row.attempts >= OTP_TRIES ? 'Too many wrong tries. Ask for a new code.' : 'That code isn’t right. Check the email and try again.');
  }
  const used = await db.one('DELETE FROM email_codes WHERE user_id = $1 AND expires_at = $2 RETURNING user_id', [req.user.id, row.expires_at]);
  if (!used) return bad(res, 'That code has expired. Ask for a new one.');
  const u = await db.one('UPDATE users SET email = $1, email_verified = TRUE, email_receipts = TRUE WHERE id = $2 RETURNING *', [row.email, req.user.id]);
  res.json({ ok: true, user: auth.publicUser(u) });
}));
// Local testing only (demo email, never on a live server): read the outbox and send due receipts now.
r.get('/dev/emails', wrap(async (req, res) => {
  if (!mailer.demo()) return bad(res, 'Not found.', 404);
  if (req.query.run) await require('./receipts').sendDue({ delaySec: 0 });
  res.json(mailer._outbox.slice(-20).map((m) => ({ to: m.to, subject: m.subject, tag: m.tag, text: m.text, html: m.html })));
}));
r.post('/me/email/settings', auth.requireAuth('rider'), wrap(async (req, res) => {
  const b = req.body || {};
  let u;
  if (b.remove) u = await db.one('UPDATE users SET email = NULL, email_verified = FALSE WHERE id = $1 RETURNING *', [req.user.id]);
  else u = await db.one('UPDATE users SET email_receipts = $1 WHERE id = $2 RETURNING *', [b.receipts !== false, req.user.id]);
  res.json({ ok: true, user: auth.publicUser(u) });
}));

// ---------- Wallet lock (fingerprint / face) ----------
const walletlock = require('./walletlock');
const wl = (fn) => wrap(async (req, res) => { try { res.json(await fn(req, res)); } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) }); throw e; } });
r.get('/wallet/lock', auth.requireAuth('rider'), wl((req) => walletlock.status(req.user.id)));
r.post('/wallet/lock/options', auth.requireAuth('rider'), limit(20, 10 * 60e3), wl(async (req) => {
  // Adding a phone to a lock that's already on needs proof first (fingerprint on another phone, or a code).
  if (walletlock.needsPass(req.user, (req.body || {}).pass)) throw Object.assign(new Error('Confirm it’s you first.'), { status: 403 });
  return walletlock.registrationOptions(req);
}));
r.post('/wallet/lock/register', auth.requireAuth('rider'), limit(20, 10 * 60e3), wl((req) => walletlock.register(req)));
r.post('/wallet/unlock/options', auth.requireAuth('rider'), limit(30, 10 * 60e3), wl((req) => walletlock.authOptions(req)));
r.post('/wallet/unlock', auth.requireAuth('rider'), limit(30, 10 * 60e3), wl((req) => walletlock.authenticate(req)));
// Store apps: the phone's biometric secure storage instead of passkeys (src/walletlock.js).
r.post('/wallet/lock/device', auth.requireAuth('rider'), limit(20, 10 * 60e3), wl(async (req) => {
  if (walletlock.needsPass(req.user, (req.body || {}).pass)) throw Object.assign(new Error('Confirm it’s you first.'), { status: 403 });
  return walletlock.registerDevice(req);
}));
r.post('/wallet/unlock/device', auth.requireAuth('rider'), limit(30, 10 * 60e3), wl((req) => walletlock.unlockDevice(req)));
// Wallet PIN: pay with it, create it, change it, reset it (src/walletlock.js).
r.post('/wallet/unlock/pin', auth.requireAuth('rider'), limit(30, 10 * 60e3, (req) => 'user:' + req.user.id), wl((req) => walletlock.unlockPin(req.user, (req.body || {}).pin)));
r.post('/wallet/pin', auth.requireAuth('rider'), limit(15, 10 * 60e3, (req) => 'user:' + req.user.id), wl(async (req) => {
  const b = req.body || {};
  let codeOk = false;
  if (b.code != null && b.code !== '') {
    const code = String(b.code).replace(/\D/g, '');
    if (code.length !== 6) throw Object.assign(new Error('Enter the 6-digit code.'), { status: 400 });
    const wrong = await checkCode(req.user.phone, code);
    if (wrong) throw Object.assign(new Error(wrong), { status: 400 });
    codeOk = true;
  }
  const out = await walletlock.setPin(req.user, { pin: b.pin, pass: b.pass, codeOk });
  if (out.changed) dtools.push(req.user.id, { app: 'rider', type: 'security', tag: 'wallet-pin', title: 'Your Wallet PIN was changed', body: 'If this wasn’t you, contact Flytte support straight away.' }, { ttl: 86400, urgency: 'high' }).catch(() => {});
  return { ok: true, pass: out.pass };
}));
r.post('/wallet/lock/off', auth.requireAuth('rider'), wl(async (req) => {
  if (walletlock.needsPass(req.user, (req.body || {}).pass)) throw Object.assign(new Error('Confirm it’s you first.'), { status: 403 });
  await walletlock.turnOff(req.user.id);
  return { ok: true };
}));
// The paying request had no valid wallet pass: the app asks for the PIN or fingerprint (or, when
// there's no PIN yet, to create one) and sends the request again.
const walletLocked = (res, user) => res.status(403).json(user && !user.wallet_pin_hash
  ? { error: 'Create your Wallet PIN to pay from your wallet.', code: 'WALLET_SETUP' }
  : { error: 'Confirm it’s you to pay from your wallet.', code: 'WALLET_LOCK' });

// ---------- Sign in with an SMS code ----------
const OTP_TTL = 5 * 60e3, OTP_RESEND = 30e3, OTP_PER_HOUR = 5, OTP_TRIES = 5;
// Spend cap: at most this many different numbers get a code in 24 hours (OTP_DAILY_MAX, default 1,000).
// Stops someone sending codes to thousands of numbers to run up the SMS bill. Passwords still work.
const OTP_DAILY_MAX = Math.max(1, Number(process.env.OTP_DAILY_MAX) || 1000);
let otpCapWarned = 0;
r.post('/auth/otp/send', limit(10, 10 * 60e3), wrap(async (req, res) => {
  const CH = { sms: [sms, 'SMS'], whatsapp: [wa, 'WhatsApp'], telegram: [tg, 'Telegram'] };
  const channel = ['whatsapp', 'telegram'].includes((req.body || {}).channel) ? req.body.channel : 'sms';
  // App Store / Google Play review accounts sign in with a fixed code; no message is sent (src/review.js).
  const rp = auth.normalizePhone((req.body || {}).phone);
  if (review.isReviewPhone(rp)) {
    await review.storeCode(rp);
    const ru = await db.one('SELECT role FROM users WHERE phone = $1', [rp]);
    return res.json({ ok: true, exists: !!ru, role: ru ? ru.role : null, channel, resendIn: OTP_RESEND / 1000 });
  }
  if (!CH[channel][0].enabled()) return bad(res, `${CH[channel][1]} codes aren’t available yet. Choose another way.`, 503);
  const p = auth.normalizePhone((req.body || {}).phone);
  if (!p) return bad(res, 'Enter a valid mobile number, e.g. 0772 123456.');
  if (await db.one("SELECT id FROM users WHERE phone = $1 AND role = 'admin'", [p])) return bad(res, 'Staff sign in with their password and authenticator code.', 403);
  const now = Date.now();
  const row = await db.one('SELECT * FROM otp_codes WHERE phone = $1', [p]);
  if (row && now - Number(row.sent_at) < OTP_RESEND) return bad(res, `Wait ${Math.ceil((OTP_RESEND - (now - Number(row.sent_at))) / 1000)} seconds before asking for another code.`, 429);
  const sameHour = row && now - Number(row.hour_start) < 3600e3;
  if (sameHour && row.sends_hour >= OTP_PER_HOUR) return bad(res, 'Too many codes for this number. Try again in an hour.', 429);
  if (!row || now - Number(row.sent_at) > 86400e3) {
    const day = await db.one('SELECT COUNT(*)::int AS n FROM otp_codes WHERE sent_at > $1', [now - 86400e3]);
    if (day && day.n >= OTP_DAILY_MAX) {
      if (now - otpCapWarned > 3600e3) { otpCapWarned = now; console.error(`⚠️ Sign-in code cap reached: ${day.n} numbers in 24 hours (OTP_DAILY_MAX=${OTP_DAILY_MAX}).`); try { require('./monitor').captureServer(new Error('Sign-in code daily cap reached')); } catch {} }
      return bad(res, 'Sign-in codes are paused for a while. Sign in with your password, or try again later.', 503);
    }
  }
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  await db.query(`INSERT INTO otp_codes(phone, code_hash, expires_at, attempts, sent_at, hour_start, sends_hour) VALUES ($1,$2,$3,0,$4,$5,$6)
    ON CONFLICT (phone) DO UPDATE SET code_hash = $2, expires_at = $3, attempts = 0, sent_at = $4, hour_start = $5, sends_hour = $6`,
    [p, auth.hashCode(p, code), now + OTP_TTL, now, sameHour ? Number(row.hour_start) : now, sameHour ? row.sends_hour + 1 : 1]);
  // Plain text only: networks often hold SMS that contain a web address.
  try {
    if (channel === 'whatsapp') await wa.sendCode(p, code);
    else if (channel === 'telegram') await tg.sendCode(p, code, OTP_TTL / 1000);
    else await sms.send(p, `${code} is your Flytte code. It expires in 5 minutes. Never share it with anyone.`);
  } catch (e) {
    await db.query('DELETE FROM otp_codes WHERE phone = $1', [p]);
    return bad(res, channel === 'whatsapp' ? 'We couldn’t send it on WhatsApp. Check the number has WhatsApp, or choose SMS.'
      : channel === 'telegram' ? (e.noTelegram ? 'This number isn’t on Telegram. Choose SMS or WhatsApp.' : 'We couldn’t send it on Telegram. Try again, or choose SMS.')
      : 'We couldn’t send the SMS. Check the number and try again.', 502);
  }
  const u = await db.one('SELECT role FROM users WHERE phone = $1', [p]);
  res.json({ ok: true, exists: !!u, role: u ? u.role : null, channel, resendIn: OTP_RESEND / 1000, ...(CH[channel][0].demo() ? { demoCode: code } : {}) });
}));
// Checks a one-time code for a phone. Returns an error message, or null when it's right (and uses it up).
async function checkCode(p, code) {
  // Counted before it's checked, so many guesses at the same moment still get only five tries.
  const row = await db.one('UPDATE otp_codes SET attempts = attempts + 1 WHERE phone = $1 AND attempts < $2 AND expires_at >= $3 RETURNING *', [p, OTP_TRIES, Date.now()]);
  if (!row) {
    const x = await db.one('SELECT attempts, expires_at FROM otp_codes WHERE phone = $1', [p]);
    return x && x.attempts >= OTP_TRIES && Date.now() <= Number(x.expires_at) ? 'Too many wrong tries. Ask for a new code.' : 'That code has expired. Ask for a new one.';
  }
  const a = Buffer.from(auth.hashCode(p, code)), b = Buffer.from(row.code_hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return row.attempts >= OTP_TRIES ? 'Too many wrong tries. Ask for a new code.' : 'That code isn’t right. Check the message and try again.';
  }
  // Keep the row (with an expired code) so the resend limits still count. One step, so two requests
  // sent at the same moment can't both use the same code.
  const used = await db.one('UPDATE otp_codes SET expires_at = 0 WHERE phone = $1 AND expires_at = $2 RETURNING phone', [p, row.expires_at]);
  return used ? null : 'That code has expired. Ask for a new one.';
}
r.post('/auth/otp/verify', limit(20, 10 * 60e3), wrap(async (req, res) => {
  const p = auth.normalizePhone((req.body || {}).phone);
  const code = String((req.body || {}).code || '').replace(/\D/g, '');
  if (!p) return bad(res, 'Enter a valid mobile number.');
  if (code.length !== 6) return bad(res, 'Enter the 6-digit code.');
  const wrong = await checkCode(p, code);
  if (wrong) return bad(res, wrong);
  const u = await db.one('SELECT * FROM users WHERE phone = $1', [p]);
  if (u) {
    if (u.blocked) return bad(res, 'This account is suspended. Contact support.', 403);
    // Staff never sign in with an SMS code: a stolen SIM card must not open the admin console.
    if (auth.isStaff(u)) return bad(res, 'Staff sign in with their password and authenticator code.', 403);
    return res.json({ token: auth.issue(req, res, u), user: auth.publicUser(u) });
  }
  res.json({ verified: true, phoneToken: auth.signPhone(p) });
}));

// Wrong passwords per number (any network): after 10 in 15 minutes, password sign-in for that
// number waits, so a password can't be guessed from many phones. A sign-in code still works.
const loginFails = new Map();
setInterval(() => { const now = Date.now(); for (const [k, v] of loginFails) if (now - v.first > 15 * 60e3) loginFails.delete(k); }, 5 * 60e3).unref();
r.post('/auth/login', limit(15, 10 * 60e3), wrap(async (req, res) => {
  const { phone, password } = req.body || {};
  const p = auth.normalizePhone(phone);
  const f = p && loginFails.get(p);
  if (f && Date.now() - f.first < 15 * 60e3 && f.n >= 10 * LIMIT_SCALE) return bad(res, 'Too many wrong passwords for this number. Wait 15 minutes, or sign in with a code.', 429);
  // Counted before it's checked (and taken back when it's right), so guesses sent at the same moment all count.
  if (p) { const x = f && Date.now() - f.first < 15 * 60e3 ? f : { first: Date.now(), n: 0 }; x.n++; loginFails.set(p, x); }
  const u = p && await db.one('SELECT * FROM users WHERE phone = $1', [p]);
  if (!u || !(await bcrypt.compare(String(password || ''), u.password_hash))) {
    if (u && auth.isStaff(u)) staff.audit({ user: u, action: 'Wrong password', ip: req.ip });
    return bad(res, 'Wrong phone number or password.', 401);
  }
  if (u.blocked) { loginFails.delete(p); return bad(res, 'This account is suspended. Contact support.', 403); }
  // The admin address is for staff only: riders and drivers sign in to their apps.
  if (adminhost.onAdmin(req) && !auth.isStaff(u)) { loginFails.delete(p); return bad(res, 'This address is for Flytte staff. Riders and drivers use the Flytte apps.', 403); }
  // Staff also need the 6-digit code from their authenticator app (or a backup code).
  if (auth.isStaff(u)) {
    if (!adminhost.staffAllowed(req)) { loginFails.delete(p); return bad(res, `Staff sign in at ${adminhost.ORIGIN}`, 403); }
    if (!u.totp_on) {
      loginFails.delete(p);
      staff.audit({ user: u, action: 'Signed in with password, setting up authenticator', ip: req.ip });
      return res.json({ setup: true, ticket: staffTicket(u, 'staff_setup') });
    }
    const code = String((req.body || {}).code || '').trim();
    if (!code) { const x = loginFails.get(p); if (x && x.n > 0) x.n--; return res.json({ needCode: true }); }
    const how = await staff.checkCode(u, code);
    if (!how) {
      staff.audit({ user: u, action: 'Wrong authenticator code', ip: req.ip });
      return bad(res, 'That code didn’t work. Use the newest 6-digit code from your authenticator app, or a backup code.', 401);
    }
    loginFails.delete(p);
    staff.audit({ user: u, action: how === 'backup' ? 'Signed in with a backup code' : 'Signed in', ip: req.ip });
    const fresh = await db.one('SELECT * FROM users WHERE id = $1', [u.id]);
    return res.json({ token: await auth.issueStaff(req, res, u), user: staffUser(fresh), backupLeft: staff.backupLeft(fresh) });
  }
  loginFails.delete(p);
  res.json({ token: auth.issue(req, res, u), user: auth.publicUser(u) });
}));

// ---------- Staff sign-in: authenticator setup and invites ----------
// A ticket proves the password step (or an invite) was done in the last 10 minutes.
const jwtLib = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
function staffTicket(u, purpose) { return jwtLib.sign({ id: u.id, purpose }, JWT_SECRET, { expiresIn: '10m' }); }
async function fromTicket(ticket, purpose) {
  try { const p = auth.verifyPurpose(ticket, purpose); if (!p) return null; const u = await db.one('SELECT * FROM users WHERE id = $1', [p.id]); return u && auth.isStaff(u) && !u.blocked ? u : null; } catch { return null; }
}
function staffUser(u) { return { ...auth.publicUser(u), staffRole: staff.roleOf(u), roleName: staff.ROLES[staff.roleOf(u)], perms: staff.permsOf(u) }; }

r.post('/auth/staff/setup/start', limit(20, 10 * 60e3), wrap(async (req, res) => {
  const u = await fromTicket((req.body || {}).ticket, 'staff_setup');
  if (!u) return bad(res, 'This step timed out. Sign in again.', 401);
  if (u.totp_on) return bad(res, 'Your authenticator is already set up. Sign in with its code.', 409);
  res.json(await staff.startSetup(u));
}));
r.post('/auth/staff/setup/finish', limit(20, 10 * 60e3), wrap(async (req, res) => {
  const u = await fromTicket((req.body || {}).ticket, 'staff_setup');
  if (!u) return bad(res, 'This step timed out. Sign in again.', 401);
  if (u.totp_on) return bad(res, 'Your authenticator is already set up. Sign in with its code.', 409);
  const codes = await staff.finishSetup(u, (req.body || {}).code);
  if (!codes) return bad(res, 'That code didn’t match. Check the time on your phone is set automatically, and enter the newest code.');
  staff.audit({ user: u, action: 'Set up authenticator and signed in', ip: req.ip });
  const fresh = await db.one('SELECT * FROM users WHERE id = $1', [u.id]);
  res.json({ backupCodes: codes, token: await auth.issueStaff(req, res, fresh), user: staffUser(fresh) });
}));
// New backup codes (the old ones stop working). Needs a current code from the authenticator app.
r.post('/me/staff/backup-codes', auth.requireAuth('admin'), limit(10, 10 * 60e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const code = String((req.body || {}).code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code) || (await staff.checkCode(req.user, code)) !== 'totp') return bad(res, 'Enter the current 6-digit code from your authenticator app.');
  const b = staff.newBackupCodes();
  await db.query('UPDATE users SET backup_codes = $1 WHERE id = $2', [b.stored, req.user.id]);
  staff.audit({ user: req.user, action: 'Made new backup codes', ip: req.ip });
  res.json({ backupCodes: b.codes });
}));
// An invite link: who it's for (name and role only).
r.post('/auth/staff/invite', limit(30, 10 * 60e3), wrap(async (req, res) => {
  const inv = await staff.findInvite((req.body || {}).token);
  if (!inv || inv.blocked) return bad(res, 'This invite link has expired or was already used. Ask your super admin for a new one.', 404);
  res.json({ name: inv.name, phone: inv.phone, role: staff.ROLES[inv.staff_role] || 'Staff' });
}));
// Accept an invite: choose a password, then set up the authenticator.
r.post('/auth/staff/invite/accept', limit(15, 10 * 60e3), wrap(async (req, res) => {
  const { token, password } = req.body || {};
  const pw = String(password || '');
  if (pw.length < 10) return bad(res, 'Use at least 10 characters for a staff password.');
  if (auth.passwordProblem(pw, 10)) return bad(res, auth.passwordProblem(pw, 10));
  if (/^(.)\1+$/.test(pw) || /^(0123456789|1234567890|password)/i.test(pw)) return bad(res, 'Choose a harder password.');
  const inv = await staff.findInvite(token);
  if (!inv || inv.blocked) return bad(res, 'This invite link has expired or was already used. Ask your super admin for a new one.', 404);
  const used = await db.one('UPDATE staff_invites SET used_at = NOW() WHERE token_hash = $1 AND used_at IS NULL RETURNING user_id', [inv.token_hash]);
  if (!used) return bad(res, 'This invite link was already used.', 409);
  await db.query('UPDATE users SET password_hash = $1, totp_on = FALSE, totp_secret = NULL, backup_codes = NULL WHERE id = $2', [await bcrypt.hash(pw, 10), inv.user_id]);
  await db.query('UPDATE sessions SET revoked = TRUE WHERE user_id = $1', [inv.user_id]);
  const u = await db.one('SELECT * FROM users WHERE id = $1', [inv.user_id]);
  staff.audit({ user: u, action: 'Accepted invite and chose a password', ip: req.ip });
  res.json({ ticket: staffTicket(u, 'staff_setup') });
}));

// Sign back in from the cookie copy when the app's saved sign-in is gone (e.g. iOS cleared it).
r.post('/auth/resume', limit(30, 10 * 60e3), wrap(async (req, res) => {
  const app = String((req.body || {}).app || 'rider');
  const tok = auth.readCookie(req, auth.cookieName(app));
  const p = tok && auth.verify(tok);
  const u = p && !p.purpose && await db.one('SELECT * FROM users WHERE id = $1', [p.id]);
  // Staff sessions are never brought back from the cookie: they sign in again with their code.
  const roleOk = u && (app === 'rider' ? u.role === 'rider' : app === 'driver' ? u.role === 'driver' : false);
  if (!u || u.deleted_at || u.blocked || !roleOk || await auth.ended(p, u)) { if (tok) auth.clearSessionCookie(req, res, app); return res.json({ session: null }); }
  res.json({ session: { token: auth.reissue(req, res, u, p.sid), user: auth.publicUser(u) } });
}));

// Log out: forget the cookie copy too, so the app doesn't sign back in by itself.
r.post('/auth/logout', wrap(async (req, res) => {
  const app = String((req.body || {}).app || 'rider');
  auth.clearSessionCookie(req, res, app);
  // End the sign-in on the server too, from the token or (older app versions send no token) the cookie copy.
  const h = req.headers.authorization || '', p = auth.verify(h.startsWith('Bearer ') ? h.slice(7) : auth.readCookie(req, auth.cookieName(app)));
  const u = p && p.sid && await db.one('SELECT id, role FROM users WHERE id = $1', [p.id]);
  if (u) await endSessions(u, { only: p.sid });
  res.json({ ok: true });
}));

r.get('/me', auth.requireAuth(), wrap(async (req, res) => {
  req.user.photo = (await db.one('SELECT photo FROM users WHERE id = $1', [req.user.id])).photo;
  const out = { user: auth.isStaff(req.user) ? staffUser(req.user) : auth.publicUser(req.user) };
  if (auth.isStaff(req.user)) out.backupLeft = staff.backupLeft(req.user);
  if (req.user.role === 'driver') {
    const d = await db.one('SELECT * FROM drivers WHERE user_id = $1', [req.user.id]);
    out.driver = d && {
      status: d.status, vehicleType: d.vehicle_type, services: d.services.split(','), plate: d.plate,
      vehicleMake: d.vehicle_make, vehicleColor: d.vehicle_color, momoNumber: d.momo_number, earningsBalance: d.earnings_balance,
      ...(['pending', 'rejected'].includes(d.status) ? { licenseNo: d.license_no, woman: !!d.woman } : {}),   // for finishing or correcting an application
      ...(d.status === 'rejected' ? { rejectNote: d.reject_note, canFix: !d.approved_at } : {}),   // why, and whether they can send it again
    };
  }
  res.json(out);
}));

// Delete my account. Personal details are erased now; trips and payments stay as anonymous
// records (needed for accounting and safety), and the phone number becomes free to use again.
r.post('/me/delete', auth.requireAuth('rider', 'driver'), limit(5, 10 * 60e3), wrap(async (req, res) => {
  const u = req.user, { forfeit } = req.body || {};
  const live = await db.one(`SELECT id FROM trips WHERE (rider_id = $1 OR driver_id = $1) AND status IN ('requested','accepted','arrived','in_progress') LIMIT 1`, [u.id]);
  if (live) return bad(res, 'Finish or cancel your current trip first.', 409);
  if (u.role === 'driver') {
    const d = await db.one('SELECT earnings_balance FROM drivers WHERE user_id = $1', [u.id]);
    if (d && d.earnings_balance > 0) return bad(res, `Cash out your balance of UGX ${d.earnings_balance.toLocaleString()} first.`, 409);
    if (d && d.earnings_balance < 0) return bad(res, `Pay the UGX ${(-d.earnings_balance).toLocaleString()} you owe in commission first.`, 409);
    const w = await db.one("SELECT id FROM withdrawals WHERE driver_id = $1 AND status IN ('pending','sending') LIMIT 1", [u.id]).catch(() => null);
    if (w) return bad(res, 'Wait until your cash-out is paid, then try again.', 409);
  }
  if (u.role === 'rider') {
    const due = await unpaidTrip(u.id);
    if (due) return bad(res, `Pay UGX ${(due.fare - (due.discount || 0) + (due.goods_total || 0)).toLocaleString()} for your last trip first.`, 409);
  }
  // Company accounts this person runs alone: with staff, money or a bill, someone must take over first. An empty one closes.
  const { rows: alone } = await db.query(`SELECT c.id, c.name, c.wallet_balance, c.balance_due,
      (SELECT COUNT(*)::int FROM company_members x WHERE x.company_id = c.id AND x.active AND x.user_id <> $1) AS others
    FROM company_members m JOIN companies c ON c.id = m.company_id WHERE m.user_id = $1 AND m.active AND m.role = 'admin'
      AND NOT EXISTS (SELECT 1 FROM company_members x WHERE x.company_id = c.id AND x.active AND x.role = 'admin' AND x.user_id <> $1)`, [u.id]);
  const staffed = alone.find((c) => c.others), money = alone.find((c) => c.wallet_balance > 0 || c.balance_due > 0);
  if (staffed) return bad(res, `You’re the only admin of ${staffed.name}. Make someone else an admin first.`, 409);
  if (money) return bad(res, money.balance_due > 0 ? `${money.name} owes UGX ${money.balance_due.toLocaleString()}. Pay it first, then delete your account.` : `${money.name} has UGX ${money.wallet_balance.toLocaleString()} in its company wallet. Contact Flytte support first.`, 409);
  const paidAhead = (await db.one('SELECT COALESCE(SUM(prepaid),0)::int AS n FROM trips WHERE rider_id = $1 AND prepaid > 0', [u.id])).n, left = u.wallet_balance + paidAhead;   // rides booked for later and already paid
  if (left > 0 && !forfeit) return res.status(409).json({ error: `Your Flytte Wallet has UGX ${left.toLocaleString()}. It will be lost if you delete your account.`, code: 'WALLET' });
  const scrub = crypto.randomBytes(6).toString('hex');
  const oldPhone = u.phone;
  await db.tx(async (t) => {
    await t.query(`UPDATE users SET name = 'Deleted account', phone = $2, email = NULL, password_hash = $3, emergency_contact = NULL,
      saved_places = NULL, pay_phone = NULL, pay_pref = NULL, referral_code = NULL, wallet_balance = 0, points = 0, blocked = TRUE,
      photo = NULL, night_share = NULL, ride_prefs = NULL, email_verified = FALSE, wallet_pin_hash = NULL, wallet_lock = FALSE, signed_out_before = NOW(), deleted_at = NOW() WHERE id = $1`,
      [u.id, `deleted:${u.id}:${scrub}`, await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10)]);
    if (u.role === 'driver') {
      await t.query(`UPDATE drivers SET status = 'deleted', reject_note = NULL, license_no = NULL, momo_number = NULL, home_lat = NULL, home_lng = NULL, home_address = NULL WHERE user_id = $1`, [u.id]);
      await t.query('DELETE FROM driver_docs WHERE user_id = $1', [u.id]);
      await t.query('DELETE FROM driver_changes WHERE driver_id = $1', [u.id]);
    }
    await t.query('DELETE FROM trip_messages WHERE trip_id IN (SELECT id FROM trips WHERE rider_id = $1 OR driver_id = $1)', [u.id]);
    await t.query('DELETE FROM push_subscriptions WHERE user_id = $1', [u.id]);
    await t.query('DELETE FROM native_push_tokens WHERE user_id = $1', [u.id]);
    await t.query('DELETE FROM wallet_devices WHERE user_id = $1', [u.id]);
    await t.query('DELETE FROM passkeys WHERE user_id = $1', [u.id]);
    await t.query('DELETE FROM otp_codes WHERE phone = $1', [oldPhone]);
    await t.query('DELETE FROM email_codes WHERE user_id = $1', [u.id]);
    await t.query('DELETE FROM place_riders WHERE rider_id = $1', [u.id]);
    await t.query('UPDATE sessions SET revoked = TRUE WHERE user_id = $1', [u.id]);
    // Rides booked for later (school runs too) don't go ahead, and nothing on past trips names anyone.
    await t.query("UPDATE trips SET status = 'cancelled', cancelled_by = 'rider', cancel_reason = 'Account deleted', prepaid = 0 WHERE rider_id = $1 AND status IN ('scheduled','awaiting_payment')", [u.id]);
    await t.query('DELETE FROM ride_plans WHERE parent_id = $1', [u.id]);
    await t.query(`UPDATE trips SET passenger = NULL, notes = NULL, parcel = CASE WHEN parcel IS NULL THEN NULL ELSE '{"recipientName":"Removed","recipientPhone":"","item":"Parcel"}' END WHERE rider_id = $1`, [u.id]);
    await t.query('UPDATE company_members SET active = FALSE WHERE user_id = $1', [u.id]);
    for (const c of alone) await t.query("UPDATE companies SET status = 'closed', email = NULL, phone = NULL WHERE id = $1", [c.id]);
  });
  if (u.role === 'driver') { try { rt.forceOffline(u.id); } catch {} }
  rt.dropPhones(u.id);
  res.json({ ok: true });
}));

// Everything is checked first and saved together, so a refused change saves nothing.
r.patch('/me', auth.requireAuth(), wrap(async (req, res) => {
  const { name, email, emergencyContact, savedPlaces, payPref, payPhone, photo, ridePrefs, nightShare } = req.body || {};
  const set = {};
  // Profile photo: a small JPEG the app resizes first; only the rider sees it, in their own account.
  if (photo !== undefined) {
    if (photo !== null && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(photo))) return bad(res, 'Choose a photo (JPG or PNG).');
    if (photo && String(photo).length > 120000) return bad(res, 'That photo is too large. Try another one.');
    set.photo = photo === null ? null : String(photo);
  }
  // Ride preferences used on every booking.
  if (ridePrefs !== undefined) {
    const p = ridePrefs || {};
    const s = await getSettings();
    set.ride_prefs = JSON.stringify({
      service: typeof p.service === 'string' && Object.hasOwn(s.services, p.service) ? p.service : null,
      womanDriver: p.womanDriver === true,
      note: clean(p.note, 120) || null,
    });
  }
  // The emergency contact; an emptied box removes it.
  if (emergencyContact !== undefined) {
    const ec = String(emergencyContact || '').trim();
    set.emergency_contact = ec ? auth.normalizePhone(ec, auth.ccOf(req.user.phone)) : null;
    if (ec && !set.emergency_contact) return bad(res, 'Enter a valid phone number for your emergency contact.');
    if (!ec && req.user.night_share) set.night_share = JSON.stringify({ on: false, from: auth.publicUser(req.user).nightShare.from });   // nobody left to text
  }
  // Night-time trip sharing: the emergency contact gets the live link by SMS for trips that start late.
  if (nightShare !== undefined) {
    const n = nightShare || {};
    const from = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(n.from)) ? String(n.from) : '21:00';
    if (n.on && !(set.emergency_contact === undefined ? req.user.emergency_contact : set.emergency_contact)) return bad(res, 'Add an emergency contact first.');
    set.night_share = JSON.stringify({ on: !!n.on, from });
  }
  if (payPref !== undefined) {
    if (!['mtn', 'airtel', 'card', 'cash', 'wallet', 'business'].includes(payPref)) return bad(res, 'Choose a payment method.');
    set.pay_pref = payPref;
  }
  if (payPhone !== undefined) {
    const pp = auth.normalizePhone(payPhone, auth.ccOf(req.user.phone));
    if (!pp) return bad(res, 'Enter a valid Mobile Money number.');
    if (!/^\+2567[0145678]\d{7}$/.test(pp)) return bad(res, 'Enter an MTN (076, 077, 078) or Airtel (070, 074, 075) Uganda number.');
    set.pay_phone = pp;
  }
  if (name !== undefined) {
    set.name = clean(name, 80);
    if (set.name.length < 2) return bad(res, 'Enter your full name.');
  }
  if (email && !auth.validEmail(email)) return bad(res, 'Enter a valid email address.');   // email changes go through /me/email (confirmed with a code)
  if (savedPlaces && typeof savedPlaces === 'object') {
    let current = {};
    try { current = JSON.parse(req.user.saved_places || '{}'); } catch {}
    // Home, Work, and up to 10 places of the rider's own ("Mum's place", "Gym"): keys c + a short id.
    for (const key of Object.keys(savedPlaces)) {
      const custom = /^c[a-z0-9]{1,10}$/.test(key);
      if (!['home', 'work'].includes(key) && !custom) continue;
      if (savedPlaces[key] === null) { delete current[key]; continue; }
      const pt = point(savedPlaces[key]);
      if (!pt) return bad(res, 'That place is outside our service area.');
      if (custom) {
        const label = clean(savedPlaces[key].label, 30);
        if (label.length < 2) return bad(res, 'Give the place a name, e.g. Mum’s place.');
        if (!current[key] && Object.keys(current).filter((k) => k.startsWith('c')).length >= 10) return bad(res, 'You can save up to 10 places of your own.');
        pt.label = label;
      }
      current[key] = pt;
    }
    set.saved_places = JSON.stringify(current);
  }
  const cols = Object.keys(set);   // names from this function only, never from the request
  const u = cols.length ? await db.one(`UPDATE users SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [req.user.id, ...cols.map((c) => set[c])]) : await db.one('SELECT * FROM users WHERE id = $1', [req.user.id]);
  res.json({ user: auth.publicUser(u) });
}));

// ---------- Account ----------
// Change phone number: a code goes to the NEW number (POST /auth/otp/send), and is confirmed here.
r.post('/me/phone', auth.requireAuth(), limit(10, 10 * 60e3), wrap(async (req, res) => {
  if (auth.isStaff(req.user)) return bad(res, 'A super admin changes staff phone numbers.', 403);
  const p = auth.normalizePhone((req.body || {}).phone, auth.ccOf(req.user.phone));
  const code = String((req.body || {}).code || '').replace(/\D/g, '');
  if (!p) return bad(res, 'Enter a valid mobile number, e.g. 0772 123456.');
  if (p === req.user.phone) return bad(res, 'That’s already your number.');
  if (await db.one('SELECT id FROM users WHERE phone = $1', [p])) return bad(res, 'That number already has a Flytte account.');
  if (code.length !== 6) return bad(res, 'Enter the 6-digit code.');
  const wrong = await checkCode(p, code);
  if (wrong) return bad(res, wrong);
  const u = await db.one('UPDATE users SET phone = $1, pay_phone = CASE WHEN pay_phone = phone OR pay_phone IS NULL THEN $1 ELSE pay_phone END WHERE id = $2 RETURNING *', [p, req.user.id])
    .catch((e) => { if (duplicate(e)) return null; throw e; });
  if (!u) return bad(res, 'That number already has a Flytte account.');
  res.json({ user: auth.publicUser(u) });
}));

// Signed-in devices: see them, sign one out, or sign out everywhere except this phone.
r.get('/me/sessions', auth.requireAuth(), wrap(async (req, res) => {
  const { rows } = await db.query('SELECT id, device, created_at, last_seen FROM sessions WHERE user_id = $1 AND revoked = FALSE ORDER BY last_seen DESC LIMIT 20', [req.user.id]);
  res.json({ sessions: rows.map((s) => ({ id: s.id, device: s.device, since: s.created_at, lastSeen: s.last_seen, current: s.id === req.sid })), legacy: !req.sid });
}));
r.post('/me/sessions/:id/revoke', auth.requireAuth(), wrap(async (req, res) => {
  if (req.params.id === req.sid) return bad(res, 'To sign out of this phone, use Log out.');
  const s = await db.one('SELECT id FROM sessions WHERE id = $1 AND user_id = $2 AND NOT revoked', [String(req.params.id), req.user.id]);
  if (!s) return bad(res, 'That device is already signed out.', 404);
  await endSessions(req.user, { only: s.id });
  res.json({ ok: true });
}));
r.post('/me/sessions/revoke-others', auth.requireAuth(), wrap(async (req, res) => {
  await endSessions(req.user, { keep: req.sid });
  // This phone keeps going: an older sign-in gets a fresh one with a session id.
  const token = req.sid ? null : auth.issue(req, res, req.user);
  res.json({ ok: true, token });
}));

// This month (or another) at a glance: trips, spending, savings, and the trips for a statement.
r.get('/me/summary', auth.requireAuth('rider'), wrap(async (req, res) => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(req.query.month || ''));
  const now = new Date(Date.now() + 3 * 3600e3);
  const y = m ? +m[1] : now.getUTCFullYear(), mo = m ? +m[2] - 1 : now.getUTCMonth();
  const from = new Date(Date.UTC(y, mo, 1) - 3 * 3600e3), to = new Date(Date.UTC(y, mo + 1, 1) - 3 * 3600e3);   // Kampala months
  const { rows } = await db.query(`SELECT id, service, payment_method, fare, discount, goods_total, tip, tip_method, pickup_address, drop_address, distance_km, completed_at
    FROM trips WHERE rider_id = $1 AND NOT merchant AND status = 'completed' AND completed_at >= $2 AND completed_at < $3 ORDER BY completed_at DESC`, [req.user.id, from, to]);
  const all = await db.one(`SELECT COUNT(*)::int AS n, COALESCE(SUM(distance_km), 0)::float AS km FROM trips WHERE rider_id = $1 AND NOT merchant AND status = 'completed'`, [req.user.id]);
  const trips = rows.map((t) => ({ id: t.id, at: t.completed_at, service: t.service, method: t.payment_method, from: t.pickup_address, to: t.drop_address,
    km: t.distance_km, fare: t.fare, discount: t.discount || 0, goods: t.goods_total || 0, paid: t.fare - (t.discount || 0) + (t.goods_total || 0), tip: t.tip || 0 }));
  const sum = (k) => trips.reduce((a, t) => a + (t[k] || 0), 0);
  const byService = {};
  for (const t of trips) byService[t.service] = (byService[t.service] || 0) + 1;
  res.json({ month: `${y}-${String(mo + 1).padStart(2, '0')}`, trips, totals: { trips: trips.length, spent: sum('paid') + sum('tip'), saved: sum('discount'), tips: sum('tip'), km: Math.round(trips.reduce((a, t) => a + Number(t.km || 0), 0)) },
    byService, allTime: { trips: all.n, km: Math.round(all.km), since: req.user.created_at } });
}));

// Reports from all trips, for the Help centre.
r.get('/me/reports', auth.requireAuth(), wrap(async (req, res) => {
  const { rows } = await db.query('SELECT id, trip_id, kind, details, status, reply, created_at FROM trip_issues WHERE user_id = $1 ORDER BY id DESC LIMIT 30', [req.user.id]);
  res.json(rows.map((i) => ({ id: i.id, tripId: i.trip_id, kind: i.kind, details: i.details, status: i.status, reply: i.reply, at: i.created_at })));
}));

// "Write to us" from Help: a message that isn't about one trip. The team reads it in Admin → Customer help.
r.post('/support/message', auth.requireAuth('rider', 'driver'), limit(5, 3600e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const note = clean((req.body || {}).message, 1000);
  if (note.length < 5) return bad(res, 'Write a few words so we know how to help.');
  await db.query("INSERT INTO app_feedback(user_id, stars, note, kind) VALUES ($1, NULL, $2, 'message')", [req.user.id, note]);
  rt.io.to('admin').emit('admin:issue', { tripId: '-', user: req.user.name, role: req.user.role, kind: 'message', label: 'Message from Help' });
  res.json({ ok: true });
}));

// "Rate Flytte": a few stars and an optional note, read by the team in Admin → Customer help.
r.post('/feedback', auth.requireAuth(), limit(5, 3600e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const stars = Math.round(Number((req.body || {}).stars));
  if (!(stars >= 1 && stars <= 5)) return bad(res, 'Choose 1 to 5 stars.');
  await db.query('INSERT INTO app_feedback(user_id, stars, note) VALUES ($1,$2,$3)', [req.user.id, stars, clean((req.body || {}).note, 500) || null]);
  res.json({ ok: true });
}));

// A trip longer than a service takes: say how far it is and what the limit is.
function tooFarText(q, o) {
  const km = Math.round(q.distanceKm);
  if (o) return `This trip is about ${km} km. ${o.name.replace('Flytte ', '')} trips go up to ${o.maxKm} km. Check the destination, or choose a car.`;
  const most = Math.max(...q.options.map((x) => x.maxKm || 0));
  return `This trip is about ${km} km, longer than Flytte goes (up to ${most} km). Check that the pin is in the right place.`;
}

// ---------- Rider ----------
r.post('/fare/estimate', auth.requireAuth(), wrap(async (req, res) => {
  const rt0 = route(req.body || {}, res);
  if (!rt0) return;
  const { pickup, drop, stops } = rt0;
  // Someone checking prices = demand signal; the home screen's own suggestion ("peek") doesn't count.
  if (!req.body.peek) surge.recordLook(req.user.id, pickup.lat, pickup.lng);
  const q = await quote(pickup, drop, req.body.distanceKm, req.body.durationMin, stops);
  const near = q.options.filter((o) => !o.tooFar);
  if (!near.length) return bad(res, tooFarText(q));
  q.options = near;
  const myPass = await pass.active(req.user.id);
  if (myPass) {
    q.pass = true;
    for (const o of q.options) { o.passSaved = o.fare - o.regularFare; o.fare = o.regularFare; o.surge = 1; o.surgeReasons = []; }
  }
  // How far is the nearest free driver for each ride type?
  for (const o of q.options) {
    const near = rt.nearbyDrivers(pickup.lat, pickup.lng, o.id)[0];
    o.etaMin = near ? Math.max(2, Math.round(((near.km * 1.3) / 20) * 60)) : null;
  }
  // Discounts (first ride or promo code). Flytte pays them; the driver still earns on the full fare.
  const code = req.body.promoCode ? String(req.body.promoCode).toUpperCase().replace(/[^A-Z0-9]/g, '') || null : null;
  const memo = { pass: Promise.resolve(myPass) };   // already looked up
  for (const o of q.options) {
    const d = await growth.discountFor(req.user.id, o.id, o.fare, code, memo);
    o.discount = d.discount || 0; o.payable = o.fare - o.discount; o.promoLabel = d.label || null; o.promoCode = d.code || null;
    if (d.error || d.promoError) q.promoError = q.promoError || d.error || d.promoError;
  }
  q.promoCode = code;
  // Lock these prices for 2 minutes: booking within that time pays exactly this.
  q.quoteId = surge.saveQuote({ userId: req.user.id, pickup, drop, stops, km: q.distanceKm, promoCode: code, options: q.options.map((o) => ({ id: o.id, fare: o.fare, regularFare: o.regularFare, durationMin: o.durationMin, surge: o.surge, passSaved: o.passSaved || 0 })) });
  q.lockedForSec = 120;
  res.json(q);
}));

// Drivers see how busy their area is (like Uber/Bolt "high demand" alerts).
r.get('/drivers/demand', auth.requireAuth('driver'), wrap(async (req, res) => {
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return bad(res, 'Location needed.');
  const s = await getSettings();
  const c = await surge.conditions(lat, lng, s.dynamic);
  res.json({ boda: c.boda, car: c.car, raining: c.raining, traffic: c.traffic });
}));

// Admin: see live pricing conditions, and switch "it's raining" on for testing or when the weather feed is off.
r.get('/admin/pricing/live', auth.requireAuth('admin'), staff.need('settings.view'), wrap(async (req, res) => {
  const s = await getSettings();
  const lat = Number(req.query.lat) || 0.3136, lng = Number(req.query.lng) || 32.5811;
  res.json({ ...(await surge.conditions(lat, lng, s.dynamic)), rainSet: surge.rainOverride() });
}));
r.post('/admin/pricing/rain', auth.requireAuth('admin'), staff.need('settings'), wrap(async (req, res) => {
  const mm = req.body && req.body.mm;
  surge.setRainOverride(mm === null || mm === undefined || mm === '' ? null : Number(mm));
  res.json({ ok: true });
}));

r.get('/drivers/nearby', auth.requireAuth(), wrap(async (req, res) => {
  const p = point({ lat: req.query.lat, lng: req.query.lng });
  if (!p) return bad(res, 'A location inside our service area is needed.');
  res.json(rt.nearbyDrivers(p.lat, p.lng, req.query.service ? String(req.query.service) : undefined));
}));

// One booking at a time per rider: two taps at the same moment can't both pass the "already on a trip",
// "3 scheduled rides" or "first ride" checks. (Everything runs in one server process.)
const bookingNow = new Map();
function inTurn(key, fn) {
  const mine = (bookingNow.get(key) || Promise.resolve()).catch(() => {}).then(fn);
  bookingNow.set(key, mine);
  const done = () => { if (bookingNow.get(key) === mine) bookingNow.delete(key); };
  mine.then(done, done);
  return mine;
}
r.post('/trips', auth.requireAuth('rider'), wrap((req, res) => inTurn(req.user.id, () => bookTrip(req, res))));
async function bookTrip(req, res) {
  const { service, distanceKm, durationMin, parcel, notes } = req.body || {};
  let { paymentMethod = 'cash' } = req.body || {};
  const rt0 = route(req.body || {}, res);
  if (!rt0) return;
  const { pickup, drop, stops } = rt0;
  if (stops.length && ['parcel', 'errand'].includes(service)) return bad(res, service === 'errand' ? 'Errands go from the shop straight to you. Remove the stops.' : 'Parcels go straight to one address. Remove the stops, or book a ride instead.');
  const s = await getSettings();
  const svc = typeof service === 'string' && Object.prototype.hasOwnProperty.call(s.services, service) ? s.services[service] : null;
  if (!svc || !svc.enabled) return bad(res, 'That ride type is not available.');
  if (!['cash', 'wallet', 'momo', 'card', 'business'].includes(paymentMethod)) return bad(res, 'Choose a payment method.');
  if (paymentMethod === 'business' && service === 'errand') return bad(res, 'Errands can’t be charged to a company account. Pay another way.');
  // A shop sending a delivery to its customer: it doesn't take over the staff member's own trip screen,
  // and a shop can have many on the road at once.
  const companyId = req.body.companyId ? Math.round(Number(req.body.companyId)) || null : null;
  let merchant = false;
  if (req.body.merchant === true) {
    const c = paymentMethod === 'business' && companyId && await db.one(`SELECT c.kind FROM company_members m JOIN companies c ON c.id = m.company_id WHERE m.user_id = $1 AND m.company_id = $2 AND m.active AND c.status = 'active'`, [req.user.id, companyId]);
    if (!c || c.kind !== 'merchant' || service !== 'parcel') return bad(res, 'Shop deliveries are sent from a Flytte for Shops account.');
    merchant = true;
  }
  if (paymentMethod === 'card' && !payments.cards()) return bad(res, 'Card payments aren’t available yet. Choose Mobile Money, cash or your Flytte wallet.');
  if (['momo', 'card'].includes(paymentMethod) && !payments.available()) return bad(res, 'Mobile Money and card payments aren’t available yet. Choose cash or your Flytte wallet.');

  // Scheduled ride: between 20 minutes and 7 days ahead.
  let scheduledFor = null;
  if (req.body.scheduledFor) {
    const when = new Date(req.body.scheduledFor);
    const ahead = when.getTime() - Date.now();
    if (!Number.isFinite(ahead) || ahead < 19 * 60e3 || ahead > 7 * 86400e3) return bad(res, 'Schedule between 20 minutes and 7 days from now.');
    scheduledFor = when;
  }
  // A finished Mobile Money or card trip that was never paid comes first: the driver is waiting for it.
  if (!merchant && paymentMethod !== 'business') {
    const due = await unpaidTrip(req.user.id);
    if (due) return res.status(409).json({ error: `Pay UGX ${(due.fare - (due.discount || 0) + (due.goods_total || 0)).toLocaleString()} for your last trip first.`, code: 'UNPAID_TRIP', tripId: due.id });
  }
  if (!scheduledFor && !merchant) {
    const busy = await db.one(
      "SELECT id FROM trips WHERE rider_id = $1 AND NOT merchant AND status IN ('requested','accepted','arrived','in_progress')", [req.user.id]);
    if (busy) return bad(res, 'You already have a trip in progress.');
  } else {
    const n = await db.one("SELECT COUNT(*)::int AS n FROM trips WHERE rider_id = $1 AND status = 'scheduled'", [req.user.id]);
    if (n.n >= 3) return bad(res, 'You can have up to 3 scheduled rides.');
  }
  // Booking for someone else
  let passengerJson = null;
  if (req.body.passenger && req.body.passenger.name) {
    const pp = auth.normalizePhone(req.body.passenger.phone, auth.ccOf(req.user.phone));
    if (clean(req.body.passenger.name, 60).length < 2) return bad(res, 'Enter the passenger’s name.');
    if (!pp) return bad(res, 'Enter the passenger’s phone number so the driver can call them.');
    passengerJson = JSON.stringify({ name: clean(req.body.passenger.name, 60), phone: pp });
  }

  // Upfront, locked price: use the quote the rider saw if it is still valid,
  // otherwise price it now and make sure the rider isn't surprised by a jump.
  let km, min, fare;
  const locked = surge.getQuote(req.body.quoteId, req.user.id);
  const lockedOpt = locked && haversine(locked.pickup, pickup) < 0.15 && haversine(locked.drop, drop) < 0.15 && sameStops(locked.stops, stops) && locked.options.find((o) => o.id === service);
  if (lockedOpt) { km = locked.km; min = lockedOpt.durationMin; fare = scheduledFor ? lockedOpt.regularFare : lockedOpt.fare; }
  const myPass = paymentMethod === 'business' ? null : await pass.active(req.user.id);
  let surgeSaved = 0;
  if (lockedOpt) { if (myPass && !scheduledFor) { surgeSaved = Math.max(0, fare - lockedOpt.regularFare) || lockedOpt.passSaved || 0; fare = lockedOpt.regularFare; } }
  else {
    const q = await quote(pickup, drop, distanceKm, durationMin, stops);
    const o = q.options.find((x) => x.id === service);
    if (!o) return bad(res, 'That ride type is not available.');   // switched off this very moment
    if (o.tooFar) return bad(res, tooFarText(q, o));
    km = q.distanceKm; min = o.durationMin; fare = scheduledFor || myPass ? o.regularFare : o.fare; // scheduled rides and Flytte Pass never surge
    if (myPass && !scheduledFor) surgeSaved = o.fare - o.regularFare;
    const expected = Number(req.body.expectedFare);
    if (expected > 0 && fare > expected * 1.05 + 100) {
      return res.status(409).json({ error: `Prices have just changed. ${svc.name.replace('Flytte ', '')} is now UGX ${fare.toLocaleString()}.`, code: 'PRICE_CHANGED', fare });
    }
  }
  // A company pays the full fare: personal offers (first ride, promo codes, Flytte Pass) are for personal rides.
  const promo = paymentMethod === 'business' ? { discount: 0 } : await growth.discountFor(req.user.id, service, fare, req.body.promoCode || (locked && locked.promoCode));
  let company = null;
  if (paymentMethod === 'business') {
    const ok = await biz.canCharge(req.user.id, companyId, fare, service);
    if (ok.error) return bad(res, ok.error);
    company = ok.company;
  }
  const tripReason = company ? clean(req.body.tripReason, 120) || null : null;
  if (company && company.require_reason && !merchant && !tripReason) return res.status(400).json({ error: `${company.name} asks for a reason for work trips, e.g. “Client meeting”.`, code: 'NEED_REASON' });
  const discount = promo.discount || 0;
  const passSaving = myPass ? surgeSaved + (promo.pass ? discount : 0) : 0;
  if (paymentMethod === 'wallet' && walletlock.needsPass(req.user, req.body.walletPass)) return walletLocked(res, req.user);
  // "Buy it for me": what to buy, a budget for the goods, and whether substitutes are fine.
  let errandJson = null, budget = 0;
  if (service === 'errand') {
    const e = (req.body && req.body.errand) || {};
    const items = (Array.isArray(e.items) ? e.items : String(e.items || '').split('\n')).map((x) => clean(x, 80)).filter(Boolean).slice(0, 20);
    budget = Math.round(Number(e.budget));
    if (!items.length) return bad(res, 'Add what we should buy, one item per line.');
    if (!(budget >= 1000)) return bad(res, 'Set a budget for the goods (at least UGX 1,000).');
    if (budget > s.errand.maxBudget) return bad(res, `Errands can be up to UGX ${s.errand.maxBudget.toLocaleString()} of goods.`);
    errandJson = JSON.stringify({ items, budget, substitutes: e.substitutes !== false });
  }
  if (paymentMethod === 'wallet' && req.user.wallet_balance < fare - discount + budget) {
    return bad(res, budget ? `Your wallet has UGX ${req.user.wallet_balance.toLocaleString()}. It needs to cover the delivery and your goods budget. Top up or pay in cash.` : `Your wallet has UGX ${req.user.wallet_balance.toLocaleString()}. Top up or choose another payment method.`);
  }

  // Mobile Money: the trip waits for the PIN and no driver is asked until the money is here.
  const toPay = fare - discount + budget;
  if (paymentMethod === 'momo' && toPay <= 0) paymentMethod = 'cash';   // a promo covers it all: nothing to pay
  const payFirst = payments.payFirst(paymentMethod);

  let parcelJson = null;
  if (service === 'parcel') {
    const pc = parcel || {};
    const rp = auth.normalizePhone(pc.recipientPhone, auth.ccOf(req.user.phone));
    if (clean(pc.recipientName, 80).length < 2 || !rp || !clean(pc.item, 120)) return bad(res, 'Add the recipient name, phone and what you are sending.');
    parcelJson = JSON.stringify({ recipientName: clean(pc.recipientName, 80), recipientPhone: rp, item: clean(pc.item, 120) });
  }

  if (!merchant) {
    const waiting = await db.one("SELECT * FROM trips WHERE rider_id = $1 AND status = 'awaiting_payment' ORDER BY id DESC LIMIT 1", [req.user.id]);
    // The same booking tapped twice: the request is already on their phone.
    if (waiting && payFirst && waiting.service === service && haversine({ lat: waiting.drop_lat, lng: waiting.drop_lng }, drop) < 0.05 && String(waiting.scheduled_for || '') === String(scheduledFor || '') && await payments.freshPrompt(waiting.id)) return res.json(rt.view(await rt.loadTrip(waiting.id), 'rider'));
    await dropUnpaid(req.user.id);   // a new booking takes the place of one that was never paid
  }
  const pin = String(crypto.randomInt(1000, 10000));
  const share = crypto.randomBytes(12).toString('base64url');
  const dropCode = ['parcel', 'errand'].includes(service) ? String(crypto.randomInt(1000, 10000)) : null; // the person receiving gives this to the courier
  const t = await db.one(`
    INSERT INTO trips(rider_id, service, pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address,
      distance_km, duration_min, fare, payment_method, pin, share_token, parcel, notes,
      discount, promo_code, promo_label, scheduled_for, passenger, drop_code, status, woman_driver, stops, errand, pass_saving, company_id, merchant, trip_reason)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30) RETURNING id`,
  [req.user.id, service, pickup.lat, pickup.lng, pickup.address, drop.lat, drop.lng, drop.address,
    km, min, fare, paymentMethod, pin, share, parcelJson, notes ? clean(notes, 200) || null : null,
    discount, promo.code || null, discount ? promo.label : null, scheduledFor, passengerJson, dropCode, payFirst ? 'awaiting_payment' : scheduledFor ? 'scheduled' : 'requested', req.body.womanDriver === true, stops.length ? JSON.stringify(stops.map((x) => ({ lat: x.lat, lng: x.lng, address: x.address }))) : null, errandJson, passSaving, company ? company.id : null, merchant, tripReason]);

  if (payFirst) {
    try { await payments.createCheckout({ user: req.user, amount: toPay, purpose: 'trip', tripId: t.id, method: 'momo' }); }
    catch (e) {
      await dropUnpaid(req.user.id);
      if (e instanceof payments.PaymentsUnavailable) return bad(res, e.message, 503);
      throw e;
    }
    return res.json(rt.view(await rt.loadTrip(t.id), 'rider'));   // startPaid() carries on once it's approved
  }
  await db.query('UPDATE trips SET notify_until = NULL WHERE rider_id = $1 AND notify_until IS NOT NULL', [req.user.id]);   // no longer waiting for a driver
  if (req.body.quoteId) surge.dropQuote(req.body.quoteId);
  if (!scheduledFor) surge.recordRequest(service, pickup.lat, pickup.lng);
  const full = await rt.loadTrip(t.id);
  rt.io.to('admin').emit('admin:trip', rt.view(full, 'admin'));
  res.json(rt.view(full, 'rider'));
  if (!scheduledFor) rt.dispatch(t.id).catch(console.error);   // after the answer, so the app knows its trip before a driver takes it
}

// Bookings waiting for a Mobile Money PIN that won't be used. If one is approved after all, the money goes to the wallet.
const dropUnpaid = (riderId) => db.query("UPDATE trips SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'Not paid' WHERE rider_id = $1 AND status = 'awaiting_payment'", [riderId]);
// The payment is in, or the rider chose another way to pay: the booking is real now.
async function startPaid(tripId) {
  const t = await rt.broadcast(tripId);
  if (!t) return;
  await db.query('UPDATE trips SET notify_until = NULL WHERE rider_id = $1 AND notify_until IS NOT NULL', [t.rider_id]);
  if (t.status !== 'requested') return;
  surge.recordRequest(t.service, t.pickup_lat, t.pickup_lng);
  rt.dispatch(tripId).catch(console.error);
}
// "Pay another way" while the PIN request is on the phone.
async function payOtherWay(t, method) {
  const ok = await db.one(`UPDATE trips SET payment_method = $1, search_started_at = NOW(), status = CASE WHEN scheduled_for > NOW() THEN 'scheduled' ELSE 'requested' END
    WHERE id = $2 AND status = 'awaiting_payment' RETURNING id`, [method, t.id]);
  if (ok) await startPaid(t.id);   // not ok: it was paid at this very moment, and is already going ahead
}

// One trip as it stands now. The app asks for the trip on its screen after losing the connection: if it was
// cancelled meanwhile, /trips/active no longer mentions it and the screen would wait for ever.
r.get('/trips/:id/now', auth.requireAuth('rider', 'driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, req.user.role);
  if (t) res.json(rt.view(await rt.loadTrip(t.id), req.user.role));
}));

// The rider's oldest finished trip still to be paid by Mobile Money or card. Nothing is held against
// them while those payments are off (they settle it in cash), or for old trips from before reminders existed.
async function unpaidTrip(riderId) {
  if (!payments.available()) return null;
  return db.one(`SELECT * FROM trips WHERE rider_id = $1 AND status = 'completed' AND payment_status = 'pending' AND payment_method IN ('momo','card') AND NOT merchant
    AND cash_state IS DISTINCT FROM 'claimed' AND (pay_reminded_at IS NOT NULL OR completed_at > NOW() - INTERVAL '2 days') ORDER BY id LIMIT 1`, [riderId]);
}
r.get('/trips/unpaid', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await unpaidTrip(req.user.id);
  res.json(t ? rt.view(await rt.loadTrip(t.id), 'rider') : null);
}));

// Nobody was free: tell the rider when someone is, for the next hour.
r.post('/trips/:id/notify-me', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  if (t.status !== 'no_drivers') return bad(res, 'This only works when no driver was found.');
  await db.query('UPDATE trips SET notify_until = NULL WHERE rider_id = $1 AND id <> $2 AND notify_until IS NOT NULL', [req.user.id, t.id]);
  const on = (req.body || {}).on !== false;
  await db.query("UPDATE trips SET notify_until = CASE WHEN $2::boolean THEN NOW() + INTERVAL '60 minutes' ELSE NULL END WHERE id = $1", [t.id, on]);
  res.json({ ok: true, on, alerts: await dtools.hasPush(req.user.id) });
}));

r.get('/trips/active', auth.requireAuth(), wrap(async (req, res) => {
  const col = req.user.role === 'driver' ? 'driver_id' : 'rider_id';
  const driver = req.user.role === 'driver';
  // Also return a just-finished trip that still needs rating or payment, after any ride under way (a
  // scheduled ride has an older number than trips taken since it was booked). For drivers the trip
  // under way comes first; a lined-up next trip is returned alongside it.
  const { rows } = await db.query(`
    SELECT id, status FROM trips WHERE ${col} = $1 AND ${driver ? 'TRUE' : 'NOT merchant'} AND (
      status IN ('requested','accepted','arrived','in_progress'${driver ? '' : ",'awaiting_payment'"})
      OR (status = 'completed' AND completed_at > NOW() - INTERVAL '2 hours' AND (
        ${driver ? 'driver_rating IS NULL' : "rider_rating IS NULL OR (payment_status = 'pending' AND cash_state IS DISTINCT FROM 'claimed')"}))
      ${driver ? "OR (status = 'completed' AND payment_status = 'pending' AND cash_state = 'claimed')" : ''}
    ) ORDER BY ${driver ? "CASE status WHEN 'in_progress' THEN 0 WHEN 'arrived' THEN 1 WHEN 'accepted' THEN 2 ELSE 3 END, id" : "CASE status WHEN 'completed' THEN 2 WHEN 'awaiting_payment' THEN 1 ELSE 0 END, id DESC"} LIMIT 2`, [req.user.id]);
  if (!rows.length) return res.json(null);
  const [t0, t1] = await rt.loadTrips(rows.map((x) => x.id));
  const out = rt.view(t0, driver ? 'driver' : 'rider');
  if (driver && rows[1] && rows[0].status !== 'completed' && rows[1].status === 'accepted') out.next = rt.view(t1, 'driver');
  res.json(out);
}));

r.get('/trips/history', auth.requireAuth(), wrap(async (req, res) => {
  const col = req.user.role === 'driver' ? 'driver_id' : 'rider_id';
  const before = /^\d{1,9}$/.test(String(req.query.before || '')) ? +req.query.before : 2147483647;   // 30 at a time: older ones come before this trip
  const { rows } = await db.query(`SELECT id FROM trips WHERE ${col} = $1 AND id < $2 ${req.user.role === 'driver' ? '' : "AND NOT merchant AND status <> 'awaiting_payment' AND cancel_reason IS DISTINCT FROM 'Not paid'"} ORDER BY id DESC LIMIT 30`, [req.user.id, before]);
  res.json((await rt.loadTrips(rows.map((x) => x.id))).map((t) => rt.view(t, req.user.role === 'driver' ? 'driver' : 'rider')));
}));

async function ownTrip(req, res, role) {
  const t = await db.one('SELECT * FROM trips WHERE id = $1', [Number(req.params.id)]);
  if (!t) { bad(res, 'Trip not found.', 404); return null; }
  const mine = role === 'driver' ? t.driver_id === req.user.id : t.rider_id === req.user.id;
  if (!mine) { bad(res, 'Not your trip.', 403); return null; }
  return t;
}

// The fee a rider owes for cancelling now: once the grace period after the driver accepted has passed.
// Never when the driver has been on the way for LATE_MIN minutes without arriving (the delay is theirs).
const CANCEL_LATE_MIN = 15;
function cancelFeeDue(t, d, now = Date.now()) {
  if (!d.cancelFee || !t.driver_id || !t.accepted_at || !['accepted', 'arrived'].includes(t.status)) return 0;
  const mins = (now - new Date(t.accepted_at).getTime()) / 60000;
  if (mins < d.cancelGraceMin) return 0;
  if (t.status === 'accepted' && mins >= CANCEL_LATE_MIN) return 0;
  return d.cancelFee;
}

r.post('/trips/:id/cancel', auth.requireAuth('rider', 'driver'), wrap(async (req, res) => {
  const role = req.user.role;
  const t = await ownTrip(req, res, role);
  if (!t) return;
  if (role === 'rider' && t.status === 'awaiting_payment') {
    const gone = await db.one("UPDATE trips SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'Not paid' WHERE id = $1 AND status = 'awaiting_payment' RETURNING id", [t.id]);
    if (!gone) return bad(res, 'Your payment just went through, so your booking is going ahead.', 409);
    return res.json({ ok: true, fee: 0 });
  }
  const allowed = role === 'rider' ? ['scheduled', 'requested', 'accepted', 'arrived'] : ['accepted', 'arrived'];
  if (!allowed.includes(t.status)) return bad(res, 'This trip can no longer be cancelled.');
  if (t.goods_total != null) return bad(res, role === 'rider' ? 'Your items are already bought. Message your courier if something is wrong.' : 'You’ve already bought the items. Deliver them, or contact Flytte support.');
  if (role === 'driver') {
    // Don't strand the rider: put the request back and find another driver.
    const back = await db.one("UPDATE trips SET status = 'requested', driver_id = NULL, accepted_at = NULL, arrived_at = NULL, search_started_at = NOW() WHERE id = $1 AND driver_id = $2 AND status = $3 AND goods_total IS NULL RETURNING id", [t.id, req.user.id, t.status]);
    if (!back) return bad(res, 'This trip has already changed. Pull down to refresh.');
    rt.setDriverFree(req.user.id, t.id);
    dtools.logEvent(req.user.id, t.id, 'driver_cancelled');
    rt.io.in(`user:${req.user.id}`).socketsLeave(`trip:${t.id}`);
    rt.notify(t.rider_id, 'toast', { text: 'Your driver cancelled. Finding you another one…' });
    rt.notify(req.user.id, 'trip:update', { id: t.id, status: 'cancelled', cancelledBy: 'driver' });
    await rt.broadcast(t.id);
    rt.dispatch(t.id, req.user.id).catch(console.error);
    return res.json({ ok: true });
  }
  // A late cancel pays the driver for their time (see cancelFeeDue), from the wallet when it covers it.
  const s = await getSettings();
  const due = cancelFeeDue(t, s.drivers);
  const passFree = due > 0 && !!(await pass.active(t.rider_id));
  let fee = 0, done = false, back = 0;
  await db.tx(async (tx) => {
    const fresh = await tx.one("UPDATE trips SET status = 'cancelled', cancelled_by = $1, cancel_reason = $2 WHERE id = $3 AND status = $4 AND goods_total IS NULL RETURNING id",
      [role, clean((req.body || {}).reason, 200), t.id, t.status]);
    if (!fresh) return;
    done = true;
    back = await ledger.releaseHold(tx, t.id);   // paid by Mobile Money: into the wallet first, so a fee can come out of it
    if (!due || !t.driver_id) return;
    if (t.payment_method === 'business' && t.company_id) {
      fee = await biz.chargeFee(tx, t, due, 'cancel');
      if (fee) await tx.query('UPDATE trips SET cancel_fee = $1 WHERE id = $2', [fee, t.id]);
      return;
    }
    if (passFree) {
      await tx.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [due, t.driver_id]);
      await tx.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'cancel_fee',$2,$3,'Cancellation fee, paid by Flytte (the rider has Flytte Pass)')", [t.driver_id, due, t.id]);
      return;
    }
    const rider = await tx.one('SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE', [t.rider_id]);
    if (!rider || rider.wallet_balance < due) return;
    fee = due;
    await tx.query('UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2', [fee, t.rider_id]);
    await tx.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'cancel_fee',$2,$3,'Cancellation fee: the driver was already on the way')", [t.rider_id, -fee, t.id]);
    await tx.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [fee, t.driver_id]);
    await tx.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'cancel_fee',$2,$3,'Cancellation fee from the rider')", [t.driver_id, fee, t.id]);
    await tx.query('UPDATE trips SET cancel_fee = $1 WHERE id = $2', [fee, t.id]);
  });
  if (!done) return bad(res, 'This trip has already changed. Pull down to refresh.');
  rt.clearOffer(t.id);
  if (t.driver_id) {
    rt.setDriverFree(t.driver_id, t.id);
    if (['accepted', 'arrived'].includes(t.status)) dtools.push(t.driver_id, { type: 'cancelled', tag: `trip-${t.id}`, title: 'Trip cancelled', body: passFree ? `The rider cancelled. UGX ${due.toLocaleString()} cancellation fee added to your balance.` : fee ? `The rider cancelled. UGX ${fee.toLocaleString()} cancellation fee added to your balance.` : 'The rider cancelled. You’re free for the next request.' }, { ttl: 300 }).catch(() => {});
  }
  await rt.broadcast(t.id);
  res.json({ ok: true, fee, passFree, backToWallet: Math.max(0, back - fee) });
}));

r.post('/trips/:id/rate', auth.requireAuth('rider', 'driver'), wrap(async (req, res) => {
  const role = req.user.role;
  const t = await ownTrip(req, res, role);
  if (!t) return;
  // { skip: true } records "not now" as 0 so the done screen stops coming back; 0 never counts
  // toward anyone's average.
  const skip = !!(req.body || {}).skip;
  const stars = skip ? 0 : Math.round(Number(req.body.stars));
  if (t.status !== 'completed') return bad(res, 'You can rate after the trip.');
  if (!skip && !(stars >= 1 && stars <= 5)) return bad(res, 'Choose 1 to 5 stars.');
  const field = role === 'rider' ? 'rider_rating' : 'driver_rating';
  const target = role === 'rider' ? t.driver_id : t.rider_id;
  const ok = await db.one(`UPDATE trips SET ${field} = $1 WHERE id = $2 AND ${field} IS NULL RETURNING id`, [stars, t.id]);
  if (ok && stars) await db.query('UPDATE users SET rating_sum = rating_sum + $1, rating_count = rating_count + 1 WHERE id = $2', [stars, target]);
  res.json({ ok: true });
}));

r.get('/trips/:id/messages', auth.requireAuth('rider', 'driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, req.user.role);
  if (!t) return;
  res.json(await rt.messages(t.id));
}));

// After a driver accepted: the rider moves the pickup to exactly where they stand (src/talk.js).
r.post('/trips/:id/pickup', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  try { await talk.movePickup(t, req.user.id, req.body || {}); } catch (e) { if (e.status === 400) return bad(res, e.message); throw e; }
  res.json({ ok: true });
}));

r.post('/trips/:id/sos', auth.requireAuth('rider', 'driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, req.user.role);
  if (!t) return;
  const sp = point({ lat: (req.body || {}).lat, lng: (req.body || {}).lng });
  const lat = sp ? sp.lat : null, lng = sp ? sp.lng : null;
  const a = await db.one('INSERT INTO sos_alerts(trip_id, user_id, lat, lng) VALUES ($1,$2,$3,$4) RETURNING *', [t.id, req.user.id, lat, lng]);
  rt.io.to('admin').emit('admin:sos', { id: a.id, tripId: t.id, user: req.user.name, phone: req.user.phone, lat, lng });
  res.json({ ok: true, emergencyContact: req.user.emergency_contact, shareToken: t.share_token });
}));

// A rider says the driver or the vehicle doesn't match what the app shows.
const REPORT = { photo: 'Driver doesn’t match the photo', plate: 'Number plate doesn’t match' };
r.post('/trips/:id/report', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  const kind = (req.body || {}).kind;
  if (!REPORT[kind]) return bad(res, 'Choose what doesn’t match.');
  const recent = t.status === 'completed' && t.completed_at && Date.now() - new Date(t.completed_at).getTime() < 48 * 3600e3;
  if (!t.driver_id || !(['accepted', 'arrived', 'in_progress'].includes(t.status) || recent)) return bad(res, 'You can report this during the trip or up to two days after it.');
  const row = await db.one(`INSERT INTO driver_reports(trip_id, driver_id, rider_id, kind, note) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (trip_id, rider_id, kind) DO NOTHING RETURNING id`, [t.id, t.driver_id, req.user.id, kind, clean((req.body || {}).note, 300) || null]);
  if (!row) return res.json({ ok: true, already: true });
  const s = await getSettings();
  const c = await db.one(`SELECT COUNT(DISTINCT rider_id)::int AS n FROM driver_reports
    WHERE driver_id = $1 AND dismissed = FALSE AND created_at > NOW() - INTERVAL '30 days'`, [t.driver_id]);
  let paused = false;
  if (s.drivers.mismatchPauseReports > 0 && c.n >= s.drivers.mismatchPauseReports) {
    const d = await db.one("UPDATE drivers SET status = 'suspended' WHERE user_id = $1 AND status = 'approved' RETURNING user_id", [t.driver_id]);
    if (d) { paused = true; rt.forceOffline(t.driver_id); rt.notify(t.driver_id, 'driver:status', { status: 'suspended' }); }
  }
  const who = await db.one('SELECT name FROM users WHERE id = $1', [t.driver_id]);
  rt.io.to('admin').emit('admin:report', { id: row.id, tripId: t.id, driver: who && who.name, kind, label: REPORT[kind], count: c.n, paused });
  res.json({ ok: true, paused });
}));

// Help with a trip: lost items, fare questions, behaviour and safety. Goes to the Flytte team
// with the trip attached; the reply comes back in the app and as an alert.
const ISSUES = {
  rider: { lost_item: 'I lost an item', fare: 'I was charged the wrong amount', route: 'The route was longer than it should be', driver: 'Driver behaviour', safety: 'Safety concern', other: 'Another issue' },
  driver: { lost_item: 'A rider left an item', payment: 'I wasn’t paid for this trip', rider: 'Rider behaviour', safety: 'Safety concern', other: 'Another issue' },
};
const issueView = (x, role) => ({ id: x.id, tripId: x.trip_id, kind: x.kind, label: (ISSUES[role || x.role] || {})[x.kind] || x.kind, details: x.details, status: x.status, reply: x.reply, at: x.created_at, resolvedAt: x.resolved_at });
r.get('/trips/:id/help', auth.requireAuth('rider', 'driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, req.user.role);
  if (!t) return;
  const { rows } = await db.query('SELECT * FROM trip_issues WHERE trip_id = $1 AND user_id = $2 ORDER BY id DESC', [t.id, req.user.id]);
  res.json({ kinds: ISSUES[req.user.role], issues: rows.map((x) => issueView(x)) });
}));
r.post('/trips/:id/help', auth.requireAuth('rider', 'driver'), limit(10, 3600e3), wrap(async (req, res) => {
  const role = req.user.role;
  const t = await ownTrip(req, res, role);
  if (!t) return;
  const kind = (req.body || {}).kind, details = clean((req.body || {}).details, 1000);
  if (!ISSUES[role][kind]) return bad(res, 'Choose what happened.');
  if (!details || details.length < 4) return bad(res, kind === 'lost_item' ? 'Describe the item so the driver can find it.' : 'Tell us a little about what happened.');
  const done = t.completed_at || t.created_at;
  if (Date.now() - new Date(done).getTime() > 30 * 86400e3) return bad(res, 'Help for trips older than 30 days is by phone. Call Flytte support.');
  const open = await db.one("SELECT id FROM trip_issues WHERE trip_id = $1 AND user_id = $2 AND kind = $3 AND status = 'open'", [t.id, req.user.id, kind]);
  if (open) return bad(res, 'You already reported this. The Flytte team will reply here.', 409);
  const row = await db.one('INSERT INTO trip_issues(trip_id, user_id, role, kind, details) VALUES ($1,$2,$3,$4,$5) RETURNING *', [t.id, req.user.id, role, kind, details]);
  rt.io.to('admin').emit('admin:issue', { id: row.id, tripId: t.id, user: req.user.name, role, kind, label: ISSUES[role][kind] });
  res.json(issueView(row));
}));

r.post('/trips/:id/pay', auth.requireAuth('rider'), limit(10, 10 * 60e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  const before = t.status === 'awaiting_payment';
  if (!(t.status === 'completed' || before) || t.payment_status === 'paid') return bad(res, 'Nothing to pay on this trip.');
  if (!['momo', 'card'].includes(t.payment_method)) return bad(res, 'This trip is paid in cash or wallet.');
  let out;
  const pick = await payments.chosenPhone(req.user, req.body);
  if (pick.error) return bad(res, pick.error);
  const fresh = t.payment_method === 'momo' && await payments.freshPrompt(t.id, pick.phone);
  const unclaim = async () => { if (t.cash_state) { await db.query("UPDATE trips SET cash_state = NULL WHERE id = $1 AND payment_status = 'pending'", [t.id]); t.cash_state = null; return true; } };   // paying this way instead of cash
  if (fresh) { if (await unclaim()) await rt.broadcast(t.id); return res.json(fresh); }
  try { out = await payments.createCheckout({ user: req.user, amount: before ? ledger.holdAmount(t) : t.fare - (t.discount || 0) + (t.goods_total || 0), purpose: 'trip', tripId: t.id, method: t.payment_method, baseUrl: baseUrl(req), phone: pick.phone }); }
  catch (e) { if (e instanceof payments.PaymentsUnavailable) return bad(res, e.message, 503); throw e; }
  await unclaim();
  await rt.broadcast(t.id);
  res.json(out);
}));

// Pay a Mobile Money / card trip from the Flytte Wallet instead (friends' split shares land there).
r.post('/trips/:id/pay-wallet', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  if (walletlock.needsPass(req.user, (req.body || {}).walletPass)) return walletLocked(res, req.user);
  if (t.status === 'awaiting_payment') {
    if (req.user.wallet_balance < ledger.holdAmount(t)) return bad(res, `Your wallet has UGX ${req.user.wallet_balance.toLocaleString()}. Top up or choose another payment method.`);
    await payOtherWay(t, 'wallet');
    return res.json({ ok: true });
  }
  let out;
  await db.tx(async (tx) => { out = await ledger.payFromWallet(tx, t.id); });
  if (out.error) return bad(res, out.error);
  if (t.driver_id) rt.notify(t.driver_id, 'toast', { text: `Trip #${t.id} paid from the rider’s Flytte Wallet` });
  await rt.broadcast(t.id);
  res.json({ ok: true });
}));

const CASH_CLAIM_MIN = 30;
// Mobile Money / card didn't work out: the rider pays the driver in cash instead.
r.post('/trips/:id/pay-cash', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  if (t.status === 'awaiting_payment') { await payOtherWay(t, 'cash'); return res.json({ ok: true }); }
  if (t.status !== 'completed' || t.payment_status === 'paid' || !['momo', 'card'].includes(t.payment_method)) return bad(res, 'Nothing to pay on this trip.');
  // Right after the trip the two are still together. Later, only the driver can say cash changed hands.
  if (payments.available() && Date.now() - new Date(t.completed_at).getTime() > CASH_CLAIM_MIN * 60e3) {
    return bad(res, 'If you paid cash, ask your driver to mark this trip as paid in their app (Trip history). Or pay now with Mobile Money or your wallet.', 409);
  }
  // This isn't paid yet: the driver, who holds the money, says when they have it.
  const done = await db.one("UPDATE trips SET cash_state = 'claimed', cash_claimed_at = NOW() WHERE id = $1 AND payment_status = 'pending' AND payment_method IN ('momo','card') AND cash_state IS DISTINCT FROM 'claimed' RETURNING id", [t.id]);
  if (done && t.driver_id) {
    const due = `UGX ${(t.fare - (t.discount || 0) + (t.goods_total || 0)).toLocaleString('en-US')}`, name = String(req.user.name || '').split(' ')[0];
    rt.notify(t.driver_id, 'toast', { text: `${name} is paying ${due} in cash. Confirm when you have it.` });
    if (rt.riderAway(t.driver_id)) dtools.push(t.driver_id, { app: 'driver', type: 'cash_claim', tag: `cash-${t.id}`, title: `Did ${name} pay you ${due} in cash?`, body: 'Open Flytte to confirm.', tripId: t.id }, { ttl: 86400 }).catch(() => {});
  }
  await rt.broadcast(t.id);
  res.json({ ok: true, waiting: true });
}));
// The driver says no cash changed hands: the trip is still to be paid, and the rider is told.
r.post('/trips/:id/cash-not-received', auth.requireAuth('driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'driver');
  if (!t) return;
  const no = await db.one("UPDATE trips SET cash_state = 'denied' WHERE id = $1 AND payment_status = 'pending' AND cash_state = 'claimed' RETURNING id", [t.id]);
  if (!no) return bad(res, 'Nothing to confirm on this trip.');
  rt.notify(t.rider_id, 'toast', { text: 'Your driver hasn’t received the cash yet.' });
  await rt.broadcast(t.id);
  res.json({ ok: true });
}));

// The driver confirms the rider paid cash for a trip booked with Mobile Money or card.
r.post('/trips/:id/cash-received', auth.requireAuth('driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'driver');
  if (!t) return;
  let done = null;
  await db.tx(async (tx) => { done = await ledger.settleAsCash(tx, t.id); });
  if (!done) return bad(res, 'Nothing is owed on this trip.');
  rt.notify(t.rider_id, 'toast', { text: `Your driver confirmed your cash payment for trip #${t.id}. Thank you.` });
  await rt.broadcast(t.id);
  res.json({ ok: true });
}));

// ---------- Driver trip actions ----------
async function driverStep(req, res, from, to, extra = '') {
  const t = await ownTrip(req, res, 'driver');
  if (!t) return null;
  if (t.status === to) { res.json({ ok: true }); return null; }   // sent again because the first answer was lost
  if (!from.includes(t.status)) { bad(res, 'Trip is not at that stage.'); return null; }
  const done = await db.one(`UPDATE trips SET status = $1 ${extra} WHERE id = $2 AND driver_id = $3 AND status = $4 RETURNING id`, [to, t.id, req.user.id, t.status]);
  if (!done) { bad(res, 'This trip has already changed. Pull down to refresh.'); return null; }   // cancelled at the same moment
  return t;
}

r.post('/trips/:id/arrived', auth.requireAuth('driver'), wrap(async (req, res) => {
  const t = await driverStep(req, res, ['accepted'], 'arrived', ', arrived_at = NOW()');
  if (!t) return;
  await rt.broadcast(t.id);
  rt.notify(t.rider_id, 'toast', { arrived: true, tripId: t.id, text: t.service === 'errand' ? `${String(req.user.name).split(' ')[0]} is at the shop` : t.service === 'parcel' ? 'Your courier is here' : 'Your ride is here 👋' });
  res.json({ ok: true });
}));

// The rider didn't come out. After the free waiting time the driver can leave; the no-show
// fee goes to the driver from the rider's wallet when the wallet covers it.
// Multi-stop trips: the driver marks each stop done, in order, then drives on to the next one.
r.post('/trips/:id/stop', auth.requireAuth('driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'driver');
  if (!t) return;
  if (t.status !== 'in_progress') return bad(res, 'Start the trip first.');
  const stops = t.stops ? JSON.parse(t.stops) : [];
  const i = stops.findIndex((x) => !x.doneAt);
  if (i < 0) return bad(res, 'There are no more stops on this trip.');
  stops[i].doneAt = new Date().toISOString();
  const ok = await db.one('UPDATE trips SET stops = $1 WHERE id = $2 AND stops = $3 RETURNING id', [JSON.stringify(stops), t.id, t.stops]);
  if (!ok) return bad(res, 'This trip has just changed. Try again.');
  await rt.broadcast(t.id);
  res.json({ ok: true, done: i + 1, left: stops.length - i - 1 });
}));

r.post('/trips/:id/noshow', auth.requireAuth('driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'driver');
  if (!t) return;
  if (t.service === 'errand') return bad(res, 'Errands have no pickup to wait at. Message the customer if something is wrong.');
  if (t.status !== 'arrived' || !t.arrived_at) return bad(res, 'Mark that you have arrived at the pickup first.');
  const s = await getSettings();
  const waited = (Date.now() - new Date(t.arrived_at).getTime()) / 60000;
  if (waited < s.drivers.freeWaitMin) {
    const left = Math.ceil(s.drivers.freeWaitMin - waited);
    return bad(res, `Please wait ${left} more minute${left === 1 ? '' : 's'} for the ${t.passenger ? 'passenger' : 'rider'}.`);
  }
  let fee = 0, done = false;
  await db.tx(async (tx) => {
    const fresh = await tx.one("UPDATE trips SET status = 'cancelled', cancelled_by = 'rider', cancel_reason = 'no_show' WHERE id = $1 AND status = 'arrived' RETURNING id", [t.id]);
    if (!fresh) return;
    done = true;
    await ledger.releaseHold(tx, t.id);
    const want = s.drivers.noShowFee;
    if (want > 0 && t.payment_method === 'business' && t.company_id) {
      fee = await biz.chargeFee(tx, { ...t, driver_id: req.user.id }, want, 'no_show');
      if (fee) await tx.query('UPDATE trips SET no_show_fee = $1 WHERE id = $2', [fee, t.id]);
    } else if (want > 0) {
      const rider = await tx.one('SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE', [t.rider_id]);
      if (rider && rider.wallet_balance >= want) {
        fee = want;
        await tx.query('UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2', [fee, t.rider_id]);
        await tx.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'no_show_fee',$2,$3,'No-show fee: the driver waited at your pickup')", [t.rider_id, -fee, t.id]);
        await tx.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [fee, req.user.id]);
        await tx.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'no_show_fee',$2,$3,'No-show fee from the rider')", [req.user.id, fee, t.id]);
        await tx.query('UPDATE trips SET no_show_fee = $1 WHERE id = $2', [fee, t.id]);
      }
    }
  });
  if (!done) return bad(res, 'This trip has already changed. Pull down to refresh.');
  rt.setDriverFree(req.user.id, t.id);
  dtools.logEvent(req.user.id, t.id, 'no_show');
  const mins = Math.floor(waited);
  rt.notify(t.rider_id, 'toast', { text: fee
    ? `Your driver waited ${mins} minutes and had to leave. A UGX ${fee.toLocaleString()} no-show fee was taken from your wallet.`
    : `Your driver waited ${mins} minutes and had to leave. Book again when you’re ready.` });
  await rt.broadcast(t.id);
  res.json({ ok: true, fee });
}));

// Night-time sharing: when a trip starts late (from the rider's chosen time until 5 am, Kampala time),
// their emergency contact gets the driver, plate and live link. Once per trip, never when the switch is
// off or there's no emergency contact. By SMS when it's set up; if SMS isn't available or fails, the
// rider is told straight away (toast, trip card, lock-screen alert) and can send it on WhatsApp in one tap.
const { inNight } = night;
async function nightShare(tripId) {
  const t = await rt.loadTrip(tripId);
  if (!t || t.night_shared) return null;
  const u = await db.one('SELECT name, emergency_contact, night_share FROM users WHERE id = $1', [t.rider_id]);
  let ns = null; try { ns = JSON.parse(u.night_share || 'null'); } catch {}
  if (!ns || !ns.on || !u.emergency_contact || !inNight(ns.from)) return null;
  const done = await db.one('UPDATE trips SET night_shared = TRUE WHERE id = $1 AND night_shared = FALSE RETURNING id', [tripId]);
  if (!done) return null;
  let status = 'failed', reason = null;
  try {
    if (!sms.enabled()) { status = 'whatsapp'; reason = 'not_set_up'; }
    else {
      try { await sms.send(u.emergency_contact, night.message(t)); status = 'sms'; }
      catch (e) { console.error('night share SMS:', e.message); status = 'whatsapp'; reason = 'sms_error'; }
    }
  } catch (e) { console.error('night share:', e.message); status = 'failed'; reason = 'error'; }
  await db.query('UPDATE trips SET night_share_status = $1, night_share_reason = $2, night_share_at = NOW() WHERE id = $3', [status, reason, tripId]);
  const fresh = await rt.broadcast(tripId);                    // the trip card updates on screen
  if (status !== 'sms' && fresh) rt.nightShareAlert(fresh);   // and a lock-screen alert if Flytte isn't open
  return status;
}

// ---------- "Buy it for me" errands ----------
// The rider can raise the budget until the items are bought (e.g. after a chat about prices).
r.post('/trips/:id/budget', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  if (t.service !== 'errand' || !['requested', 'accepted', 'arrived'].includes(t.status) || t.goods_total != null) return bad(res, 'The budget can’t be changed now.');
  const s = await getSettings();
  const budget = Math.round(Number((req.body || {}).budget));
  if (!(budget >= 1000) || budget > s.errand.maxBudget) return bad(res, `Choose a budget between UGX 1,000 and UGX ${s.errand.maxBudget.toLocaleString()}.`);
  const e = JSON.parse(t.errand);
  if (t.driver_id && budget < e.budget) return bad(res, `Your courier is already shopping with UGX ${e.budget.toLocaleString()}. You can raise the budget, not lower it.`);
  if (t.payment_method === 'wallet') {
    const u = await db.one('SELECT wallet_balance FROM users WHERE id = $1', [t.rider_id]);
    if (u.wallet_balance < t.fare - (t.discount || 0) + budget) return bad(res, 'Your wallet doesn’t cover that budget. Top up first.');
  }
  e.budget = budget;
  let set = null, short = 0;
  await db.tx(async (tx) => {
    const now = await tx.one('SELECT prepaid, fare, discount FROM trips WHERE id = $1 AND goods_total IS NULL AND status = $2 FOR UPDATE', [t.id, t.status]);
    if (!now) return;
    // Paid by Mobile Money already: the wallet adds the difference, so the courier is always covered.
    const more = now.prepaid > 0 ? now.fare - (now.discount || 0) + budget - now.prepaid : 0;
    if (more > 0) {
      const u = await tx.one('SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE', [t.rider_id]);
      if (u.wallet_balance < more) { short = more; return; }
      await tx.query('UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2', [more, t.rider_id]);
      await tx.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'trip_payment',$2,$3,'Added to your errand budget')", [t.rider_id, -more, t.id]);
      await tx.query('UPDATE trips SET prepaid = prepaid + $1 WHERE id = $2', [more, t.id]);
    }
    set = await tx.one('UPDATE trips SET errand = $1 WHERE id = $2 RETURNING id', [JSON.stringify(e), t.id]);
  });
  if (short) return bad(res, `Add UGX ${short.toLocaleString()} to your Flytte Wallet first to raise the budget.`);
  if (!set) return bad(res, 'The budget can’t be changed now.');
  if (t.driver_id) rt.notify(t.driver_id, 'toast', { text: `Budget raised to UGX ${budget.toLocaleString()}` });
  await rt.broadcast(t.id);
  res.json({ ok: true, budget });
}));
// The courier, at the shop: what they spent (never more than the budget) and, optionally, a photo of the receipt.
r.post('/trips/:id/goods', auth.requireAuth('driver'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'driver');
  if (!t) return;
  if (t.service !== 'errand' || !['accepted', 'arrived'].includes(t.status)) return bad(res, 'This trip has no shopping to do now.');
  const e = JSON.parse(t.errand), total = Math.round(Number((req.body || {}).total));
  if (!(total > 0)) return bad(res, 'Enter what you spent, in UGX.');
  if (total > e.budget) return bad(res, `That’s more than the UGX ${e.budget.toLocaleString()} budget. Message the customer to raise it in their app, or leave something out.`);
  const photo = (req.body || {}).photo;
  if (photo) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(photo));
    if (!m) return bad(res, 'The receipt photo must be a JPG or PNG.');
    if (m[2].length > 2.8e6) return bad(res, 'That photo is too large. Try again.');
    await db.query(`INSERT INTO errand_receipts(trip_id, mime, data) VALUES ($1,$2,$3)
      ON CONFLICT (trip_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, created_at = NOW()`, [t.id, m[1], m[2]]);
  }
  const ok = await db.one("UPDATE trips SET goods_total = $1 WHERE id = $2 AND goods_total IS NULL AND status IN ('accepted','arrived') RETURNING id", [total, t.id]);
  if (!ok) return bad(res, 'The items are already recorded for this trip.');
  rt.notify(t.rider_id, 'toast', { text: `Your items are bought: UGX ${total.toLocaleString()}. They’re on the way soon.` });
  await rt.broadcast(t.id);
  res.json({ ok: true, total });
}));
// The receipt photo, for the rider and the courier on that trip.
r.get('/trips/:id/receipt-photo', auth.requireAuth('rider', 'driver', 'admin'), wrap(async (req, res) => {
  const t = await db.one('SELECT rider_id, driver_id FROM trips WHERE id = $1', [Number(req.params.id)]);
  if (!t || (req.user.role !== 'admin' && t.rider_id !== req.user.id && t.driver_id !== req.user.id)) return bad(res, 'Not your trip.', 403);
  const r0 = await db.one('SELECT mime, data FROM errand_receipts WHERE trip_id = $1', [Number(req.params.id)]);
  if (!r0) return bad(res, 'No receipt photo.', 404);
  res.set('Cache-Control', 'private, max-age=3600').type(r0.mime).send(Buffer.from(r0.data, 'base64'));
}));

// Guesses at a rider's PIN or a delivery code are limited: 4 digits are quick to try out otherwise.
const codeTries = limit(12, 10 * 60e3, (req) => 'user:' + req.user.id);
r.post('/trips/:id/start', auth.requireAuth('driver'), codeTries, wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'driver');
  if (!t) return;
  if (t.status === 'in_progress') return res.json({ ok: true });   // sent again because the first answer was lost
  if (!['accepted', 'arrived'].includes(t.status)) return bad(res, 'Trip is not at that stage.');
  if (t.service === 'errand') {
    // Nobody waits at the shop: no PIN. The goods must be bought (and their cost entered) first.
    if (t.goods_total == null) return bad(res, 'Enter what you spent on the items first.');
  } else if (String((req.body || {}).pin || '').trim() !== t.pin) return bad(res, 'Wrong PIN. Ask the rider for the 4-digit PIN in their app.');
  const started = await db.one("UPDATE trips SET status = 'in_progress', started_at = NOW() WHERE id = $1 AND driver_id = $2 AND status = $3 RETURNING id", [t.id, req.user.id, t.status]);
  if (!started) return bad(res, 'This trip has already changed. Pull down to refresh.');
  await rt.broadcast(t.id);
  nightShare(t.id).catch(async (e) => {
    console.error('night share:', e.message);
    // Claimed but not recorded: mark it failed so the rider still gets the WhatsApp card.
    await db.query("UPDATE trips SET night_share_status = 'failed', night_share_reason = 'error', night_share_at = NOW() WHERE id = $1 AND night_shared = TRUE AND night_share_status IS NULL", [t.id]).catch(() => {});
    rt.broadcast(t.id).catch(() => {});
  });
  res.json({ ok: true });
}));

// The rider tapped "Send on WhatsApp" for their night trip: noted for the trip screen and admin counts.
r.post('/trips/:id/night-share/opened', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  if (!t.night_share_status || t.night_share_status === 'sms') return bad(res, 'This trip was already shared.');
  await db.query('UPDATE trips SET night_share_opened_at = COALESCE(night_share_opened_at, NOW()) WHERE id = $1', [t.id]);
  await rt.broadcast(t.id);
  res.json({ ok: true });
}));

r.post('/trips/:id/complete', auth.requireAuth('driver'), codeTries, wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'driver');
  if (!t) return;
  if (t.status === 'completed') return res.json({ ok: true });   // sent again because the first answer was lost
  if (t.status !== 'in_progress') return bad(res, 'Start the trip first.');
  if (t.drop_code && String((req.body || {}).code || '').trim() !== t.drop_code) {
    return bad(res, 'Wrong delivery code. Ask the recipient for the 4-digit code the sender shared with them.');
  }
  let settled, bonuses = [], fresh;
  await db.tx(async (tx) => {
    fresh = await tx.one("UPDATE trips SET status = 'completed', completed_at = NOW() WHERE id = $1 AND status = 'in_progress' RETURNING *", [t.id]);
    if (fresh) { settled = await ledger.settleCompletedTrip(tx, fresh); bonuses = await dtools.payBonuses(tx, req.user.id); }
  });
  if (!fresh) {   // a second tap at the same moment (all done already: no second payment prompt), or the trip was cancelled
    const now = await db.one('SELECT status FROM trips WHERE id = $1', [t.id]);
    return now.status === 'completed' ? res.json({ ok: true }) : bad(res, 'This trip has already changed. Pull down to refresh.');
  }
  rt.setDriverFree(req.user.id, t.id);
  review.afterTrip({ ...t, driver_id: req.user.id }).catch(() => {});
  if (t.plan_id) require('./school').afterCompleted({ ...t, driver_id: req.user.id }).catch(console.error);
  if (t.company_id && t.payment_method === 'business') biz.notifyLow({ id: t.company_id }).catch(() => {});
  const prompt = payments.autoPrompt({ ...t, payment_status: 'pending' }).catch((e) => console.error('auto prompt', e.message));   // the Mobile Money PIN prompt, straight away
  await rt.broadcast(t.id);
  prompt.then(() => (payments.autoPrompts(t) ? rt.broadcast(t.id) : null)).catch(() => {});
  places.learnFromTrip(t.id).catch((e) => console.error('learn places:', e.message));
  for (const b of bonuses) rt.notify(req.user.id, 'toast', { text: `🎉 Bonus reached: ${b.title}. UGX ${b.reward.toLocaleString()} added to your balance.` });
  if (settled && settled.referral && settled.referral.referrerReward) {
    rt.notify(settled.referral.referrerId, 'toast', { text: `🎉 Your friend took their first Flytte trip. UGX ${settled.referral.referrerReward.toLocaleString()} added to your wallet.` });
  }
  res.json({ ok: true });
}));

// ---------- Place search: Kampala landmarks, places riders use, then OpenStreetMap (src/places.js) ----------
r.get('/places/search', auth.requireAuth(), limit(90, 60e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  const near = Number.isFinite(lat) && Number.isFinite(lng) && lat > -1.5 && lat < 4.3 && lng > 29.5 && lng < 35.1 ? { lat, lng } : undefined;
  res.json(await places.search(String(req.query.q || '').slice(0, 100), near));
}));

// ---------- Tips ----------
r.post('/trips/:id/tip', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  if (t.status !== 'completed' || !t.driver_id) return bad(res, 'You can tip after the trip.');
  if (t.tip) return bad(res, 'You already tipped on this trip. Thank you!');
  const amount = Math.round(Number(req.body.amount));
  const method = req.body.method === 'wallet' ? 'wallet' : 'cash';
  if (!(amount >= 500 && amount <= 50000)) return bad(res, 'Tips are between UGX 500 and 50,000.');
  if (method === 'wallet' && walletlock.needsPass(req.user, req.body.walletPass)) return walletLocked(res, req.user);
  let out;
  await db.tx(async (tx) => { out = await ledger.tipDriver(tx, t, amount, method); });
  if (out.error) return bad(res, out.error);
  rt.notify(t.driver_id, 'toast', { text: `${String(req.user.name).split(' ')[0]} tipped you UGX ${amount.toLocaleString()}${method === 'cash' ? ' in cash' : ''}` });
  await rt.broadcast(t.id);
  res.json({ ok: true });
}));

// ---------- Scheduled rides ----------
r.get('/trips/upcoming', auth.requireAuth('rider'), wrap(async (req, res) => {
  const { rows } = await db.query("SELECT id FROM trips WHERE rider_id = $1 AND status = 'scheduled' ORDER BY scheduled_for", [req.user.id]);
  res.json((await rt.loadTrips(rows.map((x) => x.id))).map((t) => rt.view(t, 'rider')));
}));

// ---------- Invite friends & Flytte Rewards ----------
r.get('/me/growth', auth.requireAuth('rider'), wrap(async (req, res) => {
  const s = await getSettings();
  const code = await growth.ensureReferralCode(req.user);
  const friends = await db.one('SELECT COUNT(*)::int AS joined, COUNT(*) FILTER (WHERE referral_rewarded)::int AS rode FROM users WHERE referred_by = $1', [req.user.id]);
  const earned = await db.one("SELECT COALESCE(SUM(amount),0)::int AS n FROM transactions WHERE user_id = $1 AND type = 'reward' AND note LIKE 'Invite reward%'", [req.user.id]);
  const u = await db.one('SELECT points, lifetime_points FROM users WHERE id = $1', [req.user.id]);
  // Points history: what each trip earned, and each redemption.
  const { rows: earnedRows } = await db.query(`SELECT id, service, drop_address, points_earned, created_at FROM trips
    WHERE rider_id = $1 AND status = 'completed' AND points_earned > 0 ORDER BY id DESC LIMIT 12`, [req.user.id]);
  const { rows: spentRows } = await db.query(`SELECT amount, note, created_at FROM transactions WHERE user_id = $1 AND note LIKE 'Flytte Rewards:%' ORDER BY id DESC LIMIT 12`, [req.user.id]);
  const history = [
    ...earnedRows.map((t) => ({ kind: 'earn', points: t.points_earned, service: t.service, to: t.drop_address, at: t.created_at })),
    ...spentRows.map((x) => ({ kind: 'redeem', points: -(parseInt((/(\d+) points/.exec(x.note) || [])[1], 10) || 0), value: x.amount, at: x.created_at })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 12);
  res.json({
    code, link: `${baseUrl(req)}/?ref=${code}`, friends, earned: earned.n,
    referral: s.growth.referral, rewards: s.growth.rewards,
    points: u.points, lifetimePoints: u.lifetime_points, tier: growth.tier(u.lifetime_points),
    tiers: [{ name: 'Bronze', at: 0 }, { name: 'Silver', at: 100 }, { name: 'Gold', at: 300 }], history,
    firstRide: s.growth.firstRide.enabled && await growth.firstRideEligible(req.user.id) ? s.growth.firstRide : null,
  });
}));

r.post('/rewards/redeem', auth.requireAuth('rider'), wrap(async (req, res) => {
  const s = await getSettings();
  const rw = s.growth.rewards;
  if (!rw.enabled) return bad(res, 'Rewards are paused right now.');
  let out;
  await db.tx(async (tx) => {
    const u = await tx.one('SELECT points FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    if (u.points < rw.redeemPoints) { out = { error: `You need ${rw.redeemPoints} points to redeem.` }; return; }
    await tx.query('UPDATE users SET points = points - $1 WHERE id = $2', [rw.redeemPoints, req.user.id]);
    await growth.credit(tx, req.user.id, rw.redeemValue, `Flytte Rewards: ${rw.redeemPoints} points`);
    out = { ok: true, points: u.points - rw.redeemPoints };
  });
  if (out.error) return bad(res, out.error);
  const u = await db.one('SELECT wallet_balance FROM users WHERE id = $1', [req.user.id]);
  res.json({ ...out, walletBalance: u.wallet_balance });
}));

// ---------- Flytte Pass ----------
r.get('/me/pass', auth.requireAuth('rider'), wrap(async (req, res) => res.json(await pass.summary(req.user.id))));
r.post('/me/pass/buy', auth.requireAuth('rider'), limit(10, 3600e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const s = await getSettings();
  if (!s.pass.enabled) return bad(res, 'Flytte Pass isn’t available right now.');
  if ((req.body || {}).method === 'momo') {
    let out;
    const pick = await payments.chosenPhone(req.user, req.body);
    if (pick.error) return bad(res, pick.error);
    try { out = await payments.createCheckout({ user: req.user, amount: s.pass.price, purpose: 'pass', method: 'momo', baseUrl: baseUrl(req), phone: pick.phone }); }
    catch (e) { if (e instanceof payments.PaymentsUnavailable) return bad(res, e.message, 503); throw e; }
    return res.json({ ...out, pass: out.demo ? await pass.summary(req.user.id) : undefined });
  }
  if (walletlock.needsPass(req.user, (req.body || {}).walletPass)) return walletLocked(res, req.user);
  const out = await pass.buyWithWallet(req.user.id);
  if (out.error) return bad(res, out.error);
  res.json({ ok: true, pass: await pass.summary(req.user.id) });
}));
r.post('/me/pass/renew', auth.requireAuth('rider'), wrap(async (req, res) => {
  const p = await pass.active(req.user.id);
  if (!p) return bad(res, 'You don’t have a Flytte Pass right now.');
  await db.query('UPDATE passes SET auto_renew = $1 WHERE id = $2', [(req.body || {}).on !== false, p.id]);
  res.json(await pass.summary(req.user.id));
}));

// ---------- Wallet ----------
r.get('/wallet', auth.requireAuth(), wrap(async (req, res) => {
  const { rows } = await db.query('SELECT type, amount, note, trip_id, created_at FROM transactions WHERE user_id = $1 ORDER BY id DESC LIMIT 40', [req.user.id]);
  res.json({ balance: req.user.wallet_balance, transactions: rows });
}));

r.post('/wallet/topup', auth.requireAuth('rider'), limit(10, 10 * 60e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const amount = Math.round(Number(req.body.amount));
  if (!(amount >= 1000 && amount <= 2000000)) return bad(res, 'Top up between UGX 1,000 and 2,000,000.');
  const method = req.body.method === 'card' ? 'card' : 'momo';
  let out;
  const pick = await payments.chosenPhone(req.user, req.body);
  if (pick.error) return bad(res, pick.error);
  try { out = await payments.createCheckout({ user: req.user, amount, purpose: 'topup', method, baseUrl: baseUrl(req), phone: pick.phone }); }
  catch (e) { if (e instanceof payments.PaymentsUnavailable) return bad(res, e.message, 503); throw e; }
  const u = await db.one('SELECT wallet_balance FROM users WHERE id = $1', [req.user.id]);
  res.json({ ...out, balance: u.wallet_balance });
}));

// ---------- Payments (Flutterwave) ----------
const paidText = (p) => p.purpose === 'capital' ? `UGX ${Number(p.amount).toLocaleString()} added to Flytte` : p.purpose === 'pass' ? 'Your Flytte Pass is active.' : p.purpose === 'company_topup' ? `UGX ${Number(p.amount).toLocaleString()} added to the company wallet` : p.purpose === 'split'
  ? `${p.payer_name || 'A friend'} paid their share. UGX ${Number(p.amount).toLocaleString()} is in your Flytte Wallet.` : p.outcome === 'wallet' ? `UGX ${Number(p.amount).toLocaleString()} is in your Flytte Wallet.` : 'Payment received';
// A Mobile Money payment just went through: update the trip and tell the person.
async function paymentSettled(p) {
  if (p.trip_id) {
    // The rider said cash, then the Mobile Money request went through after all: nobody should hand over cash too.
    if (p.purpose === 'trip') {
      const c = await db.one("UPDATE trips SET cash_state = NULL WHERE id = $1 AND payment_status = 'paid' AND payment_method <> 'cash' AND cash_state IS NOT NULL RETURNING driver_id", [p.trip_id]).catch(() => null);
      if (c && c.driver_id) rt.notify(c.driver_id, 'toast', { text: 'Paid by Mobile Money. Don’t take cash for this trip.' });
    }
    if (p.outcome === 'held') await startPaid(p.trip_id).catch((e) => console.error('paid booking', e.message));
    else await rt.broadcast(p.trip_id).catch(() => {});
  }
  if (p.purpose === 'capital') await company.added(p).catch((e) => console.error('money added', e.message));
  rt.notify(p.user_id, 'toast', { text: paidText(p) });
  rt.notify(p.user_id, 'payment:update', { txRef: p.tx_ref, status: 'successful', purpose: p.purpose });
}
r.paymentSettled = paymentSettled;
payments.onTripPaymentFailed((id) => rt.broadcast(id).catch(() => {}));
// A Relworx payout finished: tell the driver (and refresh admin).
function payoutSettled(w) {
  rt.notify(w.driver_id, 'toast', { text: w.status === 'paid' ? `UGX ${Number(payouts.net(w)).toLocaleString()} sent to your Mobile Money 💸` : 'Your cash out didn’t go through. The money is back in your balance.' });
  rt.notify(w.driver_id, 'earnings:update', { withdrawalId: w.id, status: w.status });
  rt.io.to('admin').emit('admin:withdrawal', w);
}
r.payoutSettled = payoutSettled;

// Relworx calls this when a payout (send payment) succeeds or fails. As with payments, the body is never
// trusted: we look the payout up by our reference and ask Relworx. Always 200 so Relworx stops retrying.
r.post('/payments/relworx/payout', limit(300, 60e3), wrap(async (req, res) => {
  const ref = String((req.body || {}).customer_reference || '').slice(0, 80);
  await payouts.checkRef(ref, payoutSettled).catch((e) => console.error('relworx payout webhook', e.message));
  await company.checkRef(ref).catch((e) => console.error('relworx payout webhook', e.message));
  res.json({ ok: true });
}));
r.supportPhoneNow = async () => supportPhone(await getSettings()) || '';   // for the company page

// The app (or the split page) waits on this after a Mobile Money prompt is sent. The reference is the
// secret: it's long and random, and only says how that one payment went. Relworx is asked at most every
// few seconds per payment.
const lastCheck = new Map();
setInterval(() => { const t = Date.now() - 60e3; for (const [k, v] of lastCheck) if (v < t) lastCheck.delete(k); }, 60e3).unref();
r.get('/payments/:ref/status', limit(120, 10 * 60e3, (req) => 'ref:' + req.params.ref), wrap(async (req, res) => {
  const ref = String(req.params.ref || '').slice(0, 80);
  if (!/^FLY-(TOP|TRP|DBT|SPL|PAS|BIZ|CAP)-\d+-[0-9a-f]{8}$/.test(ref)) return bad(res, 'Payment not found.', 404);
  let p = await db.one('SELECT * FROM payments WHERE tx_ref = $1', [ref]);
  if (!p) return bad(res, 'Payment not found.', 404);
  if (p.status === 'pending' && Date.now() - (lastCheck.get(ref) || 0) > 3000) {
    lastCheck.set(ref, Date.now());
    const out = await payments.verifyAndApply(ref);
    if (out.ok && out.payment && out.payment.newly) await paymentSettled(out.payment);
    p = await db.one('SELECT * FROM payments WHERE tx_ref = $1', [ref]);
  }
  const status = p.status === 'successful' ? 'successful' : ['failed', 'expired'].includes(p.status) ? 'failed' : 'pending';
  res.json({ status, purpose: p.purpose, amount: p.amount,
    message: status === 'failed' ? (p.status === 'expired' ? 'The prompt wasn’t answered in time. Try again.' : 'The payment didn’t go through. Check your balance and PIN, then try again.') : undefined });
}));

// Relworx calls this when a payment succeeds or fails. We never trust the body: we look the payment up
// and ask Relworx ourselves. Always answer 200 so Relworx stops retrying.
r.post('/payments/relworx/webhook', limit(300, 60e3), wrap(async (req, res) => {
  const ref = String((req.body || {}).customer_reference || '').slice(0, 80);
  if (/^FLY-(TOP|TRP|DBT|SPL|PAS|BIZ|CAP)-\d+-[0-9a-f]{8}$/.test(ref)) {
    const out = await payments.verifyAndApply(ref).catch((e) => { console.error('relworx webhook', e.message); return null; });
    if (out && out.ok && out.payment && out.payment.newly) await paymentSettled(out.payment);
  }
  res.json({ ok: true });
}));

// ---------- Split the fare ----------
// The rider shares a link; each friend pays an equal share by Mobile Money, which lands in the rider's
// Flytte Wallet. The trip itself is paid as usual, so the driver is never waiting on several people.
const splitShare = (amount, people) => Math.ceil(amount / people / 100) * 100;
r.post('/trips/:id/split', auth.requireAuth('rider'), wrap(async (req, res) => {
  const t = await ownTrip(req, res, 'rider');
  if (!t) return;
  if (!payments.available()) return bad(res, 'Splitting needs Mobile Money, which isn’t available yet.', 503);
  if (['parcel', 'errand'].includes(t.service)) return bad(res, 'Only rides can be split.');
  if (!['accepted', 'arrived', 'in_progress', 'completed'].includes(t.status) || t.payment_status === 'paid') return bad(res, 'This trip can’t be split now.');
  const people = Math.round(Number((req.body || {}).people));
  if (!(people >= 2 && people <= 4)) return bad(res, 'Split between 2 and 4 people.');
  const old = await db.one('SELECT * FROM fare_splits WHERE trip_id = $1', [t.id]);
  if (old && people - 1 < old.paid) return bad(res, `${old.paid} friend${old.paid > 1 ? 's have' : ' has'} already paid. Split between at least ${old.paid + 1} people.`);
  const share = old && old.paid ? old.share : splitShare(t.fare - (t.discount || 0), people);   // never change a share someone already paid
  const token = old ? old.token : crypto.randomBytes(12).toString('base64url');
  await db.query(`INSERT INTO fare_splits(trip_id, rider_id, token, people, share) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (trip_id) DO UPDATE SET people = EXCLUDED.people, share = EXCLUDED.share`, [t.id, req.user.id, token, people, share]);
  await rt.broadcast(t.id);
  res.json({ token, url: `${baseUrl(req)}/split/${token}`, people, share, paid: old ? old.paid : 0 });
}));
async function splitByToken(token) {
  return db.one(`SELECT fs.*, t.status AS trip_status, t.service, t.pickup_address, t.drop_address, t.payment_status, u.name AS rider_name
    FROM fare_splits fs JOIN trips t ON t.id = fs.trip_id JOIN users u ON u.id = fs.rider_id WHERE fs.token = $1`, [String(token || '').slice(0, 40)]);
}
const splitOpen = (sp) => sp.paid < sp.people - 1 && !['cancelled', 'no_drivers'].includes(sp.trip_status);
r.get('/split/:token', wrap(async (req, res) => {
  const sp = await splitByToken(req.params.token);
  if (!sp) return bad(res, 'This link isn’t valid any more.', 404);
  res.json({ name: String(sp.rider_name || '').split(' ')[0], service: sp.service, from: sp.pickup_address, to: sp.drop_address,
    share: sp.share, people: sp.people, paid: sp.paid, open: splitOpen(sp), payments: payments.available() });
}));
r.post('/split/:token/pay', limit(10, 10 * 60e3), wrap(async (req, res) => {
  const sp = await splitByToken(req.params.token);
  if (!sp) return bad(res, 'This link isn’t valid any more.', 404);
  if (!splitOpen(sp)) return bad(res, 'Everyone has already paid their share. Thank you.');
  const name = clean((req.body || {}).name, 60), phone = auth.normalizePhone((req.body || {}).phone);
  if (name.length < 2) return bad(res, 'Enter your name.');
  if (!phone) return bad(res, 'Enter your Mobile Money number, e.g. 0772 123456.');
  const rider = await db.one('SELECT * FROM users WHERE id = $1', [sp.rider_id]);
  let out;
  try { out = await payments.createCheckout({ user: rider, amount: sp.share, purpose: 'split', tripId: sp.trip_id, method: 'momo', baseUrl: baseUrl(req), payer: { name, phone } }); }
  catch (e) { if (e instanceof payments.PaymentsUnavailable) return bad(res, e.message, 503); throw e; }
  if (out.demo) { rt.notify(sp.rider_id, 'toast', { text: paidText({ purpose: 'split', payer_name: name, amount: sp.share }) }); await rt.broadcast(sp.trip_id); }
  res.json(out);
}));

// The payer comes back from a card checkout: Flutterwave sends them to GET /payments/callback?tx_ref=…,
// Relworx POSTs to /payments/relworx/return (its "Auto Return"). Either way we ask the provider ourselves.
async function paymentReturn(ref, req, res) {
  const code = req.method === 'POST' || /relworx/.test(req.path) ? 303 : 302;   // after a POST, the browser must come back with a GET
  ref = String(ref || '').slice(0, 80);
  const result = /^(?:FLY|KWT)-(TOP|TRP|DBT|SPL|PAS|BIZ|CAP)-\d+-[0-9a-f]{8}$/.test(ref) ? await payments.verifyAndApply(ref) : { ok: false };
  const p = ref && await db.one('SELECT * FROM payments WHERE tx_ref = $1', [ref]);
  if (p && result.ok && result.payment && result.payment.newly) await paymentSettled(p);
  const outcome = result.ok ? 'success' : (result.reason === 'unreachable' || result.reason === 'pending' ? 'pending' : 'failed');
  if (p && p.purpose === 'split') {
    const sp = await db.one('SELECT token FROM fare_splits WHERE trip_id = $1', [p.trip_id]);
    return res.redirect(code, `/split/${sp ? sp.token : ''}?payment=${outcome}`);
  }
  res.redirect(code, `${p && p.purpose === 'debt' ? '/driver' : p && ['company', 'company_topup'].includes(p.purpose) ? '/business' : '/'}?payment=${outcome}`);
}
r.get('/payments/callback', wrap(async (req, res) => paymentReturn(req.query.tx_ref, req, res)));
r.all('/payments/relworx/return', limit(60, 60e3), express.urlencoded({ extended: false, limit: '16kb' }), wrap(async (req, res) => {
  const b = req.body || {};
  return paymentReturn(b.customer_reference || req.query.customer_reference || req.query.reference, req, res);
}));

// "Check the number before prompting": the name Mobile Money has for a number, shortened to a first name
// and initials ("John D.") so the payer can tell the prompt goes to the right person.
const shortName = (n) => {
  const parts = String(n || '').trim().split(/\s+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  return parts.length ? [parts[0], ...parts.slice(1).map((w) => w.charAt(0) + '.')].join(' ') : null;
};
r.post('/payments/momo-name', auth.requireAuth(), limit(20, 60 * 60e3, (req) => 'u' + req.user.id), wrap(async (req, res) => {
  const d = String((req.body || {}).phone || '').replace(/\D/g, '').replace(/^256/, '').replace(/^0/, '');
  const out = await payments.momoName('+256' + d);
  res.json(out.invalid ? { invalid: true } : { name: shortName(out.name) });
}));

r.post('/payments/webhook', wrap(async (req, res) => {
  if (!payments.webhookAuthentic(req)) return res.status(401).end();
  const ref = req.body && req.body.data && String(req.body.data.tx_ref || '');
  if (ref && /^(?:FLY|KWT)-(TOP|TRP|DBT|SPL|PAS|BIZ|CAP)-\d+-[0-9a-f]{8}$/.test(ref)) {
    const result = await payments.verifyAndApply(ref);
    const p = await db.one('SELECT * FROM payments WHERE tx_ref = $1', [ref]);
    if (p && result.ok) {
      if (p.trip_id) await rt.broadcast(p.trip_id);
      rt.notify(p.user_id, 'toast', { text: paidText(p) });
    }
  }
  res.status(200).end();
}));

// ---------- Driver money ----------
// When riders book most (all of Flytte, last 4 weeks): the same for every driver, so worked out at most every 10 minutes.
let busy = { at: 0, rows: null };
function busyHours() {
  if (!busy.rows || Date.now() - busy.at > 10 * 60e3) {
    const rows = db.query(`SELECT EXTRACT(HOUR FROM created_at AT TIME ZONE 'Africa/Kampala')::int AS h, COUNT(*)::int AS n
      FROM trips WHERE created_at > NOW() - INTERVAL '28 days' AND status IN ('completed','no_drivers','cancelled','in_progress','accepted','arrived','requested')
      GROUP BY 1 ORDER BY n DESC LIMIT 3`).then((x) => x.rows);
    busy = { at: Date.now(), rows };
    rows.catch(() => { busy = { at: 0, rows: null }; });   // ask again next time
  }
  return busy.rows;
}
const todayKla = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
// What a driver earned, by day (Kampala time). The one place this is worked out, so the home screen, the Earnings
// page and the statement always agree: fares less commission, tips, late-cancel and no-show fees, and bonuses.
// Fees and bonuses are read from the driver's own account, so ones paid by Flytte or a company count too.
const FEE_TYPES = "('cancel_fee','no_show_fee')";
const KLA_DAY = (col) => `to_char(${col} AT TIME ZONE 'Africa/Kampala', 'YYYY-MM-DD')`;
const EARN_KEYS = ['trips', 'fare', 'discount', 'commission', 'tips', 'cash', 'noShowFees', 'cancelFees', 'bonuses'];
const dayStart = (back) => new Date(Date.parse(todayKla() + 'T00:00:00Z') - 3 * 3600e3 - back * 86400e3);
const addUp = (rows) => {
  const t = Object.fromEntries(EARN_KEYS.map((k) => [k, rows.reduce((a, x) => a + (x[k] || 0), 0)]));
  return { ...t, fees: t.noShowFees + t.cancelFees, earning: t.fare - t.commission + t.tips + t.noShowFees + t.cancelFees + t.bonuses };
};
async function earnedByDay(driverId, from, to = new Date()) {
  const [a, b] = await Promise.all([
    db.query(`SELECT ${KLA_DAY('completed_at')} AS day, COUNT(*)::int AS trips, COALESCE(SUM(fare),0)::int AS fare, COALESCE(SUM(discount),0)::int AS discount,
        COALESCE(SUM(commission),0)::int AS commission, COALESCE(SUM(tip),0)::int AS tips, COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN fare - COALESCE(discount,0) ELSE 0 END),0)::int AS cash
      FROM trips WHERE driver_id = $1 AND status = 'completed' AND completed_at >= $2 AND completed_at <= $3 GROUP BY 1`, [driverId, from, to]),
    db.query(`SELECT ${KLA_DAY('created_at')} AS day, COALESCE(SUM(CASE WHEN type = 'no_show_fee' THEN amount ELSE 0 END),0)::int AS "noShowFees",
        COALESCE(SUM(CASE WHEN type = 'cancel_fee' THEN amount ELSE 0 END),0)::int AS "cancelFees", COALESCE(SUM(CASE WHEN type = 'bonus' THEN amount ELSE 0 END),0)::int AS bonuses
      FROM transactions WHERE user_id = $1 AND type IN ('bonus','cancel_fee','no_show_fee') AND created_at >= $2 AND created_at <= $3 GROUP BY 1`, [driverId, from, to]),
  ]);
  const days = {};
  for (const x of [...a.rows, ...b.rows]) days[x.day] = { ...days[x.day], ...x };
  return days;
}
// The last N days, today included, with every day listed, and the same stretch just before it to compare with.
async function earnedPeriod(driverId, n) {
  const since = dayStart(n - 1), week = n * 86400e3;
  const [now, was] = await Promise.all([earnedByDay(driverId, since), earnedByDay(driverId, new Date(since - week), new Date(Date.now() - week))]);
  const days = Array.from({ length: n }, (_, i) => new Date(since.getTime() + 3 * 3600e3 + i * 86400e3).toISOString().slice(0, 10))
    .map((day) => { const t = addUp([now[day] || {}]); return { day, trips: t.trips, net: t.earning }; });
  const before = addUp(Object.values(was));
  return { since, days, today: addUp([now[todayKla()] || {}]), totals: addUp(Object.values(now)), before: { trips: before.trips, net: before.earning } };
}

r.get('/driver/earnings', auth.requireAuth('driver'), wrap(async (req, res) => {
  const id = req.user.id, s = await getSettings();
  const [d, p, tx, wd, all, hours, q] = await Promise.all([
    db.one('SELECT earnings_balance, momo_number FROM drivers WHERE user_id = $1', [id]),
    earnedPeriod(id, 7),
    db.query('SELECT type, amount, note, trip_id, created_at FROM transactions WHERE user_id = $1 ORDER BY id DESC LIMIT 40', [id]),
    db.query('SELECT id, amount, driver_fee, status, created_at FROM withdrawals WHERE driver_id = $1 ORDER BY id DESC LIMIT 10', [id]),
    db.one("SELECT COUNT(*)::int AS trips FROM trips WHERE driver_id = $1 AND status = 'completed'", [id]),
    busyHours(),
    payouts.quote(db, id, 0, s.cashoutFee),
  ]);
  const t = p.totals, withNet = (x) => ({ ...x, net: x.earning });
  // Weekly summary: against the 7 days before, and when riders book most (all of Flytte, last 4 weeks).
  const summary = { prevWeek: p.before, busyHours: hours.map((x) => ({ hour: x.h, trips: x.n })).sort((a, z) => a.hour - z.hour), avgTrip: t.trips ? Math.round(t.earning / t.trips) : 0 };
  res.json({ summary, balance: d.earnings_balance, momoNumber: d.momo_number, today: withNet(p.today), week: withNet(t), days: p.days, cashWeek: t.cash, commissionWeek: t.commission,
    allTrips: all.trips, transactions: tx.rows, withdrawals: wd.rows, cashoutFee: { pct: q.pct, fixed: q.fixed, freeLeft: q.freeLeft, freePerWeek: s.cashoutFee.freePerWeek } });
}));


// Everything the driver home screen needs beyond the trip itself.
r.get('/driver/overview', auth.requireAuth('driver'), wrap(async (req, res) => {
  const s = await getSettings();
  const d = await db.one('SELECT earnings_balance, home_lat, home_lng, home_address, home_uses_day, home_uses, vehicle_type, approved_at FROM drivers WHERE user_id = $1', [req.user.id]);
  const used = d.home_uses_day === todayKla() ? d.home_uses : 0;
  const lim = dtools.debtLimit(s, d);
  const live = rt.driverState(req.user.id);
  res.json({
    stats: await dtools.stats(req.user.id),
    bonuses: await dtools.bonusProgress(req.user.id),
    docs: await dtools.docAlerts(req.user.id),
    balance: d.earnings_balance,
    owed: Math.max(0, -d.earnings_balance),
    debtLimit: lim,
    newDriverLimit: dtools.isNewDriver(s, d) && lim === s.drivers.debtNew ? { days: s.drivers.newDays, until: new Date(new Date(d.approved_at).getTime() + s.drivers.newDays * 86400e3).toISOString() } : null,
    cashPaused: lim > 0 && d.earnings_balance <= -lim,
    home: live.home,
    savedHome: d.home_lat != null ? { lat: d.home_lat, lng: d.home_lng, address: d.home_address } : null,
    homeUsesLeft: Math.max(0, s.drivers.headingHomePerDay - used),
    homePerDay: s.drivers.headingHomePerDay,
    push: await dtools.hasPush(req.user.id),
  });
}));

// Heading home: only trips that take the driver towards a chosen place.
r.post('/driver/home', auth.requireAuth('driver'), wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.on) { rt.setHome(req.user.id, null); return res.json({ ok: true, home: null }); }
  const s = await getSettings();
  if (s.drivers.headingHomePerDay <= 0) return bad(res, 'Heading home isn’t available right now.');
  if (!rt.driverState(req.user.id).online) return bad(res, 'Go online first, then switch on Heading home.');
  const d = await db.one('SELECT home_lat, home_lng, home_address, home_uses_day, home_uses FROM drivers WHERE user_id = $1', [req.user.id]);
  const place = point(b.place) || (d.home_lat != null ? { lat: d.home_lat, lng: d.home_lng, address: d.home_address } : null);
  if (!place) return bad(res, 'Choose where you’re heading.');
  const used = d.home_uses_day === todayKla() ? d.home_uses : 0;
  if (used >= s.drivers.headingHomePerDay) return bad(res, `You can use Heading home ${s.drivers.headingHomePerDay} time${s.drivers.headingHomePerDay === 1 ? '' : 's'} a day. It resets at midnight.`);
  await db.query('UPDATE drivers SET home_lat = $1, home_lng = $2, home_address = $3, home_uses_day = $4, home_uses = $5 WHERE user_id = $6',
    [place.lat, place.lng, place.address, todayKla(), used + 1, req.user.id]);
  rt.setHome(req.user.id, place);
  res.json({ ok: true, home: place, usesLeft: s.drivers.headingHomePerDay - used - 1 });
}));

// Trip-by-trip earnings for a period, for the breakdown and the statement.
r.get('/driver/trips', auth.requireAuth('driver'), wrap(async (req, res) => {
  const id = req.user.id, days = [1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
  // The newest 300 for the screen; ?all=1 brings every one (statement and download). Totals never depend on this.
  const limit = req.query.all ? 5000 : 300;
  const p = await earnedPeriod(id, days), since = p.since;
  const cols = 't.id, t.service, t.payment_method, t.payment_status, t.fare, t.discount, t.commission, t.tip, t.tip_method, t.pickup_address, t.drop_address, t.distance_km';
  const [{ rows: done }, { rows: fees }, { rows: bon }] = await Promise.all([
    db.query(`SELECT ${cols}, t.completed_at AS at FROM trips t WHERE t.driver_id = $1 AND t.status = 'completed' AND t.completed_at >= $2 ORDER BY t.completed_at DESC LIMIT ${limit + 1}`, [id, since]),
    db.query(`SELECT ${cols}, x.created_at AS at, x.amount AS fee, x.type AS fee_type FROM transactions x JOIN trips t ON t.id = x.trip_id
      WHERE x.user_id = $1 AND x.type IN ${FEE_TYPES} AND x.amount > 0 AND x.created_at >= $2 ORDER BY x.id DESC LIMIT ${limit}`, [id, since]),
    db.query("SELECT amount, note, created_at FROM transactions WHERE user_id = $1 AND type = 'bonus' AND created_at >= $2 ORDER BY id DESC", [id, since]),
  ]);
  const more = done.length > limit;
  const trips = [...done.slice(0, limit), ...fees].map((x) => {
    const noShow = !!x.fee, miss = x.fee_type === 'no_show_fee';
    return {
      id: x.id, at: x.at, service: x.service, method: x.payment_method, noShow, paid: noShow || x.payment_status === 'paid',
      from: x.pickup_address, to: x.drop_address, km: x.distance_km,
      fare: noShow ? 0 : x.fare, discount: noShow ? 0 : x.discount || 0, commission: noShow ? 0 : x.commission || 0,
      tip: noShow ? 0 : x.tip || 0, tipMethod: x.tip_method, noShowFee: miss ? x.fee : 0, cancelFee: noShow && !miss ? x.fee : 0,
      feeKind: noShow ? (miss ? 'no_show' : 'cancel') : null,
      earning: noShow ? x.fee : x.fare - (x.commission || 0) + (x.tip || 0),
    };
  }).sort((a, z) => new Date(z.at) - new Date(a.at));
  res.json({ days, since, trips, more, bonuses: bon, byDay: p.days, before: p.before, totals: p.totals });
}));

// Pay the commission owed on cash trips by Mobile Money.
r.post('/driver/pay-debt', auth.requireAuth('driver'), wrap(async (req, res) => {
  const d = await db.one('SELECT earnings_balance FROM drivers WHERE user_id = $1', [req.user.id]);
  const owed = Math.max(0, -d.earnings_balance);
  if (!owed) return bad(res, 'You don’t owe anything right now.');
  let amount = Math.round(Number((req.body || {}).amount) || owed);
  amount = Math.min(owed, Math.max(Math.min(1000, owed), amount));
  let out;
  const pick = await payments.chosenPhone(req.user, req.body);
  if (pick.error) return bad(res, pick.error);
  try { out = await payments.createCheckout({ user: req.user, amount, purpose: 'debt', method: 'momo', baseUrl: baseUrl(req), phone: pick.phone }); }
  catch (e) { if (e instanceof payments.PaymentsUnavailable) return bad(res, e.message.replace('Pay with cash for now.', 'Your balance clears from your next Mobile Money or wallet trips.'), 503); throw e; }
  const after = await db.one('SELECT earnings_balance FROM drivers WHERE user_id = $1', [req.user.id]);
  res.json({ ...out, balance: after.earnings_balance });
}));

// Ride alerts on a locked phone (Web Push).
r.get('/push/key', wrap(async (req, res) => res.json({ key: (await dtools.vapidKeys()).pub })));
r.post('/push/subscribe', auth.requireAuth(), wrap(async (req, res) => {
  if (!(await dtools.subscribe(req.user.id, (req.body || {}).subscription, req.sid))) return bad(res, 'That subscription couldn’t be saved.');
  rt.markPush(req.user.id, true);
  res.json({ ok: true });
}));
// The store apps register their Firebase token instead (src/fcm.js).
r.post('/push/native', auth.requireAuth(), limit(30, 10 * 60e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const { token, platform, app } = req.body || {};
  if (!(await fcm.register(req.user.id, token, platform, app, req.sid))) return bad(res, 'That device couldn’t be registered for alerts.');
  rt.markPush(req.user.id, true);
  res.json({ ok: true, sending: fcm.configured() });
}));
// The rider's iPhone Live Activity for a trip (src/liveactivity.js): its push token, so the server
// can keep the lock screen current while the app is closed.
r.post('/push/live-activity', auth.requireAuth('rider'), limit(30, 10 * 60e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const { tripId, token } = req.body || {};
  if (!(await require('./liveactivity').register(req.user.id, tripId, token))) return bad(res, 'That trip or token isn’t valid.');
  res.json({ ok: true });
}));
r.post('/push/native/remove', auth.requireAuth(), wrap(async (req, res) => {
  await fcm.remove(req.user.id, (req.body || {}).token);
  rt.markPush(req.user.id, await dtools.hasPush(req.user.id));
  res.json({ ok: true });
}));
r.post('/push/unsubscribe', auth.requireAuth(), wrap(async (req, res) => {
  // all: switch alerts off for this account everywhere (also clears links from old installs and store-app tokens).
  if ((req.body || {}).all) { await db.query('DELETE FROM push_subscriptions WHERE user_id = $1', [req.user.id]); await fcm.remove(req.user.id); }
  else await dtools.unsubscribe(req.user.id, (req.body || {}).endpoint);
  rt.markPush(req.user.id, await dtools.hasPush(req.user.id));
  res.json({ ok: true });
}));

// The store app's driver position with the screen off: sent by native HTTP, because Android slows
// the web view's own connections after a few minutes in the background (public/js/native.js).
r.post('/driver/location', auth.requireAuth('driver'), limit(120, 60e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  res.json({ ok: rt.driverLocation(req.user.id, req.body || {}) });
}));

r.post('/driver/withdraw', auth.requireAuth('driver'), limit(10, 10 * 60e3, (req) => 'user:' + req.user.id), wrap(async (req, res) => {
  const s = await getSettings();
  const amount = Math.round(Number(req.body.amount));
  if (!(amount >= s.minWithdrawal)) return bad(res, `Minimum withdrawal is UGX ${s.minWithdrawal.toLocaleString()}.`);
  const out = await db.tx(async (t) => {
    const d = await t.one('SELECT * FROM drivers WHERE user_id = $1 FOR UPDATE', [req.user.id]);
    if (d.earnings_balance < amount) return { error: 'You cannot withdraw more than your balance.' };
    const f = await payouts.quote(t, req.user.id, amount, s.cashoutFee);
    // The app showed this fee; if it has changed since, say so instead of taking a different one.
    if (req.body.fee !== undefined && Math.round(Number(req.body.fee)) !== f.fee) return { error: `The cash-out fee is now UGX ${f.fee.toLocaleString()}. Check the amount and try again.`, quote: f };
    await t.query('UPDATE drivers SET earnings_balance = earnings_balance - $1 WHERE user_id = $2', [amount, req.user.id]);
    await t.query("INSERT INTO transactions(user_id, type, amount, note) VALUES ($1,'withdrawal',$2,$3)", [req.user.id, -amount, `To ${d.momo_number}${f.fee ? ` (you get UGX ${f.receive.toLocaleString()} after the UGX ${f.fee.toLocaleString()} fee)` : ''}`]);
    return t.one('INSERT INTO withdrawals(driver_id, amount, momo_number, driver_fee) VALUES ($1,$2,$3,$4) RETURNING *', [req.user.id, amount, d.momo_number, f.fee]);
  });
  if (out.error) return res.status(400).json({ error: out.error, quote: out.quote });
  let w = out;
  // Small cash outs can go straight out by Mobile Money (RELWORX_AUTO_PAYOUT_MAX); the rest wait for an admin.
  if (amount <= payouts.autoMax()) {
    const sent = await payouts.send(out.id, 'auto').catch((e) => { console.error('auto payout', e.message); return null; });
    if (sent && !sent.error) w = sent; else if (sent && sent.withdrawal) w = sent.withdrawal;
  }
  rt.io.to('admin').emit('admin:withdrawal', w);
  res.json({ ok: true, withdrawal: w });
}));

// ---------- Admin ----------
const admin = auth.requireAuth('admin');
require('./superadmin')(r, { admin, wrap, bad, limit, clean, endSessions });   // Home, Company money, Security, System

r.get('/admin/stats', admin, staff.need('view'), wrap(async (req, res) => {
  const q = async (sql) => (await db.one(sql)) || {};
  res.json({
    riders: (await q("SELECT COUNT(*)::int n FROM users WHERE role = 'rider'")).n,
    drivers: (await q("SELECT COUNT(*)::int n FROM drivers WHERE status = 'approved'")).n,
    pendingDrivers: (await q("SELECT COUNT(*)::int n FROM drivers WHERE status = 'pending'")).n,
    onlineDrivers: rt.liveDrivers().length,
    activeTrips: (await q("SELECT COUNT(*)::int n FROM trips WHERE status IN ('requested','accepted','arrived','in_progress')")).n,
    today: await q(`SELECT COUNT(*)::int trips, COALESCE(SUM(fare),0)::int gmv, COALESCE(SUM(commission),0)::int revenue
      FROM trips WHERE status = 'completed' AND completed_at > NOW() - INTERVAL '24 hours'`),
    allTime: await q("SELECT COUNT(*)::int trips, COALESCE(SUM(fare),0)::int gmv, COALESCE(SUM(commission),0)::int revenue FROM trips WHERE status = 'completed'"),
    // What Relworx charged Flytte: on money coming in (payments) and going out (driver payouts).
    fees: await q(`SELECT
        (SELECT COALESCE(SUM(fee),0)::int FROM payments WHERE status = 'successful' AND created_at > NOW() - INTERVAL '24 hours') "inToday",
        (SELECT COALESCE(SUM(fee),0)::int FROM withdrawals WHERE status = 'paid' AND processed_at > NOW() - INTERVAL '24 hours') "outToday",
        (SELECT COALESCE(SUM(fee),0)::int FROM payments WHERE status = 'successful') "inAll",
        (SELECT COALESCE(SUM(amount),0)::int FROM payments WHERE status = 'successful' AND fee IS NOT NULL) "inAmount",
        (SELECT COALESCE(SUM(fee),0)::int FROM withdrawals WHERE status = 'paid') "outAll",
        (SELECT COUNT(*)::int FROM payments WHERE status = 'successful' AND provider IN ('relworx','relworx_card') AND fee IS NULL) "unknown"`),
    openSos: (await q('SELECT COUNT(*)::int n FROM sos_alerts WHERE resolved = FALSE')).n,
    openIssues: (await q("SELECT COUNT(*)::int n FROM trip_issues WHERE status = 'open'")).n,
    pendingWithdrawals: (await q("SELECT COUNT(*)::int n FROM withdrawals WHERE status = 'pending'")).n,
    pendingChanges: (await q("SELECT COUNT(*)::int n FROM driver_changes WHERE status = 'pending'")).n,
    openReports: (await q('SELECT COUNT(*)::int n FROM driver_reports WHERE resolved = FALSE')).n,
    byService: (await db.query("SELECT service, COUNT(*)::int trips, COALESCE(SUM(fare),0)::int gmv FROM trips WHERE status = 'completed' GROUP BY service ORDER BY trips DESC")).rows,
    // Night-trip sharing: is SMS set up, and what went out since Monday (Kampala time).
    nightShare: {
      sms: sms.configured() ? 'live' : sms.demo() ? 'demo' : 'off',
      senderId: sms.configured() ? !!process.env.EGOSMS_SENDER : null,
      week: await (async () => {
        const w = (await db.one(`SELECT COUNT(*) FILTER (WHERE night_share_status = 'sms')::int sms,
            COUNT(*) FILTER (WHERE night_share_status = 'whatsapp')::int whatsapp,
            COUNT(*) FILTER (WHERE night_share_status <> 'sms' AND night_share_opened_at IS NOT NULL)::int opened,
            COUNT(*) FILTER (WHERE night_share_status = 'failed')::int failed
          FROM trips WHERE night_share_at >= $1`, [night.weekStart()])) || {};
        return { sms: w.sms || 0, whatsapp: w.whatsapp || 0, opened: w.opened || 0, failed: w.failed || 0 };
      })(),
    },
  });
}));

// How the business is doing (src/performance.js): the last 7, 30 or 90 days against the same time before.
r.get('/admin/performance', admin, staff.need('performance'), wrap(async (req, res) => {
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  res.json(await require('./performance').report(days));
}));

r.get('/admin/live', admin, staff.need('view'), wrap(async (req, res) => {
  const { rows } = await db.query("SELECT id FROM trips WHERE status IN ('requested','accepted','arrived','in_progress') ORDER BY id DESC LIMIT 100");
  res.json({ drivers: rt.liveDrivers(), trips: (await rt.loadTrips(rows.map((x) => x.id))).map((t) => rt.view(t, 'admin')) });
}));

// The console's lists: search (?q=), a filter (?show=), and a page at a time (?limit=&skip=).
const paged = (req, max) => ` LIMIT ${Math.min(max, whole(req.query.limit) || max)} OFFSET ${Math.min(1e6, whole(req.query.skip) || 0)}`;
// A name, part of a phone number, or a plate. Adds to params and gives back the SQL.
const matching = (params, q, cols, plates = []) => {
  const put = (v) => `$${params.push(v)}`, digits = q.replace(/\D/g, '').replace(/^(0|256)/, '');
  const like = put('%' + likeSafe(q) + '%'), sql = cols.names.map((c) => `${c} ILIKE ${like}`);
  if (digits.length >= 4 && /^[\d\s+]+$/.test(q)) { const d = put('%' + digits + '%'); sql.push(...cols.phones.map((c) => `${c} LIKE ${d}`)); }
  if (plates.length) { const p = put('%' + likeSafe(q.replace(/\s/g, '').toUpperCase()) + '%'); sql.push(...plates.map((c) => `REPLACE(UPPER(COALESCE(${c},'')), ' ', '') LIKE ${p}`)); }
  return `(${sql.join(' OR ')})`;
};
r.get('/admin/drivers', admin, staff.need('drivers.view'), wrap(async (req, res) => {
  const params = [], where = ['u.deleted_at IS NULL'], q = clean(req.query.q, 60), show = String(req.query.show || '');
  if (['pending', 'approved', 'suspended', 'rejected'].includes(show)) where.push(`d.status = '${show}'`);
  if (whole(req.query.id)) where.push(`u.id = $${params.push(whole(req.query.id))}`);
  if (q) where.push(matching(params, q, { names: ['u.name'], phones: ['u.phone'] }, ['d.plate']));
  const { rows } = await db.query(`
    SELECT u.id, u.name, u.phone, u.blocked, u.rating_sum, u.rating_count, u.created_at, d.*,
      (SELECT COUNT(*)::int FROM trips t WHERE t.driver_id = u.id AND t.status = 'completed') AS trips,
      (SELECT COUNT(*)::int FROM driver_docs dd WHERE dd.user_id = u.id AND dd.kind <> 'insurance')
        + (SELECT CASE WHEN EXISTS (SELECT 1 FROM driver_changes c WHERE c.driver_id = u.id AND c.kind = 'photo' AND c.status = 'pending')
            AND NOT EXISTS (SELECT 1 FROM driver_docs dd WHERE dd.user_id = u.id AND dd.kind = 'photo') THEN 1 ELSE 0 END) AS docs,
      (SELECT MIN(dd.expires_on) FROM driver_docs dd WHERE dd.user_id = u.id AND dd.expires_on IS NOT NULL) AS next_expiry,
      (SELECT COUNT(*)::int FROM driver_events e WHERE e.driver_id = u.id AND e.kind = 'offer_accepted' AND e.created_at > NOW() - INTERVAL '30 days') AS ev_acc,
      (SELECT COUNT(*)::int FROM driver_events e WHERE e.driver_id = u.id AND e.kind IN ('offer_declined','offer_missed') AND e.created_at > NOW() - INTERVAL '30 days') AS ev_rej,
      (SELECT COUNT(*)::int FROM driver_events e WHERE e.driver_id = u.id AND e.kind = 'driver_cancelled' AND e.created_at > NOW() - INTERVAL '30 days') AS ev_can
    FROM drivers d JOIN users u ON u.id = d.user_id
    WHERE ${where.join(' AND ')}
    ORDER BY CASE d.status WHEN 'pending' THEN 0 ELSE 1 END, u.id DESC${paged(req, 300)}`, params);
  const same = await samePlate(rows.map((x) => x.id));
  res.json(rows.map((x) => ({
    docsNeeded: Object.keys(DOC_KINDS).length,
    id: x.id, name: x.name, phone: x.phone, status: x.status, vehicleType: x.vehicle_type, plate: x.plate,
    vehicle: [x.vehicle_color, x.vehicle_make].filter(Boolean).join(' '), licenseNo: x.license_no, momoNumber: x.momo_number,
    balance: x.earnings_balance, trips: x.trips, rating: x.rating_count ? Math.round((x.rating_sum / x.rating_count) * 10) / 10 : null,
    samePlate: same[x.id], rejectNote: x.reject_note || undefined,
    createdAt: x.created_at, docs: x.docs, woman: !!x.woman, school: !!x.school_ok,
    nextExpiry: x.next_expiry ? (x.next_expiry instanceof Date ? x.next_expiry.toISOString() : String(x.next_expiry)).slice(0, 10) : null,
    acceptanceRate: x.ev_acc + x.ev_rej ? Math.round((x.ev_acc / (x.ev_acc + x.ev_rej)) * 100) : null,
    cancellationRate: x.ev_acc ? Math.round((x.ev_can / x.ev_acc) * 100) : null,
  })));
}));
// Photo and vehicle changes waiting for approval, shown next to what the team already approved.
r.get('/admin/changes', admin, staff.need('drivers.docs'), wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT c.id, c.driver_id, c.kind, c.data, c.created_at, u.name, u.phone, d.plate, d.vehicle_make, d.vehicle_color, d.vehicle_type, d.status AS driver_status
    FROM driver_changes c JOIN users u ON u.id = c.driver_id JOIN drivers d ON d.user_id = c.driver_id
    WHERE c.status = 'pending' ORDER BY c.id`);
  const out = [], wanted = rows.filter((x) => x.kind === 'vehicle').map((x) => ({ id: x.driver_id, plate: JSON.parse(x.data).plate })), same = await samePlate(wanted.map((x) => x.id), wanted.map((x) => x.plate));
  const { rows: docs } = await db.query("SELECT user_id, kind, mime, data FROM driver_docs WHERE user_id = ANY($1::int[]) AND kind IN ('photo','national_id','license','vehicle')", [[...new Set(rows.map((x) => x.driver_id))]]);
  for (const r0 of rows) {
    const data = JSON.parse(r0.data);
    const doc = Object.fromEntries(docs.filter((x) => x.user_id === r0.driver_id).map((x) => [x.kind, `data:${x.mime};base64,${x.data}`]));
    out.push({
      id: r0.id, kind: r0.kind, at: r0.created_at, samePlate: r0.kind === 'vehicle' ? same[r0.driver_id] : undefined,
      driver: { id: r0.driver_id, name: r0.name, phone: r0.phone, status: r0.driver_status, vehicleType: r0.vehicle_type },
      current: r0.kind === 'photo' ? { photo: doc.photo || null } : { plate: r0.plate, vehicleMake: r0.vehicle_make, vehicleColor: r0.vehicle_color, photo: doc.vehicle || null },
      requested: r0.kind === 'photo' ? { photo: `data:${data.mime};base64,${data.data}` } : { plate: data.plate, vehicleMake: data.make, vehicleColor: data.color, photo: `data:${data.mime};base64,${data.photo}` },
      compare: r0.kind === 'photo' ? { national_id: doc.national_id || null, license: doc.license || null } : {},
    });
  }
  res.json(out);
}));
r.post('/admin/changes/:id', admin, staff.need('drivers.manage'), wrap(async (req, res) => {
  const approve = (req.body || {}).decision === 'approve';
  const note = clean((req.body || {}).note, 200) || null;
  if (!approve && !note) return bad(res, 'Tell the driver why, so they can fix it.');
  let c;
  await db.tx(async (tx) => {
    c = await tx.one("UPDATE driver_changes SET status = $1, note = $2, decided_at = NOW() WHERE id = $3 AND status = 'pending' RETURNING *", [approve ? 'approved' : 'rejected', note, Number(req.params.id)]);
    if (!c || !approve) return;
    const d = JSON.parse(c.data);
    if (c.kind === 'photo') {
      await tx.query(`INSERT INTO driver_docs(user_id, kind, mime, data) VALUES ($1,'photo',$2,$3)
        ON CONFLICT (user_id, kind) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, created_at = NOW()`, [c.driver_id, d.mime, d.data]);
    } else {
      await tx.query('UPDATE drivers SET plate = $1, vehicle_make = $2, vehicle_color = $3 WHERE user_id = $4', [d.plate, d.make || null, d.color || null, c.driver_id]);
      await tx.query(`INSERT INTO driver_docs(user_id, kind, mime, data) VALUES ($1,'vehicle',$2,$3)
        ON CONFLICT (user_id, kind) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, created_at = NOW()`, [c.driver_id, d.mime, d.photo]);
      await tx.query("DELETE FROM driver_docs WHERE user_id = $1 AND kind = 'vehicle_back'", [c.driver_id]);   // it shows the old vehicle: the driver adds a new one
    }
  });
  if (!c) return bad(res, 'This request was already handled.', 409);
  if (approve && c.kind === 'vehicle') rt.updateDriverVehicle(c.driver_id, JSON.parse(c.data).plate);
  const what = c.kind === 'photo' ? 'new profile photo' : 'vehicle change';
  const text = approve ? `Your ${what} was approved.` : `Your ${what} wasn’t approved: ${note}`;
  rt.notify(c.driver_id, 'driver:change', { kind: c.kind, status: approve ? 'approved' : 'rejected', note });
  rt.notify(c.driver_id, 'toast', { text });
  dtools.push(c.driver_id, { type: 'change', tag: `change-${c.kind}`, title: approve ? 'Approved' : 'Not approved', body: text }, { ttl: 86400, urgency: 'normal' }).catch(() => {});
  res.json({ ok: true });
}));

r.get('/admin/feedback', admin, staff.need('help'), wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT f.stars, f.note, f.kind, f.created_at, u.name, u.phone, u.role FROM app_feedback f JOIN users u ON u.id = f.user_id ORDER BY f.id DESC LIMIT 100`);
  const avg = await db.one("SELECT COUNT(*)::int AS n, COALESCE(AVG(stars), 0)::float AS avg FROM app_feedback WHERE kind = 'rating'");
  const items = rows.map((x) => ({ stars: x.stars, note: x.note, kind: x.kind, at: x.created_at, name: x.name, phone: x.phone, role: x.role }));
  res.json({ count: avg.n, average: Math.round(avg.avg * 10) / 10, items: items.filter((x) => x.kind === 'rating'), messages: items.filter((x) => x.kind === 'message') });
}));
r.get('/admin/issues', admin, staff.need('help'), wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT i.*, u.name, u.phone, t.pickup_address, t.drop_address, t.fare, t.payment_method, t.completed_at, t.created_at AS trip_at,
      t.rider_id, t.driver_id, ru.name AS rider_name, ru.phone AS rider_phone, du.name AS driver_name, du.phone AS driver_phone, dv.plate
    FROM trip_issues i JOIN users u ON u.id = i.user_id JOIN trips t ON t.id = i.trip_id
    LEFT JOIN users ru ON ru.id = t.rider_id LEFT JOIN users du ON du.id = t.driver_id LEFT JOIN drivers dv ON dv.user_id = t.driver_id
    ORDER BY (i.status = 'open') DESC, i.id DESC LIMIT 200`);
  res.json(rows.map((x) => ({ ...issueView(x), role: x.role, from: { name: x.name, phone: x.phone },
    trip: { pickup: x.pickup_address, drop: x.drop_address, fare: x.fare, paymentMethod: x.payment_method, at: x.completed_at || x.trip_at,
      rider: { name: x.rider_name, phone: x.rider_phone }, driver: x.driver_id ? { name: x.driver_name, phone: x.driver_phone, plate: x.plate } : null } })));
}));
r.post('/admin/issues/:id', admin, staff.need('help'), wrap(async (req, res) => {
  const reply = clean((req.body || {}).reply, 1000);
  if (!reply) return bad(res, 'Write a reply for the customer.');
  const row = await db.one("UPDATE trip_issues SET status = 'resolved', reply = $1, resolved_at = NOW() WHERE id = $2 RETURNING *", [reply, Number(req.params.id)]);
  if (!row) return bad(res, 'Report not found.', 404);
  rt.notify(row.user_id, 'toast', { text: 'Flytte replied to your report. See it in Activity.' });
  dtools.push(row.user_id, { app: row.role === 'driver' ? undefined : 'rider', type: 'issue', tag: `issue-${row.id}`, title: 'Flytte replied to your report', body: reply.slice(0, 140), tripId: row.trip_id }, { ttl: 86400, urgency: 'normal' }).catch(() => {});
  res.json(issueView(row));
}));

// Riders' reports that a driver or plate didn't match.
r.get('/admin/reports', admin, staff.need('drivers.manage'), wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT r.id, r.trip_id, r.kind, r.note, r.resolved, r.dismissed, r.created_at, r.driver_id,
      d.name AS driver_name, d.phone AS driver_phone, rd.name AS rider_name, dv.plate, dv.status AS driver_status,
      (SELECT COUNT(DISTINCT x.rider_id)::int FROM driver_reports x WHERE x.driver_id = r.driver_id AND x.dismissed = FALSE AND x.created_at > NOW() - INTERVAL '30 days') AS reports30
    FROM driver_reports r JOIN users d ON d.id = r.driver_id JOIN users rd ON rd.id = r.rider_id JOIN drivers dv ON dv.user_id = r.driver_id
    ORDER BY r.resolved, r.id DESC LIMIT 200`);
  res.json(rows.map((x) => ({ id: x.id, tripId: x.trip_id, kind: x.kind, label: REPORT[x.kind], note: x.note, resolved: x.resolved, dismissed: x.dismissed, at: x.created_at,
    driver: { id: x.driver_id, name: x.driver_name, phone: x.driver_phone, plate: x.plate, status: x.driver_status }, rider: x.rider_name, reports30: x.reports30 })));
}));
r.post('/admin/reports/:id', admin, staff.need('drivers.manage'), wrap(async (req, res) => {
  const dismiss = (req.body || {}).action === 'dismiss';
  const row = await db.one('UPDATE driver_reports SET resolved = TRUE, dismissed = $1 WHERE id = $2 RETURNING id', [dismiss, Number(req.params.id)]);
  if (!row) return bad(res, 'Report not found.', 404);
  res.json({ ok: true });
}));

r.get('/admin/drivers/:id/insights', admin, staff.need('drivers.view'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  res.json({ stats: await dtools.stats(id), docs: await dtools.docAlerts(id), bonuses: await dtools.bonusProgress(id) });
}));

// Onboard a verified driver. They sign in to the driver app with this phone and password.
r.post('/admin/drivers', admin, staff.need('drivers.manage'), wrap(async (req, res) => {
  const out = await createAccount(req.body, 'driver', { approved: true });
  if (out.error) return bad(res, out.error);
  res.json({ ok: true, id: out.user.id, samePlate: (await samePlate([out.user.id]))[out.user.id] });
}));

r.get('/admin/drivers/:id/documents', admin, staff.need('drivers.docs'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { rows } = await db.query('SELECT kind, mime, data, created_at FROM driver_docs WHERE user_id = $1', [id]);
  const out = rows.map((x) => ({ kind: x.kind, label: ALL_DOCS[x.kind], url: `data:${x.mime};base64,${x.data}`, at: x.created_at }));
  const p = await db.one("SELECT data, created_at FROM driver_changes WHERE driver_id = $1 AND kind = 'photo' AND status = 'pending' ORDER BY id DESC LIMIT 1", [id]);
  if (p) {
    const x = JSON.parse(p.data);
    const item = { kind: 'photo', label: 'Profile photo · not checked yet', url: `data:${x.mime};base64,${x.data}`, at: p.created_at, pending: true };
    const i = out.findIndex((d) => d.kind === 'photo');
    if (i >= 0) out.splice(i + 1, 0, item); else out.push(item);
  }
  res.json(out);
}));

// Reset anyone's password (there's no SMS reset yet, so support does it).
r.post('/admin/users/:id/password', admin, staff.need('users.password'), wrap(async (req, res) => {
  const pw = String((req.body || {}).password || '');
  if (auth.passwordProblem(pw)) return bad(res, auth.passwordProblem(pw));
  const u = await db.one("UPDATE users SET password_hash = $1 WHERE id = $2 AND role <> 'admin' RETURNING id, role", [await bcrypt.hash(pw, 10), Number(req.params.id)]);
  if (!u) return bad(res, 'User not found.', 404);
  await endSessions(u);   // they sign in again with the new password; anyone else is out
  res.json({ ok: true });
}));

// Woman driver: offered requests from riders who ask for one. Set at sign-up, confirmed by the team.
r.post('/admin/drivers/:id/woman', admin, staff.need('drivers.manage'), wrap(async (req, res) => {
  const d = await db.one('UPDATE drivers SET woman = $1 WHERE user_id = $2 RETURNING user_id, woman', [req.body.woman === true, Number(req.params.id)]);
  if (!d) return bad(res, 'Driver not found.', 404);
  rt.setWoman(d.user_id, d.woman);
  res.json({ ok: true, woman: d.woman });
}));

// School runs: only drivers the team has vetted (checks, references, a clean record) carry children.
r.post('/admin/drivers/:id/school', admin, staff.need('drivers.manage'), wrap(async (req, res) => {
  const d = await db.one('UPDATE drivers SET school_ok = $1 WHERE user_id = $2 RETURNING user_id, school_ok', [req.body.school === true, Number(req.params.id)]);
  if (!d) return bad(res, 'Driver not found.', 404);
  rt.setSchool(d.user_id, d.school_ok);
  res.json({ ok: true, school: d.school_ok });
}));

r.post('/admin/drivers/:id/status', admin, staff.need('drivers.manage'), wrap(async (req, res) => {
  const { status, samePlateOk } = req.body || {}, id = Number(req.params.id);
  if (!['approved', 'suspended', 'pending', 'rejected'].includes(status)) return bad(res, 'Invalid status.');
  const note = status === 'rejected' ? clean(req.body.note, 200) : null;
  if (status === 'rejected' && !note) return bad(res, 'Write the reason, so the driver can fix it.');
  const ap = await db.one('SELECT user_id FROM drivers WHERE user_id = $1 AND approved_at IS NULL', [id]);   // still an applicant
  // Someone who applied can't be approved until every photo is in.
  if (status === 'approved') {
    const gaps = ap ? await missingDocs(ap.user_id) : [];
    if (gaps.length) return bad(res, `This application isn’t complete. Still missing: ${gaps.map((k) => DOC_KINDS[k]).join(', ')}.`);
    // Two people can share one boda, so this is a question for the team, not a refusal.
    const same = ap && samePlateOk !== true ? (await samePlate([id]))[id] : null;
    if (same) return res.status(409).json({ error: `This number plate is also used by ${same.map((x) => x.name).join(', ')}.`, code: 'SAME_PLATE' });
  }
  // approved_at: the first approval starts a driver's "new driver" period (lower cash debt limit).
  // Only a real change counts, so two taps never text the driver twice.
  const d = await db.one(`UPDATE drivers SET status = $1, reject_note = COALESCE($3, reject_note), approved_at = CASE WHEN $1 = 'approved' THEN COALESCE(approved_at, NOW()) ELSE approved_at END
    WHERE user_id = $2 AND status <> 'deleted' AND (status <> $1 OR ($1 = 'rejected' AND reject_note IS DISTINCT FROM $3)) RETURNING user_id`, [status, id, note]);
  if (!d) return (await db.one("SELECT 1 AS x FROM drivers WHERE user_id = $1 AND status = $2", [id, status])) ? res.json({ ok: true }) : bad(res, 'Driver not found.', 404);
  if (status === 'approved') {
    // Approving a new driver means the team checked their photo against the ID: approve it too.
    const p = await db.one("SELECT id, data FROM driver_changes WHERE driver_id = $1 AND kind = 'photo' AND status = 'pending' ORDER BY id DESC LIMIT 1", [d.user_id]);
    const has = await db.one("SELECT 1 AS x FROM driver_docs WHERE user_id = $1 AND kind = 'photo'", [d.user_id]);
    if (p && !has) {
      const x = JSON.parse(p.data);
      await db.query(`INSERT INTO driver_docs(user_id, kind, mime, data) VALUES ($1,'photo',$2,$3)
        ON CONFLICT (user_id, kind) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, created_at = NOW()`, [d.user_id, x.mime, x.data]);
      await db.query("UPDATE driver_changes SET status = 'approved', decided_at = NOW() WHERE id = $1", [p.id]);
    }
  }
  if (status !== 'approved') rt.forceOffline(d.user_id);
  rt.notify(d.user_id, 'driver:status', { status });
  // The answer to an application is texted too: most people have closed the app by then. Plain letters keep it to one SMS.
  const say = !ap ? null : status === 'approved' ? 'Flytte: you are approved. Open the Flytte Driver app and go online to get trips:'
    : status === 'rejected' ? 'Flytte: we could not approve your driver application yet. Open the Flytte Driver app to see why:' : null;
  let texted;
  if (say) {
    const u = await db.one('SELECT phone FROM users WHERE id = $1', [d.user_id]);
    texted = sms.enabled() && await sms.send(u.phone, `${say} ${baseUrl(req)}/driver`).then(() => true, () => false);
  }
  res.json({ ok: true, texted });
}));

r.get('/admin/riders', admin, staff.need('riders.view'), wrap(async (req, res) => {
  const params = [], where = ["role = 'rider'", 'u.deleted_at IS NULL'], q = clean(req.query.q, 60), show = req.query.show;
  if (show === 'blocked') where.push('u.blocked');
  if (show === 'new') where.push("u.created_at > NOW() - INTERVAL '7 days'");
  if (q) where.push(matching(params, q, { names: ['u.name'], phones: ['u.phone'] }));
  const { rows } = await db.query(`SELECT u.id, u.name, u.phone, u.wallet_balance, u.blocked, u.created_at,
      (SELECT COUNT(*)::int FROM trips t WHERE t.rider_id = u.id AND t.status = 'completed') AS trips
    FROM users u WHERE ${where.join(' AND ')} ORDER BY id DESC${paged(req, 300)}`, params);
  res.json(rows);
}));

r.post('/admin/users/:id/block', admin, staff.need('riders.block'), wrap(async (req, res) => {
  const u = await db.one("UPDATE users SET blocked = $1 WHERE id = $2 AND role <> 'admin' AND deleted_at IS NULL RETURNING id", [!!req.body.blocked, Number(req.params.id)]);
  if (!u) return bad(res, 'Account not found.', 404);
  if (req.body.blocked) { rt.forceOffline(u.id); rt.dropPhones(u.id); }
  res.json({ ok: true });
}));

// Business and shop accounts.
r.get('/admin/companies', admin, staff.need('business.view'), wrap(async (req, res) => {
  const from = require('./business').monthStart();
  const { rows } = await db.query(`SELECT c.*,
      (SELECT COUNT(*)::int FROM company_members m WHERE m.company_id = c.id AND m.active) AS people,
      (SELECT COUNT(*)::int FROM trips t WHERE t.company_id = c.id AND t.status = 'completed' AND t.created_at >= $1) AS month_trips,
      (SELECT COALESCE(SUM(t.fare - t.discount), 0)::int FROM trips t WHERE t.company_id = c.id AND t.status = 'completed' AND t.created_at >= $1) AS month_spent,
      (SELECT u.name FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = c.id AND m.role = 'admin' ORDER BY m.added_at LIMIT 1) AS admin_name,
      (SELECT u.phone FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = c.id AND m.role = 'admin' ORDER BY m.added_at LIMIT 1) AS admin_phone
    FROM companies c ORDER BY c.balance_due DESC, c.id DESC LIMIT 500`, [from]);
  res.json(rows.map((c) => ({ id: c.id, kind: c.kind, name: c.name, email: c.email, status: c.status, balanceDue: c.balance_due, creditLimit: c.credit_limit, wallet: c.wallet_balance,
    people: c.people, monthTrips: c.month_trips, monthSpent: c.month_spent, adminName: c.admin_name, adminPhone: c.admin_phone })));
}));
r.post('/admin/companies/:id', admin, staff.need('business.manage'), wrap(async (req, res) => {
  const b = req.body || {};
  const c = await db.one('SELECT * FROM companies WHERE id = $1', [Number(req.params.id)]);
  if (!c) return bad(res, 'Account not found.', 404);
  const lim = b.creditLimit !== undefined ? Math.max(0, Math.min(50000000, Math.round(Number(b.creditLimit) || 0))) : c.credit_limit;
  const status = ['active', 'paused'].includes(b.status) ? b.status : c.status;
  if (lim > c.credit_limit && !(await stepup.ok(req, res, 'any'))) return;
  await db.query('UPDATE companies SET credit_limit = $1, status = $2 WHERE id = $3', [lim, status, c.id]);
  if (status === 'paused' && c.status !== 'paused') await require('./business').cancelScheduled(c.id);
  res.json({ ok: true });
}));

// Start looking for a driver for a scheduled ride now (e.g. a school run the team wants covered early).
r.post('/admin/trips/:id/search-now', admin, staff.need('trips.manage'), wrap(async (req, res) => {
  const t = await db.one("UPDATE trips SET status = 'requested', created_at = NOW(), search_started_at = NOW() WHERE id = $1 AND status = 'scheduled' RETURNING id", [Number(req.params.id)]);
  if (!t) return bad(res, 'Only a scheduled ride can be started early.');
  await rt.broadcast(t.id);
  rt.dispatch(t.id).catch(console.error);
  res.json({ ok: true });
}));

r.get('/admin/trips', admin, staff.need('trips.view'), wrap(async (req, res) => {
  const params = [], where = [], q = clean(req.query.q, 60);
  const st = { live: "'awaiting_payment','requested','accepted','arrived','in_progress'", booked: "'scheduled'", done: "'completed'", off: "'cancelled','no_drivers'" }[req.query.show];
  if (st) where.push(`t.status IN (${st})`);
  if (/^#?\d{1,9}$/.test(q)) {   // a trip number, or the end of a phone number
    const ids = [`t.id = $${params.push(Number(q.replace('#', '')))}`];
    if (q.replace(/\D/g, '').length >= 6) ids.push(matching(params, q, { names: [], phones: ['ru.phone', 'du.phone'] }));
    where.push(`(${ids.join(' OR ')})`);
  } else if (q) where.push(matching(params, q, { names: ['ru.name', 'du.name', 't.pickup_address', 't.drop_address'], phones: ['ru.phone', 'du.phone'] }, ['d.plate']));
  const { rows } = await db.query(`SELECT t.id FROM trips t ${q ? 'JOIN users ru ON ru.id = t.rider_id LEFT JOIN users du ON du.id = t.driver_id LEFT JOIN drivers d ON d.user_id = t.driver_id' : ''}
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.id DESC${paged(req, 100)}`, params);
  res.json((await rt.loadTrips(rows.map((x) => x.id))).map((t) => rt.view(t, 'admin')));
}));

r.get('/admin/promos', admin, staff.need('settings.view'), wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT p.*, (SELECT COUNT(*)::int FROM trips t WHERE t.promo_code = p.code AND t.status IN ('requested','accepted','arrived','in_progress','completed','scheduled')) AS uses,
    (SELECT COALESCE(SUM(discount),0)::int FROM trips t WHERE t.promo_code = p.code AND t.status = 'completed') AS spent FROM promos p ORDER BY created_at DESC`);
  const fr = await db.one("SELECT COUNT(*)::int AS n, COALESCE(SUM(discount),0)::int AS spent FROM trips WHERE discount > 0 AND promo_code IS NULL AND status = 'completed'");
  const ref = await db.one("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::int AS spent FROM transactions WHERE type = 'reward'");
  res.json({ promos: rows, firstRide: fr, rewardsPaid: ref });
}));
r.post('/admin/promos', admin, staff.need('settings'), wrap(async (req, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 3 || code.length > 20) return bad(res, 'Codes are 3–20 letters or numbers.');
  const kind = b.kind === 'flat' ? 'flat' : 'percent';
  const value = Math.round(Number(b.value));
  if (!(value > 0) || (kind === 'percent' && value > 100)) return bad(res, kind === 'percent' ? 'Enter a percentage from 1 to 100.' : 'Enter the amount off in UGX.');
  const num = (v) => (v === '' || v == null ? null : Math.max(0, Math.round(Number(v)) || 0));
  if (await db.one('SELECT code FROM promos WHERE code = $1', [code])) return bad(res, 'That code already exists.');
  const expires = b.expiresAt ? new Date(b.expiresAt) : null;
  if (expires && !(expires.getTime() > 0 && expires.getUTCFullYear() < 2100)) return bad(res, 'Choose the last day of the code.');
  if (!(await stepup.ok(req, res, 'any'))) return;
  const made = await db.query(`INSERT INTO promos(code, kind, value, max_discount, min_fare, max_uses, per_user, first_ride_only, services, expires_at, note)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (code) DO NOTHING RETURNING code`,
  [code, kind, value, num(b.maxDiscount), num(b.minFare) || 0, num(b.maxUses), Math.max(1, num(b.perUser) || 1), !!b.firstRideOnly,
    Array.isArray(b.services) && b.services.length ? b.services.join(',') : null, expires, b.note ? String(b.note).slice(0, 120) : null]);
  if (!made.rows.length) return bad(res, 'That code already exists.');
  res.json({ ok: true, code });
}));
r.post('/admin/promos/:code/active', admin, staff.need('settings'), wrap(async (req, res) => {
  if ((req.body || {}).active && !(await stepup.ok(req, res, 'any'))) return;
  await db.query('UPDATE promos SET active = $1 WHERE code = $2', [!!(req.body || {}).active, String(req.params.code).toUpperCase()]);
  res.json({ ok: true });
}));

r.get('/admin/settings', admin, staff.need('settings.view'), wrap(async (req, res) => res.json(await getSettings())));
r.put('/admin/settings', admin, staff.need('settings'), wrap(async (req, res) => {
  const b = req.body || {};
  if (b.supportPhone !== undefined && String(b.supportPhone).trim() && !/^\+?[0-9][0-9 ]{7,17}$/.test(String(b.supportPhone).trim())) {
    return bad(res, 'Support phone: use digits only, e.g. 0800 100 200 or +256 772 123456. Leave it empty to hide it.');
  }
  if (!(await stepup.ok(req, res, 'any'))) return;
  // The log keeps what changed, from and to, not the whole form.
  const flat = (o, p = '', out = {}) => { for (const [k, v] of Object.entries(o || {})) { if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, p + k + ' ', out); else out[p + k] = Array.isArray(v) ? JSON.stringify(v) : v; } return out; };
  const was = flat(await getSettings()), out = await updateSettings(b), now = flat(out);
  req.auditOnly = Object.fromEntries(Object.keys(now).filter((k) => now[k] !== was[k]).map((k) => [k, `${was[k] === undefined || was[k] === '' ? 'nothing' : was[k]} to ${now[k] === '' ? 'nothing' : now[k]}`]));
  res.json(out);
}));

r.get('/admin/sos', admin, staff.need('help'), wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT s.*, u.name, u.phone, u.role, u.emergency_contact FROM sos_alerts s
    JOIN users u ON u.id = s.user_id ORDER BY s.resolved, s.id DESC LIMIT 50`);
  res.json(rows);
}));
r.post('/admin/sos/:id/resolve', admin, staff.need('help'), wrap(async (req, res) => {
  await db.query('UPDATE sos_alerts SET resolved = TRUE WHERE id = $1', [Number(req.params.id)]);
  res.json({ ok: true });
}));

// Payouts through Relworx: is it set up, how much is in the Relworx wallet to pay from.
r.get('/admin/payouts', admin, staff.need('money'), wrap(async (req, res) => {
  res.json({ available: payouts.available(), autoMax: payouts.autoMax(), balance: await payouts.balance() });
}));
r.get('/admin/withdrawals', admin, staff.need('money'), wrap(async (req, res) => {
  const params = [], where = [], q = clean(req.query.q, 60), st = { wait: "'pending','sending'", paid: "'paid'", off: "'failed','rejected'" }[req.query.show];
  if (st) where.push(`w.status IN (${st})`);
  if (q) where.push(matching(params, q, { names: ['u.name'], phones: ['u.phone', 'w.momo_number'] }));
  const { rows } = await db.query(`SELECT w.*, u.name, u.phone FROM withdrawals w JOIN users u ON u.id = w.driver_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY CASE w.status WHEN 'pending' THEN 0 ELSE 1 END, w.id DESC${paged(req, 100)}`, params);
  res.json(rows);
}));
r.post('/admin/withdrawals/:id', admin, staff.need('money'), wrap(async (req, res) => {
  const status = req.body.status;
  const id = Number(req.params.id);
  // "send": Relworx pays the driver's Mobile Money. "recheck": ask Relworx about one that's sending.
  if (status === 'send' || status === 'paid') {
    const w = await db.one("SELECT driver_id, amount, driver_fee FROM withdrawals WHERE id = $1 AND status = 'pending'", [id]);
    // Whoever added money to a driver's balance can't also be the one to pay it out (super admins can, with proof below).
    if (w && staff.roleOf(req.user) !== 'super' && await db.one("SELECT id FROM transactions WHERE user_id = $1 AND by_staff = $2 AND amount > 0 AND created_at > NOW() - INTERVAL '7 days' LIMIT 1", [w.driver_id, req.user.id])) return bad(res, 'You added money to this driver’s balance in the last 7 days, so someone else has to send this one.', 403);
    if (w && payouts.net(w) >= CONFIRM_CASHOUT && !(await stepup.ok(req, res, 'any'))) return;
  }
  if (status === 'send') {
    const out = await payouts.send(id, 'admin:' + req.user.id);
    if (out && out.error) return bad(res, out.error, out.withdrawal ? 502 : 400);
    return res.json({ ok: true, withdrawal: out });
  }
  if (status === 'recheck') return res.json({ ok: true, withdrawal: await payouts.check(id, payoutSettled) });
  if (!['paid', 'rejected'].includes(status)) return bad(res, 'Invalid status.');
  const out = await db.tx(async (t) => {
    const w = await t.one("SELECT * FROM withdrawals WHERE id = $1 AND status = 'pending' FOR UPDATE", [Number(req.params.id)]);
    if (!w) return null;
    await t.query('UPDATE withdrawals SET status = $1, processed_at = NOW() WHERE id = $2', [status, w.id]);
    if (status === 'rejected') { // give the money back
      await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [w.amount, w.driver_id]);
      await t.query("INSERT INTO transactions(user_id, type, amount, note) VALUES ($1,'refund',$2,'Withdrawal rejected')", [w.driver_id, w.amount]);
    }
    return w;
  });
  if (!out) return bad(res, 'Already processed.');
  rt.notify(out.driver_id, 'toast', { text: status === 'paid' ? `UGX ${payouts.net(out).toLocaleString()} sent to your Mobile Money 💸` : 'Withdrawal was rejected and refunded to your balance.' });
  res.json({ ok: true });
}));


// ---------- Staff accounts (super admin only) ----------
// From these amounts, staff confirm it's them (src/stepup.js). Finance also has a ceiling a change and a day.
const CONFIRM_FROM = 50000, CONFIRM_CASHOUT = 500000, FINANCE_ONE = 100000, FINANCE_DAY = 300000;
async function staffList() {
  const { rows } = await db.query(`SELECT u.id, u.name, u.phone, u.staff_role, u.blocked, u.totp_on, u.created_at, u.staff_added_by,
      (SELECT MAX(s.last_seen) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
      (SELECT MAX(i.expires_at) FROM staff_invites i WHERE i.user_id = u.id AND i.used_at IS NULL AND i.expires_at > NOW()) AS invite_until
    FROM users u WHERE u.role = 'admin' AND u.deleted_at IS NULL ORDER BY u.blocked, u.id`);
  return rows.map((x) => ({ id: x.id, name: x.name, phone: x.phone, role: staff.roleOf({ role: 'admin', staff_role: x.staff_role }), active: !x.blocked,
    authenticator: !!x.totp_on, inviteUntil: x.invite_until, lastSeen: x.last_seen, createdAt: x.created_at }));
}
r.get('/admin/staff', admin, staff.need('staff'), wrap(async (req, res) => res.json({ staff: await staffList(), roles: staff.ROLES, perms: staff.PERMS, supportRefundMax: staff.SUPPORT_REFUND_MAX })));

// Add one staff member: an account with no usable password, and a one-time invite link to set it up.
async function addStaff(req, b) {
  const name = clean(b.name, 60);
  if (name.length < 2) return { error: 'Enter their full name.' };
  const phone = auth.normalizePhone(b.phone);
  if (!phone) return { error: 'Enter a valid mobile number, e.g. 0772 123456.' };
  const role = String(b.role || '').trim().toLowerCase();
  const key = Object.keys(staff.ROLES).find((k) => k === role || staff.ROLES[k].toLowerCase() === role);
  if (!key) return { error: 'Role must be Super admin, Operations, Support or Finance.' };
  const ex = await db.one('SELECT id, role FROM users WHERE phone = $1', [phone]);
  if (ex) return { error: ex.role === 'admin' ? 'This number is already on the staff list.' : 'This number already has a rider or driver account. Staff need their own number.' };
  const u = await db.one("INSERT INTO users(name, phone, password_hash, role, staff_role, staff_added_by) VALUES ($1,$2,$3,'admin',$4,$5) RETURNING *",
    [name, phone, await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10), key, req.user.id]);
  const token = await staff.createInvite(u.id, req.user.id);
  return { id: u.id, name, phone, role: key, link: inviteLink(req, token) };
}
r.post('/admin/staff', admin, staff.need('staff'), wrap(async (req, res) => {
  if (!(await stepup.ok(req, res, 'any'))) return;
  const out = await addStaff(req, req.body || {});
  if (out.error) return bad(res, out.error);
  await stepup.alert(`${req.user.name} added ${out.name} to the staff as ${staff.ROLES[out.role]}.`);
  req.auditExtra = { id: out.id };
  res.json(out);
}));
// Upload a list (the page reads the CSV file and sends the rows).
r.post('/admin/staff/bulk', admin, staff.need('staff'), wrap(async (req, res) => {
  const rows = Array.isArray((req.body || {}).rows) ? req.body.rows : [];
  if (!rows.length) return bad(res, 'The file has no staff in it. Use the columns name, phone, role.');
  if (rows.length > 100) return bad(res, 'Upload at most 100 staff at a time.');
  if (!(await stepup.ok(req, res, 'any'))) return;
  const results = [];
  for (const [i, row] of rows.entries()) {
    const out = await addStaff(req, row || {});
    results.push({ row: i + 1, name: clean((row || {}).name, 60), phone: String((row || {}).phone || '').slice(0, 20), ...out });
  }
  const n = results.filter((x) => !x.error).length;
  if (n) await stepup.alert(`${req.user.name} added ${n} ${n === 1 ? 'person' : 'people'} to the staff from a list.`);
  req.auditExtra = { added: n, failed: results.filter((x) => x.error).length };
  req.body = { rows: rows.length };
  res.json({ results });
}));
// Change role, name or phone; turn off (signed out everywhere at once) or back on.
r.post('/admin/staff/:id', admin, staff.need('staff'), wrap(async (req, res) => {
  const id = Number(req.params.id), b = req.body || {};
  const u = await db.one("SELECT * FROM users WHERE id = $1 AND role = 'admin'", [id]);
  if (!u) return bad(res, 'Staff member not found.', 404);
  const self = id === req.user.id;
  const role = b.role !== undefined ? (staff.ROLES[b.role] ? b.role : null) : u.staff_role;
  if (!role) return bad(res, 'Choose a role.');
  const active = b.active !== undefined ? !!b.active : !u.blocked;
  if (self && (role !== u.staff_role || !active)) return bad(res, 'You can’t change your own role or turn yourself off. Ask another super admin.');
  if (u.staff_role === 'super' && !u.blocked && (role !== 'super' || !active)) {
    const others = await db.one("SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin' AND staff_role = 'super' AND NOT blocked AND id <> $1", [id]);
    if (!others.n) return bad(res, 'Flytte needs at least one active super admin.');
  }
  const name = b.name !== undefined ? clean(b.name, 60) : u.name;
  if (name.length < 2) return bad(res, 'Enter their full name.');
  let phone = u.phone;
  if (b.phone !== undefined) {
    phone = auth.normalizePhone(b.phone);
    if (!phone) return bad(res, 'Enter a valid mobile number, e.g. 0772 123456.');
    if (phone !== u.phone && await db.one('SELECT id FROM users WHERE phone = $1', [phone])) return bad(res, 'That number already has a Flytte account.');
  }
  if (!(await stepup.ok(req, res, 'any'))) return;
  await db.query('UPDATE users SET staff_role = $1, blocked = $2, name = $3, phone = $4 WHERE id = $5', [role, !active, name, phone, id]);
  if (role !== u.staff_role || phone !== u.phone || active === u.blocked) await stepup.alert(`${req.user.name} changed ${name}’s staff account: ${active ? staff.ROLES[role] : 'turned off'}${phone !== u.phone ? ', new number ' + phone : ''}.`);
  req.auditExtra = { before: { role: u.staff_role, active: !u.blocked, name: u.name, phone: u.phone } };
  // Turned off, or their access changed: end their sessions now (they sign in again to pick up a new role).
  if (!active || role !== u.staff_role) {
    await db.query('UPDATE sessions SET revoked = TRUE WHERE user_id = $1', [id]);
    if (rt.io) rt.io.in(`user:${id}`).disconnectSockets(true);
  }
  if (!active) await db.query('UPDATE staff_invites SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [id]);
  res.json({ ok: true, staff: await staffList() });
}));
// A new invite link: for someone whose link ran out, or who lost their phone. When they use it, they
// choose a new password and set up the authenticator again; until then their old sign-in still works.
r.post('/admin/staff/:id/invite', admin, staff.need('staff'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return bad(res, 'You can’t make an invite for yourself.');
  const u = await db.one("SELECT * FROM users WHERE id = $1 AND role = 'admin'", [id]);
  if (!u) return bad(res, 'Staff member not found.', 404);
  if (u.blocked) return bad(res, 'Turn this staff member back on first.');
  if (!(await stepup.ok(req, res, 'any'))) return;
  const token = await staff.createInvite(id, req.user.id);
  await stepup.alert(`${req.user.name} made a new invite link for ${u.name}.`);
  res.json({ link: inviteLink(req, token), hours: staff.INVITE_HOURS });
}));

// The audit log: newest first, 100 at a time. ?staff=<id> &q=<words> &before=<id>
r.get('/admin/audit', admin, staff.need('staff'), wrap(async (req, res) => {
  const params = [], where = [];
  if (whole(req.query.staff)) { params.push(whole(req.query.staff)); where.push(`staff_id = $${params.length}`); }
  if (whole(req.query.before)) { params.push(whole(req.query.before)); where.push(`id < $${params.length}`); }
  const q = clean(req.query.q, 60);
  if (q) { params.push('%' + likeSafe(q) + '%'); where.push(`(action ILIKE $${params.length} OR target ILIKE $${params.length} OR detail ILIKE $${params.length} OR staff_name ILIKE $${params.length})`); }
  const { rows } = await db.query(`SELECT * FROM admin_audit ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC${paged(req, 100)}`, params);
  res.json(rows.map((x) => ({ id: x.id, at: x.created_at, staff: x.staff_id ? { id: x.staff_id, name: x.staff_name, role: x.staff_role } : null,
    action: x.action, target: x.target, detail: (() => { try { return JSON.parse(x.detail); } catch { return x.detail; } })(), ip: x.ip })));
}));

// ---------- Search and a person's page ----------
const likeSafe = (s) => String(s).replace(/[\\%_]/g, (c) => '\\' + c);
r.get('/admin/search', admin, staff.need('view'), wrap(async (req, res) => {
  const q = clean(req.query.q, 60);
  if (q.length < 2) return res.json({ people: [], trips: [] });
  const digits = q.replace(/\D/g, '');
  const phone = auth.normalizePhone(q);
  const like = '%' + likeSafe(q) + '%';
  const plate = '%' + likeSafe(q.replace(/\s/g, '').toUpperCase()) + '%';
  const { rows: people } = await db.query(`SELECT u.id, u.name, u.phone, u.role, u.blocked, u.wallet_balance, d.plate, d.status AS driver_status
    FROM users u LEFT JOIN drivers d ON d.user_id = u.id
    WHERE u.role IN ('rider','driver') AND u.deleted_at IS NULL AND (
      u.name ILIKE $1 OR u.phone = $2 OR ($3 <> '' AND length($3) >= 6 AND u.phone LIKE '%' || $3)
      OR REPLACE(UPPER(COALESCE(d.plate,'')), ' ', '') LIKE $4)
    ORDER BY (u.phone = $2) DESC, u.id DESC LIMIT 30`, [like, phone || '', digits.replace(/^0/, ''), plate]);
  const trips = [];
  const tid = /^#?\d{1,9}$/.test(q) ? Number(q.replace('#', '')) : null;
  if (tid) { const t = await rt.loadTrip(tid).catch(() => null); if (t) trips.push(rt.view(t, 'admin')); }
  res.json({ people: people.map((x) => ({ id: x.id, name: x.name, phone: x.phone, role: x.role, blocked: x.blocked, wallet: x.wallet_balance, plate: x.plate, driverStatus: x.driver_status })), trips });
}));

r.get('/admin/users/:id', admin, staff.need('view'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.one("SELECT * FROM users WHERE id = $1 AND role <> 'admin'", [id]);
  if (!u) return bad(res, 'Account not found.', 404);
  const d = u.role === 'driver' ? await db.one('SELECT * FROM drivers WHERE user_id = $1', [id]) : null;
  const { rows: trips } = await db.query(`SELECT t.id, t.status, t.service, t.fare, t.discount, t.refunded, t.cancel_fee, t.payment_method, t.payment_status, t.created_at, t.completed_at,
      t.pickup_address, t.drop_address, t.rider_id, t.driver_id, ru.name AS rider_name, du.name AS driver_name
    FROM trips t LEFT JOIN users ru ON ru.id = t.rider_id LEFT JOIN users du ON du.id = t.driver_id
    WHERE t.rider_id = $1 OR t.driver_id = $1 ORDER BY t.id DESC LIMIT 30`, [id]);
  const { rows: txs } = await db.query('SELECT id, type, amount, trip_id, note, created_at FROM transactions WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [id]);
  const { rows: pays } = can(req, 'money') ? await db.query('SELECT tx_ref, purpose, amount, status, provider, trip_id, created_at FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20', [id]) : { rows: [] };
  const { rows: sessions } = await db.query('SELECT device, created_at, last_seen FROM sessions WHERE user_id = $1 AND revoked = FALSE ORDER BY last_seen DESC LIMIT 10', [id]);
  const counts = await db.one(`SELECT
      (SELECT COUNT(*)::int FROM trips WHERE (rider_id = $1 OR driver_id = $1) AND status = 'completed') AS completed,
      (SELECT COUNT(*)::int FROM trip_issues WHERE user_id = $1) AS issues,
      (SELECT COUNT(*)::int FROM driver_reports WHERE driver_id = $1 AND dismissed = FALSE) AS reports`, [id]);
  res.json({
    user: { id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role, blocked: u.blocked, wallet: u.wallet_balance, createdAt: u.created_at,
      rating: u.rating_count ? Math.round((u.rating_sum / u.rating_count) * 10) / 10 : null },
    driver: d && { status: d.status, vehicleType: d.vehicle_type, plate: d.plate, vehicle: [d.vehicle_color, d.vehicle_make].filter(Boolean).join(' '), balance: d.earnings_balance, momoNumber: d.momo_number },
    counts,
    trips: trips.map((t) => ({ id: t.id, status: t.status, service: t.service, fare: t.fare, paid: t.fare - (t.discount || 0), refunded: t.refunded || 0, cancelFee: t.cancel_fee || 0,
      paymentMethod: t.payment_method, paymentStatus: t.payment_status, at: t.completed_at || t.created_at, pickup: t.pickup_address, drop: t.drop_address,
      as: t.rider_id === id ? 'rider' : 'driver', other: t.rider_id === id ? t.driver_name : t.rider_name })),
    transactions: txs.map((x) => ({ id: x.id, type: x.type, amount: x.amount, tripId: x.trip_id, note: x.note, at: x.created_at })),
    payments: pays.map((p) => ({ ref: p.tx_ref, purpose: p.purpose, amount: p.amount, status: p.status, provider: p.provider, tripId: p.trip_id, at: p.created_at })),
    sessions: sessions.map((x) => ({ device: x.device, since: x.created_at, lastSeen: x.last_seen })),
  });
}));
const can = (req, perm) => staff.can(req.user, perm);

r.post('/admin/users/:id/profile', admin, staff.need('users.manage'), wrap(async (req, res) => {
  const id = Number(req.params.id), b = req.body || {};
  const u = await db.one("SELECT * FROM users WHERE id = $1 AND role <> 'admin' AND deleted_at IS NULL", [id]);
  if (!u) return bad(res, 'Account not found.', 404);
  const name = b.name !== undefined ? clean(b.name, 60) : u.name;
  if (name.length < 2) return bad(res, 'Enter their full name.');
  let phone = u.phone;
  if (b.phone !== undefined && String(b.phone).trim()) {
    phone = auth.normalizePhone(b.phone, auth.ccOf(u.phone));
    if (!phone) return bad(res, 'Enter a valid mobile number, e.g. 0772 123456.');
    if (phone !== u.phone && await db.one('SELECT id FROM users WHERE phone = $1', [phone])) return bad(res, 'That number already has a Flytte account.');
  }
  await db.query('UPDATE users SET name = $1, phone = $2 WHERE id = $3', [name, phone, id]);
  req.auditExtra = { before: { name: u.name, phone: u.phone } };
  res.json({ ok: true });
}));
// Sign someone out of every phone (e.g. a lost or stolen phone).
r.post('/admin/users/:id/signout', admin, staff.need('users.manage'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.one("SELECT id, role FROM users WHERE id = $1 AND role <> 'admin'", [id]);
  if (!u) return bad(res, 'Account not found.', 404);
  await endSessions(u);
  res.json({ ok: true });
}));

// Add or take money from a rider's wallet or a driver's balance, with a reason. Finance and super admin.
r.post('/admin/users/:id/adjust', admin, staff.need('wallet.adjust'), wrap(async (req, res) => {
  const id = Number(req.params.id), b = req.body || {};
  const amount = Math.round(Number(b.amount));
  const reason = clean(b.reason, 200);
  if (!amount || Math.abs(amount) > 5000000) return bad(res, 'Enter an amount in UGX: positive to add, negative (with a minus) to take away.');
  if (reason.length < 5) return bad(res, 'Write the reason. It is shown to the person and kept in the audit log.');
  const account = b.account === 'driver' ? 'driver' : 'wallet';
  const capped = staff.roleOf(req.user) !== 'super';
  if (capped && Math.abs(amount) > FINANCE_ONE) return bad(res, `Finance can change a balance by up to UGX ${FINANCE_ONE.toLocaleString()} at a time. Ask a super admin for more.`, 403);
  if (Math.abs(amount) >= CONFIRM_FROM && !(await stepup.ok(req, res, 'any'))) return;
  const out = await db.tx(async (t) => {
    if (capped) {
      await t.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);   // two at once can't both slip under the day's ceiling
      const used = Number((await t.one('SELECT COALESCE(SUM(ABS(amount)),0)::bigint n FROM transactions WHERE by_staff = $1 AND created_at >= $2', [req.user.id, company.dayStart()])).n);
      if (used + Math.abs(amount) > FINANCE_DAY) return { error: `You can change balances by up to UGX ${FINANCE_DAY.toLocaleString()} a day. UGX ${Math.max(0, FINANCE_DAY - used).toLocaleString()} is left today.` };
    }
    const u = await t.one("SELECT id, role, wallet_balance FROM users WHERE id = $1 AND role <> 'admin' AND deleted_at IS NULL FOR UPDATE", [id]);
    if (!u) return { error: 'Account not found.' };
    if (account === 'driver') {
      const d = await t.one('SELECT earnings_balance FROM drivers WHERE user_id = $1 FOR UPDATE', [id]);
      if (!d) return { error: 'This person isn’t a driver.' };
      await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [amount, id]);
      await t.query("INSERT INTO transactions(user_id, type, amount, note, by_staff) VALUES ($1,'adjustment',$2,$3,$4)", [id, amount, 'Flytte adjustment: ' + reason, req.user.id]);
      return { before: d.earnings_balance, after: d.earnings_balance + amount };
    }
    if (u.wallet_balance + amount < 0) return { error: `The wallet has only UGX ${u.wallet_balance.toLocaleString()}. You can’t take more than that.` };
    await t.query('UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2', [amount, id]);
    await t.query("INSERT INTO transactions(user_id, type, amount, note, by_staff) VALUES ($1,'adjustment',$2,$3,$4)", [id, amount, 'Flytte adjustment: ' + reason, req.user.id]);
    return { before: u.wallet_balance, after: u.wallet_balance + amount };
  });
  if (out.error) return bad(res, out.error);
  req.auditExtra = { account, ...out };
  const text = `${amount > 0 ? 'Flytte added' : 'Flytte took'} UGX ${Math.abs(amount).toLocaleString()} ${amount > 0 ? 'to' : 'from'} your ${account === 'driver' ? 'balance' : 'wallet'}: ${reason}`;
  rt.notify(id, 'toast', { text });
  rt.notify(id, account === 'driver' ? 'earnings:update' : 'wallet:update', {});
  res.json({ ok: true, ...out });
}));

// Refund a trip to the rider's wallet. Flytte pays the refund; the driver keeps their earnings.
// Support staff can refund up to SUPPORT_REFUND_MAX at a time.
r.post('/admin/trips/:id/refund', admin, staff.need('refund'), wrap(async (req, res) => {
  const id = Number(req.params.id), b = req.body || {};
  const amount = Math.round(Number(b.amount));
  const reason = clean(b.reason, 200);
  if (!(amount > 0)) return bad(res, 'Enter the amount to refund in UGX.');
  if (reason.length < 5) return bad(res, 'Write the reason. The rider sees it.');
  if (staff.roleOf(req.user) === 'support' && amount > staff.SUPPORT_REFUND_MAX) return bad(res, `Support can refund up to UGX ${staff.SUPPORT_REFUND_MAX.toLocaleString()}. Ask finance for more.`, 403);
  if (amount >= CONFIRM_FROM && !(await stepup.ok(req, res, 'any'))) return;
  const out = await db.tx(async (t) => {
    const trip = await t.one('SELECT * FROM trips WHERE id = $1 FOR UPDATE', [id]);
    if (!trip) return { error: 'Trip not found.' };
    if (trip.payment_method === 'business') return { error: 'A business trip was paid by the company. Change the business account’s balance instead.' };
    if (trip.status === 'completed' && trip.payment_status === 'pending') return { error: 'This trip hasn’t been paid yet, so there is nothing to refund.' };
    const paid = trip.status === 'completed' ? trip.fare - (trip.discount || 0) + (trip.no_show_fee || 0) : (trip.cancel_fee || 0) + (trip.no_show_fee || 0);
    const left = paid - (trip.refunded || 0);
    if (left <= 0) return { error: 'Nothing left to refund on this trip.' };
    if (amount > left) return { error: `You can refund at most UGX ${left.toLocaleString()} on this trip.` };
    await t.query('UPDATE trips SET refunded = refunded + $1 WHERE id = $2', [amount, id]);
    await t.query('UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2', [amount, trip.rider_id]);
    await t.query("INSERT INTO transactions(user_id, type, amount, trip_id, note) VALUES ($1,'refund',$2,$3,$4)", [trip.rider_id, amount, id, 'Refund: ' + reason]);
    return { riderId: trip.rider_id, refunded: (trip.refunded || 0) + amount, left: left - amount };
  });
  if (out.error) return bad(res, out.error);
  req.auditExtra = { riderId: out.riderId };
  rt.notify(out.riderId, 'toast', { text: `Flytte refunded UGX ${amount.toLocaleString()} to your wallet.` });
  rt.notify(out.riderId, 'wallet:update', {});
  dtools.push(out.riderId, { app: 'rider', type: 'refund', tag: `refund-${id}`, title: 'Refund to your wallet', body: `UGX ${amount.toLocaleString()} for trip #${id}: ${reason}`.slice(0, 140), tripId: id }, { ttl: 86400, urgency: 'normal' }).catch(() => {});
  res.json({ ok: true, refunded: out.refunded, left: out.left });
}));

// Cancel a trip that is stuck (e.g. the driver's phone died mid-trip). No fees are charged.
r.post('/admin/trips/:id/cancel', admin, staff.need('trips.manage'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const reason = clean((req.body || {}).reason, 200);
  if (reason.length < 5) return bad(res, 'Write why the trip is being cancelled.');
  const t = await db.one(`UPDATE trips SET status = 'cancelled', cancelled_by = 'admin', cancel_reason = $1 WHERE id = $2
    AND status IN ('scheduled','requested','accepted','arrived','in_progress') RETURNING *`, [reason, id]);
  if (!t) return bad(res, 'Only a trip that hasn’t finished can be cancelled.');
  rt.clearOffer(id);
  if (t.driver_id) {
    rt.setDriverFree(t.driver_id, id);
    rt.notify(t.driver_id, 'toast', { text: `Flytte cancelled trip #${id}. You’re free for the next request.` });
  }
  await db.tx((tx) => ledger.releaseHold(tx, id));
  rt.notify(t.rider_id, 'toast', { text: `Flytte cancelled your trip: ${reason}` });
  await rt.broadcast(id);
  res.json({ ok: true, goods: t.goods_total != null });
}));

// ---------- Payments and the Relworx check ----------
r.get('/admin/payments', admin, staff.need('money'), wrap(async (req, res) => {
  const params = [], where = [];
  const status = String(req.query.status || '');
  if (status === 'stuck') where.push("p.status = 'pending' AND p.created_at < NOW() - INTERVAL '10 minutes'");
  else if (status === 'unpaid') where.push("p.status IN ('failed','expired')");
  else if (['pending', 'successful', 'failed', 'expired'].includes(status)) { params.push(status); where.push(`p.status = $${params.length}`); }
  const q = clean(req.query.q, 60);
  if (q) { params.push('%' + likeSafe(q) + '%'); where.push(`(p.tx_ref ILIKE $${params.length} OR u.name ILIKE $${params.length} OR u.phone ILIKE $${params.length})`); }
  const { rows } = await db.query(`SELECT p.*, u.name, u.phone FROM payments p JOIN users u ON u.id = p.user_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.created_at DESC${paged(req, 200)}`, params);
  const list = rows.map((p) => ({ ref: p.tx_ref, user: { id: p.user_id, name: p.name, phone: p.phone }, purpose: p.purpose, amount: p.amount, fee: p.fee, status: p.status, provider: p.provider, providerRef: p.provider_ref, tripId: p.trip_id, at: p.created_at }));
  if (req.query.list) return res.json({ payments: list });   // more of the list: the books are already on screen
  // The books, all time: money in through Relworx, money out to drivers, and what Flytte holds for people.
  const m = await db.one(`SELECT
      (SELECT COALESCE(SUM(amount),0)::bigint FROM payments WHERE status = 'successful' AND provider IN ('relworx','relworx_card','bank')) AS "inAmount",
      (SELECT COALESCE(SUM(fee),0)::bigint FROM payments WHERE status = 'successful' AND provider IN ('relworx','relworx_card','bank')) AS "inFees",
      (SELECT COALESCE(SUM(amount - driver_fee),0)::bigint FROM withdrawals WHERE status = 'paid') AS "outAmount",
      (SELECT COALESCE(SUM(fee),0)::bigint FROM withdrawals WHERE status = 'paid') AS "outFees",
      (SELECT COALESCE(SUM(amount),0)::bigint FROM withdrawals WHERE status IN ('pending','sending')) AS "outWaiting",
      (SELECT COALESCE(SUM(wallet_balance),0)::bigint FROM users WHERE role = 'rider') + (SELECT COALESCE(SUM(prepaid),0)::bigint FROM trips WHERE prepaid > 0) AS "riderWallets",
      (SELECT COALESCE(SUM(wallet_balance),0)::bigint FROM companies WHERE wallet_balance > 0) AS "businessWallets",
      (SELECT COALESCE(SUM(amount),0)::bigint FROM company_withdrawals WHERE status IN ('paid','recorded')) AS "companyOut",
      (SELECT COALESCE(SUM(fee),0)::bigint FROM company_withdrawals WHERE status IN ('paid','recorded')) AS "companyFees",
      (SELECT COALESCE(SUM(earnings_balance),0)::bigint FROM drivers WHERE earnings_balance > 0) AS "owedToDrivers",
      (SELECT COALESCE(-SUM(earnings_balance),0)::bigint FROM drivers WHERE earnings_balance < 0) AS "owedByDrivers",
      (SELECT COUNT(*)::int FROM payments WHERE status = 'pending' AND created_at < NOW() - INTERVAL '10 minutes') AS stuck,
      (SELECT COUNT(*)::int FROM payments WHERE status = 'failed' AND created_at > NOW() - INTERVAL '7 days') AS "failedWeek"`);
  const n = (k) => Number(m[k]) || 0;
  const relworx = await payouts.balance().catch(() => null);
  // Relworx wallet should hold roughly: in − fees on the way in − paid out − fees on the way out.
  const expected = n('inAmount') - n('inFees') - n('outAmount') - n('outFees') - n('companyOut') - n('companyFees');
  res.json({
    payments: list,
    books: { inAmount: n('inAmount'), inFees: n('inFees'), outAmount: n('outAmount'), outFees: n('outFees'), outWaiting: n('outWaiting'), riderWallets: n('riderWallets'), businessWallets: n('businessWallets'), companyOut: n('companyOut') + n('companyFees'),
      owedToDrivers: n('owedToDrivers'), owedByDrivers: n('owedByDrivers'), stuck: m.stuck, failedWeek: m.failedWeek,
      relworxBalance: relworx, expected },
  });
}));
// Ask Relworx about one payment again (e.g. a rider says they paid but the app didn't see it).
r.post('/admin/payments/:ref/recheck', admin, staff.need('money'), wrap(async (req, res) => {
  const ref = String(req.params.ref).slice(0, 80);
  const p = await db.one('SELECT * FROM payments WHERE tx_ref = $1', [ref]);
  if (!p) return bad(res, 'Payment not found.', 404);
  const before = p.status;
  const out = await payments.verifyAndApply(ref, { again: true }).catch((e) => ({ ok: false, reason: e.message }));
  if (out.ok && out.payment && out.payment.newly) await paymentSettled(out.payment);
  const after = await db.one('SELECT status FROM payments WHERE tx_ref = $1', [ref]);
  req.auditExtra = { before, after: after.status };
  res.json({ ok: true, status: after.status, reason: out.ok ? null : out.reason || null });
}));

// ---------- Exports (CSV) ----------
// A cell that starts with = + - @ could run as a formula in Excel; a leading ' stops that.
const csvCell = (v) => {
  if (v == null) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const EXPORTS = {
  trips: { perm: 'export', sql: `SELECT t.id, t.created_at, t.completed_at, t.status, t.service, t.fare, t.discount, t.commission, t.refunded, t.cancel_fee, t.no_show_fee, t.tip,
      t.payment_method, t.payment_status, t.rider_id, ru.name AS rider, t.driver_id, du.name AS driver, t.company_id, t.distance_km, t.pickup_address, t.drop_address
    FROM trips t LEFT JOIN users ru ON ru.id = t.rider_id LEFT JOIN users du ON du.id = t.driver_id WHERE t.created_at >= $1 AND t.created_at < $2 ORDER BY t.id` },
  payments: { perm: 'export', sql: `SELECT p.tx_ref, p.created_at, p.status, p.purpose, p.amount, p.fee, p.provider, p.provider_ref, p.trip_id, p.user_id, u.name, u.phone
    FROM payments p JOIN users u ON u.id = p.user_id WHERE p.created_at >= $1 AND p.created_at < $2 ORDER BY p.created_at` },
  payouts: { perm: 'export', sql: `SELECT w.id, w.created_at, w.processed_at, w.status, w.amount, w.fee, w.momo_number, w.driver_id, u.name
    FROM withdrawals w JOIN users u ON u.id = w.driver_id WHERE w.created_at >= $1 AND w.created_at < $2 ORDER BY w.id` },
  transactions: { perm: 'export', sql: `SELECT x.id, x.created_at, x.user_id, u.name, u.role, x.type, x.amount, x.trip_id, x.note
    FROM transactions x JOIN users u ON u.id = x.user_id WHERE x.created_at >= $1 AND x.created_at < $2 ORDER BY x.id` },
  audit: { perm: 'staff', sql: 'SELECT id, created_at, staff_id, staff_name, staff_role, action, target, detail, ip FROM admin_audit WHERE created_at >= $1 AND created_at < $2 ORDER BY id' },
};
r.get('/admin/export/:kind', admin, staff.need('view'), wrap(async (req, res) => {
  const ex = EXPORTS[req.params.kind];
  if (!ex) return bad(res, 'Unknown export.', 404);
  if (!can(req, ex.perm)) return bad(res, 'Your staff role can’t do this. Ask a super admin.', 403);
  const day = (v, def) => { const d = v ? new Date(String(v) + 'T00:00:00+03:00') : def; return isNaN(d) ? def : d; };
  const to = new Date(day(req.query.to, new Date()).getTime() + (req.query.to ? 86400e3 : 0));
  const from = day(req.query.from, new Date(to.getTime() - 30 * 86400e3));
  if (to - from > 366 * 86400e3 || to <= from) return bad(res, 'Choose a date range of up to one year.');
  const { rows, fields } = await db.query(ex.sql, [from, to]).then((r0) => ({ rows: r0.rows, fields: r0.rows[0] ? Object.keys(r0.rows[0]) : [] }));
  const head = fields.length ? fields : ['no rows in this range'];
  const body = [head.join(','), ...rows.map((x) => head.map((k) => csvCell(x[k])).join(','))].join('\r\n');
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="flytte-${req.params.kind}-${from.toISOString().slice(0, 10)}-to-${new Date(to - 1).toISOString().slice(0, 10)}.csv"`);
  res.set('Cache-Control', 'no-store');
  res.send('﻿' + body);
}));

// Flytte for Business, Flytte for Shops and school runs have their own files.
require('./bizroutes')(r, { wrap, bad, limit, clean, baseUrl, point, walletLocked, whole });

module.exports = r;
