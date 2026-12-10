// Live-server safety switches. Starts its own server as a live one (NODE_ENV=production, no database
// URL, a fresh folder) and checks: HTTPS only, fake payments can't be switched on, the console runs no
// inline script, and the daily cap on sign-in codes.
const { spawn } = require('child_process');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PORT = 3000 + 900 + Math.floor(Math.random() * 90);
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
function req(method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: { Host: 'flytte.test', ...headers, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, text, body: json }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-live-'));
  const env = { ...process.env, PORT: String(PORT), NODE_ENV: 'production', JWT_SECRET: crypto.randomBytes(32).toString('hex'), PAYMENTS_DEMO: 'true', OTP_DAILY_MAX: '2', DATABASE_URL: '', PUBLIC_URL: '', ADMIN_HOST: '', ADMIN_PHONE: '', ADMIN_PASSWORD: '' };
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (c) => { log += c; }); srv.stderr.on('data', (c) => { log += c; });
  try {
    for (let i = 0; i < 120 && !/running on/.test(log); i++) await new Promise((r) => setTimeout(r, 250));
    if (!/running on/.test(log)) throw new Error('test server did not start:\n' + log);

    let r = await req('GET', '/driver?x=1', { headers: { 'X-Forwarded-Proto': 'http' } });
    ok(r.status === 301 && r.headers.location === 'https://flytte.test/driver?x=1', 'a plain http:// visit is sent to https://');
    ok((await req('GET', '/health', { headers: { 'X-Forwarded-Proto': 'http' } })).status === 200, 'the health check still answers');
    ok((await req('POST', '/api/auth/login', { headers: { 'X-Forwarded-Proto': 'http' }, body: {} })).status === 400, 'data is never sent over plain http');
    r = await req('GET', '/', { headers: { 'X-Forwarded-Proto': 'https' } });
    ok(r.status === 200, 'https pages open');

    r = await req('GET', '/api/config', { headers: { 'X-Forwarded-Proto': 'https' } });
    ok(r.status === 200 && r.body.paymentsDemo === false, 'PAYMENTS_DEMO=true can’t switch on fake payments on a live server');

    r = await req('GET', '/admin', { headers: { 'X-Forwarded-Proto': 'https' } });
    const csp = r.headers['content-security-policy'] || '';
    ok(/script-src 'self';/.test(csp) && !/script-src[^;]*unsafe-inline/.test(csp), 'the staff console allows no inline script');
    r = await req('GET', '/', { headers: { 'X-Forwarded-Proto': 'https' } });
    ok(/frame-ancestors 'none'/.test(r.headers['content-security-policy'] || '') && r.headers['x-content-type-options'] === 'nosniff', 'every page has the security headers');
  } catch (e) { console.error(e); failed++; }
  srv.kill();

  // The daily cap on sign-in codes, on a local server (demo SMS) with a cap of 2 numbers.
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-cap-'));
  const PORT2 = PORT + 1;
  const srv2 = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir2, env: { ...process.env, PORT: String(PORT2), OTP_DAILY_MAX: '2', DATABASE_URL: '', NODE_ENV: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log2 = ''; srv2.stdout.on('data', (c) => { log2 += c; }); srv2.stderr.on('data', (c) => { log2 += c; });
  try {
    for (let i = 0; i < 120 && !/running on/.test(log2); i++) await new Promise((r) => setTimeout(r, 250));
    const send = (phone) => fetch(`http://127.0.0.1:${PORT2}/api/auth/otp/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, channel: 'sms' }) }).then((r) => r.status);
    const a = await send('0772000101'), b = await send('0772000102'), c = await send('0772000103');
    ok(a === 200 && b === 200 && c === 503, `after the daily cap, codes to new numbers pause (${a}, ${b}, ${c})`);
    ok(/code cap reached/.test(log2), 'and the server logs a warning');
  } catch (e) { console.error(e); failed++; }
  srv2.kill();
  try { fs.rmSync(dir2, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(failed ? `\n${failed} FAILED` : '\nALL LIVE-MODE CHECKS PASSED');
  process.exit(failed ? 1 : 0);
})();
