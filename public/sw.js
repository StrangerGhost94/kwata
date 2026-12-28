// Flytte service worker: opens instantly from the home screen, stays current, and
// shows a friendly screen when there's no connection. Bump VERSION on each release.
//
// How it stays fast AND fresh:
// - The app's own pages (the home-screen icon, /rider, /driver) open from the phone at once. The newest
//   page is fetched behind them, together with its scripts and styles, and is what opens next time.
//   Pulling to refresh, or a reload by the app, goes to the network first. "/" typed in a browser too:
//   it is the front page for visitors.
// - Each page links its scripts/styles with ?v=<deploy id>. Those exact files never change,
//   so they're served straight from the phone ("cache first") with no network wait.
//   A page is only saved once every file it links is saved, so old and new never mix.
// - Pictures, fonts and the map library come from the phone and are not fetched again until VERSION
//   changes: re-fetching them on every opening used up data and slowed everything else down.
// - Payments and live data are never cached.
const VERSION = 'flytte-v136';
const ASSETS = 'flytte-assets';        // versioned js/css; kept across releases, trimmed below
const SHELL = [
  '/offline.html', '/vendor/socket.io/socket.io.min.js', '/fonts/inter-latin-wght-normal.woff2', '/fonts/plus-jakarta-sans-latin-wght-normal.woff2',
  '/vendor/leaflet/leaflet.js', '/vendor/leaflet/leaflet.css',
  '/vendor/maplibre/maplibre-gl.mjs', '/vendor/maplibre/maplibre-gl-worker.mjs', '/vendor/maplibre/maplibre-gl.css', '/vendor/maplibre-leaflet/leaflet-maplibre-gl.js',
  '/icons/flytte-icon-192.png?v=6', '/icons/flytte-driver-192.png?v=6', '/icons/flytte-badge-96.png', '/img/vehicles/boda.svg', '/img/vehicles/car.svg', '/img/vehicles/comfort.svg', '/img/vehicles/parcel.svg', '/img/vehicles/errand.svg', '/img/vehicles/airport.svg', '/manifest.json', '/manifest-driver.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

// Saves a page together with the scripts and styles it links.
async function savePage(path, res) {
  if (!res.ok || res.redirected || res.headers.get('X-Flytte-Page') === 'home') return;   // "/" saved on the phone is always the rider app
  const html = await res.clone().text(), assets = await caches.open(ASSETS);
  const links = [...html.matchAll(/(?:src|href)="(\/(?:js|css)\/[^"]+\?v=[^"]+)"/g)].map((m) => m[1]).filter((u) => !u.includes('/i18n.js'));
  await Promise.all(links.map(async (u) => {
    if (await assets.match(u)) return;
    const r = await fetch(u);
    if (!r.ok) throw new Error(u);
    await assets.put(u, r);
  }));
  await (await caches.open(VERSION)).put(path, res);
}

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Pages saved by the last release: bring the newest ones over, so the next opening is instant too.
    const pages = new Set();
    for (const k of await caches.keys()) {
      if (k === VERSION || k === ASSETS) continue;
      for (const r of await (await caches.open(k)).keys()) { const p = new URL(r.url).pathname; if (['/', '/rider', '/driver'].includes(p)) pages.add(p); }
      await caches.delete(k);
    }
    // Keep only the newest ~40 versioned files (two or three releases' worth).
    const c = await caches.open(ASSETS), keys = await c.keys();
    for (const r of keys.slice(0, Math.max(0, keys.length - 40))) await c.delete(r);
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    await self.clients.claim();
    await Promise.all([...pages].map((p) => fetch(p === '/' ? '/?source=pwa' : p, { cache: 'no-cache' }).then((res) => savePage(p, res)).catch(() => {})));
  })());
});

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), ms));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;            // maps, payments: straight to network
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return; // live data is never cached
  // The staff console lives on its own address (admin.flytte.co); /admin here only forwards there.
  // Never saved or answered from the phone, so the old address always forwards, even offline.
  if (url.pathname === '/admin' || url.pathname === '/admin.html') return;

  // Versioned app code and map styles (?v=): the file for that version never changes → phone first.
  if (/^\/(js|css|map)\//.test(url.pathname) && url.searchParams.has('v')) {
    e.respondWith(caches.open(ASSETS).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }

  // Unversioned app code and manifests: network, falling back to any saved copy.
  if (url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/') || url.pathname.endsWith('.json')) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).catch(() => caches.match(req, { ignoreSearch: true })));
    return;
  }

  if (req.mode === 'navigate') {
    const page = url.pathname;
    const net = (async () => (e.preloadResponse && await e.preloadResponse) || fetch(req))();
    if (['/', '/rider', '/driver'].includes(page)) e.waitUntil(net.then((res) => savePage(page, res.clone())).catch(() => {}));
    const reload = req.cache === 'reload' || req.cache === 'no-cache';
    const instant = !reload && (page === '/rider' || page === '/driver' || (page === '/' && url.searchParams.has('source')));
    e.respondWith((async () => {
      const saved = await caches.match(page);
      if (saved && instant) return saved;
      // Otherwise fresh from the network, but never kept waiting on a bad connection.
      try { return await (saved ? Promise.race([net, timeout(2000)]) : net); }
      catch { return saved || (await caches.match('/offline.html')); }
    })());
    return;
  }

  // Pictures, fonts, icons, map library: from the phone.
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok && res.status === 200) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
    return res;
  })));
});

// ---------- Ride alerts (Web Push) ----------
// A new request rings on a locked phone; tapping it opens Flytte Driver on the request.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Flytte', body: e.data ? e.data.text() : '' }; }
  const offer = d.type === 'offer', rider = d.app === 'rider';
  const icon = rider ? '/icons/flytte-icon-192.png?v=6' : '/icons/flytte-driver-192.png?v=6';
  e.waitUntil(self.registration.showNotification(d.title || (rider ? 'Flytte' : 'Flytte Driver'), {
    body: d.body || '',
    tag: d.tag || 'flytte',
    renotify: true,
    requireInteraction: offer || d.type === 'call' || (rider && d.type === 'arrived'),
    icon, badge: '/icons/flytte-badge-96.png',   // Android draws the badge in one colour: just the F, not the tile
    vibrate: offer || d.type === 'call' ? [400, 150, 400, 150, 400] : rider && (d.type === 'arrived' || d.type === 'near') ? [300, 120, 300] : [200],
    data: { url: rider ? '/' : '/driver', tripId: d.tripId || null, open: d.type === 'chat' ? 'chat' : null },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {}, url = data.url || '/driver';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const want = url === '/' ? (p) => !p.startsWith('/driver') && !p.startsWith('/admin') : (p) => p.startsWith('/driver');
    const open = all.find((c) => want(new URL(c.url).pathname));
    if (open) { await open.focus(); if (data.open) open.postMessage({ open: data.open, tripId: data.tripId }); return; }
    await self.clients.openWindow(data.open ? `${url}?open=${data.open}` : url);
  })());
});
