// Writes each store app's own copy of the app's pages (apps/<app>/www) with tools/app-bundle.js.
// The apps open these files on the phone and talk to flytte.co (FLYTTE_URL) only for data.
// Run by `npm run sync`.
const fs = require('fs');
const path = require('path');
const { build } = require('../../tools/app-bundle');
const site = (process.env.FLYTTE_URL || 'https://flytte.co').replace(/\/+$/, '');
for (const app of ['rider', 'driver']) {
  const dir = path.join(__dirname, '..', app, 'www');
  fs.rmSync(dir, { recursive: true, force: true });
  const { files, version } = build(app, site);
  let bytes = 0;
  for (const [rel, buf] of files) {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, buf);
    bytes += buf.length;
  }
  console.log(`wrote ${path.relative(process.cwd(), dir)}: ${files.size} files, ${(bytes / 1048576).toFixed(1)} MB, version ${version} → ${site}`);
}
