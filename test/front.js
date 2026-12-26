// flytte.co/: the front page for new visitors, the rider app for everyone already using Flytte.
// Plus robots.txt, sitemap.xml and the page's claims, checked in a real browser when Chrome is available.
const BASE = process.env.BASE || 'http://localhost:3000';
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return require('fs').statSync(p).isFile(); } catch { return false; } });
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
const get = async (u, cookie) => { const r = await fetch(BASE + u, { headers: cookie ? { cookie } : {} }); return { r, t: await r.text() }; };
const isHome = (x) => /know the price before you ride/.test(x.t), isApp = (x) => /js\/rider\.js/.test(x.t);
(async () => {
  const home = await get('/');
  ok(isHome(home) && !isApp(home), 'a new visitor gets the front page');
  ok(home.r.headers.get('x-frame-options') === 'DENY' && /Cookie/.test(home.r.headers.get('vary') || '') && home.r.headers.get('cache-control') === 'no-cache', 'it has the security headers and is never shared between visitors by a cache');
  ok(!home.r.headers.get('x-robots-tag') && /rel="canonical" href="https:\/\/flytte\.co\/"/.test(home.t), 'search engines may list it');
  for (const u of ['/?fbclid=abc', '/?utm_source=instagram']) ok(isHome(await get(u)), `an ad or social link gets the front page (${u})`);
  for (const u of ['/?source=pwa', '/?ref=AMINA12', '/?payment=success', '/?open=business&payment=failed', '/?service=boda', '/rider', '/business', '/shops']) ok(isApp(await get(u)), `${u} opens the app`);

  const phone = '070' + String(Date.now()).slice(-7);
  const reg = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Front Rider', phone, password: 'secret12' }) });
  const user = await reg.json(), set = reg.headers.getSetCookie();
  ok(set.some((c) => /^flytte_app=1; Path=\/;/.test(c)) && set.some((c) => /^fs_rider=.*Path=\/api\/auth;/.test(c)), 'signing up marks the browser; the session cookie still goes only to /api/auth');
  ok(isApp(await get('/', 'x=1; flytte_app=1')), 'a signed-in rider gets the app at /');
  const out = await fetch(BASE + '/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"app":"rider"}' });
  ok(out.headers.getSetCookie().some((c) => /^flytte_app=; Path=\/; Max-Age=0/.test(c)), 'signing out takes the mark away');

  const rb = await get('/robots.txt'), sm = await get('/sitemap.xml');
  ok(/Sitemap: https?:\/\/.+\/sitemap\.xml/.test(rb.t) && !/Disallow/.test(rb.t), 'robots.txt points to the sitemap');
  const locs = [...sm.t.matchAll(/<loc>https?:\/\/[^/]+(\/[^<]*)<\/loc>/g)].map((m) => m[1]);
  ok(locs.length >= 5 && (await Promise.all(locs.map(async (u) => (await fetch(BASE + u)).status === 200))).every(Boolean), 'every page in the sitemap opens');
  for (const u of [...new Set([...home.t.matchAll(/(?:src|href)="(\/[^"#]*)"/g)].map((m) => m[1]))]) { const s = (await fetch(BASE + u)).status; if (s !== 200) ok(false, `${u} on the front page answers ${s}`); }
  ok(true, 'the front page links were opened');

  if (!EXE) { console.log('(no Chrome: browser checks skipped)'); } else {
    const b = await require('playwright-core').chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
    const errors = [], ctx = async (init, arg) => { const c = await b.newContext({ viewport: { width: 390, height: 844 } }); if (init) await c.addInitScript(init, arg); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p; };
    const visitor = await ctx();
    await visitor.goto(BASE + '/');
    const cfg = await (await fetch(BASE + '/api/config')).json();
    await visitor.waitForFunction((k) => document.getElementById('keep').textContent === k, 100 - cfg.commissionPct + '%');
    ok(true, 'the drivers’ share comes from the live commission');
    ok(await visitor.evaluate(() => { const s = [...document.querySelectorAll('.store')]; return s.length === 2 && s.every((x) => x.offsetParent && !x.href && /Coming soon/.test(x.textContent)); }), 'both store buttons say “Coming soon” and go nowhere until the apps are live');
    ok(await visitor.evaluate(() => /^mailto:support@flytte\.co/.test(document.querySelector('#mailUs').href) && !document.querySelector('.hero a[href="/driver"], #drive a[href="/driver"]')), 'drivers are asked to contact Flytte directly');
    for (const [name, extra, want] of [['the company number', { supportPhone: null, companyPhone: '+256 700 000 401' }, 'tel:+256700000401'], ['the support line first', { supportPhone: '+256 700 000 402', companyPhone: '+256 700 000 401' }, 'tel:+256700000402'], ['no number', { supportPhone: null, companyPhone: null }, null]]) {
      const p = await ctx(); await p.route('**/api/config', (r) => r.fulfill({ json: { ...cfg, ...extra } }));
      await p.goto(BASE + '/'); await p.waitForTimeout(400);
      ok(want ? (await p.isVisible('#callUs')) && (await p.evaluate(() => document.querySelector('#callUs').href)) === want : !(await p.isVisible('#callUs')) && await p.isVisible('#mailUs'), `call button for drivers: ${name}`);
      await p.close();
    }
    const about = await ctx(); await about.route('**/api/config', (r) => r.fulfill({ json: { ...cfg, commissionPct: 11, services: cfg.services.filter((x) => x.id !== 'errand') } }));
    await about.goto(BASE + '/about'); await about.waitForFunction(() => document.getElementById('keep').textContent === '89%');
    ok(!(await about.isVisible('[data-service="errand"]')) && await about.isVisible('[data-service="boda"]') && await about.textContent('#ours') === '11%', 'About shows only the services that are on, and the live commission');
    ok(await about.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.book li:not([hidden]) img')].every((i) => i.getBoundingClientRect().right <= innerWidth)), 'and its pictures fit a phone'); await about.close();
    const live = await ctx();
    await live.goto(BASE + '/home?preview=launch'); await live.waitForSelector('[data-store="android"][href^="https://play.google.com/"]');
    ok(/Get it on/.test(await live.textContent('[data-store="android"]')) && !(await live.$('[data-store="ios"][href]')), 'once live, a button opens its store; with no App Store page yet, that one still waits');
    await live.fill('#dest', 'Acacia Mall'); await live.click('#where button'); await live.waitForSelector('.phone-first #ph', { timeout: 20000 });
    ok(await live.evaluate(() => sessionStorage.getItem('flytte_q')) === 'Acacia Mall', 'the destination is kept while a new rider signs in');
    ok(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side of a phone');
    ok(await visitor.evaluate(() => !document.querySelector('.top a[href="/rider"], .top a[href="#drive"]')), 'no Drive or Sign in at the top');
    // The offer to install the web app.
    const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
    const canInstall = (outcome) => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => { window.asked = true; }; e.userChoice = Promise.resolve({ outcome }); dispatchEvent(e); };
    const visit = async (userAgent, url = '/') => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, userAgent }); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(BASE + url); return p; };
    ok(!(await visitor.isVisible('#get')), 'no install offer in a browser that can’t install, or already has it');
    const droid = await visit(); await droid.evaluate(canInstall, 'accepted'); await droid.waitForSelector('#getYes', { state: 'visible' });
    await droid.focus('#dest'); ok(!(await droid.isVisible('#get')), 'the offer steps aside while typing a destination'); await droid.evaluate(() => document.activeElement.blur());
    await droid.click('#getYes'); ok(await droid.evaluate(() => window.asked) && !(await droid.isVisible('#get')), 'Install opens the phone’s own install window');
    const iph = await visit(IPHONE); await iph.waitForSelector('#getIos', { state: 'visible' });
    ok(/Add to Home Screen/.test(await iph.textContent('#getIos')) && !(await iph.isVisible('#getYes')), 'an iPhone gets the steps instead');
    await iph.click('#getNo'); await iph.reload(); await iph.waitForTimeout(1900); ok(!(await iph.isVisible('#get')), 'once closed, it stays away');
    const quiet = await Promise.all([[IPHONE + ' Instagram 350.0', '/'], [IPHONE, '/home?preview=launch']].map(async ([ua, u]) => { const p = await visit(ua, u); await p.waitForTimeout(1900); return !(await p.isVisible('#get')); }));
    ok(quiet[0], 'nothing shows inside Instagram, which can’t install'); ok(quiet[1], 'nor once the store app is live');
    await visitor.click('footer a[href="/rider"]'); await visitor.waitForSelector('.phone-first #ph', { timeout: 20000 });
    ok(true, 'Rider sign in, at the bottom, opens the phone number screen');

    const rider = await ctx((s) => { localStorage.setItem('flytte_rider', s); localStorage.setItem('flytte_onboarded', '1'); localStorage.setItem('flytte_loc_asked', '1'); }, JSON.stringify(user));
    await rider.goto(BASE + '/'); await rider.waitForSelector('#whereBtn', { timeout: 20000 });
    ok(new URL(rider.url()).pathname === '/rider', 'a rider signed in before this page existed is taken to the app');
    // The app is saved on the phone for bad connections; the front page never takes its place.
    await visitor.goto(BASE + '/?source=pwa'); await visitor.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await visitor.waitForFunction(() => navigator.serviceWorker.controller);
    await visitor.goto(BASE + '/?source=pwa'); await visitor.waitForTimeout(500); await visitor.goto(BASE + '/'); await visitor.waitForTimeout(500);
    ok(/know the price/.test(await visitor.content()), 'a signed-out visitor still gets the front page with the app installed');
    ok(await visitor.evaluate(async () => /js\/rider\.js/.test(await (await caches.match('/')).text())), 'the copy saved for bad connections is the app');
    ok(!errors.length, 'no page errors ' + errors.join(' | '));
    await b.close();
  }
  console.log(failed ? `\n${failed} FRONT CHECK(S) FAILED` : '\nALL FRONT CHECKS PASSED');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
