// The super admin's own routes: Home, Company money, Security, System (and the step-up proofs every staff role uses).
const db = require('./db');
const rt = require('./realtime');
const staff = require('./staff');
const stepup = require('./stepup');
const money = require('./companymoney');
const payments = require('./payments');
const payouts = require('./payouts');
const sms = require('./sms');
const email = require('./email');

module.exports = (r, { admin, wrap, bad, limit, clean, endSessions }) => {
  const mine = limit(30, 10 * 60e3, (req) => 'user:' + req.user.id), few = limit(10, 10 * 60e3, (req) => 'user:' + req.user.id);
  const say = (fn) => wrap(async (req, res) => { try { const out = await fn(req, res); if (out !== undefined) res.json(out); } catch (e) { if (!e.status) throw e; res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) }); } });
  const boss = [admin, staff.need('company')];
  const id = (req) => Math.trunc(Number(req.params.id)) || 0;

  // ---------- Proving it's you ----------
  r.post('/me/staff/step/options', admin, mine, say(stepup.options));
  r.post('/me/staff/step/prove', admin, few, say(stepup.prove));
  r.get('/me/staff/keys', admin, say(async (req) => (await stepup.keysOf(req.user.id)).map(keyView)));
  r.post('/me/staff/keys/options', admin, few, say(stepup.addOptions));
  r.post('/me/staff/keys', admin, few, say(stepup.add));
  r.post('/me/staff/keys/:id/remove', admin, few, say(async (req, res) => ((await stepup.ok(req, res, 'any')) ? stepup.remove(req) : undefined)));
  const keyView = (k) => ({ id: k.id, device: k.device, addedAt: k.created_at, lastUsedAt: k.last_used_at, moneyAt: k.money_at, ready: stepup.isReady(k) });

  // ---------- Home ----------
  r.get('/admin/home', admin, staff.need('view'), wrap(async (req, res) => {
    const can = (p) => staff.can(req.user, p);
    const [x, waiting, state] = await Promise.all([db.one(`SELECT
        (SELECT COUNT(*)::int FROM sos_alerts WHERE resolved = FALSE) sos,
        (SELECT COUNT(*)::int FROM trips WHERE status = 'requested' AND COALESCE(search_started_at, created_at) < NOW() - INTERVAL '2 minutes') unmatched,
        (SELECT COUNT(*)::int FROM trips WHERE status IN ('accepted','arrived','in_progress') AND created_at < NOW() - INTERVAL '3 hours') stuck,
        (SELECT COUNT(*)::int FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.status = 'pending' AND u.deleted_at IS NULL) drivers,
        (SELECT COUNT(*)::int FROM driver_changes WHERE status = 'pending') changes,
        (SELECT COUNT(*)::int FROM driver_reports WHERE resolved = FALSE) reports,
        (SELECT COUNT(*)::int FROM trip_issues WHERE status = 'open') issues,
        (SELECT COUNT(*)::int FROM withdrawals WHERE status = 'pending') cashouts,
        (SELECT COUNT(*)::int FROM payments WHERE status = 'pending' AND created_at < NOW() - INTERVAL '10 minutes') payments,
        (SELECT COUNT(*)::int FROM driver_docs dd JOIN drivers d ON d.user_id = dd.user_id WHERE d.status = 'approved' AND dd.expires_on < (NOW() AT TIME ZONE 'Africa/Kampala')::date) expired,
        (SELECT COUNT(*)::int FROM trips WHERE status IN ('requested','accepted','arrived','in_progress')) live,
        (SELECT COUNT(*)::int FROM trips WHERE status = 'scheduled') scheduled,
        (SELECT COUNT(*)::int FROM users WHERE role = 'rider' AND deleted_at IS NULL) riders,
        (SELECT COUNT(*)::int FROM drivers WHERE status = 'approved') "driversAll"`),
    can('company') ? db.one("SELECT COUNT(*)::int n FROM company_withdrawals WHERE status = 'waiting'") : { n: 0 }, money.state()]);
    const need = [];
    const add = (n, kind, urgent) => { if (n) need.push({ kind, n, ...(urgent ? { urgent: true } : {}) }); };
    if (can('help')) add(x.sos, 'sos', true);
    if (can('company') && state.frozenAt) add(1, 'frozen', true);
    if (can('company')) add(waiting.n, 'company', true);
    add(x.unmatched, 'unmatched'); add(x.stuck, 'stuck');
    if (can('money')) { add(x.payments, 'payments'); add(x.cashouts, 'cashouts'); }
    if (can('drivers.view')) { add(x.drivers, 'drivers'); add(x.expired, 'expired'); }
    if (can('drivers.docs')) add(x.changes, 'changes');
    if (can('drivers.manage')) add(x.reports, 'reports');
    if (can('help')) add(x.issues, 'issues');
    res.json({ need, now: { online: rt.liveDrivers().length, live: x.live, scheduled: x.scheduled }, all: { riders: x.riders, drivers: x.driversAll } });
  }));
  // Trips, money and people for today, 7 days, 30 days or since the start (src/performance.js).
  r.get('/admin/home/numbers', admin, staff.need('view'), wrap(async (req, res) => {
    res.json(await require('./performance').home(['day', 'week', 'month'].includes(req.query.span) ? req.query.span : 'all'));
  }));

  // ---------- Company money ----------
  r.get('/admin/company', ...boss, wrap(async (req, res) => res.json({ ...(await money.overview()), keys: (await stepup.keysOf(req.user.id)).map(keyView) })));
  r.post('/admin/company/withdraw', ...boss, mine, wrap(async (req, res) => {
    const b = money.read(req.body || {}, clean);
    const no = await money.problem(db, b, await payouts.balance().catch(() => null)); if (no) return bad(res, no);
    if (!(await stepup.ok(req, res, 'key'))) return;
    const out = await money.ask(req.user, b); if (out.error) return bad(res, out.error);
    req.auditExtra = { id: out.id, to: out.phone, account: out.label };
    res.json({ ok: true, id: out.id, sendAfter: out.send_after });
  }));
  // Money in is the safe direction: whoever holds the phone approves it with their own PIN, so no passkey.
  r.post('/admin/company/add', ...boss, few, wrap(async (req, res) => {
    const b = req.body || {}, amount = Number(b.amount), phone = payouts.msisdn(b.phone), note = clean(b.note, 120);
    if (!money.canAdd()) return bad(res, 'Mobile Money through Relworx isn’t set up.', 503);
    if (!Number.isInteger(amount) || amount < money.ADD_MIN || amount > money.MAX) return bad(res, `Enter an amount from UGX ${money.ADD_MIN} to UGX ${money.MAX.toLocaleString('en-US')}.`);
    if (!phone) return bad(res, 'Use an MTN or Airtel Uganda number.');
    const saved = await db.one('SELECT label FROM company_accounts WHERE phone = $1 AND removed_at IS NULL', [phone]);
    let out;
    try { out = await money.add(req.user, { amount, phone, label: saved ? saved.label : null, note }); }
    catch (e) { if (!(e instanceof payments.PaymentsUnavailable)) throw e; return bad(res, e.message.replace(/,? or pay with cash/, ''), 503); }
    req.auditExtra = { ref: out.tx_ref, phone }; res.json(out);
  }));
  // Cancelling and freezing are always one tap: the safe direction needs no proof.
  r.post('/admin/company/withdrawals/:id/cancel', ...boss, wrap(async (req, res) => { const w = await money.cancel(id(req), req.user.name); if (!w) return bad(res, 'It’s too late to cancel this one.', 409); req.auditExtra = { amount: w.amount, to: w.phone }; res.json({ ok: true }); }));
  r.post('/admin/company/withdrawals/:id/check', ...boss, mine, wrap(async (req, res) => { const w = await money.check(id(req)); if (!w) return bad(res, 'Not found.', 404); req.auditExtra = { status: w.status }; res.json({ ok: true, status: w.status }); }));
  r.post('/admin/company/withdrawals/:id/settle', ...boss, wrap(async (req, res) => {
    const st = (req.body || {}).status; if (!['paid', 'failed'].includes(st)) return bad(res, 'Choose paid or failed.');
    if (!(await stepup.ok(req, res, 'key'))) return;
    const w = await money.settle(id(req), st, req.user.name); if (!w) return bad(res, 'Only a withdrawal that Relworx hasn’t answered for a day can be settled by hand.', 409);
    req.auditExtra = { amount: w.amount, to: w.phone }; res.json({ ok: true });
  }));
  r.post('/admin/company/record', ...boss, wrap(async (req, res) => {
    const b = req.body || {}, amount = Number(b.amount), label = clean(b.label, 60), reason = clean(b.reason, 120), fee = b.fee ? Number(b.fee) : 0, into = b.way === 'in';
    if (!Number.isInteger(amount) || amount < 1 || amount > 1000000000) return bad(res, 'Enter the amount in UGX.');
    if (!Number.isInteger(fee) || fee < 0 || fee > amount) return bad(res, 'Check the fee.');
    if (label.length < 2) return bad(res, into ? 'Where did it come from?' : 'Which bank did it go to?');
    if (reason.length < 3) return bad(res, 'Write what it’s for.');
    if (!(await stepup.ok(req, res, 'key'))) return;
    const w = await money[into ? 'recordIn' : 'record'](req.user, { amount, label, reason, fee }); req.auditExtra = { id: w.id || w.tx_ref }; res.json({ ok: true });
  }));
  r.post('/admin/company/name', ...boss, few, wrap(async (req, res) => {   // whose number is this? (Relworx's name check)
    const phone = payouts.msisdn((req.body || {}).phone); if (!phone) return bad(res, 'Use an MTN or Airtel Uganda number.');
    const n = await payments.momoName(phone); if (n.invalid) return bad(res, 'This number isn’t registered for Mobile Money.');
    res.json({ phone, name: n.name });
  }));
  r.post('/admin/company/accounts', ...boss, few, wrap(async (req, res) => {
    const b = req.body || {}, phone = payouts.msisdn(b.phone), label = clean(b.label, 40);
    if (!phone) return bad(res, 'Use an MTN or Airtel Uganda number.');
    if (label.length < 2) return bad(res, 'Give it a name, for example Company MTN.');
    if (await db.one('SELECT id FROM company_accounts WHERE phone = $1 AND removed_at IS NULL', [phone])) return bad(res, 'This number is already saved.');
    const n = await payments.momoName(phone); if (n.invalid) return bad(res, 'This number isn’t registered for Mobile Money.');
    if (!(await stepup.ok(req, res, 'key'))) return;
    const a = await money.addAccount(req.user, { label, phone, holder: n.name }); req.auditExtra = { id: a.id, holder: n.name }; res.json({ ok: true, usableAt: a.usable_at });
  }));
  r.post('/admin/company/accounts/:id/remove', ...boss, wrap(async (req, res) => { const a = await money.removeAccount(id(req), req.user.name); if (!a) return bad(res, 'Already removed.', 404); req.auditExtra = { phone: a.phone }; res.json({ ok: true }); }));
  r.post('/admin/company/limit', ...boss, wrap(async (req, res) => {
    const v = Number((req.body || {}).limit);
    if (!Number.isInteger(v) || v < 0 || v > money.MAX_LIMIT) return bad(res, `Enter a limit up to UGX ${money.MAX_LIMIT.toLocaleString('en-US')}.`);
    const before = (await money.state()).limit;
    if (v > before && !(await stepup.ok(req, res, 'key'))) return;
    req.auditExtra = { before }; res.json(await money.setLimit(v, req.user.name));
  }));
  r.post('/admin/company/freeze', ...boss, wrap(async (req, res) => res.json(await money.freeze(req.user.name))));
  r.post('/admin/company/unfreeze', ...boss, wrap(async (req, res) => { if (await stepup.ok(req, res, 'key')) res.json(await money.unfreeze(req.user.name)); }));

  // ---------- Security ----------
  const sid = (s) => require('crypto').createHash('sha256').update(s).digest('hex').slice(0, 24);   // never show a real session id
  r.get('/admin/security', ...boss, wrap(async (req, res) => {
    const [keys, sess, alerts, people, me, state] = await Promise.all([stepup.keysOf(req.user.id),
      db.query(`SELECT s.id, s.device, s.ip, s.created_at, s.last_seen, u.id AS uid, u.name, u.staff_role FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE u.role = 'admin' AND NOT s.revoked AND s.created_at > NOW() - INTERVAL '12 hours' AND s.last_seen > NOW() - INTERVAL '30 minutes' ORDER BY s.last_seen DESC LIMIT 100`),
      db.query('SELECT id, text, created_at FROM staff_alerts ORDER BY id DESC LIMIT 30'),
      db.one(`SELECT COUNT(*) FILTER (WHERE staff_role = 'super')::int supers, COUNT(*)::int staff FROM users WHERE role = 'admin' AND NOT blocked AND deleted_at IS NULL`),
      db.one('SELECT backup_codes FROM users WHERE id = $1', [req.user.id]), money.state()]);
    res.json({ keys: keys.map(keyView), backupCodes: staff.backupLeft(me), supers: people.supers, staff: people.staff, frozenAt: state.frozenAt, frozenBy: state.frozenBy,
      sessions: sess.rows.map((s) => ({ id: sid(s.id), here: s.id === req.sid, name: s.name, role: staff.ROLES[s.staff_role] || 'Support', device: s.device, ip: s.ip, at: s.created_at, lastSeen: s.last_seen })),
      alerts: alerts.rows.map((a) => ({ id: a.id, text: a.text, at: a.created_at })), sms: sms.configured() });
  }));
  r.get('/admin/security/log', ...boss, few, wrap(async (req, res) => {
    const out = await staff.checkLog();
    if (!out.ok) await stepup.alert('The audit log was changed from outside Flytte Admin. Check it now.');
    res.json(out);
  }));
  r.post('/admin/security/sessions/:key/end', ...boss, wrap(async (req, res) => {
    const { rows } = await db.query("SELECT s.id, s.user_id, s.device, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.role = 'admin' AND NOT s.revoked");
    const s = rows.find((x) => sid(x.id) === req.params.key); if (!s) return bad(res, 'Already signed out.', 404);
    await endSessions({ id: s.user_id, role: 'admin' }, { only: s.id });
    req.auditExtra = { name: s.name, device: s.device }; res.json({ ok: true });
  }));

  // ---------- System: is everything Flytte depends on working? ----------
  const ping = async (url) => { const t = Date.now(); try { const x = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'Flytte (https://flytte.co)' } }); return { ok: x.ok, ms: Date.now() - t }; } catch { return { ok: false }; } };
  let seen = null, seenAt = 0;
  async function system() {
    if (seen && Date.now() - seenAt < 30e3) return seen;   // refreshes don't hammer the free map services
    const t = Date.now(); await db.one('SELECT 1 AS x'); const dbMs = Date.now() - t;
    const [balance, route, tiles, search, pay, size] = await Promise.all([payouts.balance().catch(() => null),
      ping('https://router.project-osrm.org/route/v1/driving/32.5825,0.3476;32.59,0.35?overview=false'), ping('https://tiles.openfreemap.org/planet'), ping((process.env.PHOTON_URL || 'https://photon.komoot.io').replace(/\/+$/, '') + '/api/?q=Kampala&limit=1'),
      db.one(`SELECT MAX(created_at) FILTER (WHERE status = 'successful') last, COUNT(*) FILTER (WHERE status = 'pending' AND created_at < NOW() - INTERVAL '10 minutes')::int stuck,
        COUNT(*) FILTER (WHERE status = 'successful' AND created_at > NOW() - INTERVAL '24 hours')::int good, COUNT(*) FILTER (WHERE status IN ('failed','expired') AND created_at > NOW() - INTERVAL '24 hours')::int failed FROM payments`),
      db.one('SELECT pg_database_size(current_database())::bigint n').catch(() => null)]);
    const set = (on, live) => (live ? (on ? 'on' : 'off') : on ? 'on' : 'test');
    seen = { checks: [
      { id: 'db', state: 'on', ms: dbMs, size: size ? Number(size.n) : null },
      { id: 'relworx', state: payments.relworx() ? (balance == null ? 'down' : 'on') : 'off', balance },
      { id: 'cards', state: payments.relworxCards && payments.relworxCards() ? 'on' : 'off' },
      { id: 'sms', state: set(sms.configured(), !sms.demo()) }, { id: 'email', state: set(email.configured(), !email.demo()) },
      { id: 'phonePush', state: require('./fcm').configured && require('./fcm').configured() ? 'on' : 'off' },
      { id: 'routes', state: route.ok ? 'on' : 'down', ms: route.ms }, { id: 'tiles', state: tiles.ok ? 'on' : 'down', ms: tiles.ms }, { id: 'search', state: search.ok ? 'on' : 'down', ms: search.ms },
      { id: 'errors', state: process.env.SENTRY_DSN ? 'on' : 'off' }],
    payments: { last: pay.last, stuck: pay.stuck, good: pay.good, failed: pay.failed }, upSeconds: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1048576), version: (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7) || null, at: new Date() };
    seenAt = Date.now(); return seen;
  }
  r.get('/admin/system', ...boss, wrap(async (req, res) => res.json(await system())));
};
