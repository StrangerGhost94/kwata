// The rider's Activity screen: what is coming up, then trips by month with totals that are complete and true,
// older trips on request, one tap to book again, and it fits small phones in every language. Own server.
const { chromium } = require('playwright-core');
const PORT = 3467, BASE = `http://localhost:${PORT}`;   // SHOTS=/folder saves pictures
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-activity-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' } });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const o of [app.stdout, app.stderr]) o.on('data', (c) => { log += c; });
  for (let i = 0; i < 120 && !/running on/.test(log); i++) await sleep(250);
  const rider = await api('/auth/register', { name: 'Moses Okello', phone: '077' + String(Date.now()).slice(-7), password: 'secret1' });
  // 45 made-up trips, newest first, given out 30 at a time like the server does.
  const spots = [['Garden City Mall, Yusuf Lule Road', 0.3197, 32.5929], ['Makerere University Main Gate, Kampala', 0.3326, 32.5703], ['Ntinda Shopping Centre, Ntinda', 0.3541, 32.6121], ['Kabalagala, Ggaba Road', 0.2973, 32.6003], ['Entebbe International Airport', 0.0424, 32.4435], ['Acacia Mall, Kisementi', 0.3383, 32.5862]];
  const pt = (i) => { const [address, lat, lng] = spots[i % spots.length]; return { address, lat, lng }; };
  const day = 86400e3, iso = (ms) => new Date(ms).toISOString(), now = Date.now();
  const mk = (id, ago, o = {}) => ({ id, service: 'boda', status: 'completed', pickup: pt(id), drop: pt(id + 1), stops: [], distanceKm: 5.2, fare: 6000, discount: 0, payable: 6000, tip: 0, paymentMethod: 'cash', paymentStatus: 'paid', createdAt: iso(now - ago * day - 18e5), completedAt: iso(now - ago * day), driver: { id: 1, name: 'Okello James', plate: 'UFB 123X', vehicle: 'Red Bajaj' }, ...o });
  const off = (id, ago, o) => mk(id, ago, { status: 'cancelled', completedAt: null, driver: null, paymentStatus: 'unpaid', ...o });
  const every = [mk(200, 0, { status: 'scheduled', completedAt: null, driver: null, paymentStatus: 'unpaid', service: 'car', fare: 48000, payable: 48000, drop: pt(4), scheduledFor: iso(now + 3 * day) }),
    mk(199, 0, { status: 'scheduled', completedAt: null, driver: null, paymentStatus: 'unpaid', fare: 7000, payable: 7000, scheduledFor: iso(now + day) }),
    mk(198, 0, { myStars: 5, tip: 1000 }), off(197, 1, { cancelledBy: 'rider' }), mk(196, 1, { service: 'parcel', fare: 9000, payable: 9000 }), off(195, 2, { status: 'no_drivers' }), off(194, 3, { cancelledBy: 'rider', cancelFee: 2000 }),
    ...Array.from({ length: 38 }, (_, i) => mk(193 - i, 4 + i * 2.5, { myStars: i % 3 ? 5 : null, service: i % 5 === 2 ? 'car' : 'boda', fare: 6000 + i * 500, payable: 6000 + i * 500 }))];
  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] }), errors = [];
  const open = async ({ w = 390, h = 844, lang = 'en', theme = 'light', trips = every } = {}) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: 0.3136, longitude: 32.5811 } }), p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/api/trips/history*', (r) => { const before = +(new URL(r.request().url()).searchParams.get('before') || 1e9); return r.fulfill({ json: trips.filter((t) => t.id < before).slice(0, 30) }); });
    await p.addInitScript(([s, l, t]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_rider']) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_rider', s); sessionStorage.setItem('flytte_rider', s); localStorage.setItem('flytte_lang', l); localStorage.setItem('flytte_theme', t); }, [JSON.stringify(rider), lang, theme]);
    await p.goto(BASE + '/rider'); await p.waitForSelector('[data-tab="activity"]', { timeout: 20000 }); await p.click('[data-tab="activity"]'); await p.waitForSelector('.act-h, .empty'); await sleep(900);
    return p;
  };
  const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: path.join(process.env.SHOTS, 'act-' + n + '.png') }) : null);
  const text = (p, s) => p.$$eval(s, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  const sheet = async (p, sel) => { await p.click(sel); await p.waitForSelector('.modal .kv'); await sleep(300); const t = await text(p, '.modal'); await p.click('.modal [data-close]'); await sleep(500); return t; };

  let p = await open(); await shot(p, 'full');
  const first = await text(p, '.act-h + .pf-card .tc');
  ok((await text(p, '.act-h h2')).startsWith('Upcoming') && first.indexOf('7,000') < first.indexOf('48,000') && /Tomorrow/.test(first), 'booked rides are on top, the soonest first');
  ok(await p.evaluate(() => ![...document.querySelectorAll('.page[data-tabpage] *')].some((e) => getComputedStyle(e).textTransform === 'uppercase' || (!e.children.length && / · /.test(e.textContent)))), 'no headings in capitals, no strings of dots');
  ok(/Cancelled/.test(await text(p, '.tc.off')) && /No driver/.test(await text(p, '.tc.off')) && /2,000/.test(await text(p, '.tc.off')), '“All” really shows all: cancelled trips too, with any fee');
  const cancelled = await sheet(p, '.tc.off'), fee = await sheet(p, '.tc.off:has(.tc-p b)'), done = await sheet(p, '.pf-card:has(.tc-acts) .tc');
  ok(!/You paid|Total/.test(cancelled) && /Cancellation fee ?UGX 2,000/.test(fee) && /You paid ?UGX 7,000/.test(done), 'a cancelled trip never says “You paid”; a fee is called a fee');
  // Totals: what the rows add up to, and none on a month that is still incomplete.
  const months = () => p.evaluate(() => [...document.querySelectorAll('.act-h')].filter((h) => h.querySelector('h2').textContent !== 'Upcoming').map((h) => {
    const n = (s) => +s.replace(/\D/g, ''), rows = [...h.nextElementSibling.querySelectorAll('.tc:not(.off) .tc-p b')].map((e) => n(e.textContent)), b = h.querySelector('button b');
    return { total: b && n(b.textContent), sum: rows.reduce((a, x) => a + x, 0) };
  }));
  const m1 = await months();
  ok(m1.length > 1 && m1.some((m) => m.total) && m1.every((m) => !m.total || m.total === m.sum) && !m1[m1.length - 1].total, 'each month’s total is the sum of its trips; the oldest, still incomplete, shows none');
  await p.evaluate(() => { const g = document.querySelector('.page[data-tabpage]'); g.scrollTop = g.scrollHeight; }); await sleep(300); const y = await p.evaluate(() => document.querySelector('.page[data-tabpage]').scrollTop);
  await shot(p, 'older'); await p.click('#older'); await p.waitForFunction(() => document.querySelectorAll('.tc').length > 30); await sleep(200);
  const m2 = await months();
  ok((await p.$$('.tc')).length === 45 && !(await p.$('#older')) && m2.every((m) => m.total === m.sum) && Math.abs(await p.evaluate(() => document.querySelector('.page[data-tabpage]').scrollTop) - y) < 60, 'older trips load where you are, and then every month has its total');
  await p.click('[data-f="parcel"]'); ok((await p.$$('.tc')).length === 1 && await p.evaluate(() => document.activeElement.dataset.f === 'parcel'), 'Deliveries shows only deliveries, and keeps the keyboard’s place');
  await p.click('[data-f="cancelled"]'); ok((await p.$$('.tc')).length === 3 && !(await p.$('.tc-acts')), 'Cancelled shows only cancelled trips'); await p.click('[data-f="all"]');
  await p.click('[data-month]'); ok(await p.waitForSelector('.month-nav', { timeout: 5000 }).then(() => true, () => false), 'a month’s total opens its summary'); await p.goBack(); await sleep(600);
  await p.click('[data-again]'); await sleep(900); ok(!(await p.$('.page[data-tabpage]')) && /Acacia|Garden/.test(await p.evaluate(() => document.body.innerText)), 'Book again starts the same trip'); await p.context().close();
  p = await open({ trips: [] }); await shot(p, 'empty'); ok(/No trips yet/.test(await text(p, '.empty')) && !(await p.$('.act-tabs')), 'a new rider sees one clear next step, no empty filters'); await p.context().close();

  await Promise.all([[320, 'en', 'light'], [360, 'lg', 'light'], [360, 'sw', 'dark'], [390, 'en', 'dark'], [1280, 'en', 'light']].map(async ([w, lang, theme]) => {
    const p = await open({ w, h: w > 700 ? 800 : 760, lang, theme }); await shot(p, `${w}-${lang}-${theme}`);
    const r = await p.evaluate(() => {
      const g = document.querySelector('.page[data-tabpage]'), out = [];
      if (g.scrollWidth > g.clientWidth + 1) out.push('page too wide');
      for (const e of g.querySelectorAll('.tc *, .tc-acts *, .act-h *')) { const x = e.getBoundingClientRect(), c = e.closest('.tc, .tc-acts, .act-h').getBoundingClientRect(); if (x.width > 1 && (x.right > c.right + 1 || x.left < c.left - 1)) out.push('sticks out: ' + e.textContent.trim().slice(0, 30)); }
      for (const t of g.querySelectorAll('.tc')) if (t.querySelector('.tc-l > b').getBoundingClientRect().right > t.querySelector('.tc-p').getBoundingClientRect().left + 1) out.push('text over the price');
      const lum = (c) => { const [a, b, d] = c.match(/[\d.]+/g).map(Number).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * a + .7152 * b + .0722 * d; };
      const bg = lum(getComputedStyle(g.querySelector('.pf-card')).backgroundColor);
      for (const s of ['.tc small', '.tc-soon', '.tc-off', '.tc-stars', '.tc.off .tc-l > b']) { const e = g.querySelector(s); if (!e) { out.push('missing ' + s); continue; } const f = lum(getComputedStyle(e).color), k = (Math.max(f, bg) + .05) / (Math.min(f, bg) + .05); if (k < 4.5) out.push(`${s} is only ${k.toFixed(1)}:1`); }
      return out;
    });
    ok(!r.length, `fits and is readable at ${w} wide, ${lang}, ${theme}${r.length ? ': ' + [...new Set(r)].slice(0, 4).join('; ') : ''}`); await p.context().close();
  }));
  ok(!errors.length, `no errors in the page${errors.length ? ': ' + errors.join('; ') : ''}`);
  await b.close(); console.log(failed ? `${failed} FAILED` : 'activity checks passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
