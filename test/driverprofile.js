// The driver's Profile screen: names are never in capitals, the numbers say how they stand, documents say
// what needs doing, nothing hides behind the tab bar, and it fits small phones in every language. Own server.
const { chromium } = require('playwright-core');
const PORT = 3463, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
async function api(p, body, token) {
  const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j;
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-dprofile-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' } });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const o of [app.stdout, app.stderr]) o.on('data', (c) => { log += c; });
  for (let i = 0; i < 120 && !/running on/.test(log); i++) await sleep(250);
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  const phone = '075' + String(Date.now()).slice(-7);
  await api('/admin/drivers', { name: 'JACOB KAMATE', phone, password: 'secret1', vehicleType: 'boda', plate: 'UFP 749P', licenseNo: 'DL7', vehicleMake: 'SPIRO', vehicleColor: 'GREEN' }, admin.token);
  const driver = await api('/auth/login', { phone, password: 'secret1' });
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const DAY = 86400e3, date = (d) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10);
  // The numbers and documents to show: laid over the server's own answers.
  const open = async ({ w = 390, h = 844, lang = 'en', theme = 'light', stats, docs = [], missing, expires = { license: date(300), insurance: date(200) } } = {}) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/api/driver/overview', async (r) => { const x = await r.fetch(), j = await x.json(); await r.fulfill({ response: x, json: { ...j, docs, stats: { ...j.stats, ...stats } } }); });
    await p.route('**/api/driver/documents', async (r) => { const x = await r.fetch(), j = await x.json(), now = new Date().toISOString(); const up = Object.fromEntries(['national_id', 'license', 'vehicle', 'vehicle_back', 'photo', 'insurance'].filter((k) => k !== missing).map((k) => [k, now])); await r.fulfill({ response: x, json: { ...j, uploaded: up, expires } }); });
    await p.addInitScript(([s, l, t]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_driver']) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_driver', s); sessionStorage.setItem('flytte_driver', s); localStorage.setItem('flytte_lang', l); localStorage.setItem('flytte_theme', t); }, [JSON.stringify(driver), lang, theme]);
    await p.goto(BASE + '/driver'); await p.waitForSelector('[data-tab="profile"]', { timeout: 20000 }); await p.click('[data-tab="profile"]'); await p.waitForSelector('.pf-stats', { timeout: 10000 }); await sleep(600);
    return p;
  };
  const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }) : null);
  const text = (p, s) => p.$$eval(s, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  const busy = { offers: 10, accepted: 5, declined: 2, missed: 3, cancelled: 2, acceptanceRate: 50, cancellationRate: 40 };

  let p = await open({ stats: busy }); await shot(p, 'light');
  ok((await text(p, '.pf-top h2')) === 'Jacob Kamate' && (await text(p, '.pf-veh')).includes('Green Spiro') && (await text(p, '.plate-chip')) === 'UFP 749P', 'a name and vehicle typed in capitals are shown normally, and the plate as it is');
  ok(/No ratings yet/.test(await text(p, '.pf-marks')) && !/New/.test(await text(p, '.pf-card')), 'a driver without ratings is not marked “New” beside the vehicle');
  ok(/50% ?Low/.test(await text(p, '.pf-stat')) && /5 of 10 requests/.test(await text(p, '.pf-stat')) && /40% ?Too high/.test(await text(p, '.pf-stat')) && /2 of 5 trips/.test(await text(p, '.pf-stat')), 'acceptance and cancellation say how they stand, in words as well as colour');
  ok((await text(p, '.pf-tag')) === 'All valid', 'documents: all valid');
  await p.click('[data-a="stats"]'); await p.waitForSelector('.pf-help'); await sleep(500); await shot(p, 'info');
  ok(/doesn’t count/.test(await text(p, '.pf-help')), 'the info button explains missed requests and riders who don’t come');
  await p.click('.modal [data-close]'); await sleep(500);
  await p.evaluate(() => { const g = document.querySelector('.page[data-tabpage]'); g.scrollTop = g.scrollHeight; }); await sleep(300); await shot(p, 'bottom');
  ok(await p.evaluate(() => document.querySelector('.page[data-tabpage] .page-inner').lastElementChild.getBoundingClientRect().bottom <= document.querySelector('#tabs').getBoundingClientRect().top), 'scrolled down, the last line is clear of the tab bar');
  await p.click('[data-tab="home"]'); await sleep(700); await shot(p, 'home');
  const pill = await p.$eval('.drv-head', (e) => e.innerText.replace(/\s+/g, ' ').trim());
  ok(/ (Online|Offline)$/.test(pill) && !/★|New/.test(pill), `the name pill on the map: name and status, no star before the first rating (“${pill}”)`);
  await p.click('.drv-head'); ok(await p.waitForSelector('.pf-stats', { timeout: 5000 }).then(() => true, () => false), 'the name pill opens the profile');
  await p.context().close();

  for (const [name, o, want] of [
    ['expired', { docs: [{ kind: 'license', days: -2, expired: true }] }, /^1 expired$/], ['running out', { docs: [{ kind: 'insurance', days: 6, expired: false, soon: true }] }, /^1 expiring soon$/],
    ['one not uploaded', { missing: 'national_id' }, /^1 missing$/], ['no expiry date', { expires: {} }, /^Add expiry date$/]]) {
    p = await open(o); const t = await text(p, '.pf-tag'); ok(want.test(t), `documents, ${name}: “${t}”`); await p.context().close();
  }
  p = await open({ stats: { offers: 2, accepted: 1, declined: 1, missed: 0, cancelled: 1, acceptanceRate: 50, cancellationRate: 100 } });
  ok(!(await p.$('.pf-num em')), 'with only two requests, nobody is called low or high yet'); await p.context().close();

  for (const [w, lang, theme] of [[320, 'en', 'light'], [360, 'lg', 'light'], [360, 'sw', 'dark'], [390, 'en', 'dark'], [1280, 'en', 'light']]) {
    p = await open({ w, h: w > 700 ? 800 : 720, lang, theme, stats: busy, docs: [{ kind: 'insurance', days: 6, expired: false, soon: true }] }); await shot(p, `${w}-${lang}-${theme}`);
    const over = await p.evaluate(() => { const g = document.querySelector('.page[data-tabpage]'); return g.scrollWidth > g.clientWidth + 1 || [...g.querySelectorAll('.pf-card *, .menu-item *')].some((e) => { const r = e.getBoundingClientRect(), c = e.closest('.pf-card, .menu-item').getBoundingClientRect(); return r.width && (r.right > c.right + 1 || r.left < c.left - 1); }); });
    const clash = await p.evaluate(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(), a = box('.pf-tag'), t = box('.pf-doc > span'), u = box('[data-a="docs"] .muted'); const hit = (x, y) => x.left < y.right && y.left < x.right && x.top < y.bottom - 2 && y.top < x.bottom - 2; return hit(a, t) || hit(a, u); });
    // Small grey text against the card behind it.
    const grey = await p.evaluate(() => { const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; }; const bg = lum(getComputedStyle(document.querySelector('.pf-card')).backgroundColor); return Math.min(...['.pf-stat small', '.pf-top p', '[data-a="docs"] .muted'].map((s) => { const f = lum(getComputedStyle(document.querySelector(s)).color); return (Math.max(f, bg) + .05) / (Math.min(f, bg) + .05); })); });
    ok(!clash && grey >= 4.5, `nothing overlaps, and small text is readable at ${w} wide, ${lang}, ${theme} (${grey.toFixed(1)}:1)`);
    ok(!over, `fits at ${w} wide, ${lang}, ${theme}`); await p.context().close();
  }
  ok(!errors.length, `no errors in the page${errors.length ? ': ' + errors.join('; ') : ''}`);
  await b.close(); console.log(failed ? `${failed} FAILED` : 'driver profile checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
