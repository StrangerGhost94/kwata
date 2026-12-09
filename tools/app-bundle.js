// The store apps carry their own copy of the app's pages instead of loading flytte.co: this builds that
// copy. The page talks to the server (`site`) only for data, through K.url() in public/js/common.js.
// Used by apps/scripts/prepare-www.js (the copy inside each store build) and by src/appupdate.js (the
// live update the apps download, so web changes still reach installed apps without a store release).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const NM = path.join(ROOT, 'node_modules');
const APPS = { rider: 'rider.html', driver: 'driver.html' };
// Scripts only the website uses (admin, the deletion page) stay out of the apps.
const SKIP_JS = new Set(['admin.js', 'delete-account.js']);

function walk(dir, base = dir, filter = () => true, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, base, filter, out);
    else if (filter(p)) out.push([path.relative(base, p).split(path.sep).join('/'), p]);
  }
  return out;
}

// { files: Map<relative path, Buffer>, version } for one app.
function build(app, site) {
  if (!APPS[app]) throw new Error('unknown app ' + app);
  site = String(site || 'https://flytte.co').trim().replace(/\/+$/, '') || 'https://flytte.co';
  const files = new Map();
  const add = (rel, file) => files.set(rel, fs.readFileSync(file));
  for (const d of ['css', 'icons', 'img', 'map']) walk(path.join(PUB, d)).forEach(([rel, p]) => add(`${d}/${rel}`, p));
  walk(path.join(PUB, 'js'), path.join(PUB, 'js'), (p) => !SKIP_JS.has(path.basename(p))).forEach(([rel, p]) => add(`js/${rel}`, p));
  // Libraries the website serves from node_modules (server.js), trimmed to the files the pages load.
  for (const f of ['leaflet.js', 'leaflet.css']) add(`vendor/leaflet/${f}`, path.join(NM, 'leaflet', 'dist', f));
  walk(path.join(NM, 'leaflet', 'dist', 'images')).forEach(([rel, p]) => add(`vendor/leaflet/images/${rel}`, p));
  for (const f of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css']) add(`vendor/maplibre/${f}`, path.join(NM, 'maplibre-gl', 'dist', f));
  add('vendor/maplibre-leaflet/leaflet-maplibre-gl.js', path.join(NM, '@maplibre', 'maplibre-gl-leaflet', 'leaflet-maplibre-gl.js'));
  add('vendor/socket.io/socket.io.min.js', path.join(NM, 'socket.io', 'client-dist', 'socket.io.min.js'));
  for (const pkg of ['inter', 'plus-jakarta-sans']) walk(path.join(NM, '@fontsource-variable', pkg, 'files'), undefined, (p) => p.endsWith('.woff2')).forEach(([rel, p]) => add(`fonts/${rel}`, p));

  // The version is a hash of everything but the page itself, plus the page before it's stamped.
  let html = fs.readFileSync(path.join(PUB, APPS[app]), 'utf8')
    .replace(/<link rel="manifest"[^>]*>\s*/g, '')
    .replace('/socket.io/socket.io.js', '/vendor/socket.io/socket.io.min.js');
  const h = crypto.createHash('sha256');
  for (const k of [...files.keys()].sort()) { h.update(k); h.update(files.get(k)); }
  h.update(html); h.update(site);
  const version = h.digest('hex').slice(0, 12);
  html = html.replace(/<head>/i, `<head>\n<meta name="flytte-site" content="${site}">\n<meta name="flytte-bundle" content="${version}">`);
  files.set('index.html', Buffer.from(html));
  return { files, version };
}

module.exports = { build, APPS };
