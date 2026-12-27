// Every phrase riders and drivers can see has a Luganda and a Kiswahili version. Run: node test/words.js
// It reads the English straight out of the app's code, so a new screen that nobody translated fails here.
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, '..', 'public', 'js') + path.sep;
let bad = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) bad++; };

const src = fs.readFileSync(DIR + 'i18n.js', 'utf8');
const load = (lang) => {
  const w = {};
  new Function('localStorage', 'window', 'document', src.replace('const ATTRS =', 'window.TR = tr; return; const ATTRS ='))({ getItem: () => lang }, w, { documentElement: {} });
  return w.TR;
};
const lg = load('lg'), sw = load('sw');

// Names, places, code words and the text of messages sent to someone else: these stay as they are.
const KEEP = new Set(`Mobile Money|MTN MoMo|WhatsApp|Telegram|Flytte|Flytte Pass|Flytte Parcel|Flytte Driver|Flytte Driver 1.0|Flytte Operations|Staff sign in|iPhone|English|Luganda|Oluganda|Kiswahili|Swahili|Boda boda|Comfort SUV
Uganda|Kenya|Tanzania|Rwanda|Entebbe|Acacia Mall|Kisementi, Kololo|Garden City Mall|Yusuf Lule Road|Kampala Old Taxi Park|Central Division|Makerere University|Makerere|Mulago National Referral Hospital|Mulago|Village Mall Bugolobi|Bugolobi|Ntinda Trading Centre|Ntinda|Kampala Serena Hotel|Kintu Road, Nakasero
Bajaj Boxer|Honda|Yamaha|Toyota Premio|Toyota Wish|Toyota Noah|Subaru Forester|OpenFreeMap
My Flytte errand is|My Flytte parcel is|your location and|I need help. Follow my Flytte trip:|I need help. Follow my Flytte trip live|round go|start again straight away|keep coming|texted automatically|one tap on WhatsApp|bad image|t say: assume it|ride requests|trip alerts|Promo
Bearer|Content-Type|Accept-Language|X-Session-Token|DOMContentLoaded|Escape|Tab|Enter|Notification|700 1em "Plus Jakarta Sans"`.split(/[|\n]/));
const CODE = /^[a-z]+[A-Z]\w*$|^[A-Z][a-z]+[A-Z]\w*$|^OTPCredential$|&&|\|\||\(|^(page|btn|acct-photo) /;
const missing = new Set(); let seen = 0;
for (const f of ['common', 'rider', 'driver', 'talk', 'apply']) {
  const s = fs.readFileSync(`${DIR}${f}.js`, 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const add = (raw) => {
    const t = raw.replace(/\s+/g, ' ').trim();
    if (t.length < 3 || t.length > 300 || !/[A-Z][a-z’]|[a-z]{3} [a-z]/.test(t) || /[{}=<>;]|\$\{|^[a-z-]+$|px|var\(|^\W/.test(t)) return;
    if (KEEP.has(t) || (CODE.test(t) && !/^[A-Z].* .*\(.+\)/.test(t))) return;
    seen++; if (!lg(t) || !sw(t)) missing.add(`${f}.js: ${t}`);
  };
  for (const re of [/>([^<>`]+)</g, /'((?:[^'\\\n]|\\.)*)'/g, /(?:placeholder|aria-label|title)="([^"]+)"/g, /`([^`$<>\n]+)`/g]) for (const m of s.matchAll(re)) add(m[1]);
}
ok(seen > 1500, `${seen} pieces of text were read from the app`);
ok(!missing.size, `every one has a Luganda and a Kiswahili version${missing.size ? `; missing ${missing.size}:\n      ${[...missing].join('\n      ')}` : ''}`);

// Sentences with a name or an amount in the middle keep it, whichever language.
for (const [t, keep] of [['Pay UGX 5,000', 'UGX 5,000'], ['Finding your driver…'], ['The minimum is UGX 1,000.', 'UGX 1,000'], ['No prompt yet? Dial *165# and check your pending approvals.', '*165#'], ['Call ended, 0:32', '0:32'], ['Moses didn’t come', 'Moses'],
  ['The free waiting time is over. If the rider doesn’t come, you get UGX 1,000 when their wallet covers it.', 'UGX 1,000'], ['The safety team will check this driver. If it isn’t the right driver or vehicle, don’t get on. You can cancel this ride at no cost.']]) {
  const a = lg(t), b = sw(t);
  ok(a && b && a !== b && ![a, b].some((x) => /[$@]\d|undefined/.test(x)) && (!keep || (a.includes(keep) && b.includes(keep))), `“${t.slice(0, 60)}”`);
}
ok(lg('Hello Moses. See you.') === null, 'a person’s own message is left alone');
ok(!/\(\?<[=!]/.test(src), 'nothing in the file stops it loading on older iPhones');
console.log(bad ? `\n${bad} failed` : '\nAll passed'); process.exit(bad ? 1 : 0);
