// Flytte staff: the people who work in the admin console.
//
// Every staff member has their own account (role 'admin' in users) and a staff role that limits
// what they can do. Signing in needs their password AND a 6-digit code from an authenticator app
// (or one of their one-time backup codes). Staff can't sign in with an SMS code, so taking over
// their SIM card isn't enough. Sessions end after 12 hours, or 30 minutes with nothing done.
// Every change a staff member makes is written to the audit log (admin_audit).
const crypto = require('crypto');
const db = require('./db');

// ---------- Roles and what each may do ----------
const ROLES = {
  super: 'Super admin',
  ops: 'Operations',
  support: 'Support',
  finance: 'Finance',
};
const ALL = Object.keys(ROLES);
const PERMS = {
  view: ALL,                                  // overview, live map, search, a person's page
  'drivers.view': ALL,
  'drivers.manage': ['super', 'ops'],         // approve, suspend, add, photo & plate checks
  'drivers.docs': ['super', 'ops'],           // ID, permit and photo documents
  'riders.view': ALL,
  'riders.block': ['super', 'ops', 'support'],
  'users.manage': ['super', 'ops'],           // edit name or phone, sign out of all phones
  'users.password': ['super', 'ops'],
  'trips.view': ALL,
  'trips.manage': ['super', 'ops'],           // cancel a stuck trip, start a scheduled ride early
  help: ['super', 'ops', 'support'],          // customer help, SOS
  refund: ['super', 'finance', 'support'],    // support: up to SUPPORT_REFUND_MAX a refund
  'wallet.adjust': ['super', 'finance'],
  money: ['super', 'finance'],                // payouts, payments, Relworx check
  export: ['super', 'finance'],
  performance: ['super', 'ops', 'finance'],   // how the business is doing, against the plan
  'settings.view': ['super', 'ops', 'finance'],
  settings: ['super'],                        // pricing, commission, driver rules, promotions
  'business.view': ALL,
  'business.manage': ['super', 'finance'],
  staff: ['super'],                           // staff accounts and the audit log
};
const SUPPORT_REFUND_MAX = 20000;
const roleOf = (u) => (u && u.role === 'admin' ? (ROLES[u.staff_role] ? u.staff_role : 'support') : null);
const can = (u, perm) => { const r = roleOf(u); return !!r && (PERMS[perm] || []).includes(r); };
const permsOf = (u) => Object.keys(PERMS).filter((p) => can(u, p));
// Route guard, used after auth.requireAuth('admin').
const need = (perm) => (req, res, next) => (can(req.user, perm) ? next() : res.status(403).json({ error: 'Your staff role can’t do this. Ask a super admin.' }));

// ---------- Authenticator codes (TOTP, RFC 6238: 30-second steps, 6 digits, SHA-1) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0; const out = [];
  for (const c of clean) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function totpAt(secretB32, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32decode(secretB32)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const stepNow = (now = Date.now()) => Math.floor(now / 30000);
const totp = (secretB32, now) => totpAt(secretB32, stepNow(now));
// The step a code matches (now, or one step either side for clock drift), or null.
function matchStep(secretB32, code, now) {
  const s = stepNow(now);
  for (const st of [s, s - 1, s + 1]) {
    const a = Buffer.from(totpAt(secretB32, st)), b = Buffer.from(String(code));
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return st;
  }
  return null;
}

// The secret is stored encrypted, with a key made from JWT_SECRET (a database copy alone is useless).
const keyOf = () => crypto.createHash('sha256').update('flytte-staff-totp:' + (process.env.JWT_SECRET || 'dev-only-secret-change-me')).digest();
function seal(plain) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', keyOf(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((x) => x.toString('base64url')).join('.');
}
function unseal(box) {
  try {
    const [iv, tag, enc] = String(box).split('.').map((x) => Buffer.from(x, 'base64url'));
    const d = crypto.createDecipheriv('aes-256-gcm', keyOf(), iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
  } catch { return null; }
}

// Local development only: the test admin's authenticator secret is fixed, so automated tests can
// sign in. A live server never uses it (see seedAdmin in server.js).
const DEV_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

const hashBackup = (code) => crypto.createHmac('sha256', keyOf()).update(String(code).toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');
function newBackupCodes() {
  const codes = Array.from({ length: 10 }, () => { const s = crypto.randomBytes(5).toString('hex'); return s.slice(0, 5) + '-' + s.slice(5); });
  return { codes, stored: JSON.stringify(codes.map(hashBackup)) };
}

// Check a sign-in code: an authenticator code (not one already used) or an unused backup code.
// Returns 'totp' | 'backup' | null, and records the use.
async function checkCode(u, raw) {
  const code = String(raw || '').trim();
  if (!u.totp_on || !u.totp_secret) return null;
  if (/^\d{6}$/.test(code.replace(/\s/g, ''))) {
    const secret = unseal(u.totp_secret);
    const st = secret && matchStep(secret, code.replace(/\s/g, ''));
    if (st == null) return null;
    // Each code works once: a code someone saw over a shoulder can't be used again. (Not for the
    // local test admin, whose public test key exists only on a development computer.)
    if (secret === DEV_TOTP_SECRET && !process.env.DATABASE_URL) return 'totp';
    const ok = await db.one('UPDATE users SET totp_last_step = $1 WHERE id = $2 AND (totp_last_step IS NULL OR totp_last_step < $1) RETURNING id', [st, u.id]);
    return ok ? 'totp' : null;
  }
  const list = (() => { try { return JSON.parse(u.backup_codes || '[]'); } catch { return []; } })();
  const h = hashBackup(code);
  if (!code || !list.includes(h)) return null;
  const left = list.filter((x) => x !== h);
  const ok = await db.one('UPDATE users SET backup_codes = $1 WHERE id = $2 AND backup_codes = $3 RETURNING id', [JSON.stringify(left), u.id, u.backup_codes]);
  return ok ? 'backup' : null;
}
const backupLeft = (u) => { try { return JSON.parse(u.backup_codes || '[]').length; } catch { return 0; } };

// Start authenticator setup: a new secret (not active until a code from it is entered).
async function startSetup(u) {
  const secret = b32encode(crypto.randomBytes(20));
  await db.query('UPDATE users SET totp_secret = $1, totp_on = FALSE, totp_last_step = NULL WHERE id = $2', [seal(secret), u.id]);
  const label = encodeURIComponent('Flytte Admin:' + u.phone);
  const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('Flytte Admin')}&algorithm=SHA1&digits=6&period=30`;
  let qr = null;
  try { qr = 'data:image/svg+xml;base64,' + Buffer.from(await require('qrcode').toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })).toString('base64'); } catch {}
  return { secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr };
}
// Finish setup with the first code from the app. Returns the backup codes, or null if the code is wrong.
async function finishSetup(u, code) {
  const secret = u.totp_secret && unseal(u.totp_secret);
  const st = secret && matchStep(secret, String(code || '').replace(/\s/g, ''));
  if (st == null) return null;
  const b = newBackupCodes();
  await db.query('UPDATE users SET totp_on = TRUE, totp_last_step = $1, backup_codes = $2 WHERE id = $3', [st, b.stored, u.id]);
  return b.codes;
}

// ---------- Invites ----------
const INVITE_HOURS = 48;
const hashInvite = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
async function createInvite(userId, byId) {
  const token = crypto.randomBytes(24).toString('base64url');
  await db.query('UPDATE staff_invites SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [userId]); // older links stop working
  await db.query(`INSERT INTO staff_invites(token_hash, user_id, created_by, expires_at) VALUES ($1,$2,$3, NOW() + INTERVAL '${INVITE_HOURS} hours')`, [hashInvite(token), userId, byId]);
  return token;
}
async function findInvite(token) {
  if (!token || String(token).length < 20) return null;
  return db.one(`SELECT i.*, u.name, u.phone, u.staff_role, u.blocked FROM staff_invites i JOIN users u ON u.id = i.user_id
    WHERE i.token_hash = $1 AND i.used_at IS NULL AND i.expires_at > NOW() AND u.role = 'admin'`, [hashInvite(token)]);
}

// ---------- Audit log ----------
// Never store secrets in the log.
const HIDE = /password|code|token|secret|pin/i;
function scrub(v, depth = 0) {
  if (v == null || typeof v !== 'object') return typeof v === 'string' && v.length > 300 ? v.slice(0, 300) + '…' : v;
  if (depth > 3) return '…';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => scrub(x, depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = HIDE.test(k) ? '(hidden)' : scrub(x, depth + 1);
  return out;
}
async function audit({ user, action, target, detail, ip }) {
  try {
    await db.query('INSERT INTO admin_audit(staff_id, staff_name, staff_role, action, target, detail, ip) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [user ? user.id : null, user ? user.name : null, user ? roleOf(user) : null, String(action).slice(0, 120), target ? String(target).slice(0, 120) : null,
        detail == null ? null : JSON.stringify(scrub(detail)).slice(0, 4000), ip || null]);
  } catch (e) { console.error('audit log:', e.message); }
}

// Plain-English names for admin actions in the log, by method and route.
const ACTIONS = [
  [/^POST \/admin\/drivers$/, 'Added a driver'],
  [/^POST \/admin\/drivers\/(\d+)\/status$/, 'Changed driver status', 'user'],
  [/^POST \/admin\/drivers\/(\d+)\/woman$/, 'Changed woman-driver mark', 'user'],
  [/^POST \/admin\/drivers\/(\d+)\/school$/, 'Changed school-run vetting', 'user'],
  [/^GET \/admin\/drivers\/(\d+)\/documents$/, 'Viewed driver documents', 'user'],
  [/^POST \/admin\/changes\/(\d+)$/, 'Decided a photo or vehicle change', 'change'],
  [/^POST \/admin\/reports\/(\d+)$/, 'Closed a rider report', 'report'],
  [/^POST \/admin\/users\/(\d+)\/password$/, 'Reset a password', 'user'],
  [/^POST \/admin\/users\/(\d+)\/block$/, 'Blocked or unblocked an account', 'user'],
  [/^POST \/admin\/users\/(\d+)\/profile$/, 'Edited an account', 'user'],
  [/^POST \/admin\/users\/(\d+)\/signout$/, 'Signed an account out of all phones', 'user'],
  [/^POST \/admin\/users\/(\d+)\/adjust$/, 'Adjusted a balance', 'user'],
  [/^POST \/admin\/companies\/(\d+)$/, 'Changed a business account', 'company'],
  [/^POST \/admin\/trips\/(\d+)\/search-now$/, 'Started a scheduled ride early', 'trip'],
  [/^POST \/admin\/trips\/(\d+)\/cancel$/, 'Cancelled a trip', 'trip'],
  [/^POST \/admin\/trips\/(\d+)\/refund$/, 'Refunded a trip', 'trip'],
  [/^POST \/admin\/promos$/, 'Created a promo code'],
  [/^POST \/admin\/promos\/([^/]+)\/active$/, 'Turned a promo code on or off', 'promo'],
  [/^PUT \/admin\/settings$/, 'Changed settings'],
  [/^POST \/admin\/pricing\/rain$/, 'Changed the rain switch'],
  [/^POST \/admin\/sos\/(\d+)\/resolve$/, 'Resolved an SOS alert', 'sos'],
  [/^POST \/admin\/issues\/(\d+)$/, 'Replied to a customer report', 'issue'],
  [/^POST \/admin\/withdrawals\/(\d+)$/, 'Handled a driver cash out', 'withdrawal'],
  [/^POST \/admin\/payments\/([^/]+)\/recheck$/, 'Asked Relworx about a payment', 'payment'],
  [/^GET \/admin\/export\/([a-z]+)$/, 'Downloaded an export', 'export'],
  [/^POST \/admin\/staff$/, 'Added staff'],
  [/^POST \/admin\/staff\/bulk$/, 'Uploaded a staff list'],
  [/^POST \/admin\/staff\/(\d+)$/, 'Changed a staff member', 'user'],
  [/^POST \/admin\/staff\/(\d+)\/invite$/, 'Made a new invite link', 'user'],
];
// Middleware on /admin: logs every change (and sensitive reads) once it has succeeded.
function auditTrail(req, res, next) {
  const key = `${req.method} ${req.path}`;
  const hit = ACTIONS.find(([re]) => re.test(key));
  if (!hit && req.method === 'GET') return next();
  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.user) return;
    const m = hit && key.match(hit[0]);
    const target = hit && hit[2] && m && m[1] ? `${hit[2]} ${m[1]}` : null;
    const detail = { ...(req.method === 'GET' ? req.query : req.body || {}), ...(req.auditExtra || {}) };
    audit({ user: req.user, action: hit ? hit[1] : key, target, detail: Object.keys(detail).length ? detail : null, ip: req.ip });
  });
  next();
}

module.exports = {
  ROLES, PERMS, SUPPORT_REFUND_MAX, INVITE_HOURS, DEV_TOTP_SECRET,
  roleOf, can, permsOf, need, totp, matchStep, b32encode, seal, unseal, checkCode, backupLeft, startSetup, finishSetup,
  newBackupCodes, createInvite, findInvite, hashInvite, audit, auditTrail, scrub,
};
