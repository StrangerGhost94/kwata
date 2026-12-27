// Makes our scripts, styles and libraries as small as they can be before they are sent to a phone.
// Each file is stripped of comments and spaces (esbuild; names are kept, so error reports stay readable)
// and squeezed once with the strongest Brotli setting, about a quarter smaller than squeezing on the fly.
// The result is kept in memory. Until a file is ready, or if anything fails, the ordinary file is sent.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { promisify } = require('util');
const br = promisify(zlib.brotliCompress), gz = promisify(zlib.gzip);
const PUB = path.join(__dirname, '..', 'public'), NM = path.join(__dirname, '..', 'node_modules');
const VENDOR = {
  '/vendor/leaflet/': path.join(NM, 'leaflet', 'dist'),
  '/vendor/maplibre/': path.join(NM, 'maplibre-gl', 'dist'),
  '/vendor/maplibre-leaflet/': path.join(NM, '@maplibre', 'maplibre-gl-leaflet'),
  '/vendor/socket.io/': path.join(NM, 'socket.io', 'client-dist'),
};
const FILE = /^[\w.-]+\.(js|mjs|css)$/;
let esbuild = null; try { esbuild = require('esbuild'); } catch { /* sent with its comments, still compressed */ }

// The file behind a web address, and whether it is ours (and so worth stripping).
function find(url) {
  for (const d of ['/js/', '/css/']) if (url.startsWith(d) && FILE.test(url.slice(d.length))) return { file: path.join(PUB, url), own: true };
  for (const [d, dir] of Object.entries(VENDOR)) if (url.startsWith(d) && FILE.test(url.slice(d.length))) return { file: path.join(dir, url.slice(d.length)), own: false };
  return null;
}

const ready = new Map();       // address -> { mtime, br, gz }
let line = Promise.resolve();  // one file at a time, so live requests keep the processor
function prepare(url, file, own, mtime) {
  const had = ready.get(url);
  if (had && had.mtime === mtime) return;
  ready.set(url, { mtime });   // being made
  line = line.then(async () => {
    let body = await fs.promises.readFile(file);
    if (own && esbuild) body = Buffer.from((await esbuild.transform(body.toString('utf8'), { loader: url.endsWith('.css') ? 'css' : 'js', minifyWhitespace: true, minifySyntax: true, charset: 'utf8', target: 'es2022' })).code);
    const [b, g] = await Promise.all([br(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } }), gz(body, { level: 9 })]);
    ready.set(url, { mtime, br: b, gz: g });
  }).catch((e) => console.error('assets: ' + url, e.message));
}

// build: this deploy's ?v= stamp. Only stamped addresses of our own files are answered here; others must
// be re-checked by the phone every time, which express.static does.
const serve = (build) => (req, res, next) => {
  if (req.method !== 'GET') return next();
  const f = find(req.path);
  if (!f || (f.own && req.query.v !== build)) return next();
  let st; try { st = fs.statSync(f.file); } catch { return next(); }
  if (!st.size) return next();
  const got = ready.get(req.path), enc = req.acceptsEncodings('br') || req.acceptsEncodings('gzip');   // asked one by one: phones list gzip first
  if (!got || got.mtime !== st.mtimeMs || !got.br || !['br', 'gzip'].includes(enc)) { prepare(req.path, f.file, f.own, st.mtimeMs); return next(); }
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Content-Encoding', enc === 'br' ? 'br' : 'gzip');
  res.setHeader('Content-Type', f.file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
  res.setHeader('Cache-Control', f.own ? 'public, max-age=31536000, immutable' : 'public, max-age=604800');
  res.end(enc === 'br' ? got.br : got.gz);
};

// Made ready as the server starts, in the order an opening app needs them.
const FIRST = ['/css/app.css', '/css/dark.css', '/vendor/leaflet/leaflet.css', '/js/common.js', '/js/rider.js', '/vendor/leaflet/leaflet.js', '/vendor/socket.io/socket.io.min.js', '/js/native.js', '/js/talk.js', '/js/driver.js', '/js/apply.js', '/js/nav.js', '/js/maplibre.js',
  '/vendor/maplibre/maplibre-gl.css', '/vendor/maplibre-leaflet/leaflet-maplibre-gl.js', '/vendor/maplibre/maplibre-gl.mjs', '/vendor/maplibre/maplibre-gl-worker.mjs', '/js/i18n.js'];
function warm() {
  for (const url of FIRST) { const f = find(url); try { prepare(url, f.file, f.own, fs.statSync(f.file).mtimeMs); } catch { /* sent the ordinary way */ } }
  return line;
}

module.exports = { serve, warm, find };
