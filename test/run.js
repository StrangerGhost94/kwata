// Runs the whole test suite: `npm test`. Every test file gets a server of its own, on its own port and an
// empty folder, and a few run side by side. Nothing needs to be running first, your local ./data is never
// touched, and one file's leftovers can't affect another.
//   npm test                 everything
//   npm test -- split pass   only files whose name matches
//   JOBS=1 npm test          one at a time
//   npm run test:ui          the browser checks
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '..');
const BROWSER = ['a11y', 'opening', 'calls', 'forms', 'native', 'ui', 'android', 'screens', 'catchup', 'driverprofile', 'rideraccount', 'activity', 'earnings', 'gpspickup', 'cashpay', 'payfirst', 'apply', 'innerpages', 'popups', 'walk', 'superui'];   // npm run test:ui (needs Chrome)
// Slowest first, so the lanes finish at about the same time.
const FIRST = ['reliability', 'nightshare', 'review', 'drivers', 'flows', 'walletlock', 'security', 'school', 'e2e'];
const ui = process.argv.includes('--ui'), only = process.argv.slice(2).filter((x) => x !== '--ui');
const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.js') && !f.startsWith('_') && f !== 'run.js').map((f) => f.slice(0, -3))
  .filter((f) => BROWSER.includes(f) === ui && (!only.length || only.some((x) => f.includes(x))))
  .sort((a, b) => ((FIRST.indexOf(a) + 99) % 99) - ((FIRST.indexOf(b) + 99) % 99) || a.localeCompare(b));
const PORT = ui ? 3340 : 3300;   // so both can run at the same time
const JOBS = Math.min(files.length, Number(process.env.JOBS) || Math.max(1, Math.min(4, os.cpus().length)));
const run = (args, opts) => spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });

let template = null;   // an empty, already set up database, copied for each file (much quicker than setting up 40)
async function server(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flytte-test-'));
  if (template) fs.cpSync(template, dir, { recursive: true });
  const p = run([path.join(ROOT, 'server.js')], { cwd: dir, env: { ...process.env, PORT: String(port), DATABASE_URL: '', NODE_ENV: '', SCHEDULE_LEAD_MIN: '30' } });
  let log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { log += c; });
  for (let i = 0; i < 160 && !/running on/.test(log); i++) { if (p.exitCode != null) break; await new Promise((r) => setTimeout(r, 250)); }
  if (!/running on/.test(log)) throw new Error('test server did not start:\n' + log);
  return { base: `http://localhost:${port}`, dir, log: () => log, stop: async (keep) => { const gone = new Promise((r) => p.on('exit', r)); p.kill(); await gone; if (!keep) fs.rmSync(dir, { recursive: true, force: true }); } };
}
const needsServer = (file) => /process\.env\.BASE/.test(fs.readFileSync(path.join(__dirname, file + '.js'), 'utf8'));   // the rest start their own
const one = (file, base) => new Promise((resolve) => {
  const p = run([path.join(__dirname, file + '.js')], { cwd: ROOT, env: { ...process.env, ...(base ? { BASE: base } : {}), SCHEDULE_LEAD_MIN: '30' } });
  let out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { out += c; });
  const t = setTimeout(() => { out += '\n(stopped: took over 3 minutes)'; p.kill('SIGKILL'); }, 180e3);
  p.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
});

(async () => {
  if (!files.length) { console.log('No test files match.'); process.exit(1); }
  const t0 = Date.now(), queue = [...files], bad = [];
  let checks = 0;
  if (files.filter(needsServer).length > 3) { const s = await server(PORT); await s.stop(true); template = s.dir; }
  await Promise.all(Array.from({ length: JOBS }, async (_, i) => {
    for (let f; (f = queue.shift());) {
      const s = needsServer(f) ? await server(PORT + i) : null, t1 = Date.now(), r = await one(f, s ? s.base : ''), n = (r.out.match(/✓/g) || []).length;
      checks += n;
      console.log(`${r.code === 0 ? '✓' : '✗'} ${f.padEnd(14)} ${String(n).padStart(3)} checks  ${((Date.now() - t1) / 1000).toFixed(1)}s`);
      if (r.code !== 0) { bad.push(f); console.log(r.out.split('\n').filter((l) => !l.startsWith('✓')).slice(-25).join('\n')); }
      if (s) await s.stop();
    }
  }));
  if (template) fs.rmSync(template, { recursive: true, force: true });
  console.log(bad.length ? `\nFAILED: ${bad.join(', ')}` : `\nAll ${files.length} test files passed (${checks} checks, ${Math.round((Date.now() - t0) / 1000)}s)`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
