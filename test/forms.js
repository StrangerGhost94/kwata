// Forms that help: a mistake shows beside its own box, numbers and codes are taken the way people write them,
// earlier answers can be tapped instead of retyped, and long waits say what is happening. Runs in Chrome.
const { chromium } = require('playwright-core');
const fs = require('fs'), path = require('path');
const BASE = process.env.BASE || 'http://localhost:3000';   // SHOTS=/folder saves pictures
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const api = async (p, body, token) => { const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j; };

(async () => {
  // ---- the server is as forgiving as the app
  const tail = rnd().slice(0, 6), rider = await api('/auth/register', { name: 'Form Rider', phone: `+256 (0)772-${tail.slice(0, 3)} ${tail.slice(3)}`, password: 'secret1' });
  ok(rider.user.phone === '+256772' + tail, '“+256 (0)772-…” signs up as the same number as 0772…');
  const drv = await api('/auth/register', { role: 'driver', name: 'Form Driver', phone: '075' + rnd(), password: 'secret1', vehicleType: 'boda', plate: 'ufa-123x', licenseNo: 'DL1' });
  ok((await api('/driver/overview', null, drv.token).catch(() => null) || {}) && /UFA 123X/.test(JSON.stringify([drv, await api('/me', null, drv.token)])), 'the plate “ufa-123x” is stored as UFA 123X');

  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }), errors = [];
  const open = async (url, sess) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1, permissions: ['camera', 'geolocation', 'clipboard-read', 'clipboard-write'], geolocation: { latitude: 0.3136, longitude: 32.5811 }, serviceWorkers: 'block' }), p = await c.newPage();
    p.setDefaultTimeout(10000); p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript((s) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'alerts_asked', 'install_dismissed', 'install_dismissed_rider', 'install_dismissed_driver']) localStorage.setItem('flytte_' + k, '1'); if (s) localStorage.setItem('flytte_rider', s); }, sess ? JSON.stringify(sess) : null);
    await p.goto(BASE + url); return p;
  };
  const shot = async (p, n) => {
    if (!process.env.SHOTS) return; await p.waitForTimeout(600); await p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') });
    await p.evaluate(() => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/css/dark.css'; l.id = 'dk'; document.head.append(l); document.documentElement.classList.add('theme-dark'); }); await p.waitForTimeout(500);
    await p.screenshot({ path: path.join(process.env.SHOTS, n + '-dark.png') }); await p.evaluate(() => { document.getElementById('dk').remove(); document.documentElement.classList.remove('theme-dark'); });
  };
  const note = (p, id) => p.textContent(`#${id}-note`);
  const leave = async (p, id) => { await p.locator('#' + id).blur(); await p.waitForTimeout(260); };

  const rp = await open('/rider', rider);
  await rp.waitForSelector('#whereBtn', { timeout: 20000 }); await rp.waitForSelector('#splash', { state: 'detached' });

  // ---- however it's written
  const read = await rp.evaluate(() => ({
    money: ['50,000', '50k', 'UGX 50 000', '50.000', '50000/=', 'Shs 50,000', '0.05m'].map(K.amount), bad: ['', 'abc', '5o000', '-5'].map(K.amount),
    phone: ['0772123456', '772 123 456', '+256772123456', '+256 0772 123 456', '00256772123456', '256-772-123456'].map((x) => K.e164(x, 'UG')), plate: ['ufa123x', 'UFA-123X', ' ufa 123 x ', 'UG 0123 Z'].map(K.plate),
  }));
  ok(read.money.every((x) => x === 50000) && read.bad.every((x) => Number.isNaN(x)), 'amounts: 50,000, 50k, UGX 50 000 and 50000/= are all understood; words are not');
  ok(read.phone.every((x) => x === '+256772123456'), 'phone numbers: every common way of writing one gives the same number');
  ok(read.plate.slice(0, 3).every((x) => x === 'UFA 123X') && read.plate[3] === 'UG 0123 Z', 'plates are tidied, and unusual ones are left alone');

  // ---- a mistake shows beside its own box, once the person has finished with it
  const pickPlace = async () => {
    await rp.click('#whereBtn'); await rp.waitForSelector('#qDrop'); await rp.waitForTimeout(700);
    await rp.locator('#res .lrow[data-i]').nth(2).click();
    if (await rp.waitForSelector('#request', { timeout: 6000 }).catch(() => null)) return;
    await rp.locator('#res .lrow[data-i]').nth(0).click(); await rp.waitForSelector('#request', { timeout: 20000 });
  };
  await pickPlace();
  await rp.click('#whoBtn'); await rp.waitForSelector('#pp');
  ok(!(await rp.$('[data-person]')), 'no suggestions before anyone has been added');
  await rp.locator('#pp').pressSequentially('0772 12');
  ok(!(await note(rp, 'pp')), 'nothing is flagged while the number is still being typed');
  await leave(rp, 'pp');
  ok(/too short/.test(await note(rp, 'pp')) && await rp.getAttribute('#pp', 'aria-invalid') === 'true' && /pp-note/.test(await rp.getAttribute('#pp', 'aria-describedby')), 'leaving the box says what is wrong, and screen readers hear it');
  await shot(rp, 'f1-inline');
  await rp.click('#save'); await rp.waitForTimeout(100);
  ok(/passenger’s name/.test(await note(rp, 'pn')) && await rp.evaluate(() => document.activeElement.id) === 'pn', 'the button points to the first box to fix');
  await rp.fill('#pn', 'Mama Sarah'); await rp.fill('#pp', '+256 0772 123 456');
  ok(!(await note(rp, 'pp')) && !(await rp.getAttribute('#pp', 'aria-invalid')) && await rp.evaluate(() => document.getElementById('pp').classList.contains('good')), 'the message goes as soon as it is right');
  await leave(rp, 'pp'); ok(await rp.inputValue('#pp') === '0772 123 456', 'and the number is tidied');
  await rp.click('#save'); await rp.waitForSelector('.modal', { state: 'detached' });

  // ---- tap instead of remembering
  await rp.click('#whoBtn'); await rp.click('#me'); await rp.waitForSelector('.modal', { state: 'detached' });
  await rp.click('#whoBtn'); await rp.waitForSelector('[data-person]'); await shot(rp, 'f2-recents');
  await rp.click('[data-person]');
  ok(await rp.inputValue('#pn') === 'Mama Sarah' && await rp.inputValue('#pp') === '0772 123 456', 'someone booked for before is one tap away');
  await rp.click('#me'); await rp.waitForSelector('.modal', { state: 'detached' });
  await rp.click('#promoBtn'); await rp.click('#apply');
  ok(/Enter your code/.test(await rp.textContent('.modal #err')), 'an empty promo code is explained');
  await rp.fill('#pc', 'not-a code'); await rp.click('#apply'); await rp.waitForFunction(() => /code/i.test(document.querySelector('.modal #err').textContent) && !document.querySelector('#apply').disabled);
  ok(await rp.textContent('#apply') === 'Apply', 'the button says it is checking, then comes back');
  await rp.keyboard.press('Escape'); await rp.waitForSelector('.modal', { state: 'detached' });

  // ---- money boxes and codes
  await rp.evaluate(() => { const m = K.modal(`<h2>Test</h2><label for="tm">Amount</label><input id="tm" type="text" inputmode="numeric" data-money><label for="tc">Code</label><input id="tc" inputmode="numeric" maxlength="6">`); K.live(m.el, { tm: K.rule.money({ min: 1000, max: 200000 }) }); });
  await rp.locator('#tm').pressSequentially('150000'); ok(await rp.inputValue('#tm') === '150,000', 'commas appear while typing an amount');
  await rp.fill('#tm', '20k'); await leave(rp, 'tm'); ok(await rp.inputValue('#tm') === '20,000', '“20k” becomes 20,000');
  await rp.fill('#tm', '500'); await leave(rp, 'tm'); ok(/minimum is UGX 1,000/.test(await note(rp, 'tm')), 'too little says what the minimum is');
  await rp.evaluate(() => { const el = document.getElementById('tc'), d = new DataTransfer(); d.setData('text', 'Your Flytte code is 482 915. Don’t share it.'); el.focus(); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
  ok(await rp.inputValue('#tc') === '482915', 'pasting the whole message fills in just the code');
  await rp.keyboard.press('Escape'); await rp.waitForSelector('.modal', { state: 'detached' });

  // ---- the search says what is happening and how long it can take
  await api('/trips', { service: 'boda', paymentMethod: 'cash', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' }, distanceKm: 3.5, durationMin: 10 }, rider.token);
  await rp.reload(); await rp.waitForSelector('#phase', { timeout: 20000 });
  ok(/Contacting|Waiting/.test(await rp.textContent('#phase')) && /about 3 minutes\. Cancelling now is free/.test(await rp.textContent('#bound')), 'searching: what is happening, how long it can take, and that cancelling is free');
  await rp.waitForSelector('#splash', { state: 'detached' }); await shot(rp, 'f3-search');

  // ---- drivers: two short steps
  const dp = await open('/driver');
  await dp.waitForSelector('#ph', { timeout: 20000 }); await dp.waitForSelector('#splash', { state: 'detached' });
  await dp.fill('#ph', '0752 11'); await leave(dp, 'ph'); ok(/too short/.test(await note(dp, 'ph')), 'the sign-in number is checked in place');
  const sent = dp.waitForResponse((r) => r.url().includes('/auth/otp/send')); await dp.fill('#ph', '075' + rnd()); await dp.click('#f [type=submit]');
  const ch = await dp.waitForSelector('[data-ch="sms"]', { timeout: 4000 }).catch(() => null); if (ch) await ch.click();
  const code = (await (await sent).json()).demoCode; await dp.waitForSelector('#otp'); await dp.fill('#otp', code);
  await dp.waitForSelector('#nm'); ok(!(await dp.isVisible('#pl')) && /Profile/.test(await dp.textContent('.ap-steps [aria-current]')), 'driver sign-up starts with a short first step');
  await dp.click('#f [type=submit]'); ok(/full name/.test(await note(dp, 'nm')) && !(await dp.isVisible('#pl')), 'it waits until the first step is complete');
  await shot(dp, 'f4-driver-1');
  await dp.fill('#nm', 'Form Tester'); await dp.click('#face'); await dp.click('.cam-shot:not([disabled])'); await dp.click('[data-use]'); await dp.waitForSelector('#face img'); await dp.click('#f [type=submit]'); await dp.waitForSelector('#pl'); await dp.check('[value=car]');
  ok(/Vehicle/.test(await dp.textContent('.ap-steps [aria-current]')) && !(await dp.isVisible('#mm')) && /Payout number/.test(await dp.textContent('#payTo')), 'then the vehicle; the payout number is shown, not asked for');
  await dp.click('#mk'); await dp.click('[data-go=Toyota]'); await dp.click('[data-v="Toyota Premio"]'); await dp.waitForSelector('.overlay', { state: 'detached' });
  await dp.click('#co'); await dp.click('[data-v=Blue]'); await dp.waitForSelector('.overlay', { state: 'detached' });
  ok(/^Toyota Premio$/.test((await dp.innerText('#mk')).trim()) && (await dp.innerText('#co')).trim() === 'Blue', 'make, model and colour are chosen from lists');
  await dp.fill('#pl', 'uba777z'); await leave(dp, 'pl'); ok(await dp.inputValue('#pl') === 'UBA 777Z', 'the plate is tidied'); await shot(dp, 'f5-driver-2');
  await dp.click('#mmToggle'); ok(await dp.isVisible('#mm'), '“Change” opens the payout number');

  ok(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
