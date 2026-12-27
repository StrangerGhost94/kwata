// Interruptions: what happens when a call, the Mobile Money prompt, another app, the lock screen,
// a dead battery or the phone closing Flytte gets in the way. Runs the real pages in Chrome.
// BASE=http://localhost:3000
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://localhost:3000';
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return require('fs').statSync(p).isFile() || require('fs').statSync(p).isDirectory(); } catch { return false; } });
const rnd = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };

// Pretend the phone hid Flytte (call, other app, lock screen) and then brought it back.
const hide = (p) => p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
const show = (p) => p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });

// Type the number, choose SMS, and return the test code the server sends back.
async function askCode(p, phone) {
  const got = p.waitForResponse((r) => r.url().includes('/api/auth/otp/send'));
  await p.fill('#ph', phone); await p.click('#f [type=submit]');
  const ch = await p.waitForSelector('[data-ch="sms"]', { timeout: 5000 }).catch(() => null);
  if (ch) await ch.click();
  const body = await (await got).json();
  await p.waitForSelector('#otp', { timeout: 10000 });
  return body.demoCode;
}

(async () => {
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const errors = [];
  const fresh = async (path, init, arg) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['camera'] });
    const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(() => { localStorage.setItem('flytte_onboarded', '1'); localStorage.setItem('flytte_loc_asked', '1'); });
    if (init) await p.addInitScript(init, arg);
    await p.goto(BASE + path);
    return { c, p };
  };

  // ---- 1. Leaving to copy the code: the page is closed meanwhile, reopening goes back to the code
  {
    const { c, p } = await fresh('/rider');
    await p.waitForSelector('#ph', { timeout: 20000 });
    const phone = '078' + rnd().slice(1);
    const code = await askCode(p, phone);
    ok(!!code, 'a sign-in code is sent');
    await p.reload();
    await p.waitForSelector('#otp, #ph', { timeout: 20000 });
    ok(!!(await p.$('#otp')), 'reopening Flytte goes straight back to "Enter your code"');
    ok((await p.textContent('.phone-chip')).replace(/\D/g, '').endsWith(phone.slice(1)), 'it shows the same number');
    await p.fill('#otp', code);
    await p.waitForSelector('#nm, #whereBtn', { timeout: 15000 });
    ok(!!(await p.$('#nm, #whereBtn')), 'the code from before still works');
    ok(!(await p.evaluate(() => localStorage.getItem('flytte_code_rider'))), 'the saved step is cleared once the code is used');
    await c.close();
  }

  // ---- 2. Old code step is not brought back after the code has run out
  {
    const { c, p } = await fresh('/rider', () => localStorage.setItem('flytte_code_rider', JSON.stringify({ phone: '0781234567', e164: '+256781234567', channel: 'sms', resendAt: 0, at: Date.now() - 6 * 60e3 })));
    await p.waitForSelector('#ph, #otp', { timeout: 20000 });
    ok(!!(await p.$('#ph')) && !(await p.$('#otp')), 'a code step older than 5 minutes opens on the number screen instead');
    await c.close();
  }

  // ---- 3. Battery dies while a driver fills in the sign-up form
  {
    const { c, p } = await fresh('/driver');
    await p.waitForSelector('#ph', { timeout: 20000 });
    const phone = '078' + rnd().slice(1);
    await p.fill('#otp', await askCode(p, phone));
    await p.waitForSelector('#nm', { timeout: 15000 });
    await p.fill('#nm', 'Interrupt Driver'); await p.check('[name=woman]');
    await p.click('#face'); await p.click('.cam-shot:not([disabled])'); await p.click('[data-use]'); await p.waitForSelector('#face img');
    await p.click('#f [type=submit]');                  // the vehicle
    await p.check('[value=car]'); await p.fill('#pl', 'UBA 777Z');
    await p.click('#co'); await p.fill('.pk input', 'Pearl'); await p.click('[data-v=Pearl]'); await p.waitForSelector('.overlay', { state: 'detached' });   // a colour that isn't on the list
    await p.reload();                                   // the phone died / iOS closed the app
    await p.waitForSelector('#ph', { timeout: 20000 });
    await sleep(31000);                                 // a new code is allowed after 30 seconds
    await p.fill('#otp', await askCode(p, phone));
    await p.waitForSelector('#pl', { timeout: 15000 });
    ok(await p.inputValue('#pl') === 'UBA 777Z' && (await p.innerText('#co')).trim() === 'Pearl', 'the driver form comes back as they left it');
    const car = await p.isChecked('[value=car]'); await p.click('[data-back]'); ok(car && await p.isChecked('[name=woman]') && await p.$('#face img'), 'choices and the photo come back too');
    ok(!/"password"|secret/i.test(await p.evaluate(() => localStorage.getItem('flytte_driver_form'))), 'the saved form never holds a password');
    await c.close();
  }

  // Signed-in rider for the rest.
  const reg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Interrupt Rider', phone: '077' + rnd().slice(1), password: 'secret12' }) })).json();
  const { c: rc, p } = await fresh('/rider', (s) => { localStorage.setItem('flytte_rider', s); localStorage.setItem('flytte_opened', String(Date.now())); }, JSON.stringify(reg));
  await p.waitForSelector('#whereBtn', { timeout: 20000 });

  // ---- 4. A call (or the Mobile Money PIN screen) covers Flytte mid-payment
  {
    let calls = 0, paid = false;
    await p.route('**/api/payments/tx-int-1/status', (r) => { calls++; r.fulfill({ contentType: 'application/json', body: JSON.stringify({ status: paid ? 'successful' : 'pending' }) }); });
    const result = p.evaluate(() => K.awaitPayment({ pending: true, tx_ref: 'tx-int-1', phone: '+256772000000', amount: 5000 }));
    await p.waitForSelector('.momo-wait'); await hide(p); await sleep(300);
    paid = true; const before = calls;
    await show(p); await sleep(400);
    ok(calls > before, 'coming back from the call checks the payment at once (no waiting)');
    ok(await result === 'success', 'the payment shows as paid straight away');
    await p.unroute('**/api/payments/tx-int-1/status');
  }

  // ---- 5. Switching apps cuts a photo upload: it is sent again once Flytte is back
  {
    let n = 0;
    await p.route('**/api/test-upload', (r) => { n++; if (n === 1) r.abort('connectionreset'); else r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); });
    await hide(p);
    const up = p.evaluate(() => K.upload('/test-upload', { image: 'x' }).then((x) => x.ok, (e) => 'error: ' + e.message));
    await sleep(500); ok(n === 1, 'the upload waits while Flytte is in the background');
    await show(p);
    ok(await up === true && n === 2, 'the upload is sent again by itself and goes through');
    await p.unroute('**/api/test-upload');
    const notNet = await p.evaluate(() => K.upload('/wallet/pin', { pin: '12' }).then(() => 'sent', (e) => e.message));
    ok(notNet !== 'sent', 'a refused upload is not repeated (only lost connections are)');
  }

  // ---- 6. Control Center or a call interrupts the slide-to-confirm swipe
  {
    const r = await p.evaluate(async () => {
      const el = document.createElement('div'); el.style.cssText = 'position:fixed;left:20px;top:300px;width:340px;z-index:9999';
      document.body.appendChild(el); let fired = 0;
      K.slider(el, { label: 'Slide to start', onDone: () => fired++ });
      const k = el.querySelector('.knob'), box = k.getBoundingClientRect();
      const ev = (t, x) => k.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 7, clientX: x, isPrimary: true }));
      ev('pointerdown', box.left + 5); ev('pointermove', box.left + 200);
      const mid = k.style.transform;
      ev('pointercancel', box.left + 200);
      await new Promise((res) => setTimeout(res, 50));
      const after = k.style.transform; el.remove();
      return { mid, after, fired };
    });
    ok(r.mid !== 'translateX(0px)' && r.after === 'translateX(0px)' && r.fired === 0, 'an interrupted swipe snaps back instead of sticking halfway');
  }

  // ---- 7. A call or an alarm stops the camera: it starts again when Flytte is back
  {
    const shot = p.evaluate(() => K.camera({ guide: 'plate', title: 'Number plate' }));
    await p.waitForSelector('.cam [data-shot]:not([disabled])', { timeout: 15000 });
    await hide(p);
    await p.evaluate(() => document.querySelector('.cam video').srcObject.getTracks().forEach((t) => t.stop()));
    await show(p);
    await p.waitForFunction(() => { const v = document.querySelector('.cam video'); return v && v.srcObject && v.srcObject.getVideoTracks().some((t) => t.readyState === 'live'); }, null, { timeout: 10000 }).catch(() => {});
    ok(await p.evaluate(() => document.querySelector('.cam video').srcObject.getVideoTracks().some((t) => t.readyState === 'live')), 'the camera starts again by itself after the interruption');
    await p.click('.cam [data-x]'); await shot;
  }

  // ---- 8. The screen locks during a trip: the trip is caught up the moment it is unlocked
  {
    let asked = 0;
    await p.route('**/api/trips/active', (r) => { asked++; r.continue(); });
    await hide(p);
    await p.evaluate(() => { const real = Date.now; Date.now = () => real() + 60e3; });
    await show(p); await sleep(400);
    ok(asked >= 1, 'unlocking the phone asks for the latest trip at once');
    await p.unroute('**/api/trips/active');
  }
  await rc.close();

  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await b.close();
  if (fails) { console.log(`\n${fails} interruption check(s) failed`); process.exit(1); }
  console.log('\nall interruption checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
