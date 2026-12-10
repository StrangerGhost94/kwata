// The staff console on its own address (ADMIN_HOST): this test starts its own server with an
// admin address set, in a fresh folder (its own test database), and checks both addresses.
const { spawn } = require('child_process');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');
const staff = require('../src/staff');
const PORT = 3000 + 500 + Math.floor(Math.random() * 400);
const ADMIN = 'admin.flytte.test', MAIN = 'flytte.test';
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };

// A request to the test server as if sent to `host`.
function req(host, method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: { Host: host, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, text, body: json }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const sock = (host, token) => new Promise((resolve) => {
  const s = io(`http://127.0.0.1:${PORT}`, { auth: { token }, extraHeaders: { Host: host }, transports: ['websocket'], reconnection: false });
  s.on('connect', () => { s.close(); resolve(true); });
  s.on('connect_error', () => { s.close(); resolve(false); });
});

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-adminhost-'));
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), ADMIN_HOST: ADMIN, CANONICAL_HOST: MAIN, DATABASE_URL: '', PUBLIC_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (c) => { log += c; }); srv.stderr.on('data', (c) => { log += c; });
  try {
    for (let i = 0; i < 120 && !/running on/.test(log); i++) await new Promise((r) => setTimeout(r, 250));
    if (!/running on/.test(log)) throw new Error('test server did not start:\n' + log);

    // The main address
    let r = await req('www.' + MAIN, 'GET', '/');
    ok(r.status === 301 && r.headers.location === `https://${MAIN}/`, 'other addresses still go to the main one (CANONICAL_HOST)');
    r = await req(ADMIN, 'GET', '/');
    ok(r.status === 200 && /data-app="admin"|admin/i.test(r.text), 'the admin address is not sent to the main address by CANONICAL_HOST');
    r = await req(MAIN, 'GET', '/admin');
    ok(r.status === 302 && r.headers.location === `https://${ADMIN}/`, 'flytte.co/admin forwards to the admin address');
    r = await req(MAIN, 'GET', '/');
    ok(r.status === 200 && /data-app="rider"|rider/.test(r.text) && !/data-app="admin"/.test(r.text), 'the rider app still opens on the main address');
    ok((await req(MAIN, 'GET', '/api/admin/stats')).status === 404, 'the main address has no admin API');
    ok((await req(MAIN, 'POST', '/api/auth/staff/invite', { token: 'x'.repeat(30) })).status === 404, 'nor the staff invite and setup steps');
    const login = { phone: '0700000000', password: 'admin123', code: staff.totp(staff.DEV_TOTP_SECRET) };
    r = await req(MAIN, 'POST', '/api/auth/login', login);
    ok(r.status === 403 && r.body.error.includes(`https://${ADMIN}`) && !r.body.token, 'staff can’t sign in on the main address (they’re told where to go)');
    const rider = await req(MAIN, 'POST', '/api/auth/register', { name: 'Host Rider', phone: '077' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0'), password: 'secret12' });
    ok(rider.status === 200 && !!rider.body.token, 'riders still sign up on the main address');

    // The admin address
    r = await req(ADMIN, 'GET', '/');
    ok(r.status === 200 && /data-app="admin"/.test(r.text), 'the admin address opens the console');
    ok(/noindex/.test(r.headers['x-robots-tag'] || '') && /form-action 'self'/.test(r.headers['content-security-policy'] || '') && !/relworx/.test(r.headers['content-security-policy'] || ''), 'it is hidden from search engines and has a tighter security policy');
    ok((await req(ADMIN, 'GET', '/admin')).headers.location === '/', 'admin.flytte.co/admin goes to the console');
    ok((await req(ADMIN, 'GET', '/driver')).status === 404 && (await req(ADMIN, 'GET', '/t/abc')).status === 404, 'rider, driver and tracking pages aren’t on the admin address');
    ok(/Disallow: \//.test((await req(ADMIN, 'GET', '/robots.txt')).text), 'robots.txt tells search engines to stay out');
    ok((await req(ADMIN, 'GET', '/js/admin.js')).status === 200 && (await req(ADMIN, 'GET', '/css/app.css')).status === 200, 'the console’s files load');
    ok((await req(ADMIN, 'POST', '/api/trips', {})).status === 404 && (await req(ADMIN, 'POST', '/api/auth/register', {})).status === 404, 'rider features aren’t on the admin address');
    r = await req(ADMIN, 'POST', '/api/auth/login', { phone: rider.body.user.phone, password: 'secret12' });
    ok(r.status === 403 && !(r.body || {}).token, 'riders and drivers can’t sign in on the admin address');

    const admin = await req(ADMIN, 'POST', '/api/auth/login', login);
    ok(admin.status === 200 && admin.body.token, 'staff sign in on the admin address');
    ok((await req(ADMIN, 'GET', '/api/admin/stats', null, admin.body.token)).status === 200, 'and use the console there');
    r = await req(MAIN, 'GET', '/api/me', null, admin.body.token);
    ok(r.status === 401, 'a staff sign-in doesn’t work on the main address');
    ok(await sock(ADMIN, admin.body.token), 'live updates connect on the admin address');
    ok(!(await sock(MAIN, admin.body.token)), 'but not with a staff sign-in on the main address');
    r = await req(ADMIN, 'POST', '/api/admin/staff', { name: 'Host Staff', phone: '078' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0'), role: 'support' }, admin.body.token);
    ok(r.status === 200 && r.body.link.startsWith(`https://${ADMIN}/#invite=`), 'invite links point to the admin address');
    ok((await req(ADMIN, 'POST', '/api/auth/staff/invite', { token: r.body.link.split('#invite=')[1] })).status === 200, 'and work there');
  } catch (e) { console.error(e); failed++; }
  srv.kill();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(failed ? `\n${failed} FAILED` : '\nALL ADMIN ADDRESS CHECKS PASSED');
  process.exit(failed ? 1 : 0);
})();
