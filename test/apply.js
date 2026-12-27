// Applying to drive, from the phone number to approval: three steps, every photo needed, details can be corrected
// until the team approves, and nobody is approved with a photo missing. Own server, a pretend camera.
const { chromium } = require('playwright-core');
const fs = require('fs'), os = require('os'), path = require('path');
const PORT = 3473, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let n0 = Date.now() % 1e7; const num = () => String(++n0 % 1e7).padStart(7, '0');
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), img = 'data:image/png;base64,' + PNG.toString('base64');
const texts = [], log = console.log; console.log = (...a) => { const t = String(a[0]); if (t.startsWith('[sms demo]')) texts.push(t); log(...a); };   // what drivers are texted
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-apply-')), root = path.join(__dirname, '..');
  Object.assign(process.env, { PORT: String(PORT), COMPANY_PHONE: '+256700000401', DATABASE_URL: '', NODE_ENV: '' });
  process.chdir(dir); process.on('exit', () => { process.chdir(root); fs.rmSync(dir, { recursive: true, force: true }); });
  require(path.join(root, 'server.js')); const db = require(path.join(root, 'src/db.js'));
  for (let i = 0; i < 120; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } } await sleep(500);
  const call = async (p, body, token) => { const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() }; };
  const api = async (...a) => { const r = await call(...a); if (r.status >= 400) throw new Error(a[0] + ': ' + r.body.error); return r.body; };
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), driverOf = (id) => db.one('SELECT * FROM drivers WHERE user_id = $1', [id]);

  // ---- the rules, on the server
  const a = await api('/auth/register', { role: 'driver', name: 'Rule Tester', phone: '075' + num(), password: 'secret1', vehicleType: 'boda', plate: 'UFR 101R' });
  const info = await api('/driver/documents', null, a.token), kinds = Object.keys(info.kinds), send = (kind, more) => call('/driver/documents', { kind, image: img, ...more }, a.token);
  ok(kinds.sort().join() === 'license,national_id,photo,vehicle,vehicle_back', 'an application needs the permit, the ID, both ends of the vehicle and a profile photo');
  let r = await call(`/admin/drivers/${a.user.id}/status`, { status: 'approved' }, admin.token);
  ok(r.status === 400 && /Driving permit/.test(r.body.error) && /Profile photo/.test(r.body.error) && (await driverOf(a.user.id)).status === 'pending', 'the team can’t approve it before the photos are in, and is told what is missing');
  ok((await send('license')).status === 400, 'the permit needs its number'); ok(/expired/.test((await send('license', { licenseNo: 'DL1', expiresOn: day(-20) })).body.error), 'an expired permit is refused');
  await send('license', { licenseNo: 'DL-44', expiresOn: day(400) }); ok((await driverOf(a.user.id)).license_no === 'DL-44', 'the number is saved with the photo');
  for (const k of kinds.filter((x) => x !== 'license' && x !== 'vehicle_back')) await send(k);
  r = await call(`/admin/drivers/${a.user.id}/status`, { status: 'approved' }, admin.token); ok(r.status === 400 && /missing: Vehicle back\.$/.test(r.body.error), 'one photo short is still not approved');
  ok((await call('/driver/application', { name: 'Rule Tester', vehicleType: 'car', plate: 'ubb202b', vehicleMake: 'Toyota', vehicleColor: 'White' }, a.token)).status === 200 && (await driverOf(a.user.id)).plate === 'UBB 202B' && !/boda/.test((await driverOf(a.user.id)).services), 'an applicant can correct their vehicle, and the kinds of trip follow it');
  await send('vehicle_back'); ok((await call(`/admin/drivers/${a.user.id}/status`, { status: 'approved' }, admin.token)).status === 200, 'with every photo in, the driver is approved');
  ok((await call('/driver/application', { name: 'Someone Else', vehicleType: 'boda', plate: 'UFX 999X' }, a.token)).status === 409 && (await driverOf(a.user.id)).plate === 'UBB 202B', 'after that the details can’t be changed this way');
  ok((await send('vehicle_back')).status === 400, 'nor the vehicle photos');

  // ---- the answer: texted, with a reason, and a second chance
  const sent = (id) => db.one('SELECT phone FROM users WHERE id = $1', [id]).then((u) => texts.filter((t) => t.includes(u.phone.slice(1)))), set = (id, body) => call(`/admin/drivers/${id}/status`, body, admin.token);
  let got = await sent(a.user.id); ok(got.length === 1 && /you are approved/.test(got[0]), 'the approved driver is texted');
  await set(a.user.id, { status: 'approved' }); await set(a.user.id, { status: 'suspended' }); await set(a.user.id, { status: 'approved' }); ok((await sent(a.user.id)).length === 1, 'once: not on a second tap, nor after a pause');
  const x = await api('/auth/register', { role: 'driver', name: 'Second Chance', phone: '075' + num(), password: 'secret1', vehicleType: 'car', plate: 'UBB202B' }), xs = (kind, more) => call('/driver/documents', { kind, image: img, ...more }, x.token);
  for (const k of kinds) await xs(k, k === 'license' ? { licenseNo: 'DL-9', expiresOn: day(300) } : {});
  ok((await set(x.user.id, { status: 'rejected' })).status === 400, 'an application can’t be turned down without a reason');
  r = await set(x.user.id, { status: 'rejected', note: 'The National ID photo isn’t clear.' }); ok(r.body.texted === true && (await sent(x.user.id)).length === 1 && /to see why/.test((await sent(x.user.id))[0]), 'with one, the driver is texted');
  const mine = (await api('/me', null, x.token)).driver; ok(mine.rejectNote === 'The National ID photo isn’t clear.' && mine.canFix === true, 'and sees the reason');
  ok((await xs('national_id')).status === 200 && (await call('/driver/application/again', {}, x.token)).status === 200 && (await driverOf(x.user.id)).status === 'pending', 'they can replace the photo and send it again');
  await set(a.user.id, { status: 'rejected', note: 'No longer driving' }); ok((await call('/driver/application/again', {}, a.token)).status === 200 && (await driverOf(a.user.id)).status === 'rejected', 'a driver who was already approved once can’t put themselves back'); await set(a.user.id, { status: 'approved' });
  const row = (await api('/admin/drivers', null, admin.token)).find((d) => d.id === x.user.id); ok(row.samePlate && row.samePlate[0].name === 'Rule Tester', 'the team sees that another driver has the same plate, however it was typed');
  r = await set(x.user.id, { status: 'approved' }); ok(r.status === 409 && r.body.code === 'SAME_PLATE' && (await driverOf(x.user.id)).status === 'pending', 'and is asked before approving'); ok((await set(x.user.id, { status: 'approved', samePlateOk: true })).status === 200, 'two people can share one vehicle');
  ok((await call('/auth/register', { role: 'driver', name: 'Half Plate', phone: '075' + num(), password: 'secret1', vehicleType: 'boda', plate: 'UFA 12' })).status === 400, 'half a plate is refused');
  ok((await api('/config')).supportPhone === '+256 700 000 401', 'with no support line set, the company number is shown');

  // ---- the screens
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }), errors = [];
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['camera'] }), p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'install_dismissed', 'install_dismissed_driver']) localStorage.setItem('flytte_' + k, '1'); });
  const shot = async (n) => { if (!process.env.SHOTS) return; await sleep(600); await p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
    await p.evaluate(() => { document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/css/dark.css', id: 'dk' })); document.documentElement.classList.add('theme-dark'); }); await sleep(400); await p.screenshot({ path: `${process.env.SHOTS}/${n}-dark.png` }); await p.evaluate(() => { document.getElementById('dk').remove(); document.documentElement.classList.remove('theme-dark'); }); };
  const text = (s) => p.innerText(s), snap = async (sel, n) => { await p.click(sel); await p.waitForSelector('.cam-shot:not([disabled])'); if (n) ok(!(await p.isVisible('[data-use]')), 'the camera only offers “Use photo” after one is taken'); if (n) await shot(n); await p.click('.cam-shot'); await p.click('[data-use]'); await p.waitForSelector('.cam', { state: 'detached' }); };
  const phone = '075' + num(), signIn = async () => {
    await p.goto(BASE + '/driver'); await p.waitForSelector('#ph'); await p.waitForSelector('#splash', { state: 'detached' }); await shot('0-first');
    const got = p.waitForResponse((x) => x.url().includes('/auth/otp/send')); await p.fill('#ph', phone); await p.click('#f [type=submit]');
    const ch = await p.waitForSelector('[data-ch="sms"]', { timeout: 3000 }).catch(() => null); if (ch) await ch.click();
    const code = (await (await got).json()).demoCode; await p.waitForSelector('#otp'); await p.fill('#otp', code);
  };
  await signIn(); await p.waitForSelector('#face'); await shot('1-you');
  ok(/Profile/.test(await text('.ap-steps [aria-current]')) && (await p.$$('.ap-steps li')).length === 3, 'sign-up shows three steps, and which one you are on');
  await p.fill('#nm', 'Sarah Nakato'); await p.click('#f [type=submit]'); const noPhoto = await text('#face-note');
  await p.click('#face'); await p.setInputFiles('.cam input[type=file]', { name: 'me.png', mimeType: 'image/png', buffer: PNG }); await p.waitForSelector('.cam-round:not([hidden])'); ok(!(await p.isVisible('[data-up]')) && await p.isVisible('[data-use]'), 'a photo already on the phone can be used instead, and is shown first'); await p.click('[data-retake]'); await p.waitForSelector('[data-up]'); await p.click('[data-x]'); await p.waitForSelector('.cam', { state: 'detached' });
  ok(/Add a profile photo/.test(noPhoto) && !(await p.$('#pl')), 'step 1 doesn’t go on without a photo');
  await snap('#face', '1-camera'); ok(await p.$('#face img') && await p.inputValue('#nm') === 'Sarah Nakato', 'the photo shows, and what was typed is still there'); await shot('1-done');
  await p.click('#f [type=submit]'); await p.waitForSelector('#pl'); await shot('2-vehicle');
  await p.click('#f [type=submit]'); ok(/number plate/.test(await text('#pl-note')) && /make/.test(await text('#mk-note')) && /colour/.test(await text('#co-note')), 'the plate, make and colour are all needed');
  const gone = () => p.waitForSelector('.overlay', { state: 'detached' }), made = () => p.$eval('#mk', (e) => e.value);
  await p.check('[name=vehicleType][value=car]'); await p.click('#mk'); const cars = await text('.pk-list'); await shot('2-makes');
  await p.click('[data-go=Toyota]'); await sleep(300); ok(/Toyota/.test(cars) && !/Bajaj/.test(cars) && /Premio/.test(await text('.pk-list')) && await text('.pk h2') === 'Toyota', 'a car driver picks from car makes, then that make’s models'); await shot('2-models');
  await p.click('[data-pk]'); await p.fill('.pk input', 'forest'); ok((await p.$$('.pk-row[data-v]')).length === 2, 'searching finds a model whatever the make'); await p.click('[data-v="Subaru Forester"]'); await gone();
  ok(await made() === 'Subaru Forester', 'one tap fills it in');
  await p.click('#mk'); await p.click('[data-go=Toyota]'); await p.fill('.pk input', 'Starlet'); await p.click('[data-v="Toyota Starlet"]'); await gone(); ok(await made() === 'Toyota Starlet', 'a model that isn’t listed can be typed');
  await p.click('#mk'); await p.fill('.pk input', 'forester'); await p.click('[data-v="Subaru Forester"]'); await gone(); await p.check('[name=vehicleType][value=boda]'); ok(!(await made()), 'a car’s model doesn’t stay on a boda');
  await p.click('#mk'); await p.click('[data-go=Bajaj]'); await p.click('[data-v="Bajaj Boxer 100"]'); await gone(); await p.click('#co'); await shot('2-colours'); await p.click('[data-v=Red]'); await gone();
  // Typing the plate with the keyboard up: Continue is under the form, never on top of the box.
  const cdp = await c.newCDPSession(p); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }); await p.setViewportSize({ width: 390, height: 470 });
  await p.click('#pl'); await sleep(300); await shot('2-typing'); const over = await p.evaluate(() => { const r = document.querySelector('#pl').getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { hit: e && e.id, foot: getComputedStyle(document.querySelector('.onb-foot')).position }; });
  ok(over.hit === 'pl' && over.foot === 'static', 'while typing the plate, Continue never covers the box'); await p.setViewportSize({ width: 390, height: 844 }); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }); await p.fill('#pl', 'ufa123x');
  await p.click('[data-back]'); await p.waitForSelector('#face img'); await p.click('#f [type=submit]'); await p.waitForSelector('#pl'); ok(await made() === 'Bajaj Boxer 100', 'going back a step and forward again keeps everything'); await shot('2-done');
  await p.click('#f [type=submit]'); await p.waitForSelector('[data-doc]'); await shot('3-documents');
  const u = await db.one("SELECT id FROM users WHERE name = 'Sarah Nakato'"), have = async () => (await db.query("SELECT kind FROM driver_docs WHERE user_id = $1 UNION SELECT kind FROM driver_changes WHERE driver_id = $1", [u.id])).rows.map((x) => x.kind).sort().join();
  ok(await have() === 'photo' && /1 of 5 uploaded/.test(await text('.lead')), 'the account is made, with the photo from step 1 already in');
  await p.click('#go'); ok(/Upload the missing/.test(await text('#err')) && (await p.$$('.doc.need')).length === 4, 'it can’t be sent yet: the four left are marked'); await shot('3-missing');
  await p.click('[data-doc=license]'); await p.waitForSelector('#pf'); await p.click('.modal [type=submit]'); ok(/Add a photo of/.test(await text('#pf .error')) && /permit number/.test(await text('#lc-note')) && /expiry/.test(await text('#ex-note')), 'the permit asks for a photo, the number and the date');
  await p.setInputFiles('#src-lib', { name: 'permit.png', mimeType: 'image/png', buffer: PNG }); await p.waitForSelector('#view img'); await p.fill('#lc', 'DL-778899'); await p.fill('#ex', day(-30)); await p.click('.modal [type=submit]'); ok(/expired/.test(await text('#ex-note')), 'an expired permit is caught before it is sent');
  await p.fill('#ex', day(500)); await shot('3-permit'); await p.click('.modal [type=submit]'); await p.waitForSelector('[data-doc=license].done'); await p.waitForSelector('.overlay', { state: 'detached' });
  await p.click('[data-doc=national_id]'); await p.waitForSelector('#pf'); await p.setInputFiles('#src-cam', { name: 'id.png', mimeType: 'image/png', buffer: PNG }); await p.waitForSelector('#view img'); await p.click('.modal [type=submit]'); await p.waitForSelector('[data-doc=national_id].done'); await p.waitForSelector('.overlay', { state: 'detached' });
  await p.click('[data-doc=vehicle]'); await p.setInputFiles('.cam input[type=file]', { name: 'front.png', mimeType: 'image/png', buffer: PNG }); await p.click('[data-use]'); await p.waitForSelector('.cam', { state: 'detached' }); await p.waitForSelector('[data-doc=vehicle].done'); await shot('3-half');
  // The phone dies here: the application opens where it was.
  await p.reload(); await p.waitForSelector('[data-doc]'); ok(/4 of 5 uploaded/.test(await text('.lead')) && (await p.$$('.doc.done')).length === 3, 'closed halfway, it opens again with only what is left to add');
  await snap('[data-doc=vehicle_back]'); await p.waitForSelector('[data-doc=vehicle_back].done'); await shot('3-all');
  await p.click('#go'); await p.waitForSelector('#check'); await p.waitForSelector('.ap-sent'); await shot('4-sent'); ok(/Application submitted/.test(await text('h1')) && (await p.$$('.ap-steps .done')).length === 3, 'then it says the team is checking');
  // A wrong plate, corrected while waiting.
  await p.click('#docs'); await p.waitForSelector('[data-go="2"]'); await p.click('[data-go="2"]'); await p.waitForSelector('#pl'); ok(await p.inputValue('#pl') === 'UFA 123X', 'an earlier step can be opened again from the top');
  await p.fill('#pl', 'UFA 124X'); await p.click('#f [type=submit]'); await p.waitForSelector('[data-doc]'); const d = await driverOf(u.id);
  ok(d.plate === 'UFA 124X' && d.license_no === 'DL-778899' && d.vehicle_make === 'Bajaj Boxer 100' && d.momo_number === (await db.one('SELECT phone FROM users WHERE id = $1', [u.id])).phone, 'and corrected, with everything else as it was');
  await p.click('#go'); await p.waitForSelector('#check'); ok(await p.isVisible('a[href^="tel:"]'), 'there is a number to call while waiting');
  // Turned down by the team, in the staff console, with a reason; fixed and sent again from the phone.
  const ac = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' }), ad = await ac.newPage(); ad.setDefaultTimeout(15000); ad.on('pageerror', (e) => errors.push(e.message));
  const adShot = async (n) => { if (process.env.SHOTS) { await sleep(500); await ad.screenshot({ path: `${process.env.SHOTS}/${n}.png` }); } };
  await db.query("UPDATE drivers SET plate = 'UFA 124X' WHERE user_id = $1", [a.user.id]);   // someone else on the same boda
  await ad.addInitScript((s) => localStorage.setItem('flytte_admin', s), JSON.stringify(admin)); await ad.goto(BASE + '/admin#drivers');
  if (!(await ad.waitForSelector(`[data-docs="${u.id}"]`, { timeout: 4000 }).catch(() => null))) { await ad.click('text=Drivers >> nth=0'); await ad.waitForSelector(`[data-docs="${u.id}"]`); }
  await adShot('5-list'); await ad.click(`[data-docs="${u.id}"]`); await ad.waitForSelector('#acts'); ok(/Rule Tester/.test(await ad.innerText('.review-note')), 'the check page says who else has the plate');
  await adShot('5-check'); await ad.click('[data-st=rejected]'); await ad.click('#why [type=submit]'); ok(/reason/.test(await ad.innerText('#why .error')), 'the team has to say why'); await ad.click('#why [data-pick] >> nth=1'); ok(!(await ad.innerText('#why .error')) && !(await ad.isVisible('[data-st]')), 'one Reject button at a time'); await adShot('5-why'); await ad.click('#why [type=submit]'); await ad.waitForSelector('#why', { state: 'detached' });
  await p.reload(); await p.waitForSelector('.ap-why'); ok(/National ID photo/.test(await text('.ap-why')) && /Send again/.test(await text('#go')), 'the driver opens the app to the reason, with everything still there'); await shot('5-fix');
  await p.click('[data-doc=national_id]'); await p.waitForSelector('#pf'); await p.setInputFiles('#src-lib', { name: 'id2.png', mimeType: 'image/png', buffer: PNG }); await p.waitForSelector('#view img'); await p.click('.modal [type=submit]'); await p.waitForSelector('.overlay', { state: 'detached' });
  await p.click('#go'); await p.waitForSelector('.ap-sent'); ok((await driverOf(u.id)).status === 'pending', 'and sends it again');
  await ad.reload(); if (!(await ad.waitForSelector(`[data-docs="${u.id}"]`, { timeout: 4000 }).catch(() => null))) await ad.click('text=Drivers >> nth=0'); await ad.click(`[data-docs="${u.id}"]`); await ad.waitForSelector('#acts'); ok(/sent again/.test(await ad.innerText('.modal, .sheet, .overlay')), 'the team sees it was turned down before'); await adShot('5-again');
  ad.once('dialog', (d) => d.accept()); await ad.click('[data-st=approved]'); await ad.waitForSelector('#acts', { state: 'detached' }); ok((await driverOf(u.id)).status === 'approved', 'and approves it, knowing the plate is shared');
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); ok(await p.waitForSelector('#tabs', { timeout: 20000 }).then(() => true, () => false), 'once approved, the driver app opens by itself');
  // The first page as installed on an iPhone: the card reaches the bottom, and typing keeps the button in reach.
  const c2 = await b.newContext({ viewport: { width: 393, height: 805 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' }), q = await c2.newPage(); q.on('pageerror', (e) => errors.push(e.message));
  await q.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  await q.goto(BASE + '/driver'); await q.waitForSelector('#ph'); await q.waitForSelector('#splash', { state: 'detached' }); await sleep(1500);
  const at = (s) => q.$eval(s, (e) => e.getBoundingClientRect().bottom);
  ok(Math.abs(await at('.auth-card') - 805) <= 1 && await at('.legal') < 805 && await at('.auth-hero') > 450, 'installed, the first page fills the screen: tall photo, form at the bottom');
  await q.tap('#ph'); await sleep(300); ok(await at('.btn-lg') < 440, 'while typing, Continue stays above the keyboard');
  await q.fill('#ph', '075' + num()); await q.tap('.btn-lg'); ok(await q.waitForSelector('[data-ch], #otp', { timeout: 8000 }).then(() => true, () => false), 'and one tap on it is enough');
  ok(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await b.close(); console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
