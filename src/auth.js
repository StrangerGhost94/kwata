const jwt = require('jsonwebtoken');
const db = require('./db');

const DEV_SECRET = 'dev-only-secret-change-me';
const SECRET = process.env.JWT_SECRET || DEV_SECRET;
const LIVE = !!process.env.DATABASE_URL || process.env.NODE_ENV === 'production';
// Anyone who knows the development secret could sign themselves in as an admin,
// so a live server refuses to start without a real one.
if (LIVE && SECRET === DEV_SECRET) {
  throw new Error('JWT_SECRET is not set. Add a long random value in the server environment (Railway → Variables).');
}
if (LIVE && SECRET.length < 24) console.warn('⚠️  JWT_SECRET is short. Use 32+ random characters.');

// Sessions stay signed in until the person logs out: a token lasts 180 days and is renewed
// (sliding) whenever the app is used, so an active rider or driver is never signed out.
const SESSION_DAYS = 180;
// Staff (role 'admin') get a short session instead: 12 hours from sign-in, never renewed, marked
// `st` so admin sign-ins from before staff accounts (which skipped the authenticator code) don't work.
const STAFF_HOURS = 12, STAFF_IDLE_MIN = 30;
const isStaff = (u) => u && u.role === 'admin';
// `sid` names the session (one per signed-in phone), so the rider can see and sign out their devices.
function sign(user, sid) {
  if (isStaff(user)) return jwt.sign({ id: user.id, role: user.role, st: 1, ...(sid ? { sid } : {}) }, SECRET, { expiresIn: STAFF_HOURS + 'h' });
  return jwt.sign({ id: user.id, role: user.role, ...(sid ? { sid } : {}) }, SECRET, { expiresIn: SESSION_DAYS + 'd' });
}
// "Android phone · Chrome", "iPhone · Safari": enough to recognise a device, nothing more.
function deviceName(ua = '') {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows computer' : /Linux/.test(ua) ? 'Linux computer' : 'Device';
  const br = /EdgA?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\/|Opera/.test(ua) ? 'Opera' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}
// A copy of the session in an HttpOnly cookie, so the app can sign back in by itself if the
// phone clears the app's saved data (iOS does this to web apps). One per app role.
const cookieName = (role) => 'fs_' + (['rider', 'driver', 'admin'].includes(role) ? role : 'rider');
function readCookie(req, name) {
  const m = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  try { return m ? decodeURIComponent(m.slice(name.length + 1)) : null; } catch { return null; }   // a damaged cookie
}
function setSessionCookie(req, res, user, token) {
  const secure = (req.headers['x-forwarded-proto'] || req.protocol) === 'https';
  res.append('Set-Cookie', `${cookieName(user.role)}=${encodeURIComponent(token)}; Path=/api/auth; Max-Age=${isStaff(user) ? STAFF_HOURS * 3600 : SESSION_DAYS * 86400}; HttpOnly; ${isStaff(user) ? 'SameSite=Strict' : 'SameSite=Lax'}${secure ? '; Secure' : ''}`);
  // The session cookie is only ever sent to /api/auth. This one says nothing but "rides with Flytte", so flytte.co/ opens the app instead of the front page.
  if (cookieName(user.role) === 'fs_rider') res.append('Set-Cookie', `flytte_app=1; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
}
function clearSessionCookie(req, res, role) {
  if (cookieName(role) === 'fs_rider') res.append('Set-Cookie', 'flytte_app=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
  res.append('Set-Cookie', `${cookieName(role)}=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Lax`);
}
// Issue a session: the token for the app, plus the cookie copy.
function issue(req, res, user) {
  const sid = require('crypto').randomBytes(12).toString('base64url');
  db.query('INSERT INTO sessions(id, user_id, device) VALUES ($1,$2,$3)', [sid, user.id, deviceName(String(req.headers['user-agent'] || ''))]).catch(() => {});
  const token = sign(user, sid); setSessionCookie(req, res, user, token); return token;
}

// Has this sign-in been ended (log out, "sign out other phones", or by the Flytte team)?
async function ended(payload, user) {
  if (payload.sid) { const s = await db.one('SELECT revoked FROM sessions WHERE id = $1', [payload.sid]); return !!(s && s.revoked); }
  return !!(user.signed_out_before && payload.iat * 1000 < new Date(user.signed_out_before).getTime());   // older sign-ins without a session id
}
// The same sign-in again (its saved copy was lost on the phone), not a second one in the list of phones.
function reissue(req, res, user, sid) {
  if (!sid) return issue(req, res, user);
  const token = sign(user, sid); setSessionCookie(req, res, user, token); return token;
}

// Staff sessions: the session row must exist before the first request, so it's awaited.
async function issueStaff(req, res, user) {
  const sid = require('crypto').randomBytes(12).toString('base64url');
  const device = deviceName(String(req.headers['user-agent'] || ''));
  const past = await db.one('SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE device = $2)::int AS same FROM sessions WHERE user_id = $1', [user.id, device]);
  await db.query('INSERT INTO sessions(id, user_id, device, ip) VALUES ($1,$2,$3,$4)', [sid, user.id, device, req.ip || null]);
  if (past.n && !past.same) require('./stepup').alert(`${user.name} signed in to Flytte Admin on a new device: ${device}.`).catch((e) => console.error('sign-in alert:', e.message));
  const token = sign(user, sid); setSessionCookie(req, res, user, token); return token;
}

// Short-lived proof that someone entered the SMS code for this phone (used to finish signing up).
// Only HS256 with our own secret is accepted, whatever a token's header claims (no "none", no other algorithm).
const JWT_OPTS = { algorithms: ['HS256'] };
function signPhone(phone) { return jwt.sign({ phone, purpose: 'phone' }, SECRET, { expiresIn: '30m' }); }
function verifyPhone(token, phone) { try { const p = jwt.verify(String(token || ''), SECRET, JWT_OPTS); return p.purpose === 'phone' && p.phone === phone; } catch { return false; } }
// Codes are stored only as a keyed hash.
// Wallet pass: proof the rider unlocked the wallet (fingerprint, face, or a code) in the last 2 minutes.
function signWalletPass(userId) { return jwt.sign({ id: userId, purpose: 'wallet' }, SECRET, { expiresIn: '2m' }); }
function verifyWalletPass(token, userId) { try { const p = jwt.verify(String(token || ''), SECRET, JWT_OPTS); return p.purpose === 'wallet' && p.id === userId; } catch { return false; } }
function hashCode(phone, code) { return require('crypto').createHmac('sha256', SECRET).update(phone + ':' + code).digest('hex'); }

// A sign-in token. Single-purpose tokens (phone check, wallet pass, staff set-up ticket) never count as one.
function verify(token) {
  try { const p = jwt.verify(String(token || ''), SECRET, JWT_OPTS); return p && !p.purpose ? p : null; } catch { return null; }
}
// Purpose tokens (signed by sign() callers elsewhere with a purpose field).
function verifyPurpose(token, purpose) {
  try { const p = jwt.verify(String(token || ''), SECRET, JWT_OPTS); return p && p.purpose === purpose ? p : null; } catch { return null; }
}
// bcrypt only reads the first 72 bytes of a password, so longer ones are refused rather than cut short
// (a cut-short password would let a different, longer one sign in). Bytes, not characters: é is 2.
function passwordProblem(pw, min = 6) {
  const s = String(pw || '');
  if (s.length < min) return `Password must be at least ${min} characters.`;
  if (Buffer.byteLength(s, 'utf8') > 72) return 'Password is too long. Use 72 characters or fewer (fewer if it has emoji or accents).';
  return null;
}
// Email check with a length cap first: the pattern is slow on very long input.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function validEmail(e) { const s = String(e || '').trim(); return s.length <= 254 && EMAIL_PATTERN.test(s); }

// Countries Flytte serves. Numbers are stored as +<country code><9-digit national number>.
// Uganda also accepts fixed lines (020x Airtel, 031x/039x MTN, 041x UTL, other area codes).
const COUNTRIES = {
  256: { id: 'UG', re: /^(7\d{8}|[234]\d{8})$/ },
  254: { id: 'KE', re: /^[17]\d{8}$/ },
  255: { id: 'TZ', re: /^[67]\d{8}$/ },
  250: { id: 'RW', re: /^7[2389]\d{7}$/ },
};
// The country code of a stored number (Uganda for anything unknown).
function ccOf(phone) { const d = String(phone || '').replace(/\D/g, ''); return Object.keys(COUNTRIES).find((c) => d.startsWith(c) && d.length === c.length + 9) || '256'; }
// Accepts +254712345678, 254712345678, 00254…, or a local number (0712 345 678) in defaultCc's country.
function normalizePhone(raw, defaultCc = '256') {
  const s = String(raw || '').trim();
  let d = s.replace(/\D/g, '');
  if (!d) return null;
  if (s.startsWith('00')) d = d.slice(2);
  // Country code and the leading 0 together (+256 0772 123456): the 0 is dropped.
  const z = Object.keys(COUNTRIES).find((c) => d.startsWith(c + '0') && d.length === c.length + 10);
  if (z) d = z + d.slice(z.length + 1);
  let cc = Object.keys(COUNTRIES).find((c) => d.startsWith(c) && d.length === c.length + 9);
  let nsn;
  if (cc) nsn = d.slice(cc.length);
  else { cc = COUNTRIES[defaultCc] ? String(defaultCc) : '256'; nsn = d.startsWith('0') ? d.slice(1) : d; }
  if (!COUNTRIES[cc].re.test(nsn)) return null;
  return '+' + cc + nsn;
}

function requireAuth(...roles) {
  return async (req, res, next) => {
    const h = req.headers.authorization || '';
    const payload = verify(h.startsWith('Bearer ') ? h.slice(7) : '');
    // code SESSION tells the app the sign-in itself is no longer valid (only then does it sign out).
    if (!payload || payload.purpose) return res.status(401).json({ error: 'Please sign in again.', code: 'SESSION' });
    const user = await db.one(`SELECT ${db.userCols} FROM users WHERE id = $1`, [payload.id]);   // without the photo: /me adds it
    if (!user || user.deleted_at) return res.status(401).json({ error: 'Account not found.', code: 'SESSION' });
    // Staff: only a sign-in made with the authenticator code, still within its session, counts.
    if (isStaff(user)) {
      // With an admin address set up, staff sign-ins work only there (src/adminhost.js).
      if (!require('./adminhost').staffAllowed(req)) return res.status(401).json({ error: 'Staff sign in at the admin address.', code: 'SESSION' });
      const s = payload.st && payload.sid ? await db.one('SELECT revoked, last_seen FROM sessions WHERE id = $1 AND user_id = $2', [payload.sid, user.id]) : null;
      if (!s || s.revoked) return res.status(401).json({ error: 'Please sign in again.', code: 'SESSION' });
      if (user.blocked) return res.status(401).json({ error: 'This staff account was turned off.', code: 'SESSION' });
      if (Date.now() - new Date(s.last_seen).getTime() > STAFF_IDLE_MIN * 60e3) {
        await db.query('UPDATE sessions SET revoked = TRUE WHERE id = $1', [payload.sid]);
        return res.status(401).json({ error: 'You were signed out after 30 minutes without activity. Sign in again.', code: 'SESSION' });
      }
      if (Date.now() - new Date(s.last_seen).getTime() > 30e3) db.query('UPDATE sessions SET last_seen = NOW() WHERE id = $1', [payload.sid]).catch(() => {});
      if (roles.length && !roles.includes('admin')) return res.status(403).json({ error: 'Not allowed.' });
      req.sid = payload.sid; req.user = user;
      return next();
    }
    // Signed out from another device: a revoked session, or an older sign-in without a session id.
    if (payload.sid) {
      const s = await db.one('SELECT revoked, last_seen, device FROM sessions WHERE id = $1', [payload.sid]);
      if (s && s.revoked) return res.status(401).json({ error: 'You were signed out on this phone. Sign in again.', code: 'SESSION' });
      if (s && Date.now() - new Date(s.last_seen).getTime() > 10 * 60e3) db.query('UPDATE sessions SET last_seen = NOW() WHERE id = $1', [payload.sid]).catch(() => {});
      // Signed in where the device couldn't be told (e.g. a restored session): name it once it's known.
      if (s && s.device === 'Device') { const dn = deviceName(String(req.headers['user-agent'] || '')); if (dn !== 'Device') db.query('UPDATE sessions SET device = $1 WHERE id = $2', [dn, payload.sid]).catch(() => {}); }
    } else if (user.signed_out_before && payload.iat * 1000 < new Date(user.signed_out_before).getTime()) {
      return res.status(401).json({ error: 'You were signed out on this phone. Sign in again.', code: 'SESSION' });
    }
    req.sid = payload.sid || null;
    // Renew a session that's more than a day old, so it never runs out while the app is in use.
    if (payload.iat && Date.now() / 1000 - payload.iat > 86400) {
      const token = sign(user, payload.sid);
      res.set('X-Session-Token', token);
      setSessionCookie(req, res, user, token);
    }
    if (user.blocked) return res.status(403).json({ error: 'This account is suspended. Contact support.' });
    if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: 'Not allowed.' });
    req.user = user;
    next();
  };
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role,
    walletBalance: u.wallet_balance,
    rating: u.rating_count ? Math.round((u.rating_sum / u.rating_count) * 10) / 10 : null,
    emergencyContact: u.emergency_contact,
    savedPlaces: (() => { try { return JSON.parse(u.saved_places || '{}'); } catch { return {}; } })(),
    payPref: u.pay_pref || 'cash', payPhone: u.pay_phone || u.phone,
    walletLock: !!u.wallet_lock,      // fingerprint / Face ID is set up on at least one phone
    walletPin: !!u.wallet_pin_hash,   // the Wallet PIN exists (needed to pay from the wallet)
    emailVerified: !!u.email_verified, emailReceipts: u.email_receipts !== false,
    photo: u.photo || null,
    ridePrefs: (() => { try { return JSON.parse(u.ride_prefs || '{}'); } catch { return {}; } })(),
    nightShare: (() => { try { return JSON.parse(u.night_share || 'null') || { on: false, from: '21:00' }; } catch { return { on: false, from: '21:00' }; } })(),
    memberSince: u.created_at,
  };
}

module.exports = { verifyPurpose, passwordProblem, validEmail, issueStaff, isStaff, STAFF_HOURS, STAFF_IDLE_MIN, deviceName, sign, issue, ended, reissue, readCookie, cookieName, clearSessionCookie, verify, requireAuth, normalizePhone, ccOf, COUNTRIES, publicUser, signPhone, verifyPhone, hashCode, signWalletPass, verifyWalletPass };
