// The first page new people see, in both apps: once only, on every phone size, in dark mode, with large
// text and in all three languages. Then the number page, the code sheet's logos, and the location page.
const fs = require('fs'), { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://localhost:3000', SHOTS = process.env.SHOTS;
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const num = () => String(Math.floor(1e6 + Math.random() * 9e6));
(async () => {
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const open = async (app, { w = 390, h = 844, dark, lang, dt, set = {}, mobile = true } = {}) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1 }), p = await c.newPage();
    p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript((s) => { if (!sessionStorage.getItem('t')) { sessionStorage.setItem('t', '1'); for (const k in s) localStorage.setItem(k, s[k]); } }, { ...(dark ? { flytte_theme: 'dark' } : {}), ...(lang ? { flytte_lang: lang } : {}), flytte_opened: String(Date.now()), ...set });
    if (dt) await p.addInitScript((k) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.setProperty('--dt', k); document.documentElement.classList.add('big-text'); }), dt);
    await p.goto(`${BASE}/${app}`); await p.waitForSelector('.auth2'); await p.waitForSelector('#splash', { state: 'detached' }); await p.waitForFunction(() => !document.querySelector('.auth2.settle'));
    return p;
  };
  const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: `${SHOTS}/${n}.png` }); } };
  // Nothing cut off sideways, no overlaps, and the button on screen.
  const fits = (p) => p.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect(), btn = r('#hello'), logo = r('.auth-logo .wm'), lang = r('.lang-pick'), card = r('.auth-card');
    const over = logo.right > lang.left && logo.top < lang.bottom, out = [...document.querySelectorAll('.auth-card *')].filter((e) => { const x = e.getBoundingClientRect(); return x.right > innerWidth + 1 || x.left < -1; }).length;
    return { ok: btn.bottom <= innerHeight && btn.top > card.top && btn.height >= 44 && lang.width >= 44 && lang.height >= 44 && !over && !out && document.documentElement.scrollWidth <= innerWidth, whole: Math.abs(card.bottom - innerHeight) <= 1, btn: btn.bottom, over, out, card: card.top };
  });
  for (const app of ['rider', 'driver']) {
    const sizes = [['SE', { w: 375, h: 667 }], ['14', {}], ['Pro Max', { w: 440, h: 956 }], ['small old phone', { w: 320, h: 568 }], ['SE dark', { w: 375, h: 667, dark: true }], ['Pro Max dark', { w: 440, h: 956, dark: true }], ['largest text', { dt: '1.6' }], ['SE largest text', { w: 375, h: 667, dt: '1.6', dark: true }], ['Luganda', { lang: 'lg', w: 375, h: 667 }], ['Kiswahili', { lang: 'sw' }], ['computer', { w: 1280, h: 800, mobile: false }]];
    await Promise.all([0, 1, 2, 3].map(async () => { for (let next; (next = sizes.shift());) {
      const [n, o] = next;
      const p = await open(app, o), good = (x) => x.ok && (x.whole || o.dt || o.w >= 760 || o.h < 600);
      let f = await fits(p); for (let i = 0; i < 30 && !good(f); i++) { await p.waitForTimeout(150); f = await fits(p); }   // the photo may still be settling on a busy computer
      ok(good(f), `${app}, ${n}: the welcome page fits${good(f) ? '' : ' ' + JSON.stringify(f)}`);
      if (o.lang) ok(await p.evaluate(() => ![...document.querySelectorAll('.points b, .points small, h1')].some((e) => /\b(the|your|you|every|with|and)\b/i.test(e.textContent))), `${app}, ${n}: all of it is translated`);
      await shot(p, `w-${app}-${n.replace(/ /g, '')}`); await p.context().close();
    } }));
  }
  const cfg = await (await fetch(BASE + '/api/config')).json();
  let p = await open('driver');
  await p.waitForFunction((k) => document.querySelector('[data-keep]').textContent === `Keep ${k}% of every fare`, 100 - cfg.commissionPct); ok(true, 'the driver’s share is the live commission');
  await p.click('#hello'); await p.waitForSelector('#ph');
  ok(await p.evaluate(() => document.activeElement.id === 'ph'), 'Continue goes to the number, ready to type');
  await p.click('[data-back]'); ok(!!(await p.waitForSelector('#hello')), 'and Back returns to the welcome page');
  await p.reload(); await p.waitForSelector('#ph'); ok(!(await p.$('#hello, [data-back]')), 'the next time it opens on the number'); await p.context().close();
  for (const [w, h] of [[375, 667], [440, 956]]) { p = await open('driver', { w, h, dt: '1.6', set: { flytte_welcomed: '1' } }); ok(await p.evaluate(() => document.querySelector('.btn-lg').getBoundingClientRect().bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth && document.querySelector('#ph').scrollWidth <= document.querySelector('#ph').clientWidth), `the number page works with the largest text (${w} wide)`); await shot(p, 'n-large-' + w); await p.context().close(); }
  p = await open('rider', { set: { flytte_rider_out: '1' } }); ok(!!(await p.$('#ph')) && !(await p.$('#hello')), 'someone who signed out isn’t welcomed again'); await p.context().close();

  p = await open('rider'); await Promise.all([p.waitForNavigation(), p.selectOption('[data-lang-pick]', 'sw')]); await p.waitForSelector('.auth2');
  ok(await p.evaluate(() => document.querySelector('#hello') && /Karibu|Flytte/.test(document.querySelector('h1').textContent) && document.querySelector('#hello').textContent === 'Endelea' && document.querySelector('[data-lang-pick]').value === 'sw'), 'the language can be changed before signing in');
  await p.context().close();

  for (const dark of [false, true]) {
    p = await open('rider', { dark }); await p.click('#hello'); await p.waitForSelector('#ph'); await p.evaluate(() => document.activeElement.blur()); await shot(p, 'n-number' + (dark ? '-dark' : ''));
    const got = p.waitForResponse((x) => x.url().includes('/auth/otp/send')); await p.fill('#ph', '077' + num()); await p.click('#f [type=submit]'); await p.waitForSelector('.ch-sheet'); await shot(p, 'n-code' + (dark ? '-dark' : ''));
    if (!dark) ok(await p.$$eval('.ch-opt', (x) => x.map((e) => e.querySelector('.brand-ic').className.split('b-')[1]).join() === 'whatsapp,telegram,sms' || x.map((e) => [...e.querySelector('.brand-ic').classList].pop()).join()  === 'b-whatsapp,b-telegram,b-sms'), 'each way to get the code has its own logo');
    await p.click('[data-ch=sms]'); const code = (await (await got).json()).demoCode; await p.waitForSelector('#otp'); await shot(p, 'n-otp' + (dark ? '-dark' : '')); await p.fill('#otp', code); await p.waitForSelector('#nm'); await shot(p, 'n-name' + (dark ? '-dark' : '')); await p.fill('#nm', 'Welcome Rider'); await p.click('#f [type=submit]');
    await p.waitForSelector('.onb.loc, [data-email]'); if (await p.$('[data-email]')) { await p.click('text=Skip for now'); await p.waitForSelector('.onb.loc'); }
    await shot(p, 'n-location' + (dark ? '-dark' : '')); await p.click('#nn'); ok(!!(await p.waitForSelector('#whereBtn', { timeout: 20000 })), `Flytte still opens without a location${dark ? ' (dark)' : ''}`);
    await p.context().close();
  }
  ok(!errors.length, 'no page errors ' + errors.join(' | '));
  await b.close(); console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
