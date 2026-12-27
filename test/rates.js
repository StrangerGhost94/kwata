// The boda rate went from 570 to 670 a km. The live database keeps its own copy of the prices, so this checks the
// one-time update: it moves a saved 570, leaves every other price alone, and never overrides a rate the team set.
const fs = require('fs'), os = require('os'), path = require('path');
let failed = 0; const ok = (c, m) => { console.log(c ? '✓' : '✗', m); if (!c) failed++; };
(async () => {
  process.env.DATABASE_URL = ''; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-rates-')), home = process.cwd(); process.chdir(dir);
  const db = require('../src/db'); await db.connect();
  const fresh = () => { delete require.cache[require.resolve('../src/pricing')]; return require('../src/pricing'); };
  const save = async (k, v) => db.query('INSERT INTO settings(key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, JSON.stringify(v)]);
  const base = fresh().DEFAULT_SERVICES, old = (boda, car = {}) => { const s = JSON.parse(JSON.stringify(base)); Object.assign(s.boda, { perKm: 570 }, boda); Object.assign(s.car, car); return s; };
  const load = async (services, version) => { await save('services', services); await save('pricingVersion', version); return (await fresh().getSettings()).services; };

  let s = await load(old({ enabled: false }, { perKm: 1700 }), 2);
  ok(s.boda.perKm === 670 && s.boda.base === 700 && s.boda.perMin === 26 && s.boda.minFare === 2000, 'a saved boda rate of 570 becomes 670, and nothing else about boda changes');
  ok(s.car.perKm === 1700 && s.boda.enabled === false, 'a car rate and an on/off switch set in Admin stay as they were');
  const row = async (k) => JSON.parse((await db.one('SELECT value FROM settings WHERE key = $1', [k])).value);
  ok((await row('services')).boda.perKm === 670 && (await row('pricingVersion')) === 3, 'it is saved, so it happens once');
  await fresh().updateSettings({ services: { boda: { ...s.boda, perKm: 570 } } });
  ok((await fresh().getSettings()).services.boda.perKm === 570, 'the team can still set 570 again in Admin, and it stays');
  s = await load(old({ perKm: 620 }), 2); ok(s.boda.perKm === 620, 'a boda rate the team chose themselves is not touched');
  s = await load(old({ perKm: 400 }, { perKm: 900 }), 1); ok(s.boda.perKm === 670 && s.car.perKm === 1650, 'very old prices still move to today’s rates');
  await db.query('DELETE FROM settings'); s = (await fresh().getSettings()).services; ok(s.boda.perKm === 670, 'a new database starts at 670');
  const { calcFare } = fresh();
  ok(calcFare(s.boda, 2.62, 4, 1) === 2600 && calcFare(s.boda, 7.01, 8, 1) === 5600 && calcFare(s.boda, 8.11, 9, 1) === 6400, 'the three trips compared cost about 2,600, 5,600 and 6,400');
  process.chdir(home); fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
