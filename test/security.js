// Checks for common attacks on web apps (slow patterns, long passwords, forged tokens, cross-site
// live-update connections, cached answers). Runs against a local server: BASE=http://localhost:3000
const jwt = require('jsonwebtoken');
const { io } = require('socket.io-client');
const BASE = process.env.BASE || 'http://localhost:3000';
const DEV_SECRET = 'dev-only-secret-change-me'; // the local test server's secret (src/auth.js)
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
async function api(path, body, token, headers = {}) {
  const r = await fetch(BASE + '/api' + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, body: json, headers: r.headers };
}
const phone = () => '077' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const sock = (origin) => new Promise((resolve) => {
  const s = io(BASE, { transports: ['websocket'], reconnection: false, extraHeaders: origin ? { Origin: origin } : {} });
  const t = setTimeout(() => { s.close(); resolve(false); }, 5000);
  s.on('connect', () => { clearTimeout(t); s.close(); resolve(true); });
  s.on('connect_error', () => { clearTimeout(t); s.close(); resolve(false); });
});

(async () => {
  // Slow pattern (ReDoS): a very long made-up email is turned down at once.
  let t = Date.now();
  let r = await api('/auth/register', { name: 'Slow Pattern', phone: phone(), password: 'secret12', email: 'a@' + '.'.repeat(200000) + ' ' });
  ok(r.status === 400 && Date.now() - t < 1500, `a 200,000-character email is refused quickly (${Date.now() - t} ms)`);

  // Long passwords: bcrypt reads only 72 bytes, so longer ones are refused, not cut short.
  r = await api('/auth/register', { name: 'Long Password', phone: phone(), password: 'x'.repeat(73) });
  ok(r.status === 400 && /too long/i.test(r.body.error), 'a 73-character password is refused');
  r = await api('/auth/register', { name: 'Accent Password', phone: phone(), password: 'é'.repeat(40) });
  ok(r.status === 400 && /too long/i.test(r.body.error), '40 accented letters (80 bytes) are refused too');
  const rider = await api('/auth/register', { name: 'Normal Rider', phone: phone(), password: 'secret12' });
  ok(rider.status === 200 && rider.body.token, 'a normal password still works');
  const id = rider.body.user.id;

  // Forged tokens
  const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ id, role: 'rider' })).toString('base64url') + '.';
  ok((await api('/me', null, none)).status === 401, 'a token with no signature ("alg: none") is refused');
  const hs512 = jwt.sign({ id, role: 'rider' }, DEV_SECRET, { algorithm: 'HS512' });
  ok((await api('/me', null, hs512)).status === 401, 'a token signed with another algorithm is refused');
  const walletPass = jwt.sign({ id, purpose: 'wallet' }, DEV_SECRET, { expiresIn: '2m' });
  ok((await api('/me', null, walletPass)).status === 401, 'a single-purpose token (wallet pass) can’t be used as a sign-in');
  ok((await api('/me', null, rider.body.token)).status === 200, 'a real sign-in still works');

  // Cached answers
  r = await api('/me', null, rider.body.token);
  ok(/no-store/.test(r.headers.get('cache-control') || ''), 'personal API answers are never cached');

  // Live updates from another website
  ok(!(await sock('https://evil.example')), 'another website can’t open a live-update connection');
  ok(await sock(null), 'the apps (no Origin) still connect');
  ok(await sock(BASE), 'and so do our own pages');

  console.log(failed ? `\n${failed} FAILED` : '\nALL SECURITY CHECKS PASSED');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
