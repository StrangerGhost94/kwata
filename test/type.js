// Text sizes: every size in the apps comes from one short scale, so pages and pop-ups match.
const fs = require('fs'), path = require('path');
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const css = fs.readFileSync(path.join(__dirname, '..', 'public/css/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// Large single figures and pictures (30 and up), and the marks on tabs and map pins (under 11), stand outside the scale.
const odd = [...css.matchAll(/([^{}]*)\{[^{}]*?font-size:\s*([\d.]+)(rem|px)/g)].filter((m) => { const px = m[3] === 'rem' ? m[2] * 16 : +m[2]; return px >= 11 && px < 29.5; }).map((m) => `${m[1].trim().slice(-50)} ${m[2]}${m[3]}`);
ok(!odd.length, `all text uses the scale${odd.length ? ': not ' + odd.slice(0, 8).join('; ') : ''}`);
const used = [...new Set([...css.matchAll(/var\(--fs-(\w+)\)/g)].map((m) => m[1]))], known = [...css.matchAll(/--fs-(\w+):/g)].map((m) => m[1]);
ok(used.every((u) => known.includes(u)), 'every size named exists');
ok(!/font-size:\s*(1[0-5](\.\d+)?px|\.\d+rem)/.test((css.match(/(?:^|\})\s*input[^{]*\{[^}]*\}/g) || []).join('')), 'typing boxes are 16 or more, so an iPhone doesn’t zoom in');
process.exit(failed ? 1 : 0);
