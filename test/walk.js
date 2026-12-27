// A robot presses every button it can find in the rider app, the driver app and the admin console, always the
// one it has pressed least, and fills in the boxes. Nothing may crash, answer "Something went wrong", or show
// "undefined" / "NaN" on the screen. Its own server; STEPS=400 looks longer; SHOTS=/folder saves pictures of faults.
const { chromium } = require('playwright-core');
const { io } = require('socket.io-client');
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const PORT = Number(process.env.WALK_PORT) || 3431, BASE = `http://localhost:${PORT}`, STEPS = Number(process.env.STEPS) || 70;
const EXE = process.env.CHROME || ['/opt/google/chrome/chrome', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
async function api(p, body, token) {
  const r = await fetch(BASE + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j;
}
const A = { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, B = { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' };
// Signing out, deleting and leaving end the walk; they have tests of their own (audit, account, session).
const SKIP = /log ?out|sign out|delete account|delete anyway|yes, delete/i;

// Runs in the page: what can be pressed right now, on top and visible.
function choices(skip) {
  const re = new RegExp(skip, 'i'), out = [];
  const els = [...document.querySelectorAll('button, a[href], [role=button], [role=tab], [role=switch], summary, select, input, textarea, label')];
  els.forEach((e, i) => {
    if (e.type === 'file') { e.dataset.walk = i; out.push({ i, tag: 'INPUT', type: 'file', key: `file ${e.id || e.name || e.dataset.kind || i}` }); return; }
    if (e.tagName === 'LABEL' && (e.htmlFor || e.querySelector('input, select, textarea'))) return;
    const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || e.disabled || getComputedStyle(e).visibility === 'hidden') return;
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (y < 0 || y > innerHeight * 6 || x < 0 || x > innerWidth) return;
    if (y < innerHeight) { const top = document.elementFromPoint(x, y); if (!top || !(e.contains(top) || top.contains(e))) return; }
    const text = (e.getAttribute('aria-label') || e.innerText || e.placeholder || '').trim().replace(/\s+/g, ' ').replace(/\d+/g, '#').slice(0, 50);
    if (re.test(text) || (e.tagName === 'A' && !/^\/|^#/.test(e.getAttribute('href')))) return;
    e.dataset.walk = i;
    const cls = [...e.classList].filter((c) => !/^(active|on|sel|selected|good|bad|open|loading|shake)$/.test(c)).slice(0, 2).join('.');
    out.push({ i, tag: e.tagName, type: e.type || '', mode: e.inputMode || '', max: e.maxLength > 0 ? e.maxLength : 0, key: `${e.tagName}${e.id ? '#' + e.id : ''}${cls ? '.' + cls : ''} ${text}` });
  });
  return out;
}
const PNG = fs.readFileSync(path.join(__dirname, '..', 'public', 'icons', fs.readdirSync(path.join(__dirname, '..', 'public', 'icons')).find((f) => /192.*\.png$/.test(f))));
const VALUES = { tel: '0772 123 456', number: '5000', email: 'someone@example.com', password: 'secret12', date: '2027-04-06', time: '07:30', month: '2026-12', 'datetime-local': '2027-04-06T07:30' };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-walk-'));
  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(PORT), DATABASE_URL: '', NODE_ENV: '' } });
  process.on('exit', () => { app.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  let log = ''; for (const o of [app.stdout, app.stderr]) o.on('data', (c) => { log += c; });
  for (let i = 0; i < 120 && !/running on/.test(log); i++) await sleep(250);
  // A place with something on every screen: trips, a report, a company, a shop, a school run, a bill, staff, a code.
  const admin = await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() });
  const person = (name) => api('/auth/register', { name, phone: '077' + rnd(), password: 'secret1' });
  const rider = await person('Moses Okello'), fresh = await person('Grace Nabirye'), busy = await person('Ruth Achan');
  const drv = async (name, plate) => { const phone = '075' + rnd(); await api('/admin/drivers', { name, phone, password: 'secret1', vehicleType: 'boda', plate, licenseNo: 'DL7', vehicleMake: 'Bajaj', vehicleColor: 'Blue' }, admin.token); return api('/auth/login', { phone, password: 'secret1' }); };
  const driver = await drv('Ivan Kato', 'UFP 749P'), helper = await drv('Peter Ssali', 'UFQ 111A');
  const applicant = await api('/auth/register', { role: 'driver', name: 'Joan Akello', phone: '075' + rnd(), password: 'secret1', vehicleType: 'boda', plate: 'UFX 222B', licenseNo: 'DL9' });
  const ds = io(BASE, { auth: { token: helper.token } }); await new Promise((r) => ds.on('connect', r));
  ds.emit('driver:location', { lat: 0.314, lng: 32.581 }); await sleep(200); await ds.emitWithAck('driver:online', true);
  ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  await api('/wallet/topup', { amount: 60000, method: 'momo' }, rider.token);
  const ride = async (who, live) => {
    const t = await api('/trips', { service: 'boda', paymentMethod: 'cash', pickup: A, drop: B }, who.token);
    for (let i = 0; i < 60 && (await api('/trips/active', null, who.token)).status !== 'accepted'; i++) await sleep(100);
    if (live) return t;
    await api(`/trips/${t.id}/arrived`, {}, helper.token); await api(`/trips/${t.id}/start`, { pin: t.pin }, helper.token); await api(`/trips/${t.id}/complete`, {}, helper.token);
    await api(`/trips/${t.id}/rate`, { stars: 5 }, who.token); await api(`/trips/${t.id}/rate`, { stars: 5 }, helper.token); return t;
  };
  const past = await ride(rider); await ride(rider);
  await api(`/trips/${past.id}/help`, { kind: 'lost_item', details: 'A black umbrella' }, rider.token);
  await api('/support/message', { message: 'How do I change my number?' }, rider.token);
  await api('/business', { name: 'Okello Ltd', kind: 'business' }, rider.token);
  await api('/business', { name: 'Okello Shop', kind: 'merchant', shop: A }, rider.token);
  await api('/school/plans', { child: 'Joy', home: A, school: B, days: [1, 2, 3, 4, 5], morning: '07:00' }, rider.token);
  await api('/admin/promos', { code: 'WALK10', kind: 'percent', value: 10 }, admin.token);
  const live = await ride(busy, true); live.shareToken = (await api('/trips/active', null, busy.token)).shareToken;

  const b = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox'] });
  const faults = new Map(), note = (who, what) => { if (!faults.has(`${who}: ${what}`)) faults.set(`${who}: ${what}`, 1); };
  let pressed = 0;
  async function walk(who, key, sess, start, { w = 390, steps = STEPS } = {}) {
    const c = await b.newContext({ viewport: { width: w, height: 844 }, serviceWorkers: 'block', permissions: ['geolocation', 'clipboard-write'], geolocation: { latitude: A.lat, longitude: A.lng } });
    await c.route((u) => u.origin !== BASE, (r) => r.abort());   // maps and place search stay out of it: the app must cope
    const p = await c.newPage(), counts = new Map(), trail = [];
    const say = (what) => { const s = trail.slice(-4).join('  >  '); if (![...faults.keys()].some((x) => x.startsWith(`${who}: ${what}`))) { note(who, `${what}\n      after: ${s}`); if (process.env.SHOTS) p.screenshot({ path: path.join(process.env.SHOTS, `${who.replace(/\W/g, '')}-${faults.size}.png`) }).catch(() => {}); } };
    p.on('pageerror', (e) => say(`crash: ${e.message} ${(e.stack || '').split('\n')[1] || ''}`.trim()));
    p.on('response', (r) => { if (r.url().startsWith(BASE) && r.status() >= 500 && r.status() !== 503) say(`${r.status()} from ${r.request().method()} ${r.url().slice(BASE.length)}`); if (r.status() === 404 && r.url().startsWith(BASE)) say(`404 from ${r.request().method()} ${r.url().slice(BASE.length)}`); });
    p.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Testing the console' : undefined).catch(() => {}));
    c.on('page', (n) => { if (n !== p) n.close().catch(() => {}); });
    if (sess) await p.addInitScript(([s, a]) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['welcomed', 'onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_' + a]) localStorage.setItem('flytte_' + k, '1'); if (!localStorage.getItem('flytte_' + a)) { localStorage.setItem('flytte_' + a, s); } sessionStorage.setItem('flytte_' + a, s); }, [JSON.stringify(sess), key]);
    await p.goto(BASE + start); await sleep(3500);
    let stuck = 0, traps = 0;
    for (let n = 0; n < steps; n++) {
      if (p.isClosed()) break;
      if (!p.url().startsWith(BASE + start.split(/[?#]/)[0])) { await p.goto(BASE + start).catch(() => {}); await sleep(1200); }
      const list = await p.evaluate(`(${choices})(${JSON.stringify(SKIP.source)})`).catch(() => []);
      if (!list.length) { if (++stuck > 3) { stuck = 0; await p.goto(BASE + start).catch(() => {}); await sleep(1500); } else await sleep(400); continue; }
      stuck = 0;
      const least = Math.min(...list.map((x) => counts.get(x.key) || 0)), pick = list.find((x) => (counts.get(x.key) || 0) === least);
      // Everything here has been pressed twice: close the dialog or go back, or start again from the first screen.
      if (least >= 2) {
        const modal = await p.evaluate(() => { const c = [...document.querySelectorAll('.overlay')].pop(); if (!c) return false; c.click(); return true; }).catch(() => false);
        if (!modal || ++traps % 4 === 0) { await p.goto(`${BASE}${start}?again=${n}`).catch(() => {}); await sleep(2500); } else await sleep(450);
        for (const x of list) counts.set(x.key, Math.max(0, (counts.get(x.key) || 0) - 1)); 
        continue;
      }
      counts.set(pick.key, least + 1); trail.push(pick.key); pressed++;
      const el = p.locator(`[data-walk="${pick.i}"]`).first();
      try {
        if (pick.tag === 'SELECT') await el.evaluate((e) => { e.selectedIndex = (e.selectedIndex + 1) % e.options.length; e.dispatchEvent(new Event('change', { bubbles: true })); });
        else if (pick.tag === 'TEXTAREA' || (pick.tag === 'INPUT' && !['checkbox', 'radio', 'range', 'file', 'button', 'submit', 'color'].includes(pick.type))) await el.fill(pick.mode === 'numeric' ? '50000'.slice(0, pick.max || 5) : pick.mode === 'tel' ? VALUES.tel : VALUES[pick.type] || 'Kampala', { timeout: 700 });
        else if (pick.type === 'file') { await el.setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG }, { timeout: 700 }); await sleep(800); }
        else await el.click({ timeout: 700, noWaitAfter: true });
      } catch {}
      await sleep(180);
      const text = await p.evaluate(() => document.body.innerText).catch(() => '');
      const odd = text.match(/[^\n]*(\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date|Something went wrong)[^\n]*/);
      if (odd) say(`on screen: “${odd[0].trim().slice(0, 120)}”`);
    }
    if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, `end-${who.replace(/\W/g, '')}.png`) }).catch(() => {});
    if (process.env.TRAIL) console.log(`\n${who} @ ${p.url()}\n  ${[...counts].map(([k, v]) => `${k} x${v}`).join('\n  ')}`);
    await c.close();
    return counts.size;
  }
  // The exact-spot map tapped twice, closed, and opened again at once.
  {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', permissions: ['geolocation'], geolocation: { latitude: A.lat, longitude: A.lng } }), p = await c.newPage(), bad = [];
    await c.route((u) => u.origin !== BASE, (r) => r.abort()); p.on('pageerror', (e) => bad.push(e.message));
    await p.addInitScript((s) => { localStorage.setItem('flytte_opened', String(Date.now())); for (const k of ['welcomed', 'onboarded', 'loc_asked', 'install_dismissed', 'install_dismissed_rider']) localStorage.setItem('flytte_' + k, '1'); localStorage.setItem('flytte_rider', s); }, JSON.stringify(busy));
    await p.goto(BASE + '/rider'); await p.waitForSelector('#spotBtn', { timeout: 20000 }); await sleep(1500);
    await p.evaluate(() => { const go = () => document.querySelector('#spotBtn').click(), shut = () => [...document.querySelectorAll('#spotPage [data-x]')].pop().click(); go(); go(); shut(); go(); });
    await sleep(1500);
    ok(!bad.length && await p.evaluate(() => document.querySelectorAll('#spotPage').length) === 1, `the exact-spot map copes with quick taps: one page, no crash${bad.length ? ' — ' + bad[0] : ''}`);
    await c.close();
  }
  // Every public page, on a phone and a computer: opens, nothing breaks, nothing sticks out sideways, every link goes somewhere.
  {
    const bad = [], seen = new Set(), todo = ['/', '/about', '/company', '/terms', '/privacy', '/support', '/delete-account', '/offline.html', '/split/x', '/t/x', '/shop/x'];
    const c = await b.newContext({ serviceWorkers: 'block' }), p = await c.newPage(); await c.route((u) => u.origin !== BASE, (r) => r.abort());
    p.on('pageerror', (e) => bad.push(`${p.url()}: ${e.message}`));
    p.on('response', (r) => { const u = new URL(r.url()); if (u.origin === BASE && r.status() >= 400 && !u.pathname.startsWith('/api/')) bad.push(`${r.status()} ${u.pathname}`); });
    while (todo.length) {
      const u = todo.shift(); if (seen.has(u)) continue; seen.add(u);
      if (/^\/(rider|driver|admin)/.test(u)) { const r = await fetch(BASE + u); if (!r.ok) bad.push(`${r.status} ${u}`); continue; }
      for (const width of [320, 390, 1280]) {
        await p.setViewportSize({ width, height: 844 }); await p.goto(BASE + u).catch((e) => bad.push(`${u}: ${e.message}`)); await sleep(350);
        const x = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth - innerWidth, links: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')), pics: [...document.images].filter((i) => i.complete && !i.naturalWidth && i.src.startsWith(location.origin)).map((i) => i.src), gone: [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')).filter((h) => h.length > 1 && !document.getElementById(h.slice(1))) }));
        if (x.wide > 1) bad.push(`${u} is ${x.wide}px too wide at ${width}`); for (const i of x.pics) bad.push(`${u}: broken picture ${i}`); for (const h of x.gone) bad.push(`${u}: ${h} leads nowhere`);
        for (const h of x.links) if (h.startsWith('/')) todo.push(h.split('#')[0]);
      }
    }
    ok(!bad.length, `${seen.size} public pages at three widths: they open, fit, and every link works${bad.length ? '\n    ' + [...new Set(bad)].join('\n    ') : ''}`);
    await c.close();
  }
  // Maps closed the very moment they are resized or still opening.
  {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), p = await c.newPage(), bad = [];
    await c.route((u) => u.origin !== BASE, (r) => r.abort());
    p.on('pageerror', (e) => { bad.push(e.message); if (process.env.TRAIL) console.log(e.stack, bad.length); }); await p.goto(BASE + '/rider'); await sleep(3000);
    const drew = await p.evaluate(async () => {
      K.mapStyle = () => ({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#ddd' } }] });
      const lib = await K.loadMapLib(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (const ms of [0, 0, 5, 16, 40, 200]) { const d = document.createElement('div'); d.id = 'quick'; d.style.cssText = 'position:fixed;inset:0;height:300px'; document.body.append(d); const m = K.map('quick'); await wait(ms); m.fire('resize'); m.setZoom(14); if (ms === 16) await new Promise(requestAnimationFrame); m.remove(); d.remove(); await wait(60); }
      const d = document.createElement('div'); d.id = 'quick'; d.style.cssText = 'position:fixed;inset:0;height:300px'; document.body.append(d);
      const m = K.map('quick'); await wait(400); d.style.height = '500px'; await wait(600); const cv = d.querySelector('canvas.maplibregl-canvas'), h = cv ? cv.getBoundingClientRect().height : 0; m.remove(); d.remove();
      return { lib, h };
    });
    ok(!bad.length, `a map closed while it is still opening never crashes the app${bad.length ? ': ' + bad[0] : ''}`);
    ok(!drew.lib || drew.h >= 500, `and an open map still fills its box after a resize (${Math.round(drew.h)} px)`);
    await c.close();
  }
  const jobs = [
    ['rider', 'rider', rider, '/rider'], ['new rider', 'rider', fresh, '/rider'], ['rider on a trip', 'rider', busy, '/rider'],
    ['driver', 'driver', driver, '/driver'], ['driver on a trip', 'driver', helper, '/driver'], ['applicant', 'driver', applicant, '/driver'],
    ['admin', 'admin', admin, '/admin', { w: 1280 }], ['admin on a phone', 'admin', admin, '/admin'],
    ['signed out rider', 'rider', null, '/rider', { steps: STEPS / 3 }], ['signed out driver', 'driver', null, '/driver', { steps: STEPS / 3 }],
    ['live link', 'rider', null, `/t/${live.shareToken || 'x'}`, { steps: 15 }],
  ].filter((j) => !process.env.ONLY || new RegExp(process.env.ONLY).test(j[0]));
  const found = []; let next = 0;
  await Promise.all(Array.from({ length: Number(process.env.JOBS) || 4 }, async () => { while (next < jobs.length) { const j = jobs[next++]; const n = await walk(...j).catch((e) => { note(j[0], 'walk stopped: ' + e.message); return 0; }); found.push(`${j[0]} ${n}`); } }));
  await b.close(); ds.close();
  for (const f of faults.keys()) console.log('  ' + f);
  if (process.env.LOG) console.log(log.split('\n').filter((l) => /rror/.test(l)).slice(0, 40).join('\n'));
  ok(!faults.size, `${pressed} presses on different buttons (${found.join(', ')}): no crash, no server error, nothing broken on screen`);
  ok(!/unhandled|TypeError|ReferenceError/i.test(log), 'and nothing broke on the server');
  console.log(failed ? `${failed} FAILED` : 'the walk found nothing broken');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
