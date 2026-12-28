// The rider's Account screen: nothing in capitals, only what is true is marked as confirmed, missing things are
// pointed out, everything is one tap away, and it fits small phones in every language. Own server.
const { chromium } = require('playwright-core');
const PORT = 3465, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-raccount-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' } });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const o of [app.stdout, app.stderr]) o.on('data', (c) => { log += c; });
  for (let i = 0; i < 120 && !/running on/.test(log); i++) await sleep(250);
  const rider = await api('/auth/register', { name: 'MOSES OKELLO', phone: '077' + String(Date.now()).slice(-7), password: 'secret1' });
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  // The person and numbers to show: laid over the server's own answers.
  const open = async ({ w = 390, h = 844, lang = 'en', theme = 'light', user = {}, pays = false, summary, growth, pass } = {}) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    const over = (url, f) => p.route(url, async (r) => { if (r.request().method() !== 'GET') return r.continue(); const x = await r.fetch(), j = await x.json(); await r.fulfill({ response: x, json: f(j) }); });
    await over('**/api/me', (j) => ({ ...j, user: { ...j.user, ...user } })); await over('**/api/config', (j) => ({ ...j, paymentsAvailable: pays || j.paymentsAvailable, smsLogin: false }));
    await over('**/api/me/summary', (j) => ({ ...j, ...summary })); await over('**/api/me/growth', (j) => ({ ...j, ...growth })); if (pass) await over('**/api/me/pass', (j) => ({ ...j, ...pass }));
    await p.addInitScript(([s, l, t]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_rider']) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_rider', s); sessionStorage.setItem('flytte_rider', s); localStorage.setItem('flytte_lang', l); localStorage.setItem('flytte_theme', t); }, [JSON.stringify(rider), lang, theme]);
    await p.goto(BASE + '/rider'); await p.waitForSelector('[data-tab="account"]', { timeout: 20000 }); await p.click('[data-tab="account"]'); await p.waitForSelector('.acct-money'); await sleep(1100);
    return p;
  };
  const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }) : null);
  const text = (p, s) => p.$$eval(s, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  const lots = { user: { rating: 4.8, walletBalance: 1250000, emergencyContact: '+256772123456', email: 'm@example.com', emailVerified: true, savedPlaces: { home: {}, work: {} }, nightShare: { on: true, from: '21:00' } }, pays: true,
    summary: { allTime: { trips: 128 }, totals: { trips: 14, spent: 186500 } }, growth: { points: 140, lifetimePoints: 180, tier: { name: 'Silver', next: 'Gold', at: 300 } } };

  let p = await open(); await shot(p, 'new');
  ok((await text(p, '.acct-head b')).startsWith('Moses Okello'), 'a name typed in capitals is shown normally');
  ok(/No ratings yet/.test(await text(p, '.pf-marks')) && !(await p.$('.pf-ok')), 'nothing is marked as confirmed when no code was ever checked');
  ok((await text(p, '[data-a="safety"] .pf-tag')) === 'Not added', 'a missing emergency contact is pointed out');
  ok(await p.evaluate(() => ![...document.querySelectorAll('.page[data-tabpage] *')].some((e) => getComputedStyle(e).textTransform === 'uppercase')), 'no heading is in capitals');
  await p.evaluate(() => { const g = document.querySelector('.page[data-tabpage]'); g.scrollTop = g.scrollHeight; }); await sleep(300); await shot(p, 'bottom');
  ok(await p.evaluate(() => document.querySelector('.page[data-tabpage] .page-inner').lastElementChild.getBoundingClientRect().bottom <= document.querySelector('#tabs').getBoundingClientRect().top), 'scrolled down, the last line is clear of the tab bar');
  // A photo straight from the camera badge.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-a="photo"]')]); await fc.setFiles({ name: 'me.png', mimeType: 'image/png', buffer: png });
  ok(await p.waitForSelector('.pf-photo img', { timeout: 6000 }).then(() => true, () => false), 'the camera badge changes the photo without leaving the page');
  await p.click('[data-tab="home"]'); await sleep(700); await shot(p, 'home');
  ok(!!(await p.$('.hello-chip img')) && (await text(p, '.hello-chip b')) === 'Moses', 'the name pill at the top of the map shows the new photo and the name');
  ok(await p.evaluate(() => !/★|New/.test(K.rating(null)) && !/★/.test(K.rating(null, 3)) && /★/.test(K.rating(4.8, 12))), 'a star is only shown beside a real rating');
  await p.context().close();

  p = await open(lots); await shot(p, 'full');
  ok(/4\.8 rating/.test(await text(p, '.pf-marks')) && /^Email$/.test(await text(p, '.pf-ok')) && /128 trips/.test(await text(p, '.acct-facts')) && /1,250,000/.test(await text(p, '.acct-money')) && /120 to Gold/.test(await text(p, '.acct-money')) && (await p.evaluate(() => { const [u, n] = document.querySelector('.am-n').children; return Math.abs(u.getBoundingClientRect().bottom - n.getBoundingClientRect().bottom) < 12; })), 'rating, confirmed email, trips, wallet and points are shown');
  ok(/UGX 186,500 this month/.test(await text(p, '[data-a="summary"]')) && (await p.getAttribute('[data-a="night"]', 'aria-checked')) === 'true' && /By (text|WhatsApp) from 21:00/.test(await text(p, '[data-a="night"]')), 'this month and night sharing say how they stand');
  // Every row opens something, and Back returns here.
  const dead = [];
  for (const a of ['profile', 'wallet', 'rewards', 'pass', 'pay', 'summary', 'places', 'prefs', 'safety', 'biz', 'shop', 'school', 'invite', 'devices', 'settings', 'help']) {
    if (!(await p.$(`.page[data-tabpage] [data-a="${a}"]`))) { dead.push(a + ' (missing)'); continue; }
    const n = await p.evaluate(() => document.querySelectorAll('.page, .overlay').length); await p.click(`.page[data-tabpage] [data-a="${a}"]`); await sleep(500);
    if ((await p.evaluate(() => document.querySelectorAll('.page, .overlay').length)) <= n) dead.push(a);
    await p.goBack().catch(() => {}); await sleep(600); if (!(await p.$('.acct-money'))) { dead.push(a + ' (Back left the page)'); break; }
  }
  ok(!dead.length, `every row opens, and Back returns to Account${dead.length ? ': ' + dead.join(', ') : ''}`);
  await p.click('.page[data-tabpage] [data-a="pass"]'); await p.click('#buy'); await p.waitForSelector('#mm'); await sleep(500); await shot(p, 'pass-pay');
  ok(!/\$\{/.test(await text(p, '.modal')) && !!(await p.$('#mm img, #mm svg')), 'paying for Flytte Pass shows the MTN and Airtel logos, not code');
  await p.context().close();

  // Large text on the phone: words grow, nothing runs off the side, and the tip buttons and Pass page still fit.
  p = await open({ w: 360, h: 720, ...lots }); const before = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.menu-item, .set-row')).fontSize));
  await p.evaluate(() => { document.documentElement.style.setProperty('--ts', '1.4'); document.documentElement.classList.add('big-text'); }); await sleep(300); await shot(p, 'big-text');
  const wide = () => p.evaluate(() => { const g = [...document.querySelectorAll('.page')].pop(); return g.scrollWidth - g.clientWidth; });
  ok((await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.menu-item, .set-row')).fontSize))) > before * 1.3 && (await wide()) <= 0, 'large text on the phone makes the words bigger, and the page still fits');
  await p.click('.page[data-tabpage] [data-a="pass"]'); await p.waitForSelector('#buy'); await sleep(500); await shot(p, 'big-pass'); ok((await wide()) <= 0, 'so does Flytte Pass');
  await p.context().close();

  for (const [w, lang, theme] of [[320, 'en', 'light'], [360, 'lg', 'light'], [360, 'sw', 'dark'], [390, 'en', 'dark'], [1280, 'en', 'light']]) {
    p = await open({ w, h: w > 700 ? 800 : 720, lang, theme, ...lots, user: { ...lots.user, emergencyContact: null } }); await shot(p, `${w}-${lang}-${theme}`);
    const r = await p.evaluate(() => {
      const g = document.querySelector('.page[data-tabpage]'), out = [];
      if (g.scrollWidth > g.clientWidth + 1) out.push('page too wide');
      for (const e of g.querySelectorAll('.pf-card *, .menu-item *, .pass-card *')) { const x = e.getBoundingClientRect(), c = e.closest('.acct-money button, .pf-card, .menu-item, .pass-card').getBoundingClientRect(); if (x.width > 1 && (x.right > c.right + 1 || x.left < c.left - 1)) out.push('sticks out: ' + e.textContent.trim().slice(0, 30)); }
      const lum = (c) => { const [a, b, d] = c.match(/[\d.]+/g).map(Number).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * a + .7152 * b + .0722 * d; };
      const bg = lum(getComputedStyle(g.querySelector('.pf-card')).backgroundColor);
      for (const s of ['.acct-facts', '.am-s', '.am-go', '.menu-item .muted', '.pf-tag', '.pf-ok']) { const f = lum(getComputedStyle(g.querySelector(s)).color), k = (Math.max(f, bg) + .05) / (Math.min(f, bg) + .05); if (k < 4.5) out.push(`${s} is only ${k.toFixed(1)}:1`); }
      return out;
    });
    ok(!r.length, `fits and is readable at ${w} wide, ${lang}, ${theme}${r.length ? ': ' + r.slice(0, 4).join('; ') : ''}`); await p.context().close();
  }
  ok(!errors.length, `no errors in the page${errors.length ? ': ' + errors.join('; ') : ''}`);
  await b.close(); console.log(failed ? `${failed} FAILED` : 'rider account checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
