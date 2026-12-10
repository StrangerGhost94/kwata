// The staff console on its own address (ADMIN_HOST, e.g. admin.flytte.co).
//
// A separate address is a separate "origin" to the browser: the admin page's saved sign-in,
// cookies and storage are walled off from the rider and driver pages, so a bug in those pages
// can't reach a staff sign-in. When ADMIN_HOST is set:
//   - the admin address serves only the console, its files, and the staff parts of the API;
//   - the main address no longer serves the console (flytte.co/admin forwards to the admin address)
//     and refuses the staff parts of the API;
//   - staff sign-ins (and staff sessions) only work on the admin address.
// Without ADMIN_HOST nothing changes (local development, or before the address is set up).
const HOST = String(process.env.ADMIN_HOST || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '') || null;
const ORIGIN = HOST ? `https://${HOST}` : null;

// The host a request was sent to. Only the Host header counts (Railway passes it through):
// X-Forwarded-Host is ignored, because a page could set it on its own requests.
function hostOf(req) {
  const h = (req.headers && req.headers.host) || '';
  return String(h).split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
}
const onAdmin = (req) => !!HOST && hostOf(req) === HOST;
// Where staff may use their sign-in: anywhere when ADMIN_HOST isn't set, else only the admin address.
const staffAllowed = (req) => !HOST || onAdmin(req);

// The staff parts of the API.
const STAFF_API = /^\/api\/(admin\/|auth\/staff\/|me\/staff\/)/;
// What the console needs from the API on the admin address.
const ADMIN_API = [STAFF_API, /^\/api\/auth\/(login|logout)$/, /^\/api\/me$/, /^\/api\/(config|client-error)$/, /^\/api\/trips\/\d+\/receipt-photo$/];
// Files the console page loads.
const ADMIN_FILES = /^\/(js\/|css\/|vendor\/|fonts\/|img\/|icons\/|map\/|socket\.io\/|icon\.svg$|favicon\.ico$)/;

function middleware(adminPage) {
  return (req, res, next) => {
    if (!HOST) return next();
    const p = req.path;
    if (p === '/health') return next();
    if (onAdmin(req)) {
      // No payment pages here: forms may only post to the console itself.
      const csp = res.getHeader('Content-Security-Policy');
      if (csp) res.setHeader('Content-Security-Policy', String(csp).replace(/form-action [^;]*/, "form-action 'self'"));
      if (p === '/robots.txt') return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
      if (p === '/' || p === '/admin' || p === '/admin.html') {
        if (p !== '/') return res.redirect(302, '/');
        res.setHeader('Cache-Control', 'no-store');
        return adminPage(req, res, next);
      }
      if (p.startsWith('/api/')) return ADMIN_API.some((re) => re.test(p)) ? next() : res.status(404).json({ error: 'Not found' });
      if (ADMIN_FILES.test(p)) return next();
      return res.status(404).type('text/plain').send('Not found');
    }
    // The main address: the console lives on the admin address now.
    if (p === '/admin' || p === '/admin.html') return res.redirect(302, ORIGIN + '/');
    if (STAFF_API.test(p)) return res.status(404).json({ error: 'Not found' });
    next();
  };
}

module.exports = { HOST, ORIGIN, hostOf, onAdmin, staffAllowed, middleware };
