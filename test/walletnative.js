// The wallet in the store apps: Face ID / fingerprint through the phone's own secure storage
// (public/js/native.js), never a passkey. Runs the real pages in Chrome with a stand-in for the
// Capacitor shell and its NativeBiometric plugin. BASE=http://localhost:3000
const { chromium } = require('playwright-core');
const BASE = process.env.BASE || 'http://localhost:3000';
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return require('fs').statSync(p).isFile(); } catch { return false; } });
const rnd = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(path, body, token) {
  const r = await fetch(BASE + '/api' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}
let failed = 0;
const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
const tap = async (page, pin) => { for (const d of pin) { await page.click(`.unlock .keypad [data-k="${d}"]`); await sleep(40); } };

// A pretend iPhone app. `bio` false = an app build without the biometric plugin.
// window.__bio.next decides what the next Face ID check does: 'ok', 'cancel' (code 16) or 'changed' (code 21).
function shell({ bio }) {
  window.__bio = { next: 'ok', prompts: 0, keychain: {} };
  const Bio = {
    isAvailable: async () => ({ isAvailable: true, biometryType: 2 }),
    setCredentials: async (o) => { window.__bio.keychain[o.server] = { username: o.username, password: o.password, accessControl: o.accessControl }; },
    isCredentialsSaved: async (o) => ({ isSaved: !!window.__bio.keychain[o.server] }),
    getSecureCredentials: async (o) => {
      window.__bio.prompts++;
      await new Promise((r) => setTimeout(r, 150));
      const what = window.__bio.next; window.__bio.next = 'ok';
      if (what === 'cancel') throw Object.assign(new Error('User canceled'), { code: '16' });
      if (what === 'changed') { delete window.__bio.keychain[o.server]; throw Object.assign(new Error('No credentials'), { code: '21' }); }
      return window.__bio.keychain[o.server];
    },
  };
  const plugins = { NativeBiometric: bio ? Bio : undefined, Haptics: { impact: async () => {}, notification: async () => {} } };
  window.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => 'ios',
    isPluginAvailable: (n) => !!plugins[n], Plugins: plugins, registerPlugin: (n) => plugins[n],
  };
  // A passkey prompt here would be the bug: count any.
  window.__passkeys = 0;
  const cred = navigator.credentials;
  if (cred) { cred.get = async () => { window.__passkeys++; throw new DOMException('no', 'NotAllowedError'); }; cred.create = async () => { window.__passkeys++; throw new DOMException('no', 'NotAllowedError'); }; }
}

(async () => {
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const errs = [];
  async function open(user, opts) {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, geolocation: { latitude: 0.3136, longitude: 32.5811 }, permissions: ['geolocation'] });
    const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message));
    await p.addInitScript(shell, opts);
    await p.addInitScript((s) => { localStorage.setItem('flytte_rider', s); localStorage.setItem('flytte_opened', String(Date.now())); localStorage.setItem('flytte_onboarded', '1'); localStorage.setItem('flytte_loc_asked', '1'); }, JSON.stringify(user));
    await p.goto(BASE + '/rider'); await p.waitForSelector('#whereBtn', { timeout: 20000 }); await p.waitForTimeout(800);
    return p;
  }

  const rider = (await call('/auth/register', { name: 'App Wallet', phone: '077' + rnd().slice(1), password: 'secret12' })).body;
  const p = await open(rider, { bio: true });
  ok(await p.evaluate(() => K.native === true && K.walletLock.bioName() === 'Face ID'), 'inside the app the wallet speaks of Face ID');

  // First payment: create the PIN, then turn on Face ID when offered.
  let pay = p.evaluate(() => K.walletLock.unlock({ amount: 3000 }));
  await p.waitForSelector('.unlock .keypad', { timeout: 8000 });
  await tap(p, '5309');
  await p.waitForFunction(() => /Enter it again/.test(document.querySelector('.unlock h2').textContent), null, { timeout: 5000 }); await sleep(250);
  await tap(p, '5309');
  await p.waitForSelector('.unlock [data-yes]:not([disabled])', { timeout: 8000 });
  ok(/Pay with Face ID next time/.test(await p.textContent('.unlock')), 'after creating the PIN, the app offers Face ID');
  await p.click('.unlock [data-yes]');
  let pass = await pay;
  ok(typeof pass === 'string' && pass.length > 20, 'turning it on still pays in the same step');
  const kc = await p.evaluate(() => Object.values(window.__bio.keychain)[0]);
  ok(kc && kc.accessControl === 1, 'the secret is saved for today’s faces only (a face added later can’t open the wallet)');
  ok((await call('/wallet/lock', null, rider.token)).body.devices.length === 1, 'the server knows this phone');

  // Next payment: Face ID starts by itself, no tap.
  pay = p.evaluate(() => K.walletLock.unlock({ amount: 3000 }));
  pass = await Promise.race([pay, sleep(6000).then(() => null)]);
  ok(typeof pass === 'string' && pass.length > 20, 'the next payment opens Face ID by itself and pays with a look, no tap');
  ok(await p.evaluate(() => window.__bio.prompts) === 1, 'Face ID was asked exactly once');
  const t = await call('/trips', { service: 'boda', paymentMethod: 'wallet', walletPass: pass, pickup: { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, drop: { lat: 0.3326, lng: 32.5686, address: 'Wandegeya' }, distanceKm: 3.2, durationMin: 9 }, rider.token);
  ok(t.status === 200 || (t.body && /balance|enough|top up/i.test(t.body.error || '')), 'the pass is accepted for a wallet trip');
  if (t.status === 200) await call(`/trips/${t.body.id}/cancel`, {}, rider.token);

  // Cancel Face ID: the PIN pad is right there, no alarm, and the face key tries again.
  await p.waitForFunction(() => !document.querySelector('.unlock'), null, { timeout: 3000 }).catch(() => {});
  await p.evaluate(() => { window.__bio.next = 'cancel'; });
  pay = p.evaluate(() => K.walletLock.unlock({ amount: 3000 }));
  await p.waitForFunction(() => window.__bio.prompts === 2, null, { timeout: 5000 });
  await p.waitForSelector('.unlock [data-bio]', { timeout: 5000 }); await sleep(400);
  const errText = await p.$eval('.unlock .error', (e) => ({ text: e.textContent, soft: e.classList.contains('soft') }));
  ok(!errText.text || errText.soft, 'cancelling Face ID shows no red error');
  await p.click('.unlock [data-bio]');
  pass = await Promise.race([pay, sleep(5000).then(() => null)]);
  ok(typeof pass === 'string', 'tapping the face key tries again and pays');

  // Faces changed on the phone: falls back to the PIN and stops offering Face ID until set up again.
  await p.waitForFunction(() => !document.querySelector('.unlock'), null, { timeout: 3000 }).catch(() => {});
  await p.evaluate(() => { window.__bio.next = 'changed'; });
  pay = p.evaluate(() => K.walletLock.unlock({ amount: 3000 }));
  await p.waitForFunction(() => /changed on this phone/.test((document.querySelector('.unlock .error') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
  ok(/changed on this phone/.test(await p.textContent('.unlock .error')) && !(await p.$('.unlock [data-bio]')), 'if the faces changed, it says so and the PIN takes over');
  await tap(p, '5309');
  pass = await Promise.race([pay, sleep(5000).then(() => null)]);
  ok(typeof pass === 'string', 'and the PIN pays');
  ok(await p.evaluate(() => window.__passkeys) === 0, 'not a single passkey prompt inside the app');

  // An app build without the plugin: only the PIN, never a passkey.
  const rider2 = (await call('/auth/register', { name: 'Old App', phone: '077' + rnd().slice(1), password: 'secret12' })).body;
  await call('/wallet/pin', { pin: '5309' }, rider2.token);
  const p2 = await open(rider2, { bio: false });
  pay = p2.evaluate(() => K.walletLock.unlock({ amount: 3000 }));
  await p2.waitForSelector('.unlock .keypad', { timeout: 8000 }); await sleep(600);
  ok(!(await p2.$('.unlock [data-bio]')) && await p2.evaluate(() => window.__passkeys) === 0, 'an app without Face ID support shows only the PIN pad, never a passkey');
  await tap(p2, '5309');
  ok(typeof (await pay) === 'string', 'and the PIN pays');

  // Typing on a computer keyboard works too (accessibility, desktop).
  pay = p2.evaluate(() => K.walletLock.unlock({ amount: 3000 }));
  await p2.waitForFunction(() => !document.querySelector('.unlock') || document.querySelector('.unlock .keypad'), null, { timeout: 8000 });
  await p2.waitForSelector('.unlock .keypad', { timeout: 8000 }); await sleep(300);
  await p2.keyboard.type('5309');
  ok(typeof (await Promise.race([pay, sleep(5000).then(() => null)])) === 'string', 'the PIN can also be typed on a keyboard');

  ok(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  await b.close();
  console.log(failed ? `${failed} failed` : 'all app wallet checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
