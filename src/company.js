// flytte.co/company: who is behind Flytte. A plain, public page with the company's legal details,
// for business checks (Dun & Bradstreet for a D-U-N-S number, Apple, Google, banks, partners).
// It is written out by the server (no scripts), so reviewers and crawlers see everything.
//
// Only what you set in Railway → Variables is shown; nothing is made up:
//   COMPANY_NAME        the registered legal name, exactly as on the certificate of incorporation
//   COMPANY_REG_NO      the registration number (URSB)
//   COMPANY_TIN         tax identification number (optional)
//   COMPANY_ADDRESS     the registered / physical address; use " | " between lines
//   COMPANY_FOUNDED     year or date of incorporation (optional)
//   COMPANY_DIRECTORS   names, comma-separated (optional)
//   COMPANY_EMAIL       default: SUPPORT_EMAIL, else support@flytte.co
//   COMPANY_PHONE       default: SUPPORT_PHONE
const env = (k) => String(process.env[k] || '').trim();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const F = ['M76.82 0V21.29C76.82 27.37 73.58 32.99 68.31 36.03L26.95 59.91C23.05 62.16 7.5 68.5 0 86.42V57.23C0 49.27 4.25 41.9 11.15 37.92L26.95 28.8Z',
  'M68.7 52.48V72.14C68.7 79.23 64.92 85.78 58.78 89.33L38.18 101.22C31.23 105.24 26.95 112.65 26.95 120.68V145.05H0V116.04C0 101.26 7.89 87.6 20.69 80.2L26.95 76.59Z'];

function details(supportPhone) {
  return {
    name: env('COMPANY_NAME'), regNo: env('COMPANY_REG_NO'), tin: env('COMPANY_TIN'),
    address: env('COMPANY_ADDRESS').split('|').map((x) => x.trim()).filter(Boolean),
    founded: env('COMPANY_FOUNDED'), directors: env('COMPANY_DIRECTORS').split(',').map((x) => x.trim()).filter(Boolean),
    email: env('COMPANY_EMAIL') || env('SUPPORT_EMAIL') || 'support@flytte.co',
    phone: env('COMPANY_PHONE') || supportPhone || '',
  };
}

const logo = (href) => `<a class="logo" href="${href}" aria-label="Flytte home"><svg viewBox="0 0 76.82 145.05" aria-hidden="true" fill="#F2B544"><path d="${F[0]}"/><path d="${F[1]}"/></svg>flytte</a>`;
// "+256761468833" reads better as "+256 761 468 833"; a name typed in capitals as "Ayebale Elijah". The legal name is never touched.
const showPhone = (p) => p.replace(/^\+256\s?(\d{3})\s?(\d{3})\s?(\d{3})$/, '+256 $1 $2 $3');
const showName = (n) => (n === n.toUpperCase() ? n.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (x) => x.toUpperCase()) : n);

function html(supportPhone, site) {
  const c = details(supportPhone), name = c.name || 'Flytte', host = site.replace(/^https?:\/\//, '');
  const row = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '');
  const tel = c.phone.replace(/[^+\d]/g, '');
  const ld = { '@context': 'https://schema.org', '@type': 'Organization', name: 'Flytte', ...(c.name ? { legalName: c.name } : {}), url: site,
    logo: `${site}/icons/flytte-icon-512.png`, email: c.email, ...(c.phone ? { telephone: c.phone } : {}),
    ...(c.address.length ? { address: { '@type': 'PostalAddress', streetAddress: c.address.join(', '), addressCountry: 'UG' } } : {}),
    ...(c.founded ? { foundingDate: c.founded } : {}), areaServed: 'Kampala, Uganda', sameAs: ['https://www.instagram.com/flytteug/'] };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#073B42">
<title>${esc(name)}: company information</title>
<meta name="description" content="${esc(name)} operates Flytte, the ride-hailing and delivery service in Kampala, Uganda. Company details and contacts.">
<link rel="canonical" href="${esc(site)}/company">
<meta property="og:title" content="The company behind Flytte">
<meta property="og:description" content="${esc(name)}, Kampala, Uganda. Company details and contacts.">
<meta property="og:url" content="${esc(site)}/company">
<meta property="og:image" content="${esc(site)}/site/share.jpg">
<link rel="icon" href="/icons/flytte-icon-192.png?v=5" type="image/png">
<link rel="preload" href="/fonts/plus-jakarta-sans-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<style>
/* Looks like the front page (public/home.html). */
@font-face { font-family: 'Plus Jakarta Sans'; font-display: swap; font-weight: 200 800; src: url(/fonts/plus-jakarta-sans-latin-wght-normal.woff2) format('woff2'); }
@font-face { font-family: Inter; font-display: swap; font-weight: 100 900; src: url(/fonts/inter-latin-wght-normal.woff2) format('woff2'); }
:root { --teal: #073B42; --gold: #F2B544; --ink: #0A2A2F; --ink-2: #48646A; --side: max(clamp(20px, 5vw, 56px), calc((100vw - 1200px) / 2)); --display: 'Plus Jakarta Sans', system-ui, sans-serif; }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: #fff; color: var(--ink); font: 17px/1.55 Inter, system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
img, svg { display: block; max-width: 100%; }
a { color: inherit; }
:focus-visible { outline: 3px solid var(--gold); outline-offset: 3px; border-radius: 6px; }
h1, h2, h3, p, ul, dl, dd { margin: 0; padding: 0; }
h1, h2, h3 { font-family: var(--display); font-weight: 800; letter-spacing: -.035em; line-height: 1.06; word-spacing: .07em; text-wrap: balance; }
h2 { font-size: clamp(1.8rem, 3.4vw, 2.5rem); }
p { text-wrap: pretty; }
ul { list-style: none; }
.skip { position: absolute; left: -999px; }
.skip:focus { left: 16px; top: 12px; z-index: 9; background: #fff; color: var(--teal); padding: 10px 14px; }
.logo { display: inline-flex; align-items: center; gap: 9px; font: 700 1.6rem/1 var(--display); letter-spacing: -.03em; color: #fff; text-decoration: none; margin-right: auto; }
.logo svg { width: 16px; height: 30px; }

.hero { position: relative; background: var(--teal); color: #fff; }
.top { position: relative; z-index: 2; display: flex; align-items: center; gap: 28px; padding: calc(18px + env(safe-area-inset-top)) var(--side) 0; }
.top nav { display: flex; gap: 28px; }
.top nav a { min-height: 44px; display: inline-flex; align-items: center; font-weight: 600; text-decoration: none; }
.top nav a:hover { text-decoration: underline; text-underline-offset: 5px; text-decoration-thickness: 2px; }
.intro { position: relative; z-index: 2; padding: clamp(36px, 5vw, 64px) var(--side) clamp(44px, 6vw, 80px); }
h1 { font-size: clamp(2.7rem, 5.6vw, 4.7rem); line-height: 1; letter-spacing: -.045em; max-width: 8em; }
.intro p { max-width: 31em; margin-top: 18px; font-size: 1.12rem; color: #DCEAEA; }
.intro .legal-name { color: var(--gold); font-weight: 700; }
.talk { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 26px; }
.btn { display: inline-flex; align-items: center; justify-content: center; min-height: 54px; padding: 0 24px; border-radius: 14px; font: 700 1.04rem/1 var(--display); letter-spacing: -.01em; text-decoration: none; background: var(--gold); color: var(--teal); }
.btn:hover { background: #FFC75E; }
.btn.line { background: none; color: #fff; box-shadow: inset 0 0 0 2px rgba(255,255,255,.42); }
.btn.line:hover { box-shadow: inset 0 0 0 2px #fff; }
.pic { display: none; }
@media (min-width: 900px) {
  .intro { width: 62%; }
  .pic { display: block; position: absolute; inset: 0 0 0 auto; width: 36%; }
  .pic img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 40%; }
  .pic::after { content: ''; position: absolute; inset: 0 0 auto; height: 150px; background: linear-gradient(rgba(4,34,39,.86), rgba(4,34,39,.6) 45%, transparent); }
}

/* The registered details, as on the certificate. */
.record { padding: clamp(48px, 6vw, 84px) var(--side); display: grid; gap: 24px; }
.record h2 + p { color: var(--ink-2); margin-top: 12px; max-width: 24em; }
.record dl > div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 16px; padding: 12px 0; border-top: 1px solid #D5E1E2; }
.record dl > div:first-child { border-top: 0; padding-top: 0; }
dt { color: var(--ink-2); }
dd { font-weight: 600; overflow-wrap: anywhere; }
dd a { text-underline-offset: 4px; text-decoration-color: var(--gold); text-decoration-thickness: 2px; }
@media (min-width: 620px) { .record dl > div { display: grid; grid-template-columns: 210px 1fr; gap: 20px; } }
@media (min-width: 900px) { .record { grid-template-columns: 1fr 1.9fr; gap: 48px; } }

.people { background: var(--gold); color: var(--teal); padding: clamp(44px, 5vw, 72px) var(--side); }
.people h2 { font-size: 1.3rem; letter-spacing: -.02em; }
.people ul { display: grid; gap: 14px; margin-top: 18px; }
.people li { font: 800 clamp(1.7rem, 2.5vw, 2.05rem)/1.1 var(--display); letter-spacing: -.035em; word-spacing: .07em; }
@media (min-width: 900px) { .people ul { grid-template-columns: repeat(auto-fit, minmax(240px, auto)); justify-content: space-between; gap: 32px; } }

.run { padding: clamp(48px, 6vw, 84px) var(--side); }
.run ul { display: grid; gap: 26px 56px; margin-top: 28px; }
.run h3 { font-size: 1.3rem; letter-spacing: -.025em; }
.run h3 a { text-underline-offset: 5px; text-decoration-color: var(--gold); text-decoration-thickness: 2px; }
.run li p { color: var(--ink-2); margin-top: 6px; max-width: 32em; }
@media (min-width: 700px) { .run ul { grid-template-columns: 1fr 1fr; } }

footer { background: var(--teal); color: #DCEAEA; padding: 48px var(--side) calc(26px + env(safe-area-inset-bottom)); }
.foot { display: grid; grid-template-columns: 1fr 1fr; gap: 26px 24px; }
.foot-brand { grid-column: 1 / -1; }
.foot-brand p { margin-top: 12px; max-width: 24em; }
.foot h2 { font: 700 1.02rem/1.3 var(--display); letter-spacing: -.01em; color: var(--gold); margin-bottom: 4px; }
footer a:not(.logo) { min-height: 40px; display: inline-flex; align-items: center; color: #fff; text-decoration: none; }
footer a:not(.logo):hover { text-decoration: underline; text-underline-offset: 5px; }
.legal { margin-top: 28px; padding-top: 18px; border-top: 1px solid rgba(255,255,255,.2); font-size: .92rem; }
@media (min-width: 760px) { .foot { grid-template-columns: 1.6fr 1fr 1fr .8fr auto; } .foot-brand { grid-column: auto; } }
@media (max-width: 619px) { .top nav { gap: 18px; } .top nav .wide { display: none; } .btn { flex: 1 1 100%; } }
</style>
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="hero">
  <header class="top">${logo('/')}<nav aria-label="Main"><a class="wide" href="/home#safety">Safety</a><a href="/home#drive">Drive</a><a class="wide" href="/home#business">Business</a><a href="/support">Support</a></nav></header>
  <section class="intro" aria-labelledby="title">
    <h1 id="title">The company behind Flytte</h1>
    <p class="legal-name">${esc(name)}${c.name ? ', trading as Flytte' : ''}</p>
    <p>We run rides and deliveries in Kampala, Uganda. Riders book bodas, cars, parcels, errands and airport trips. Independent drivers take them through the Flytte Driver app.</p>
    <div class="talk"><a class="btn" href="mailto:${esc(c.email)}">Email ${esc(c.email)}</a>${c.phone ? `<a class="btn line" href="tel:${esc(tel)}">Call ${esc(showPhone(c.phone))}</a>` : ''}</div>
  </section>
  <div class="pic"><img src="/site/driver.jpg" width="956" height="1700" alt=""></div>
</div>

<main id="main">
  <section class="record">
    <div><h2>Company details</h2><p>Our registered details, for banks, partners and anyone checking who we are.</p></div>
    <dl>
${row('Legal name', c.name && esc(c.name))}
${row('Trading name', 'Flytte')}
${row('Registration number', c.regNo && esc(c.regNo))}
${row('Tax identification number', c.tin && esc(c.tin))}
${row('Incorporated', c.founded && esc(c.founded))}
${row('Country', 'Uganda')}
${row('Registered address', c.address.map(esc).join('<br>'))}
${row('Business', 'Ride-hailing, delivery and related mobile payment services (passenger transport technology)')}
${row('Email', `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`)}
${row('Phone', c.phone && `<a href="tel:${esc(tel)}">${esc(showPhone(c.phone))}</a>`)}
${row('Website', `<a href="${esc(site)}">${esc(host)}</a>`)}
    </dl>
  </section>
${c.directors.length ? `
  <section class="people">
    <h2>${c.directors.length > 1 ? 'Directors' : 'Director'}</h2>
    <ul>${c.directors.map((d) => `<li>${esc(showName(d))}</li>`).join('')}</ul>
  </section>
` : ''}
  <section class="run">
    <h2>What we run</h2>
    <ul>
      <li><h3><a href="/rider">Flytte</a></h3><p>The rider app for rides, parcels, errands and airport trips. Pay with cash, MTN or Airtel Mobile Money, card or the in-app wallet.</p></li>
      <li><h3><a href="/driver">Flytte Driver</a></h3><p>The app for boda riders, car drivers and couriers.</p></li>
      <li><h3><a href="/business">Flytte for Business</a></h3><p>Company accounts for staff rides, with budgets and one monthly statement.</p></li>
      <li><h3><a href="/shops">Flytte for Shops</a></h3><p>Deliveries for shops, with an order link for their customers.</p></li>
    </ul>
  </section>
</main>

<footer>
  <div class="foot">
    <div class="foot-brand">${logo('/')}<p>Bodas, cars and parcel delivery in Kampala.</p></div>
    <nav aria-label="Ride"><h2>Ride</h2><ul><li><a href="/rider">Rider sign in</a></li><li><a href="/business">For business</a></li><li><a href="/shops">For shops</a></li></ul></nav>
    <nav aria-label="Drive"><h2>Drive</h2><ul><li><a href="/home#drive">Drive with us</a></li><li><a href="/driver">Driver sign in</a></li></ul></nav>
    <nav aria-label="Flytte"><h2>Flytte</h2><ul><li><a href="/about">About</a></li><li><a href="/company" aria-current="page">Company</a></li><li><a href="/support">Support</a></li><li><a href="https://www.instagram.com/flytteug/" rel="noopener">Instagram</a></li></ul></nav>
    <nav aria-label="Legal"><h2>Legal</h2><ul><li><a href="/terms">Terms</a></li><li><a href="/privacy">Privacy</a></li><li><a href="/delete-account">Delete account</a></li></ul></nav>
  </div>
  <p class="legal">© ${new Date().getFullYear()} ${esc(name)}</p>
</footer>
</body>
</html>
`;
}

module.exports = { details, html, showPhone };
