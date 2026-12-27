// Pop-ups the way iPhones show them: Cancel on the left, the title, and what finishes it on the right; questions with their
// answers underneath. Then the driver's Trip history and Documents pages. Own server.
const { chromium } = require('playwright-core'), { io } = require('socket.io-client');
const PORT = 3466, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
async function api(p, body, token) {
  const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j;
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const day = (n) => new Date(Date.now() + 3 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-popups-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' } });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const o of [app.stdout, app.stderr]) o.on('data', (c) => { log += c; });
  for (let i = 0; i < 120 && !/running on/.test(log); i++) await sleep(250);
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  const rider = await api('/auth/register', { name: 'Amina Nakato', phone: '0772000111', password: 'secret1' });
  await api('/admin/drivers', { name: 'Ivan Kato', phone: '0752000111', password: 'secret1', vehicleType: 'boda', plate: 'UFP 749P', licenseNo: 'DL7', vehicleMake: 'Bajaj', vehicleColor: 'Blue' }, admin.token);
  const driver = await api('/auth/login', { phone: '0752000111', password: 'secret1' });
  const s = io(BASE, { auth: { token: driver.token } }); await new Promise((r) => s.on('connect', r));
  s.emit('driver:location', { lat: 0.3175, lng: 32.585 }); await sleep(200); await s.emitWithAck('driver:online', true); s.on('trip:offer', (o) => s.emit('trip:respond', { tripId: o.id, accept: true }));
  await api('/trips', { service: 'boda', paymentMethod: 'cash', pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3366, lng: 32.5877, address: 'Garden City, Kampala' } }, rider.token);
  let t; for (let i = 0; i < 80; i++) { t = await api('/trips/active', null, rider.token); if (t && t.status === 'accepted') break; await sleep(100); }
  await api(`/trips/${t.id}/arrived`, {}, driver.token); await api(`/trips/${t.id}/start`, { pin: t.pin }, driver.token); await api(`/trips/${t.id}/complete`, {}, driver.token); await api(`/trips/${t.id}/rate`, { stars: 5 }, rider.token); await api(`/trips/${t.id}/rate`, { stars: 5 }, driver.token); s.close();
  await api('/driver/documents', { kind: 'license', image: 'data:image/png;base64,' + PNG.toString('base64'), expiresOn: day(9) }, driver.token);

  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const open = async (who, sess, { w = 390, h = 844, lang = 'en' } = {}) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage();
    p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(([a, x, l]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_' + a]) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_' + a, x); localStorage.setItem('flytte_lang', l); }, [who, JSON.stringify(sess), lang]);
    await p.goto(`${BASE}/${who}`); await p.waitForSelector('#splash', { state: 'detached', timeout: 20000 }); await sleep(600); return p;
  };
  const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }) : null);
  const text = (p, q) => p.$$eval(q, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  const gone = (p) => p.waitForSelector('.overlay', { state: 'detached' });
  const bar = (p) => p.$eval('.modal .pk-bar', (x) => { const r = [...x.children].map((e) => e.getBoundingClientRect()), box = x.closest('.modal').getBoundingClientRect(); return { words: [...x.children].map((e) => e.textContent.trim()).join('|'), row: r.every((q) => Math.abs((q.top + q.bottom) / 2 - (r[1].top + r[1].bottom) / 2) < 3), mid: Math.abs((r[1].left + r[1].right) / 2 - (box.left + box.right) / 2) < 14, tall: [r[0], r[2]].every((q) => q.height === 0 || q.height >= 43.5), clash: r[0].right > r[1].left + 1 || r[1].right > r[2].left + 1 }; });
  const good = (x, words) => x.words === words && x.row && x.mid && x.tall && !x.clash;

  // ---- a form
  let p = await open('rider', rider);
  await p.click('[data-tab="account"]'); await p.click('[data-a="rate"]'); await p.waitForSelector('.modal .pk-bar'); await sleep(500);
  ok(good(await bar(p), 'Cancel|Rate Flytte|Send'), 'a form: Cancel on the left, the title in the middle, Send on the right');
  ok(await p.isDisabled('#send') && !(await p.$('.modal .btn-block')), 'Send waits for the stars, and there is no second button below');
  await p.click('[data-n="4"]'); await shot(p, 'rate'); await p.click('#send'); await gone(p); ok(true, 'Send sends it and the pop-up goes');
  await p.click('[data-a="rate"]'); await p.click('.modal [data-close]'); await gone(p); ok(true, 'Cancel closes it');
  await p.evaluate(() => { window.sent = 0; const m = K.modal('<h2>Test</h2><form><label for="q">Name</label><input id="q"><button class="btn" data-top="Save" type="submit">Save it now</button></form>'); m.el.querySelector('form').onsubmit = (e) => { e.preventDefault(); window.sent++; }; });
  await p.focus('#q'); await p.keyboard.press('Enter'); await p.click('.modal [type=submit]');
  ok(await p.evaluate(() => window.sent) === 2, 'the phone’s own “go” key works as well as the button at the top');
  await p.keyboard.press('Escape'); await gone(p);

  // ---- help with a trip: a list, then a form in the same pop-up
  await p.click('[data-tab="activity"]'); await p.click('.tc[data-t]'); await p.waitForSelector('.modal [data-help]'); await sleep(500); await shot(p, 'trip');
  ok(good(await bar(p), '|Garden City|Done'), 'something to read has Done on the right');
  await p.click('.modal [data-help]'); await p.waitForSelector('[data-kind="lost_item"]'); await sleep(400); await p.click('[data-kind="lost_item"]'); await sleep(200);
  ok(good(await bar(p), 'Cancel|I lost an item|Send'), 'choosing a reason makes it the title, with Send at the top');
  await p.fill('#hd', 'Black phone on the seat'); await p.click('[data-send]'); await p.waitForSelector('.help-done');
  ok(/Done$/.test((await bar(p)).words) && (await api(`/trips/${t.id}/help`, null, rider.token)).issues.length === 1, 'the report is sent, and Done closes it'); await shot(p, 'help-sent');
  await p.click('.modal [data-send]'); await gone(p);

  // ---- a question
  const answer = p.evaluate(() => K.ask('New code?', 'Make a new handover code? Send the new one to the school.', 'New code')); await p.waitForSelector('.modal.ask'); await sleep(400);
  ok(!(await p.$('.ask .pk-bar')) && await p.$eval('.ask h2', (e) => getComputedStyle(e).textAlign) === 'center', 'a question is centred, with its answers under it');
  await p.click('.ask [data-close]'); ok(await answer === false, 'Cancel means no');
  await p.click('[data-tab="account"]'); await p.click('[data-a="settings"]'); await p.click('[data-del]'); await p.waitForSelector('.modal.ask [data-go]'); await sleep(400); await shot(p, 'delete');
  ok(await p.$eval('.ask', (m) => m.scrollWidth <= m.clientWidth) && /Keep my account/.test(await text(p, '.ask [data-close]')), 'deleting an account asks first'); await p.click('.ask [data-close]'); await gone(p);
  await p.context().close();

  // ---- the longest words on the smallest phone
  p = await open('rider', rider, { w: 320, h: 568, lang: 'lg' }); await p.click('[data-tab="account"]'); await p.click('[data-a="rate"]'); await p.waitForSelector('.modal .pk-bar'); await sleep(500);
  const small = await bar(p); ok(small.row && !small.clash && small.tall, 'Luganda on a small phone: the words at the top don’t run into each other'); await p.context().close();

  // ---- the driver's trip history: a page, by month, older ones when asked
  p = await open('driver', driver);
  const real = (await api('/trips/history', null, driver.token))[0], at = (n) => new Date(Date.now() - n * 86400e3).toISOString();
  await p.route('**/api/trips/history*', (r) => { const before = +(new URL(r.request().url()).searchParams.get('before') || 1000), n = before === 1000 ? 30 : 5;
    r.fulfill({ json: Array.from({ length: n }, (_, i) => ({ ...real, id: before - 1 - i, ...(before === 1000 && !i ? {} : { createdAt: at(1000 - before + i + 1), completedAt: at(1000 - before + i + 1) }), ...(i === 2 ? { status: 'cancelled' } : {}), ...(before === 1000 && !i ? { id: real.id + 990 } : {}) })) }); });
  await p.click('[data-tab="profile"]'); await p.click('[data-a="trips"]'); await p.waitForSelector('.page [data-i]'); await sleep(500); await shot(p, 'history');
  ok(!(await p.$('.overlay')) && /Trip history/.test(await text(p, '.page.push-in .page-title')) && (await p.$$('.page .act-h')).length >= 2, 'trip history is a page, with the trips under their month');
  ok(/Cancelled/.test(await text(p, '.page .tc.off')) && !/UGX/.test(await text(p, '.page .tc.off')), 'a cancelled trip says so and shows no money');
  await p.click('#older'); await p.waitForFunction(() => document.querySelectorAll('.page [data-i]').length === 35); ok(!(await p.$('#older')), 'older trips load, and the button goes when there are no more');
  await p.unroute('**/api/trips/history*'); await p.click('.page.push-in [data-x]'); await sleep(600); await p.click('[data-a="trips"]'); await p.click('.page [data-i="0"]'); await p.waitForSelector('.modal [data-kind]'); await sleep(400);
  ok(good(await bar(p), '|Trip help|Done'), 'a trip opens its help'); await p.click('.modal [data-close]'); await gone(p); await p.click('.page.push-in [data-x]'); await sleep(600);

  // ---- documents: one list; a row opens to change it
  await p.click('[data-a="docs"]'); await p.waitForSelector('[data-doc]'); await sleep(500); await shot(p, 'docs');
  ok((await p.$$('.page .set-card.list [data-doc]')).length === 6 && /9 days left/.test(await text(p, '[data-doc="license"]')) && /Not uploaded ?Add/.test(await text(p, '[data-doc="national_id"]')), 'documents are one list that says how each one stands');
  await p.click('[data-doc="license"]'); await p.waitForSelector('#dx'); await sleep(400); await shot(p, 'doc');
  ok(await p.isDisabled('#ds'), 'nothing changed yet, so nothing to save');
  await p.fill('#dx', day(400)); await p.click('#ds'); await gone(p); await p.waitForFunction(() => !/left/.test(document.querySelector('[data-doc="license"]').textContent));
  ok((await api('/driver/documents', null, driver.token)).expires.license === day(400), 'a new expiry date is saved on its own');
  await p.click('[data-doc="national_id"]'); await p.waitForSelector('#ds'); await p.setInputFiles('[data-in="lib"]', { name: 'id.png', mimeType: 'image/png', buffer: PNG }); await p.waitForSelector('.ap-paper img'); await p.click('#ds'); await gone(p);
  await p.waitForFunction(() => /Uploaded/.test(document.querySelector('[data-doc="national_id"]').textContent)); ok(!!(await api('/driver/documents', null, driver.token)).uploaded.national_id, 'a photo is seen first, then saved');
  ok(!errors.length, 'no errors on any page' + (errors.length ? ': ' + errors.join('; ') : ''));
  await b.close(); console.log(failed ? `${failed} failed` : 'All passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
