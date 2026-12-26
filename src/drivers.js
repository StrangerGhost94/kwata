// Driver tools: ride alerts on a locked phone (Web Push), acceptance and
// cancellation rates, trip bonuses, and document expiry reminders.
const webpush = require('web-push');
const db = require('./db');
const { getSettings } = require('./pricing');
const fcm = require('./fcm');

// ---------- Web Push ----------
// VAPID keys identify this server to the phone's push service. They come from
// VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY when set; otherwise they are made once and
// kept in the database so every restart (and every subscribed phone) keeps working.
let vapid = null;
async function vapidKeys() {
  if (vapid) return vapid;
  let pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    const row = await db.one("SELECT value FROM app_keys WHERE key = 'vapid'");
    if (row) ({ pub, priv } = JSON.parse(row.value));
    else {
      const k = webpush.generateVAPIDKeys();
      pub = k.publicKey; priv = k.privateKey;
      await db.query("INSERT INTO app_keys(key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify({ pub, priv })]);
      const again = await db.one("SELECT value FROM app_keys WHERE key = 'vapid'"); // another instance may have won the race
      ({ pub, priv } = JSON.parse(again.value));
    }
  }
  // Push services want a way to reach the sender: VAPID_CONTACT, else this app's own address.
  const site = process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '');
  const contact = process.env.VAPID_CONTACT || (/^https:\/\//.test(site) ? site : 'mailto:support@example.com');
  webpush.setVapidDetails(contact, pub, priv);
  vapid = { pub, priv };
  return vapid;
}

// sid: the sign-in on that phone, so signing it out also stops its alerts.
async function subscribe(userId, sub, sid = null) {
  const endpoint = String(sub && sub.endpoint || '');
  const keys = (sub && sub.keys) || {};
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !keys.p256dh || !keys.auth) return false;
  await db.query(`INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth, sid) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, sid = EXCLUDED.sid`,
  [userId, endpoint, String(keys.p256dh).slice(0, 200), String(keys.auth).slice(0, 100), sid]);
  return true;
}
async function unsubscribe(userId, endpoint) {
  await db.query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [userId, String(endpoint || '')]);
}
async function whoHasPush(ids) {
  const web = (await db.query('SELECT DISTINCT user_id FROM push_subscriptions WHERE user_id = ANY($1::int[])', [ids])).rows.map((r) => r.user_id);
  return new Set([...web, ...(fcm.configured() ? await fcm.whoHas(ids) : [])]);
}
async function hasPush(userId) {
  return !!(await db.one('SELECT 1 AS x FROM push_subscriptions WHERE user_id = $1 LIMIT 1', [userId])) || (fcm.configured() && await fcm.has(userId));
}

// Sends to every phone the user subscribed: Web Push for the web app, FCM for the store apps.
// Dead subscriptions are removed.
// `report` (an array) collects what each phone's push service answered, for "Send a test alert".
async function push(userId, payload, { ttl = 60, urgency = 'high', report = null } = {}) {
  const native = fcm.send(userId, payload, { ttl, urgency }).catch((e) => { console.error('fcm', e.message); return 0; });
  let rows;
  try { await vapidKeys(); rows = (await db.query('SELECT * FROM push_subscriptions WHERE user_id = $1', [userId])).rows; }
  catch (e) { console.error('push setup', e.message); return native; }
  let sent = await native;
  await Promise.all(rows.map(async (r) => {
    try {
      await webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, JSON.stringify(payload), { TTL: ttl, urgency });
      sent++;
      if (report) report.push({ ok: true });
    } catch (e) {
      // Gone (404/410), or made with keys this server no longer has (401/403, e.g. after the keys
      // changed): the link is dead either way. Remove it so the app sets up a fresh one.
      const dead = [401, 403, 404, 410].includes(e.statusCode);
      if (dead) await db.query('DELETE FROM push_subscriptions WHERE id = $1', [r.id]).catch(() => {});
      if (!dead || e.statusCode === 401 || e.statusCode === 403) console.error('push failed', e.statusCode || '', e.message);
      if (report) report.push({ ok: false, status: e.statusCode || 0, dead });
    }
  }));
  return sent;
}

// ---------- Acceptance and cancellation ----------
// kinds: offer_accepted, offer_declined, offer_missed, driver_cancelled, no_show
function logEvent(driverId, tripId, kind) {
  return db.query('INSERT INTO driver_events(driver_id, trip_id, kind) VALUES ($1,$2,$3)', [driverId, tripId || null, kind]).catch((e) => console.error('driver event', e.message));
}

async function stats(driverId, days = 30) {
  const r = await db.one(`SELECT
      COUNT(*) FILTER (WHERE kind = 'offer_accepted')::int AS accepted,
      COUNT(*) FILTER (WHERE kind = 'offer_declined')::int AS declined,
      COUNT(*) FILTER (WHERE kind = 'offer_missed')::int AS missed,
      COUNT(*) FILTER (WHERE kind = 'driver_cancelled')::int AS cancelled
    FROM driver_events WHERE driver_id = $1 AND created_at > NOW() - ($2 || ' days')::interval`, [driverId, String(days)]);
  const offers = r.accepted + r.declined + r.missed;
  return {
    days, offers, accepted: r.accepted, declined: r.declined, missed: r.missed, cancelled: r.cancelled,
    acceptanceRate: offers ? Math.round((r.accepted / offers) * 100) : null,
    cancellationRate: r.accepted ? Math.round((r.cancelled / r.accepted) * 100) : null,
  };
}

// ---------- Bonuses ----------
// Periods follow Kampala time: a day runs midnight to midnight, a week Monday to Sunday.
const KLA = 3 * 3600e3;
function periodOf(kind, now = Date.now()) {
  const local = new Date(now + KLA);
  const day = local.toISOString().slice(0, 10);
  if (kind === 'day') {
    const start = Date.parse(day + 'T00:00:00Z') - KLA;
    return { key: day, start: new Date(start), end: new Date(start + 86400e3) };
  }
  const dow = (local.getUTCDay() + 6) % 7; // Monday = 0
  const start = Date.parse(day + 'T00:00:00Z') - KLA - dow * 86400e3;
  return { key: 'W' + new Date(start + KLA).toISOString().slice(0, 10), start: new Date(start), end: new Date(start + 7 * 86400e3) };
}

const liveBonuses = (s) => s.bonuses.filter((x) => x.active && x.reward > 0).map((b) => ({ b, p: periodOf(b.period) }));
// Trips finished today and this week, in one query. q: db, or the open transaction.
async function periodTrips(q, driverId) {
  const day = periodOf('day'), week = periodOf('week');
  const c = await q.one("SELECT COUNT(*) FILTER (WHERE completed_at >= $2 AND completed_at < $3)::int AS day, COUNT(*) FILTER (WHERE completed_at >= $4 AND completed_at < $5)::int AS week FROM trips WHERE driver_id = $1 AND status = 'completed' AND completed_at >= $4",
    [driverId, day.start, day.end, week.start, week.end]);
  return (kind) => (kind === 'day' ? c.day : c.week);
}

async function bonusProgress(driverId) {
  const list = liveBonuses(await getSettings());
  if (!list.length) return [];
  const [done, { rows }] = await Promise.all([periodTrips(db, driverId),
    db.query('SELECT bonus_id, period_key FROM bonus_payouts WHERE driver_id = $1 AND period_key = ANY($2)', [driverId, [...new Set(list.map((x) => x.p.key))]])]);
  const got = new Set(rows.map((r) => `${r.bonus_id}|${r.period_key}`));
  return list.map(({ b, p }) => ({ id: b.id, title: b.title, trips: b.trips, reward: b.reward, period: b.period, done: Math.min(done(b.period), b.trips), paid: got.has(`${b.id}|${p.key}`), endsAt: p.end }));
}

// Called inside the completion transaction. Pays any bonus whose target was just reached.
async function payBonuses(t, driverId) {
  const list = liveBonuses(await getSettings()), paid = [];
  if (!list.length) return paid;
  const done = await periodTrips(t, driverId);
  for (const { b, p } of list) {
    if (done(b.period) < b.trips) continue;
    const row = await t.one('INSERT INTO bonus_payouts(driver_id, bonus_id, period_key, amount) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING amount', [driverId, b.id, p.key, b.reward]);
    if (!row) continue; // already paid this period
    await t.query('UPDATE drivers SET earnings_balance = earnings_balance + $1 WHERE user_id = $2', [b.reward, driverId]);
    await t.query("INSERT INTO transactions(user_id, type, amount, note) VALUES ($1,'bonus',$2,$3)", [driverId, b.reward, `Bonus: ${b.title}`]);
    paid.push({ title: b.title, reward: b.reward });
  }
  return paid;
}

// ---------- Documents ----------
const EXPIRING_KINDS = ['license', 'insurance'];
async function docAlerts(driverId) {
  const s = await getSettings();
  const { rows } = await db.query("SELECT kind, expires_on FROM driver_docs WHERE user_id = $1 AND expires_on IS NOT NULL", [driverId]);
  const today = new Date(Date.now() + KLA).toISOString().slice(0, 10);
  return rows.map((r) => {
    const exp = r.expires_on instanceof Date ? r.expires_on.toISOString().slice(0, 10) : String(r.expires_on).slice(0, 10);
    const days = Math.round((Date.parse(exp) - Date.parse(today)) / 86400e3);
    return { kind: r.kind, expiresOn: exp, days, expired: days < 0, soon: days >= 0 && days <= s.drivers.docReminderDays };
  }).filter((x) => x.expired || x.soon);
}

// The most commission a driver can owe from cash trips before new cash trips pause (0 = no limit):
// by vehicle, and lower for a driver approved in the last newDays. `d` needs vehicle_type and approved_at.
function debtLimit(s, d) {
  const c = s.drivers || {};
  const byType = d.vehicle_type === 'boda' ? c.debtBoda : c.debtCar;
  const fresh = c.debtNew > 0 && c.newDays > 0 && d.approved_at && Date.now() - new Date(d.approved_at).getTime() < c.newDays * 86400e3;
  if (!fresh) return byType || 0;
  return byType > 0 ? Math.min(byType, c.debtNew) : c.debtNew;
}
const isNewDriver = (s, d) => { const c = s.drivers || {}; return !!(c.newDays > 0 && d.approved_at && Date.now() - new Date(d.approved_at).getTime() < c.newDays * 86400e3); };

module.exports = { debtLimit, isNewDriver, vapidKeys, subscribe, unsubscribe, hasPush, whoHasPush, push, logEvent, stats, bonusProgress, payBonuses, periodOf, docAlerts, EXPIRING_KINDS };
