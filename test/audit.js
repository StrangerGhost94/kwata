// The faults found in the full audit: signing out really signs out, a deleted account leaves nothing behind,
// codes can't be guessed by asking many times at once, a double tap on sign-up, and errand receipts that add up.
// BASE=http://localhost:3000
const { io } = require('socket.io-client');
const BASE = process.env.BASE || 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
let failed = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
async function call(p, body, token, method, cookie) {
  const r = await fetch(BASE + '/api' + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const session = r.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => /^fs_\w+=./.test(c));
  return { status: r.status, body: await r.json().catch(() => ({})), cookie: session };
}
async function api(...a) { const r = await call(...a); if (r.status >= 400) throw new Error(`${a[0]}: ${r.body.error}`); return r.body; }
const A = { lat: 0.3136, lng: 32.5811, address: 'Kampala Road' }, B = { lat: 0.3366, lng: 32.5877, address: 'Acacia Mall' };
const connect = (token) => new Promise((r) => { const s = io(BASE, { auth: { token }, reconnection: false }); s.on('connect', () => r(s)); s.on('connect_error', () => r(null)); });
const gone = async (s) => { for (let i = 0; i < 20 && s.connected; i++) await sleep(50); return !s.connected; };

(async () => {
  const admin = (await api('/auth/login', { phone: '0700000000', password: 'admin123', code: require('./_staff').code() })).token;
  const person = async (name) => { const phone = '077' + rnd(), r = await call('/auth/register', { name, phone, password: 'secret1' }); return { ...r.body, cookie: r.cookie, phone }; };
  const login = async (p) => { const r = await call('/auth/login', { phone: p.phone, password: 'secret1' }); return { ...r.body, cookie: r.cookie }; };
  const wrongOf = (code) => (code === '111111' ? '222222' : '111111');

  // ---------- Signing out ----------
  const a = await person('Sarah Namuli');
  const s1 = await connect(a.token);
  await call('/auth/logout', { app: 'rider' }, a.token);
  ok((await call('/me', null, a.token)).status === 401, 'Log out: the old sign-in stops working');
  ok(await gone(s1) && !(await connect(a.token)), 'and its live connection closes and can’t come back');
  const a2 = await login(a);
  await call('/auth/logout', { app: 'rider' }, null, 'POST', a2.cookie);   // app versions already on phones send only the cookie
  ok((await call('/me', null, a2.token)).status === 401, 'an app that sends only its cookie is signed out too');
  const mine = await login(a), stolen = await login(a);
  const s2 = await connect(stolen.token);
  await api('/me/sessions/revoke-others', {}, mine.token);
  ok((await call('/me', null, stolen.token)).status === 401 && (await call('/me', null, mine.token)).status === 200, 'signing out other phones signs out only the others');
  ok(!(await call('/auth/resume', { app: 'rider' }, null, 'POST', stolen.cookie)).body.session, 'a phone that was signed out can’t sign itself back in');
  ok(await gone(s2) && !(await connect(stolen.token)), 'and it stops getting live trip news');
  ok((await call('/auth/resume', { app: 'rider' }, null, 'POST', mine.cookie)).body.session, 'a phone that lost its saved sign-in still gets it back');
  // Lock-screen alerts, seen from a driver's account: only the phone that signed the others out keeps its own.
  const drvPhone = '075' + rnd(); await api('/admin/drivers', { name: 'Peter Ssali', phone: drvPhone, password: 'secret1', vehicleType: 'boda', plate: 'UFQ 221A', licenseNo: 'DL7', vehicleMake: 'Bajaj', vehicleColor: 'Blue' }, admin);
  const dm = await login({ phone: drvPhone }), dgone = await login({ phone: drvPhone }), ends = {};
  for (const [n, x] of [['mine', dm], ['stolen', dgone]]) { const sub = { subscription: { endpoint: `https://localhost:9/${n}${rnd()}`, keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } } }; ends[n] = sub.subscription.endpoint; await api('/push/subscribe', sub, x.token); }
  await api('/me/sessions/revoke-others', {}, dm.token);
  const alerts = async () => (await api('/driver/overview', null, dm.token)).push;
  const kept = await alerts(); await api('/push/unsubscribe', { endpoint: ends.mine }, dm.token);
  ok(kept && !(await alerts()), 'a signed-out phone’s lock-screen alerts stop, while this phone keeps its own');
  const third = await login(a), list = (await api('/me/sessions', null, mine.token)).sessions;
  const other = list.find((x) => !x.current);
  await api(`/me/sessions/${other.id}/revoke`, {}, mine.token);
  ok(list.length === 2 && (await call('/me', null, third.token)).status === 401, 'getting a sign-in back doesn’t add a second phone to the list, and one phone can be signed out');
  ok((await call('/auth/resume', { app: 'rider' }, null, 'POST', 'fs_rider=%E0%A4%A')).status === 200, 'a damaged cookie is ignored');

  // ---------- The Flytte team ----------
  const c = await person('Brian Wasswa'), cs = await connect(c.token);
  await api(`/admin/users/${c.user.id}/password`, { password: 'newsecret9' }, admin);
  ok((await call('/me', null, c.token)).status === 401 && !(await call('/auth/resume', { app: 'rider' }, null, 'POST', c.cookie)).body.session, 'a new password set by the team signs out the old phones');
  ok(await gone(cs), 'straight away');
  const c2 = await api('/auth/login', { phone: c.phone, password: 'newsecret9' }), cs2 = await connect(c2.token);
  await api(`/admin/users/${c.user.id}/block`, { blocked: true }, admin);
  ok(await gone(cs2), 'suspending someone closes their live connection');
  ok((await call('/admin/users/999999/block', { blocked: true }, admin)).status === 404, 'suspending an account that doesn’t exist says so');
  const promo = 'TWICE' + rnd().slice(0, 4), twice = await Promise.all([1, 2, 3].map(() => call('/admin/promos', { code: promo, kind: 'percent', value: 10 }, admin)));
  ok(twice.filter((x) => x.status === 200).length === 1 && twice.every((x) => x.status < 500), 'a double tap on “Create code” makes one code');

  // ---------- Codes ----------
  const guess = async (p, make, token, want) => (await Promise.all(Array.from({ length: 30 }, () => call(p, make(), token)))).filter((x) => want.test(x.body.error || '')).length;
  const d = await person('Peter Ouma');
  const np = '078' + rnd(), sent = await api('/auth/otp/send', { phone: np });
  ok((await guess('/auth/otp/verify', () => ({ phone: np, code: wrongOf(sent.demoCode) }), null, /isn’t right/)) <= 4 && (await call('/auth/otp/verify', { phone: np, code: sent.demoCode })).status === 400, 'a sign-in code allows five tries, even all at once');
  const em = await api('/me/email', { email: `p${rnd()}@example.com` }, d.token);
  ok((await guess('/me/email/verify', () => ({ code: wrongOf(em.demoCode) }), d.token, /isn’t right/)) <= 4 && (await call('/me/email/verify', { code: em.demoCode }, d.token)).status === 400, 'so does an email code');
  await api('/wallet/pin', { pin: '4827' }, d.token);
  ok((await guess('/wallet/unlock/pin', () => ({ pin: '9351' }), d.token, /^Wrong PIN/)) <= 4 && (await call('/wallet/unlock/pin', { pin: '4827' }, d.token)).status === 429, 'five wrong Wallet PINs lock the wallet, even all at once');

  const pw = await Promise.all(Array.from({ length: 12 }, () => call('/auth/login', { phone: d.phone, password: 'wrong-one' })));
  ok(pw.every((x) => x.status === 401) && (await call('/auth/login', { phone: d.phone, password: 'secret1' })).status === 200, 'a few wrong passwords don’t lock anyone out');

  // ---------- Double taps on sign-up ----------
  const dp = '077' + rnd(), both = await Promise.all([1, 2, 3].map(() => call('/auth/register', { name: 'Joan Akello', phone: dp, password: 'secret1' })));
  ok(both.filter((x) => x.status === 200).length === 1 && both.filter((x) => /already has an account/.test(x.body.error || '')).length === 2, 'a double tap on sign-up makes one account and says so plainly');

  // ---------- Profile ----------
  const e = await person('Agnes Atim');
  const half = await call('/me', { payPref: 'airtel', emergencyContact: '12' }, e.token, 'PATCH');
  ok(half.status === 400 && (await api('/me', null, e.token)).user.payPref === 'cash', 'a refused profile change saves nothing');
  await api('/me', { emergencyContact: '0772123456' }, e.token, 'PATCH');
  await api('/me', { nightShare: { on: true, from: '21:00' } }, e.token, 'PATCH');
  const cleared = (await api('/me', { emergencyContact: '' }, e.token, 'PATCH')).user;
  ok(!cleared.emergencyContact && !cleared.nightShare.on, 'an emptied emergency contact is removed, and night sharing turns off with it');
  ok((await api('/me', { name: 'Agnes A' }, e.token, 'PATCH')).user.name === 'Agnes A', 'other changes still save');

  // ---------- Deleting an account ----------
  const f = await person('Isaac Mugisha');
  const later = await api('/trips', { service: 'car', paymentMethod: 'cash', pickup: A, drop: B, scheduledFor: new Date(Date.now() + 5 * 3600e3).toISOString() }, f.token);
  await api('/school/plans', { child: 'Joy', home: A, school: B, days: [1, 2, 3, 4, 5, 6, 7], morning: '07:00' }, f.token);
  await api('/business', { name: 'Mugisha Ltd', kind: 'business' }, f.token);
  const fs2 = await connect(f.token);
  const del = await call('/me/delete', {}, f.token);
  const row = (await api(`/admin/search?q=%23${later.id}`, null, admin)).trips[0];
  ok(del.status === 200 && row && row.status === 'cancelled', 'deleting an account cancels its scheduled rides');
  ok((await call('/me', null, f.token)).status === 401 && await gone(fs2), 'and signs it out everywhere');
  const cos = await api('/admin/companies', null, admin);
  ok(cos.find((x) => x.name === 'Mugisha Ltd').status !== 'active', 'its own empty company account is closed');
  const g = await person('Lydia Nakato'), h = await person('Tom Opio');
  const co = await api('/business', { name: 'Nakato Ltd', kind: 'business' }, g.token);
  await api(`/business/${co.id}/members`, { phone: h.phone, role: 'staff', budget: 0 }, g.token);
  const no = await call('/me/delete', {}, g.token);
  ok(no.status === 409 && /admin/.test(no.body.error), 'the only admin of a company with staff names another admin first');

  // ---------- Errand receipt ----------
  const dphone = '075' + rnd();
  await api('/admin/drivers', { name: 'Ivan Kato', phone: dphone, password: 'secret1', vehicleType: 'boda', plate: 'UFP 749P', licenseNo: 'DL7' }, admin);
  const drv = await api('/auth/login', { phone: dphone, password: 'secret1' }), ds = await connect(drv.token);
  ds.emit('driver:location', { lat: 0.314, lng: 32.581 }); await sleep(150); await ds.emitWithAck('driver:online', true);
  ds.on('trip:offer', (o) => ds.emit('trip:respond', { tripId: o.id, accept: true }));
  const m = await person('Mary Auma'), mail = `m${rnd()}@example.com`;
  await api('/me/email/verify', { code: (await api('/me/email', { email: mail }, m.token)).demoCode }, m.token);
  const t = await api('/trips', { service: 'errand', paymentMethod: 'cash', pickup: A, drop: B, errand: { items: ['Sugar'], budget: 20000 } }, m.token);
  for (let i = 0; i < 50 && (await api('/trips/active', null, m.token)).status !== 'accepted'; i++) await sleep(100);
  await api(`/trips/${t.id}/arrived`, {}, drv.token); await api(`/trips/${t.id}/goods`, { total: 12000 }, drv.token);
  await api(`/trips/${t.id}/start`, {}, drv.token); await api(`/trips/${t.id}/complete`, { code: t.dropCode }, drv.token);
  const letter = (await api('/dev/emails?run=1')).find((x) => x.to === mail && x.tag === 'receipt') || { text: '' };
  const total = t.fare - (t.discount || 0) + 12000;
  ok(letter.text.includes(`Total: UGX ${total.toLocaleString('en-UG')}`) && /Items/.test(letter.text) && /Errand/.test(letter.text), 'an errand receipt lists the items and the right total');
  // ---------- Prices ----------
  const before = await api('/admin/settings', null, admin);
  const after = await api('/admin/settings', { commissionPct: null, offerTimeoutSec: 0, dispatchRadiusKm: '', services: { boda: null } }, admin, 'PUT');
  ok(['commissionPct', 'offerTimeoutSec', 'dispatchRadiusKm'].every((k) => after[k] === before[k]) && after.services.boda.base === before.services.boda.base, 'an emptied box in the price settings never becomes 0');
  console.log(failed ? `${failed} FAILED` : 'all audit checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
