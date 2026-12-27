// Opening the app: quick on a slow connection, fresh after a release, never a mix of old and new files.
// Runs its own server behind a small go-between that can slow down, cut off, or swap releases.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { chromium } = require('playwright-core');
const PORT = 3416, APP = 3417, BASE = `http://localhost:${PORT}`;
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✓' : '✗'} ${msg}`); if (!cond) failed++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-opening-'));
let app = null;
async function release(sha) {
  if (app) { const gone = new Promise((r) => app.on('exit', r)); app.kill(); await gone; }
  app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(APP), DATABASE_URL: '', NODE_ENV: '', RAILWAY_GIT_COMMIT_SHA: sha }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { log += d; });
  for (let i = 0; i < 160 && !/running on/.test(log); i++) await sleep(250);
  if (!/running on/.test(log)) throw new Error('server did not start:\n' + log);
}
let slow = null, cut = false, seen = [];   // slow: (path) => ms to hold it back
const between = http.createServer(async (req, res) => {
  seen.push(req.url);
  if (cut) return req.socket.destroy();
  const ms = slow ? slow(req.url) : 0; if (ms) await sleep(ms);
  const up = http.request({ port: APP, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', () => res.destroy()); req.pipe(up);
});

(async () => {
  await release('aaaaaaaa1'); await new Promise((r) => between.listen(PORT, r));
  const user = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Quick Rider', phone: '0701234567', password: 'secret12', role: 'rider' }) })).json();
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const errors = [];
  const ctx = async (session) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, geolocation: { latitude: 0.3136, longitude: 32.5811 }, permissions: ['geolocation'] });
    if (session) await c.addInitScript((s) => { if (location.protocol !== 'http:') return; localStorage.setItem('flytte_rider', s); localStorage.setItem('flytte_loc_asked', '1'); }, JSON.stringify(session));
    c.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
    return c;
  };
  // Opens the app and says how long it took to become usable, and which release it is.
  const open = async (c, url, sel) => {
    const p = await c.newPage(), t = Date.now();
    await p.goto(BASE + url, { waitUntil: 'commit' });
    await p.waitForFunction((s) => document.querySelector(s) && !document.querySelector('.splash:not(.out)'), sel, { timeout: 20000 });
    return { p, ms: Date.now() - t, build: await p.evaluate(() => (document.querySelector('script[src*="common.js"]').src.split('v=')[1])) };
  };

  // ---- the first time, signed out, with a server that is slow to say whether there is a sign-in to get back
  const out = await ctx(null);
  slow = (u) => (u.startsWith('/api/auth/resume') ? 6000 : 0); seen = [];
  let o = await open(out, '/rider', '.auth2 #hello');
  ok(o.ms < 5000, `sign-in shows without waiting for a slow answer (${o.ms} ms)`);
  ok(!seen.some((u) => /maplibre|i18n|vendor\/socket.io\/socket.io.js/.test(u)), 'sign-in doesn’t download the street map or translations');
  ok(seen.filter((u) => /launch/.test(u)).length === 1, 'one copy of the launch photo');
  seen = []; const od = await open(out, '/driver', '.auth2 #hello');
  ok(seen.filter((u) => /img\/driver/.test(u)).length === 1 && !seen.some((u) => /img\/launch/.test(u)), 'drivers get their own photo, once, and not the riders’ one'); await od.p.close();
  slow = null; await o.p.close(); await out.close();

  // ---- signed in
  const c = await ctx(user);
  seen = []; o = await open(c, '/?source=pwa', '#whereBtn');
  ok(!seen.some((u) => /launch/.test(u)), 'a signed-in rider doesn’t download the sign-in photo');
  await o.p.waitForSelector('.maplibregl-canvas', { state: 'attached', timeout: 20000 }); ok(true, 'the street map arrives after the app has opened');
  await o.p.evaluate(() => navigator.serviceWorker.ready); await o.p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 });
  await o.p.close(); o = await open(c, '/?source=pwa', '#whereBtn'); await sleep(1500); await o.p.close();
  const saved = async (p) => p.evaluate(async () => { const r = await caches.match('/'); return r && (/common\.js\?v=(\w+)/.exec(await r.text()) || [])[1]; });

  slow = (u) => (u.startsWith('/api') ? 0 : 4000); seen = [];
  o = await open(c, '/?source=pwa', '#whereBtn');
  ok(o.ms < 3000, `opens from the phone when the connection is slow (${o.ms} ms)`);
  ok(!seen.some((u) => /^\/(js|css|vendor|fonts|img|icons)\//.test(u)), 'nothing already on the phone is downloaded again');
  slow = null; await sleep(4500); await o.p.close();

  // ---- a new release
  await release('bbbbbbbb2'); cut = false;
  o = await open(c, '/?source=pwa', '#whereBtn');
  ok(o.build === 'aaaaaaaa', 'just after a release the saved copy still opens at once');
  await (async () => { for (let i = 0; i < 40 && await saved(o.p) !== 'bbbbbbbb'; i++) await sleep(250); })();
  ok(await saved(o.p) === 'bbbbbbbb', 'the new release is saved behind it'); await o.p.close();
  cut = true; seen = [];
  o = await open(c, '/?source=pwa', '#whereBtn');
  ok(o.build === 'bbbbbbbb' && !seen.some((u) => /^\/(js|css)\//.test(u)), 'the next opening is the new release, complete, even with no connection');
  cut = false; await o.p.close();
  await release('cccccccc3');
  o = await open(c, '/?source=pwa', '#whereBtn'); await o.p.reload({ waitUntil: 'commit' }); await o.p.waitForSelector('#whereBtn', { timeout: 20000 });
  ok(await o.p.evaluate(() => document.querySelector('script[src*="common.js"]').src.includes('cccccccc')), 'pulling to refresh gets the newest release');
  await c.close();

  // ---- the files themselves
  const get = (u) => new Promise((r) => http.get({ port: APP, path: u, headers: { 'Accept-Encoding': 'gzip, br' } }, (x) => { let n = 0; x.on('data', (d) => { n += d.length; }); x.on('end', () => r({ n, h: x.headers })); }));
  let f; for (let i = 0; i < 40 && !((f = await get('/js/rider.js?v=cccccccc')).n < 57000); i++) await sleep(250);   // squeezed in the background after the first request
  const old = await get('/js/rider.js?v=aaaaaaaa');
  ok(f.h['content-encoding'] === 'br' && f.n < 57000 && /immutable/.test(f.h['cache-control']) && /javascript/.test(f.h['content-type']), `rider.js is ${Math.round(f.n / 1024)} KB on the way to the phone`);
  ok(old.h['cache-control'] === 'no-cache', 'an address from another release is never kept');
  ok(!errors.length, 'no page errors ' + errors.join(' | '));
  await b.close(); app.kill(); between.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `\n${failed} OPENING CHECK(S) FAILED` : '\nALL OPENING CHECKS PASSED'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); if (app) app.kill(); process.exit(1); });
