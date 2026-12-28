// Android: Back closes what's on top (search, tab pages, dialogs, Choose a ride) instead of leaving the
// app, and asks before closing at the home screen. The app's own Inter font is used.
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://localhost:3000';
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return require('fs').statSync(p).isFile(); } catch { return false; } });
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
(async () => {
  const user = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Android Rider', phone: '070' + String(Date.now()).slice(-7), password: 'secret12' }) })).json();
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const c = await b.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, userAgent: UA, geolocation: { latitude: 0.3136, longitude: 32.5811 }, permissions: ['geolocation'] });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript((s) => { localStorage.setItem('flytte_rider', s); localStorage.setItem('flytte_onboarded', '1'); localStorage.setItem('flytte_loc_asked', '1'); localStorage.setItem('flytte_install_dismissed', '1'); }, JSON.stringify(user));
  await p.goto(BASE + '/rider'); await p.waitForSelector('#whereBtn'); await p.waitForTimeout(1500);
  ok(await p.evaluate(() => document.documentElement.classList.contains('android')), 'Android phones are recognised');
  ok(await p.evaluate(async () => (await document.fonts.load('16px Inter', 'Hello')).some((f) => f.status === 'loaded')), 'the app’s Inter font is loaded from Flytte itself');

  await p.click('#whereBtn'); await p.waitForSelector('#qDrop'); await p.waitForTimeout(500);
  await p.goBack(); await p.waitForTimeout(700);
  ok(await p.evaluate(() => !document.querySelector('#qDrop') && !!document.querySelector('#whereBtn') && location.pathname === '/rider'), 'Back closes search and stays in the app');

  await p.click('[data-tab="account"]'); await p.waitForSelector('.acct-head'); await p.waitForTimeout(500);
  await p.click('[data-a="rate"]'); await p.waitForSelector('.overlay .stars'); await p.waitForTimeout(400);
  await p.goBack(); await p.waitForTimeout(700);
  ok(await p.evaluate(() => !document.querySelector('.overlay .stars') && !!document.querySelector('.acct-head')), 'Back closes a dialog, the page under it stays');
  await p.goBack(); await p.waitForTimeout(700);
  ok(await p.evaluate(() => !document.querySelector('.acct-head') && !!document.querySelector('#whereBtn')), 'Back from Account returns to Home');

  await p.click('#whereBtn'); await p.waitForSelector('#qDrop'); await p.waitForTimeout(600);
  await p.locator('#res .lrow[data-i]').nth(2).click(); await p.waitForSelector('#request', { timeout: 20000 }); await p.waitForTimeout(800);
  await p.goBack(); await p.waitForTimeout(900);
  ok(await p.evaluate(() => !document.querySelector('#request') && !!document.querySelector('#whereBtn') && location.pathname === '/rider'), 'Back on Choose a ride goes back to Home');

  await p.goBack(); await p.waitForTimeout(500);
  ok(await p.evaluate(() => /Press back again/.test((document.getElementById('toast') || {}).textContent || '') && location.pathname === '/rider'), 'Back at Home asks before closing Flytte');
  // The close button still works and leaves history tidy: Back afterwards doesn't reopen anything.
  await p.click('[data-tab="account"]'); await p.waitForSelector('.acct-head'); await p.click('[data-tab="home"]'); await p.waitForTimeout(600);
  ok(await p.evaluate(() => !document.querySelector('.acct-head')), 'closing with the app’s own buttons keeps Back in step');
  // Text size: Chrome gives the phone's own setting as preferred-text-scale; Chrome on a computer says 1.
  const html = await (await fetch(BASE + '/rider')).text(), dhtml = await (await fetch(BASE + '/driver')).text();
  ok([html, dhtml].every((h) => h.includes('env(preferred-text-scale, 1)')), 'text follows the size set on the phone, for riders and drivers');
  ok(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ts').trim() === '1.000' && !document.documentElement.style.textIndent), 'normal text stays normal, nothing is left behind by the measuring');
  // A stray line in the stylesheet once switched the font off on every Android phone.
  ok(await p.evaluate(() => [...document.fonts].filter((f) => /Inter/.test(f.family)).length === 2), 'both parts of the Inter font are declared');
  const css = await (await fetch(BASE + '/css/app.css')).text();
  ok(!/^(<{7}|={7}|>{7})/m.test(css), 'no merge leftovers in the stylesheet');
  // The bar under the clock follows the screen.
  const bar = () => p.evaluate(() => document.querySelector('meta[name=theme-color]').content);
  ok(await bar() === '#FFFFFF', 'the bar under the clock is white on Home');
  const s2 = await c.browser().newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, userAgent: UA });
  const q = await s2.newPage(); await q.goto(BASE + '/rider'); await q.waitForSelector('.auth2'); await q.waitForTimeout(1500);
  ok(await q.evaluate(() => document.querySelector('meta[name=theme-color]').content) === '#F9BC45', 'and gold over the sign-in photo');
  // Everything Android is told to download exists: icons (with a one-colour one) and the install pictures.
  for (const f of ['/manifest.json', '/manifest-driver.json']) {
    const m = await (await fetch(BASE + f)).json(), bad = [];
    for (const x of [...m.icons, ...m.screenshots]) { const r = await fetch(BASE + x.src); if (!r.ok || !(r.headers.get('content-type') || '').startsWith('image/')) bad.push(x.src); }
    ok(!bad.length && m.icons.some((i) => i.purpose === 'monochrome') && m.screenshots.length === 3, `${f}: icons and install pictures are all there` + (bad.length ? ': ' + bad.join(', ') : ''));
  }
  ok(/badge: '\/icons\/flytte-badge-96\.png'/.test(await (await fetch(BASE + '/sw.js')).text()) && (await fetch(BASE + '/icons/flytte-badge-96.png')).ok, 'alerts carry the Flytte F, not a white square');
  ok(!errs.length, 'no script errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
  console.log(failed ? `${failed} FAILED` : 'all Android checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
