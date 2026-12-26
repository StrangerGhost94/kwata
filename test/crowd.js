// Two things that only show with many people on a live server: a connection left idle for a few seconds is still
// good when it is used again, and a new version going live lets the old one finish what it is answering.
// (How fast Flytte is with a crowd is measured by test/_load.js.) Its own server.
const net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const PORT = 3461, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-crowd-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' } });
  process.on('exit', () => { app.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const o of [app.stdout, app.stderr]) o.on('data', (c) => { log += c; });
  for (let i = 0; i < 120 && !/running on/.test(log); i++) await sleep(250);

  const idle = await Promise.all(Array.from({ length: 40 }, (_, i) => new Promise((done) => {
    const s = net.connect(PORT, '127.0.0.1'), ask = () => s.write('GET /health HTTP/1.1\r\nHost: localhost\r\n\r\n'); let n = 0;
    s.on('connect', ask); s.on('data', () => { if (!n++) setTimeout(ask, 5500 + i * 40); else { s.destroy(); done(true); } }); s.on('error', () => {}); s.on('close', () => done(n > 1));
  })));
  ok(idle.every(Boolean), `a connection used again after 6 seconds still answers (${idle.filter(Boolean).length} of 40)`);

  // Password checks take a moment: stop the server while it is busy with them.
  const phone = '077' + String(Date.now()).slice(-7), post = (p, b) => fetch(`http://127.0.0.1:${PORT}/api${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  await post('/auth/register', { name: 'Moses Okello', phone, password: 'secret1' });
  const gone = new Promise((r) => app.on('exit', (code) => r(code)));
  const busy = Array.from({ length: 6 }, () => post('/auth/login', { phone, password: 'secret1' }).then((r) => r.status, () => 0));
  await sleep(40); app.kill('SIGTERM');
  const got = await Promise.all(busy), code = await Promise.race([gone, sleep(10000).then(() => 'still running')]);
  ok(got.every((x) => x === 200), `a new version going live: everyone being answered gets their answer (${got.join(', ')})`);
  ok(code === 0, `and then the old one stops by itself (${code})`);
  console.log(failed ? `${failed} FAILED` : 'crowd checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
