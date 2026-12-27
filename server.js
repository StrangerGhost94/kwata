require('dotenv').config();
// Addresses pasted into Railway can carry stray spaces or a trailing slash; every link, share URL and
// app update is built from these, so clean them once before anything reads them.
for (const k of ['PUBLIC_URL', 'EMAIL_SITE_URL']) if (process.env[k]) process.env[k] = process.env[k].trim().replace(/\/+$/, '');
const monitor = require('./src/monitor');
monitor.init();   // crash reporting to Sentry when SENTRY_DSN is set
const http = require('http');
const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./src/db');
const rt = require('./src/realtime');
const auth = require('./src/auth');

const app = express();
app.set('trust proxy', 1);

// Moving to a new domain: set CANONICAL_HOST (e.g. flytte.co) and page visits on any other address
// are sent there. Only page loads are redirected (GET, not /api, /socket.io or /.well-known), so apps
// already open on the old address keep working until they reload.
const CANONICAL = (process.env.CANONICAL_HOST || '').trim().toLowerCase();
if (CANONICAL) app.use((req, res, next) => {
  const host = String(req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  if (!host || host === CANONICAL || host === 'localhost' || host.endsWith('.railway.internal')) return next();
  if (host === require('./src/adminhost').HOST) return next();   // the staff console has its own address
  if (req.method !== 'GET' || /^\/(api|socket\.io|\.well-known)\b/.test(req.path)) return next();
  res.redirect(301, `https://${CANONICAL}${req.originalUrl}`);
});
// Safety net: a stray failed promise is logged instead of stopping the server (and every live trip).
process.on('unhandledRejection', (e) => { console.error('Unhandled promise rejection:', e); monitor.captureServer(e instanceof Error ? e : new Error(String(e))); });
app.disable('x-powered-by');
// Always HTTPS on a live server: a plain http:// visit (Railway says so in X-Forwarded-Proto) is sent to https://.
if (process.env.DATABASE_URL || process.env.NODE_ENV === 'production') app.use((req, res, next) => {
  if (req.headers['x-forwarded-proto'] !== 'http' || req.path === '/health') return next();
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(400).json({ error: 'Use https://' });
  res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
});
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://tiles.openfreemap.org",
  "font-src 'self' data: https://tiles.openfreemap.org",
  "connect-src 'self' https://tiles.openfreemap.org https://router.project-osrm.org https://nominatim.openstreetmap.org",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://payments.relworx.com",
  "manifest-src 'self'",
].join('; ');
// Gzip text responses (scripts, styles, pages, JSON): about a quarter of the bytes on a phone's
// mobile data, so the launch screen settles much sooner. Images and fonts are already compressed.
app.use(require('compression')());
app.use(express.json({ limit: '3mb' })); // room for compressed document photos
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');                       // no one can frame the app (clickjacking)
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(self)');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  // Content-Security-Policy: pages may only load code and data from Flytte itself and the map,
  // route and address services they use, so injected script couldn't load or send anything
  // elsewhere. Inline scripts are still allowed (the pages use some).
  res.setHeader('Content-Security-Policy', CSP);
  next();
});

// The store apps run their own copy of the pages (tools/app-bundle.js) from the phone, at
// capacitor://localhost (iPhone) or https://localhost (Android), and call this server from there.
// Sign-in is a Bearer token, not a cookie, so allowing these origins exposes nothing extra.
const APP_ORIGINS = new Set(['capacitor://localhost', 'ionic://localhost', 'https://localhost', 'http://localhost']);
app.use(['/api', '/app-bundles'], (req, res, next) => {
  const o = req.headers.origin;
  if (o && APP_ORIGINS.has(o)) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') return res.status(204).end();
  }
  next();
});
// Live updates for the store apps: the current copy of each app's pages, as a zip (src/appupdate.js).
app.get('/app-bundles/:file', (req, res) => require('./src/appupdate').serve(req, res));

// The staff console on its own address when ADMIN_HOST is set (src/adminhost.js).
const adminhost = require('./src/adminhost');
app.use(adminhost.middleware((req, res, next) => adminPage(req, res, next)));
app.get('/health', (req, res) => res.json({ ok: true, db: db.kind }));
// Links to flytte.co open the installed store app (src/apps.js). Served as JSON, never redirected.
app.get('/.well-known/assetlinks.json', (req, res) => { res.set('Cache-Control', 'public, max-age=3600'); res.json(require('./src/apps').assetLinks()); });
app.get(['/.well-known/apple-app-site-association', '/apple-app-site-association'], (req, res) => {
  const f = require('./src/apps').appleAssociation();
  if (!f) return res.status(404).json({ error: 'Set APPLE_TEAM_ID to turn on iPhone app links.' });
  res.set('Cache-Control', 'public, max-age=3600'); res.type('application/json').send(JSON.stringify(f));
});
// API answers are personal: never stored by a browser or a proxy (Cloudflare) unless a route says so.
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
// Tidy what a phone (or a stranger) sends before any route reads it: a request without a body counts as an
// empty form, and the hidden "null" character, which the database can't store, is dropped.
const tidy = (v, depth = 0) => {
  if (typeof v === 'string') return v.includes('\u0000') ? v.replaceAll('\u0000', '') : v;
  if (!v || typeof v !== 'object') return v;
  if (depth > 12) return null;
  for (const k of Object.keys(v)) v[k] = tidy(v[k], depth + 1);
  return v;
};
app.use('/api', (req, res, next) => {
  if (/%00/.test(req.originalUrl)) return res.status(400).json({ error: 'That request could not be read.' });
  req.body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? tidy(req.body) : {};
  next();
});
app.use('/api', require('./src/routes'));
// Every deploy gets its own version stamp on our scripts and styles, so a phone can never
// mix a new file with an old cached one (that caused "snapTo is not a function").
const fs = require('fs');
const BUILD = (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 8) || Date.now().toString(36);
const pageCache = {};
const page = (f) => (req, res) => {
  let html = pageCache[f];
  if (!html) {
    html = fs.readFileSync(path.join(__dirname, 'public', f), 'utf8').replace(/((?:src|href)="\/(?:js\/[\w-]+\.js|css\/[\w-]+\.css))"/g, `$1?v=${BUILD}"`);
    if (process.env.NODE_ENV === 'production' || process.env.DATABASE_URL) pageCache[f] = html;
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(html);
};
// flytte.co/ is the front page for new visitors and the rider app for everyone already using it:
// signed-in riders (the flytte_app cookie, src/auth.js), the installed icon (?source=pwa), invite links (?ref=), payment returns, and
// Business/Shops links. Other tags (?fbclid=, ?utm_...) still get the front page. home.html repeats
// this check on the phone, for a copy that arrives another way. /home always shows the front page.
const riderPage = page('rider.html'), homePage = page('home.html');
const APP_LINKS = ['source', 'ref', 'open', 'payment', 'service', 'debug'];
app.get('/rider', riderPage);
app.get('/', (req, res) => {
  res.vary('Cookie');
  if (/(?:^|;\s*)flytte_app=1/.test(req.headers.cookie || '') || APP_LINKS.some((k) => k in req.query)) return riderPage(req, res);
  res.setHeader('X-Flytte-Page', 'home');   // the service worker doesn't save this one as the app
  homePage(req, res);
});
app.get(['/home', '/home.html'], (req, res) => { res.setHeader('X-Robots-Tag', 'noindex'); homePage(req, res); });
// For search engines: what may be listed, and the pages worth listing.
const siteUrl = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
app.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\n\nSitemap: ${siteUrl(req)}/sitemap.xml\n`));
app.get('/sitemap.xml', (req, res) => {
  const urls = ['/', '/about', '/driver', '/company', '/support', '/terms', '/privacy'].map((u) => `  <url><loc>${siteUrl(req)}${u}</loc></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
});
app.get('/driver', page('driver.html'));
// Test build: the installed app draws under the clock (like Uber and Apple Maps) instead of below
// a white strip. iOS reads the status-bar style only when the app is added to the Home Screen, so
// this lives on its own address with its own icon name; the live app is untouched until it's chosen.
const underClock = (f, manifest, title) => (req, res) => {
  const key = 'uc:' + f;
  let html = pageCache[key];
  if (!html) {
    html = fs.readFileSync(path.join(__dirname, 'public', f), 'utf8')
      .replace(/((?:src|href)="\/(?:js\/[\w-]+\.js|css\/[\w-]+\.css))"/g, `$1?v=${BUILD}"`)
      .replace('<html lang="en">', '<html lang="en" class="under-clock">')
      .replace(/(name="apple-mobile-web-app-status-bar-style" content=)"default"/, '$1"black-translucent"')
      .replace(/(name="apple-mobile-web-app-title" content=)"[^"]*"/, `$1"${title}"`)
      .replace(/href="\/manifest(-driver)?\.json"/, `href="${manifest}"`);
    if (process.env.NODE_ENV === 'production' || process.env.DATABASE_URL) pageCache[key] = html;
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(html);
};
const testManifest = (f, start, name) => (req, res) => {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', f), 'utf8'));
  Object.assign(m, { id: start, start_url: start, name, short_name: name });
  delete m.shortcuts;
  res.setHeader('Cache-Control', 'no-cache');
  res.type('application/manifest+json').send(JSON.stringify(m));
};
app.get('/beta', underClock('rider.html', '/manifest-beta.json', 'Flytte Test'));
app.get('/driver-beta', underClock('driver.html', '/manifest-driver-beta.json', 'Driver Test'));
app.get('/manifest-beta.json', testManifest('manifest.json', '/beta', 'Flytte Test'));
app.get('/manifest-driver-beta.json', testManifest('manifest-driver.json', '/driver-beta', 'Driver Test'));
app.get('/t/:token', page('track.html'));
app.get('/split/:token', page('split.html'));
app.get('/shop/:slug', page('shop.html'));
// Flytte for Business / Shops live in the rider app (Account); these addresses open them there.
app.get('/business', (req, res) => res.redirect('/?open=business' + (req.query.payment ? '&payment=' + encodeURIComponent(String(req.query.payment)) : '')));
app.get('/shops', (req, res) => res.redirect('/?open=shop'));
// The staff console: never cached by the browser or a proxy, never listed by search engines.
const adminHtml = page('admin.html');
function adminPage(req, res, next) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Referrer-Policy', 'no-referrer');
  // The console has no inline script, so none may run there: injected text can never become code.
  const csp = String(res.getHeader('Content-Security-Policy') || CSP);
  res.setHeader('Content-Security-Policy', csp.replace("script-src 'self' 'unsafe-inline'", "script-src 'self'"));
  adminHtml(req, res, next);
}
app.get(['/admin', '/admin.html'], adminPage);
app.get(['/about', '/about.html'], page('about.html'));
// Company information (legal name, registration, address, contacts) for business checks: src/company.js.
app.get(['/company', '/about-us', '/legal'], async (req, res, next) => {
  try {
    const phone = require('./src/routes').supportPhoneNow ? await require('./src/routes').supportPhoneNow() : '';
    const site = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(require('./src/company').html(phone, site));
  } catch (e) { next(e); }
});
// The service worker must never be cached by the browser, or updates get stuck.
app.get('/sw.js', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(__dirname, 'public', 'sw.js')); });
// Inter, served from here (not Google): the same font on Android as the app's design, at once and offline.
// Plus Jakarta Sans (bold) is the Flytte wordmark font, served the same way.
app.use('/fonts', express.static(path.join(__dirname, 'node_modules', '@fontsource-variable', 'inter', 'files'), { maxAge: '30d', immutable: true }));
app.use('/fonts', express.static(path.join(__dirname, 'node_modules', '@fontsource-variable', 'plus-jakarta-sans', 'files'), { maxAge: '30d', immutable: true }));
// Scripts, styles and libraries, made small once and sent from memory (src/assets.js).
const assets = require('./src/assets');
app.use(assets.serve(BUILD));
app.use('/vendor/socket.io', express.static(path.join(__dirname, 'node_modules', 'socket.io', 'client-dist'), { maxAge: '7d' }));
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist'), { maxAge: '7d' }));
app.use('/vendor/maplibre', express.static(path.join(__dirname, 'node_modules', 'maplibre-gl', 'dist'), { maxAge: '7d' }));
app.use('/vendor/maplibre-leaflet', express.static(path.join(__dirname, 'node_modules', '@maplibre', 'maplibre-gl-leaflet'), { maxAge: '7d' }));
// Our own code and styles. Files requested with this deploy's ?v= stamp never change, so
// phones may keep them for a year; anything else must be re-checked every time.
app.use(['/js', '/css'], (req, res, next) => { res.locals.versioned = req.query.v === BUILD; next(); });
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], setHeaders: (res, p) => {
  if (/\.(js|css)$/.test(p)) res.setHeader('Cache-Control', res.locals.versioned ? 'public, max-age=31536000, immutable' : 'no-cache');
  else if (/\/(img|icons|site)\//.test(p)) res.setHeader('Cache-Control', 'public, max-age=604800');
} }));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That request could not be read.' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
  if (err instanceof URIError) return res.status(400).json({ error: 'That request could not be read.' });   // a broken address, e.g. /api/track/%E0
  console.error(err);
  monitor.captureServer(err, req);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

const staff = require('./src/staff');
const DEFAULT_ADMIN_PHONE = '+256700000000';
const DEFAULT_ADMIN_PASSWORD = 'admin123';

async function seedAdmin() {
  const live = !!process.env.DATABASE_URL;
  const envPhone = process.env.ADMIN_PHONE && auth.normalizePhone(process.env.ADMIN_PHONE);
  const envPass = process.env.ADMIN_PASSWORD;

  if (envPhone && envPass) {
    // The admin in Railway's variables is the source of truth: create it, or
    // update its password if you change ADMIN_PASSWORD later.
    const hash = await bcrypt.hash(envPass, 10);
    const existing = await db.one('SELECT id FROM users WHERE phone = $1', [envPhone]);
    // This account is always a super admin (it can add the rest of the staff).
    if (existing) await db.query("UPDATE users SET role = 'admin', staff_role = 'super', password_hash = $1, blocked = FALSE, name = CASE WHEN name = 'Kwata Admin' THEN 'Flytte Admin' ELSE name END WHERE id = $2", [hash, existing.id]);
    else await db.query("INSERT INTO users(name, phone, password_hash, role, staff_role) VALUES ('Flytte Admin', $1, $2, 'admin', 'super')", [envPhone, hash]);
    // Lost the phone with the authenticator and the backup codes? Set ADMIN_RESET_2FA=1 in Railway,
    // let the server restart, sign in to set up a new authenticator, then remove the variable.
    if (process.env.ADMIN_RESET_2FA === '1') {
      await db.query("UPDATE users SET totp_on = FALSE, totp_secret = NULL, backup_codes = NULL WHERE phone = $1 AND role = 'admin'", [envPhone]);
      await db.query("UPDATE sessions SET revoked = TRUE WHERE user_id = (SELECT id FROM users WHERE phone = $1)", [envPhone]);
      console.warn('⚠️  ADMIN_RESET_2FA is set: the super admin sets up a new authenticator at next sign-in. Remove the variable afterwards.');
    }
    console.log(`Admin account ready for ${envPhone}`);
  } else if (live) {
    console.warn('⚠️  ADMIN_PHONE and ADMIN_PASSWORD are not set, so no admin account was created.');
  }

  // Remove the public test admin from any live database.
  if (live || envPhone) {
    const def = await db.one("SELECT id, password_hash FROM users WHERE phone = $1 AND role = 'admin'", [DEFAULT_ADMIN_PHONE]);
    if (def && def.id && (!envPhone || envPhone !== DEFAULT_ADMIN_PHONE) && await bcrypt.compare(DEFAULT_ADMIN_PASSWORD, def.password_hash)) {
      try { await db.query('DELETE FROM users WHERE id = $1', [def.id]); }
      catch { await db.query("UPDATE users SET blocked = TRUE, role = 'rider' WHERE id = $1", [def.id]); }
      console.log('Removed the default test admin account.');
    }
    return;
  }

  // Local development only: a known test admin so you can try the console.
  // Its authenticator uses a fixed, public test secret (src/staff.js DEV_TOTP_SECRET), so tests can sign in.
  const existing = await db.one('SELECT id FROM users WHERE phone = $1', [DEFAULT_ADMIN_PHONE]);
  if (!existing) {
    await db.query("INSERT INTO users(name, phone, password_hash, role, staff_role) VALUES ('Flytte Admin', $1, $2, 'admin', 'super')",
      [DEFAULT_ADMIN_PHONE, await bcrypt.hash(DEFAULT_ADMIN_PASSWORD, 10)]);
    console.log('Local test admin: 0700000000 / admin123, authenticator key ' + staff.DEV_TOTP_SECRET);
  }
  await db.query("UPDATE users SET staff_role = 'super', totp_on = TRUE, totp_secret = $1 WHERE phone = $2 AND role = 'admin' AND (totp_on = FALSE OR totp_secret IS NULL)",
    [staff.seal(staff.DEV_TOTP_SECRET), DEFAULT_ADMIN_PHONE]);
}

async function resumeDispatch() {
  // After a restart: retry waiting requests, expire stale ones.
  await db.query("UPDATE trips SET status = 'no_drivers' WHERE status = 'requested' AND COALESCE(search_started_at, created_at) < NOW() - INTERVAL '3 minutes'");
  const { rows } = await db.query("SELECT id FROM trips WHERE status = 'requested'");
  for (const r of rows) setTimeout(() => rt.dispatch(r.id).catch(console.error), 5000);
}

// Scheduled rides: start looking for a driver 10 minutes before pickup time.
async function activateScheduled() {
  const leadMin = Number(process.env.SCHEDULE_LEAD_MIN) || 10;
  const { rows } = await db.query(`SELECT id, rider_id, scheduled_for, plan_id,
      EXISTS (SELECT 1 FROM trips x WHERE x.rider_id = t.rider_id AND NOT x.merchant AND x.status IN ('requested','accepted','arrived','in_progress')) AS on_trip
    FROM trips t WHERE status = 'scheduled' AND scheduled_for <= $1`, [new Date(Date.now() + leadMin * 60e3)]);
  const started = new Set();   // riders whose ride began in this round
  for (const t of rows) {
    // A school run goes ahead even if the parent is on a ride of their own.
    const busy = !t.plan_id && (t.on_trip || started.has(t.rider_id));
    if (busy) {
      if (new Date(t.scheduled_for).getTime() < Date.now() - 15 * 60e3) {
        await db.query("UPDATE trips SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'Rider was on another trip' WHERE id = $1 AND status = 'scheduled'", [t.id]);
        rt.notify(t.rider_id, 'toast', { text: 'Your scheduled ride was cancelled because you were on another trip.' });
      }
      continue;
    }
    const ok = await db.one("UPDATE trips SET status = 'requested', created_at = NOW(), search_started_at = NOW() WHERE id = $1 AND status = 'scheduled' RETURNING id", [t.id]);
    if (!ok) continue;
    started.add(t.rider_id);
    rt.notify(t.rider_id, 'toast', { text: '🕐 Your scheduled ride: finding you a driver now' });
    await rt.broadcast(t.id);
    rt.dispatch(t.id).catch(console.error);
  }
}

(async () => {
  const kind = await db.connect();
  await seedAdmin();
  const server = http.createServer(app);
  rt.init(server);
  require('./src/receipts').start();   // trip receipts by email
  await rt.restoreDrivers();   // drivers who were online before the restart
  await resumeDispatch();
  require('./src/upkeep').start();   // searches, waiting riders, payment reminders
  setInterval(() => activateScheduled().catch(console.error), 30e3);
  const passNote = (uid, text) => { rt.notify(uid, 'toast', { text }); require('./src/drivers').push(uid, { type: 'pass', title: 'Flytte Pass', body: text }, { ttl: 86400, urgency: 'normal' }).catch(() => {}); };
  setInterval(() => require('./src/pass').renewDue(passNote).catch(console.error), 5 * 60e3);
  setTimeout(() => require('./src/pass').renewDue(passNote).catch(console.error), 8000);
  // Mobile Money (Relworx): confirm pending payments even when the app was closed.
  const routes = require('./src/routes');
  setInterval(() => require('./src/payments').checkPending(routes.paymentSettled).catch(console.error), Number(process.env.RELWORX_POLL_MS) || 20e3);
  // Driver cash outs sent by Relworx: settle the ones still sending.
  setInterval(() => require('./src/payouts').checkSending(routes.payoutSettled).catch(console.error), Number(process.env.RELWORX_POLL_MS) || 20e3);
  // Flytte's own withdrawals: send the ones whose hour is up, settle the ones on their way.
  setInterval(() => require('./src/companymoney').tick().catch(console.error), Number(process.env.RELWORX_POLL_MS) || 20e3);
  // School runs: book the next day and a half of rides.
  setInterval(() => require('./src/school').scheduleDue().catch(console.error), 10 * 60e3);
  setTimeout(() => require('./src/school').scheduleDue().catch(console.error), 6000);
  setTimeout(() => activateScheduled().catch(console.error), 5000);
  // Railway's front door keeps connections open and reuses them. Node closes idle ones after 5 seconds by
  // default, sometimes just as one is being reused, and that request fails on somebody's phone.
  server.keepAliveTimeout = 75e3; server.headersTimeout = 80e3;
  // A new version going live: finish what is being answered (a booking, a payment), then stop.
  let answering = 0;
  server.on('request', (req, res) => { if (req.url.startsWith('/socket.io')) return; answering++; res.on('close', () => { answering--; }); });
  process.once('SIGTERM', () => {
    // Requests already on their way still arrive for a moment, so keep answering until it goes quiet.
    const since = Date.now(); let quiet = since;
    const check = () => {
      const now = Date.now(); if (answering) quiet = now;
      if (now - quiet > 700 || now - since > 8000) { server.close(); process.exit(0); }
      setTimeout(check, 50);
    };
    check();
  });
  const port = process.env.PORT || 3000;
  server.listen(port, () => {
    console.log(`🚀 Flytte running on http://localhost:${port} (database: ${kind})`);
    if (process.env.DATABASE_URL || process.env.NODE_ENV === 'production' || process.env.WARM) assets.warm();
    // App Store / Google Play review accounts and their demo trips (only when REVIEW_CODE is set).
    require('./src/review').setup(rt, port).catch(console.error);
  });
})().catch((e) => { console.error(e); process.exit(1); });
