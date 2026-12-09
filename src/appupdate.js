// Live updates for the store apps. Each app carries its own copy of the pages (tools/app-bundle.js);
// when the website changes, the app downloads the new copy as a zip in the background and switches to
// it the next time it opens (public/js/native.js, with the @capgo/capacitor-updater plugin). Store
// releases are then only needed for native changes. Apple allows this as long as an update doesn't
// change what the app is for (App Store Review Guideline 2.5.2 / 4.7).
const { zipSync } = require('fflate');
const { build } = require('../tools/app-bundle');

const cache = new Map();   // app -> { version, zip }
const site = () => (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '') || 'https://flytte.co';
function current(app) {
  if (!cache.has(app)) {
    const { files, version } = build(app, site());
    const tree = {};
    for (const [rel, buf] of files) tree[rel] = [new Uint8Array(buf), { level: /\.(png|jpe?g|woff2)$/.test(rel) ? 0 : 6 }];
    cache.set(app, { version, zip: Buffer.from(zipSync(tree)) });
  }
  return cache.get(app);
}

// GET /api/app/web?app=rider: what the newest copy is and where to get it.
function info(app, base) {
  const c = current(app);
  return { version: c.version, url: `${base}/app-bundles/${app}-${c.version}.zip`, bytes: c.zip.length };
}

// GET /app-bundles/rider-<version>.zip
function serve(req, res) {
  const m = /^(rider|driver)-([0-9a-f]{12})\.zip$/.exec(req.params.file || '');
  if (!m) return res.status(404).end();
  const c = current(m[1]);
  if (c.version !== m[2]) return res.status(404).json({ error: 'That version is no longer available.' });
  res.set({ 'Content-Type': 'application/zip', 'Cache-Control': 'public, max-age=31536000, immutable' });
  res.send(c.zip);
}

module.exports = { info, serve, current };
