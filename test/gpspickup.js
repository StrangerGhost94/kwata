// The pickup is where the rider is, unless they choose another place for this one booking: shown on Home, sharpened
// when a better position comes, found again after time away, and waited for when the phone is slow. Own server.
const { chromium } = require('playwright-core');
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const PORT = 3470, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const until = async (f, ms = 10000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(100)) { const v = await f().catch(() => null); if (v) return v; } return null; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-gps-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' } });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const o of [app.stdout, app.stderr]) o.on('data', (c) => { log += c; });
  for (let i = 0; i < 160 && !/running on/.test(log); i++) await sleep(250);
  const sess = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Moses Okello', phone: '077' + String(Date.now()).slice(-7), password: 'secret1' }) })).json();
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const open = async (setup, w = 390, on = b) => {
    const c = await on.newContext({ viewport: { width: w, height: 780 }, deviceScaleFactor: 2, serviceWorkers: 'block' }), p = await c.newPage(), errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    const asked = [], lost = []; p.on('request', (r) => { const m = r.url().match(/drivers\/nearby\?lat=([\d.]+)&lng=([\d.]+)/); if (m) asked.push(+m[1]); });   // the pickup in use
    await p.route(/^https?:\/\/(?!localhost)/, (r) => {
      const u = new URL(r.request().url()), lat = u.searchParams.get('lat'), cors = { 'Access-Control-Allow-Origin': '*' };
      if (lat) return r.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ display_name: `Road ${(+lat).toFixed(3)}, Kampala`, address: { road: `Road ${(+lat).toFixed(3)}`, suburb: 'Kampala' } }) });
      // The map starts, then every piece of it is lost, as on a very weak signal.
      if (u.pathname === '/planet') return r.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ tilejson: '3.0.0', minzoom: 0, maxzoom: 14, tiles: ['https://tiles.openfreemap.org/t/{z}/{x}/{y}.pbf'] }) });
      if (/\/t\/\d+\//.test(u.pathname)) lost.push(u.pathname);
      return r.abort();
    });
    await p.addInitScript(([s, code]) => {
      localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_rider']) localStorage.setItem('flytte_' + k, '1');
      localStorage.setItem('flytte_rider', s); sessionStorage.setItem('flytte_rider', s);
      const at = (lat, accuracy) => ({ coords: { latitude: lat, longitude: 32.5811, accuracy }, timestamp: Date.now() });
      window.G = { lat: 0.3136, acc: 12, calls: 0, at, watch: null, skew: 0 };
      const now = Date.now.bind(Date); Date.now = () => now() + G.skew;
      const geo = { getCurrentPosition: (good, bad, o) => { G.calls++; setTimeout(() => good(at(G.lat, G.acc)), 60); }, watchPosition: (good) => { G.watch = good; return 7; }, clearWatch: () => { G.watch = null; } };
      Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
      G.away = async (ms) => { let v = 'hidden'; Object.defineProperty(document, 'visibilityState', { get: () => v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); G.skew += ms; v = 'visible'; document.dispatchEvent(new Event('visibilitychange')); };
      (0, eval)(code);
    }, [JSON.stringify(sess), setup || '']);
    await p.goto(BASE + '/rider'); await p.waitForSelector('#whereBtn', { timeout: 20000 });
    return { p, c, errs, asked, lost, row: () => p.evaluate(() => (document.querySelector('.pick-set') || {}).innerText || ''), shot: (n) => process.env.SHOTS && sleep(700).then(() => p.screenshot({ path: `${process.env.SHOTS}/${n}.png` })) };
  };
  const done = async (x, m) => { ok(!x.errs.length, `${m}: no errors ${x.errs.slice(0, 2).join(' | ')}`); await x.c.close(); };
  const openBox = async (p) => { await p.click('#whereBtn'); await p.waitForSelector('#res .lrow'); await sleep(900); };
  const box = async (x) => { await openBox(x.p); const v = await x.p.evaluate(() => ({ pick: document.querySelector('#qPick').value, on: document.activeElement.id })); await x.p.click('.page [data-x]'); await sleep(500); return v; };
  const choosePickup = async (p) => { await openBox(p); await p.click('#qPick'); await sleep(200); await p.evaluate(() => [...document.querySelectorAll('#res .lrow')].find((r) => /Acacia Mall/.test(r.innerText)).click()); await sleep(200); await p.click('.page [data-x]'); await sleep(500); };

  await Promise.all([(async () => {
    const x = await open();
    await until(async () => x.asked.includes(0.3136)); await sleep(2500); await x.shot('gps-home');
    ok(await x.row() === '', 'Home has no pickup row while the pickup is where you are');
    const b1 = await box(x); ok(b1.pick === 'Current location' && b1.on === 'qDrop', `the pickup box says Current location, and you type where you're going (${JSON.stringify(b1)})`);
    await openBox(x.p); await x.shot('gps-search'); await x.p.click('#qPick'); await x.p.fill('#qPick', 'Kyam'); await x.p.click('#qDrop'); ok(await x.p.inputValue('#qPick') === 'Current location', 'half-typed and left: it goes back to Current location'); await x.p.click('.page [data-x]'); await sleep(500);
    await choosePickup(x.p); ok(/Acacia Mall/.test(await x.row()) && (await box(x)).pick === 'Acacia Mall', 'a pickup you choose shows on Home and in the box'); await x.shot('gps-manual');
    await openBox(x.p); await x.p.click('#qPick'); await sleep(200); await x.p.evaluate(() => [...document.querySelectorAll('#res .lrow')].find((r) => /Current location/.test(r.innerText)).click()); ok(await x.p.inputValue('#qPick') === 'Current location', 'Current location can be picked again from the list'); await x.p.click('.page [data-x]'); await sleep(500);
    await choosePickup(x.p); await x.p.click('#gpsPick'); ok(await until(async () => await x.row() === '') && (await box(x)).pick === 'Current location', 'one tap on Home goes back to where you are');
    await choosePickup(x.p);
    await x.p.click('#whereBtn'); await x.p.waitForSelector('#res .lrow'); await x.p.evaluate(() => [...document.querySelectorAll('#res .lrow')].find((r) => /Makerere/.test(r.innerText)).click());
    await x.p.waitForSelector('#backBtn'); await until(() => x.p.evaluate(() => /Choose a ride/.test(document.querySelector('#sheet').innerText)));
    await x.p.click('#backBtn'); ok(await until(async () => await x.row() === '') && (await box(x)).pick === 'Current location', 'backing out starts the next booking from where you are, not the last pickup');
    await done(x, 'changing pickup');
  })(), (async () => {
    const x = await open('G.acc = 900');
    ok(await until(() => x.p.evaluate(() => !!G.watch)), 'a rough position keeps listening for a better one');
    await x.p.evaluate(() => G.watch(G.at(0.3166, 15))); ok(await until(async () => x.asked.includes(0.3166)), 'and the pickup moves to the better one');
    ok(await x.p.evaluate(() => !G.watch), 'then it stops, to save battery');
    await x.p.evaluate(() => { G.lat = 0.35; G.acc = 10; return G.away(120000); }); ok(await until(async () => x.asked.includes(0.35)), 'back after two minutes somewhere else: the pickup is the new place');
    await choosePickup(x.p); await x.p.evaluate(() => G.away(120000)); await sleep(800); ok(/Acacia Mall/.test(await x.row()), 'a pickup you chose survives a short time away');
    await x.p.evaluate(() => G.away(900000)); ok(await until(async () => await x.row() === ''), 'but not fifteen minutes');
    await done(x, 'moving around');
  })(), (async () => {
    const x = await open('const g = navigator.geolocation.getCurrentPosition; navigator.geolocation.getCurrentPosition = (good, bad, o) => { G.calls++; if (o.enableHighAccuracy) setTimeout(() => bad({ code: 3 }), 2500); else setTimeout(() => good(G.at(0.32, 30)), 1500); }', 320);
    await x.p.click('#whereBtn'); await x.p.waitForSelector('#res .lrow'); await x.p.evaluate(() => [...document.querySelectorAll('#res .lrow')].find((r) => /Acacia Mall/.test(r.innerText)).click());
    ok(await until(() => x.p.evaluate(() => /Choose a ride/.test(document.querySelector('#sheet').innerText))) && !(await x.p.$('#qPick')), 'a slow phone: the app waits for GPS and shows prices, without asking you to type a pickup');
    ok(x.asked.includes(0.32) || await until(async () => x.asked.includes(0.32)), 'indoors, the rough position is used when the exact one fails');
    await x.p.click('#backBtn'); await x.p.waitForSelector('#whereBtn'); ok(await x.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Home fits a small phone'); await x.shot('gps-small');
    await done(x, 'slow phone');
  })(), (async () => {
    const x = await open('navigator.geolocation.getCurrentPosition = (good, bad) => { G.calls++; setTimeout(() => bad({ code: 1 }), 50); }');
    ok(await until(() => x.p.$('#setPick')) && await x.p.evaluate(() => G.calls) === 1, 'location switched off: we say so and never guess a pickup'); await done(x, 'location off');
  })()]);
  // On its own, so drawing the map doesn't slow the timed checks above.
  const gb = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), x = await open('', 390, gb);
  ok(await until(() => x.p.evaluate(() => { const g = K._maps && K._maps[0]; if (!g) return false; const c = g.getCanvas().getBoundingClientRect(), b = document.querySelector('#map').getBoundingClientRect(); return c.width >= b.width && c.height >= b.height; })), 'the map fills the screen as soon as the app opens');
  ok(await until(async () => x.lost.length > 0) && !(await sleep(1500)) && await x.p.evaluate(() => !!document.querySelector('.leaflet-gl-layer canvas') && !document.querySelector('.leaflet-tile')), 'losing pieces of it on a weak signal doesn’t swap it for the plain map');
  await done(x, 'the map'); await gb.close();
  await b.close(); console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
