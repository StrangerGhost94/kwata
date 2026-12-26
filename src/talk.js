// Rider and driver talking inside the app while a trip is live: voice calls, messages and exact spots.
// Calls run straight between the two phones (WebRTC, encrypted end to end); this file only introduces
// them, rings, and hangs up. Nothing is recorded. Calls live in memory: a restart ends the ringing, but
// two phones already talking keep talking.
const crypto = require('crypto');
const db = require('./db');
const { haversineKm } = require('./pricing');

const RING_MS = Number(process.env.CALL_RING_MS || 40e3);   // then it counts as missed
const GRACE_MS = Number(process.env.CALL_GRACE_MS || 15e3); // a phone that loses signal has this long to come back
const MAX_STARTS = 12;                                      // per person and trip, so nobody is rung without end
const calls = new Map();    // call id -> { id, tripId, from, to, names, sockets, state, timer }
const starts = new Map();   // "trip:user" -> how many calls they started
let io, rt;
function init(server, realtime) { io = server; rt = realtime; }

const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'Flytte';
const ofUser = (id) => [...calls.values()].find((c) => c.from === id || c.to === id);
const other = (c, id) => (c.from === id ? c.to : c.from);
const tell = (c, id, event, data = {}) => {
  const to = c.sockets[id];
  io.to(to || `user:${id}`).emit(event, { id: c.id, tripId: c.tripId, ...data });
};

// Addresses that help two phones find each other. Mobile networks often stop phones from reaching each
// other directly; then the sound has to pass through a relay (Cloudflare, encrypted, they can't listen).
// Without relay keys calls still work on many networks, and the app offers a phone call when they don't.
let relay = { until: 0, servers: null };
async function iceServers() {
  const stun = [{ urls: ['stun:stun.cloudflare.com:3478'] }];
  const id = process.env.TURN_KEY_ID, key = process.env.TURN_KEY_API_TOKEN;
  if (!id || !key) return stun;
  if (relay.servers && Date.now() < relay.until) return relay.servers;
  for (const wait of [2500, 3500]) try {   // a second try: one slow answer shouldn't cost the call its relay
    const r = await fetch(`${process.env.TURN_API_BASE || 'https://rtc.live.cloudflare.com'}/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 7200 }), signal: AbortSignal.timeout(wait),
    });
    if (!r.ok) throw new Error('status ' + r.status);
    const servers = (await r.json()).iceServers;
    if (!Array.isArray(servers) || !servers.length) throw new Error('no servers');
    relay = { servers, until: Date.now() + 3600e3 };   // handed out for an hour, good for two
    return servers;
  } catch (e) { console.error('call relay:', e.message); }
  return relay.servers && Date.now() < relay.until + 1800e3 ? relay.servers : stun;   // the last ones still have half an hour left
}

async function liveTrip(tripId, userId) {
  const t = await db.one('SELECT id, rider_id, driver_id, status, passenger FROM trips WHERE id = $1', [Number(tripId) || 0]);
  return t && t.driver_id && rt.ACTIVE.includes(t.status) && (t.rider_id === userId || t.driver_id === userId) ? t : null;
}

// why: 'ended' | 'declined' | 'missed' | 'cancelled' | 'lost' | 'trip_over'
function end(c, why, by = null) {
  if (!calls.delete(c.id)) return;
  clearTimeout(c.timer); clearTimeout(c.lost);
  const rang = c.state === 'ringing';
  // While it rang, every phone the person is signed in on was ringing: stop them all.
  if (rang) io.to(`user:${c.to}`).emit('call:end', { id: c.id, tripId: c.tripId, why, by });
  else tell(c, c.to, 'call:end', { why, by });
  tell(c, c.from, 'call:end', { why, by });
  if (rang && ['missed', 'cancelled'].includes(why)) missed(c).catch((e) => console.error('missed call', e.message));
}
async function missed(c) {
  const t = await liveTrip(c.tripId, c.from);
  if (t) await rt.say(t, c.from, { kind: 'missed', text: 'Missed call' }, `call-${c.tripId}`);
}
function tripOver(tripId) {
  for (const c of [...calls.values()]) if (c.tripId === tripId) end(c, 'trip_over');
  for (const k of [...starts.keys()]) if (k.startsWith(tripId + ':')) starts.delete(k);
}

// Each connected phone or tab.
function attach(socket, u, handle) {
  const mine = (id) => { const c = calls.get(String(id || '')); return c && (c.from === u.id || c.to === u.id) ? c : null; };
  const held = (c) => c.sockets[u.id] === socket.id;

  handle('call:start', async ({ tripId } = {}, cb) => {
    if (typeof cb !== 'function') return;
    const t = await liveTrip(tripId, u.id);
    if (!t) return cb({ ok: false, error: 'You can call each other only during a trip.' });
    const to = t.rider_id === u.id ? t.driver_id : t.rider_id;
    const now = ofUser(u.id);
    if (now) return cb({ ok: false, busy: now.to === u.id ? 'incoming' : 'mine', error: 'You are already on a call.' });
    if (ofUser(to)) return cb({ ok: false, error: 'They are on another call. Try again in a moment.' });
    const k = `${t.id}:${u.id}`, n = (starts.get(k) || 0) + 1;
    if (n > MAX_STARTS) return cb({ ok: false, error: 'Too many calls on this trip. Send a message instead.' });
    starts.set(k, n);
    const c = { id: crypto.randomUUID(), tripId: t.id, from: u.id, to, name: firstName(u.name), role: u.role, sockets: { [u.id]: socket.id }, state: 'ringing' };
    calls.set(c.id, c);
    c.timer = setTimeout(() => end(c, 'missed'), RING_MS);
    io.to(`user:${to}`).emit('call:incoming', { id: c.id, tripId: t.id, name: c.name, role: c.role });
    const alerted = rt.callAlert(t, c.role, c.name);
    const ice = await iceServers();
    // reach: their app is open, or their phone was sent an alert. Otherwise the caller hears it won't ring.
    cb({ ok: true, id: c.id, ice, reach: rt.connected(to) || await alerted });
  });

  handle('call:answer', async ({ id } = {}, cb) => {
    if (typeof cb !== 'function') return;
    const c = mine(id);
    if (!c || c.to !== u.id || c.state !== 'ringing') return cb({ ok: false, error: 'The call has ended.' });
    c.state = 'talking'; c.sockets[u.id] = socket.id; clearTimeout(c.timer);
    socket.to(`user:${u.id}`).emit('call:end', { id: c.id, tripId: c.tripId, why: 'elsewhere' });   // answered on this phone
    const ice = await iceServers();
    cb({ ok: true, ice });
    if (calls.has(c.id)) tell(c, c.from, 'call:answered');
  });

  // The phones' introduction to each other, passed on as it is.
  handle('call:signal', async ({ id, data } = {}) => {
    const c = mine(id);
    if (!c || c.state !== 'talking' || !held(c) || !data || typeof data !== 'object' || JSON.stringify(data).length > 20000) return;
    tell(c, other(c, u.id), 'call:signal', { data });
  });

  handle('call:end', async ({ id } = {}) => {
    const c = mine(id);
    if (!c || (c.state === 'talking' && !held(c))) return;
    end(c, c.state === 'talking' ? 'ended' : c.from === u.id ? 'cancelled' : 'declined', u.id);
  });

  // The connection to us dropped and came back mid-call: the same phone carries on.
  handle('call:rejoin', async ({ id } = {}, cb) => {
    const c = mine(id);
    if (!c || (c.to === u.id && c.state === 'ringing')) return cb && cb({ ok: false });
    c.sockets[u.id] = socket.id; clearTimeout(c.lost);
    cb && cb({ ok: true });
  });

  socket.on('disconnect', () => {
    const c = [...calls.values()].find((x) => x.sockets[u.id] === socket.id);
    if (!c) return;
    clearTimeout(c.lost);
    c.lost = setTimeout(() => { if (calls.has(c.id) && c.sockets[u.id] === socket.id) end(c, 'lost', u.id); }, GRACE_MS);
  });

  // Opened from the "is calling" alert, or a second tab: it is still ringing.
  const ringing = [...calls.values()].find((c) => c.to === u.id && c.state === 'ringing');
  if (ringing) socket.emit('call:incoming', { id: ringing.id, tripId: ringing.tripId, name: ringing.name, role: ringing.role });
}

// The rider puts the pickup exactly where they are standing, after a driver accepted. The price stays the
// same, so it can only move a short way from where the ride was booked.
const MOVE_KM = 0.3;
async function movePickup(t, userId, { lat, lng, note }) {
  const fail = (m) => { const e = new Error(m); e.status = 400; throw e; };
  lat = Number(lat); lng = Number(lng); note = String(note || '').trim().slice(0, 140);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) fail('Choose a spot on the map.');
  if (!['accepted', 'arrived'].includes(t.status)) fail('The pickup can’t change now.');
  if (t.service === 'errand' || t.plan_id || t.merchant) fail('The pickup of this trip can’t be moved.');
  const from = { lat: t.pickup_orig_lat ?? t.pickup_lat, lng: t.pickup_orig_lng ?? t.pickup_lng };
  if (haversineKm(from, { lat, lng }) > MOVE_KM) fail('That’s too far from your booked pickup. Choose a spot within 300 m.');
  const r = await db.query(`UPDATE trips SET pickup_orig_lat = COALESCE(pickup_orig_lat, pickup_lat), pickup_orig_lng = COALESCE(pickup_orig_lng, pickup_lng),
      pickup_lat = $1, pickup_lng = $2, notes = COALESCE(NULLIF($3, ''), notes) WHERE id = $4 AND status IN ('accepted', 'arrived')`, [lat, lng, note, t.id]);
  if (!r.rowCount) fail('The pickup can’t change now.');
  await rt.broadcast(t.id);
  await rt.say(t, userId, { kind: 'pickup', text: note || 'I’m exactly here', lat, lng });
}

module.exports = { init, attach, tripOver, movePickup, iceServers, _calls: calls };
