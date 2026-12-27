// Shared helpers for the rider, driver, admin and tracking pages.
(function () {
  const K = {};
  const APP = document.body.dataset.app || 'rider';
  const KEY = 'flytte_' + APP;
  // The app was called Kwata before Flytte: carry saved sign-ins and settings over once,
  // so nobody is signed out by the rename.
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.indexOf('kwata_') === 0) {
        const n = 'flytte_' + k.slice(6);
        if (localStorage.getItem(n) === null) localStorage.setItem(n, localStorage.getItem(k));
        localStorage.removeItem(k);
      }
    }
  } catch {}
  K.KAMPALA = { lat: 0.3136, lng: 32.5811 };
  // Map markers are pictures, not buttons: everything they show is also in the sheet below, so
  // screen readers and keyboards skip them instead of meeting a row of unnamed "buttons".
  if (window.L && L.Marker) L.Marker.mergeOptions({ keyboard: false });

  // ---------- error reporting ----------
  // Script errors on the phone go to the server log, and to Sentry when it's set up (src/monitor.js).
  // A few per page load at most, each message once.
  K.native = false; K.platform = 'web';   // the store apps set these in native.js
  // The store apps carry their own copy of these pages (tools/app-bundle.js) and mark it with the
  // server's address. There, server addresses ("/api/…", photos, website pages) go to that server;
  // on the website they stay relative. K.SITE is the public address for links people share.
  K.BASE = ((document.querySelector('meta[name="flytte-site"]') || {}).content || '').trim().replace(/\/+$/, '');
  K.SITE = K.BASE || location.origin;
  K.bundle = (document.querySelector('meta[name="flytte-bundle"]') || {}).content || null;
  K.url = (p) => (K.BASE && typeof p === 'string' && p.charAt(0) === '/' && p.charAt(1) !== '/' ? K.BASE + p : p);
  (function () {
    const sent = new Set();
    function report(e) {
      try {
        const msg = String(e.message || e).slice(0, 300);
        if (!msg || sent.has(msg) || sent.size >= 5 || /^Script error\.?$|^ResizeObserver loop/.test(msg)) return;   // browser noise, not our bugs
        sent.add(msg);
        const s = JSON.parse(localStorage.getItem(KEY) || 'null');
        fetch(K.url('/api/client-error'), { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(s && s.token ? { Authorization: 'Bearer ' + s.token } : {}) },
          body: JSON.stringify({ message: msg, name: e.name, stack: e.stack, source: e.source, line: e.line, app: APP, platform: K.platform, version: K.appVersion || '', page: location.pathname }) }).catch(() => {});
      } catch {}
    }
    window.addEventListener('error', (ev) => { if (ev.error || ev.message) report({ message: ev.message, name: ev.error && ev.error.name, stack: ev.error && ev.error.stack, source: ev.filename, line: ev.lineno }); });
    window.addEventListener('unhandledrejection', (ev) => { const r = ev.reason || {}; report({ message: r.message || String(r), name: r.name, stack: r.stack }); });
    K.reportError = report;
  })();

  // ---------- Android ----------
  // Android phones get: the hardware/gesture Back closing what's on top (not leaving the app), firmer
  // haptics, and on lighter phones solid surfaces instead of live blur.
  K.android = /Android/i.test(navigator.userAgent);
  if (K.android) {
    document.documentElement.classList.add('android');
    const mem = navigator.deviceMemory || 4, cores = navigator.hardwareConcurrency || 4;
    if (mem <= 4 || cores <= 4) document.documentElement.classList.add('lite');
  }

  K.PLACES = [
    { name: 'Entebbe International Airport', address: 'Entebbe', lat: 0.0424, lng: 32.4435, icon: 'plane' },
    { name: 'Acacia Mall', address: 'Kisementi, Kololo', lat: 0.33659, lng: 32.58773 },
    { name: 'Garden City Mall', address: 'Yusuf Lule Road', lat: 0.3199, lng: 32.59212 },
    { name: 'Kampala Old Taxi Park', address: 'Central Division', lat: 0.31223, lng: 32.57696 },
    { name: 'Makerere University', address: 'Makerere', lat: 0.33515, lng: 32.56823 },
    { name: 'Mulago National Referral Hospital', address: 'Mulago', lat: 0.33893, lng: 32.57579 },
    { name: 'Village Mall Bugolobi', address: 'Bugolobi', lat: 0.32014, lng: 32.61766 },
    { name: 'Ntinda Trading Centre', address: 'Ntinda', lat: 0.3536, lng: 32.6142 },
    { name: 'Kampala Serena Hotel', address: 'Kintu Road, Nakasero', lat: 0.31923, lng: 32.58637 },
  ];

  // ---------- icons ----------
  const P = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>',
    work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2"/>',
    pin: '<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    phone: '<path d="M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    msg: '<path d="M4 5h16v11H8l-4 4z"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    wallet: '<path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 7l12-3v3"/><circle cx="16.5" cy="13.5" r="1.3"/>',
    momo: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    chevDown: '<path d="m6 9 6 6 6-6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h.01"/>',
    logout: '<path d="M15 4h4v16h-4M10 17l5-5-5-5M15 12H3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    send: '<path d="m4 12 16-8-6 16-2-7z"/>',
    person: '<circle cx="12" cy="7" r="3.5"/><path d="M5 21v-1a7 7 0 0 1 14 0v1"/>',
    nav: '<path d="m12 3 7 18-7-4-7 4z"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
    star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
    plane: '<path d="M10 3h1l4 7h5a1.5 1.5 0 0 1 0 3h-5l-4 7h-1l1.5-7H7l-2 2.5H4l1-4-1-4h1L7 10h4.5z"/>',
    gift: '<rect x="3" y="8" width="18" height="13" rx="1"/><path d="M3 12h18M12 8v13M12 8c-2-4-6-4-6-1.5S10 8 12 8c2 0 6 1 6-1.5S14 4 12 8"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    sos: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5h.01"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    arrowR: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    bell: '<path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    idcard: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.2"/><path d="M6 16c.6-1.6 1.7-2.3 3-2.3s2.4.7 3 2.3M14 10h4M14 13h3"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.6 15 1.7 1.7 0 0 0 2 14H2a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 3.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6 1.7 1.7 0 0 0 10 3V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    chart: '<rect x="3.5" y="12.5" width="4.4" height="8" rx="1.3"/><rect x="9.8" y="3.5" width="4.4" height="17" rx="1.3"/><rect x="16.1" y="8.5" width="4.4" height="12" rx="1.3"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    power: '<path d="M12 3v9M6.3 7.3a8 8 0 1 0 11.4 0"/>',
    faceid: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1.5M15 9v1.5M12.5 9v3.5h-1M9.5 15.5a4 4 0 0 0 5 0"/>',
    fingerprint: '<path d="M6.5 18.5A10 10 0 0 1 5 13v-1a7 7 0 0 1 12.3-4.6M19 11.5V13c0 1.6-.3 3.2-.8 4.6M9 20a13 13 0 0 1-1.5-6.5V12a4.5 4.5 0 0 1 9 0v1.5a17 17 0 0 1-.6 4.5M12 12v1.5a14 14 0 0 0 1.6 6.5"/>',
    del: '<path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z"/><path d="m12 9.5 5 5M17 9.5l-5 5"/>',
  };
  K.ic = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${name === 'star' && cls.includes('fill') ? P.star : P[name] || ''}</svg>`;
  K.starSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg>';

  // ---------- vehicle art ----------
  // Flytte's own vehicle illustrations: one side-on style, graphite/silver with a single gold accent.
  // Standard rides are light, Comfort is a black executive sedan, delivery is a parcel, airport a plane.
  const VEH = { boda: 'Boda boda', car: 'Car', comfort: 'Comfort SUV', parcel: 'Parcel', errand: 'Errand', airport: 'Airport transfer' };
  K.ART = Object.fromEntries(Object.entries(VEH).map(([k, alt]) => [k, `<img class="art-img" src="/img/vehicles/${k}.svg" alt="" data-alt="${alt}" decoding="async">`]));
  Object.keys(VEH).forEach((k) => { const i = new Image(); i.src = `/img/vehicles/${k}.svg`; });
  K.artFor = (service, vehicleType) => K.ART[service] || (vehicleType === 'car' ? K.ART.car : K.ART.boda);

  // ---------- brand: the Flytte F (logo concept 01) ----------
  // Two swept wings, a swift mid-flight F split by a single feather cut. Top wing Deep Teal, lower
  // wing Lagoon on light backgrounds; both wings Saffron Gold on dark ones (see .wm-k in app.css).
  K.BRAND = { teal: '#073B42', lagoon: '#0E6E73', gold: '#F2B544' };
  K.F_PATHS = ['M76.82 0V21.29C76.82 27.37 73.58 32.99 68.31 36.03L26.95 59.91C23.05 62.16 7.5 68.5 0 86.42V57.23C0 49.27 4.25 41.9 11.15 37.92L26.95 28.8Z', 'M68.7 52.48V72.14C68.7 79.23 64.92 85.78 58.78 89.33L38.18 101.22C31.23 105.24 26.95 112.65 26.95 120.68V145.05H0V116.04C0 101.26 7.89 87.6 20.69 80.2L26.95 76.59Z'];
  K.fMark = (c1, c2 = c1) => `<path fill="${c1}" d="${K.F_PATHS[0]}"/><path fill="${c2}" d="${K.F_PATHS[1]}"/>`;
  // Map pin with the F inside (pickup pin on the map).
  K.logo = (pin = K.BRAND.teal, k = K.BRAND.gold, size = 64) => `<svg class="pin" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
    <path d="M32 3C19.3 3 9 13.1 9 25.6 9 42 32 61 32 61s23-19 23-35.4C55 13.1 44.7 3 32 3z" fill="${pin}"/>
    <g transform="translate(24.8 11.4) scale(.188)">${K.fMark(k)}</g></svg>`;
  K.markSvg = (cls = '') => `<svg class="wm-k ${cls}" viewBox="0 0 76.82 145.05" aria-hidden="true"><path class="f1" d="${K.F_PATHS[0]}"/><path class="f2" d="${K.F_PATHS[1]}"/></svg>`;
  K.wordmark = (driver) => `<div class="wm" aria-label="Flytte${driver ? ' Driver' : ''}">
    <div class="wm-row">${K.markSvg()}<span class="wm-t">flytte</span></div>
    ${driver ? '<div class="wm-sub">DRIVER</div>' : ''}
    <div class="wm-tag">${(driver ? ['EARN', 'DRIVE', 'GROW'] : ['RIDE LIGHT', 'ARRIVE SURE']).join('<i>•</i>')}</div></div>`;

  K.skyline = function (seed = 7) {
    let x = seed; const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
    let blds = '', wins = '', px = -10;
    while (px < 400) {
      const w = 18 + rnd() * 34, h = 50 + rnd() * 150, y = 220 - h;
      blds += `<rect x="${px.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h + 90}" fill="${rnd() > .5 ? '#121214' : '#17171A'}"/>`;
      if (rnd() > .7) blds += `<rect x="${(px + w / 2 - 1).toFixed(1)}" y="${(y - 18).toFixed(1)}" width="2" height="18" fill="#17171A"/>`;
      for (let wy = y + 8; wy < 214; wy += 10) for (let wx = px + 4; wx < px + w - 5; wx += 7) {
        const r = rnd();
        if (r > .62) wins += `<rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="3" height="4" fill="${r > .9 ? '#FFFFFF' : '#F2B544'}" opacity="${(.25 + rnd() * .6).toFixed(2)}"/>`;
      }
      px += w + 2 + rnd() * 4;
    }
    return `<svg viewBox="0 0 390 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs><linearGradient id="sk${seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0E0E10" stop-opacity="0"/><stop offset=".55" stop-color="#0E4E56" stop-opacity=".55"/><stop offset="1" stop-color="#0E0E10"/></linearGradient>
      <filter id="gl${seed}" x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur stdDeviation="3"/></filter></defs>
      <rect width="390" height="300" fill="url(#sk${seed})"/>
      ${blds}${wins}
      <rect y="218" width="390" height="82" fill="#0E0E10"/>
      <path d="M-20 300 C 90 250, 200 236, 410 232" stroke="#F2B544" stroke-width="6" fill="none" filter="url(#gl${seed})" opacity=".85"/>
      <path d="M-20 300 C 90 250, 200 236, 410 232" stroke="#FFE38A" stroke-width="2" fill="none"/>
      <path d="M-20 286 C 110 254, 230 246, 410 244" stroke="#FF8A00" stroke-width="3" fill="none" filter="url(#gl${seed})" opacity=".6"/>
    </svg>`;
  };

  // ---------- vehicle markers (top view) ----------
  const TOP = {
    car: '<svg viewBox="0 0 40 40"><rect x="12.5" y="4" width="15" height="32" rx="6" fill="#073B42" stroke="#fff" stroke-width="1.6"/><path d="M14.5 12.5c2-2.2 9-2.2 11 0v4h-11z" fill="#8C96A0"/><path d="M14.5 29c2 1.6 9 1.6 11 0v-3.5h-11z" fill="#8C96A0"/><rect x="14.5" y="17" width="11" height="8" rx="1" fill="#222"/></svg>',
    boda: '<svg viewBox="0 0 40 40"><rect x="17" y="3" width="6" height="34" rx="3" fill="#073B42" stroke="#fff" stroke-width="1.4"/><rect x="10" y="9" width="20" height="3.2" rx="1.6" fill="#141414" stroke="#fff" stroke-width="1"/><circle cx="20" cy="21" r="5.5" fill="#F2B544" stroke="#141414" stroke-width="1.8"/></svg>',
  };
  function bearing(a, b) {
    const toR = (d) => d * Math.PI / 180, toD = (r) => r * 180 / Math.PI;
    const y = Math.sin(toR(b.lng - a.lng)) * Math.cos(toR(b.lat));
    const x = Math.cos(toR(a.lat)) * Math.sin(toR(b.lat)) - Math.sin(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.cos(toR(b.lng - a.lng));
    return (toD(Math.atan2(y, x)) + 360) % 360;
  }
  // A marker that glides between GPS updates and turns to face its direction of travel.
  K.vehicle = function (map, ll, type = 'car', heading = 0) {
    const icon = L.divIcon({ className: '', html: `<div class="veh">${TOP[type] || TOP.car}</div>`, iconSize: [44, 44], iconAnchor: [22, 22] });
    const m = L.marker([ll.lat, ll.lng], { icon, interactive: false, zIndexOffset: 900 }).addTo(map);
    let cur = { lat: ll.lat, lng: ll.lng }, rot = heading || 0, raf;
    const setRot = () => { const el = m.getElement(); const v = el && el.querySelector('.veh'); if (v) v.style.transform = `rotate(${rot}deg)`; };
    setTimeout(setRot);
    m.moveTo = (lat, lng, hdg) => {
      const to = { lat, lng };
      const dist = Math.abs(to.lat - cur.lat) + Math.abs(to.lng - cur.lng);
      if (dist > 0.000015) {
        let b = Number.isFinite(hdg) && hdg !== null ? hdg : bearing(cur, to);
        let diff = ((b - rot + 540) % 360) - 180; rot = rot + diff; setRot();
      }
      cancelAnimationFrame(raf);
      // Glide for about the time until the next position arrives, easing in and out, so cars drive
      // smoothly instead of hopping; a far jump (a new driver) is placed straight away.
      const now = performance.now(), gap = m._last ? Math.min(4000, Math.max(800, now - m._last)) : 1000; m._last = now;
      const from = { ...cur }, t0 = now, dur = dist > 0.02 || K.reduced() ? 0 : gap * 0.95;
      const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
      const step = (t) => {
        const k = dur ? ease(Math.min(1, (t - t0) / dur)) : 1;
        cur = { lat: from.lat + (to.lat - from.lat) * k, lng: from.lng + (to.lng - from.lng) * k };
        m.setLatLng([cur.lat, cur.lng]);
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    };
    m.pos = () => cur;
    return m;
  };

  // ---------- session ----------
  K.session = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } },
    set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); localStorage.removeItem(KEY + '_out'); } catch {} },
    clear() { try { localStorage.removeItem(KEY); localStorage.removeItem(KEY + '_cache'); ['flytte_driver_form', 'flytte_code_rider', 'flytte_code_driver'].forEach((k) => localStorage.removeItem(k)); } catch {} },
  };
  K.token = () => (K.session.get() || {}).token;
  // Signed-in stays signed-in: if the phone cleared the app's saved sign-in, get it back from the
  // server's cookie copy. Skipped after the person logged out on this phone.
  K.resume = async function () {
    try { if (localStorage.getItem(KEY + '_out')) return false; } catch {}
    try {
      const r = await fetch(K.url('/api/auth/resume'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: APP }) });
      const j = await r.json();
      if (j && j.session && j.session.token) { K.session.set(j.session); return true; }
    } catch {}
    return false;
  };
  // Log out only when the person chooses to.
  K.logout = async function () {
    try { localStorage.setItem(KEY + '_out', '1'); } catch {}
    try { await fetch(K.url('/api/auth/logout'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(K.token() ? { Authorization: 'Bearer ' + K.token() } : {}) }, body: JSON.stringify({ app: APP }) }); } catch {}
    K.session.clear(); location.reload();
  };
  // Start the app: signed in → start(); otherwise try to resume, then show sign-in.
  K.boot = function (start, showAuth) {
    if (K.token()) return start();
    // Almost always there is nothing to get back, so a slow connection never holds up the sign-in page:
    // it shows after a moment, and the app still opens by itself if the answer turns out to be yes.
    let shown = false;
    const t = setTimeout(() => { shown = true; showAuth(); }, 350);
    K.resume().then((ok) => { clearTimeout(t); if (ok) start(); else if (!shown) showAuth(); });
  };

  // Last-known data (profile, settings, trips) so the app can draw instantly on open,
  // then refresh from the server. Tied to the signed-in account; cleared on log out.
  K.cache = {
    all() { const id = ((K.session.get() || {}).user || {}).id || null; try { const c = JSON.parse(localStorage.getItem(KEY + '_cache')); return c && c.u === id ? c : { u: id, d: {} }; } catch { return { u: id, d: {} }; } },
    get(name) { return this.all().d[name]; },
    set(name, value) { try { const c = this.all(); c.d[name] = value; localStorage.setItem(KEY + '_cache', JSON.stringify(c)); } catch {} },
  };

  // Back after a lost connection, a locked screen or another app: bring the trip on screen up to date.
  // shown(): the trip on screen. onTrip: takes the news. gone(): the trip is no longer this person's.
  // Without a connection nothing changes; the next reconnect tries again.
  K.LIVE = ['requested', 'accepted', 'arrived', 'in_progress'];
  K.catchUp = async function ({ shown, onTrip, gone }) {
    let a; try { a = await K.api('/trips/active'); } catch { return; }
    const t = shown();
    if (t && K.LIVE.includes(t.status) && (!a || a.id !== t.id)) {
      try { onTrip(await K.api(`/trips/${t.id}/now`), true); }
      catch (e) { if (e.status === 403 || e.status === 404) gone(); else return; }
    }
    if (a) onTrip(a);
    return a;
  };

  // Photos and documents: switching to another app (or a call) mid-upload can cut the connection.
  // Send it again by itself once Flytte is back on screen (up to twice), so the photo isn't lost.
  // Only for uploads the server stores as "the latest one" (saving twice changes nothing).
  K.upload = async function (path, body, opts = { timeout: 90000 }) {
    for (let i = 0; ; i++) {
      try { return await K.api(path, body, 'POST', opts); }
      catch (e) {
        if (!e.net || i >= 2) throw e;
        if (document.visibilityState !== 'visible') await new Promise((r) => { const f = () => { if (document.visibilityState === 'visible') { document.removeEventListener('visibilitychange', f); r(); } }; document.addEventListener('visibilitychange', f); });
        await new Promise((r) => setTimeout(r, 800));
      }
    }
  };
  K.api = async function (path, body, method, { timeout = 20000 } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const t = K.token();
    if (t) headers.Authorization = 'Bearer ' + t;
    let res;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl && setTimeout(() => ctl.abort(), timeout); // never leave a button spinning forever
    try {
      res = await fetch(K.url('/api' + path), { method: method || (body ? 'POST' : 'GET'), headers, body: body ? JSON.stringify(body) : undefined, signal: ctl ? ctl.signal : undefined });
    } catch (e) {
      throw Object.assign(new Error(e && e.name === 'AbortError' ? 'Flytte is taking too long to respond. Check your connection and try again.'
        : navigator.onLine === false ? 'You’re offline. Check your data or Wi-Fi and try again.' : 'Couldn’t reach Flytte. Check your connection and try again.'), { net: true });
    } finally { if (timer) clearTimeout(timer); }
    if (res.status >= 500 && res.status !== 503) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'Something went wrong on our side. Please try again in a moment.');
    }
    const data = await res.json().catch(() => ({}));
    // A renewed sign-in from the server (sessions slide forward while the app is used).
    const nt = res.headers.get('X-Session-Token');
    if (nt && t) { const s = K.session.get(); if (s && s.token === t) { s.token = nt; K.session.set(s); } }
    // Sign out only when the server says the sign-in itself is no longer valid, never for a wrong code etc.
    if (res.status === 401 && t && data.code === 'SESSION') { K.session.clear(); location.reload(); }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { code: data.code, status: res.status });
    return data;
  };

  // ---------- formatting ----------
  K.ugx = (n) => 'UGX ' + Math.round(Number(n) || 0).toLocaleString('en-UG');
  K.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Countries Flytte serves; numbers go to the server as +<code><9 digits>.
  K.COUNTRIES = [
    { id: 'UG', cc: '256', flag: '🇺🇬', name: 'Uganda', ex: '772 123 456', re: /^(7\d{8}|[234]\d{8})$/ },
    { id: 'KE', cc: '254', flag: '🇰🇪', name: 'Kenya', ex: '712 345 678', re: /^[17]\d{8}$/ },
    { id: 'TZ', cc: '255', flag: '🇹🇿', name: 'Tanzania', ex: '712 345 678', re: /^[67]\d{8}$/ },
    { id: 'RW', cc: '250', flag: '🇷🇼', name: 'Rwanda', ex: '788 123 456', re: /^7[2389]\d{7}$/ },
  ];
  const byId = (id) => K.COUNTRIES.find((c) => c.id === id);
  K.country = (id) => { if (id && byId(id)) return byId(id); let v = null; try { v = localStorage.getItem('flytte_cc'); } catch {} return byId(v) || K.COUNTRIES[0]; };
  K.setCountry = (id) => { try { localStorage.setItem('flytte_cc', id); } catch {} };
  // Any form (+254 712…, 254712…, 0712…, 712…) → "+254712345678", or null if it isn't a valid number.
  K.e164 = (raw, id) => {
    const s = String(raw || '').trim(); let d = s.replace(/\D/g, ''); if (!d) return null;
    if (s.startsWith('00')) d = d.slice(2);
    const z = K.COUNTRIES.find((x) => d.startsWith(x.cc + '0') && d.length === x.cc.length + 10); if (z) d = z.cc + d.slice(z.cc.length + 1);
    let c = K.COUNTRIES.find((x) => d.startsWith(x.cc) && d.length === x.cc.length + 9), nsn;
    if (c) nsn = d.slice(c.cc.length); else { c = K.country(id); nsn = d.startsWith('0') ? d.slice(1) : d; }
    return c.re.test(nsn) ? '+' + c.cc + nsn : null;
  };
  K.validPhone = (raw, id) => !!K.e164(raw, id);
  K.countryOf = (e164) => K.COUNTRIES.find((c) => String(e164 || '').replace(/\D/g, '').startsWith(c.cc)) || K.COUNTRIES[0];
  // Uganda numbers read the local way (0772 123 456); other countries with their code (+254 712 345 678).
  K.prettyPhone = (e164) => {
    const d = String(e164 || '').replace(/\D/g, ''); const c = K.COUNTRIES.find((x) => d.startsWith(x.cc) && d.length === x.cc.length + 9);
    if (!c) return String(e164 || '');
    const n = d.slice(c.cc.length).replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3');
    return c.id === 'UG' ? '0' + n : `+${c.cc} ${n}`;
  };
  // ---------- forms that help while you type ----------
  // Take amounts the way people write them: 50,000 / 50k / UGX 50 000 / 50,000/= / 1.5m. NaN if it isn't one.
  K.amount = (raw) => {
    const s = String(raw == null ? '' : raw).toLowerCase().replace(/ugx|ush|shs?|\/=|[\s,]/g, '').replace(/^(\d{1,3})((?:\.\d{3})+)$/, (m, a, b) => a + b.replace(/\./g, ''));
    const m = /^(\d+(?:\.\d+)?)([km])?$/.exec(s);
    return m ? Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1)) : NaN;
  };
  K.num = (n) => (Number.isFinite(Number(n)) && n !== '' && n != null ? Math.round(Number(n)).toLocaleString('en-US') : '');
  // "ufa123x" → "UFA 123X". Anything unusual is only tidied, never refused here.
  K.plate = (raw) => { const s = String(raw || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(), m = /^([A-Z]{2,3})(\d{3})([A-Z]{1,2})$/.exec(s.replace(/ /g, '')); return m ? `${m[1]} ${m[2]}${m[3]}` : s; };
  // Fill a box from a button, as if it had been typed.
  K.fill = (el, v) => { el.value = el.dataset.money != null ? K.num(v) : v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  // Commas appear while typing an amount.
  document.addEventListener('input', (e) => {
    const el = e.target; if (!el || !el.dataset || el.dataset.money == null || !/^[\d,]+$/.test(el.value)) return;
    if (el.selectionStart !== el.value.length) return;   // editing in the middle: leave the cursor alone
    const v = K.num(el.value.replace(/,/g, '')); if (v !== el.value) el.value = v;
  }, true);
  document.addEventListener('focusout', (e) => { const el = e.target; if (el && el.dataset && el.dataset.money != null) { const n = K.amount(el.value); if (Number.isFinite(n)) el.value = K.num(n); } });
  // Pasting "123 456", "123-456" or a whole message into a code box keeps just the code.
  document.addEventListener('paste', (e) => {
    const el = e.target; if (!el || el.tagName !== 'INPUT' || el.inputMode !== 'numeric' || !(el.maxLength > 0 && el.maxLength <= 8)) return;
    const t = ((e.clipboardData && e.clipboardData.getData('text')) || '').replace(/(\d)[ \-](?=\d)/g, '$1');
    const code = (new RegExp(`(?:^|\\D)(\\d{${el.maxLength}})(?!\\d)`).exec(t) || [])[1] || t.replace(/\D/g, '').slice(0, el.maxLength);
    if (!code) return;
    e.preventDefault(); el.value = code; el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // Checks for each kind of box. Each returns what to fix, or '' when it's fine; `tidy` neatens a good answer.
  const ccOf = (el, o) => (el.dataset.cc || (o && o.cc) || undefined);
  K.rule = {
    text: (msg, min = 1) => ({ test: (v) => (v.trim().length >= min ? '' : msg) }),
    phone: (o = {}) => ({
      optional: !!o.optional,
      test: (v, el) => { if (K.e164(v, ccOf(el, o))) return ''; const d = v.replace(/\D/g, '').length; return !d ? (o.msg || 'Enter a mobile number.') : d < 9 ? 'This number is too short. Check that all the digits are there.' : `Check this number. It should look like ${el.dataset.cc ? '0' + K.country(el.dataset.cc).ex : o.eg || '0772 123456'}.`; },
      tidy: (v, el) => (el.dataset.cc ? v : K.prettyPhone(K.e164(v, ccOf(el, o)))),
    }),
    money: ({ min = 0, max = Infinity, msg, optional } = {}) => ({ optional, test: (v) => { const n = K.amount(v); return !Number.isFinite(n) ? (msg || 'Enter an amount, for example 50,000.') : n < min ? `The minimum is ${K.ugx(min)}.` : n > max ? `The maximum is ${K.ugx(max)}.` : ''; } }),
    plate: { test: (v) => { const p = K.plate(v); return p.length >= 4 && /[A-Z]/.test(p) && /\d/.test(p) ? '' : 'Enter the number plate as it appears on the vehicle, for example UFA 123X.'; }, tidy: K.plate },
    password: { test: (v) => (v.length >= 6 ? '' : `Use at least 6 characters${v.length ? ` (${6 - v.length} more)` : ''}.`) },
    email: { test: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) ? '' : 'Enter a full email address, for example name@gmail.com.'), tidy: (v) => v.trim() },
  };
  // Live checks. A mistake shows under its own box once the person leaves it, and clears as they fix it.
  // While they are still typing for the first time, only good news shows.
  // rules: { id: K.rule… }. Returns { check() } for the button: true when all is well, else goes to the first problem.
  K.live = (root, rules) => {
    const at = {};
    const show = (id, msg, good) => {
      const { el, note } = at[id];
      el.classList.toggle('bad', !!msg); el.classList.toggle('good', !msg && !!good);
      if (msg) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
      if (note.textContent !== msg) note.textContent = msg;
      at[id].shown = !!msg;
    };
    const judge = (id, final) => {
      const { el, rule } = at[id], v = el.value;
      if (!v.trim()) { show(id, final && !rule.optional ? rule.test(v, el) : '', false); return !!rule.optional; }
      const bad = rule.test(v, el);
      if (!bad) show(id, '', true); else if (final || at[id].shown) show(id, bad, false); else show(id, '', false);
      return !bad;
    };
    for (const id of Object.keys(rules)) {
      const el = root.querySelector('#' + id); if (!el) continue;
      const note = document.createElement('p'); note.className = 'fld-note'; note.id = `${id}-note`; note.setAttribute('role', 'alert');
      (el.closest('.phone-field, .pw-field') || el).insertAdjacentElement('afterend', note);
      el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'), note.id].filter(Boolean).join(' '));
      at[id] = { el, note, rule: rules[id], shown: false };
      el.addEventListener('input', () => judge(id, false));
      // A short pause, so a button being pressed doesn't move away from under the finger.
      el.addEventListener('blur', () => setTimeout(() => {
        if (!el.isConnected || document.activeElement === el || !el.value.trim()) return;
        if (judge(id, true) && rules[id].tidy) el.value = rules[id].tidy(el.value, el);
      }, 180));
      if (el.value.trim()) judge(id, false);
    }
    return { check: (only) => { const bad = Object.keys(at).filter((id) => (!only || only.includes(id)) && !judge(id, true)); if (bad.length) at[bad[0]].el.focus(); return !bad.length; } };
  };
  // Tap instead of remembering or retyping: a row of suggestions under a box.
  K.picks = (list, target, label) => (list.length ? `<div class="chips picks" role="group" aria-label="${K.esc(label)}">${list.map((x) => { const v = typeof x === 'object' ? x : { t: x, v: x }; return `<button type="button" class="chip" data-pick="${target}" data-v="${K.esc(v.v)}">${K.esc(v.t)}</button>`; }).join('')}</div>` : '');
  K.bindPicks = (root) => root.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => K.fill(root.querySelector('#' + b.dataset.pick), b.dataset.v));
  K.COLOURS = ['Red', 'Black', 'Blue', 'White', 'Silver', 'Grey'];
  K.MAKES = { boda: ['Bajaj Boxer', 'TVS', 'Honda', 'Yamaha'], car: ['Toyota Premio', 'Toyota Wish', 'Toyota Noah', 'Subaru Forester'] };
  // People this phone has booked or sent to before (kept only on this phone, for this account).
  K.people = {
    list: () => K.cache.get('people') || [],
    add(name, phone) { const p = K.e164(phone); if (!name || !p) return; K.cache.set('people', [{ name: name.trim(), phone: p }, ...this.list().filter((x) => x.phone !== p)].slice(0, 6)); },
    row() { const l = this.list(); return l.length ? `<div class="chips picks" role="group" aria-label="People you’ve used before">${l.map((x, i) => `<button type="button" class="chip" data-person="${i}">${K.esc(x.name)}</button>`).join('')}</div>` : ''; },
    bind(root, nameId, phoneId) { root.querySelectorAll('[data-person]').forEach((b) => b.onclick = () => { const x = this.list()[+b.dataset.person]; if (x) { K.fill(root.querySelector('#' + nameId), x.name); K.fill(root.querySelector('#' + phoneId), K.prettyPhone(x.phone)); } }); },
  };
  // A button that says what it's doing. Returns a function that puts it back.
  K.busy = (btn, label) => { const was = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spin" aria-hidden="true"></span> ${K.esc(label)}`; return () => { btn.disabled = false; btn.innerHTML = was; }; };
  // Names typed all in capitals read as shouting: "JACOB KAMATE" is shown as "Jacob Kamate". Anything with small
  // letters is left as typed, and so are model codes ("TVS", "CB125").
  K.tidy = (s) => { s = String(s || ''); if (/\p{Ll}/u.test(s)) return s; return s.replace(/[\p{L}\p{N}]+/gu, (w) => (/\d/.test(w) || (w.length < 5 && !/[AEIOUY]/.test(w)) ? w : w[0] + w.slice(1).toLowerCase())); };
  K.initials = (name) => String(name || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  K.first = (name) => String(name || '').split(' ')[0];
  // A star only ever stands beside a real rating: until there is one, the trips done, or plain words.
  K.rating = (r, n) => `<span class="rating">${r ? `<span class="star-ic" aria-hidden="true">★</span><b>${r}</b>${n ? ` (${n} trip${n > 1 ? 's' : ''})` : ''}` : n ? `${n} trip${n > 1 ? 's' : ''}` : 'No ratings yet'}</span>`;
  K.when = (d) => new Date(d).toLocaleString('en-UG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  K.clock = (minsFromNow) => new Date(Date.now() + minsFromNow * 60e3).toLocaleTimeString('en-UG', { hour: '2-digit', minute: '2-digit' });
  K.$ = (sel, root) => (root || document).querySelector(sel);
  K.km = (a, b) => {
    const R = 6371, toR = (x) => x * Math.PI / 180;
    const h = Math.sin(toR(b.lat - a.lat) / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(toR(b.lng - a.lng) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  K.etaMin = (a, b) => Math.max(1, Math.round(((K.km(a, b) * 1.3) / 20) * 60));

  let toastTimer;
  K.toast = function (text, ms = 3500) {
    let el = document.getElementById('toast');
    if (el) el.remove();
    el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status');
    el.textContent = text; document.body.appendChild(el);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.remove(), ms);
  };

  // ---------- Back button ----------
  // Every dialog, sheet page and tab page that opens gets a history entry, so Back (Android's button or
  // gesture, or a browser's back) closes the top one instead of leaving Flytte. Closing it with its own
  // button removes the entry again. On Android, Back at the home screen asks once before closing the app.
  (function () {
    if (!history.pushState || APP === 'admin') return;
    const open = []; let skip = 0, lastRoot = 0;
    const isLayer = (n) => n.nodeType === 1 && n.classList && (n.classList.contains('overlay') || n.classList.contains('page'));
    const closeLayer = (el) => {
      el._viaBack = true;
      if (el.classList.contains('overlay')) el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      else if (el.dataset.tabpage) { const h = document.querySelector('[data-tab="home"]'); h ? h.click() : el.remove(); }
      else { const x = el.querySelector('[data-x]'); x ? x.click() : el.remove(); }
    };
    new MutationObserver((muts) => {
      for (const m of muts) {
        m.addedNodes.forEach((n) => { if (isLayer(n) && !open.includes(n)) { open.push(n); history.pushState({ flytte: open.length }, ''); } });
        m.removedNodes.forEach((n) => {
          const i = open.indexOf(n); if (i < 0) return;
          open.splice(i, 1);
          if (!n._viaBack) { skip++; history.back(); }
        });
      }
    }).observe(document.body, { childList: true, subtree: true });
    // Android: one entry under the app, so Back at the home screen can ask before leaving.
    if (K.android) history.pushState({ flytte: 0 }, '');
    addEventListener('popstate', () => {
      if (skip) { skip--; return; }
      const top = open[open.length - 1];
      if (top) { closeLayer(top); return; }
      if (!K.android) return;
      if (K.onRootBack && K.onRootBack()) { history.pushState({ flytte: 0 }, ''); return; }   // e.g. leave "Choose a ride" for home
      // First Back at the home screen: ask. A second Back within 2.5 s finds nothing left and closes the app;
      // after that the question is armed again.
      K.toast('Press back again to close Flytte', 2500);
      clearTimeout(lastRoot);
      lastRoot = setTimeout(() => { if (!open.length && document.visibilityState === 'visible') history.pushState({ flytte: 0 }, ''); }, 2500);
    });
  })();

  // ---------- connection status ----------
  // A calm banner while the phone has no connection; it disappears by itself when it's back.
  K.netBanner = (on, text) => {
    document.documentElement.classList.toggle('is-offline', !!on && navigator.onLine === false);
    let el = document.getElementById('netBanner');
    if (!on) { if (el) { el.classList.add('out'); setTimeout(() => el.remove(), 250); } return; }
    if (!el) { el = document.createElement('div'); el.id = 'netBanner'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.classList.remove('out'); el.textContent = text;
  };
  addEventListener('offline', () => K.netBanner(true, 'You’re offline. Flytte will reconnect when your data or Wi-Fi is back.'));
  addEventListener('online', () => { K.netBanner(false); K.toast('Back online'); });
  if (navigator.onLine === false) setTimeout(() => K.netBanner(true, 'You’re offline. Flytte will reconnect when your data or Wi-Fi is back.'), 0);

  // iOS-style navigation: pages slide in from the right and back out to the right.
  K.reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  K.pop = (el, after) => {
    if (!el || el._popping) return; el._popping = true;
    el.classList.remove('push-in'); el.classList.add('push-out');
    setTimeout(() => { el.remove(); after && after(); }, K.reduced() ? 0 : 330);
  };

  // A notification-style haptic for moments that matter (driver accepted or arrived, trip done,
  // new request): the store app uses the phone's own success / warning patterns (native.js);
  // the web vibrates with `pattern` when given, else a light tap.
  K.hapticNotify = (type = 'SUCCESS', pattern) => {
    try { if (K.reduced()) return; if (pattern && navigator.vibrate) navigator.vibrate(pattern); else K.haptic(); } catch {}
  };
  // Hooks the store app listens to (native.js): trip changes (lock-screen trip card), and a
  // 5-star rating (the store's own review prompt). No-ops on the web.
  K.mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  K.onTrip = () => {};
  K.onGreatRating = () => {};

  // Light haptic tap (tab change, sheet snapping to a stop, swipe-to-dismiss). Android uses the
  // vibration API; iOS 18+ gives a system haptic when a switch control is toggled. Silent elsewhere.
  let hapSw;
  K.haptic = () => {
    try {
      if (K.reduced()) return;
      if (navigator.vibrate) { navigator.vibrate(K.android ? 16 : 8); return; }   // Android motors barely register 8 ms
      if (!/iP(hone|ad|od)/.test(navigator.userAgent)) return;
      if (!hapSw) {
        hapSw = document.createElement('label');
        hapSw.setAttribute('aria-hidden', 'true');
        hapSw.style.cssText = 'position:fixed;left:-99px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
        hapSw.innerHTML = '<input type="checkbox" switch tabindex="-1">';
        document.body.appendChild(hapSw);
      }
      const keep = document.activeElement;
      hapSw.click();
      if (keep && keep !== document.activeElement && keep.focus) keep.focus({ preventScroll: true });
    } catch {}
  };

  // Tab bar: the glass lens slides to whichever tab is selected.
  const syncLens = (bar) => {
    if (!bar) return;
    const tabs = [...bar.querySelectorAll('[data-tab]')], i = tabs.findIndex((b) => b.getAttribute('aria-current') === 'page');
    bar.style.setProperty('--n', tabs.length || 1);
    if (i >= 0) bar.style.setProperty('--i', i);
  };
  new MutationObserver((muts) => {
    let bar = null;
    for (const m of muts) {
      if (m.type === 'attributes') { if (m.target.closest && m.target.getAttribute('aria-current') === 'page') { bar = m.target.closest('.tabbar'); if (bar && m.oldValue !== 'page' && bar._lensReady) K.haptic(); } }
      else for (const n of m.addedNodes) if (n.nodeType === 1) { const b = n.matches('.tabbar') ? n : n.querySelector && n.querySelector('.tabbar'); if (b) { syncLens(b); b._lensReady = true; } }
    }
    if (bar) syncLens(bar);
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current'], attributeOldValue: true });

  // Navigation bars: the large title collapses into a small centred title once it scrolls under
  // the bar, and the scroll edge effect (soft blur under the bar) appears once content scrolls.
  document.addEventListener('scroll', (e) => {
    const p = e.target;
    if (!p.classList || !p.classList.contains('page')) return;
    const top = p.scrollTop, title = p.querySelector('.page-title');
    p.classList.toggle('edge', top > 2);
    if (!title) return;
    if (!p.classList.contains('nav-large') && !p.querySelector(':scope > .nav-bar')) {
      const bar = document.createElement('div'); bar.className = 'nav-bar'; bar.setAttribute('aria-hidden', 'true');
      bar.innerHTML = '<span></span>'; p.prepend(bar);
    }
    const bar = p.querySelector(':scope > .nav-bar > span');
    if (bar && bar.textContent !== title.textContent) bar.textContent = title.textContent;
    // The small title appears only once the large one has gone under the bar, never both at once
    // (and never during the rubber-band bounce at the top).
    const pr = p.getBoundingClientRect(), tr = title.getBoundingClientRect();
    const head = p.classList.contains('nav-large') && p.querySelector('.page-head');
    const barBottom = head ? head.getBoundingClientRect().bottom : pr.top + (parseFloat(getComputedStyle(p).paddingTop) || 0);
    p.classList.toggle('scrolled', top > 0 && tr.bottom <= barBottom + 2);
  }, true);

  // ---------- Mobile Money networks ----------
  // Uganda: MTN 076, 077, 078; Airtel 070, 074, 075. Works from +256… or 07… numbers.
  K.momoNet = (phone) => {
    const d = String(phone || '').replace(/\D/g, '').replace(/^256/, '').replace(/^0/, '');
    if (/^7[678]\d{7}$/.test(d)) return 'mtn';
    if (/^7[045]\d{7}$/.test(d)) return 'airtel';
    return null;
  };
  K.momoName = (net) => (net === 'mtn' ? 'MTN MoMo' : net === 'airtel' ? 'Airtel Money' : 'Mobile Money');
  K.momoUssd = (net) => (net === 'mtn' ? '*165#' : net === 'airtel' ? '*185#' : null);
  // The networks' own logos (MTN from mtn.co.ug, Airtel Africa's red mark), used only to show which one is being paid with.
  K.momoLogo = (net) => net === 'mtn'
    ? '<svg viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="9" fill="#FFCB05"/><path transform="translate(3 10) scale(.04939)" fill="#1D1D1B" d="M283.46,0C126.91,0,0,63.46,0,141.73S126.91,283.46,283.46,283.46,566.93,220,566.93,141.73,440,0,283.46,0Zm0,261.09c-144.19,0-261.08-53.44-261.08-119.36S139.27,22.38,283.46,22.38,544.55,75.81,544.55,141.73,427.66,261.09,283.46,261.09ZM247.72,116.87V94.49h80v22.38h-28.8V189H276.51V116.87Zm176.5-22.38V189H401.84l-40.59-56.25V189H338.88V94.49h22.37l40.59,56.25V94.49ZM142.05,189V94.49h22.38l24.86,38.24,24.86-38.24h22.38V189H214.15V135.53l-17,26.09H181.4l-17-26.09V189Z"/></svg>'
    : net === 'airtel'
      ? '<svg viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="9" fill="#E40000"/><g transform="translate(5 4.9) scale(.314)" fill="#fff"><path d="m 45.31305,52.114374 -4.94125,0.8062 0.0487,17.9475 c 0.0138,4.0238 2.3675,5.92 6.30625,5.9075 0.94625,0 1.835,-0.1825 1.835,-0.1825 l -0.009,-2.9875 c -0.0538,-0.01 -0.4175,-0.01 -0.69375,-0.015 -2.0775,-0.067 -2.49,-1.21 -2.495,-2.5275 l -0.0275,-10.1012 3.18125,-0.01 -0.01,-3.5425 -3.17875,0.01 -0.0163,-5.305 z m 30.56937,21.3862 c -2.0075,-0.1462 -2.43,-1.025 -2.4325,-2.4925 l -0.0537,-18.9987 -4.8275,0.8375 0.0487,17.8637 c 0.01,4.2313 2.31375,6.0388 6.16,6.0275 0.825,0 1.845,-0.1987 1.845,-0.1987 l -0.007,-3.0325 c 0,0 -0.4525,0.014 -0.7325,-0.01 m -48.33,-12.603 0.0362,15.7787 4.915,-0.014 -0.04,-14.855 c 0.64375,-0.6238 2.005,-1.1788 3.29375,-1.235 1.19875,-0.05 1.9775,0.1987 1.9775,0.1987 l 1.3525,-3.06 c -0.53125,-0.2537 -1.79,-0.5787 -3.25125,-0.575 -2.1175,0.01 -5.36625,0.6363 -8.28375,3.7613 m 31.66313,12.638 c -1.3225,0 -2.22,-0.4275 -2.8025,-1.0538 -0.87125,-0.9375 -1.2625,-2.8662 -1.165,-4.91 l 10.3975,-0.029 0,-0.4788 c -0.11,-6.8087 -2.44125,-9.8962 -7.52125,-9.8825 -5.6675,0.016 -7.86375,5.23 -7.8925,10.1363 -0.025,3.0962 1.15,6.2112 3.3025,7.985 1.295,1.0787 3.105,1.67 5.19625,1.665 1.1425,0 2.335,-0.1725 3.41875,-0.5113 2.0825,-0.6525 3.62,-1.7725 3.62,-1.7725 l -1.37125,-2.795 c -0.24125,0.1838 -2.31625,1.6388 -5.1825,1.6463 m -1.08375,-12.7675 c 2.145,-0.01 2.465,2.32 2.4675,3.7637 l -5.215,0.014 c 0.0788,-1.8575 0.84375,-3.7725 2.7475,-3.7775 m -49.778,-3.6008 c -2.305,0.01 -4.3725,0.6638 -6.49625,1.7313 l -0.5425,0.275 1.30375,2.89 0.7325,-0.3475 c 1.49875,-0.68 3.1075,-1.135 4.55,-1.0788 1.745,0.068 2.46375,0.8663 2.46875,2.54 l 0.002,0.9788 -2.85875,0.01 c -4.59375,0.011 -7.44125,2.4575 -7.51375,6.235 0.0113,3.5887 3.015,6.6787 7.17875,6.6662 3.3575,-0.01 6.20125,-1.1112 8.11625,-3.0362 l -0.0263,-10.2488 c -0.015,-4.9912 -3.585,-6.6237 -6.915,-6.6137 m 2.03875,15.915 c -0.47375,0.3337 -1.44375,0.625 -2.5025,0.6275 -1.93875,0.01 -2.81875,-1.4775 -2.79125,-3.21 0.0312,-1.4388 0.9225,-3.0688 3.34375,-3.075 l 1.93375,-0.01 0.0163,5.6625 z m 8.52087,3.601 4.82125,-0.014 -0.0538,-19.2012 -4.81875,0.8 0.0512,18.415 z m 2.3865,-26.8852 c -1.7125,0 -3.10875,1.3838 -3.10125,3.0738 0.002,1.7237 1.3575,3.0712 3.07625,3.065 1.7175,0 3.05875,-1.3538 3.0525,-3.06 0.0263,-0.815 -0.27375,-1.585 -0.84,-2.1625 -0.57375,-0.5938 -1.3525,-0.9188 -2.1875,-0.9163"/><path d="m 57.01467,8.7188745 c -0.81,-2.565 -2.3725,-4.6738 -4.635,-6.2625 -0.265,-0.215 -3.09375,-2.47130005 -8.41375,-2.456300047333 C 39.09842,0.01407445 33.76717,1.9050745 28.11842,5.6325745 l -0.1775,0.1188 -0.0275,0.015 -0.505,0.3187 -0.435,0.2963 c -1.15375,0.7862 -2.2575,1.6375 -3.28375,2.545 -2.38375,2.3199995 -5.1,6.1924995 -4.91875,9.4736995 0.075,1.3963 0.65875,2.53 1.735,3.3688 0.96875,0.7587 2.18,1.1387 3.59,1.1337 2.9025,-0.01 6.075,-1.5937 8.24375,-2.9337 l 0.41,-0.2825 c 0.37875,-0.2475 0.75625,-0.5013 1.1325,-0.7588 l 0.37375,-0.2487 c 3.08125,-2.0788 6.2725,-4.2288 9.86625,-5.49 0.9325,-0.3263 1.7475,-0.4838 2.5,-0.4863 0.37125,0 0.7325,0.036 1.08,0.12 1.09375,0.2488 1.89875,0.8675 2.37875,1.845 0.84,1.7013 0.64875,4.3838 -0.48,6.8425 -1.54125,3.3513 -4.19125,6.655 -7.8825,9.8263 -1.87375,1.61 -3.615,2.8575 -5.1625,3.7062 l -0.13875,0.074 c -0.71875,0.4 -1.5325,0.8462 -2.38875,1.1762 l -0.1175,0.044 c -0.25625,0.096 -0.4725,0.1837 -0.66875,0.2487 -2.3325,0.6325 -2.29375,-0.4562 -1.93625,-1.32 0.1925,-0.4725 0.845,-1.2887 1.6375,-2.1187 0.4325,-0.4388 0.875,-0.8538 1.3325,-1.2838 0.49125,-0.4575 0.995,-0.9287 1.50125,-1.4462 l 0.1125,-0.1088 c 0.6275,-0.635 1.49,-1.5025 1.43625,-2.745 -0.0763,-1.645 -1.7525,-2.6662 -3.3225,-2.7062 l -0.11375,0 c -1.5125,0 -2.9375,0.8925 -3.87,1.64 -0.93125,0.7512 -1.92875,1.8787 -2.58875,2.9375 -0.95375,1.5287 -2.97125,5.4237 -0.9925,8.5287 0.795,1.2425 2.1125,1.87 3.92125,1.865 1.265,0 2.7575,-0.315 4.44125,-0.93 2.51875,-0.92 4.51,-2.185 6.43625,-3.41 l 0.51875,-0.3312 c 2.04,-1.2913 4.0225,-2.7938 6.0725,-4.5925 4.52375,-3.9825 7.23625,-7.8763 8.7825,-12.6375 0.625,-1.9288 1.51125,-5.6875 0.40375,-9.2074995"/></g></svg>'
      : `<svg viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="9" fill="#1F2A44"/><rect x="11" y="7" width="12" height="20" rx="2.6" fill="none" stroke="#fff" stroke-width="2"/><circle cx="17" cy="23.2" r="1.2" fill="#fff"/></svg>`;

  // A line in someone's money history, in plain words (payment references stay in Flytte's own records).
  K.txNote = (x) => String(x.note || x.type || '').replace(/ \((?:FLY|KWT)-[^)]*\)/, '').replace(/^Top-up (?:FLY|KWT)-\S+$/, 'Wallet top-up').replace(/^Paid by momo$/, 'Paid by Mobile Money')
    .replace(/^Fare (\d+) less commission (\d+)$/, (m, f, c) => `Fare ${K.ugx(+f)}, less ${K.ugx(+c)} commission`);

  K.momoTile = (net) => `<span class="paylogo ${net || 'momo'}">${K.momoLogo(net)}</span>`;
  K.momoPair = () => `<span class="pay-duo">${K.momoTile('mtn')}${K.momoTile('airtel')}</span>`;

  // One box for the number: the network shows itself (with its logo) from the first three digits, so nobody
  // has to choose it. Once complete, it shows the name the number is registered to, so a typo is caught.
  K.momoField = (id) => `<label for="${id}">Mobile Money number</label>
    <div class="momo-field"><span class="momo-tag" data-tag>${K.momoPair()}</span><input id="${id}" type="tel" inputmode="tel" autocomplete="tel" placeholder="0772 123456" aria-describedby="${id}-hint"></div>
    <p class="small muted momo-hint" id="${id}-hint" role="status">MTN and Airtel numbers both work.</p>
    <p class="small momo-who" data-who aria-live="polite" hidden></p>`;
  K.bindMomoField = (root, id, saved) => {
    const inp = K.$('#' + id, root), hint = K.$(`#${id}-hint`, root), tag = K.$('[data-tag]', root), who = K.$('[data-who]', root);
    let asked = '', timer = null, shown;
    const local = () => inp.value.replace(/\D/g, '').replace(/^(00)?256/, '').replace(/^0/, '');
    const netOf = (d) => (/^7[678]/.test(d) ? 'mtn' : /^7[045]/.test(d) ? 'airtel' : null);
    const lookup = (phone) => {
      if (phone === asked) return;
      asked = phone; clearTimeout(timer); who.hidden = true; who.classList.remove('error');
      if (!phone) return;
      timer = setTimeout(async () => {
        let r = null;
        try { r = await K.api('/payments/momo-name', { phone }); } catch {}
        if (asked !== phone || !r) return;
        if (r.invalid) { who.textContent = 'This number isn’t registered for Mobile Money. Check it before sending.'; who.classList.add('error'); who.hidden = false; }
        else if (r.name) { who.innerHTML = `${K.ic('check', 'sm')}<span><span>Registered to</span> <b>${K.esc(r.name)}</b></span>`; who.hidden = false; }
      }, 350);
    };
    // `final`: they have left the box or pressed the button, so say what is wrong.
    const check = (final) => {
      const d = local(), net = netOf(d), good = !!net && /^7\d{8}$/.test(d);
      if (net !== shown) { shown = net; tag.innerHTML = net ? K.momoTile(net) : K.momoPair(); tag.parentNode.classList.toggle('one', !!net); }
      const bad = good || (!final && d.length < 9) ? '' : !d ? 'Enter a Mobile Money number.' : d.length < 9 ? 'This number is too short. Check that all the digits are there.' : 'Enter an MTN (076, 077, 078) or Airtel (070, 074, 075) number.';
      hint.textContent = bad || (net ? K.momoName(net) : 'MTN and Airtel numbers both work.');
      hint.classList.toggle('error', !!bad); inp.classList.toggle('bad', !!bad);
      if (bad) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid');
      lookup(good ? '+256' + d : '');
      return good ? { network: net, phone: '+256' + d } : null;
    };
    if (K.momoNet(saved)) inp.value = K.prettyPhone(saved);
    inp.addEventListener('input', () => check(false));
    inp.addEventListener('blur', () => setTimeout(() => { if (inp.isConnected && document.activeElement !== inp && inp.value.trim()) { const v = check(true); if (v) inp.value = K.prettyPhone(v.phone); } }, 180));
    check(false);
    return { value: () => { const v = check(true); if (!v) inp.focus(); return v; } };
  };

  // "Pay with Mobile Money": check the number, press Pay, approve on the phone.
  // `send({ network, phone })` starts the payment and returns what the server answered; this then shows the
  // wait. Resolves like K.awaitPayment: 'success' | 'failed' | 'pending' | 'redirect' | null (closed).
  K.payMomo = function ({ amount, title, saved, send }) {
    return new Promise((resolve) => {
      let settled = false;
      const label = amount ? `Pay ${K.ugx(amount)}` : 'Send payment request';
      const m = K.modal(`<h2>${K.esc(title || 'Pay with Mobile Money')}</h2>
        ${amount ? `<p class="money" style="margin:2px 0 6px">${K.ugx(amount)}</p>` : ''}
        ${K.momoField('momoNum')}
        <p class="error" id="err" role="alert"></p>
        <button class="btn btn-primary btn-block btn-lg" id="go">${label}</button>
        <p class="pay-safe">${K.ic('lock', 'sm')}<span>You’ll approve on your phone with your Mobile Money PIN. Flytte never asks for that PIN.</span></p>`,
      { onClose: () => { if (!settled) { settled = true; resolve(null); } } });
      const field = K.bindMomoField(m.el, 'momoNum', saved), err = K.$('#err', m.el), go = K.$('#go', m.el);
      go.onclick = async () => {
        const v = field.value(); if (!v) return;
        const free = K.busy(go, 'Sending the request…'); err.textContent = '';
        let out;
        try { out = await send(v); }
        catch (e) { err.textContent = e.message; free(); return; }
        settled = true; m.close();
        const r = await K.awaitPayment(out, { retry: true });
        resolve(r === 'retry' ? await K.payMomo({ amount, title, saved: v.phone, send }) : r);
      };
    });
  };

  // After a payment is started: a Flutterwave link opens its checkout; a Mobile Money prompt (Relworx)
  // shows the steps and waits for the payer to approve. Resolves 'success', 'failed', 'pending'
  // (still waiting when they closed it), 'redirect', or 'retry' (they pressed Try again; only if `retry` is set).
  K.awaitPayment = function (out, { retry = false } = {}) {
    if (!out) return Promise.resolve('failed');
    // In the store apps the pages are packed inside, so a card page's return to flytte.co can't land back
    // here: open it in a sheet over the app and wait for the payment like a Mobile Money prompt.
    const card = !!(out.link && K.BASE && out.tx_ref);
    if (out.link && !card) { location.href = out.link; return Promise.resolve('redirect'); }
    if (card) (K.openPage || ((u) => window.open(u, '_blank')))(out.link);
    else if (!out.pending) return Promise.resolve('success');
    const net = card ? null : K.momoNet(out.phone);
    return new Promise((resolve) => {
      let done = false, answer = null, timer = null, clock = null;
      const started = Date.now();
      const m = card ? K.modal(`<div class="momo-wait" data-wait aria-live="polite">
          <h2>Finish paying by card</h2>
          <p class="muted">Enter your card details on the secure payment page. This updates by itself once the payment goes through.</p>
          <p class="small muted" id="mwState"><span class="spin"></span> <span>Waiting for the card payment…</span></p>
          <button class="btn btn-block" data-reopen style="margin-top:6px">Open the card page again</button>
        </div>
        <button class="btn btn-block" data-close style="margin-top:6px">Close</button>`, { onClose: () => finish(null) }) : K.modal(`<div class="momo-wait" data-wait>
          <div class="momo-phone" aria-hidden="true"><span class="momo-mark">${K.momoLogo(net)}</span><i></i></div>
          <h2>Approve on your phone</h2>
          <p class="money" style="margin:2px 0 14px">${K.ugx(out.amount)}</p>
          <ol class="pay-steps">
            <li class="ok"><span>Request sent to</span> <b>${K.esc(K.prettyPhone(out.phone))}</b></li>
            <li class="now" aria-current="step"><span>Enter your Mobile Money PIN on that phone</span></li>
            <li><span>Payment confirmed here</span></li>
          </ol>
          <p class="small muted" id="mwState" role="status"><span class="spin"></span> <span>Waiting for your approval</span> <span class="mw-time" id="mwTime" aria-hidden="true">0:00</span></p>
          <p class="small muted wait-help">${K.momoUssd(net) ? `No prompt yet? Dial ${K.momoUssd(net)} and check your pending approvals.` : 'No prompt yet? Check your Mobile Money menu for pending approvals.'}</p>
        </div>
        <button class="btn btn-block" data-close style="margin-top:6px">Close</button>`, { onClose: () => finish(null) });
      const reopen = K.$('[data-reopen]', m.el);
      if (reopen) reopen.onclick = () => (K.openPage || ((u) => window.open(u, '_blank')))(out.link);
      clock = setInterval(() => {
        const el = K.$('#mwTime', m.el); if (!el) { clearInterval(clock); return; }
        const s = Math.floor((Date.now() - started) / 1000); el.textContent = K.mmss(s);
      }, 1000);
      const stop = () => { done = true; clearTimeout(timer); clearInterval(clock); document.removeEventListener('visibilitychange', back); if (card && K.closePage) K.closePage(); };
      const finish = (result) => {
        if (answer) { resolve(answer); return; }   // closed after a clear answer was shown
        if (done) return;
        stop(); resolve(result || 'pending');
        if (!result) K.toast('We’ll keep checking. This updates when the payment is approved.', 5000);
      };
      const box = K.$('[data-wait]', m.el);
      const success = () => {
        stop(); answer = 'success'; K.haptic && K.haptic('success');
        box.innerHTML = `<div class="pay-result ok" aria-hidden="true">${K.ic('check')}</div><h2 role="status">Payment received</h2>${out.amount ? `<p class="money" style="margin:2px 0 6px">${K.ugx(out.amount)}</p>` : ''}`;
        setTimeout(() => m.close(), 1300);
      };
      const failed = (message) => {
        stop(); answer = 'failed';
        box.innerHTML = `<div class="pay-result no" aria-hidden="true">${K.ic('x')}</div><h2>Payment not completed</h2><p class="muted" role="alert">${K.esc(message || 'The payment didn’t go through.')}</p>
          ${retry ? '<button class="btn btn-primary btn-block btn-lg" data-retry>Try again</button>' : ''}`;
        const b = K.$('[data-retry]', box); if (b) { b.onclick = () => { answer = 'retry'; m.close(); }; b.focus(); }
      };
      const tick = async () => {
        if (done) return;
        let s = null;
        try { s = await K.api('/payments/' + encodeURIComponent(out.tx_ref) + '/status'); } catch {}
        if (done) return;
        if (s && s.status === 'successful') return success();
        if (s && s.status === 'failed') return failed(s.message);
        if (Date.now() - started > 4 * 60e3) {
          const st = K.$('#mwState', m.el);
          if (st) st.textContent = 'Still waiting. If you’ve approved it, this updates automatically within a few minutes.';
          timer = setTimeout(tick, 10000); return;
        }
        timer = setTimeout(tick, 3000);
      };
      timer = setTimeout(tick, 3000);
      // A call, or the Mobile Money PIN screen, can cover the app while paying (timers pause in the
      // background). Check again the moment Flytte is back on screen, so the answer shows at once.
      const back = () => { if (document.visibilityState === 'visible' && !done) { clearTimeout(timer); tick(); } };
      document.addEventListener('visibilitychange', back);
    });
  };

  K.modal = function (html, { drawer = false, onClose } = {}) {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="${drawer ? 'drawer' : 'modal'}" role="dialog" aria-modal="true">${html}</div>`;
    const dlg = ov.firstElementChild, h = dlg.querySelector('h1, h2, h3');
    if (h) { h.id = h.id || 'dlg-' + Math.random().toString(36).slice(2, 8); dlg.setAttribute('aria-labelledby', h.id); }
    const opener = document.activeElement;
    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      document.removeEventListener('keydown', esc);
      if (opener && opener.isConnected && opener.focus) setTimeout(() => opener.focus({ preventScroll: true }), 0);
      ov.classList.add('closing');
      setTimeout(() => { ov.remove(); onClose && onClose(); }, K.reduced() ? 0 : 260);
    };
    const esc = (e) => {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return; // keep keyboard focus inside the dialog
      const f = [...dlg.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', esc);
    document.body.appendChild(ov);
    // Swipe down to dismiss (from the top of the sheet, or anywhere when it's scrolled to the top).
    if (!drawer) {
      let d = null;
      dlg.addEventListener('touchstart', (e) => {
        if (e.touches.length > 1) { d = null; return; }
        const t = e.touches[0];
        d = { y: t.clientY, x: t.clientX, dy: 0, on: false, s: [[performance.now(), t.clientY]], top: dlg.scrollTop <= 0, field: !!e.target.closest('input, textarea, select') };
      }, { passive: true });
      dlg.addEventListener('touchmove', (e) => {
        if (!d) return;
        const t = e.touches[0], dy = t.clientY - d.y, dx = t.clientX - d.x;
        if (!d.on) {
          if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
          if (!d.top || d.field || dy <= 0 || Math.abs(dx) > Math.abs(dy)) { d = null; return; }
          d.on = true; d.y = t.clientY; dlg.classList.add('dragging');
        }
        if (e.cancelable) e.preventDefault();
        d.dy = Math.max(0, t.clientY - d.y);
        d.s.push([performance.now(), t.clientY]); if (d.s.length > 6) d.s.shift();
        dlg.style.transform = `translate3d(0,${d.dy}px,0)`;
        ov.style.backgroundColor = `rgba(0,0,0,${0.2 * Math.max(0, 1 - d.dy / (dlg.offsetHeight || 1))})`;
      }, { passive: false });
      const end = () => {
        if (!d || !d.on) { d = null; return; }
        const a = d.s[0], b = d.s[d.s.length - 1], vel = (b[1] - a[1]) / Math.max(1, b[0] - a[0]);
        dlg.classList.remove('dragging');
        if (d.dy > Math.min(140, dlg.offsetHeight * 0.33) || vel > 0.6) {
          K.haptic();
          dlg.classList.add('dragged');
          dlg.style.transition = 'transform .28s cubic-bezier(.4,0,1,1)';
          dlg.style.transform = 'translate3d(0,110%,0)';
          close();
        } else {
          dlg.style.transition = 'transform .5s var(--spring-bounce)';
          dlg.style.transform = '';
          ov.style.backgroundColor = '';
        }
        d = null;
      };
      dlg.addEventListener('touchend', end);
      dlg.addEventListener('touchcancel', end);
    }
    const first = ov.querySelector('input, select, textarea, button:not([data-close])');
    // On phones, don't pop the keyboard open for a text box; focus the dialog itself instead.
    if (first && (first.tagName === 'BUTTON' || matchMedia('(pointer: fine)').matches)) first.focus({ preventScroll: true });
    else { dlg.tabIndex = -1; dlg.focus({ preventScroll: true }); }
    return { el: ov.firstElementChild, close };
  };

  // ---------- installed app ----------
  // With the map drawn under the status bar, iOS 26 stops the app a little above the
  // home bar (that strip is outside the app and can't be drawn on). When that
  // happens, don't add home-bar spacing on top, or the bottom bar floats up.
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (standalone) document.documentElement.classList.add('standalone');
  // Test build (/beta, /driver-beta): the installed app runs under the clock. iOS always draws the
  // clock white in that mode, so a soft shade sits behind it on light screens to keep it readable.
  const underClock = standalone && document.documentElement.classList.contains('under-clock');
  if (underClock) {
    const addScrim = () => { if (!document.querySelector('.sb-scrim')) { const d = document.createElement('div'); d.className = 'sb-scrim'; d.setAttribute('aria-hidden', 'true'); document.body.appendChild(d); } };
    document.body ? addScrim() : document.addEventListener('DOMContentLoaded', addScrim);
  }
  // Normal case: the app reaches the bottom edge, so keep the standard home-bar spacing.
  // iOS 26 bug case: the app's view is shorter than the full screen (the "large
  // viewport", 100lvh). Only then is the home-bar strip outside the app, and only
  // then do we drop the extra spacing. Never guess from screen.height.
  K.screen = {};
  function fitInstalled() {
    try {
      const probe = (h) => { const d = document.createElement('div'); d.style.cssText = `position:absolute;top:0;left:0;width:1px;height:${h};visibility:hidden;pointer-events:none`; document.body.appendChild(d); const v = d.offsetHeight; d.remove(); return v; };
      const lvh = probe('100lvh') || innerHeight, inset = probe('env(safe-area-inset-bottom)');
      const short = standalone ? Math.max(0, lvh - innerHeight) : 0;
      const pad = Math.max(0, inset - short);
      document.documentElement.style.setProperty('--sab', pad + 'px');
      K.screen = { view: innerHeight, full: lvh, inset, pad, standalone };
    } catch {}
  }
  if (!document.body) document.addEventListener('DOMContentLoaded', fitInstalled);
  fitInstalled();
  // Re-measure only when the screen really changes (rotation, window resize). The keyboard
  // opening shrinks the height and would make the menu bar jump if we re-measured then.
  let lastW = innerWidth, maxH = innerHeight;
  addEventListener('resize', () => {
    if (innerWidth !== lastW || innerHeight > maxH) { lastW = innerWidth; maxH = Math.max(maxH, innerHeight); fitInstalled(); }
  });
  addEventListener('orientationchange', () => setTimeout(() => { lastW = innerWidth; maxH = innerHeight; fitInstalled(); }, 300));

  // ---------- the strip below the app (iOS 26) ----------
  // When iOS cuts the installed app short, the band under it takes the page's
  // background colour. Keep that colour matched to whatever is at the bottom of
  // the screen, so the band blends in: dark screens, the map, or the white sheet.
  const STRIP_LIGHT = { dark: '#0E0E10', map: '#EDF0EF', sheet: '#FDFCFB', page: '#FFFFFF', grouped: '#F2F2F7' };
  const STRIP_DARK = { dark: '#0E0E10', map: '#0A1416', sheet: '#1C1C1E', page: '#000000', grouped: '#000000' };
  let STRIP = STRIP_LIGHT;
  let stripRaf;
  function syncStrip() {
    STRIP = document.documentElement.classList.contains('theme-dark') ? STRIP_DARK : STRIP_LIGHT;
    cancelAnimationFrame(stripRaf);
    stripRaf = requestAnimationFrame(() => {
      const q = (sel) => document.querySelector(sel);
      let c = STRIP.page;
      // The launch screen is white when signed in, so it only counts as dark on the signed-out launch,
      // and stops counting the moment it starts fading (otherwise the bottom fade flashes black).
      const darkLaunch = document.documentElement.classList.contains('launch-dark') && q('.splash:not(.out)');
      if (q('#req') || q('.onboard') || darkLaunch) c = STRIP.dark;
      else if (q('.page.grouped:not(.hidden)')) c = STRIP.grouped;
      else if (q('.page:not(.hidden)') || q('.onb')) c = STRIP.page;
      else if (q('#sheet.collapsed') || q('.sheet-dock.floating') || (q('#map') && !q('#sheet'))) c = STRIP.map;
      else if (q('#sheet')) c = STRIP.sheet;
      // The floating pill sits on a soft fade that runs down through the home-bar area and ends in
      // exactly this colour, so whatever iOS/Android paint below the app joins the fade seamlessly.
      const tabs = q('#tabs');
      if (tabs) {
        if (!(tabs.nextElementSibling && tabs.nextElementSibling.classList.contains('dock-edge'))) { const e = document.createElement('div'); e.className = 'dock-edge'; e.setAttribute('aria-hidden', 'true'); tabs.after(e); }
        if (!tabs.classList.contains('hidden') && c !== STRIP.dark) c = q('.page.grouped:not(.hidden)') ? STRIP.grouped : q('.page:not(.hidden)') ? STRIP.page : STRIP.map;
      }
      document.documentElement.style.setProperty('--edge', c);
      // Under the clock: no shade where the top of the screen is already dark.
      document.documentElement.classList.toggle('top-dark', !!(q('.splash:not(.out)') || q('#req') || q('.onboard') || q('.auth2')));
      // iOS colours the status-bar strip from the page background when the app opens and keeps it,
      // so the page background is never the dark splash colour (the splash covers the screen anyway).
      const bg = c === STRIP.dark && !document.documentElement.classList.contains('launch-dark') ? STRIP.page : c;
      if (document.documentElement.style.backgroundColor !== bg) { document.documentElement.style.backgroundColor = bg; document.body.style.backgroundColor = bg; }
    });
  }
  new MutationObserver(syncStrip).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  syncStrip();

  // ---------- screen info (open any page with ?debug=screen to see it) ----------
  // The app runs edge to edge with a normal status bar, so the standard
  // env(safe-area-inset-bottom) spacing lands exactly like native iPhone apps.
  if (/[?&]debug=screen/.test(location.search)) addEventListener('load', () => setTimeout(() => {
    const p = document.createElement('div'); p.style.cssText = 'position:fixed;bottom:0;height:env(safe-area-inset-bottom)';
    document.body.appendChild(p);
    K.toast(JSON.stringify({ inset: p.offsetHeight, innerHeight, screenH: screen.height, standalone: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches }), 15000);
    p.remove();
  }, 1500));

  // ---------- launch splash ----------
  // Resolves when the launch screen has gone: heavy work (the street map, saving files) waits for it.
  let openedDone; K.opened = new Promise((r) => { openedDone = r; });
  if (!document.getElementById('splash')) openedDone();
  K.ready = function () {
    const sp = document.getElementById('splash');
    if (!sp || sp.classList.contains('out') || sp.dataset.going) return;
    sp.dataset.going = '1';
    // The full logo animation once a day; after that the app opens almost straight away.
    let quick = false;
    try { const last = Number(localStorage.getItem('flytte_opened')) || 0; quick = Date.now() - last < 12 * 3600e3; localStorage.setItem('flytte_opened', String(Date.now())); } catch {}
    const photoMode = document.documentElement.classList.contains('launch-dark') && sp.querySelector('.sp-photo');
    if (photoMode) return settleIntoSignIn(sp, quick);
    // Signed in: the launch screen is static, like a native one. It always stays long enough to
    // register (a split-second flash looks like a glitch), a little longer on the first open of the day.
    if (quick) sp.classList.add('repeat');
    // Counted from the tap, not from when this file arrived, so a slow phone never waits on top of waiting.
    // The map isn't waited for: it fades in behind the app (K.map).
    const wait = Math.max(0, (quick ? 300 : 600) - performance.now());
    new Promise((r) => setTimeout(r, wait)).then(() => requestAnimationFrame(() => {
      const icon = sp.querySelector('.sp-icon'), target = document.querySelector('.hello-chip .avatar, .trip-banner .tb-face');
      const leave = () => { sp.classList.add('out'); setTimeout(() => sp.remove(), 450); setTimeout(openedDone, 320); };
      if (!icon || !target || K.reduced() || !icon.animate) return leave();
      // The logo flies into the greeting (or the driver's face on a trip): the app opens into itself.
      const a = icon.getBoundingClientRect(), b = target.getBoundingClientRect();
      if (!a.width || !b.width) return leave();
      const dx = (b.left + b.width / 2) - (a.left + a.width / 2), dy = (b.top + b.height / 2) - (a.top + a.height / 2);
      icon.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(${b.width / a.width})`, opacity: 0.15 }], { duration: 380, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'forwards' });
      sp.querySelectorAll('.sp-name, .sp-tag, .sp-load').forEach((e) => e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' }));
      setTimeout(leave, 90);
    }));
  };

  // Signed out: the launch photo becomes the sign-in page. The page is drawn underneath in the same
  // pose as the splash (full-screen photo, wordmark in the sky), the splash steps aside, and the
  // page settles into place: photo shrinks to its header, wordmark glides up, the card slides in.
  function settleIntoSignIn(sp, quick) {
    const img = sp.querySelector('.sp-photo img');
    const photoReady = img && !img.complete ? Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]) : Promise.resolve();
    // Hold the launch photo for a moment from the instant the app opened (not from when the script ran),
    // so the eye settles on it before it moves, even when the installed app loads slowly.
    const hold = new Promise((r) => setTimeout(r, Math.max(quick ? 0 : 150, (quick ? 350 : 700) - performance.now())));
    const pageReady = new Promise((r) => { const t0 = performance.now(); (function look() { const a = document.querySelector('.auth2'); if (a || performance.now() - t0 > 4000) r(a); else requestAnimationFrame(look); })(); });
    // The wordmark font must be in before the logo is measured, or the glide starts from the fallback font's size and jumps.
    const fontReady = document.fonts && document.fonts.load ? Promise.race([document.fonts.load('700 1em "Plus Jakarta Sans"').catch(() => {}), new Promise((r) => setTimeout(r, 1500))]) : Promise.resolve();
    Promise.all([pageReady, photoReady, hold, fontReady]).then(([auth]) => {
      setTimeout(openedDone, 1100);
      if (!auth) { sp.classList.add('out'); setTimeout(() => sp.remove(), 300); return; }
      auth.querySelectorAll('.auth-body > *').forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8)));
      auth.classList.add('intro');
      void auth.offsetHeight;                       // lay out the intro pose before the splash leaves
      // Match the page to the splash exactly (logo position and size, photo zoom), so nothing jumps.
      const logo = auth.querySelector('.auth-logo'), lw = logo && logo.querySelector('.wm'), sw = sp.querySelector('.sp-mark .wm');
      const heroImg = auth.querySelector('.auth-hero img'), spImg = sp.querySelector('.sp-photo img');
      if (logo && lw && sw) {
        const a = sw.getBoundingClientRect(), b = lw.getBoundingClientRect();
        if (a.width && b.width) {
          const base = getComputedStyle(logo).transform, k = a.width / b.width;
          logo.style.transform = `translate(${(a.left + a.width / 2) - (b.left + b.width / 2)}px, ${(a.top + a.height / 2) - (b.top + b.height / 2)}px) ${base === 'none' ? '' : base} scale(${k})`;
        }
      }
      if (heroImg && spImg) { const t = getComputedStyle(spImg).transform; if (t && t !== 'none') heroImg.style.transform = t; }
      void auth.offsetHeight;
      sp.classList.add('out');                       // splash and page now look the same: a quick fade hides any seam
      setTimeout(() => {
        sp.remove();
        auth.classList.add('settle');
        requestAnimationFrame(() => { auth.classList.remove('intro'); if (logo) logo.style.transform = ''; if (heroImg) heroImg.style.transform = ''; });
        setTimeout(() => { auth.classList.remove('settle'); auth.querySelectorAll('.auth-body > *').forEach((el) => el.style.removeProperty('--i')); }, 1300);
      }, 120);
    });
  }

  // ---------- installable app ----------
  // Not in the store apps (their pages are already on the phone, and live updates replace them), nor
  // in the staff console, which never works offline and lives on its own address (src/adminhost.js).
  if (!K.BASE && APP !== 'admin' && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    // Saving the app on the phone downloads a lot, so it starts once the app is open and idle.
    window.addEventListener('load', () => K.opened.then(() => setTimeout(() => navigator.serviceWorker.register('/sw.js').catch(() => {}), 1500)));
  }
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; document.dispatchEvent(new Event('flytte:installable')); });
  K.standalone = () => K.native || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  K.installCard = function (host, appName = 'Flytte', icon = '/icons/flytte-icon-192.png') {
    const key = 'flytte_install_dismissed_' + APP;
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    let dismissed = false; try { dismissed = !!localStorage.getItem(key); } catch {}
    if (K.standalone() || dismissed || !host) return;
    const draw = () => {
      if (!installEvt && !isIOS) return;
      host.innerHTML = `<div class="install"><img src="${icon}" alt=""><span class="grow"><b>Get the ${K.esc(appName)} app</b><br><span class="tiny" style="opacity:.75">${installEvt ? 'Opens instantly from your home screen' : 'Tap Share, then “Add to Home Screen”'}</span></span>
        ${installEvt ? '<button class="btn" data-i>Install</button>' : ''}<button class="x" data-x aria-label="Dismiss">${K.ic('x', 'sm')}</button></div>`;
      const b = host.querySelector('[data-i]');
      if (b) b.onclick = async () => { installEvt.prompt(); const r = await installEvt.userChoice.catch(() => ({})); installEvt = null; if (r.outcome === 'accepted') host.innerHTML = ''; };
      host.querySelector('[data-x]').onclick = () => { try { localStorage.setItem(key, '1'); } catch {} host.innerHTML = ''; };
    };
    draw();
    document.addEventListener('flytte:installable', draw, { once: true });
  };

  // ---------- onboarding, sign up & log in (mockup screens 1–4, 14–16) ----------
  

  // Shrink a photo in the browser so uploads are quick on mobile data.
  K.compressImage = (file, max = 1280, quality = 0.8) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => reject(new Error('We couldn’t read this file. Choose another photo.'));
    img.src = URL.createObjectURL(file);
  });

  // In-app camera: photos are taken live, not picked from the gallery, so a driver's
  // photo and their vehicle's plate are what's really in front of the phone right now.
  // guide: 'face' (oval, front camera) or 'plate' (frame, back camera). Resolves to a JPEG
  // data URL, or null if the person closes it.
  K.camera = ({ guide = 'face', title = '', hint = '' } = {}) => new Promise((resolve) => {
    const face = guide === 'face';
    const ov = document.createElement('div');
    ov.className = 'cam'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', title || 'Camera');
    ov.innerHTML = `<div class="cam-top"><button class="cam-x" data-x aria-label="Close">${K.ic('x')}</button><b>${K.esc(title)}</b><span></span></div>
      <div class="cam-view"><video playsinline autoplay muted ${face ? 'class="mirror"' : ''}></video><img alt="Your photo" hidden>
        ${face ? '<div class="cam-round" hidden><img alt="How riders will see you"><span>This is how riders will see you</span></div>' : ''}
        <div class="cam-guide ${face ? 'face' : 'plate'}" aria-hidden="true"></div>
        <p class="cam-msg" role="status">Starting the camera…</p></div>
      <p class="cam-hint">${K.esc(hint)}</p>
      <div class="cam-bar"><button class="cam-shot" data-shot aria-label="Take photo" disabled></button>
        <div class="cam-after" hidden><button class="btn btn-lg cam-retake" data-retake>Retake</button><button class="btn btn-primary btn-lg" data-use>Use photo</button></div></div>`;
    document.body.appendChild(ov);
    const video = ov.querySelector('video'), img = ov.querySelector('img'), msg = ov.querySelector('.cam-msg');
    const shot = ov.querySelector('[data-shot]'), after = ov.querySelector('.cam-after');
    let stream = null, photo = null;
    const stop = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
    // A call, an alarm or leaving the app stops the camera (the picture freezes or goes black).
    // Start it again by itself when Flytte is back, unless the photo is already taken.
    const revive = () => {
      if (document.visibilityState !== 'visible' || photo || !ov.isConnected) return;
      const live = stream && stream.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted);
      if (!live) { stop(); start(); } else video.play().catch(() => {});
    };
    document.addEventListener('visibilitychange', revive);
    const close = (val) => { stop(); ov.remove(); document.removeEventListener('keydown', esc); document.removeEventListener('visibilitychange', revive); resolve(val); };
    const esc = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', esc);
    const start = async () => {
      msg.hidden = false; msg.textContent = 'Starting the camera…';
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = 'This browser can’t open the camera. Open Flytte Driver from your Home Screen, or in Safari or Chrome.'; return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: face ? 'user' : { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
        stream.getVideoTracks().forEach((t) => { t.onended = () => setTimeout(revive, 300); t.onunmute = () => video.play().catch(() => {}); });
        video.srcObject = stream; await video.play().catch(() => {});
        msg.hidden = true; shot.disabled = false; shot.focus();
      } catch (e) {
        msg.textContent = e && e.name === 'NotAllowedError'
          ? 'Camera access is off. Allow the camera for Flytte in your phone’s settings, then try again.'
          : e && e.name === 'NotFoundError' ? 'No camera was found on this device.' : 'The camera couldn’t start. Close other apps using it and try again.';
      }
    };
    const round = ov.querySelector('.cam-round');
    shot.onclick = () => {
      const w = video.videoWidth, h = video.videoHeight; if (!w || !h) return;
      if (face) {
        // The face is lined up in the oval; the saved photo is a square around that oval, so it
        // sits centred in the round profile picture riders see.
        const view = video.getBoundingClientRect(), g = ov.querySelector('.cam-guide').getBoundingClientRect();
        const sc = Math.max(view.width / w, view.height / h);            // object-fit: cover
        const ox = (view.width - w * sc) / 2, oy = (view.height - h * sc) / 2;
        const cx = (g.left + g.width / 2 - view.left - ox) / sc, cy = (g.top + g.height / 2 - view.top - oy) / sc;
        let side = Math.min((g.height * 1.12) / sc, w, h);
        const sx = Math.max(0, Math.min(w - side, cx - side / 2)), sy = Math.max(0, Math.min(h - side, cy - side / 2));
        const c = document.createElement('canvas'); c.width = c.height = 640;
        c.getContext('2d').drawImage(video, sx, sy, side, side, 0, 0, 640, 640);
        photo = c.toDataURL('image/jpeg', 0.88);
        round.querySelector('img').src = photo; round.hidden = false; video.hidden = true;
      } else {
        const k = Math.min(1, 1000 / Math.max(w, h));
        const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
        photo = c.toDataURL('image/jpeg', 0.85);
        img.src = photo; img.hidden = false; video.hidden = true;
      }
      ov.classList.add('taken');
      stop(); shot.hidden = true; after.hidden = false;
    };
    ov.querySelector('[data-retake]').onclick = () => { photo = null; img.hidden = true; if (round) round.hidden = true; ov.classList.remove('taken'); video.hidden = false; shot.hidden = false; after.hidden = true; shot.disabled = true; start(); };
    ov.querySelector('[data-use]').onclick = () => close(photo);
    ov.querySelector('[data-x]').onclick = () => close(null);
    start();
  });

  // Phone box with a country picker (the native list on phones).
  const phoneField = (id, val = '') => { const c = K.country(); return `<div class="phone-field"><label class="cc" title="Country code"><span class="cc-show" aria-hidden="true">${c.flag} +${c.cc}</span>
    <select class="cc-pick" data-for="${id}" aria-label="Country">${K.COUNTRIES.map((x) => `<option value="${x.id}"${x.id === c.id ? ' selected' : ''}>${x.flag} ${x.name} (+${x.cc})</option>`).join('')}</select></label>
    <input id="${id}" name="phone" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="${c.ex}" value="${K.esc(val)}" data-cc="${c.id}" aria-describedby="${id}-hint" required></div><span class="sr-only" id="${id}-hint">Mobile number. You can start with 0.</span>`; };
  document.addEventListener('change', (e) => {
    const sel = e.target.closest && e.target.closest('.cc-pick'); if (!sel) return;
    const c = K.country(sel.value), inp = document.getElementById(sel.dataset.for);
    sel.parentElement.querySelector('.cc-show').textContent = `${c.flag} +${c.cc}`;
    if (inp) { inp.dataset.cc = c.id; inp.placeholder = c.ex; inp.focus(); }
    K.setCountry(c.id);
  });

  // Public app settings (support line, commission…), fetched once and shared.
  let cfgP = null;
  K.cfg = () => (cfgP = cfgP || K.api('/config').catch((e) => { cfgP = null; throw e; }));
  const supportLink = (label, cls = 'btn btn-primary btn-block btn-lg') => K.cfg().then((c) => c.supportPhone
    ? `<a class="${cls}" href="tel:${K.esc(c.supportPhone.replace(/\s/g, ''))}">${label} · ${K.esc(c.supportPhone)}</a>` : '').catch(() => '');

  const pwField = (id, auto, ph = '') => `<div class="pw-field"><input id="${id}" name="password" type="password" autocomplete="${auto}" minlength="6" placeholder="${ph}" required><button type="button" class="eye" aria-label="Show password">${K.ic('eye')}</button></div>`;

  // "Keep 92% of every fare", using the commission actually set in Admin.
  const fillKeep = (root) => root.querySelectorAll('[data-keep]').forEach((x) => K.cfg().then((c) => {
    if (Number.isFinite(c.commissionPct)) x.textContent = `${x.dataset.keep} ${100 - c.commissionPct}% of every fare`;
  }).catch(() => {}));

  K.authScreen = function (root, { role, onDone }) {
    let draft = {}, dir = 'fwd';
    K.ready();
    // Auth layout: photo header with the logo, white card that slides up with the form.
    const shell = (inner, back) => {
      // The very first screen arrives from the launch photo, so it doesn't also slide in.
      const first = !!document.querySelector('#splash:not(.out)');
      root.innerHTML = `<div class="auth2 ${first ? '' : dir === 'back' ? 'nav-back' : 'nav-fwd'}">
        <div class="auth-hero"><img src="/img/launch.webp" srcset="/img/launch-960.webp 960w, /img/launch.webp 1440w" sizes="max(100vw, 56.25vh)" alt="" decoding="async"><div class="auth-shade"></div>
          ${back ? `<button class="glass-back" data-back aria-label="Back">${K.ic('back')}</button>` : ''}
          <div class="auth-logo">${K.wordmark(role === 'driver')}</div></div>
        <div class="auth-card">${inner}</div></div>`;
      dir = 'fwd';
      const b = root.querySelector('[data-back]'); if (b) b.onclick = () => { dir = 'back'; back(); };
      root.querySelectorAll('.pw-field .eye').forEach((eye) => eye.onclick = () => {
        const i = eye.previousElementSibling, show = i.type === 'password';
        i.type = show ? 'text' : 'password'; eye.innerHTML = K.ic(show ? 'eyeOff' : 'eye'); eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      });
      fillKeep(root);
      // Only jump into the first box on computers. On phones it opened the keyboard and
      // pushed the typing box over the opening animation.
      if (matchMedia('(pointer: fine)').matches && !document.querySelector('#splash')) {
        const f = root.querySelector('form'); if (f) setTimeout(() => { const i = f.querySelector('input'); i && i.focus({ preventScroll: true }); }, 500);
      }
    };
    // The number they typed, shown at the top of the next step with a way back to change it.
    const phoneChip = () => `<div class="phone-chip"><span class="flag" aria-hidden="true">${K.countryOf(draft.e164).flag}</span><span class="num">+${K.countryOf(draft.e164).cc} ${K.esc(K.prettyPhone(draft.e164).replace(/^\+\d+ /, '').replace(/^0/, ''))}</span><button type="button" class="link-btn" data-chg>Change</button></div>`;
    const bindChip = () => { const c = root.querySelector('[data-chg]'); if (c) c.onclick = () => { dir = 'back'; phoneStep(); }; };
    const wrongApp = { driver: 'This number belongs to a driver account. Open the Flytte Driver app to sign in.', rider: 'This number has a rider account. Use a different number to drive with Flytte.', admin: 'This is a staff account.' };
    const busy = (form, on) => { const btn = form.querySelector('button[type=submit]'); btn.disabled = on; btn.innerHTML = on ? '<span class="spin" aria-hidden="true"></span><span class="sr-only">Loading</span>' : btn.dataset.label; };
    const finish = async (out, { isNew } = {}) => {
      K.session.set(out);
      // New riders: optional email for receipts, right after the account is made (skippable).
      if (isNew && role === 'rider') {
        const c = await K.cfg().catch(() => ({}));
        if (c.emailReceipts) await new Promise((resolve) => {
          shell('<div class="auth-body" data-email></div>', null);
          K.emailFlow(root.querySelector('[data-email]'), { skip: 'Skip for now', onDone: (u) => { if (u) { out.user = u; K.session.set(out); } resolve(); } });
        });
      }
      if (role === 'rider') await K.askLocation(root);
      // Installed iPhone app: reopen once so iOS takes the white strip under the clock from the
      // white launch screen (the signed-out screens launched it dark).
      if (K.standalone() && /iP(hone|ad|od)/.test(navigator.userAgent) && role !== 'admin') { location.reload(); return; }
      onDone(out);
    };

    function signUp() {
      shell(`<form id="f" novalidate class="auth-body">
        <h1>Create your account</h1><p class="lead">Add your name to finish setting up.</p>
        ${phoneChip()}
        <label for="nm">Full name</label><input id="nm" name="name" autocomplete="name" placeholder="e.g. Grace Nalubega" value="${K.esc(draft.name || '')}" required>
        ${draft.phoneToken ? '' : `<label for="pw">Password</label>${pwField('pw', 'new-password', 'At least 6 characters')}`}
        ${(() => { let ref = ''; try { ref = localStorage.getItem('flytte_ref') || ''; } catch {} return ref
          ? `<label for="ic">Invite code</label><input id="ic" name="inviteCode" value="${K.esc(ref)}" style="text-transform:uppercase;font-weight:700;letter-spacing:.05em">`
          : `<button type="button" class="link-btn" id="icToggle" style="align-self:flex-start;margin-top:12px">Have an invite code?</button><div id="icWrap" class="hidden"><label for="ic">Invite code</label><input id="ic" name="inviteCode" placeholder="e.g. GRACE123" style="text-transform:uppercase;font-weight:700;letter-spacing:.05em"></div>`; })()}
        <p class="error" role="alert"></p>
        <div class="spacer"></div>
        <button class="btn btn-primary btn-block btn-lg" type="submit" data-label="Create account">Create account</button>
      </form>`, phoneStep);
      const f = root.querySelector('#f');
      bindChip();
      const live = K.live(f, { nm: K.rule.text('Enter your full name.', 2), pw: K.rule.password });
      const it = root.querySelector('#icToggle'); if (it) it.onclick = () => { it.remove(); root.querySelector('#icWrap').classList.remove('hidden'); root.querySelector('#ic').focus(); };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const err = f.querySelector('.error'); err.textContent = '';
        draft.name = f.nm.value.trim();
        if (!live.check()) return;
        const inviteCode = f.ic && f.ic.value.trim() ? f.ic.value.toUpperCase().replace(/[^A-Z0-9]/g, '') : undefined;
        busy(f, true);
        try { const out = await K.api('/auth/register', { name: draft.name, phone: draft.e164, password: f.pw ? f.pw.value : undefined, phoneToken: draft.phoneToken, role: 'rider', inviteCode }); try { localStorage.removeItem('flytte_ref'); } catch {} await finish(out, { isNew: true }); }
        catch (ex) { if (/already has an account/.test(ex.message) && !draft.phoneToken) { passwordStep(); return; } if (/SMS code first/.test(ex.message)) { draft.phoneToken = null; phoneStep(); return; } err.textContent = ex.message; busy(f, false); }
      };
    }

    function driverForm() {
      shell(`<form id="f" novalidate class="auth-body">
        <h1 data-h tabindex="-1">Your details</h1><p class="lead">Step <span data-n>1</span> of 2. We review these before your first trip.</p>
        <div data-step="1">
        ${phoneChip()}
        <label for="nm">Full name, as on your National ID</label><input id="nm" name="name" autocomplete="name" value="${K.esc(draft.name || '')}" required>
        ${draft.phoneToken ? '' : `<label for="pw">Create a password</label>${pwField('pw', 'new-password', 'At least 6 characters')}`}
        <label for="vt">What do you drive?</label><select id="vt" name="vehicleType"><option value="boda">Boda boda (motorcycle)</option><option value="car">Car</option></select>
        <label class="check-row"><input type="checkbox" name="woman" value="1"><span>I’m a woman driver<small>Riders can ask for a woman driver, for example at night. Optional; the Flytte team confirms it with your ID.</small></span></label>
        </div>
        <div data-step="2" hidden>
        <label for="pl">Number plate</label><input id="pl" name="plate" autocapitalize="characters" autocomplete="off" placeholder="UFA 123X" required>
        <label for="mk">Make and model</label><input id="mk" name="vehicleMake" autocomplete="off"><div data-makes></div>
        <label for="co">Colour</label><input id="co" name="vehicleColor" autocomplete="off">${K.picks(K.COLOURS, 'co', 'Common colours')}
        <label for="lc">Driving permit number</label><input id="lc" name="licenseNo" autocapitalize="characters" autocomplete="off" required>
        <p class="payto" id="payTo">${K.momoNet(draft.e164) ? K.momoTile(K.momoNet(draft.e164)) : K.ic('wallet', 'sm')}<span>Earnings are paid to <b class="nowrap">${K.esc(K.prettyPhone(draft.e164))}</b> on Mobile Money.</span><button type="button" class="link-btn" id="mmToggle">Change</button></p>
        <div id="mmWrap" hidden><label for="mm">Mobile Money number for earnings</label><input id="mm" name="momoNumber" type="tel" inputmode="tel" placeholder="0772 123456"></div>
        </div>
        <p class="error" role="alert"></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit" data-label="Continue" style="margin-top:8px">Continue</button>
      </form>`, () => { if (step === 2) go(1); else phoneStep(); });
      const f = root.querySelector('#f');
      let step = 1;
      const go = (n) => {
        step = n; f.querySelectorAll('[data-step]').forEach((x) => { x.hidden = +x.dataset.step !== n; });
        f.querySelector('[data-n]').textContent = n; f.querySelector('[data-h]').textContent = n === 1 ? 'Your details' : 'Your vehicle';
        f.querySelector('.error').textContent = '';
        const card = root.querySelector('.auth-card'); if (card) card.scrollTop = 0; f.querySelector('[data-h]').focus();
      };
      const makes = () => { f.querySelector('[data-makes]').innerHTML = K.picks(K.MAKES[f.vt.value] || [], 'mk', 'Common makes'); K.bindPicks(f); };
      f.vt.addEventListener('change', makes);
      const showMm = () => { f.querySelector('#payTo').hidden = true; f.querySelector('#mmWrap').hidden = false; };
      f.querySelector('#mmToggle').onclick = () => { showMm(); f.mm.focus(); };
      bindChip();
      // Kept on the phone as they type (never the password), so a dead battery or the phone closing
      // Flytte doesn't wipe the form. Cleared once the account is made.
      const DRAFT = 'flytte_driver_form', KEEP = ['name', 'vehicleType', 'plate', 'vehicleColor', 'vehicleMake', 'licenseNo', 'momoNumber', 'woman'];
      try {
        const d = JSON.parse(localStorage.getItem(DRAFT) || 'null');
        if (d && d.e164 === draft.e164 && Date.now() - d.at < 7 * 864e5) KEEP.forEach((k) => { const el = f.elements[k]; if (!el || d[k] == null) return; if (el.type === 'checkbox') el.checked = !!d[k]; else if (!el.value || k !== 'name') el.value = d[k]; });
        if (d && d.e164 === draft.e164 && d.step === 2 && draft.phoneToken && f.nm.value.trim().length >= 2) go(2);
      } catch {}
      if (f.mm.value) showMm();
      makes();
      const cc = K.countryOf(draft.e164).id;
      const live = K.live(f, { nm: K.rule.text('Enter your full name.', 2), pw: K.rule.password, pl: K.rule.plate, lc: K.rule.text('Enter your driving permit number.', 3), mm: K.rule.phone({ optional: true, cc }) });
      const keep = () => { try { const d = { e164: draft.e164, at: Date.now(), step }; KEEP.forEach((k) => { const el = f.elements[k]; if (el) d[k] = el.type === 'checkbox' ? el.checked : el.value; }); localStorage.setItem(DRAFT, JSON.stringify(d)); } catch {} };
      f.addEventListener('input', keep); f.addEventListener('change', keep);
      f.onsubmit = async (e) => {
        e.preventDefault();
        const err = f.querySelector('.error'); err.textContent = '';
        const data = Object.fromEntries(new FormData(f).entries());
        data.phone = draft.phone; draft.name = (data.name || '').trim();
        if (draft.phoneToken) data.phoneToken = draft.phoneToken;
        if (step === 1) { if (live.check(['nm', 'pw'])) { go(2); keep(); } return; }
        if (!live.check(['nm', 'pw'])) { go(1); return; }
        if (!live.check()) return;
        data.plate = K.plate(data.plate);
        data.phone = draft.e164; data.woman = data.woman === '1';
        if (data.momoNumber) data.momoNumber = K.e164(data.momoNumber, K.countryOf(draft.e164).id);
        busy(f, true);
        try { const out = await K.api('/auth/register', { ...data, role: 'driver' }); try { localStorage.removeItem(DRAFT); } catch {} K.session.set(out); K.verifyDocs(root, { onDone: () => onDone(out) }); }
        catch (ex) { err.textContent = ex.message; busy(f, false); }
      };
    }

    // The first screen for riders and drivers: just the mobile number, then a one-time code
    // (on WhatsApp or by SMS). Existing numbers sign straight in; new numbers set up an account.
    function phoneStep() {
      const driver = role === 'driver';
      shell(`<form id="f" novalidate class="auth-body phone-first">
        <h1>${driver ? 'Drive with Flytte' : 'Welcome to Flytte'}</h1>
        <p class="lead">${driver ? 'Sign in, or apply to drive, with your mobile number.' : 'Sign in or create an account with your mobile number.'}</p>
        <label for="ph" class="sr-only">Mobile number</label>${phoneField('ph', draft.phone)}
        <p class="error" role="alert"></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit" data-label="Continue">Continue</button>
        <p class="fine" data-fine>We’ll send a one-time code to verify your number.${driver ? ' New drivers are reviewed before their first trip.' : ''}</p>
        <p class="fine legal">By continuing, you agree to Flytte’s <a href="${K.url('/terms')}" target="_blank" rel="noopener">Terms of Service</a> and <a href="${K.url('/privacy')}" target="_blank" rel="noopener">Privacy Policy</a>.</p>
        <ul class="auth-why" aria-label="${driver ? 'Why drive with Flytte' : 'Why ride with Flytte'}">
          ${(driver ? [['cash', 'Keep <span data-keep>most</span> of every fare', 'Cash out to Mobile Money whenever you like'], ['power', 'Drive when you want', 'Go online and offline with one tap'], ['shield', 'Know before you accept', 'See the pickup, the trip and what you’ll earn']]
            : [['receipt', 'The price before you book', 'And that’s the price you pay'], ['lock', 'A PIN starts every trip', 'Share your live trip, SOS if you need it'], ['wallet', 'Pay your way', 'Cash, Mobile Money, card or Flytte Wallet']])
            .map(([ic, t, sub]) => `<li><span class="aw-ic" aria-hidden="true">${K.ic(ic)}</span><span><b>${t}</b><small>${sub}</small></span></li>`).join('')}
        </ul>
      </form>`, null);
      const f = root.querySelector('#f');
      const live = K.live(f, { ph: K.rule.phone({ msg: 'Enter your mobile number.' }) });
      if (driver) K.cfg().then((c) => { const k = root.querySelector('[data-keep]'); if (k && typeof c.commissionPct === 'number') k.textContent = `${100 - c.commissionPct}%`; }).catch(() => {});
      K.cfg().then((c) => { const t = root.querySelector('[data-fine]'); if (t && !c.smsLogin) t.textContent = `Existing accounts sign in with a password; new accounts are set up in a few steps.${driver ? ' New drivers are reviewed before their first trip.' : ''}`; }).catch(() => {});
      f.onsubmit = async (e) => {
        e.preventDefault();
        const err = f.querySelector('.error'); err.textContent = '';
        const ph = f.ph.value.trim(), c = K.country(f.ph.dataset.cc), e164 = K.e164(ph, c.id);
        if (!live.check()) return;
        if (e164 !== draft.e164 || !draft.phoneToken) draft = { phone: ph, e164, name: draft.name };
        busy(f, true);
        try {
          const out = await K.api('/auth/check', { phone: e164 });
          if (out.exists && out.role !== role) { err.textContent = wrongApp[out.role] || 'This number can’t be used here.'; busy(f, false); return; }
          const cfg = await K.cfg().catch(() => ({}));
          if (cfg.smsLogin) {
            const chans = cfg.codeChannels && cfg.codeChannels.length ? cfg.codeChannels : ['sms'];
            const ch = chans.length > 1 ? await pickChannel(chans) : chans[0];
            if (!ch) { busy(f, false); return; }
            await sendCode(ch); codeStep(); return;
          }
          if (out.exists) passwordStep(); else if (driver) driverForm(); else signUp();
        } catch (ex) { err.textContent = ex.message; busy(f, false); }
      };
    }

    // Where should the code go? WhatsApp or SMS, asked each time (like Faras / Bolt).
    const WA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.2Z"/></svg>';
    const SMSI = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-4 3v-3H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/><path stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M8 11h.01M12 11h.01M16 11h.01"/></svg>';
    const TGI = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.7 4.3 3.4 11a.9.9 0 0 0 0 1.7l4.3 1.4 1.7 5.2c.2.6.9.8 1.4.4l2.4-2 4.3 3.2c.5.4 1.3.1 1.4-.5l3-14.1c.2-.8-.5-1.4-1.2-1Zm-3.2 3.4-7.6 6.8-.3 3.1-1.3-4.1 8.6-5.5c.4-.3.8.1.6-.3Z"/></svg>';
    // Where codes can go, in the order they're offered.
    const CH = {
      whatsapp: { name: 'WhatsApp', on: 'on WhatsApp', icon: WA, cls: 'ch-wa', sub: 'Works on Wi-Fi or mobile data' },
      telegram: { name: 'Telegram', on: 'in Telegram', icon: TGI, cls: 'ch-tg', sub: 'Delivered in the Telegram app' },
      sms: { name: 'SMS', on: 'by SMS', icon: SMSI, cls: 'ch-sms', sub: 'Standard text message' },
    };
    const pickChannel = (chans) => new Promise((resolve) => {
      let done = false;
      const m = K.modal(`<div class="ch-sheet"><h2>Verify your number</h2>
        <p class="muted">Choose how to receive your 6-digit code for <b>${K.esc(K.prettyPhone(draft.e164))}</b></p>
        ${Object.keys(CH).filter((k) => chans.includes(k)).map((k) => `<button class="ch-opt ${CH[k].cls}" data-ch="${k}"><span class="ch-ic">${CH[k].icon}</span><span class="grow"><b>${CH[k].name}</b><small>${CH[k].sub}</small></span>${K.ic('chev')}</button>`).join('')}</div>`,
        { onClose: () => { if (!done) resolve(null); } });
      m.el.querySelectorAll('[data-ch]').forEach((b) => b.onclick = () => { done = true; K.haptic(); m.close(); resolve(b.dataset.ch); });
    });

    // SMS code: sent to the number, valid for 5 minutes.
    let resendAt = 0, channel = 'sms';
    // People leave the app to read or copy the code. If the phone closes the page meanwhile (low memory),
    // reopening goes straight back to "Enter your code" for the same number, for as long as the code works.
    const PENDING = 'flytte_code_' + role, CODE_LIFE = 5 * 60e3;
    const savePending = (on) => { try { on ? localStorage.setItem(PENDING, JSON.stringify({ phone: draft.phone, e164: draft.e164, name: draft.name, channel, resendAt, at: Date.now() })) : localStorage.removeItem(PENDING); } catch {} };
    const readPending = () => { try { const x = JSON.parse(localStorage.getItem(PENDING) || 'null'); return x && x.e164 && Date.now() - x.at < CODE_LIFE ? x : null; } catch { return null; } };
    async function sendCode(ch = channel) {
      const out = await K.api('/auth/otp/send', { phone: draft.e164, channel: ch });
      channel = out.channel || ch;
      resendAt = Date.now() + (out.resendIn || 30) * 1000;
      savePending(true);
      if (out.demoCode) K.toast(`Test mode (no ${(CH[channel] || CH.sms).name} set up): your code is ${out.demoCode}`, 8000);
      return out;
    }
    function codeStep() {
      shell(`<form id="f" novalidate class="auth-body code-step">
        <h1>Enter your code</h1>
        <p class="lead">Sent ${(CH[channel] || CH.sms).on} to</p>
        ${phoneChip()}
        <label for="otp" class="sr-only">6-digit code</label>
        <div class="otp-wrap"><input id="otp" name="otp" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="6" spellcheck="false">
          <div class="otp-boxes" aria-hidden="true">${'<i></i>'.repeat(6)}</div></div>
        <p class="error" role="alert"></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit" data-label="Continue">Continue</button>
        <p class="fine"><button type="button" class="link-btn" data-resend disabled></button></p>
        <p class="fine hidden ch-switch" data-switch-wrap></p>
      </form>`, () => { savePending(false); phoneStep(); });
      bindChip();
      const f = root.querySelector('#f'), inp = f.otp, boxes = f.querySelectorAll('.otp-boxes i'), rs = f.querySelector('[data-resend]'), err = f.querySelector('.error');
      const paint = () => { const v = inp.value; boxes.forEach((b, i) => { b.textContent = v[i] || ''; b.classList.toggle('on', i === Math.min(v.length, 5) && document.activeElement === inp); }); };
      inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); err.textContent = ''; paint(); if (inp.value.length === 6) f.requestSubmit(); });
      inp.addEventListener('focus', paint); inp.addEventListener('blur', paint);
      setTimeout(() => inp.focus({ preventScroll: true }), 350);
      let tick;
      const timer = () => { const left = Math.ceil((resendAt - Date.now()) / 1000); rs.disabled = left > 0; rs.textContent = left > 0 ? `Resend code in 0:${String(left).padStart(2, '0')}` : 'Resend code'; if (left <= 0) clearInterval(tick); };
      tick = setInterval(timer, 1000); timer();
      rs.onclick = async () => { rs.disabled = true; try { await sendCode(); K.toast('Code resent'); inp.value = ''; paint(); } catch (ex) { err.textContent = ex.message; } clearInterval(tick); tick = setInterval(timer, 1000); timer(); };
      // Didn't arrive? Offer the other ways that are switched on.
      const swWrap = f.querySelector('[data-switch-wrap]');
      K.cfg().then((c) => {
        const others = Object.keys(CH).filter((k) => k !== channel && (c.codeChannels || []).includes(k));
        if (!others.length) return;
        swWrap.innerHTML = `Didn’t receive it? ${others.map((k) => `<button type="button" class="link-btn" data-switch="${k}">Use ${CH[k].name}</button>`).join(' · ')}`;
        swWrap.classList.remove('hidden');
        swWrap.querySelectorAll('[data-switch]').forEach((sw) => sw.onclick = async () => {
          if (Date.now() < resendAt) { err.textContent = `You can request a new code in ${Math.ceil((resendAt - Date.now()) / 1000)}s.`; return; }
          const to = sw.dataset.switch;
          sw.disabled = true; try { await sendCode(to); clearInterval(tick); dir = 'fwd'; codeStep(); K.toast(`Code sent ${CH[to].on}`); } catch (ex) { err.textContent = ex.message; sw.disabled = false; }
        });
      }).catch(() => {});
      // Android Chrome can read the code straight from the SMS.
      if ('OTPCredential' in window) { const ac = new AbortController(); f.addEventListener('submit', () => ac.abort(), { once: true }); navigator.credentials.get({ otp: { transport: ['sms'] }, signal: ac.signal }).then((c) => { if (c && c.code) { inp.value = c.code; paint(); f.requestSubmit(); } }).catch(() => {}); }
      f.onsubmit = async (e) => {
        e.preventDefault();
        if (inp.value.length !== 6) { err.textContent = 'Enter all 6 digits.'; inp.focus(); return; }
        busy(f, true);
        try {
          const out = await K.api('/auth/otp/verify', { phone: draft.e164, code: inp.value });
          clearInterval(tick); savePending(false);
          if (out.token) {
            if (out.user.role !== role) throw new Error(wrongApp[out.user.role] || 'This account can’t be used here.');
            await finish(out); return;
          }
          draft.phoneToken = out.phoneToken;
          if (role === 'driver') driverForm(); else signUp();
        } catch (ex) { err.textContent = ex.message; busy(f, false); inp.value = ''; paint(); inp.focus(); }
      };
    }

    function passwordStep() {
      shell(`<form id="f" novalidate class="auth-body">
        <h1>Welcome back</h1><p class="lead">Enter your password to continue.</p>
        ${phoneChip()}
        <input type="tel" name="username" autocomplete="username" value="${K.esc(draft.e164)}" hidden>
        <label for="pw">Password</label>${pwField('pw', 'current-password')}
        <div class="row" style="justify-content:flex-end;margin-top:8px"><button type="button" class="link-btn" data-forgot>Forgot password?</button></div>
        <p class="error" role="alert"></p>
        <div class="spacer"></div>
        <button class="btn btn-primary btn-block btn-lg" type="submit" data-label="Sign in">Sign in</button>
      </form>`, phoneStep);
      bindChip();
      const f = root.querySelector('#f');
      root.querySelector('[data-forgot]').onclick = forgot;
      f.onsubmit = async (e) => {
        e.preventDefault();
        const err = f.querySelector('.error'); err.textContent = '';
        if (!f.pw.value) { err.textContent = 'Enter your password.'; f.pw.focus(); return; }
        busy(f, true);
        try {
          const out = await K.api('/auth/login', { phone: draft.e164, password: f.pw.value });
          if (out.user.role !== role) throw new Error(wrongApp[out.user.role] || 'This account can’t be used here.');
          await finish(out);
        } catch (ex) { err.textContent = /Wrong phone number or password/.test(ex.message) ? 'That password isn’t right. Try again, or tap “Forgot password?”.' : ex.message; busy(f, false); }
      };
    }

    async function forgot() {
      const call = await supportLink('Call support');
      K.modal(`<h2>Forgot your password?</h2>
        <p class="muted">${call ? 'Call Flytte support from the number you signed up with. We’ll confirm it’s you and set a new password.' : 'Password resets are done by the Flytte team for now. A support line will be listed here soon.'}</p>
        ${call}
        <button class="btn btn-block" style="margin-top:8px" data-close>Close</button>`);
    }

    // Staff sign in (admin): phone and password on one screen.
    function logIn() {
      shell(`<form id="f" novalidate class="auth-body">
        <h1>${role === 'driver' ? 'Welcome back, driver' : role === 'admin' ? 'Flytte Operations' : 'Welcome back'}</h1>
        <p class="lead">${role === 'admin' ? 'Staff sign in' : 'Log in to continue'}</p>
        <label for="ph">Phone number</label>${phoneField('ph', draft.phone)}
        <label for="pw">Password</label>${pwField('pw', 'current-password')}
        <div class="row" style="justify-content:flex-end;margin-top:8px"><button type="button" class="link-btn" data-forgot>Forgot password?</button></div>
        <p class="error" role="alert"></p>
        <div class="spacer"></div>
        <button class="btn btn-primary btn-block btn-lg" type="submit" data-label="Sign in">Sign in</button>
      </form>`, null);
      const f = root.querySelector('#f');
      root.querySelector('[data-forgot]').onclick = forgot;
      f.onsubmit = async (e) => {
        e.preventDefault();
        const err = f.querySelector('.error'); err.textContent = '';
        draft.phone = f.ph.value.trim(); draft.e164 = K.e164(draft.phone, f.ph.dataset.cc);
        if (!draft.e164) { err.textContent = 'Enter a valid phone number, e.g. 0772 123456.'; f.ph.focus(); return; }
        if (!f.pw.value) { err.textContent = 'Enter your password.'; f.pw.focus(); return; }
        busy(f, true);
        try {
          const out = await K.api('/auth/login', { phone: draft.e164, password: f.pw.value });
          if (out.user.role !== role) throw new Error({ driver: 'This is a driver account. Use the Flytte Driver app.', rider: 'This number is a rider account. Use a different number for driving.', admin: 'This is a staff account.' }[out.user.role] || 'This account can’t be used here.');
          await finish(out);
        } catch (ex) { err.textContent = ex.message; busy(f, false); }
      };
    }

    // Riders and drivers open straight on the sign-in screen (no welcome slides first),
    // or back on "Enter your code" if they left to fetch it and the page was closed meanwhile.
    const pending = (role === 'driver' || role === 'rider') && readPending();
    if (pending) { draft = { phone: pending.phone, e164: pending.e164, name: pending.name }; channel = pending.channel || 'sms'; resendAt = pending.resendAt || 0; codeStep(); }
    else if (role === 'driver' || role === 'rider') phoneStep();
    else logIn();
  };

  // Screen 4: location permission, asked once after sign up / log in.
  K.askLocation = (root) => new Promise(async (resolve) => {
    let state = 'prompt';
    try { state = (await navigator.permissions.query({ name: 'geolocation' })).state; } catch {}
    let asked = false; try { asked = !!localStorage.getItem('flytte_loc_asked'); } catch {}
    if (state !== 'prompt' || asked || !navigator.geolocation) return resolve();
    root.innerHTML = `<div class="onb nav-fwd" style="text-align:center">
      <div class="illu">${K.ic('pin').replace('class="i "', 'class="i" style="width:64px;height:64px;stroke-width:1.6"')}</div>
      <h1>Allow location access</h1>
      <p class="lead" style="max-width:30ch;margin:0 auto">Flytte uses your location to set your pickup and find nearby drivers.</p>
      <div class="spacer"></div>
      <button class="btn btn-primary btn-block btn-lg" id="al">Allow Location</button>
      <button class="btn btn-link btn-block" id="nn">Not Now</button></div>`;
    const done = () => { try { localStorage.setItem('flytte_loc_asked', '1'); } catch {} resolve(); };
    root.querySelector('#al').onclick = () => navigator.geolocation.getCurrentPosition(done, done, { timeout: 15000 });
    root.querySelector('#nn').onclick = done;
  });

  // Screen 16: driver identity documents.
  K.verifyDocs = async function (root, { onDone, back }) {
    const ICON = { national_id: 'idcard', license: 'card', vehicle: 'camera', photo: 'user' };
    const HINT = { national_id: 'Front of your National ID', license: 'Your driving permit', vehicle: 'Clear photo with the number plate', photo: 'A clear photo of your face' };
    const draw = async () => {
      let info;
      try { info = await K.api('/driver/documents'); }
      catch (e) {
        root.innerHTML = `<div class="onb nav-fwd" style="text-align:center"><div class="state-box" role="alert" style="margin-top:30vh"><b>Couldn’t load your documents</b><span>${K.esc(e.message)}</span><button class="btn btn-primary" id="again">Try again</button></div></div>`;
        root.querySelector('#again').onclick = draw;
        return;
      }
      const kinds = Object.keys(info.kinds);
      const allDone = kinds.every((k) => info.uploaded[k]);
      root.innerHTML = `<div class="onb nav-fwd">${back ? `<div class="onb-top"><button class="btn icon-btn btn-ghost" data-back aria-label="Back">${K.ic('back')}</button></div>` : '<div style="height:20px"></div>'}
        <h1>Verify your identity</h1><p class="lead">Upload the required documents to get verified.</p>
        ${kinds.map((k) => `<label class="doc ${info.uploaded[k] ? 'done' : ''}" for="f-${k}" style="margin:0 0 10px">
          <span class="ic">${K.ic(ICON[k] || 'camera')}</span><span class="grow"><span style="display:block">${K.esc(info.kinds[k])}</span><span class="tiny muted" style="font-weight:500">${HINT[k] || ''}</span></span>
          <span class="st">${info.uploaded[k] ? 'Uploaded ✓' : k === 'photo' ? 'Take photo' : 'Upload'}</span>
          ${k === 'photo' ? `<button type="button" id="f-${k}" data-cam="${k}" hidden></button>` : `<input type="file" id="f-${k}" data-k="${k}" accept="image/*" capture="environment" hidden>`}</label>`).join('')}
        <p class="error" id="err"></p>
        <div class="spacer"></div>
        <button class="btn btn-primary btn-block btn-lg" id="go" ${allDone ? '' : 'disabled'}>Continue</button>
        <p class="fine" id="docHelp"></p></div>`;
      supportLink('Contact support', '').then((a) => { const h = root.querySelector('#docHelp'); if (h && a) h.innerHTML = 'Need help? ' + a; });
      const b = root.querySelector('[data-back]'); if (b) b.onclick = back;
      root.querySelectorAll('input[type=file]').forEach((inp) => inp.onchange = async () => {
        const file = inp.files[0]; if (!file) return;
        const st = inp.closest('.doc').querySelector('.st');
        if (file.size > 25e6) { root.querySelector('#err').textContent = 'That file is too large. Choose a photo.'; inp.value = ''; return; }
        st.textContent = 'Uploading…';
        try { await K.upload('/driver/documents', { kind: inp.dataset.k, image: await K.compressImage(file) }); draw(); }
        catch (ex) { root.querySelector('#err').textContent = ex.message; st.textContent = 'Try again'; }
      });
      root.querySelectorAll('[data-cam]').forEach((btn) => {
        const row = btn.closest('.doc');
        row.addEventListener('click', async (ev) => {
          ev.preventDefault();
          const img = await K.camera({ guide: 'face', title: 'Your profile photo', hint: 'Riders use this to recognise you. Face the light, look at the camera, no sunglasses, helmet or cap.' });
          if (!img) return;
          const st = row.querySelector('.st'); st.textContent = 'Uploading…';
          try { await K.api('/driver/documents', { kind: 'photo', image: img, live: true }, 'POST', { timeout: 90000 }); draw(); }
          catch (ex) { root.querySelector('#err').textContent = ex.message; st.textContent = 'Try again'; }
        });
      });
      root.querySelector('#go').onclick = onDone;
    };
    draw();
  };

  // ---------- maps ----------
  // ---------- language: English, Luganda or Kiswahili (translations live in i18n.js) ----------
  K.lang = () => window.FLYTTE_LANG || 'en';
  K.setLang = (l) => { try { localStorage.setItem('flytte_lang', l); } catch {} location.reload(); };

  // ---------- Settings (both apps): appearance, language, legal, delete account ----------
  // ---------- lock-screen alerts (Web Push) ----------
  // Shared by both apps. iOS only allows them once the app is on the Home Screen.
  K.push = (() => {
    const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    const u8 = (b64) => { const pad = '='.repeat((4 - (b64.length % 4)) % 4); const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
    const iosBrowser = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !K.standalone();
    async function current() {
      if (!supported() || Notification.permission !== 'granted') return null;
      try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch { return null; }
    }
    async function enable() {
      if (!supported()) throw new Error(iosBrowser() ? 'Add Flytte to your Home Screen first (Share → Add to Home Screen), then turn on alerts.' : 'This browser can’t show alerts.');
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Alerts are blocked. Allow notifications for Flytte in your phone settings.');
      const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('Flytte is still setting up on this phone. Close the app, open it again and try once more.')), 8000))]);
      const { key } = await K.api('/push/key');
      let sub = await reg.pushManager.getSubscription();
      // A link made with keys the server no longer has can never deliver: replace it.
      if (sub && !sameKey(sub, key)) { try { await sub.unsubscribe(); } catch {} sub = null; }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) });
      await K.api('/push/subscribe', { subscription: sub.toJSON() });
      return true;
    }
    const sameKey = (sub, key) => {
      try {
        const k = sub.options && sub.options.applicationServerKey;
        if (!k) return true;   // the browser doesn't say: assume it's fine
        const a = new Uint8Array(k), b = u8(key);
        return a.length === b.length && a.every((x, i) => x === b[i]);
      } catch { return true; }
    };
    // Quietly keeps this phone's link good when alerts are on: re-made if the server's keys changed,
    // re-sent if the server lost it. Never asks for permission.
    async function repair() {
      try { if (!supported() || Notification.permission !== 'granted' || !(await current())) return false; await enable(); return true; } catch { return false; }
    }
    async function disable() {
      const sub = await current();
      if (sub) { await K.api('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
    }
    const permission = () => ('Notification' in window ? Notification.permission : 'default');
    return { supported, enable, disable, current, iosBrowser, permission, repair };
  })();
  // Sends a test alert to this account's phones and explains the result in plain words.
  // Works for the web app and the store apps (whatever K.push is).
  K.pushTest = async function () {
    if (!(await K.push.current())) await K.push.enable();
    let r = await K.api('/push/test', {});
    if (!r.sent && r.dead) { await K.push.enable(); r = await K.api('/push/test', {}); }   // the old link was dead: a fresh one, then again
    if (r.sent) return 'Sent. It should appear in a few seconds. If it doesn’t, allow notifications for Flytte in your phone’s Settings → Apps, and turn off battery saver for it.';
    throw new Error(r.phones ? 'Your phone’s notification service didn’t accept the alert. Turn alerts off and on again, then try once more.' : 'This phone isn’t linked for alerts yet. Turn alerts off and on again.');
  };
  // Signed in with alerts on: keep this phone's link good in the background.
  if (APP === 'rider' || APP === 'driver') window.addEventListener('load', () => setTimeout(() => { if (K.token() && K.push.repair) K.push.repair(); }, 6000));

  // ---------- location ----------
  // The driver app's store version replaces these (native.js) to keep sending location with the screen off.
  K.geo = {
    watch: (ok, err, opts) => navigator.geolocation.watchPosition(ok, err, opts),
    clear: (id) => { if (navigator.geolocation && id != null) navigator.geolocation.clearWatch(id); },
    background: () => {},
  };

  // ---------- Email for receipts ----------
  // Two steps rendered into any host element: the address, then the 6-digit code from the email.
  // opts: { skip: label for a skip link (sign-up), onDone(user|null), current: existing email }
  K.emailFlow = function (host, { skip, onDone, current } = {}) {
    let addr = current || '', resendAt = 0, tick;
    const done = (u) => { clearInterval(tick); onDone && onDone(u); };
    const step1 = () => {
      host.innerHTML = `<form class="email-flow" novalidate>
        <h1>Add your email</h1>
        <p class="lead">Receive trip receipts and account updates by email.</p>
        <label for="em" class="sr-only">Email address</label>
        <input id="em" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="you@example.com" value="${K.esc(addr)}">
        <p class="error" role="alert"></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Continue</button>
        ${skip ? `<button type="button" class="link-btn email-skip" data-skip>${K.esc(skip)}</button>` : ''}
      </form>`;
      const f = K.$('form', host), inp = K.$('#em', host), err = K.$('.error', host), btn = K.$('button[type=submit]', host);
      const live = K.live(host, { em: K.rule.email });
      setTimeout(() => inp.focus({ preventScroll: true }), 450);
      const sk = K.$('[data-skip]', host); if (sk) sk.onclick = () => done(null);
      f.onsubmit = async (e) => {
        e.preventDefault(); err.textContent = '';
        const v = inp.value.trim();
        if (!live.check()) return;
        const free = K.busy(btn, 'Sending code…');
        try {
          const out = await K.api('/me/email', { email: v });
          if (out.already) { K.toast('That email is already confirmed'); done(null); return; }
          addr = out.email; resendAt = Date.now() + (out.resendIn || 30) * 1000;
          if (out.demoCode) K.toast(`Test mode: your email code is ${out.demoCode}`, 8000);
          step2();
        } catch (ex) { err.textContent = ex.message; free(); }
      };
    };
    const step2 = () => {
      host.innerHTML = `<form class="email-flow" novalidate>
        <h1>Check your email</h1>
        <p class="lead">Enter the 6-digit code we sent to <b>${K.esc(addr)}</b></p>
        <input id="ec" class="pin-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······" aria-label="6-digit code">
        <p class="error" role="alert"></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Confirm email</button>
        <p class="fine"><button type="button" class="link-btn" data-resend disabled></button> · <button type="button" class="link-btn" data-change>Use a different email</button></p>
        ${skip ? `<button type="button" class="link-btn email-skip" data-skip>${K.esc(skip)}</button>` : ''}
      </form>`;
      const f = K.$('form', host), inp = K.$('#ec', host), err = K.$('.error', host), rs = K.$('[data-resend]', host);
      setTimeout(() => inp.focus({ preventScroll: true }), 450);
      const timer = () => { const left = Math.ceil((resendAt - Date.now()) / 1000); rs.disabled = left > 0; rs.textContent = left > 0 ? `Resend code in 0:${String(left).padStart(2, '0')}` : 'Resend code'; };
      clearInterval(tick); tick = setInterval(timer, 1000); timer();
      rs.onclick = async () => { rs.disabled = true; try { const out = await K.api('/me/email', { email: addr }); resendAt = Date.now() + (out.resendIn || 30) * 1000; if (out.demoCode) K.toast(`Test mode: your email code is ${out.demoCode}`, 8000); K.toast('Code resent'); } catch (ex) { err.textContent = ex.message; } timer(); };
      K.$('[data-change]', host).onclick = () => { clearInterval(tick); step1(); };
      const sk = K.$('[data-skip]', host); if (sk) sk.onclick = () => done(null);
      const go = async () => {
        err.textContent = '';
        try { const out = await K.api('/me/email/verify', { code: inp.value }); K.toast('Email confirmed'); done(out.user); }
        catch (ex) { err.textContent = ex.message; inp.value = ''; inp.focus(); }
      };
      inp.oninput = () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); if (inp.value.length === 6) go(); };
      f.onsubmit = (e) => { e.preventDefault(); if (inp.value.length !== 6) { err.textContent = 'Enter all 6 digits.'; return; } go(); };
    };
    step1();
  };

  // ---------- Wallet security: PIN, plus fingerprint / face ----------
  // Money leaves the wallet only after the Wallet PIN, or the phone's own fingerprint or face unlock
  // on a phone that's been set up (both checked by the server). Returns a short-lived "pass" that
  // the paying request carries. Everyone has it: there is no off switch (src/walletlock.js).
  K.walletLock = (() => {
    const toBuf = (s) => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); const raw = atob(t + '='.repeat((4 - (t.length % 4)) % 4)); return Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer; };
    const b64u = (b) => { let x = ''; new Uint8Array(b).forEach((c) => { x += String.fromCharCode(c); }); return btoa(x).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
    let avail = null;
    async function supported() {
      if (avail != null) return avail;
      try { avail = !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { avail = false; }
      return avail;
    }
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const bioName = () => (isIOS ? 'Face ID or Touch ID' : 'fingerprint or face unlock');
    const bioKind = () => (isIOS ? 'face' : 'finger');
    const device = () => (isIOS ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'This device');
    // Registration options are fetched ahead of the tap, so the browser sees the tap as the trigger.
    let regOpts = null;
    async function prepare(pass) { try { regOpts = await K.api('/wallet/lock/options', pass ? { pass } : {}); } catch (e) { regOpts = null; throw e; } return regOpts; }
    async function create(opts) {
      const o = opts || regOpts; regOpts = null;
      if (!o) throw new Error('Try again.');
      const publicKey = { ...o, challenge: toBuf(o.challenge), user: { ...o.user, id: toBuf(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: toBuf(c.id) })) };
      const c = await navigator.credentials.create({ publicKey });
      const credential = { id: c.id, rawId: b64u(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment,
        response: { clientDataJSON: b64u(c.response.clientDataJSON), attestationObject: b64u(c.response.attestationObject), transports: c.response.getTransports ? c.response.getTransports() : [] },
        clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {} };
      return K.api('/wallet/lock/register', { credential, device: device() });
    }
    async function assert(o) {
      const publicKey = { ...o, challenge: toBuf(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: toBuf(c.id) })) };
      const c = await navigator.credentials.get({ publicKey });
      const credential = { id: c.id, rawId: b64u(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment,
        response: { clientDataJSON: b64u(c.response.clientDataJSON), authenticatorData: b64u(c.response.authenticatorData), signature: b64u(c.response.signature), userHandle: c.response.userHandle ? b64u(c.response.userHandle) : undefined },
        clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {} };
      return (await K.api('/wallet/unlock', { credential })).pass;
    }
    // How the fingerprint / face step works: passkeys on the web. The store apps swap in the phone's
    // own biometric secure storage (native.js), because passkeys don't work in every app web view.
    // auto: false here, because a browser only shows a passkey after a tap; the store apps set it true.
    const engine = { supported, prepare, create, bioName, bioKind, auto: false, options: () => K.api('/wallet/unlock/options', {}), assert };
    // ---- the wallet sheet ----
    // One sheet for every wallet moment. Resolves to a wallet pass (to send with the payment) or null.
    //   mode 'pay'    : enter the PIN (or fingerprint); creates the PIN first if there isn't one
    //   mode 'change' : confirm it's you, then choose a new PIN
    function unlock({ amount, title, mode = 'pay' } = {}) {
      return new Promise((resolve) => {
        let done = false, keys = null;
        const m = K.modal(`<div class="unlock">
          <div class="unlock-ic" data-ic>${K.ic('lock')}</div>
          <h2 data-title>Flytte Wallet</h2>
          <p class="muted unlock-sub" data-sub></p>
          <p class="error" role="alert"></p>
          <div data-step class="unlock-step"><div class="unlock-wait" aria-label="One moment"><span></span><span></span><span></span></div></div></div>`, { onClose: () => { stopKeys(); if (!done) { done = true; resolve(null); } } });
        m.el.classList.add('unlock-sheet');
        const $ = (q) => K.$(q, m.el), err = $('.error'), step = $('[data-step]'), ic = $('[data-ic]');
        const stopKeys = () => { if (keys) document.removeEventListener('keydown', keys); keys = null; };
        const reduced = K.reduced();
        // A pass: tick, a short success buzz, then the sheet slides away (the payment carries on at once).
        const finish = (v) => {
          if (done) return; done = true; stopKeys();
          ic.classList.remove('scan'); ic.classList.add('ok'); ic.innerHTML = K.ic('check');
          $('[data-title]').textContent = 'Confirmed'; say('');
          K.hapticNotify('SUCCESS');
          resolve(v);
          setTimeout(() => m.close(), reduced ? 0 : 450);
        };
        // Each step slides in; the title and line under it change with it.
        const head = (t, sub, icon) => {
          $('[data-title]').textContent = t; $('[data-sub]').innerHTML = sub || ''; err.textContent = ''; err.classList.remove('soft');
          if (icon) ic.innerHTML = K.ic(icon);
          step.classList.remove('step-in'); void step.offsetWidth; step.classList.add('step-in');
        };
        const say = (text, soft) => { err.textContent = text || ''; err.classList.toggle('soft', !!soft); };
        const payLine = amount ? `Pay <b>${K.ugx(amount)}</b> from your Flytte Wallet.` : '';
        const bioIcon = () => (engine.bioKind() === 'face' ? 'faceid' : 'fingerprint');

        // ---- the PIN pad: four dots and big keys, like mobile money. The phone's keyboard never opens.
        // onPin(pin) resolves true (accepted: keep the dots) or false (shake, clear, try again).
        function pad(onPin) {
          step.innerHTML = `<div class="pin-dots" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
            <p class="sr-only" aria-live="polite" data-count></p>
            <div class="keypad" role="group" aria-label="PIN keypad">
              ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" class="key" data-k="${n}">${n}</button>`).join('')}
              <span class="key-gap" data-slot></span>
              <button type="button" class="key" data-k="0">0</button>
              <button type="button" class="key key-alt" data-del aria-label="Delete">${K.ic('del')}</button>
            </div>`;
          const dotsEl = $('.pin-dots'), dots = [...dotsEl.children], count = $('[data-count]');
          let val = '', busy = false, locked = false;
          const draw = () => { dots.forEach((d, i) => d.classList.toggle('on', i < val.length)); count.textContent = `${val.length} of 4 digits`; };
          const press = (k) => {
            if (busy || locked) return;
            if (k === 'del') { if (!val) return; val = val.slice(0, -1); }
            else { if (val.length >= 4) return; val += k; }
            K.haptic('LIGHT'); draw();
            if (val.length < 4) return;
            busy = true; const pin = val;
            Promise.resolve(onPin(pin)).then((accepted) => {
              if (accepted === 'next') return;               // moving on to the next step (e.g. "Enter it again")
              if (accepted) { dotsEl.classList.remove('bad'); dotsEl.classList.add('good'); return; }
              K.hapticNotify('ERROR', [60, 60, 60]);
              dotsEl.classList.remove('bad'); void dotsEl.offsetWidth; dotsEl.classList.add('bad');
              setTimeout(() => { val = ''; draw(); busy = false; dotsEl.classList.remove('bad'); }, reduced ? 0 : 380);
            }, () => { val = ''; draw(); busy = false; });
          };
          step.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => press(b.dataset.k); });
          $('[data-del]').onclick = () => press('del');
          stopKeys();
          keys = (e) => { if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); } else if (e.key === 'Backspace') { e.preventDefault(); press('del'); } };
          document.addEventListener('keydown', keys);
          draw();
          return {
            lock(on) { locked = on; step.querySelectorAll('.key').forEach((b) => { b.disabled = on; }); },
            clear() { val = ''; busy = false; draw(); dotsEl.classList.remove('good', 'bad'); },
            // The fingerprint / face key, bottom left (where banking apps put it).
            bio(onTap) {
              const slot = $('[data-slot]'); if (!slot) return null;
              slot.outerHTML = `<button type="button" class="key key-alt key-bio" data-bio aria-label="Use ${engine.bioName()}">${K.ic(bioIcon())}</button>`;
              const b = $('[data-bio]'); b.onclick = onTap; return b;
            },
          };
        }

        // ---- enter the PIN, or let the phone's Face ID / fingerprint do it
        async function enter(reason, lockedMins) {
          head(title || (mode === 'change' ? 'Confirm it’s you' : 'Enter your Wallet PIN'), reason || payLine || 'Your Flytte Wallet is protected.', 'lock');
          const p = pad(async (pin) => {
            say('');
            try {
              const r = await K.api('/wallet/unlock/pin', { pin });
              if (mode === 'change') { K.hapticNotify('SUCCESS'); create({ pass: r.pass }); } else finish(r.pass);
              return true;
            } catch (e) { say(e.message); if (e.code === 'PIN_LOCKED') p.lock(true); return false; }
          });
          step.insertAdjacentHTML('beforeend', '<button type="button" class="link-btn unlock-link" data-forgot>Forgot your PIN?</button>');
          $('[data-forgot]').onclick = () => code('Reset your Wallet PIN', (c) => create({ code: c, reset: true }));
          if (lockedMins) { p.lock(true); return; }
          // Face ID / fingerprint, when this phone is set up for it.
          let opts = null, running = false;
          const useBio = async (auto) => {
            if (running || done) return;
            running = true; say('');
            try {
              if (!opts) opts = await engine.options();
              if (!opts || opts.none) { running = false; return; }
              const o = opts; opts = null;
              ic.classList.add('scan'); ic.innerHTML = K.ic(bioIcon());
              const pass = await engine.assert(o);
              if (mode === 'change') { K.hapticNotify('SUCCESS'); create({ pass }); } else finish(pass);
            } catch (e) {
              ic.classList.remove('scan'); if (!done) ic.innerHTML = K.ic('lock');
              // Cancelled or "Use PIN": no alarm, the PIN pad is right there.
              const soft = e.soft || e.name === 'NotAllowedError' || e.name === 'AbortError';
              say(soft ? (auto ? '' : 'Not confirmed. Enter your PIN instead.') : e.message, soft);
              if (e.gone) { const b = $('[data-bio]'); if (b) b.remove(); }
            }
            ic.classList.remove('scan');
            running = false;
          };
          try {
            if (!(await engine.supported())) return;
            opts = await engine.options();
            if (!opts || opts.none || done) return;
            p.bio(() => useBio(false));
            // The store apps open Face ID by themselves as the sheet appears, like a banking app.
            // A website must wait for a tap (browsers only show passkeys after one).
            if (engine.auto) setTimeout(() => useBio(true), reduced ? 0 : 320);
          } catch {}
        }

        // ---- choose a PIN (first time, change, or reset with a code): type it, then again
        function create({ pass, code: otp, reset } = {}) {
          const hint = '4 digits. Not 1234, your birth year or a repeated digit.';
          const first = () => {
            head(reset || pass ? 'Choose a new Wallet PIN' : 'Create your Wallet PIN',
              pass || reset ? hint : `${payLine ? payLine + ' ' : ''}You’ll use this PIN each time you pay from your wallet, like mobile money.`, 'lock');
            pad((pin) => { setTimeout(() => again(pin), reduced ? 0 : 160); return 'next'; });
          };
          const again = (want) => {
            head('Enter it again', 'Confirm the PIN you chose.', 'lock');
            const p = pad(async (pin) => {
              if (pin !== want) { say('The PINs don’t match. Please try again.'); setTimeout(() => { first(); say('The PINs don’t match. Please try again.'); }, reduced ? 0 : 420); return false; }
              try {
                const r = await K.api('/wallet/pin', { pin, pass, code: otp });
                try { const sx = K.session.get(); if (sx && sx.user) { sx.user.walletPin = true; K.session.set(sx); } } catch {}
                document.dispatchEvent(new CustomEvent('flytte:wallet-pin'));
                K.hapticNotify('SUCCESS');
                offerBio(r.pass, pass || reset ? 'Your Wallet PIN is changed' : 'Your wallet is protected');
                return true;
              } catch (e) {
                if (e.code === 'NEED_CODE') { code('Confirm it’s you', (c) => create({ code: c })); return 'next'; }
                const msg = e.message; setTimeout(() => { first(); say(msg); }, reduced ? 0 : 420); return false;
              }
            });
            void p;
          };
          first();
        }

        // ---- a one-time code to this phone (forgotten PIN, or a first PIN on an older account)
        async function code(titleText, next) {
          stopKeys();
          const u = (K.session.get() || {}).user || {};
          head(titleText, 'Sending a code to your phone…', 'lock');
          step.innerHTML = '<div class="unlock-wait"><span></span><span></span><span></span></div>';
          let channel = 'sms';
          try { const c = await K.cfg(); if (c.codeChannels && c.codeChannels.length) channel = c.codeChannels.includes('sms') ? 'sms' : c.codeChannels[0]; } catch {}
          try { const out = await K.api('/auth/otp/send', { phone: u.phone, channel }); if (out.demoCode) K.toast(`Test mode: your code is ${out.demoCode}`, 8000); }
          catch (e) { say(e.message); step.innerHTML = '<button class="btn btn-block" data-again>Try again</button>'; $('[data-again]').onclick = () => code(titleText, next); return; }
          head(titleText, `Enter the 6-digit code we sent to ${K.esc(K.prettyPhone ? K.prettyPhone(u.phone) : u.phone)}.`);
          step.innerHTML = `<label for="wc" class="sr-only">6-digit code</label><input id="wc" class="pin-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······">`;
          const inp = $('#wc');
          inp.oninput = () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); if (inp.value.length === 6) next(inp.value); };
          setTimeout(() => { try { inp.focus({ preventScroll: true }); } catch {} }, 320);
        }

        // ---- after a PIN is set: offer the quick way (Face ID / fingerprint), once
        async function offerBio(pass, doneTitle) {
          stopKeys();
          let can = false, has = false;
          try { can = await engine.supported(); if (can) { const o = await engine.options(); has = !!(o && !o.none); } } catch {}
          if (!can || has) { K.toast(doneTitle); return finish(pass); }
          head(doneTitle, `Pay with ${engine.bioName()} next time? Your PIN always works too.`, bioIcon());
          step.innerHTML = `<button class="btn btn-primary btn-block btn-lg" data-yes disabled>Use ${engine.bioName()}</button><button class="btn btn-ghost btn-block" data-no>Not now</button>`;
          const yes = $('[data-yes]');
          $('[data-no]').onclick = () => finish(pass);
          engine.prepare(pass).then(() => { yes.disabled = false; }).catch(() => finish(pass));   // ready before the tap (iPhone needs the tap to start Face ID)
          yes.onclick = async () => {
            yes.disabled = true; say('');
            try { await engine.create(null, pass); K.toast(`${engine.bioName()} is on for your wallet`); }
            catch (e) { if (!(e.soft || e.name === 'NotAllowedError')) K.toast(e.message || 'That didn’t work. You can turn it on later in your wallet.', 5000); }
            finish(pass);
          };
        }

        K.api('/wallet/lock').then((st) => {
          if (!st.pinSet) return create({});
          enter(st.lockedMinutes ? `Too many wrong PINs. Try again in ${st.lockedMinutes} minute${st.lockedMinutes === 1 ? '' : 's'}, or reset your PIN.` : '', st.lockedMinutes);
        }).catch((e) => { say(e.message); step.innerHTML = '<button class="btn btn-block" data-close>Close</button>'; });
      });
    }
    // Turn fingerprint / face on (needs the PIN first) or off, from the wallet screen.
    async function setBiometric(on) {
      const pass = await unlock({ title: on ? `Turn on ${engine.bioName()}` : `Turn off ${engine.bioName()}?` });
      if (!pass) return null;
      if (on) { await engine.prepare(pass); await engine.create(null, pass); return true; }
      await K.api('/wallet/lock/off', { pass }); return false;
    }
    return { supported: () => engine.supported(), unlock, changePin: () => unlock({ mode: 'change' }), setBiometric, bioName: () => engine.bioName(), engine };
  })();

  K.openSettings = function ({ role = APP, onBack } = {}) {
    const page = document.createElement('div');
    page.className = 'page push-in grouped nav-large'; page.style.zIndex = 870;
    page.innerHTML = `<div class="page-inner"><div class="page-head"><button class="btn icon-btn btn-ghost" data-x aria-label="Back">${K.ic('back')}</button><h2 aria-hidden="true">Settings</h2></div>
      <h1 class="page-title">Settings</h1><div data-body></div></div>`;
    (document.getElementById('app') || document.body).appendChild(page);
    K.$('[data-x]', page).onclick = () => K.pop(page, onBack);
    const body = K.$('[data-body]', page);
    let alertsOn = false;
    const draw = () => {
      const t = K.themePref(), l = K.lang();
      const alertNote = alertsOn ? 'On · we’ll tell you when your driver is close, has arrived, and when your trip ends.' : K.push.supported() ? 'Get a notification when your driver is close or has arrived, even with your phone locked.' : K.push.iosBrowser() ? 'Add Flytte to your Home Screen (Share → Add to Home Screen) to use trip alerts.' : 'Not available in this browser.';
      body.innerHTML = `
        <h3 class="set-h">Notifications</h3>
        <div class="set-card list">${role !== 'rider' ? '' : `<button class="set-row" data-alerts role="switch" aria-checked="${alertsOn}" ${K.push.supported() ? '' : 'disabled'}><span class="grow"><b>Trip alerts</b><small>${alertNote}</small></span><span class="set-switch${alertsOn ? ' on' : ''}" aria-hidden="true"><i></i></span></button>`}
          <button class="set-row" data-test ${K.push.supported() ? '' : 'disabled'}><span class="grow"><b>Send a test alert</b><small data-test-note>${K.push.supported() ? `Check that ${role === 'driver' ? 'ride requests' : 'trip alerts'} reach this phone.` : 'This browser can’t show alerts.'}</small></span>${K.ic('chev', 'sm')}</button></div>
        <h3 class="set-h">Appearance</h3>
        <div class="set-card"><div class="set-seg" role="radiogroup" aria-label="Appearance">
          ${[['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']].map(([k, n]) => `<button role="radio" aria-checked="${t === k}" data-theme="${k}">
            <span class="set-swatch sw-${k}" aria-hidden="true"><i></i><i></i></span>${n}</button>`).join('')}</div>
          <p class="set-note">${t === 'auto' ? 'Follows your phone’s light or dark setting.' : t === 'dark' ? 'A darker screen for low light.' : 'A bright screen for daytime.'}</p></div>
        <h3 class="set-h">Language</h3>
        <div class="set-card list" role="radiogroup" aria-label="Language">
          ${[['en', 'English', 'English'], ['lg', 'Luganda', 'Oluganda'], ['sw', 'Kiswahili', 'Swahili']].map(([k, n, sub]) => `<button class="set-row" role="radio" aria-checked="${l === k}" data-lang="${k}"><span class="grow"><b>${n}</b><small>${sub}</small></span>${l === k ? K.ic('check') : ''}</button>`).join('')}
        </div>
        <h3 class="set-h">Legal</h3>
        <div class="set-card list">
          <a class="set-row" href="${K.url('/terms')}" target="_blank" rel="noopener"><span class="grow"><b>Terms of Service</b></span>${K.ic('chev', 'sm')}</a>
          <a class="set-row" href="${K.url('/privacy')}" target="_blank" rel="noopener"><span class="grow"><b>Privacy Policy</b></span>${K.ic('chev', 'sm')}</a>
        </div>
        <div class="set-card list" style="margin-top:22px"><button class="set-row danger" data-del><span class="grow"><b>Delete my account</b></span>${K.ic('chev', 'sm')}</button></div>
        <p class="set-foot">Flytte ${role === 'driver' ? 'Driver ' : ''}1.0</p>`;
      body.querySelectorAll('[data-theme]').forEach((b) => b.onclick = () => { K.haptic(); K.setTheme(b.dataset.theme); draw(); });
      body.querySelectorAll('[data-lang]').forEach((b) => b.onclick = () => { if (b.dataset.lang === K.lang()) return; K.haptic(); K.setLang(b.dataset.lang); });
      K.$('[data-del]', body).onclick = () => deleteAccount(role);
      const tb = K.$('[data-test]', body);
      if (tb) tb.onclick = async () => {
        const note = K.$('[data-test-note]', body);
        K.haptic(); tb.disabled = true; note.textContent = 'Sending…';
        let msg; try { msg = await K.pushTest(); alertsOn = true; } catch (e) { msg = e.message; }
        draw();
        const n2 = K.$('[data-test-note]', body); if (n2) n2.textContent = msg;
      };
      const al = K.$('[data-alerts]', body);
      if (al) al.onclick = async () => {
        K.haptic(); al.disabled = true;
        try { if (alertsOn) { await K.push.disable(); alertsOn = false; } else { await K.push.enable(); alertsOn = true; K.toast('Trip alerts are on'); } }
        catch (e) { K.toast(e.message, 6000); }
        draw();
      };
    };
    draw();
    if (role === 'rider') K.push.current().then((sub) => { if (sub) { alertsOn = true; draw(); } });
    return page;
  };

  function deleteAccount(role) {
    const driver = role === 'driver';
    const m = K.modal(`<div class="del-sheet"><div class="del-ic">${K.ic('logout')}</div><h2>Delete your account?</h2>
      <p class="muted">This can’t be undone.</p>
      <ul class="del-list">
        <li>Your name, phone number${driver ? ', documents, photos' : ''}, saved places and emergency contact are erased.</li>
        <li>${driver ? 'You’ll stop getting requests straight away.' : 'Any Flytte Wallet balance and Rewards points are lost.'}</li>
        <li>Past trips and payments are kept only as anonymous records, as the law requires.</li>
        <li>You can sign up again later with the same number.</li>
      </ul>
      <p class="error" role="alert"></p>
      <button class="btn btn-block btn-lg btn-danger" data-go>Delete account</button>
      <button class="btn btn-block btn-lg btn-ghost" data-close>Keep my account</button></div>`);
    const go = K.$('[data-go]', m.el), err = K.$('.error', m.el);
    const run = async (forfeit) => {
      go.disabled = true; go.innerHTML = '<span class="spin"></span>Deleting…'; err.textContent = '';
      try {
        await K.api('/me/delete', { forfeit: !!forfeit });
        try { localStorage.removeItem('flytte_onboarded'); localStorage.setItem(KEY + '_out', '1'); } catch {}
        try { await fetch(K.url('/api/auth/logout'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: APP }) }); } catch {}
        K.session.clear();
        m.close(); K.toast('Your account has been deleted.'); setTimeout(() => location.reload(), 900);
      } catch (e) {
        go.disabled = false; go.textContent = 'Delete account';
        if (/Wallet has/.test(e.message) && !forfeit) { err.textContent = e.message; go.textContent = 'Delete anyway'; go.onclick = () => run(true); return; }
        err.textContent = e.message;
      }
    };
    go.onclick = () => run(false);
  }

  // ---------- appearance: Light, Dark or Automatic (follows the phone) ----------
  // The choice is applied by a tiny script in each page's <head>, before the first frame.
  K.themePref = () => { try { return localStorage.getItem('flytte_theme') || 'light'; } catch { return 'light'; } };
  K.dark = () => document.documentElement.classList.contains('theme-dark');
  // Flytte's own map look (tools/map-style.js): calm greys, soft teal water and parks; map data from OpenFreeMap.
  K.mapStyle = (dark) => `/map/flytte-${dark ? 'dark' : 'light'}.json?v=4`;   // in the store apps this is their own copy
  const mqDark = matchMedia('(prefers-color-scheme: dark)');
  K.applyTheme = function () {
    const p = K.themePref(), dark = p === 'dark' || (p === 'auto' && mqDark.matches), was = K.dark();
    document.documentElement.classList.toggle('theme-dark', dark);
    const meta = document.querySelector('meta[name=theme-color]'); if (meta && APP !== 'admin') meta.content = dark ? '#000000' : '#FFFFFF';
    if (was !== dark) (K._maps || []).forEach((g) => { try { g.setStyle(K.mapStyle(dark)); } catch {} });
    if (typeof syncStrip === 'function') syncStrip();
  };
  K.setTheme = (p) => { try { localStorage.setItem('flytte_theme', p); } catch {} K.applyTheme(); };
  (mqDark.addEventListener ? mqDark.addEventListener('change', K.applyTheme) : mqDark.addListener(K.applyTheme));
  const webgl = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
  // Crisp vector streets (OpenFreeMap, free, no API key). Falls back to plain
  // OpenStreetMap tiles on old phones without WebGL.
  // The street-map library is bigger than the rest of Flytte together, so it is fetched and run
  // only once the launch screen has gone. Resolves to false if it can't be loaded.
  let mapLib = null;
  K.loadMapLib = () => mapLib || (mapLib = (async () => {
    if (window.L && L.maplibreGL) return true;
    const add = (tag, attrs) => new Promise((ok, no) => { const e = Object.assign(document.createElement(tag), attrs); e.onload = ok; e.onerror = no; document.head.appendChild(e); });
    const src = (document.querySelector('link[rel="flytte-map"]') || {}).href || '/js/maplibre.js';
    await K.opened;   // the rider's own data and the first screen come first
    const css = add('link', { rel: 'stylesheet', href: '/vendor/maplibre/maplibre-gl.css' });
    for (const href of [src, '/vendor/maplibre/maplibre-gl.mjs']) document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'modulepreload', href }));
    await Promise.all([css, import(src)]);
    await add('script', { src: '/vendor/maplibre-leaflet/leaflet-maplibre-gl.js' });
    return !!L.maplibreGL;
  })().catch(() => { mapLib = null; return false; }));
  // id: the box's id, or the box itself (a page still closing can have one with the same id).
  K.map = function (id, center = K.KAMPALA, zoom = 16) {
    const m = L.map(id, { zoomControl: false, attributionControl: true, zoomSnap: 0.25 }).setView([center.lat, center.lng], zoom);
    const osm = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
    let gone = false; m.on('unload', () => { gone = true; m._animatingZoom = false; });   // a zoom still running must not finish on a closed map
    const streets = () => {
      try {
        const gl = L.maplibreGL({
          style: K.mapStyle(K.dark()),
          attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © OpenStreetMap',
        });
        // The library finishes a resize or zoom a moment later and crashes if the map was closed meanwhile
        // (a quick look at “exact spot”, say). A closed map is skipped here.
        const ifOpen = (f) => function (...x) { if (this._map && this._glMap) f.apply(this, x); };
        gl._zoomEnd = ifOpen(gl._zoomEnd);
        // This one also gives the map its first size, before _glMap exists: only a closed map is skipped, or the map stays blank.
        const size = gl._resizeContainer; gl._resizeContainer = function () { if (this._map) size.call(this); };
        const settle = gl._transitionEnd;
        gl._transitionEnd = function (e) {
          L.Util.requestAnimFrame(function () {
            if (!this._map || !this._glMap) return;
            const later = L.Util.requestAnimFrame;
            L.Util.requestAnimFrame = (f, ctx) => f.call(ctx);   // the wait is already over
            try { settle.call(this, e); } finally { L.Util.requestAnimFrame = later; }
          }, this);
        };
        gl.addTo(m);
        const glMap = gl.getMaplibreMap && gl.getMaplibreMap();
        if (glMap) { (K._maps = K._maps || []).push(glMap); const c = glMap.getCanvas(); c.style.opacity = 0; c.style.transition = 'opacity .35s ease'; const show = () => { c.style.opacity = 1; }; glMap.once('load', show); setTimeout(show, 2500); }
        // The plain map is only for when ours can't start. Once it has, a piece lost to a weak signal just comes later.
        let styled = false, up = false; if (glMap) glMap.once('style.load', () => { styled = true; }).on('sourcedata', (e) => { if (e.sourceId === 'openmaptiles' && e.sourceDataType === 'metadata') up = true; });
        if (glMap) glMap.on('error', (e) => { if ((!styled || (!up && e.sourceId === 'openmaptiles')) && !m._fellBack && /style|Failed to fetch|Load failed/i.test(String(e && e.error && e.error.message))) { m._fellBack = true; m.removeLayer(gl); osm(); } });
      } catch { osm(); }
    };
    if (!webgl) osm();
    else if (L.maplibreGL) streets();
    else K.loadMapLib().then((ok) => { if (!gone) (ok ? streets : osm)(); });
    m.attributionControl.setPrefix(false);
    // Keep the map filling its box when the screen rotates or the window resizes.
    const box = typeof id === 'string' ? document.getElementById(id) : id;
    const fill = () => { if (!gone) m.invalidateSize({ pan: false }); };
    if (window.ResizeObserver && box) { const ro = new ResizeObserver(fill); ro.observe(box); m.on('unload', () => ro.disconnect()); }
    setTimeout(fill, 300);
    // A name tag that would run off the right edge goes to the other side of its pin.
    const tags = () => { if (gone) return; const r = m.getContainer().getBoundingClientRect(); m.getContainer().querySelectorAll('.map-label').forEach((el) => { el.classList.remove('flip'); const b = el.getBoundingClientRect(); if (b.right > r.right - 6 && b.left - b.width - 28 > r.left) el.classList.add('flip'); }); };
    m.on('moveend', tags).on('resize', tags); m.on('layeradd', (e) => { if (e.layer.options && e.layer.options.icon) requestAnimationFrame(tags); });
    return m;
  };
  K.divIcon = (html, size = [20, 20], anchor) => L.divIcon({ className: '', html, iconSize: size, iconAnchor: anchor || [size[0] / 2, size[1] / 2] });
  K.icon = (html) => K.divIcon(`<div style="font-size:22px">${html}</div>`, [30, 30]);
  K.label = (html, dir = 'left') => L.divIcon({ className: '', html: `<div class="map-label">${html}</div>`, iconSize: null, iconAnchor: dir === 'left' ? [-14, 18] : [-14, 18] });
  K.vehicleEmoji = (v) => (v === 'car' ? '🚗' : '🏍️');

  // Road route from a to b, through any stops in `via` (in order).
  K.route = async function (a, b, via = []) {
    try {
      const pts = [a, ...via, b].map((p) => `${p.lng},${p.lat}`).join(';');
      const url = `https://router.project-osrm.org/route/v1/driving/${pts}?overview=full&geometries=geojson`;
      const r = await fetch(url);
      const j = await r.json();
      const rt = j.routes && j.routes[0];
      if (!rt) throw new Error('no route');
      // OSRM assumes empty roads (freeMin). The server adds Kampala traffic for prices;
      // `min` is a rough traffic-adjusted figure for ETAs shown on the map.
      return { km: rt.distance / 1000, freeMin: rt.duration / 60, min: (rt.duration / 60) * 1.8, coords: rt.geometry.coordinates.map(([x, y]) => [y, x]) };
    } catch {
      return { km: null, freeMin: null, min: null, coords: [a, ...via, b].map((p) => [p.lat, p.lng]) };
    }
  };

  // Draws a route the premium way: a thick line that "draws itself" from start to end.
  K.drawRoute = function (map, coords, { animate = true, color } = {}) {
    const c = color || (K.dark() ? '#F2B544' : '#073B42');   // Deep Teal by day, Saffron Gold on the dark map
    const casing = L.polyline(coords, { color: K.dark() ? '#000' : '#FFF', weight: 9, opacity: .9 }).addTo(map);
    const line = L.polyline(animate ? [coords[0]] : coords, { color: c, weight: 5 }).addTo(map);
    if (animate && coords.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      let i = 1; const step = Math.max(1, Math.ceil(coords.length / 40));
      const tick = () => { i = Math.min(coords.length, i + step); line.setLatLngs(coords.slice(0, i)); if (i < coords.length) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    } else line.setLatLngs(coords);
    return { remove: () => { map.removeLayer(casing); map.removeLayer(line); }, bounds: () => casing.getBounds() };
  };

  // Place search runs on our server (src/places.js): Kampala landmarks, places riders use, then
  // OpenStreetMap. Returns the places; `.partial` is true when the map search didn't answer.
  K.search = async function (q, near) {
    const c = near || K.KAMPALA;
    const out = await K.api(`/places/search?${new URLSearchParams({ q, lat: c.lat.toFixed(4), lng: c.lng.toFixed(4) })}`, null, 'GET', { timeout: 8000 });
    return Object.assign(out.results || [], { partial: !!out.partial });
  };

  K.reverse = async function (lat, lng) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=18&lat=${lat}&lon=${lng}`, { headers: { 'Accept-Language': 'en' } });
      const j = await r.json();
      const a = j.address || {};
      return [a.amenity || a.building || a.shop || a.road, a.suburb || a.neighbourhood || a.city_district || a.city].filter(Boolean).join(', ') || 'Pinned location';
    } catch { return 'Pinned location'; }
  };

  // Live connection for trip updates. If it drops while the phone is online, say so
  // after a short grace period (so brief blips stay invisible) and clear it on reconnect.
  K.socket = (token) => {
    if (typeof io !== 'function') { // opened offline before the live-connection library was saved: reload when back online
      addEventListener('online', () => location.reload(), { once: true });
      return { on() {}, emit(ev, data, cb) { if (typeof cb === 'function') cb({ ok: false, error: 'You’re offline.' }); }, connected: false };
    }
    const sock = K.BASE ? io(K.BASE, { auth: { token }, transports: ['websocket', 'polling'] }) : io({ auth: { token }, transports: ['websocket', 'polling'] });
    let t;
    sock.on('disconnect', () => { clearTimeout(t); t = setTimeout(() => { if (!sock.connected && navigator.onLine !== false) K.netBanner(true, 'Reconnecting to Flytte…'); }, 4000); });
    sock.on('connect', () => { clearTimeout(t); if (navigator.onLine !== false) K.netBanner(false); });
    return sock;
  };

  // "6:40 pm": how people in Kampala say the time.
  K.clock = (d) => d.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/^0/, '');

  K.share = async function (url, text) {
    if (navigator.share) { try { await navigator.share({ title: 'Flytte trip', text, url }); return; } catch {} }
    try { await navigator.clipboard.writeText(url); K.toast('Trip link copied'); }
    catch { prompt('Copy this link', url); }
  };

  // Slide-to-confirm control (driver actions). Calls onDone when slid to the end.
  K.slider = function (el, { label, cls = '', onDone }) {
    el.className = 'slider ' + cls;
    el.innerHTML = `<div class="label">${K.esc(label)}</div><div class="knob" role="button" tabindex="0" aria-label="${K.esc(label)}">${K.ic('arrowR')}</div>`;
    const knob = el.querySelector('.knob');
    let startX = 0, x = 0, dragging = false, done = false;
    const max = () => el.clientWidth - knob.offsetWidth - 10;
    const set = (v) => { x = Math.max(0, Math.min(max(), v)); knob.style.transform = `translateX(${x}px)`; el.querySelector('.label').style.opacity = 1 - x / max(); };
    const finish = () => { if (done) return; done = true; set(max()); K.hapticNotify('SUCCESS'); onDone && onDone(); };
    knob.addEventListener('pointerdown', (e) => { dragging = true; startX = e.clientX - x; try { knob.setPointerCapture(e.pointerId); } catch {} knob.style.transition = 'none'; });
    knob.addEventListener('pointermove', (e) => { if (dragging) set(e.clientX - startX); });
    knob.addEventListener('pointerup', () => {
      dragging = false; knob.style.transition = 'transform .2s';
      if (x > max() * 0.82) finish(); else set(0);
    });
    // A call, Control Center or a notification can take the finger away mid-swipe: snap back, never half-done.
    const cancel = () => { if (!dragging || done) return; dragging = false; knob.style.transition = 'transform .2s'; set(0); };
    knob.addEventListener('pointercancel', cancel);
    knob.addEventListener('lostpointercapture', cancel);
    document.addEventListener('visibilitychange', cancel);
    knob.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); finish(); } });
    // simple tap also works for accessibility / desktop users
    knob.addEventListener('dblclick', finish);
    el.reset = () => { done = false; set(0); };
    return el;
  };

  // The sheet glides to its new height when its content changes (a stop added, a new step), instead of
  // jumping. Dragging moves the sheet with transform, so it never fights this.
  K.smoothSheet = function (el) {
    if (!window.ResizeObserver || !el.animate || el._smooth) return;
    el._smooth = true;
    let last = 0, anim = null;
    new ResizeObserver(() => {
      if (anim) return;                       // our own animation is resizing it
      const h = el.offsetHeight;
      if (last && h && Math.abs(h - last) > 24 && !K.reduced() && !document.hidden) {
        const from = last;
        el.style.overflow = 'hidden';
        anim = el.animate([{ height: from + 'px' }, { height: h + 'px' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
        anim.onfinish = anim.oncancel = () => { anim = null; el.style.overflow = ''; last = el.offsetHeight; };
      }
      last = h;
    }).observe(el);
  };

  // Something failed: say what happened and always offer a way forward (try again, plus an alternative).
  K.failed = function (el, message, retry, alt) {
    el.innerHTML = `<div class="err-state" role="alert"><span class="err-ic">${K.ic('refresh')}</span><p>${K.esc(message)}</p>
      <div class="row">${retry ? '<button class="btn btn-primary fill" data-retry>Try again</button>' : ''}${alt ? `<button class="btn fill" data-alt-act>${K.esc(alt[0])}</button>` : ''}</div></div>`;
    const r = el.querySelector('[data-retry]'); if (r) r.onclick = retry;
    const a = el.querySelector("[data-alt-act]"); if (a) a.onclick = alt[1];
  };

  // Light taps on the actions that matter, app-wide: requesting, confirming, choosing, switching, rating.
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('.btn-primary, .btn-danger, .opt, .svc-t, .q-chip, [role=switch], [role=radio], .stars button');
    if (t && !t.disabled) K.haptic();
  }, true);

  // Bottom sheet you can drag down to reveal the map (and back up), with snap.
  // Bottom sheet with iOS-style physics: drag from anywhere on it, flick to snap, rubber-band at the ends.
  // Snap points are offsets (px pushed down). sheet.snapPoints = () => ({ full: 0, mid: n, peek: n }) can be set per screen.
  K.draggableSheet = function (sheet) {
    if (sheet._drag) return;
    sheet._drag = true;
    let off = 0, snap = 'full', anim = false;
    const tabsPad = () => parseFloat(sheet.style.paddingBottom) || 0;
    const defaults = () => ({ full: 0, peek: Math.max(0, sheet.offsetHeight - 132 - tabsPad()) });
    const points = () => { const p = (sheet.snapPoints && sheet.snapPoints()) || defaults(); for (const k in p) p[k] = innerWidth >= 760 ? 0 : Math.max(0, Math.round(p[k])); return p; };
    const maxOff = () => Math.max(...Object.values(points()));
    const paint = (v, animate) => {
      off = v;
      sheet.style.transition = animate ? 'transform .55s var(--spring, cubic-bezier(.32,.72,0,1))' : 'none';
      sheet.style.transform = Math.abs(off) > 0.5 ? `translate3d(0,${off}px,0)` : '';
      sheet.classList.toggle('collapsed', snap === 'peek' && off > 0);
      sheet.classList.toggle('lifted', off > 1);
      if (off > 1 && sheet.scrollTop) sheet.scrollTop = 0;
      if (sheet.onSheetMove) sheet.onSheetMove(off, points());
    };
    const go = (name, animate = true) => {
      const p = points(); if (!(name in p)) name = 'full';
      const changed = name !== snap; snap = name;
      paint(p[name], animate);
      if (changed && sheet.onSnap) sheet.onSnap(name);
    };
    sheet.snapTo = go;
    sheet.snap = () => snap;
    sheet.resnap = () => go(snap, false);
    sheet.collapse = () => go('peek');
    sheet.expand = () => go('full');

    const nearest = (v, vel) => {
      const p = points(), list = Object.entries(p).sort((x, y) => x[1] - y[1]);
      // A quick flick moves one stop in that direction; otherwise land on the closest stop to where it would coast.
      if (Math.abs(vel) > 0.35) {
        if (vel > 0) return (list.find((e) => e[1] > v + 2) || list[list.length - 1])[0];
        return ([...list].reverse().find((e) => e[1] < v - 2) || list[0])[0];
      }
      const proj = v + vel * 160;
      return list.reduce((best, e) => (Math.abs(e[1] - proj) < Math.abs(best[1] - proj) ? e : best))[0];
    };
    const rubber = (v) => {
      const max = maxOff();
      if (v < 0) return -Math.min(28, Math.pow(-v, 0.7));
      if (v > max) return max + Math.pow(v - max, 0.7);
      return v;
    };

    // ---- touch (phones) ----
    let t0 = null;
    sheet.addEventListener('touchstart', (e) => {
      if (innerWidth >= 760 || e.touches.length > 1) { t0 = null; return; }
      const t = e.touches[0];
      t0 = { x: t.clientX, y: t.clientY, off, mode: null, grab: !!(e.target.closest && e.target.closest('.grabber')), samples: [[performance.now(), t.clientY]] };
      if (anim) paint(off, false);
    }, { passive: true });
    sheet.addEventListener('touchmove', (e) => {
      if (!t0) return;
      const t = e.touches[0], dx = t.clientX - t0.x, dy = t.clientY - t0.y;
      if (!t0.mode) {
        if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
        if (Math.abs(dx) > Math.abs(dy)) t0.mode = 'none';                       // sideways: let carousels scroll
        else if (off > 1 || (sheet.scrollTop <= 0 && dy > 0)) { t0.mode = 'sheet'; t0.y = t.clientY; t0.off = off; }
        else t0.mode = 'none';                                                 // scrolling the open sheet's content
      }
      if (t0.mode !== 'sheet') return;
      if (e.cancelable) e.preventDefault();
      t0.samples.push([performance.now(), t.clientY]); if (t0.samples.length > 6) t0.samples.shift();
      paint(rubber(t0.off + (t.clientY - t0.y)), false);
    }, { passive: false });
    const touchEnd = () => {
      if (!t0) return;
      const s = t0.samples, mode = t0.mode, grab = t0.grab; t0 = null;
      const was = snap;
      if (!mode && grab) { go(snap === 'full' ? (sheet.restSnap || 'peek') : 'full'); K.haptic(); return; } // tap the handle to cycle stops
      if (mode !== 'sheet') return;
      const a = s[0], b = s[s.length - 1], dt = Math.max(1, b[0] - a[0]);
      const vel = performance.now() - b[0] > 90 ? 0 : (b[1] - a[1]) / dt;
      go(nearest(Math.max(0, Math.min(maxOff(), off)), vel));
      if (snap !== was) K.haptic();
    };
    sheet.addEventListener('touchend', touchEnd);
    sheet.addEventListener('touchcancel', touchEnd);

    // ---- mouse (desktop testing): drag by the handle ----
    let m0 = null;
    sheet.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || innerWidth >= 760) return;
      if (e.clientY - sheet.getBoundingClientRect().top > 34) return;
      m0 = { y: e.clientY, off, moved: false, samples: [[performance.now(), e.clientY]] };
      sheet.setPointerCapture(e.pointerId);
    });
    sheet.addEventListener('pointermove', (e) => {
      if (!m0) return;
      if (Math.abs(e.clientY - m0.y) > 4) m0.moved = true;
      m0.samples.push([performance.now(), e.clientY]); if (m0.samples.length > 6) m0.samples.shift();
      paint(rubber(m0.off + e.clientY - m0.y), false);
    });
    const mouseEnd = () => {
      if (!m0) return;
      const { moved, samples: s } = m0; m0 = null;
      if (!moved) { go(snap === 'full' ? (sheet.restSnap || 'peek') : 'full'); return; }
      const a = s[0], b = s[s.length - 1];
      go(nearest(Math.max(0, Math.min(maxOff(), off)), (b[1] - a[1]) / Math.max(1, b[0] - a[0])));
    };
    sheet.addEventListener('pointerup', mouseEnd);
    sheet.addEventListener('pointercancel', mouseEnd);
    sheet.addEventListener('transitionstart', () => { anim = true; });
    sheet.addEventListener('transitionend', () => { anim = false; });
    // Size changes (content loading in) keep the sheet at the same stop; new screens reset to the screen's resting stop.
    if (window.ResizeObserver) new ResizeObserver(() => go(snap, false)).observe(sheet);
    // The grabber is a real control for VoiceOver and keyboards: it cycles between the stops.
    const grabA11y = () => { const g = sheet.querySelector('.grabber'); if (g && !g.hasAttribute('role')) { g.setAttribute('role', 'button'); g.tabIndex = 0; g.setAttribute('aria-label', 'Resize sheet'); } };
    sheet.addEventListener('keydown', (e) => { if (e.target.classList && e.target.classList.contains('grabber') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(snap === 'full' ? (sheet.restSnap || 'peek') : 'full'); } });
    grabA11y();
    new MutationObserver(() => { grabA11y(); if (sheet._keep) return; go(sheet.restSnap || 'full', true); }).observe(sheet, { childList: true });
  };

  // Space the floating glass tab bar takes at the bottom (content scrolls under it).
  K.tabSpace = () => { const t = document.getElementById('tabs'); if (!t || t.classList.contains('hidden')) return 0; return Math.max(0, innerHeight - t.getBoundingClientRect().top) + 8; };
  K.underTabs = (sheet, on) => {
    // Wrap the sheet once in a "dock" that can end above the floating tab pill.
    let dock = sheet.parentElement;
    if (!dock.classList.contains('sheet-dock')) { dock = document.createElement('div'); dock.className = 'sheet-dock'; sheet.before(dock); dock.appendChild(sheet); }
    sheet.style.bottom = '';
    const floating = on && innerWidth < 760;
    dock.classList.toggle('floating', floating);
    if (floating) { dock.style.setProperty('--dock-b', Math.max(0, K.tabSpace() + 2) + 'px'); sheet.style.paddingBottom = '16px'; }
    else sheet.style.paddingBottom = on ? K.tabSpace() + 'px' : '';
  };
  addEventListener('resize', () => { const s = document.getElementById('sheet'); const d = s && s.parentElement; if (d && d.classList.contains('floating')) d.style.setProperty('--dock-b', Math.max(0, K.tabSpace() + 2) + 'px'); });

  // Skeleton placeholders (soft shimmering shapes) instead of "Loading…" text.
  // After a few seconds it says why the wait is long (CSS shows it, so it needs no timer).
  K.skeleton = (kind, n) => skeleton(kind, n) + '<p class="sk-slow">Still loading. Your connection seems slow.</p>';
  const skeleton = (kind = 'list', n = 4) => {
    const line = (w, h = 12, mt = 8) => `<i class="sk" style="width:${w};height:${h}px;margin-top:${mt}px"></i>`;
    const card = () => `<div class="sk-card"><i class="sk sk-ic"></i><span class="grow">${line('62%', 13, 0)}${line('38%', 10)}</span><i class="sk" style="width:64px;height:14px"></i></div>`;
    if (kind === 'title-list') return `${line('46%', 30, 6)}${line('58%', 34, 16)}${Array.from({ length: n }, card).join('')}`;
    if (kind === 'earnings') return `${line('44%', 30, 6)}${line('52%', 34, 16)}${line('60%', 34, 18)}<div class="sk-chart">${[40, 65, 30, 80, 55, 20, 90].map((h) => `<i class="sk" style="height:${h}%"></i>`).join('')}</div>${Array.from({ length: 3 }, () => line('100%', 14, 18)).join('')}`;
    return Array.from({ length: n }, card).join('');
  };

  // A small drawing of a trip's route (pickup → stops → destination) for lists, without loading a map.
  // Points are fitted into the box; each leg bends a little so it reads as a road, not a ruler line.
  // ---------- trip map snapshots (Activity) ----------
  // A real picture of each past trip: the Flytte map with the route drawn on it. One hidden map
  // draws them one after another; each picture is kept on the phone, so a trip is only drawn once.
  // Phones without WebGL (or if anything fails) keep the simple line sketch from K.routeThumb.
  K.tripSnap = (() => {
    const SIZE = 168, STORE = 'flytte_trip_snaps', KEEP = 24;
    const mem = new Map(), waiting = new Map(), queue = [];
    let map = null, host = null, working = false, idleTimer = null, broken = false;
    const keyOf = (t) => `${t.id}:${K.dark() ? 'd' : 'l'}:2`;
    const saved = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
    function save(k, url) {
      try {
        const all = saved(); all[k] = url;
        const keys = Object.keys(all); while (keys.length > KEEP) delete all[keys.shift()];
        localStorage.setItem(STORE, JSON.stringify(all));
      } catch { try { localStorage.removeItem(STORE); } catch {} }
    }
    function ensureMap() {
      if (map) return map;
      host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = `position:fixed;left:-9999px;top:0;width:${SIZE}px;height:${SIZE}px;pointer-events:none;visibility:hidden`;
      document.body.appendChild(host);
      map = new window.maplibregl.Map({ container: host, style: K.mapStyle(K.dark()), center: [K.KAMPALA.lng, K.KAMPALA.lat], zoom: 13, interactive: false, attributionControl: false,
        fadeDuration: 0, pixelRatio: Math.min(2, window.devicePixelRatio || 1), preserveDrawingBuffer: true, canvasContextAttributes: { preserveDrawingBuffer: true } });
      map._dark = K.dark();
      return map;
    }
    function closeMap() { try { map && map.remove(); } catch {} try { host && host.remove(); } catch {} map = host = null; }
    const idle = (m, ms) => new Promise((res) => { let done = false; const fin = () => { if (!done) { done = true; res(); } }; m.once('idle', fin); setTimeout(fin, ms); });
    async function draw(t) {
      const m = ensureMap();
      if (m._dark !== K.dark()) { m.setStyle(K.mapStyle(K.dark())); m._dark = K.dark(); }
      if (!m.isStyleLoaded()) await idle(m, 8000);
      const pts = [t.pickup, ...(t.stops || []), t.drop];
      let coords = pts.map((p) => [p.lat, p.lng]);
      try { const r = await K.route(t.pickup, t.drop, t.stops || []); if (r && r.coords && r.coords.length > 1) coords = r.coords; } catch {}
      const lats = coords.map((c) => c[0]), lngs = coords.map((c) => c[1]);
      m.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 30, animate: false, maxZoom: 15.5 });
      await idle(m, 7000);
      const src = m.getCanvas(), k = src.width / SIZE;
      const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
      const g = c.getContext('2d');
      g.drawImage(src, 0, 0);
      const xy = coords.map(([la, ln]) => { const p = m.project([ln, la]); return [p.x * k, p.y * k]; });
      const path = () => { g.beginPath(); xy.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); };
      const dark = K.dark();
      g.lineJoin = g.lineCap = 'round';
      path(); g.strokeStyle = dark ? '#0A1416' : '#FFFFFF'; g.lineWidth = 7 * k; g.stroke();
      path(); g.strokeStyle = dark ? '#F2B544' : '#073B42'; g.lineWidth = 3.6 * k; g.stroke();
      const dot = ([x, y], fill, ring) => { g.beginPath(); g.arc(x, y, 5.2 * k, 0, 6.3); g.fillStyle = ring; g.fill(); g.beginPath(); g.arc(x, y, 3.2 * k, 0, 6.3); g.fillStyle = fill; g.fill(); };
      dot(xy[0], '#F2B544', '#073B42');
      dot(xy[xy.length - 1], '#FFFFFF', '#0A7539');
      const url = c.toDataURL('image/jpeg', 0.72);
      if (url.length < 2000) throw new Error('blank');   // nothing was drawn (lost context)
      return url;
    }
    async function work() {
      if (working) return; working = true; clearTimeout(idleTimer);
      if (!(await K.loadMapLib())) broken = true;
      while (queue.length && !broken) {
        const t = queue.shift(), k = keyOf(t);
        try { const url = await draw(t); mem.set(k, url); save(k, url); (waiting.get(k) || []).forEach((w) => w.res(url)); }
        catch (e) { broken = true; (waiting.get(k) || []).forEach((w) => w.rej(e)); }
        waiting.delete(k);
      }
      if (broken) { queue.splice(0).forEach((t) => { const k = keyOf(t); (waiting.get(k) || []).forEach((w) => w.rej(new Error('no map'))); waiting.delete(k); }); }
      working = false;
      idleTimer = setTimeout(() => { if (!working) closeMap(); }, 4000);   // free the map's memory when done
    }
    // Resolves to a picture (data URL) of this trip's route on the map.
    return function (t) {
      const k = keyOf(t);
      if (mem.has(k)) return Promise.resolve(mem.get(k));
      const s = saved()[k]; if (s) { mem.set(k, s); return Promise.resolve(s); }
      if (broken || !webgl || !t.pickup || !t.drop) return Promise.reject(new Error('no map'));
      return new Promise((res, rej) => {
        if (waiting.has(k)) waiting.get(k).push({ res, rej });
        else { waiting.set(k, [{ res, rej }]); queue.push(t); work(); }
      });
    };
  })();

  K.routeThumb = function (pts, { w = 64, h = 64, pad = 12 } = {}) {
    const P = pts.filter((p) => p && Number.isFinite(+p.lat) && Number.isFinite(+p.lng));
    if (P.length < 2) return `<svg class="rthumb" viewBox="0 0 ${w} ${h}" aria-hidden="true"></svg>`;
    const lats = P.map((p) => +p.lat), lngs = P.map((p) => +p.lng);
    const minX = Math.min(...lngs), maxX = Math.max(...lngs), minY = Math.min(...lats), maxY = Math.max(...lats);
    const span = Math.max(maxX - minX, maxY - minY, 0.002), sc = (Math.min(w, h) - pad * 2) / span;
    const ox = (w - (maxX - minX) * sc) / 2, oy = (h - (maxY - minY) * sc) / 2;
    const xy = P.map((p) => [ox + (+p.lng - minX) * sc, h - (oy + (+p.lat - minY) * sc)]);
    let d = `M${xy[0][0].toFixed(1)},${xy[0][1].toFixed(1)}`;
    for (let i = 1; i < xy.length; i++) {
      const [x0, y0] = xy[i - 1], [x1, y1] = xy[i], mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      const bend = i % 2 ? 0.22 : -0.22;
      d += ` Q${(mx - (y1 - y0) * bend).toFixed(1)},${(my + (x1 - x0) * bend).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
    }
    const [sx, sy] = xy[0], [ex, ey] = xy[xy.length - 1];
    const mids = xy.slice(1, -1).map(([x, y]) => `<circle class="rt-stop" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"/>`).join('');
    return `<svg class="rthumb" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path class="rt-grid" d="M0 ${h * .3}H${w}M0 ${h * .7}H${w}M${w * .35} 0V${h}M${w * .72} 0V${h}"/>
      <path class="rt-line-bg" d="${d}"/><path class="rt-line" d="${d}"/>${mids}<circle class="rt-a" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.6"/><rect class="rt-b" x="${(ex - 3.4).toFixed(1)}" y="${(ey - 3.4).toFixed(1)}" width="6.8" height="6.8" rx="1.4"/></svg>`;
  };

  K.SERVICE_LABEL = { boda: 'Boda', car: 'Car', comfort: 'Comfort', parcel: 'Parcel', errand: 'Errand', airport: 'Airport' };
  K.PAY_LABEL = { cash: 'Cash', wallet: 'Flytte Wallet', momo: 'Mobile Money', card: 'Card' };
  K.PAY_ICON = { cash: 'cash', wallet: 'wallet', momo: 'momo', card: 'card' };

  window.K = K;
})();
