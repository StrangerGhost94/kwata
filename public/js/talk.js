// Rider and driver talking inside the app during a trip: voice calls, messages and exact spots.
// Used by rider.js and driver.js. The server side is src/talk.js.
(function () {
  const K = window.K;
  const canCall = () => !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const IC = {
    mic: '<path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
    micOff: '<path d="M9 9v2a3 3 0 0 0 5 2.2M15 10V6a3 3 0 0 0-5.7-1.3M5.5 11a6.5 6.5 0 0 0 10.6 5M18.5 11a6.5 6.5 0 0 1-.6 2.7M12 17.5V21M4 3l16 18"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  };
  const svg = (p, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
  const mmss = (ms) => K.mmss(Math.max(0, ms / 1000));
  const metres = (km) => (km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km.toFixed(1)} km`);

  // o: { S, role, sock(), app(), other(), quick, spot(send), onSpot(m), myPlace(), redraw() }
  // other(): { name, phone, line, face, booker } — booker: the ride was booked for `name` by someone else,
  // so only the booker has the app and `name` is reached by phone.
  K.Talk = function (o) {
    const { S, role } = o;
    // The trip can end (or the driver change) while a call screen or a tap is still going: keep the last person known.
    let known = { name: '', phone: '', line: '', face: '' };
    const there = () => !!(S.trip && S.trip[role === 'driver' ? 'rider' : 'driver']);
    const other = () => { if (there()) known = o.other(); return known; };
    const first = () => K.first(other().name);
    const appName = () => K.first(other().booker || other().name);   // who an in-app call or message reaches
    const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };

    // ---------- sounds ----------
    let ac = null, ringing = null;
    function tone(notes, vol = 0.16) {
      try {
        ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume();
        notes.forEach(([at, f, len]) => { const os = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + at; os.frequency.value = f; os.connect(g); g.connect(ac.destination);
          g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.03); g.gain.setValueAtTime(vol, t + len - 0.06); g.gain.exponentialRampToValueAtTime(0.0001, t + len); os.start(t); os.stop(t + len + 0.02); });
      } catch {}
    }
    function ring(incoming) {
      stopRing();
      const play = incoming ? () => { tone([[0, 659, 0.22], [0.24, 880, 0.22], [0.48, 659, 0.22], [0.72, 880, 0.3]], 0.3); buzz([500, 200, 500]); } : () => tone([[0, 425, 1]], 0.05);
      play(); ringing = setInterval(play, incoming ? 2200 : 4000);
    }
    function stopRing() { clearInterval(ringing); ringing = null; buzz(0); }

    // ---------- the call ----------
    let call = null;   // { id, out, name, state: starting | ringing | connecting | talking | over, ... }
    let wake = null;
    const alive = (c) => call === c && c.state !== 'over';

    // Like the iPhone: a call you make fills the screen; a call you get is a small card at the top, so the map, the
    // PIN and the directions stay in reach. Tapping the card opens it, the arrow makes it small again.
    function draw() {
      let el = document.getElementById('callCard');
      const room = (h) => document.documentElement.style.setProperty('--call-h', h + 'px');   // everything at the top moves down to make space
      if (!call) { if (el) el.remove(); room(0); return; }
      const c = call, over = c.state === 'over', inc = !c.out && c.state === 'ringing', full = !!c.full && !inc;
      if (el && el.classList.contains('call-full') !== full) { el.remove(); el = null; }
      const fresh = !el, had = el && el.contains(document.activeElement) && document.activeElement.dataset.cc;
      if (fresh) { el = document.createElement('section'); el.id = 'callCard'; el.className = full ? 'call-full' : 'call-card'; if (full) { el.setAttribute('role', 'dialog'); el.tabIndex = -1; } }
      const phone = over && c.offerPhone && other().phone;
      const status = over ? c.why : inc ? (role === 'rider' ? 'Your driver is calling' : 'Your customer is calling') : c.state === 'starting' ? 'Calling…'
        : c.state === 'ringing' ? (c.reach === false ? 'Flytte is closed on their phone. It may not ring.' : 'Ringing…') : c.state === 'connecting' ? 'Connecting…' : c.weak ? 'Weak signal, reconnecting…' : '';
      el.setAttribute('aria-label', inc ? `${c.name} is calling` : `Call with ${c.name}`);
      const state = `<span class="cc-st" role="status">${K.esc(status)}</span>${c.state === 'talking' && !c.weak ? `<span class="cc-time" id="ccTime">${mmss(Date.now() - c.since)}</span>` : ''}`;
      const face = c.face || `<span class="avatar">${K.initials(c.name)}</span>`;
      const btn = (act, icon, label, cls = '', more = '') => `<button class="cc-b ${cls}" data-cc="${act}" aria-label="${label}"${more}>${icon}</button>`;
      const tel = (cls = '') => `<a class="cc-b yes ${cls}" href="tel:${K.esc(phone)}" data-cc="phone" aria-label="Phone call">${K.ic('phone')}</a>`;
      const end = btn('end', K.ic('phone'), 'End call', 'end'), muteB = btn('mute', svg(c.muted ? IC.micOff : IC.mic), 'Mute', c.muted ? 'on' : '', ` aria-pressed="${!!c.muted}"`);
      const with_ = (b, label) => `<div class="cc-k">${b}<span aria-hidden="true">${label}</span></div>`;
      el.innerHTML = full ? `${over ? '' : `<button class="cc-min" data-cc="min" aria-label="Make the call small">${svg(IC.down)}</button>`}
          <div class="cc-who">${face}<h2>${K.esc(c.name)}</h2>${state}</div>
          <div class="cc-keys">${over ? `${with_(btn('close', svg(IC.x), 'Close'), 'Close')}${c.offerAgain ? with_(btn('again', svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'), 'Call again'), 'Call again') : ''}${phone ? with_(tel(), 'Phone call') : ''}`
            : `${with_(muteB, 'Mute')}${with_(btn('chat', K.ic('msg'), 'Message'), 'Message')}${with_(end, 'End')}`}</div>
          <p class="cc-note">${phone ? 'Standard network rates apply to phone calls.' : ''}</p>`
        : `<div class="cc-top">${inc || over ? `<span class="cc-id">${face}<span class="grow"><b>${K.esc(c.name)}</b>${state}</span></span>` : `<button class="cc-id" data-cc="full" aria-label="Show the call">${face}<span class="grow"><b>${K.esc(c.name)}</b>${state}</span></button>`}
          ${inc ? btn('end', K.ic('phone'), 'Decline', 'end') + btn('answer', K.ic('phone'), 'Answer', 'yes')
            : over ? `${c.offerAgain ? btn('again', svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'), 'Call again') : ''}${phone ? tel() : ''}${btn('close', svg(IC.x), 'Close')}` : muteB + end}</div>`;
      if (fresh) document.body.appendChild(el);
      room(full ? 0 : el.offsetHeight + 8);
      el.querySelectorAll('[data-cc]').forEach((b) => b.onclick = () => ({ close: clear, end: hangUp, mute, answer, again: () => { clear(); start(); }, phone: () => setTimeout(clear, 400),
        min: () => size(false), full: () => size(true), chat: () => { size(false); open(); } })[b.dataset.cc]());
      const to = had && el.querySelector(`[data-cc="${had}"]`); if (to) to.focus({ preventScroll: true }); else if (full && (fresh || had)) el.focus({ preventScroll: true });
    }
    function size(full) { if (!call) return; call.full = full; draw(); }
    const clear = () => { if (call && call.state !== 'over') return; clearTimeout(call && call.bye); call = null; draw(); };

    function finish(c, why, { phone = false, again = false, quiet = false } = {}) {
      if (!alive(c)) return;
      stopRing(); clearTimeout(c.slow); clearInterval(c.clock);
      c.state = 'over'; c.why = why; c.offerPhone = phone; c.offerAgain = again;
      if (c.dc) c.dc.onclose = null;
      if (c.pc) { c.pc.onconnectionstatechange = null; c.pc.close(); }
      if (c.stream) c.stream.getTracks().forEach((t) => t.stop());
      if (c.audio) { c.audio.srcObject = null; c.audio.remove(); }
      if (wake) { wake.release().catch(() => {}); wake = null; }
      if (quiet) { call = null; draw(); return; }
      draw();
      c.bye = setTimeout(() => { if (call === c) clear(); }, phone || again ? 20000 : 2500);
    }
    function hangUp() {
      const c = call; if (!c) return;
      try { if (c.dc && c.dc.readyState === 'open') c.dc.send('bye'); } catch {}
      if (c.id) o.sock().emit('call:end', { id: c.id });
      // A moment for the goodbye to leave before the line closes.
      setTimeout(() => finish(c, c.since ? `Call ended, ${mmss(Date.now() - c.since)}` : 'Call ended', { quiet: !c.since }), c.since ? 60 : 0);
    }
    function mute() { const c = call; c.muted = !c.muted; if (c.stream) c.stream.getAudioTracks().forEach((t) => { t.enabled = !c.muted; }); draw(); }

    async function microphone(c) {
      try { c.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
      catch (e) {
        if (c.id) o.sock().emit('call:end', { id: c.id });
        finish(c, e && e.name === 'NotAllowedError' ? 'Flytte can’t use the microphone. Allow it in your phone’s settings for Flytte.' : 'No microphone was found.', { phone: true });
        return false;
      }
      if (!alive(c)) { c.stream.getTracks().forEach((t) => t.stop()); return false; }
      c.stream.getAudioTracks().forEach((t) => { t.enabled = !c.muted; });
      return true;
    }

    // The call button asks how to call: free inside Flytte, or a normal phone call.
    // When the ride was booked for someone else, only the booker has the app and the passenger is phoned.
    function press() {
      if (call && call.state !== 'over') return;
      if (!there()) return;
      const x = other(), inApp = canCall(), who = K.first(x.name);
      if (!x.booker && !(inApp && x.phone)) return start();   // only one way to call: no need to ask
      const m = K.modal(`<h2>${x.booker ? 'Who do you want to call?' : `Call ${K.esc(who)}`}</h2><div class="call-ways">
        ${inApp ? `<button class="call-way" data-b><span class="mb-ic">${K.markSvg()}</span><span class="grow"><b>${x.booker ? `${K.esc(K.first(x.booker))}, who booked` : 'Call in Flytte'}</b><span>${x.booker ? 'Free call in Flytte' : 'Free over data or Wi-Fi'}</span></span></button>` : ''}
        ${x.phone ? `<a class="call-way" href="tel:${K.esc(x.phone)}" data-p><span class="cw-ic tel">${K.ic('phone')}</span><span class="grow"><b>${x.booker ? `${K.esc(who)}, the passenger` : 'Phone call'}</b><span>${x.booker ? 'Phone call, standard rates' : 'Standard network rates apply'}</span></span></a>` : ''}
        </div><button class="btn btn-ghost btn-block" data-close>Cancel</button>`);
      const p = K.$('[data-p]', m.el), b = K.$('[data-b]', m.el);
      if (p) p.addEventListener('click', () => setTimeout(m.close, 300));
      if (b) b.onclick = () => { m.close(); start(); };
    }
    async function start() {
      if (call && call.state !== 'over') return;
      if (call) clear();
      if (!there()) return;
      if (!canCall()) { const p = other().phone; if (p) location.href = 'tel:' + p; else K.toast('Calls don’t work on this phone. Send a message instead.'); return; }
      const c = call = { out: true, name: appName(), face: other().face, full: !document.body.classList.contains('nav-on'), state: 'starting', signals: [] };
      draw();
      if (!(await microphone(c))) return;
      let r;
      try { r = await o.sock().timeout(9000).emitWithAck('call:start', { tripId: S.trip && S.trip.id }); } catch { r = { ok: false, error: 'No connection right now.' }; }
      if (!alive(c)) { if (r.ok) o.sock().emit('call:end', { id: r.id }); return; }
      if (!r.ok) {
        if (r.busy === 'incoming' && c.meanwhile) { const inc = c.meanwhile; finish(c, '', { quiet: true }); return incoming(inc); }
        return finish(c, r.error || 'The call didn’t go through.', { phone: true, again: true });
      }
      c.id = r.id; c.ice = r.ice; c.reach = r.reach;
      if (c.state === 'starting') { c.state = 'ringing'; ring(false); draw(); }
      if (c.early) answered({ id: c.id });
    }
    function incoming(m) {
      if (call && call.id === m.id) return;
      if (call && call.state !== 'over') { if (call.state === 'starting') call.meanwhile = m; return; }
      if (call) clear();
      call = { id: m.id, tripId: m.tripId, name: m.name, face: there() ? other().face : '', state: 'ringing', signals: [] };
      ring(true); draw();
    }
    async function answer() {
      const c = call; if (!c || c.busy) return; c.busy = true;
      stopRing(); c.state = 'connecting'; draw();
      if (!canCall()) { o.sock().emit('call:end', { id: c.id }); return finish(c, 'Calls don’t work on this phone.', { phone: true }); }
      if (!(await microphone(c))) return;
      let r;
      try { r = await o.sock().timeout(9000).emitWithAck('call:answer', { id: c.id }); } catch { r = { ok: false, error: 'No connection right now.' }; }
      if (!alive(c)) return;
      if (!r.ok) return finish(c, r.error || 'The call has ended.', { phone: true, again: true });
      c.ice = r.ice; connect(c);
    }
    function answered({ id }) {
      const c = call; if (!c || !c.out) return;
      if (!c.id) { c.early = true; return; }
      if (c.id !== id || c.pc) return;
      stopRing(); c.state = 'connecting'; draw(); connect(c); offer(c);
    }

    // ---------- the line between the two phones ----------
    function connect(c) {
      const pc = c.pc = new RTCPeerConnection({ iceServers: c.ice, bundlePolicy: 'max-bundle' });
      const send = (data) => o.sock().emit('call:signal', { id: c.id, data });
      c.stream.getTracks().forEach((t) => pc.addTrack(t, c.stream));
      c.audio = Object.assign(document.createElement('audio'), { autoplay: true }); c.audio.setAttribute('playsinline', ''); document.body.appendChild(c.audio);
      pc.ontrack = (e) => { c.audio.srcObject = e.streams[0]; c.audio.play().catch(() => {}); };
      pc.onicecandidate = (e) => { if (e.candidate) send({ candidate: e.candidate.toJSON() }); };
      // A goodbye straight to the other phone, for when our server can't be reached.
      c.dc = pc.createDataChannel('bye', { negotiated: true, id: 0 });
      c.dc.onmessage = c.dc.onclose = () => theirEnd(c);
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        if (!alive(c)) return;
        if (s === 'connected') {
          clearTimeout(c.slow); c.weak = false;
          if (!c.since) {
            c.since = Date.now(); c.state = 'talking'; buzz(40);
            c.clock = setInterval(() => { const t = document.getElementById('ccTime'); if (t && call === c) t.textContent = mmss(Date.now() - c.since); }, 1000);
            if (navigator.wakeLock) navigator.wakeLock.request('screen').then((w) => { if (alive(c)) wake = w; else w.release(); }).catch(() => {});
          }
          draw();
        } else if (s === 'disconnected' || s === 'failed') {
          if (c.since && !c.weak) { c.weak = true; draw(); giveUp(c, 25000); }
          if (c.out) setTimeout(() => { if (alive(c) && pc.connectionState !== 'connected') offer(c, true); }, s === 'failed' ? 300 : 2500);
        }
      };
      giveUp(c, 20000);
      c.signals.splice(0).forEach((d) => signal(c, d));
    }
    function giveUp(c, ms) {
      clearTimeout(c.slow);
      c.slow = setTimeout(() => { o.sock().emit('call:end', { id: c.id }); finish(c, c.since ? 'The connection was lost.' : 'The call couldn’t connect on this network.', { phone: true, again: true }); }, ms);
    }
    async function offer(c, again) {
      if (again && (c.tries = (c.tries || 0) + 1) > 6) return;
      try { await c.pc.setLocalDescription(await c.pc.createOffer({ iceRestart: !!again })); o.sock().emit('call:signal', { id: c.id, data: { sdp: c.pc.localDescription.toJSON() } }); } catch {}
    }
    // One at a time and in order: an address can't be added before the introduction it belongs to.
    function signal(c, data) {
      c.line = (c.line || Promise.resolve()).then(async () => {
        if (!alive(c)) return;
        if (data.sdp) {
          await c.pc.setRemoteDescription(data.sdp);
          if (data.sdp.type === 'offer') { await c.pc.setLocalDescription(await c.pc.createAnswer()); o.sock().emit('call:signal', { id: c.id, data: { sdp: c.pc.localDescription.toJSON() } }); }
        } else if (data.candidate) await c.pc.addIceCandidate(data.candidate);
      }).catch(() => {});
    }
    const theirEnd = (c) => { if (alive(c)) { if (c.id) o.sock().emit('call:end', { id: c.id }); finish(c, c.since ? `Call ended, ${mmss(Date.now() - c.since)}` : 'Call ended'); } };
    function ended({ id, why, by }) {
      const c = call; if (!c || c.id !== id) return;
      if (why === 'elsewhere') { if (!c.busy) finish(c, '', { quiet: true }); return; }
      if (why === 'missed') return finish(c, c.out ? 'No answer' : 'Missed call', { phone: c.out, again: true });
      if (why === 'declined') return c.out ? finish(c, `${c.name} is unavailable right now`, { phone: false }) : finish(c, '', { quiet: true });
      if (why === 'cancelled') return finish(c, 'Missed call', { again: !c.out });
      if (why === 'trip_over') return finish(c, 'The trip is over, so the call ended');
      if (why === 'lost') return finish(c, 'The connection was lost.', { phone: true, again: true });
      finish(c, c.since ? `Call ended, ${mmss(Date.now() - c.since)}` : 'Call ended');
    }
    addEventListener('pagehide', (e) => { if (!e.persisted && call && call.id && call.state !== 'over') { try { if (call.dc && call.dc.readyState === 'open') call.dc.send('bye'); } catch {} o.sock().emit('call:end', { id: call.id }); } });

    // ---------- messages ----------
    let pageEl = null, seenId = 0, saidSeen = 0;
    const mineIs = (m) => m.from === role;
    const time = (at) => new Date(at).toLocaleTimeString('en-UG', { hour: '2-digit', minute: '2-digit' });
    async function load() {
      const t = S.trip; if (!t) return;
      try {
        const got = await K.api(`/trips/${t.id}/messages`);
        if (S.trip && S.trip.id === t.id) {
          // Keep what was sent or received while this list was on its way: the list doesn't have it yet.
          const last = Math.max(0, ...got.map((g) => g.id)), extra = (S.messages || []).filter((m) => (m.wait || m.failed || m.id > last) && !got.some((g) => g.id === m.id));
          S.messages = [...got, ...extra];
        }
      } catch { S.messages = S.messages || []; }   // offline: keep what we have
      if (S.chatOpen) drawLog();
    }
    function reset() { S.messages = []; S.unread = 0; seenId = saidSeen = 0; hideBanner(); if (call && call.state === 'over') clear(); }
    function got(m) {
      if (!S.trip || m.tripId !== S.trip.id) return;
      S.messages = S.messages || [];
      const i = S.messages.findIndex((x) => (m.cid && x.cid === m.cid) || (m.id && x.id === m.id));
      const old = i >= 0 && !S.messages[i].wait;
      if (i >= 0) S.messages[i] = m; else S.messages.push(m);
      if (S.chatOpen) { drawLog(); if (!mineIs(m) && !old) tone([[0, 660, 0.12]], 0.06); return; }
      if (mineIs(m) || old) return;
      S.unread = (S.unread || 0) + 1; badge();
      if (m.kind !== 'missed') banner(m);
    }
    // How many are unread, on every message button on screen.
    function badge() {
      document.querySelectorAll('#chatBtn').forEach((b) => {
        const d = b.querySelector('.dot'); if (d) d.remove();
        if (S.unread) b.insertAdjacentHTML('beforeend', `<span class="dot n">${S.unread > 9 ? '9+' : S.unread}</span>`);
      });
    }
    // A new message can't be missed: sound, buzz and a banner that opens the chat.
    let hide = null;
    const hideBanner = () => { clearTimeout(hide); const b = document.getElementById('msgBanner'); if (b) b.remove(); };
    function banner(m) {
      hideBanner(); buzz([120, 80, 120]); tone([[0, 784, 0.14], [0.16, 1046, 0.22]], 0.2);
      const b = document.createElement('button');
      b.id = 'msgBanner'; b.className = 'msg-banner'; b.type = 'button';
      b.innerHTML = `<span class="mb-ic" aria-hidden="true">${K.markSvg()}</span><span class="grow" role="status"><b>${K.esc(m.name)}${m.kind === 'pickup' ? ' moved the pickup' : m.kind === 'spot' ? ' sent an exact spot' : ''}</b><span>${K.esc(m.text)}</span></span><span class="mb-t" aria-hidden="true">now</span>`;
      // Swiped up, it goes away; tapped, it opens the chat.
      let y = null, gone = false;
      b.onpointerdown = (e) => { y = e.clientY; try { b.setPointerCapture(e.pointerId); } catch {} };
      b.onpointermove = (e) => { if (y !== null) b.style.transform = `translateY(${Math.min(0, e.clientY - y)}px)`; };
      b.onpointerup = b.onpointercancel = (e) => { gone = y !== null && y - e.clientY > 24; y = null; b.style.transform = ''; if (gone) hideBanner(); };
      b.onclick = () => { if (!gone) open(); }; document.body.appendChild(b); hide = setTimeout(hideBanner, 8000);
    }
    function send(x) {
      const m = { cid: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), tripId: S.trip.id, from: role, kind: 'text', at: new Date().toISOString(), wait: true, ...x };
      S.messages.push(m); drawLog(); push(m);
    }
    function push(m) {
      m.failed = false;
      o.sock().timeout(8000).emit('chat:send', { tripId: m.tripId, text: m.text, kind: m.kind, lat: m.lat, lng: m.lng, cid: m.cid }, (err, r) => {
        if (!err && r && r.ok) return got(r.message);
        const mine = S.messages.find((x) => x.cid === m.cid); if (!mine || !mine.wait) return;
        mine.failed = true; if (r && r.error) K.toast(r.error); drawLog();
      });
    }
    function open() {
      hideBanner(); S.unread = 0; badge();
      if (S.chatOpen || !there()) return;
      S.chatOpen = true; load();
      const x = other(), page = pageEl = document.createElement('div');
      page.className = 'page push-in'; page.id = 'chatPage'; page.style.zIndex = 870;
      page.innerHTML = `<div class="page-inner chat">
        <div class="page-head chat-head"><button class="btn icon-btn btn-ghost" data-x aria-label="Close chat">${K.ic('back')}</button>
          <span class="chat-who">${x.face}<b>${K.esc(x.booker || x.name)}</b><small>${K.esc(x.line)}</small></span>
          <button class="chat-call" data-call aria-label="Call ${K.esc(first())}">${K.ic('phone')}</button></div>
        <div class="chat-log" id="log" aria-live="polite"></div>
        <div class="quick">${o.quick().map((q) => `<button data-q="${K.esc(q)}">${K.esc(q)}</button>`).join('')}</div>
        <form class="chat-input" id="cf"><button type="button" class="chat-spot" data-spot aria-label="Send my exact spot">${K.ic('pin')}</button><span class="chat-field"><input id="ci" maxlength="500" placeholder="Message ${K.esc(appName())}" autocomplete="off" autocapitalize="sentences" enterkeyhint="send" aria-label="Message"><button class="chat-send" aria-label="Send" disabled><span>${svg(IC.up)}</span></button></span></form></div>`;
      o.app().appendChild(page);
      K.$('[data-x]', page).onclick = close;
      page.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => send({ text: b.dataset.q }));
      K.$('#cf', page).onsubmit = (e) => { e.preventDefault(); const i = K.$('#ci', page), v = i.value.trim(); if (v) { send({ text: v }); i.value = ''; i.oninput(); i.focus(); } };
      K.$('#ci', page).oninput = (e) => { K.$('.chat-send', page).disabled = !K.$('#ci', page).value.trim(); };
      K.$('[data-spot]', page).onclick = () => o.spot((p) => send({ kind: 'spot', text: p.text || 'I’m exactly here', lat: p.lat, lng: p.lng }));
      bind(page); drawLog();
      // The newest message stays in view when the keyboard opens or the space changes.
      if (window.ResizeObserver) { const log = K.$('#log', page); let end = true; log.addEventListener('scroll', () => { end = log.scrollHeight - log.scrollTop - log.clientHeight < 60; }, { passive: true }); new ResizeObserver(() => { if (end) log.scrollTop = log.scrollHeight; }).observe(log); }
    }
    function close() { S.chatOpen = false; const p = pageEl; pageEl = null; badge(); K.pop(p, () => o.redraw && o.redraw()); }
    function drawLog() {
      const log = pageEl && K.$('#log', pageEl); if (!log) return;
      const list = S.messages || [], here = o.myPlace && o.myPlace();
      const lastMine = [...list].reverse().find((m) => mineIs(m) && !m.wait && m.kind !== 'missed');
      // As in Messages: the time stands on its own after a pause, one person's messages sit together, and only the
      // last one has a tail.
      log.innerHTML = list.length ? list.map((m, i) => {
        const was = list[i - 1], nx = list[i + 1], gap = (a, b) => !a || !b || new Date(b.at) - new Date(a.at) > 5 * 60e3;
        if (m.kind === 'missed') return `<p class="chat-ev">${K.ic('phone', 'sm')} ${mineIs(m) ? `${K.esc(appName())} missed your call` : `You missed a call from ${K.esc(m.name)}`}, ${time(m.at)}</p>`;
        const same = (o_) => o_ && o_.kind !== 'missed' && mineIs(o_) === mineIs(m);
        const far = m.lat != null && here ? K.km(here, m) : null;
        const spot = m.lat != null ? `<span class="spot-t">${K.ic('pin', 'sm')} ${m.kind === 'pickup' ? 'Exact pickup' : 'Exact spot'}${far != null && !mineIs(m) ? `, ${metres(far)} from you` : ''}</span>` : '';
        const st = m.failed ? '' : m.wait ? 'Sending…' : m === lastMine ? (seenId >= m.id ? 'Seen' : 'Sent') : '';
        return `${gap(was, m) ? `<p class="chat-at">${time(m.at)}</p>` : ''}<div class="bubble${mineIs(m) ? ' me' : ''}${same(nx) && !gap(m, nx) ? '' : ' tail'}${same(was) && !gap(was, m) ? ' next' : ''}">${spot}${K.esc(m.text)}${m.lat != null && m.id ? `<button class="spot-b" data-map="${m.id}">Show on map</button>` : ''}</div>${st ? `<p class="chat-st">${st}</p>` : ''}${m.failed ? `<button class="chat-fail" data-again="${m.cid}">Not sent. Tap to try again.</button>` : ''}`;
      }).join('') : `<p class="chat-none">Only you and ${K.esc(appName())} can see these messages.</p>`;
      log.querySelectorAll('[data-again]').forEach((b) => b.onclick = () => { const m = S.messages.find((x) => x.cid === b.dataset.again); if (m) { push(m); drawLog(); } });
      log.querySelectorAll('[data-map]').forEach((b) => b.onclick = () => { const m = S.messages.find((x) => x.id === Number(b.dataset.map)); close(); if (m) o.onSpot(m); });
      log.scrollTop = log.scrollHeight;
      const theirs = [...list].reverse().find((m) => !mineIs(m) && m.id);
      if (theirs && theirs.id > saidSeen && document.visibilityState === 'visible') { saidSeen = theirs.id; o.sock().emit('chat:seen', { tripId: S.trip.id, id: theirs.id }); }
    }
    document.addEventListener('visibilitychange', () => { if (S.chatOpen && document.visibilityState === 'visible') load(); });

    // Call and message buttons inside `el` (the trip sheet, the chat page).
    function bind(el) {
      el.querySelectorAll('[data-call]').forEach((b) => b.onclick = press);
      const c = el.querySelector('#chatBtn'); if (c) c.onclick = open;
      badge();
    }
    // Opened from a message alert on the lock screen.
    let want = new URLSearchParams(location.search).get('open') === 'chat';
    if (want) history.replaceState(null, '', location.pathname);
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.open === 'chat') { if (S.trip) open(); else want = true; } });
    function tripShown() { if (want && S.trip) { want = false; open(); } }

    function listen(sock) {
      sock.on('chat:message', got);
      sock.on('chat:seen', (x) => { if (S.trip && x.tripId === S.trip.id) { seenId = Math.max(seenId, x.id); if (S.chatOpen) drawLog(); } });
      sock.on('call:incoming', incoming);
      sock.on('call:answered', answered);
      sock.on('call:signal', ({ id, data }) => { const c = call; if (!c || c.id !== id || !alive(c)) return; if (c.pc) signal(c, data); else c.signals.push(data); });
      sock.on('call:end', ended);
      sock.on('connect', () => {
        const c = call;
        if (c && c.id && c.state !== 'over' && (c.out || c.busy)) sock.emit('call:rejoin', { id: c.id }, (r) => {
          if (r && r.ok) { if (c.out && c.pc && c.pc.connectionState !== 'connected') offer(c, true); return; }
          if (alive(c) && !c.since) finish(c, 'The connection was lost.', { phone: true, again: true });
        });
        if (S.trip && S.messages) load();
      });
    }
    return { listen, bind, open, call: press, load, reset, tripShown, send };
  };
})();
