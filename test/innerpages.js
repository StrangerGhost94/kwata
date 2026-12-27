// The rider's inner pages (wallet, rewards, invites, summary, profile, preferences) built from the same rows as
// iPhone Settings: they do their job, save what is chosen, and fit small phones in every language.
// Run: node test/innerpages.js   (SHOTS=/folder saves pictures)
const { chromium } = require('playwright-core'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const PORT = 3474, BASE = `http://localhost:${PORT}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
async function api(p, body, token) {
  const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j;
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-inner-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' } });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const o of [app.stdout, app.stderr]) o.on('data', (c) => { log += c; });
  for (let i = 0; i < 120 && !/running on/.test(log); i++) await sleep(250);
  const rider = await api('/auth/register', { name: 'Moses Okello', phone: '077' + String(Date.now()).slice(-7), password: 'secret1' });
  for (let i = 0; i < 6; i++) await api('/wallet/topup', { amount: 5000 + i * 1000, method: 'momo' }, rider.token);
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const open = async ({ w = 390, h = 844, lang = 'en', theme = 'light', points } = {}) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage();
    p.setDefaultTimeout(12000); p.on('pageerror', (e) => errors.push(e.message));
    if (points) await p.route('**/api/me/growth', async (r) => { const x = await r.fetch(), j = await x.json(); await r.fulfill({ response: x, json: { ...j, points, lifetimePoints: points, tier: { name: 'Silver', next: 'Gold', at: 300 } } }); });
    await p.addInitScript(([s, l, t]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_rider']) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_rider', s); localStorage.setItem('flytte_lang', l); localStorage.setItem('flytte_theme', t); }, [JSON.stringify(rider), lang, theme]);
    await p.goto(BASE + '/rider'); await p.waitForSelector('[data-tab="account"]', { timeout: 20000 }); await p.waitForSelector('#splash', { state: 'detached' }).catch(() => {}); await p.click('[data-tab="account"]'); await p.waitForSelector('.acct-money'); await sleep(900);
    return p;
  };
  const go = async (p, a, wait) => { await p.evaluate((x) => document.querySelector(`.page[data-tabpage] [data-a="${x}"]`).click(), a); await p.waitForSelector('.page.push-in ' + (wait || '.set-card')); await sleep(600); };
  const back = async (p) => { await p.click('.page.push-in [data-x]'); await p.waitForFunction(() => !document.querySelector('.page.push-in, .page.push-out')); await sleep(250); };
  const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }) : null);
  const text = (p, s) => p.$$eval(s, (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  const me = async () => (await api('/me', null, rider.token)).user;

  let p = await open();
  await go(p, 'wallet', '#top'); await shot(p, 'wallet');
  ok(/UGX 45,000/.test(await text(p, '.pg-num')) && (await p.$$('.set-row:has(.row-v.in)')).length === 5, 'the wallet page shows the balance and the five newest movements');
  await p.click('#more'); ok((await p.$$('.set-row:has(.row-v.in)')).length === 6 && !(await p.$('#more')), '“Show all” brings the rest');
  await p.click('#top'); await p.waitForSelector('#amt'); await sleep(500); await shot(p, 'topup');
  await p.fill('#amt', '500'); await p.click('[data-m="card"]'); await sleep(300); ok(!!(await p.$('.modal #amt')) && (await me()).walletBalance === 45000, 'too small an amount is stopped');
  await p.click('[data-amt="10000"]'); await p.click('[data-m="card"]');
  ok(await p.waitForFunction(() => /55,000/.test((document.querySelector('.page.push-in .pg-num') || {}).textContent || ''), null, { timeout: 8000 }).then(() => true, () => false), 'after topping up, the page shows the new balance');
  await sleep(500); await back(p); ok(/55,000/.test(await text(p, '.acct-money')), 'and so does Account');

  await go(p, 'profile', '#nm');
  ok(!(await p.isVisible('#nf button')), 'Save is only offered once the name is changed');
  await p.fill('#nm', 'Moses K Okello'); await p.click('#nf button'); await sleep(500);
  ok((await me()).name === 'Moses K Okello' && !(await p.isVisible('#nf button')), 'the new name is saved'); await shot(p, 'profile'); await back(p);

  await go(p, 'prefs', '#pn'); await p.click('.page.push-in [data-svc="car"]'); await p.click('#wd'); await sleep(500);
  let pr = (await me()).ridePrefs; ok(pr.service === 'car' && pr.womanDriver === true, 'each ride preference is saved as it is tapped');
  await p.fill('#pn', 'Call me at the gate'); await shot(p, 'prefs'); await back(p); await sleep(400);
  pr = (await me()).ridePrefs; ok(pr.note === 'Call me at the gate' && pr.service === 'car', 'a note still being typed is saved when Back is tapped');
  await go(p, 'prefs', '#pn'); ok((await p.inputValue('#pn')) === 'Call me at the gate' && (await p.getAttribute('.page.push-in [data-svc="car"]', 'aria-checked')) === 'true', 'and it is there next time'); await back(p);

  await go(p, 'invite', '#copy'); await shot(p, 'invite'); const code = await text(p, '.inv-code'); await p.click('#copy'); await sleep(200);
  ok(code.length > 3 && (await p.evaluate(() => navigator.clipboard.readText())) === code, 'the invite code copies with one tap'); await back(p);
  await go(p, 'rewards'); await shot(p, 'rewards'); ok(!(await p.$('#redeem')) && (await text(p, '[aria-current="true"] b')) === 'Bronze', 'with too few points there is no dead button, and the level is marked'); await back(p);
  await go(p, 'devices', '.set-row'); ok(!(await p.$('#all')), '“Sign out other devices” is not offered when there are none'); await p.context().close();
  p = await open({ points: 120 }); await go(p, 'rewards', '#redeem'); await shot(p, 'rewards-ready'); ok((await text(p, '[aria-current="true"] b')) === 'Silver', 'with enough points they can be swapped'); await p.context().close();

  // Every inner page, small phones, all three languages, light and dark: nothing sticks out, rows are tall enough to tap.
  await Promise.all([[320, 'en', 'light'], [360, 'lg', 'dark'], [360, 'sw', 'light']].map(async ([w, lang, theme]) => {
    const q = await open({ w, h: 640, lang, theme }), bad = [];
    for (const a of ['wallet', 'rewards', 'invite', 'summary', 'profile', 'prefs', 'pay', 'places', 'devices', 'help', 'settings']) {
      await go(q, a); await shot(q, `${w}-${lang}-${a}`);
      bad.push(...await q.evaluate((a) => {
        const pg = [...document.querySelectorAll('.page.push-in')].pop(), out = []; if (pg.scrollWidth > pg.clientWidth + 1) out.push(a + ': page too wide');
        for (const c of pg.querySelectorAll('.set-card')) { const r = c.getBoundingClientRect(); for (const e of c.querySelectorAll('b, small, .row-v, .row-act, button, input')) { const x = e.getBoundingClientRect(); if (x.width > 1 && (x.right > r.right + 1 || x.left < r.left - 1)) out.push(`${a}: sticks out: ${e.textContent.trim().slice(0, 30)}`); } }
        for (const e of pg.querySelectorAll('button.set-row')) if (e.getBoundingClientRect().height < 44) out.push(`${a}: small row ${e.textContent.trim().slice(0, 20)}`);
        return out;
      }, a));
      await back(q);
    }
    ok(!bad.length, `${w}px, ${lang}, ${theme}: every inner page fits${bad.length ? ': ' + bad.join(', ') : ''}`); await q.context().close();
  }));
  ok(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  console.log(failed ? `\n${failed} failed` : '\nAll passed'); await b.close(); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
