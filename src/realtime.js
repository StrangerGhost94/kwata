// Real-time layer: driver locations, trip offers (dispatch) and live updates.
const { Server } = require('socket.io');
const crypto = require('crypto');
const SALT = crypto.randomBytes(8).toString('hex');
const anonId = (id) => crypto.createHash('sha1').update(SALT + id).digest('hex').slice(0, 10);
const db = require('./db');
const auth = require('./auth');
const { getSettings, haversineKm } = require('./pricing');
const dtools = require('./drivers');
const night = require('./nightshare');
const review = require('./review');
const talk = require('./talk');
const liveActivity = require('./liveactivity');
const payments = require('./payments');
const ledger = require('./ledger');
const AWAY_MS = 15 * 60e3; // a locked phone with ride alerts stays online this long

let io;
const drivers = new Map(); // userId -> live state
const offers = new Map();  // tripId -> { tried:Set, current, timer }

const ACTIVE = ['accepted', 'arrived', 'in_progress'];

// Many trips in one query, in the order asked for. Lists must use this, never loadTrip in a loop:
// a query per row makes a screen slower with every trip somebody takes (test/queries.js checks it).
async function loadTrips(ids) {
  ids = ids.map(Number);
  if (!ids.length) return [];
  const { rows } = await db.query(`
    SELECT t.*,
      r.name AS rider_name, r.phone AS rider_phone, r.emergency_contact AS rider_ec, r.rating_sum AS r_rs, r.rating_count AS r_rc,
      d.name AS driver_name, d.phone AS driver_phone, d.rating_sum AS d_rs, d.rating_count AS d_rc,
      dv.plate, dv.vehicle_make, dv.vehicle_color, dv.vehicle_type,
      COALESCE(dn.n, 0) AS d_trips, COALESCE(rn.n, 0) AS r_trips,
      (SELECT dd.created_at FROM driver_docs dd WHERE dd.user_id = t.driver_id AND dd.kind = 'photo') AS d_photo,
      (SELECT json_build_object('ref', p.tx_ref, 'phone', p.phone, 'status', p.status, 'message', p.message, 'provider', p.provider, 'age', EXTRACT(EPOCH FROM NOW() - p.created_at)) FROM payments p WHERE p.trip_id = t.id AND p.purpose = 'trip' ORDER BY p.created_at DESC LIMIT 1) AS pay_last,
      EXISTS (SELECT 1 FROM errand_receipts er WHERE er.trip_id = t.id) AS has_receipt,
      EXISTS (SELECT 1 FROM driver_docs dd WHERE dd.user_id = t.driver_id AND dd.kind = 'national_id') AS d_has_id,
      EXISTS (SELECT 1 FROM driver_docs dd WHERE dd.user_id = t.driver_id AND dd.kind = 'license') AS d_has_permit,
      (SELECT dd.expires_on FROM driver_docs dd WHERE dd.user_id = t.driver_id AND dd.kind = 'license') AS d_permit_exp,
      dv.status AS d_status, dv.created_at AS d_since,
      fs.people AS split_people, fs.paid AS split_paid, fs.share AS split_share, fs.token AS split_token
    FROM trips t
    JOIN users r ON r.id = t.rider_id
    LEFT JOIN users d ON d.id = t.driver_id
    LEFT JOIN drivers dv ON dv.user_id = t.driver_id
    LEFT JOIN fare_splits fs ON fs.trip_id = t.id
    LEFT JOIN (SELECT driver_id, COUNT(*)::int AS n FROM trips WHERE status = 'completed' AND driver_id IN (SELECT driver_id FROM trips WHERE id = ANY($1::int[])) GROUP BY driver_id) dn ON dn.driver_id = t.driver_id
    LEFT JOIN (SELECT rider_id, COUNT(*)::int AS n FROM trips WHERE status = 'completed' AND rider_id IN (SELECT rider_id FROM trips WHERE id = ANY($1::int[])) GROUP BY rider_id) rn ON rn.rider_id = t.rider_id
    WHERE t.id = ANY($1::int[])`, [ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}
const loadTrip = async (id) => (await loadTrips([id]))[0] || null;

const rating = (s, c) => (c ? Math.round((s / c) * 10) / 10 : null);

// What riders are shown about a driver's checks. "ID checked": a National ID is on file and the Flytte
// team approved the driver. "Permit valid": a driving permit is on file and its expiry date hasn't passed.
function driverChecks(t) {
  const approved = t.d_status === 'approved';
  const exp = t.d_permit_exp ? new Date(t.d_permit_exp) : null;
  const today = new Date(new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10));   // Kampala's date, not UTC's
  return {
    id: approved && !!t.d_has_id,
    permit: approved && !!t.d_has_permit && (!exp || exp >= today),
    since: t.d_since ? new Date(t.d_since).toISOString().slice(0, 7) : null,   // "2026-10"
  };
}

// role: 'rider' | 'driver' | 'admin' | 'public'
function view(t, role) {
  if (!t) return null;
  const live = t.driver_id ? drivers.get(t.driver_id) : null;
  const v = {
    id: t.id, service: t.service, status: t.status,
    pickup: { lat: t.pickup_lat, lng: t.pickup_lng, address: t.pickup_address },
    drop: { lat: t.drop_lat, lng: t.drop_lng, address: t.drop_address },
    stops: t.stops ? JSON.parse(t.stops) : [],
    distanceKm: t.distance_km, durationMin: t.duration_min,
    fare: t.fare, paymentMethod: t.payment_method, paymentStatus: t.payment_status, cashState: t.cash_state || null,
    parcel: t.parcel ? JSON.parse(t.parcel) : null, notes: t.notes,
    errand: t.errand ? { ...JSON.parse(t.errand), goodsTotal: t.goods_total ?? null, receipt: !!t.has_receipt } : null,
    createdAt: t.created_at, searchStartedAt: t.search_started_at || t.created_at, acceptedAt: t.accepted_at, startedAt: t.started_at, completedAt: t.completed_at,
    cancelledBy: t.cancelled_by, cancelReason: t.cancel_reason === 'no_show' ? 'no_show' : undefined, noShowFee: t.no_show_fee || 0, cancelFee: t.cancel_fee || 0,
    arrivedAt: t.arrived_at || null,
    // What the rider pays in all: the fare less any discount, plus the goods on an errand.
    discount: t.discount || 0, payable: t.fare - (t.discount || 0) + (t.goods_total || 0), goodsTotal: t.goods_total || 0, promoLabel: t.promo_label || null,
    tip: t.tip || 0, tipMethod: t.tip_method || null,
    prepaid: t.prepaid > 0,   // Mobile Money already paid: nobody collects anything
    scheduledFor: t.scheduled_for || null, womanDriver: !!t.woman_driver,
    passenger: t.passenger ? JSON.parse(t.passenger) : null,
    school: t.plan_id ? { leg: t.plan_leg } : null,
    driver: t.driver_id ? {
      id: t.driver_id, name: t.driver_name, rating: rating(t.d_rs, t.d_rc), trips: t.d_trips,
      photo: t.d_photo ? `/api/drivers/${t.driver_id}/photo?v=${new Date(t.d_photo).getTime()}` : null, // a newly approved photo shows straight away
      plate: t.plate, vehicle: [t.vehicle_color, t.vehicle_make].filter(Boolean).join(' '), vehicleType: t.vehicle_type,
      location: live && live.lat ? { lat: live.lat, lng: live.lng, heading: live.heading } : null,
      checks: driverChecks(t),
    } : null,
  };
  if (role === 'public') {
    v.rider = { name: (t.rider_name || '').split(' ')[0] };
    delete v.fare; delete v.prepaid; delete v.paymentMethod; delete v.paymentStatus; delete v.cashState; delete v.parcel; delete v.notes; delete v.errand; delete v.goodsTotal;
    delete v.discount; delete v.payable; delete v.promoLabel; delete v.tip; delete v.tipMethod; delete v.noShowFee; delete v.cancelFee;
    if (v.passenger) v.rider = { name: String(v.passenger.name).split(' ')[0] };
    delete v.passenger;
    if (v.driver) v.driver = { name: t.driver_name, plate: t.plate, vehicle: v.driver.vehicle, vehicleType: t.vehicle_type, photo: v.driver.photo, location: v.driver.location, checks: v.driver.checks };
    return v;
  }
  v.rider = { id: t.rider_id, name: t.rider_name, rating: rating(t.r_rs, t.r_rc), trips: t.r_trips };
  // Phone numbers are only shared while the trip is live.
  const live2 = ACTIVE.includes(t.status);
  if (role === 'rider') {
    if (t.pickup_orig_lat != null) v.pickupBooked = { lat: t.pickup_orig_lat, lng: t.pickup_orig_lng };   // before the rider moved it
    v.pin = t.pin; v.shareToken = t.share_token; v.riderRated = t.rider_rating != null; v.myStars = t.rider_rating || null;
    v.dropCode = t.drop_code || null; v.pointsEarned = t.points_earned || 0;
    v.split = t.split_token ? { people: t.split_people, paid: t.split_paid, share: t.split_share, token: t.split_token } : null;
    if (v.driver && live2) v.driver.phone = t.driver_phone;
    v.nightShare = nightView(t);
    v.payPrompt = payments.promptState(t);
    if (t.status === 'awaiting_payment') v.toPay = ledger.holdAmount(t);   // the fare, plus an errand's budget
    v.backToWallet = t.prepaid_back || 0;
    if (t.cancel_reason === 'Not paid') v.notPaid = true;
  }
  if (role === 'driver') {
    v.commission = t.commission; v.earning = t.fare - t.commission; v.driverRated = t.driver_rating != null;
    v.shareToken = t.share_token; // drivers can share their trip with family too
    if (live2) v.rider.phone = t.rider_phone;
    // Booked for someone else: the driver meets and calls the passenger.
    if (v.passenger) { v.bookedBy = v.rider.name; v.rider = { ...v.rider, name: v.passenger.name, phone: live2 ? v.passenger.phone : undefined }; }
    v.needsDropCode = !!t.drop_code;
    const pp = payments.promptState(t);
    v.payPrompt = pp && { state: pp.state };   // never the rider's payment number
  }
  if (role === 'admin') {
    v.commission = t.commission; v.pin = undefined; v.refunded = t.refunded || 0;
    v.adminCancelReason = t.cancelled_by === 'admin' ? t.cancel_reason : undefined;
    v.rider.phone = t.rider_phone; if (v.driver) v.driver.phone = t.driver_phone;
  }
  return v;
}

// Night-time sharing as the rider sees it on the trip screen: how it went, and the same message ready
// to send on WhatsApp in one tap when it wasn't texted.
function nightView(t) {
  if (!t.night_share_status) return null;
  const contact = t.rider_ec || null;
  const out = { status: t.night_share_status, reason: t.night_share_reason || null, at: t.night_share_at || null, opened: !!t.night_share_opened_at, contact };
  if (t.night_share_status !== 'sms' && contact && ACTIVE.includes(t.status)) {
    out.text = night.message(t);
    out.whatsapp = night.waLink(contact, out.text);
  }
  return out;
}

// ---------- Rider alerts ----------
// Key moments reach the rider's lock screen when Flytte isn't on screen. Each moment is sent once.
const riderVisible = new Map();          // userId -> app on screen
const riderSent = new Map();             // tripId -> Set of moments already pushed
const recentCids = new Map();            // messages just sent, by the sender's own id
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'Your driver';
function riderAway(userId) {
  const room = io && io.sockets.adapter.rooms.get(`user:${userId}`);
  return !room || riderVisible.get(userId) === false;
}
function riderAlert(t, moment) {
  if (moment === 'near' && t.accepted_at && Date.now() - new Date(t.accepted_at).getTime() < 90e3) return; // already close when accepted
  let sent = riderSent.get(t.id);
  if (!sent) { sent = new Set(); riderSent.set(t.id, sent); }
  if (sent.has(moment)) return;
  sent.add(moment);
  // School runs: the parent hears every step, even with the app open (they're often not the one riding).
  if (t.plan_id) return schoolAlert(t, moment);
  if (!riderAway(t.rider_id)) return;
  const who = ['parcel', 'errand'].includes(t.service) ? 'courier' : 'driver';
  const name = firstName(t.driver_name), plate = t.plate ? ` · ${t.plate}` : '';
  const msg = {
    accepted: [`${name} is on the way`, `${[t.vehicle_color, t.vehicle_make].filter(Boolean).join(' ') || 'Your ' + who}${plate}`],
    near: [`${name} is almost here`, `Head to your pickup point${plate}`],
    arrived: [`${name} has arrived`, `Meet your ${who} at the pickup${plate}`],
    completed: [t.service === 'parcel' ? 'Parcel delivered' : 'You’ve arrived', 'Thanks for riding with Flytte. Tap to rate your trip.'],
    driver_cancelled: [`Your ${who} cancelled`, 'Open Flytte to request again.'],
    no_drivers: ['No drivers available', 'Open Flytte to try again.'],
    night_share: [`Send your trip to ${night.pretty(t.rider_ec)}`, 'It wasn’t texted. Tap to send your driver, plate and live link on WhatsApp.'],
  }[moment];
  if (!msg) return;
  dtools.push(t.rider_id, { app: 'rider', type: moment, tag: `trip-${t.id}`, title: msg[0], body: msg[1], tripId: t.id }, { ttl: moment === 'completed' ? 3600 : 600, urgency: 'high' }).catch(() => {});
}

function schoolAlert(t, moment) {
  const p = t.passenger ? JSON.parse(t.passenger) : {};
  const child = p.name || 'Your child', name = firstName(t.driver_name), plate = t.plate ? ` · ${t.plate}` : '';
  const toSchool = t.plan_leg === 'morning';
  const msg = {
    accepted: [`${name} is coming for ${child}`, `${[t.vehicle_color, t.vehicle_make].filter(Boolean).join(' ') || 'School run'}${plate}`],
    arrived: [`${name} is at the ${toSchool ? 'pickup' : 'school'} for ${child}`, toSchool ? 'Bring them out to the car' : 'The school gives the driver the handover code'],
    started: [`${child} is on the way ${toSchool ? 'to school' : 'home'}`, `With ${name}${plate}. Tap to follow live.`],
    completed: [toSchool ? `${child} is at school` : `${child} is home`, toSchool ? `Handed over at ${String(t.drop_address || 'school').split(',')[0]} with the school’s code.` : 'Dropped off with your code. Tap to rate the ride.'],
    driver_cancelled: [`The driver for ${child} cancelled`, 'We’re finding another vetted driver now.'],
    no_drivers: [`No driver found for ${child}’s school run`, 'Open Flytte to try again, or call us.'],
  }[moment];
  if (!msg) return;
  notify(t.rider_id, 'toast', { text: `${msg[0]}. ${msg[1]}` });
  dtools.push(t.rider_id, { app: 'rider', type: moment, tag: `trip-${t.id}`, title: msg[0], body: msg[1], tripId: t.id }, { ttl: 3600, urgency: 'high' }).catch(() => {});
}

// Someone's app isn't on their screen (or isn't open at all).
const connected = (userId) => io.sockets.adapter.rooms.has(`user:${userId}`);
function away(t, userId) {
  if (userId === t.rider_id) return riderAway(userId);
  const d = drivers.get(userId);
  return !connected(userId) || !d || d.visible === false;
}
// A chat message reaches the other person's lock screen when Flytte isn't on their screen.
function chatAlert(t, m, tag) {
  const toRider = m.from === 'driver', to = toRider ? t.rider_id : t.driver_id;
  if (review.isDemo(to) || !away(t, to)) return;
  const text = m.kind === 'missed' ? `Missed call from ${m.name}` : m.kind === 'pickup' ? `Pickup moved: ${m.text}` : m.kind === 'spot' ? `Sent you their exact spot: ${m.text}` : m.text;
  dtools.push(to, { app: toRider ? 'rider' : 'driver', type: 'chat', tag: tag || `chat-${t.id}`, title: m.kind === 'missed' ? 'Flytte' : m.name, body: text.slice(0, 160), tripId: t.id }, { ttl: 900, urgency: 'high' }).catch(() => {});
}
// A call rings on a locked phone too. True when at least one phone was sent the alert.
async function callAlert(t, fromRole, name) {
  const toRider = fromRole === 'driver', to = toRider ? t.rider_id : t.driver_id;
  if (review.isDemo(to) || !away(t, to)) return false;
  const n = await dtools.push(to, { app: toRider ? 'rider' : 'driver', type: 'call', tag: `call-${t.id}`, title: `${name} is calling`, body: `Your ${toRider ? 'driver' : 'customer'}. Tap to answer in Flytte.`, tripId: t.id }, { ttl: 35, urgency: 'high' }).catch(() => 0);
  return n > 0;
}
// Saves a message on the trip and shows it to both people.
async function say(t, userId, { kind = 'text', text, lat = null, lng = null, cid }, tag) {
  const from = t.rider_id === userId ? 'rider' : 'driver';
  const u = await db.one('SELECT name FROM users WHERE id = $1', [userId]);
  const row = await db.one('INSERT INTO trip_messages(trip_id, sender, name, body, kind, lat, lng) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, created_at', [t.id, from, firstName(u && u.name), text, kind, lat, lng]);
  const m = { id: row.id, tripId: t.id, from, name: firstName(u && u.name), text, kind, lat, lng, at: new Date(row.created_at).toISOString(), cid };
  notify(t.rider_id, 'chat:message', m);
  notify(t.driver_id, 'chat:message', m);
  chatAlert(t, m, tag);
  return m;
}

function nightShareAlert(t) { riderAlert(t, 'night_share'); }

async function broadcast(tripId) {
  const t = await loadTrip(tripId);
  if (!t) return null;
  if (t.merchant) { /* a shop's delivery: the shop follows it on its Business page, not as its own trip */ }
  else if (t.status === 'accepted') riderAlert(t, 'accepted');
  else if (t.status === 'arrived') riderAlert(t, 'arrived');
  else if (t.status === 'in_progress' && t.plan_id) riderAlert(t, 'started');
  else if (t.status === 'completed') riderAlert(t, 'completed');
  else if (t.status === 'no_drivers') riderAlert(t, 'no_drivers');
  else if (t.status === 'cancelled' && t.cancelled_by === 'driver') riderAlert(t, 'driver_cancelled');
  if (['completed', 'cancelled', 'no_drivers'].includes(t.status)) setTimeout(() => riderSent.delete(t.id), 30 * 60e3);
  else if (t.status === 'requested') riderSent.delete(t.id);   // re-requested after a driver cancelled
  if (!ACTIVE.includes(t.status)) talk.tripOver(t.id);
  const ld = t.driver_id && drivers.get(t.driver_id);
  if (ld && ld.tripId === t.id) { ld.tripStatus = t.status; ld.drop = { lat: t.drop_lat, lng: t.drop_lng }; ld.pickup = { lat: t.pickup_lat, lng: t.pickup_lng }; ld.trip = t; }
  if (!t.merchant) liveActivity.onTrip(t, ld);   // the trip on the rider's iPhone lock screen
  if (!t.merchant) io.to(`user:${t.rider_id}`).emit('trip:update', view(t, 'rider'));
  if (t.driver_id) io.to(`user:${t.driver_id}`).emit('trip:update', view(t, 'driver'));
  io.to(`share:${t.id}`).emit('trip:update', view(t, 'public'));
  io.to('admin').emit('admin:trip', view(t, 'admin'));
  return t;
}

function notify(userId, event, payload) {
  io.to(`user:${userId}`).emit(event, payload);
}

// ---------- Dispatch ----------
// Drivers looking at another trip's offer right now. Each driver is asked about one trip at a time.
function heldDrivers(tripId) {
  const held = new Set();
  for (const [tid, st] of offers) if (tid !== tripId && st.current) held.add(st.current);
  return held;
}

async function candidates(trip, tried) {
  const s = await getSettings();
  const pickup = { lat: trip.pickup_lat, lng: trip.pickup_lng };
  const drop = { lat: trip.drop_lat, lng: trip.drop_lng };
  const list = [];
  for (const [id, d] of drivers) {
    if (!d.online || !d.lat || tried.has(id) || id === trip.rider_id) continue;
    // App review: demo trips only ever go between the review and demo accounts, never to or from real people.
    if (review.isDemo(id) !== review.isDemo(trip.rider_id)) continue;
    if (d.bot) review.placeBot(d, pickup);
    if (!d.services.includes(trip.service)) continue;
    if (trip.woman_driver && !d.woman) continue;   // the rider asked for a woman driver
    if (trip.plan_id && !d.school) continue;       // school runs: only drivers the team has vetted for children
    const connected = d.bot || !!io.sockets.adapter.rooms.get(`user:${id}`);
    // Phone locked or app in the background: still reachable through a ride alert, for a while.
    const reachable = connected || (d.away && d.push && d.updatedAt && Date.now() - d.updatedAt < AWAY_MS);
    if (!reachable) continue;
    let km = haversineKm(pickup, d), queued = false;
    if (d.busy) {
      // Next trip lined up: only when the current trip is nearly over and ends near this pickup.
      if (!s.drivers.queueNext || d.queuedTripId || d.tripStatus !== 'in_progress' || !d.drop) continue;
      const left = haversineKm(d, d.drop), gap = haversineKm(d.drop, pickup);
      if (left > 2 || gap > 2) continue;
      km = left + gap; queued = true;
    }
    if (km > s.dispatchRadiusKm) continue;
    if (d.home) {
      // Heading home: the trip must take the driver closer to home, without a big detour to the pickup.
      const now = haversineKm(d, d.home);
      if (!(haversineKm(drop, d.home) <= now - 1 && haversineKm(pickup, d.home) <= now + 2)) continue;
    }
    list.push({ id, km, queued, away: !connected || d.visible === false });
  }
  // Commission owed on cash trips: past the limit, a driver gets no new cash trips until they pay.
  if (trip.payment_method === 'cash' && list.length) {
    const ids = list.map((x) => x.id);
    const { debtLimit } = require('./drivers');
    const { rows } = await db.query(`SELECT user_id, earnings_balance, vehicle_type, approved_at FROM drivers WHERE user_id IN (${ids.map((_, i) => '$' + (i + 1)).join(',')})`, ids);
    const owing = new Set(rows.filter((r) => { const lim = debtLimit(s, r); return lim > 0 && r.earnings_balance <= -lim; }).map((r) => r.user_id));
    for (let i = list.length - 1; i >= 0; i--) if (owing.has(list[i].id)) list.splice(i, 1);
  }
  // Free drivers first, then by distance. A school run goes to the child's usual driver first.
  list.sort((a, b) => (a.queued - b.queued) || (a.km - b.km));
  if (trip.plan_id) {
    const p = await db.one('SELECT preferred_driver_id FROM ride_plans WHERE id = $1', [trip.plan_id]);
    const i = p && p.preferred_driver_id ? list.findIndex((x) => x.id === p.preferred_driver_id) : -1;
    if (i > 0) list.unshift(...list.splice(i, 1));
  }
  return list;
}

const SEARCH_SECS = 180, RETRY_MS = 8000;
// A driver is free to be asked again (declined, let it pass, or the rider cancelled): riders already
// waiting are tried now instead of at their next retry.
function wakeWaiting() {
  setImmediate(() => {
    for (const [id, st] of offers) if (!st.current && !st.working && st.timer) dispatch(id).catch(console.error);
  });
}
// Finds the next driver for a waiting trip. A trip is only worked on by one call at a time, and if one
// fails (a database hiccup, say) the search picks up again by itself.
async function dispatch(tripId, excludeDriverId) {
  let state = offers.get(tripId);
  if (!state) { state = { tried: new Set(), current: null, timer: null, exclude: excludeDriverId }; offers.set(tripId, state); }
  else if (excludeDriverId) state.exclude = excludeDriverId;
  if (state.working) return;
  state.working = true;
  try { await dispatchStep(tripId, state); } catch (e) {
    clearTimeout(state.timer); state.current = null;
    if (offers.get(tripId) === state) state.timer = setTimeout(() => dispatch(tripId).catch(console.error), 5000);
    throw e;
  } finally { state.working = false; }
}

async function dispatchStep(tripId, state) {
  clearTimeout(state.timer);
  const trip = await db.one('SELECT * FROM trips WHERE id = $1', [tripId]);
  if (!trip || trip.status !== 'requested') return clearOffer(tripId);
  if (state.exclude) state.tried.add(state.exclude);

  const s = await getSettings();
  const found = await candidates(trip, state.tried);
  const full = found.length ? await loadTrip(tripId) : null;
  if (offers.get(tripId) !== state) return;   // cancelled while we were looking
  // From here to `state.current = ...` nothing waits, so two trips can never pick the same driver.
  const held = heldDrivers(tripId);
  const list = found.filter((x) => !held.has(x.id));
  if (!list.length) {
    // Nobody free right now. Keep searching for up to 3 minutes, then give up. The clock restarts when
    // a driver cancels, so a rider isn't dropped because of how long ago they booked.
    const age = (Date.now() - new Date(trip.search_started_at || trip.created_at).getTime()) / 1000;
    if (age > SEARCH_SECS) {
      clearOffer(tripId);
      await db.query("UPDATE trips SET status = 'no_drivers' WHERE id = $1 AND status = 'requested'", [tripId]);
      await db.tx((tx) => ledger.releaseHold(tx, tripId));   // paid by Mobile Money: back to the wallet
      await broadcast(tripId);
      return;
    }
    state.current = null;
    if (!state.retryAt) state.retryAt = Date.now() + RETRY_MS;   // kept when woken early, so everyone does get asked again
    state.timer = setTimeout(() => {
      state.retryAt = null;
      state.tried.clear(); // give everyone another chance
      if (state.exclude) state.tried.add(state.exclude);
      dispatch(tripId).catch(console.error);
    }, Math.max(0, state.retryAt - Date.now()));
    return;
  }

  const next = list[0];
  state.tried.add(next.id);
  state.current = next.id;
  // A driver reached through a ride alert needs a little longer to unlock the phone.
  const secs = next.away ? Math.max(s.offerTimeoutSec, 40) : s.offerTimeoutSec;
  const offer = { ...view(full, 'driver'), pickupKm: Math.round(next.km * 10) / 10, expiresIn: secs, queued: next.queued };
  offer.earning = full.fare - Math.round((full.fare * s.commissionPct) / 100);
  delete offer.rider.phone;
  // Optional: hide where the trip goes until the driver accepts, so trips aren't picked by destination.
  if (s.drivers && s.drivers.showDestination === false) offer.drop = { hidden: true };
  state.offer = offer; state.expiresAt = Date.now() + secs * 1000;
  notify(next.id, 'trip:offer', offer);
  const d = drivers.get(next.id);
  if (d && d.bot) review.botOffer(tripId);
  if (d && d.push && next.away) {
    const what = full.service === 'parcel' ? 'delivery' : full.service === 'errand' ? 'errand' : 'ride';
    dtools.push(next.id, {
      type: 'offer', tripId, tag: `offer-${tripId}`,
      title: `New ${what} request · UGX ${offer.earning.toLocaleString()}`,
      body: `${offer.pickupKm} km away · ${String(full.pickup_address || 'Pickup').split(',')[0]} → ${String(full.drop_address || 'Destination').split(',')[0]}. Open within ${secs} seconds.`,
    }, { ttl: secs }).catch(() => {});
  }
  state.timer = setTimeout(() => {
    state.current = null;
    notify(next.id, 'trip:offer_expired', { id: tripId });
    dtools.logEvent(next.id, tripId, 'offer_missed');
    dispatch(tripId).catch(console.error).finally(wakeWaiting);
  }, secs * 1000);
}

function clearOffer(tripId) {
  const st = offers.get(tripId);
  if (st) {
    clearTimeout(st.timer);
    if (st.current) notify(st.current, 'trip:offer_expired', { id: tripId });
  }
  offers.delete(tripId);
  if (st && st.current) wakeWaiting();
}

async function respond(driverId, tripId, accept) {
  const st = offers.get(tripId);
  if (!st || st.current !== driverId) return { ok: false, error: 'This request is no longer available.' };
  clearTimeout(st.timer);
  dtools.logEvent(driverId, tripId, accept ? 'offer_accepted' : 'offer_declined');
  if (!accept) { st.current = null; dispatch(tripId).catch(console.error).finally(wakeWaiting); return { ok: true }; }

  const row = await db.one(
    "UPDATE trips SET driver_id = $1, status = 'accepted', accepted_at = NOW() WHERE id = $2 AND status = 'requested' RETURNING id, rider_id",
    [driverId, tripId]
  );
  offers.delete(tripId);
  if (!row) return { ok: false, error: 'Rider cancelled this request.' };
  io.in(`user:${row.rider_id}`).socketsJoin(`trip:${tripId}`);
  io.in(`user:${driverId}`).socketsJoin(`trip:${tripId}`);
  const d = drivers.get(driverId);
  if (d) {
    if (d.busy && d.tripId && d.tripId !== tripId) d.queuedTripId = tripId; // lined up after the current trip
    else { d.busy = true; d.tripId = tripId; d.tripStatus = 'accepted'; }
  }
  await broadcast(tripId);
  return { ok: true };
}

// A trip ended or was cancelled. If it was the lined-up next trip, only that is cleared;
// if it was the current trip, the lined-up one (if any) becomes current.
function setDriverFree(driverId, tripId) {
  const d = drivers.get(driverId);
  if (!d) return;
  if (tripId && d.queuedTripId === tripId) { d.queuedTripId = null; return; }
  if (d.queuedTripId) { d.tripId = d.queuedTripId; d.queuedTripId = null; d.busy = true; d.tripStatus = 'accepted'; d.drop = null; return; }
  d.busy = false; d.tripId = null; d.tripStatus = null; d.drop = null;
}

// ---------- Socket server ----------
// Socket handlers run on input from any client. An error in one (a malformed message, a database
// hiccup) is logged and answered with ok:false; it must never take the whole server down.
function guard(name, fn) {
  return async (...args) => {
    try { return await fn(...args); } catch (e) {
      console.error(`socket ${name}:`, e.message);
      const cb = args[args.length - 1];
      if (typeof cb === 'function') cb({ ok: false, error: 'Something went wrong. Try again.' });
    }
  };
}

function init(server) {
  // Live updates only from our own pages (same address) and the store apps. Sign-in is a token sent by
  // the page, never a cookie, but a page on another site still has no reason to connect.
  const APP_ORIGINS = new Set(['capacitor://localhost', 'ionic://localhost', 'https://localhost', 'http://localhost']);
  const originOk = (req) => {
    const o = req.headers.origin;
    if (!o || APP_ORIGINS.has(o)) return true;
    try { return new URL(o).host === String(req.headers.host || ''); } catch { return false; }
  };
  io = new Server(server, { cors: { origin: true }, allowRequest: (req, cb) => cb(null, originOk(req)) });
  talk.init(io, { ACTIVE, say, callAlert, connected, broadcast });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      if (!token) { socket.data.user = null; return next(); } // public trackers
      const p = auth.verify(token);
      if (!p) return next(new Error('unauthorized'));
      const u = await db.one('SELECT id, role, name, blocked, signed_out_before FROM users WHERE id = $1', [p.id]);
      if (!u || u.blocked) return next(new Error('unauthorized'));
      // Staff: only a current sign-in made with the authenticator code (see auth.requireAuth).
      if (u.role === 'admin') {
        if (!require('./adminhost').staffAllowed(socket.handshake)) return next(new Error('unauthorized'));
        const ss = p.st && p.sid ? await db.one('SELECT revoked FROM sessions WHERE id = $1 AND user_id = $2', [p.sid, u.id]) : null;
        if (!ss || ss.revoked) return next(new Error('unauthorized'));
      } else if (await auth.ended(p, u)) return next(new Error('unauthorized'));
      socket.data.sid = p.sid || null;
      socket.data.user = u;
      next();
    } catch (e) { console.error('socket auth:', e.message); next(new Error('unavailable')); }
  });

  io.on('connection', guard('connection', async (socket) => {
    const u = socket.data.user;
    const handle = (event, fn) => socket.on(event, guard(event, fn));

    handle('track:join', async ({ token } = {}, cb) => {
      const t = await db.one('SELECT id FROM trips WHERE share_token = $1', [String(token || '')]);
      if (!t) return cb && cb({ ok: false });
      socket.join(`share:${t.id}`);
      socket.join(`trip:${t.id}`);
      cb && cb({ ok: true, trip: view(await loadTrip(t.id), 'public') });
    });

    if (!u) return;
    socket.join(`user:${u.id}`);

    // In-trip chat between rider and driver. cid is the sender's own id for the message, so one sent again
    // after a bad connection arrives only once.
    handle('chat:send', async ({ tripId, text, kind, lat, lng, cid } = {}, cb) => {
      const spot = kind === 'spot';
      const msg = String(text || (spot ? 'I’m exactly here' : '')).trim().slice(0, 500);
      if (!msg) return cb && cb({ ok: false });
      if (spot && !(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return cb && cb({ ok: false, error: 'Couldn’t read your location.' });
      const t = await db.one('SELECT id, rider_id, driver_id, status FROM trips WHERE id = $1', [Number(tripId)]);
      if (!t || !ACTIVE.includes(t.status) || (t.rider_id !== u.id && t.driver_id !== u.id)) {
        return cb && cb({ ok: false, error: 'Chat is only open during a trip.' });
      }
      const key = cid ? `${u.id}:${t.id}:${String(cid).slice(0, 40)}` : null;
      if (key && !recentCids.has(key)) {
        const job = say(t, u.id, spot ? { kind: 'spot', text: msg, lat, lng, cid } : { text: msg, cid });
        recentCids.set(key, job); setTimeout(() => recentCids.delete(key), 10 * 60e3).unref();
        job.catch(() => recentCids.delete(key));
      }
      const m = await (key ? recentCids.get(key) : say(t, u.id, spot ? { kind: 'spot', text: msg, lat, lng } : { text: msg }));
      cb && cb({ ok: true, message: m });
    });
    // "Seen", under the last message the other person sent.
    handle('chat:seen', async ({ tripId, id } = {}) => {
      const t = await db.one('SELECT rider_id, driver_id, status FROM trips WHERE id = $1', [Number(tripId) || 0]);
      if (!t || !ACTIVE.includes(t.status) || (t.rider_id !== u.id && t.driver_id !== u.id) || !Number(id)) return;
      notify(t.rider_id === u.id ? t.driver_id : t.rider_id, 'chat:seen', { tripId: Number(tripId), id: Number(id) });
    });
    talk.attach(socket, u, handle);
    if (u.role === 'admin') socket.join('admin');

    // Re-join an active trip after reconnecting
    const { rows: actives } = await db.query(
      `SELECT id, status FROM trips WHERE (rider_id = $1 OR driver_id = $1) AND status = ANY($2) ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'arrived' THEN 1 ELSE 2 END, id`,
      [u.id, ACTIVE]
    );
    for (const a of actives) socket.join(`trip:${a.id}`);
    const active = actives[0] || null;

    if (u.role === 'rider') {
      riderVisible.set(u.id, true);
      handle('rider:visible', (v) => { riderVisible.set(u.id, !!v); });
    }

    if (u.role === 'driver') {
      const dv = await db.one('SELECT * FROM drivers WHERE user_id = $1', [u.id]);
      if (!drivers.has(u.id)) {
        drivers.set(u.id, { online: false, busy: false, lat: null, lng: null, heading: null, services: [], tripId: null });
      }
      const d = drivers.get(u.id);
      d.services = dv ? dv.services.split(',') : [];
      d.name = u.name; d.plate = dv && dv.plate; d.vehicle = dv && dv.vehicle_type; d.woman = !!(dv && dv.woman); d.school = !!(dv && dv.school_ok);
      if (active) { d.busy = true; d.tripId = active.id; d.tripStatus = active.status; d.queuedTripId = actives[1] ? actives[1].id : null; }
      d.away = false; d.visible = true; clearTimeout(d.awayTimer);
      dtools.hasPush(u.id).then((v) => { d.push = v; }).catch(() => {});
      // Came back from a ride alert: show the request that is still waiting for this driver.
      for (const [tid, st] of offers) {
        if (st.current === u.id && st.offer && st.expiresAt > Date.now() + 2000) {
          socket.emit('trip:offer', { ...st.offer, expiresIn: Math.floor((st.expiresAt - Date.now()) / 1000) });
        }
      }
      handle('driver:visible', (v) => { d.visible = !!v; });

      handle('driver:online', async (on, cb) => {
        const fresh = await db.one('SELECT status FROM drivers WHERE user_id = $1', [u.id]);
        if (on && (!fresh || fresh.status !== 'approved')) {
          return cb && cb({ ok: false, error: 'Your account is waiting for approval by the Flytte team.' });
        }
        if (on && !d.lat) return cb && cb({ ok: false, error: 'We need your position before you can go online.' });
        d.online = !!on;
        if (!d.online) d.home = null;
        saveDriver(u.id, true);
        cb && cb({ ok: true, online: d.online });
        review.driverOnline(u.id, d.online);
        // pick up any riders already waiting nearby
        if (d.online) {
          const waiting = await db.query("SELECT id FROM trips WHERE status = 'requested'");
          for (const w of waiting.rows) {
            const st = offers.get(w.id);
            if (st && !st.current) { clearTimeout(st.timer); dispatch(w.id).catch(console.error); }
          }
        }
      });

      handle('driver:location', (loc = {}) => { driverLocation(u.id, loc); });

      handle('trip:respond', async ({ tripId, accept } = {}, cb) => {
        try {
          const r = await respond(u.id, Number(tripId), !!accept);
          if (r.ok && accept) socket.join(`trip:${tripId}`);
          cb && cb(r);
        } catch (e) { console.error(e); cb && cb({ ok: false, error: 'Something went wrong.' }); }
      });

      handle('disconnect', async () => {
        const still = io.sockets.adapter.rooms.get(`user:${u.id}`);
        if (still) return;
        if (d.online && d.push) {
          // Locked phone or app in the background: stay online and reachable by ride alerts for a while.
          d.away = true; d.awaySince = Date.now();
          startAwayTimer(u.id, d, AWAY_MS);
        } else if (d.online) { d.online = false; saveDriver(u.id, true); } // all tabs closed and no ride alerts
      });
    }
  }));

  return io;
}

async function messages(tripId) {
  const { rows } = await db.query('SELECT id, sender, name, body, kind, lat, lng, created_at FROM trip_messages WHERE trip_id = $1 ORDER BY id DESC LIMIT 100', [tripId]);
  return rows.reverse().map((x) => ({ id: x.id, tripId, from: x.sender, name: x.name, text: x.body, kind: x.kind, lat: x.lat, lng: x.lng, at: new Date(x.created_at).toISOString() }));
}

// Who is online, and where, is kept in the database too (at most once a minute per driver), so a restart
// or a deploy doesn't quietly take drivers with a locked phone off the road.
const SAVE_MS = 60e3;
function saveDriver(id, now) {
  const d = drivers.get(id);
  if (!d || d.bot || (!now && Date.now() - (d.savedAt || 0) < SAVE_MS)) return;
  d.savedAt = Date.now();
  db.query('UPDATE drivers SET online = $1, last_lat = $2, last_lng = $3, last_seen_at = NOW() WHERE user_id = $4', [!!d.online, d.lat, d.lng, id]).catch((e) => console.error('save driver', e.message));
}
async function restoreDrivers() {
  const { rows } = await db.query(`SELECT d.*, u.name FROM drivers d JOIN users u ON u.id = d.user_id
    WHERE d.online AND d.status = 'approved' AND NOT u.blocked AND d.last_lat IS NOT NULL AND d.last_seen_at > NOW() - INTERVAL '15 minutes'`);
  await db.query("UPDATE drivers SET online = FALSE WHERE online AND (last_seen_at IS NULL OR last_seen_at <= NOW() - INTERVAL '15 minutes')");
  if (!rows.length) return 0;
  const ids = rows.map((r) => r.user_id), trips = new Map();
  const [{ rows: open }, withPush] = await Promise.all([
    db.query("SELECT id, driver_id, status, pickup_lat, pickup_lng, drop_lat, drop_lng FROM trips WHERE driver_id = ANY($1::int[]) AND status = ANY($2) ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'arrived' THEN 1 ELSE 2 END, id", [ids, ACTIVE]),
    dtools.whoHasPush(ids)]);
  for (const t of open) trips.set(t.driver_id, [...(trips.get(t.driver_id) || []), t]);
  for (const r of rows) {
    if (drivers.has(r.user_id)) continue;   // already reconnected
    const act = trips.get(r.user_id) || [];
    const seen = new Date(r.last_seen_at).getTime();
    const d = { online: true, away: true, visible: false, awaySince: seen, updatedAt: seen, busy: !!act[0], tripId: act[0] ? act[0].id : null, tripStatus: act[0] ? act[0].status : null, queuedTripId: act[1] ? act[1].id : null,
      drop: act[0] ? { lat: act[0].drop_lat, lng: act[0].drop_lng } : null, pickup: act[0] ? { lat: act[0].pickup_lat, lng: act[0].pickup_lng } : null,
      lat: r.last_lat, lng: r.last_lng, heading: null, services: String(r.services || '').split(','), name: r.name, plate: r.plate, vehicle: r.vehicle_type, woman: !!r.woman, school: !!r.school_ok, push: withPush.has(r.user_id) };
    drivers.set(r.user_id, d);
    startAwayTimer(r.user_id, d, Math.max(5000, AWAY_MS - (Date.now() - seen)));
  }
  return rows.length;
}

// Safety net, run every few seconds: a waiting trip nobody is working on gets its search going again.
async function resumeSearches() {
  const { rows } = await db.query("SELECT id FROM trips WHERE status = 'requested' AND COALESCE(search_started_at, created_at) < NOW() - INTERVAL '15 seconds'");
  for (const r of rows) if (!offers.has(r.id)) dispatch(r.id).catch(console.error);
}

// "Tell me when a driver is free": riders who found nobody hear once, when someone who could take
// their trip is free nearby.
async function tellWaiting() {
  const { rows } = await db.query("SELECT * FROM trips WHERE notify_until > NOW() AND status = 'no_drivers' ORDER BY id LIMIT 200");
  const promised = heldDrivers(0);
  for (const t of rows) {
    const free = (await candidates(t, new Set())).find((x) => !x.queued && !promised.has(x.id));
    if (!free) continue;
    promised.add(free.id);   // one free driver, one rider told
    const mine = await db.one('UPDATE trips SET notify_until = NULL WHERE id = $1 AND notify_until IS NOT NULL RETURNING id', [t.id]);
    if (!mine) continue;
    const s = await getSettings(), name = ((s.services[t.service] || {}).name || 'Flytte').replace('Flytte ', '');
    notify(t.rider_id, 'driver:free', { tripId: t.id, service: t.service });
    if (riderAway(t.rider_id)) dtools.push(t.rider_id, { app: 'rider', type: 'driver_free', tag: `free-${t.id}`, title: `A ${name} driver is available near you`, body: `Open Flytte to request your ride to ${String(t.drop_address || 'your destination').split(',')[0]}.`, tripId: t.id }, { ttl: 600, urgency: 'high' }).catch(() => {});
  }
}

function startAwayTimer(id, d, ms) {
  clearTimeout(d.awayTimer);
  d.awayTimer = setTimeout(() => {
    if (!d.away || io.sockets.adapter.rooms.get(`user:${id}`)) return;
    d.online = false; d.away = false; d.home = null; saveDriver(id, true);
    dtools.push(id, { type: 'offline', tag: 'offline', title: 'You’re offline now', body: 'Flytte set you offline after 15 minutes away. Open the app to go online again.' }, { ttl: 3600, urgency: 'normal' }).catch(() => {});
  }, ms);
}

// A driver's position, from the socket or (store app with the screen off) from POST /api/driver/location.
function driverLocation(userId, loc = {}) {
  const d = drivers.get(userId);
  if (!d) return false;
  let lat = Number(loc.lat), lng = Number(loc.lng);
  const demoSpot = Number.isFinite(lat) && Number.isFinite(lng) && review.mapLocation(userId, lat, lng);
  if (demoSpot) ({ lat, lng } = demoSpot);   // an app reviewer abroad drives in central Kampala
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -12 || lat > 6 || lng < 28 || lng > 42) return false;
  d.lat = lat; d.lng = lng; d.heading = Number(loc.heading) || null; d.updatedAt = Date.now();
  if (d.online) saveDriver(userId);
  if (d.tripId) io.to(`trip:${d.tripId}`).emit('driver:location', { tripId: d.tripId, lat, lng, heading: d.heading });
  // About a minute away from the pickup: tell the rider to head out.
  if (d.tripId && d.tripStatus === 'accepted' && d.pickup && d.trip && d.trip.id === d.tripId) {
    const km = haversineKm(d, d.pickup);
    if (km < 0.35) riderAlert(d.trip, 'near');
    liveActivity.onDriverMoved(d.trip, km);
  }
  if (d.queuedTripId) io.to(`trip:${d.queuedTripId}`).emit('driver:location', { tripId: d.queuedTripId, lat, lng, heading: d.heading });
  if (d.home && haversineKm(d, d.home) < 0.8) { d.home = null; notify(userId, 'driver:home', { on: false, arrived: true }); }
  return true;
}

// ---------- App review demo driver (src/review.js) ----------
// Always online, reachable without a phone, and moved by the server instead of by GPS.
async function botDriver(id, info = {}) {
  const s = await getSettings();
  const services = Object.keys(s.services).filter((k) => k !== 'errand');   // errands need a receipt photo from a real person
  drivers.set(id, { online: true, bot: true, busy: false, lat: review.ANCHOR.lat, lng: review.ANCHOR.lng, heading: null,
    services, tripId: null, name: info.name, plate: info.plate, woman: true, school: false, push: false, visible: true, updatedAt: Date.now() });
}
function moveDriver(id, lat, lng) {
  const d = drivers.get(id);
  if (!d) return;
  if (d.lat != null && (d.lat !== lat || d.lng !== lng)) {
    const y = Math.sin((lng - d.lng) * Math.PI / 180) * Math.cos(lat * Math.PI / 180);
    const x = Math.cos(d.lat * Math.PI / 180) * Math.sin(lat * Math.PI / 180) - Math.sin(d.lat * Math.PI / 180) * Math.cos(lat * Math.PI / 180) * Math.cos((lng - d.lng) * Math.PI / 180);
    d.heading = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  d.lat = lat; d.lng = lng; d.updatedAt = Date.now();
  if (d.tripId) io.to(`trip:${d.tripId}`).emit('driver:location', { tripId: d.tripId, lat, lng, heading: d.heading });
  if (d.tripId && d.tripStatus === 'accepted' && d.pickup && d.trip && d.trip.id === d.tripId) {
    const km = haversineKm(d, d.pickup);
    if (km < 0.35) riderAlert(d.trip, 'near');
    liveActivity.onDriverMoved(d.trip, km);
  }
}

function joinTripRoom(userId, tripId) {
  io.in(`user:${userId}`).socketsJoin(`trip:${tripId}`);
}

function liveDrivers() {
  return [...drivers.entries()]
    .filter(([, d]) => d.online && d.lat)
    .map(([id, d]) => ({ id, name: d.name, plate: d.plate, vehicle: d.vehicle, lat: d.lat, lng: d.lng, busy: d.busy, services: d.services }));
}

function nearbyDrivers(lat, lng, service) {
  const out = [];
  for (const [id, d] of drivers.entries()) {
    if (!d.online || !d.lat || d.busy) continue;
    if (service && !d.services.includes(service)) continue;
    const km = haversineKm({ lat, lng }, d);
    if (km <= 5) out.push({ k: anonId(id), lat: d.lat, lng: d.lng, heading: d.heading, vehicle: d.vehicle, km });
  }
  return out.sort((a, b) => a.km - b.km).slice(0, 15);
}

function updateDriverServices(driverId, services) {
  const d = drivers.get(driverId);
  if (d) d.services = services;
}

function setHome(driverId, place) {
  const d = drivers.get(driverId);
  if (d) d.home = place ? { lat: place.lat, lng: place.lng, address: place.address } : null;
}
function setWoman(driverId, woman) { const d = drivers.get(driverId); if (d) d.woman = !!woman; }
function setSchool(driverId, ok) { const d = drivers.get(driverId); if (d) d.school = !!ok; }

function driverState(driverId) {
  const d = drivers.get(driverId);
  return d ? { online: d.online, home: d.home || null, push: !!d.push } : { online: false, home: null, push: false };
}
function markPush(driverId, on) { const d = drivers.get(driverId); if (d) d.push = !!on; }
function updateDriverVehicle(driverId, plate) { const d = drivers.get(driverId); if (d) d.plate = plate; }

// Close a person's live connections (a phone that was signed out). which(sid): only some of their phones.
function dropPhones(userId, which = () => true) {
  if (!io) return;
  for (const s of io.sockets.sockets.values()) if (s.data.user && s.data.user.id === userId && which(s.data.sid)) s.disconnect(true);
}
function forceOffline(driverId) {
  const d = drivers.get(driverId);
  if (d) { d.online = false; d.home = null; saveDriver(driverId, true); }
  notify(driverId, 'driver:forced_offline', {});
}

module.exports = { SEARCH_SECS, setWoman, setSchool, nightShareAlert,
  init, broadcast, messages, restoreDrivers, resumeSearches, tellWaiting, riderAway, dispatch, clearOffer, setDriverFree, respond, botDriver, moveDriver, driverLocation, loadTrip, loadTrips, view, notify, joinTripRoom,
  liveDrivers, nearbyDrivers, updateDriverServices, forceOffline, dropPhones, setHome, driverState, markPush, updateDriverVehicle, ACTIVE,
  driversSnapshot: () => [...drivers.values()],
  get io() { return io; },
};
