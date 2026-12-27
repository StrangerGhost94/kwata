// "Prove it's you" for staff. Being signed in isn't enough for the actions that move money or change who may
// do what: each needs a fresh proof, good for that one exact request, for two minutes, once.
//   'key'  : the fingerprint / face (a passkey, one that has passed its 24-hour wait). Company money.
//   'any'  : a passkey or a 6-digit authenticator code. Staff, settings, larger balance changes.
// How it runs: the console sends a request; the route answers code STEPUP; the console proves it for that same
// method, path and body, gets a pass, and sends the request again with the pass in the X-Flytte-Pass header.
// Challenges and passes live in memory: a restart only means proving it again.
const crypto = require('crypto');
const { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } = require('@simplewebauthn/server');
const db = require('./db');
const staff = require('./staff');
const { site } = require('./walletlock');

const LIVE = !!process.env.DATABASE_URL || process.env.NODE_ENV === 'production';
const KEY_WAIT = 24 * 3600e3;
// On a development computer the everyday 'any' proofs are off unless STEPUP=on, so the older tests can run. 'key' never is.
const RELAXED = !LIVE && process.env.STEPUP !== 'on';
const PASS_TTL = 2 * 60e3, CH_TTL = 5 * 60e3;
const passes = new Map();       // pass -> { user, sid, act, level, at }
const challenges = new Map();   // user:sid -> { challenge, kind, act, at }
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of passes) if (now - v.at > PASS_TTL) passes.delete(k);
  for (const [k, v] of challenges) if (now - v.at > CH_TTL) challenges.delete(k);
}, 60e3).unref();

const fail = (msg, status = 400, code) => Object.assign(new Error(msg), { status, code });
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const who = (req) => `${req.user.id}:${req.sid}`;
const actOf = (method, path, body) => crypto.createHash('sha256').update(JSON.stringify([String(method || 'POST').toUpperCase(), String(path || ''), body && typeof body === 'object' ? body : {}])).digest('hex');
function take(req, kind) {
  const c = challenges.get(who(req)); challenges.delete(who(req));
  if (!c || c.kind !== kind || Date.now() - c.at > CH_TTL) throw fail('That took too long. Try again.');
  return c;
}
const keysOf = async (userId) => (await db.query('SELECT * FROM staff_keys WHERE user_id = $1 AND removed_at IS NULL ORDER BY id', [userId])).rows;
const transports = (k) => (k.transports ? k.transports.split(',') : undefined);
const isReady = (k) => new Date(k.money_at).getTime() <= Date.now();

// Is this request proven? If not, answers it (code STEPUP or NEED_KEY) and returns false.
async function ok(req, res, level) {
  if (level === 'any' && RELAXED) return true;
  const id = String(req.headers['x-flytte-pass'] || ''), p = passes.get(id);
  if (p) {
    passes.delete(id);   // once only, whatever happens next
    if (p.user === req.user.id && p.sid === req.sid && Date.now() - p.at < PASS_TTL && (level === 'any' || p.level === 'key') && p.act === actOf(req.method, req.path, req.body)) return true;
  }
  if (level === 'key') {
    const keys = await keysOf(req.user.id);
    if (!keys.length) { res.status(403).json({ error: 'Add your fingerprint or face in Security first.', code: 'NEED_KEY' }); return false; }
    if (!keys.some(isReady)) { res.status(403).json({ error: 'Your new passkey can approve money 24 hours after you added it.', code: 'KEY_WAITS' }); return false; }
  }
  res.status(403).json({ error: 'Confirm it’s you.', code: level === 'key' ? 'STEPUP_KEY' : 'STEPUP' });
  return false;
}

// What the console needs to ask for a proof of one request.
async function options(req) {
  const b = req.body || {}, act = actOf(b.method, b.path, b.body);
  const keys = (await keysOf(req.user.id)).filter((k) => b.level !== 'key' || isReady(k));
  if (!keys.length) return { key: null };
  const o = await generateAuthenticationOptions({ rpID: site(req).rpID, userVerification: 'required', allowCredentials: keys.map((k) => ({ id: k.cred_id, transports: transports(k) })) });
  challenges.set(who(req), { challenge: o.challenge, kind: 'auth', act, at: Date.now() });
  return { key: o };
}
function issue(req, act, level) {
  const id = crypto.randomBytes(32).toString('base64url');
  passes.set(id, { user: req.user.id, sid: req.sid, act, level, at: Date.now() });
  return { pass: id };
}
async function prove(req) {
  const b = req.body || {};
  if (!b.credential) {
    await needCode(req, b.code);
    return issue(req, actOf(b.method, b.path, b.body), 'code');
  }
  const c = take(req, 'auth'), { origin, rpID } = site(req);
  const k = await db.one('SELECT * FROM staff_keys WHERE user_id = $1 AND cred_id = $2 AND removed_at IS NULL', [req.user.id, String(b.credential.id || '')]);
  if (!k) throw fail('This passkey isn’t on your account.');
  let v;
  try {
    v = await verifyAuthenticationResponse({ response: b.credential, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: k.cred_id, publicKey: Buffer.from(k.public_key, 'base64url'), counter: Number(k.counter) || 0, transports: transports(k) } });
  } catch (e) { console.error('staff passkey:', e.message); }
  if (!v || !v.verified) throw fail('That didn’t match. Try again.');
  await db.query('UPDATE staff_keys SET counter = $1, last_used_at = NOW() WHERE id = $2', [v.authenticationInfo.newCounter || 0, k.id]);
  return issue(req, c.act, isReady(k) ? 'key' : 'new-key');
}
// An authenticator code. Backup codes are for signing in only.
async function needCode(req, raw) {
  const code = String(raw || '').replace(/\s/g, '');
  const u = /^\d{6}$/.test(code) ? await db.one('SELECT * FROM users WHERE id = $1', [req.user.id]) : null;
  if (!u || (await staff.checkCode(u, code)) !== 'totp') throw fail('That code isn’t right, or was already used. Wait for the next one.');
}

// ---------- Adding and removing a passkey ----------
async function addOptions(req) {
  await needCode(req, (req.body || {}).code);
  const u = req.user, keys = await keysOf(u.id);
  if (keys.length >= 5) throw fail('You have five passkeys. Remove one first.');
  const o = await generateRegistrationOptions({ rpName: 'Flytte Admin', rpID: site(req).rpID, userID: new TextEncoder().encode(`flytte-staff-${u.id}`), userName: u.phone, userDisplayName: u.name || u.phone,
    attestationType: 'none', excludeCredentials: keys.map((k) => ({ id: k.cred_id, transports: transports(k) })), authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' } });
  challenges.set(who(req), { challenge: o.challenge, kind: 'reg', at: Date.now() });
  return o;
}
async function add(req) {
  const c = take(req, 'reg'), { origin, rpID } = site(req), b = req.body || {};
  let v;
  try { v = await verifyRegistrationResponse({ response: b.credential, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true }); }
  catch (e) { console.error('staff passkey set-up:', e.message); }
  if (!v || !v.verified || !v.registrationInfo) throw fail('This device couldn’t confirm it’s you. Try again.');
  const k = v.registrationInfo.credential, device = require('./auth').deviceName(String(req.headers['user-agent'] || ''));
  // The very first passkey works at once. Every later one waits, and all super admins are told.
  const first = !(await db.one('SELECT id FROM staff_keys LIMIT 1'));
  const moneyAt = new Date(Date.now() + (first ? 0 : KEY_WAIT));
  await db.query('INSERT INTO staff_keys(user_id, cred_id, public_key, counter, transports, device, money_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [req.user.id, k.id, b64u(k.publicKey), k.counter || 0, (k.transports || []).join(',') || null, device, moneyAt]);
  await staff.audit({ user: req.user, action: 'Added a passkey', detail: { device, moneyFrom: moneyAt.toISOString() }, ip: req.ip });
  await alert(`${req.user.name} added a passkey to Flytte Admin (${device}).`);
  return { ok: true, moneyAt };
}
async function remove(req) {
  const k = await db.one('UPDATE staff_keys SET removed_at = NOW() WHERE id = $1 AND user_id = $2 AND removed_at IS NULL RETURNING device', [Number(req.params.id) || 0, req.user.id]);
  if (!k) throw fail('That passkey is already gone.', 404);
  await staff.audit({ user: req.user, action: 'Removed a passkey', detail: { device: k.device }, ip: req.ip });
  await alert(`${req.user.name} removed a passkey from Flytte Admin (${k.device}).`);
  return { ok: true };
}

// ---------- Alerts ----------
// Kept in Security, shown in the console, and texted to every super admin. A text that fails never stops the action.
async function alert(text) {
  await db.query('INSERT INTO staff_alerts(text) VALUES ($1)', [String(text).slice(0, 300)]);
  const { rows } = await db.query("SELECT id, phone FROM users WHERE role = 'admin' AND staff_role = 'super' AND NOT blocked AND deleted_at IS NULL");
  const rt = require('./realtime'), sms = require('./sms');
  for (const u of rows) {
    try { rt.notify(u.id, 'toast', { text }); } catch { /* not connected */ }
    if (sms.enabled()) sms.send(u.phone, `Flytte: ${text} Not you? Open Admin and tap Freeze.`).catch((e) => console.error('alert SMS:', e.message));
  }
}

module.exports = { ok, options, prove, addOptions, add, remove, keysOf, isReady, alert };
