// Flytte admin: the long lists (trips, people, cash outs, payments, help, the log) and Performance.
// One list for them all: search, a filter, days as headings, thirty rows at a time, and a tap opens the details.
// Loaded before admin.js, which calls FlytteLists().
(function () {
  const PAGE = 30, esc = (v) => K.esc(v == null ? '' : v), kla = { timeZone: 'Africa/Kampala' };
  const date = (d, o) => new Date(d).toLocaleDateString('en-GB', { ...kla, ...o });
  const clock = (d) => new Date(d).toLocaleTimeString('en-GB', { ...kla, hour: '2-digit', minute: '2-digit' });
  const ymd = (d) => new Date(new Date(d).getTime() + 3 * 3600e3).toISOString().slice(0, 10);
  const dayName = (d) => { const k = ymd(d); return k === ymd(Date.now()) ? 'Today' : k === ymd(Date.now() - 864e5) ? 'Yesterday' : date(d, { weekday: 'long', day: 'numeric', month: 'long', ...(k.slice(0, 4) === ymd(Date.now()).slice(0, 4) ? {} : { year: 'numeric' }) }); };
  const count = (n) => Number(n).toLocaleString(), plural = (n, one, many) => `${count(n)} ${n === 1 ? one : many || one + 's'}`;
  const signed = (n) => (n < 0 ? '−' : '') + K.ugx(Math.abs(n));
  const place = (a) => esc(String(a || '').split(',')[0]);
  const phone = (p) => esc(K.prettyPhone(p || '')), call = (p) => (p ? `<a href="tel:${esc(p)}">${phone(p)}</a>` : 'None');
  const tone = (t, text) => `<em class="tone ${t}">${text}</em>`;
  const face = (name) => `<span class="av" aria-hidden="true">${esc(String(name || '?').trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase())}</span>`;
  const TRIP = { awaiting_payment: ['Waiting for payment', 'warn'], requested: ['Looking for a driver', 'warn'], scheduled: ['Booked', ''], accepted: ['Driver on the way', 'ok'], arrived: ['Driver waiting', 'ok'], in_progress: ['On the road', 'ok'], completed: ['Finished', ''], cancelled: ['Cancelled', 'bad'], no_drivers: ['No driver found', 'bad'] };
  const PAID = { paid: ['Paid', 'ok'], pending: ['Not paid yet', 'warn'], failed: ['Failed', 'bad'], refunded: ['Refunded', ''] };
  const DRIVER = { pending: ['To approve', 'warn'], approved: ['Approved', 'ok'], suspended: ['Paused', 'bad'], rejected: ['Rejected', 'bad'] };
  const PAYMENT = { successful: ['Paid', 'ok'], pending: ['Not confirmed', 'warn'], failed: ['Failed', 'bad'], expired: ['Expired', 'bad'] };
  const CASHOUT = { pending: ['To send', 'warn'], sending: ['Sending', 'warn'], paid: ['Paid', 'ok'], failed: ['Failed', 'bad'], rejected: ['Rejected', 'bad'] };
  const says = (map, k) => map[k] || [esc(String(k || '').replace(/_/g, ' ')), ''];
  const word = (map, k) => { const [t, c] = says(map, k); return c ? tone(c, t) : t; };

  window.FlytteLists = ({ can, extra, form, me, tab, counts, columns, showDocs, addDriver, decide, told, who, night, roleName }) => {
    const { group, row, sure, press } = extra;
    const LIVE = ['scheduled', 'requested', 'accepted', 'arrived', 'in_progress'];
    const fact = (title, value, sub) => (value == null || value === '' ? '' : row({ title, value, sub }));
    const link = (title, act, red) => row({ title, act, cls: red ? 'red' : 'link', go: false });
    const toastErr = (e) => { if (e.code !== 'CANCELLED') K.toast(e.message, 6000); };
    // Buttons in a sheet: data-do="name" runs fns[name].
    const bind = (el, fns) => el.querySelectorAll('[data-do]').forEach((b) => { if (fns[b.dataset.do]) press(b, () => fns[b.dataset.do](b)); });
    const kept = {};   // the search and filter of the page you're on, so an action doesn't lose your place

    // o: title, intro, side (a button beside the title), above (html), filters [[id, name]], hint, load({ q, show, skip, limit }),
    //    head(row) the heading it goes under, line(row) or card(row), open(row, again), none(q, show), bound(box, again), id
    async function list(main, o) {
      if (kept.tab !== tab()) { for (const k of Object.keys(kept)) delete kept[k]; kept.tab = tab(); }
      const id = o.id || 'list', st = kept[id] || (kept[id] = { q: '', show: o.filters ? o.filters[0][0] : '', n: PAGE });
      let rows = [], more = false, seq = 0, typing = 0;
      main.innerHTML = `${o.title ? `<div class="ls-top"><h1>${o.title}</h1>${o.side || ''}</div>` : ''}${o.intro ? `<p class="ls-intro">${o.intro}</p>` : ''}${o.above || ''}
        ${o.hint || o.filters ? `<div class="ls-bar">${o.hint ? `<label class="ls-q">${K.ic('search')}<input type="search" enterkeyhint="search" autocomplete="off" placeholder="${o.hint}" aria-label="${o.hint}" value="${esc(st.q)}"></label>` : ''}
        ${o.filters ? `<div class="seg" role="radiogroup" aria-label="Show">${o.filters.map(([f, name]) => `<button type="button" role="radio" data-f-show="${f}" aria-checked="${f === st.show}" tabindex="${f === st.show ? 0 : -1}">${name}</button>`).join('')}</div>` : ''}</div>` : ''}
        <div class="ls">${K.skeleton('title-list', 4)}</div><button type="button" class="btn btn-block ls-more" hidden>Show more</button>`;
      const box = K.$('.ls', main), moreBtn = K.$('.ls-more', main), input = K.$('.ls-q input', main), segs = [...main.querySelectorAll('[data-f-show]')];
      const draw = () => {
        let html = '', title = null, part = '';
        const flush = () => { if (part) html += o.card ? `${title ? `<h2 class="ag-h">${title}</h2>` : ''}${part}` : group(title || '', part); part = ''; };
        rows.forEach((r, i) => { const h = o.head ? o.head(r) : ''; if (h !== title) { flush(); title = h; } part += o.card ? o.card(r) : line(o.line(r), i); }); flush();
        box.innerHTML = html || `<div class="ls-none">${st.q ? `Nothing found for “${esc(st.q)}”` : o.none(st.show)}</div>`;
        moreBtn.hidden = !more;
        box.querySelectorAll('[data-n]').forEach((b) => b.onclick = () => o.open(rows[+b.dataset.n], again));
        if (o.bound) o.bound(box, again);
      };
      const fetchRows = async (skip, n) => { const got = await o.load({ q: st.q, show: st.show, skip, limit: n + 1 }); return [got.slice(0, n), got.length > n]; };
      const again = async () => { const mine = ++seq; box.classList.add('wait'); try { const [r, m] = await fetchRows(0, st.n); if (mine !== seq || !box.isConnected) return; rows = r; more = m; draw(); } finally { if (mine === seq) box.classList.remove('wait'); } };
      const fresh = () => { st.n = PAGE; again().catch(toastErr); };
      const pick = (f) => { st.show = f; segs.forEach((b) => { const on = b.dataset.fShow === f; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }); fresh(); };
      segs.forEach((b, i) => { b.onclick = () => pick(b.dataset.fShow); b.onkeydown = (e) => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); const n = segs[(i + s + segs.length) % segs.length]; n.focus(); pick(n.dataset.fShow); } }; });
      if (input) { input.oninput = () => { clearTimeout(typing); typing = setTimeout(() => { if (input.value.trim() !== st.q) { st.q = input.value.trim(); fresh(); } }, 280); }; input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); }; }
      press(moreBtn, async () => { const mine = seq, [r, m] = await fetchRows(rows.length, PAGE); if (mine !== seq) return; const had = new Set(rows.map((x) => x.id)); rows = rows.concat(r.filter((x) => x.id == null || !had.has(x.id))); more = m; st.n = Math.max(PAGE, rows.length); draw(); });
      await again();
      return again;
    }
    const line = ({ lead = '', title, sub, value, small, attrs = '' }, i) => `<button type="button" class="ar li" data-n="${i}" ${attrs}>${lead}<span class="ar-t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${value || small ? `<span class="ar-v">${value || ''}${small ? `<small>${small}</small>` : ''}</span>` : ''}${K.ic('chev', 'sm')}</button>`;
    const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();
    const get = (path) => (o) => K.api(`${path}?${qs(o)}`);
    // Lists the server sends whole: searched and cut here.
    const local = (all, words) => ({ q, show, skip, limit }) => Promise.resolve(all(show).filter((x) => !q || words(x).toLowerCase().includes(q.toLowerCase())).slice(skip, skip + limit));
    // In a sheet, a long list shows its first few rows.
    const brief = (title, rows, none) => { const cut = rows.length > 6; return group(title, rows.length ? rows.slice(0, cut ? 5 : 6).join('') + (cut ? `<div class="rest" hidden>${rows.slice(5).join('')}</div>${link(`Show all ${rows.length}`, 'data-rest')}` : '') : `<div class="ar"><span class="ar-t"><small>${none}</small></span></div>`); };
    const bindRest = (el) => el.querySelectorAll('[data-rest]').forEach((b) => b.onclick = () => { b.previousElementSibling.hidden = false; b.remove(); });

    // ---------- Trips ----------
    const tripLine = (t) => ({ title: `${place(t.pickup.address)} to ${place(t.drop.address)}`, sub: `${esc(t.rider.name)}${t.driver ? ` with ${esc(t.driver.name)}` : ''}, ${clock(t.createdAt)}`,
      value: K.ugx(t.fare), small: t.status === 'completed' ? (t.refunded ? 'Refunded' : t.paymentStatus === 'pending' ? tone('warn', 'Not paid yet') : K.SERVICE_LABEL[t.service] || '') : word(TRIP, t.status) });
    const trips = (main) => list(main, { title: 'Trips', hint: 'Name, phone, plate or place', filters: [['', 'All'], ['live', 'On now'], ['booked', 'Booked'], ['done', 'Finished'], ['off', 'Cancelled']],
      load: get('/admin/trips'), head: (t) => dayName(t.createdAt), line: tripLine, open: (t, again) => openTrip(t, again), none: (show) => ({ live: 'No trips on the road right now', booked: 'No trips booked for later', off: 'No cancelled trips' }[show] || 'No trips yet') });
    // t: a trip, or its number.
    async function openTrip(t, after = () => {}) {
      if (typeof t !== 'object') { try { t = (await K.api('/admin/search?q=' + t)).trips[0]; } catch (e) { return toastErr(e); } if (!t) return K.toast('That trip isn’t there any more.'); }
      const refund = can('refund') && t.paymentMethod !== 'business' && (t.status === 'completed' || (t.status === 'cancelled' && t.cancelFee)), stop = can('trips.manage') && LIVE.includes(t.status);
      const who1 = (label, x, sub) => row({ title: label, sub, value: esc(x.name), act: `data-do="person" data-id="${x.id}"` });
      const m = K.modal(`<h2 data-done>Trip #${t.id}</h2>
        ${group('', fact('Status', word(TRIP, t.status), esc(t.adminCancelReason || '')) + fact('Asked for', K.when(t.createdAt)) + (t.scheduledFor ? fact('Booked for', K.when(t.scheduledFor)) : '') + (t.completedAt ? fact('Finished', K.when(t.completedAt)) : ''))}
        ${group('Route', [['From', t.pickup.address], ...t.stops.map((s) => ['Stop', s.address]), ['To', t.drop.address]].map(([k, v]) => fact(k, esc(v))).join('') + fact(K.SERVICE_LABEL[t.service] || 'Distance', `${t.distanceKm.toFixed(1)} km`))}
        ${group('People', who1('Rider', t.rider, call(t.rider.phone)) + (t.driver ? who1('Driver', t.driver, `${esc(t.driver.plate)} ${call(t.driver.phone)}`) : ''))}
        ${group('Money', fact('Fare', K.ugx(t.fare)) + (t.discount ? fact('Discount', '−' + K.ugx(t.discount)) : '') + (t.goodsTotal ? fact('Shopping', K.ugx(t.goodsTotal)) : '') + fact('Flytte’s commission', K.ugx(t.commission)) + fact('Paid with', esc(K.PAY_LABEL[t.paymentMethod] || t.paymentMethod)) + fact('Payment', word(PAID, t.paymentStatus)) + (t.refunded ? fact('Refunded', K.ugx(t.refunded)) : ''))}
        ${refund || stop ? group('', (refund ? link('Refund this trip', 'data-refund="' + t.id + '"') : '') + (stop ? link('Cancel this trip', 'data-cancel="' + t.id + '"', true) : '')) : ''}`);
      m.el.querySelectorAll('.ar a').forEach((a) => a.addEventListener('click', (e) => e.stopPropagation()));
      bind(m.el, { person: (b) => openPerson(b.dataset.id, after) });
      bindTrips(m.el, () => { m.close(); after(); });
    }
    // Refund and cancel buttons anywhere (a trip, customer help).
    function bindTrips(el, after) {
      el.querySelectorAll('[data-refund]').forEach((b) => b.onclick = () => {
        const id = b.dataset.refund;
        form(`Refund trip #${id}`, [['amount', 'Amount to refund (UGX)', '', 'number'], ['reason', 'Reason (the rider sees it)', '', 'textarea']], 'Refund to the rider’s wallet',
          async (v) => { const r = await K.api(`/admin/trips/${id}/refund`, { amount: +v.amount, reason: v.reason }); K.toast(`Refunded. ${K.ugx(r.left)} left that could still be refunded.`); after(); },
          `The money goes to the rider’s Flytte wallet. Flytte pays it; the driver keeps their earnings.${me.staffRole === 'support' ? ' Support can refund up to UGX 20,000 at a time.' : ''}`);
      });
      el.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = () => {
        const id = b.dataset.cancel;
        form(`Cancel trip #${id}`, [['reason', 'Why (the rider sees it)', '', 'textarea']], 'Cancel the trip',
          async (v) => { const r = await K.api(`/admin/trips/${id}/cancel`, { reason: v.reason }); K.toast(r.goods ? 'Cancelled. The courier already bought items: settle that with a balance change.' : 'Trip cancelled. No fees were charged.', 6000); after(); },
          'Use this when a trip is stuck, for example the driver’s phone died. Rider and driver are told; no fees are charged.');
      });
    }

    // ---------- Riders and drivers ----------
    const riders = (main) => list(main, { title: 'Riders', hint: 'Name or phone number', filters: [['', 'All'], ['new', 'New this week'], ['blocked', 'Blocked']], load: get('/admin/riders'),
      line: (u) => ({ lead: face(u.name), title: esc(u.name), sub: phone(u.phone), value: u.blocked ? tone('bad', 'Blocked') : plural(u.trips, 'trip'), small: u.wallet_balance ? `${K.ugx(u.wallet_balance)} in wallet` : `Joined ${date(u.created_at, { day: 'numeric', month: 'short' })}` }),
      open: (u, again) => openPerson(u.id, again), none: (show) => ({ new: 'No new riders this week', blocked: 'Nobody is blocked' }[show] || 'No riders yet') });
    // What needs saying about a driver, most pressing first.
    const warn = (d) => {
      const days = d.nextExpiry ? Math.round((Date.parse(d.nextExpiry) - Date.parse(ymd(Date.now()))) / 864e5) : null;
      return d.samePlate ? tone('warn', 'Plate used twice') : days != null && days < 0 ? tone('bad', 'Document expired') : days != null && days <= 30 ? tone('warn', `Document ends in ${plural(days, 'day')}`) : d.balance < 0 ? `Owes ${K.ugx(-d.balance)}` : '';
    };
    const drivers = (main) => list(main, { title: 'Drivers', side: can('drivers.manage') ? `<button type="button" class="btn btn-primary" id="addDriver">${K.ic('plus')} Add driver</button>` : '',
      hint: 'Name, phone or number plate', filters: [['', 'All'], ['pending', 'Waiting'], ['approved', 'Approved'], ['suspended', 'Paused'], ['rejected', 'Rejected']], load: get('/admin/drivers'),
      head: (d) => (d.status === 'pending' ? 'To approve' : 'Drivers'),
      line: (d) => ({ attrs: `data-docs="${d.id}"`, lead: face(d.name), title: esc(d.name), sub: [esc(d.plate), esc(d.vehicle)].filter(Boolean).join(', '), value: d.status === 'pending' ? `${d.docs || 0} of ${plural(d.docsNeeded, 'document')}` : d.status !== 'approved' ? word(DRIVER, d.status) : `${plural(d.trips, 'trip')}${d.rating ? `, ${d.rating} rating` : ''}`, small: warn(d) }),
      open: (d, again) => (d.status === 'pending' && can('drivers.docs') ? docs(d) : openPerson(d.id, again)), none: (show) => ({ pending: 'Nobody is waiting for approval', suspended: 'No paused drivers', rejected: 'No rejected drivers' }[show] || 'No drivers yet'),
      bound: () => { const b = K.$('#addDriver', main); if (b) b.onclick = addDriver; } });
    const docs = (d) => showDocs(d.id, d.name, d.status, { plate: d.plate, vehicle: d.vehicle, woman: d.woman, school: d.school, samePlate: d.samePlate, rejectNote: d.rejectNote });

    async function openPerson(id, after = () => {}) {
      let changed = false;
      const m = K.modal(`<h2>Loading…</h2>${K.skeleton('title-list', 4)}`, { onClose: () => { if (changed) after(); } });
      m.el.classList.add('wide-modal');
      const did = () => { changed = true; return draw(); };
      const draw = async () => {
        let p, d;
        try { p = await K.api('/admin/users/' + id); d = p.driver && can('drivers.view') ? (await K.api('/admin/drivers?id=' + id))[0] : null; } catch (e) { m.el.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
        const u = p.user, dr = p.driver, act = (name, title, red) => link(title, `data-do="${name}"`, red);
        const rate = d && d.acceptanceRate != null ? `${d.acceptanceRate}%` : '';
        m.el.innerHTML = `<h2 data-done>${esc(u.name)}</h2>
          ${group('', fact('Phone', call(u.phone)) + fact('Email', esc(u.email)) + fact('Joined', date(u.createdAt, { day: 'numeric', month: 'long', year: 'numeric' })) + fact('Rating', u.rating) + (u.blocked ? fact('Account', tone('bad', 'Blocked')) : ''))}
          ${dr ? group('Driver', fact('Status', word(DRIVER, dr.status), d && d.samePlate ? `Plate also used by ${esc(who(d.samePlate))}` : '') + fact('Vehicle', esc([dr.plate, dr.vehicle].filter(Boolean).join(', ')))
            + (d ? fact('Permit number', esc(d.licenseNo)) + fact('Next document ends', d.nextExpiry ? date(d.nextExpiry, { day: 'numeric', month: 'long', year: 'numeric' }) : '') + fact('Requests accepted', rate, 'Last 30 days') + fact('Trips they cancelled', rate ? `${d.cancellationRate ?? 0}%` : '', 'Last 30 days') : '')
            + (can('drivers.docs') && d ? act('docs', 'See documents') : '') + (can('drivers.manage') ? (dr.status === 'approved' ? act('pause', 'Pause this driver', true) : act('approve', dr.status === 'suspended' ? 'Let them drive again' : 'Approve this driver')) : '')) : ''}
          ${group('Money', fact('Wallet', K.ugx(u.wallet)) + (dr ? fact(dr.balance < 0 ? 'Owes Flytte' : 'Flytte owes the driver', dr.balance < 0 ? tone('bad', K.ugx(-dr.balance)) : K.ugx(dr.balance)) : '') + (can('wallet.adjust') ? act('wallet', 'Change wallet') + (dr ? act('balance', 'Change driver balance') : '') : ''))}
          ${brief(p.counts.completed ? `Trips, ${count(p.counts.completed)} finished` : 'Trips', p.trips.map((t) => row({ title: `${place(t.pickup)} to ${place(t.drop)}`, sub: `${t.other ? `With ${esc(t.other)}, ` : ''}${K.when(t.at)}`, value: `${K.ugx(t.paid)}${t.status === 'completed' ? '' : `<small>${word(TRIP, t.status)}</small>`}`, act: `data-do="trip" data-id="${t.id}"` })), 'No trips yet')}
          ${brief('Money in and out', p.transactions.map((x) => row({ title: esc(x.type.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())), sub: [esc(x.note || ''), K.when(x.at)].filter(Boolean).join(', '), value: signed(x.amount) })), 'Nothing yet')}
          ${p.payments.length ? brief('Mobile Money and card', p.payments.map((x) => row({ title: esc(x.purpose), sub: K.when(x.at), value: `${K.ugx(x.amount)}<small>${word(PAYMENT, x.status)}</small>` }))) : ''}
          ${group('Account', (p.counts.issues ? fact('Asked for help', plural(p.counts.issues, 'time')) : '') + (p.counts.reports ? fact('Reported by riders', plural(p.counts.reports, 'time')) : '') + p.sessions.slice(0, 3).map((x) => fact('Signed in on', esc(x.device || 'A phone'), `Last used ${K.when(x.lastSeen)}`)).join('')
            + (can('users.manage') ? act('edit', 'Edit name or phone') : '') + (can('users.password') ? act('password', 'Reset password') : '') + (can('users.manage') ? act('signout', 'Sign out of all phones') : '') + (can('riders.block') ? act('block', u.blocked ? 'Unblock' : 'Block', !u.blocked) : '')
            || fact('Signed in', 'Nowhere'))}`;
        m.dress(); bindRest(m.el);
        const adjust = (acc) => form(acc === 'driver' ? 'Change driver balance' : 'Change wallet', [['amount', 'Amount in UGX (use a minus to take money, e.g. -2000)', '', 'number'], ['reason', 'Reason (the person sees it)', '']], 'Save',
          async (v) => { const r = await K.api(`/admin/users/${id}/adjust`, { account: acc, amount: +v.amount, reason: v.reason }); K.toast(`Done. Now ${K.ugx(r.after)}`); did(); }, `${acc === 'driver' ? 'Positive adds to what Flytte owes the driver; negative takes from it.' : 'The wallet can’t go below zero.'} Every change is in the audit log.`);
        const status = async (s, done) => { const out = await decide(id, { status: s }); if (!out) return; K.toast(done + told(out)); counts(); did(); };
        bind(m.el, {
          trip: (b) => openTrip(+b.dataset.id, did), docs: () => { m.close(); docs(d); }, wallet: () => adjust('wallet'), balance: () => adjust('driver'),
          pause: async () => { if (await sure(`Pause ${esc(u.name)}?`, 'They go offline and can’t take trips until you let them drive again.', 'Pause')) await status('suspended', 'Driver paused'); },
          approve: () => status('approved', 'Driver approved'),
          edit: () => form(`Edit ${u.name}`, [['name', 'Full name', u.name], ['phone', 'Phone number', K.prettyPhone(u.phone)]], 'Save', async (v) => { await K.api(`/admin/users/${id}/profile`, v); K.toast('Saved'); did(); }),
          password: () => form('Reset password', [['password', 'New password', '']], 'Save', async (v) => { await K.api(`/admin/users/${id}/password`, { password: v.password }); K.toast('Password updated'); }, `Set a new password for ${u.name} and tell them in person or by phone.`),
          signout: async () => { if (!(await sure(`Sign ${esc(u.name)} out?`, 'They sign in again on every phone.', 'Sign out'))) return; await K.api(`/admin/users/${id}/signout`, {}); K.toast('Signed out everywhere'); did(); },
          block: async () => { if (!u.blocked && !(await sure(`Block ${esc(u.name)}?`, 'They can’t use Flytte until you unblock them.', 'Block'))) return; await K.api(`/admin/users/${id}/block`, { blocked: !u.blocked }); K.toast(u.blocked ? 'Unblocked' : 'Blocked'); did(); },
        });
      };
      await draw();
    }

    // Everyone and every trip, from one box.
    const find = async (main) => {
      await list(main, { title: 'Find', hint: 'Name, phone, plate or trip number', load: async ({ q, skip }) => { if (q.length < 2 || skip) return []; const r = await K.api('/admin/search?q=' + encodeURIComponent(q)); return [...r.trips.map((t) => ({ t })), ...r.people.map((p) => ({ p }))]; },
        head: (x) => (x.t ? 'Trip' : 'People'), line: (x) => (x.t ? tripLine(x.t) : { lead: face(x.p.name), title: esc(x.p.name), sub: phone(x.p.phone), value: x.p.role === 'driver' ? 'Driver' : 'Rider', small: x.p.blocked ? tone('bad', 'Blocked') : esc(x.p.plate || '') }),
        open: (x, again) => (x.t ? openTrip(x.t, again) : openPerson(x.p.id, again)), none: () => 'Search every rider, driver and trip' });
      if (matchMedia('(min-width: 861px)').matches) K.$('.ls-q input', main).focus();
    };

    // ---------- Driver cash outs ----------
    async function payouts(main) {
      const po = await K.api('/admin/payouts').catch(() => ({ available: false }));
      await list(main, { title: 'Driver cash outs', hint: 'Driver’s name or phone', filters: [['', 'All'], ['wait', 'To send'], ['paid', 'Paid'], ['off', 'Failed']], load: get('/admin/withdrawals'),
        above: po.available ? group('', fact('In Relworx to pay from', po.balance == null ? 'Not known' : K.ugx(po.balance)), po.autoMax ? `Cash outs up to ${K.ugx(po.autoMax)} are sent by themselves.` : '') : '<p class="ls-intro">Relworx can’t send money yet. Send it by Mobile Money yourself, then mark it paid.</p>',
        head: (w) => (w.status === 'pending' ? 'To send' : dayName(w.created_at)), none: (show) => (show === 'wait' ? 'Nothing to send' : 'No cash outs yet'),
        line: (w) => ({ lead: face(w.name), title: esc(w.name), sub: K.when(w.created_at), value: K.ugx(w.amount - (w.driver_fee || 0)), small: word(CASHOUT, w.status) }),
        open: (w, again) => {
          const m = K.modal(`<h2 data-done>Cash out</h2>
            ${group('', fact('Driver', esc(w.name), call(w.phone)) + fact('Send to', phone(w.momo_number)) + fact('Asked for', K.ugx(w.amount), K.when(w.created_at)) + (w.driver_fee ? fact('Driver’s fee', '−' + K.ugx(w.driver_fee)) : '') + row({ title: 'To send', value: K.ugx(w.amount - (w.driver_fee || 0)), cls: 'total' }))}
            ${group('', fact('Status', word(CASHOUT, w.status), esc(w.message || '')) + (w.fee != null ? fact('Relworx’s fee', K.ugx(w.fee)) : ''))}
            ${w.status === 'pending' ? group('', (po.available ? link('Send with Relworx', 'data-do="send"') : '') + link('I’ve already sent it', 'data-do="paid"') + link('Reject', 'data-do="rejected"', true), 'Rejecting puts the money back in the driver’s balance.') : w.status === 'sending' ? group('', link('Check with Relworx now', 'data-do="recheck"')) : ''}`);
          const set = async (s, ask) => {
            if (ask && !(await sure(...ask))) return;
            const r = await K.api(`/admin/withdrawals/${w.id}`, { status: s });
            K.toast(s === 'send' ? (r.withdrawal && r.withdrawal.status === 'paid' ? 'Paid' : 'Sent to Relworx. It shows paid once Relworx confirms.') : s === 'paid' ? 'Marked as paid' : s === 'rejected' ? 'Rejected. The money is back in their balance.' : 'Checked', 4500);
            m.close(); counts(); await again();
          };
          const amt = K.ugx(w.amount - (w.driver_fee || 0));
          bind(m.el, { send: () => set('send', [`Send ${amt}?`, `It goes to ${esc(w.name)}’s Mobile Money now.`, 'Send', false]), paid: () => set('paid', ['Mark it paid?', 'Only if you already sent the money yourself.', 'Mark paid', false]), rejected: () => set('rejected', ['Reject this cash out?', 'The money goes back to the driver’s balance.', 'Reject']), recheck: () => set('recheck') });
        } });
    }

    // ---------- Payments and the Relworx check ----------
    async function money(main) {
      let first = await K.api(`/admin/payments?limit=${PAGE + 1}`); const b = first.books;
      const why = { topup: 'Wallet top-up', trip: 'Trip', pass: 'Flytte Pass', capital: 'Added to Flytte' }, what = (p) => why[p.purpose] || esc(String(p.purpose || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()));
      await list(main, { title: 'Payments', hint: 'Name, phone or reference', filters: [['', 'All'], ['stuck', 'Stuck'], ['successful', 'Paid'], ['unpaid', 'Failed']],
        above: `<section class="ag"><div class="ag-box"><div class="figs">${[['In Relworx now', b.relworxBalance == null ? 'Not known' : K.ugx(b.relworxBalance)], ['Paid in', K.ugx(b.inAmount)], ['Paid out to drivers', K.ugx(b.outAmount)], ['Stuck', b.stuck ? tone('bad', count(b.stuck)) : 0]].map(([t, v]) => `<div class="fig"><span>${t}</span><b>${v}</b></div>`).join('')}</div>${row({ title: 'Check the books', act: 'data-books' })}</div></section>`,
        load: async ({ q, show, skip, limit }) => { if (first && !q && !show && !skip && limit === PAGE + 1) { const r = first.payments; first = null; return r; } first = null; return (await K.api(`/admin/payments?${qs({ q, status: show, skip, limit, list: 1 })}`)).payments; },
        head: (p) => dayName(p.at), none: (show) => (show === 'stuck' ? 'Nothing is stuck' : 'No payments yet'),
        line: (p) => ({ title: esc(p.user.name), sub: `${what(p)}, ${clock(p.at)}`, value: K.ugx(p.amount), small: word(PAYMENT, p.status) }),
        open: (p, again) => {
          const m = K.modal(`<h2 data-done>${K.ugx(p.amount)}</h2>
            ${group('', fact('Status', word(PAYMENT, p.status)) + fact('When', K.when(p.at)) + fact('For', what(p)) + (p.tripId ? row({ title: 'Trip', value: `#${p.tripId}`, act: 'data-do="trip"' }) : '') + (p.purpose === 'capital' ? fact('Asked by', esc(p.user.name)) : row({ title: 'Paid by', value: esc(p.user.name), act: 'data-do="person"' })) + fact('Phone', call(p.user.phone)))}
            ${group('', fact('Through', esc({ relworx: 'Relworx Mobile Money', relworx_card: 'Relworx card', bank: 'Bank' }[p.provider] || p.provider || '')) + (p.fee != null ? fact('Relworx’s fee', K.ugx(p.fee)) : '') + fact('Reference', `<span class="ref">${esc(p.ref)}</span>`))}
            ${p.status !== 'successful' && /relworx/.test(p.provider || '') ? group('', link('Ask Relworx about it', 'data-do="ask"'), 'For when someone says they paid but the app didn’t see it.') : ''}`);
          bind(m.el, { trip: () => openTrip(p.tripId, again), person: () => openPerson(p.user.id, again), ask: async () => { const out = await K.api(`/admin/payments/${encodeURIComponent(p.ref)}/recheck`, {}); K.toast(out.status === 'successful' ? 'Confirmed by Relworx and applied' : `Relworx says: ${out.reason || out.status}`, 6000); m.close(); await again(); } });
        } });
      K.$('[data-books]', main).onclick = () => {
        const off = b.relworxBalance == null ? null : b.relworxBalance - b.expected;
        K.modal(`<h2 data-done>The books</h2>
          ${group('Relworx, since the start', fact('Paid in', K.ugx(b.inAmount)) + fact('Fees on the way in', '−' + K.ugx(b.inFees)) + fact('Paid out to drivers', '−' + K.ugx(b.outAmount)) + fact('Fees on the way out', '−' + K.ugx(b.outFees)) + fact('Taken out by Flytte', '−' + K.ugx(b.companyOut || 0)) + row({ title: 'Should be in Relworx', value: signed(b.expected), cls: 'total' }) + fact('In Relworx now', b.relworxBalance == null ? 'Not known' : K.ugx(b.relworxBalance)) + (off == null ? '' : fact('Difference', signed(off))), 'It differs when a cash out was sent by hand, or money was added in Relworx and not recorded here. If the difference keeps growing, check the Relworx statement.')}
          ${group('Money that isn’t Flytte’s', fact('Riders’ wallets', K.ugx(b.riderWallets)) + fact('Business wallets', K.ugx(b.businessWallets || 0)) + fact('Owed to drivers', K.ugx(b.owedToDrivers)) + fact('Cash outs waiting', K.ugx(b.outWaiting)))}
          ${group('', fact('Drivers owe Flytte', K.ugx(b.owedByDrivers)) + fact('Payments failed this week', count(b.failedWeek)))}`);
      };
    }

    // ---------- Business accounts ----------
    async function companies(main) {
      const all = await K.api('/admin/companies'), owed = all.reduce((a, c) => a + c.balanceDue, 0), edit = can('business.manage');
      await list(main, { title: 'Business accounts', hint: all.length > 8 ? 'Account, person or phone' : '', above: all.length ? group('', fact('Owed on credit', K.ugx(owed)) + fact('In their wallets', K.ugx(all.reduce((a, c) => a + (c.wallet || 0), 0)))) : '',
        load: local(() => all, (c) => `${c.name} ${c.adminName} ${c.adminPhone} ${c.email}`), none: () => 'No business accounts yet<small>Riders open one from Account, under Flytte for Business or Flytte for Shops.</small>',
        line: (c) => ({ lead: face(c.name), title: esc(c.name), sub: `${c.kind === 'merchant' ? 'Shop' : 'Company'}, ${plural(c.people, 'person', 'people')}`, value: K.ugx(c.balanceDue || c.wallet || 0), small: c.status !== 'active' ? tone('warn', 'Paused') : c.balanceDue ? 'Owed' : 'In wallet' }),
        open: (c) => {
          const m = K.modal(`<h2 data-done>${esc(c.name)}</h2>
            ${group('', fact('Type', c.kind === 'merchant' ? 'Shop' : 'Company') + fact('Status', c.status === 'active' ? tone('ok', 'Active') : tone('warn', 'Paused')) + fact('Run by', esc(c.adminName || ''), call(c.adminPhone)) + fact('Email', esc(c.email)) + fact('People', count(c.people)))}
            ${group('Money', fact('Wallet', K.ugx(c.wallet || 0)) + fact('Owed', K.ugx(c.balanceDue)) + fact('This month', K.ugx(c.monthSpent), plural(c.monthTrips, 'trip')) + (edit ? row({ title: 'Credit limit', value: K.ugx(c.creditLimit), act: 'data-do="limit"' }) : fact('Credit limit', K.ugx(c.creditLimit))), 'Give credit only to accounts you trust to pay their bill.')}
            ${edit ? group('', link(c.status === 'active' ? 'Pause this account' : 'Turn it back on', 'data-do="flip"', c.status === 'active'), c.status === 'active' ? 'Pausing cancels its scheduled rides.' : '') : ''}`);
          const save = async (body, done) => { await K.api(`/admin/companies/${c.id}`, body); K.toast(done); m.close(); companies(main); };
          bind(m.el, { limit: () => form('Credit limit', [['limit', 'Most they can owe (UGX)', c.creditLimit, 'number']], 'Save', (v) => save({ creditLimit: +v.limit }, 'Limit saved'), 'Use 0 for prepaid only.'),
            flip: async () => { const on = c.status !== 'active'; if (!on && !(await sure(`Pause ${esc(c.name)}?`, 'Its people can’t book on it, and its scheduled rides are cancelled.', 'Pause'))) return; await save({ status: on ? 'active' : 'paused' }, on ? 'Turned back on' : 'Paused'); } });
        } });
    }

    // ---------- Safety alerts ----------
    async function safety(main, nightShare) {
      const all = await K.api('/admin/sos'), open = all.filter((a) => !a.resolved);
      await list(main, { title: 'Safety', intro: open.length ? 'Call the person first. If you can’t reach them, call their emergency contact and the police on 999.' : '', filters: all.length > open.length ? [['open', `Open${open.length ? `, ${open.length}` : ''}`], ['done', 'Dealt with']] : null,
        load: local((show) => (show === 'done' ? all.filter((a) => a.resolved) : open), () => ''), none: () => 'No open alerts',
        card: (a) => `<div class="card sos ${a.resolved ? 'faded' : ''}"><div class="sos-h"><b>${esc(a.name)}</b><span>${a.role === 'driver' ? 'Driver' : 'Rider'} on trip #${a.trip_id}, ${K.when(a.created_at)}</span></div>
          <div class="sos-b"><a class="btn ${a.resolved ? '' : 'btn-primary'}" href="tel:${esc(a.phone)}">${K.ic('phone')} Call ${phone(a.phone)}</a>${a.emergency_contact ? `<a class="btn" href="tel:${esc(a.emergency_contact)}">Call their contact</a>` : ''}${a.lat ? `<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${Number(a.lat)},${Number(a.lng)}">See on a map</a>` : ''}${a.resolved ? '' : `<button type="button" class="btn" data-id="${a.id}">Mark as dealt with</button>`}</div></div>`,
        bound: (box) => box.querySelectorAll('[data-id]').forEach((b) => press(b, async () => { await K.api(`/admin/sos/${b.dataset.id}/resolve`, {}); await counts(); safety(main, nightShare); })) });
      main.insertAdjacentHTML('beforeend', `<div class="ls-after">${night(nightShare)}</div>`);
    }

    // ---------- Customer help: a reply closes it and alerts the customer ----------
    async function help(main) {
      const [all, fb] = await Promise.all([K.api('/admin/issues'), K.api('/admin/feedback').catch(() => null)]);
      const open = all.filter((i) => i.status === 'open'), done = all.filter((i) => i.status !== 'open'), msgs = (fb && fb.messages) || [], stars = (fb && fb.items) || [];
      const issue = (i) => `<div class="card issue-card ${i.status}"><div class="sos-h"><b>${esc(i.label)}</b><span>${esc(i.from.name)}, ${i.role}, ${K.when(i.at)}</span></div>
        ${i.details ? `<p>${esc(i.details)}</p>` : ''}
        <div class="chips"><a class="btn btn-sm" href="tel:${esc(i.from.phone)}">${K.ic('phone', 'sm')} ${phone(i.from.phone)}</a>${i.tripId ? `<button type="button" class="btn btn-sm" data-trip="${i.tripId}">Trip #${i.tripId}</button>` : ''}</div>
        ${i.status === 'open' ? `<textarea id="rp${i.id}" rows="2" maxlength="1000" aria-label="Reply to ${esc(i.from.name)}" placeholder="${i.kind === 'lost_item' ? 'Your driver has it. Collect it tomorrow at 10am from…' : `Reply to ${esc(i.from.name)}`}"></textarea><button type="button" class="btn btn-primary btn-sm" data-reply="${i.id}">Send and close</button>`
          : `<div class="issue-reply"><small>You replied, ${K.when(i.resolvedAt)}</small>${esc(i.reply || '')}</div>`}</div>`;
      const note = (f) => `<div class="card issue-card"><div class="sos-h"><b>${f.stars ? `${f.stars} out of 5` : esc(f.name)}</b><span>${f.stars ? `${esc(f.name)}, ` : `${f.role === 'driver' ? 'driver' : 'rider'}, `}${K.when(f.at)}</span></div>${f.note ? `<p>${esc(f.note)}</p>` : ''}${f.phone && !f.stars ? `<div class="chips"><a class="btn btn-sm" href="tel:${esc(f.phone)}">${K.ic('phone', 'sm')} ${phone(f.phone)}</a></div>` : ''}</div>`;
      const sets = { open, done, msgs, stars }, again = () => help(main);
      await list(main, { title: 'Customer help', hint: all.length + msgs.length + stars.length > 8 ? 'Name, phone, trip or words' : '', filters: [['open', open.length ? `Open, ${open.length}` : 'Open'], ['done', 'Answered'], ['msgs', 'Messages'], ['stars', fb && fb.count ? `Ratings, ${fb.average}` : 'Ratings']],
        load: local((show) => sets[show] || open, (i) => `${i.label || ''} ${i.details || ''} ${i.note || ''} ${i.tripId || ''} ${(i.from || i).name || ''} ${(i.from || i).phone || ''} ${i.reply || ''}`),
        card: (i) => (i.from ? issue(i) : note(i)), none: (show) => ({ done: 'Nothing answered yet', msgs: 'No messages', stars: 'No ratings yet' }[show] || 'Nobody is waiting for a reply'),
        bound: (box) => {
          box.querySelectorAll('[data-trip]').forEach((b) => press(b, () => openTrip(+b.dataset.trip, again)));
          box.querySelectorAll('[data-reply]').forEach((b) => press(b, async () => { const ta = K.$('#rp' + b.dataset.reply, box); if (!ta.value.trim()) { ta.focus(); return; } await K.api(`/admin/issues/${b.dataset.reply}`, { reply: ta.value.trim() }); K.toast('Reply sent'); await counts(); await again(); }));
        } });
    }

    // Riders' reports that the face or plate didn't match (on Photo and plate checks).
    const reports = (el, all, redo) => list(el, { id: 'reports', filters: all.some((r) => r.resolved) ? [['open', 'To check'], ['done', 'Dealt with']] : null, load: local((show) => all.filter((r) => (show === 'done') === !!r.resolved), () => ''), none: () => 'No reports to check',
      line: (r) => ({ lead: face(r.driver.name), title: esc(r.label), sub: `${esc(r.driver.name)}, ${esc(r.driver.plate)}`, value: r.resolved ? (r.dismissed ? 'Not a problem' : 'Confirmed') : plural(r.reports30, 'report'), small: K.when(r.at) }),
      open: (r) => {
        const m = K.modal(`<h2 data-done>${esc(r.label)}</h2>
          ${group('', (r.note ? fact('They wrote', esc(r.note)) : '') + fact('Reported by', esc(r.rider), K.when(r.at)) + row({ title: 'Trip', value: `#${r.tripId}`, act: 'data-do="trip"' }))}
          ${group('Driver', row({ title: esc(r.driver.name), sub: esc(r.driver.plate), value: word(DRIVER, r.driver.status), act: 'data-do="person"' }) + fact('Reports in 30 days', count(r.reports30)))}
          ${group('', (r.resolved ? '' : link('It’s true', 'data-do="confirm"') + link('Not a problem', 'data-do="dismiss"')) + (r.driver.status === 'approved' ? link('Pause this driver', 'data-do="pause"', true) : r.driver.status === 'suspended' ? link('Let them drive again', 'data-do="back"') : ''))}`);
        const end = async (t) => { K.toast(t); m.close(); await counts(); redo(); }, set = async (s, t) => { await K.api(`/admin/drivers/${r.driver.id}/status`, { status: s }); await end(t); };
        bind(m.el, { trip: () => openTrip(r.tripId), person: () => openPerson(r.driver.id, redo), confirm: async () => { await K.api(`/admin/reports/${r.id}`, { action: 'confirm' }); await end('Confirmed'); }, dismiss: async () => { await K.api(`/admin/reports/${r.id}`, { action: 'dismiss' }); await end('Closed'); },
          pause: async () => { if (await sure(`Pause ${esc(r.driver.name)}?`, 'They can’t take trips until you let them drive again.', 'Pause')) await set('suspended', 'Driver paused'); }, back: () => set('approved', 'They can drive again') });
      } });

    // ---------- Audit log ----------
    async function audit(main) {
      const st = await K.api('/admin/staff'), words = (k) => esc(String(k).replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()));
      let staff = '';
      const again = await list(main, { title: 'Audit log', intro: 'Every change made here, and who made it. Nobody can edit or delete it.', hint: 'Refund, trip 1042, a name', side: `<select id="as" aria-label="Whose changes"><option value="">All staff</option>${st.staff.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>`,
        load: ({ q, skip, limit }) => K.api(`/admin/audit?${qs({ q, staff, skip, limit })}`), head: (x) => dayName(x.at), none: () => 'Nothing yet',
        line: (x) => ({ title: esc(x.action), sub: [x.staff && esc(x.staff.name), x.target && esc(x.target)].filter(Boolean).join(', '), value: clock(x.at) }),
        open: (x) => K.modal(`<h2 data-done>${esc(x.action)}</h2>${group('', fact('When', K.when(x.at)) + (x.staff ? fact('Who', esc(x.staff.name), esc(roleName(x.staff.role))) : '') + fact('About', esc(x.target)) + fact('From', esc(x.ip)))}
          ${x.detail && typeof x.detail === 'object' && Object.keys(x.detail).length ? group('Details', Object.entries(x.detail).map(([k, v]) => fact(words(k), esc(typeof v === 'object' ? JSON.stringify(v) : String(v)))).join('')) : typeof x.detail === 'string' && x.detail ? group('Details', fact('Note', esc(x.detail))) : ''}`) });
      K.$('#as', main).onchange = (e) => { staff = e.target.value; again().catch(toastErr); };
    }

    // ---------- Performance: against the time before, and against the plan ----------
    const BIG = [['trips', 'Trips', count, 'trips', true], ['fares', 'Fares', K.ugx, '', true], ['commission', 'Commission', K.ugx, '', true], ['unserved', 'Riders with no driver', count, 'without a driver', false]];
    let days = 30, shown = 'trips';
    async function performance(main) {
      main.innerHTML = `<div class="perf hm"><div class="ls-top"><h1>Performance</h1><button type="button" class="btn no-print" id="pfPrint">Print or save</button></div>
        <div class="seg hm-seg no-print" role="radiogroup" aria-label="Period">${[7, 30, 90].map((d) => `<button type="button" role="radio" data-days="${d}" aria-checked="${d === days}" tabindex="${d === days ? 0 : -1}">${d} days</button>`).join('')}</div><div id="pfNums">${K.skeleton('title-list', 5)}</div></div>`;
      const box = K.$('#pfNums', main), segs = [...main.querySelectorAll('[data-days]')];
      const load = async () => { const want = days; box.classList.add('wait'); try { const r = await K.api(`/admin/performance?days=${want}`); if (want === days && box.isConnected) report(box, r); } finally { if (want === days) box.classList.remove('wait'); } };
      const choose = (d) => { days = d; segs.forEach((b) => { const on = +b.dataset.days === d; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }); load().catch(toastErr); };
      segs.forEach((b, i) => { b.onclick = () => choose(+b.dataset.days); b.onkeydown = (e) => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); const n = segs[(i + s + segs.length) % segs.length]; n.focus(); choose(+n.dataset.days); } }; });
      K.$('#pfPrint', main).onclick = () => window.print();
      await load();
    }
    function report(box, r) {
      const n = r.now, b = r.before, pc = (v) => `${v}%`, secs = (v) => (v < 90 ? `${v} sec` : `${Math.round(v / 6) / 10} min`);
      const d1 = { day: 'numeric', month: 'short' }, num = (v, u) => (u === 'ugx' ? K.ugx(v) : u === '%' ? pc(v) : count(v));
      // A row with what it was in the time before.
      const versus = (title, v, was, show = count) => fact(title, v == null ? 'None yet' : show(v), was == null ? '' : `${show(was)} before`);
      const cash = [['Commission', n.commission, n.fares ? `${+((100 * n.commission) / n.fares).toFixed(1)}% of fares` : ''], ['Flytte Pass sales', n.passes], ['Cash-out fees from drivers', n.cashoutFees], ['Rider discounts', -n.discounts], ['Invite rewards', -n.rewards], ['Driver bonuses', -n.bonuses], ['Refunds', -n.refunds], ['Payment fees', -n.fees]].filter(([k, v]) => v || k === 'Commission');
      const early = !r.plan.since || Date.now() - new Date(r.plan.since).getTime() < 60 * 864e5;
      const plan = (x) => fact(x.label, x.actual == null ? 'No trips yet' : `${num(x.actual, x.unit)}<small>${x.ok ? tone('ok', 'On plan') : tone('warn', `${Math.abs(x.off)}% ${x.off > 0 ? 'over' : 'under'}`)}</small>`, `Plan: ${x.max ? 'up to ' : ''}${num(x.plan, x.unit)}`);
      box.innerHTML = `<section class="ag"><div class="ag-box"><div class="figs hm-big" role="group" aria-label="Choose what the chart shows">${BIG.map(([k, t, show, , up]) => `<button type="button" class="fig" data-show="${k}" aria-pressed="${k === shown}"><span>${t}</span><b>${show(n[k])}</b>${extra.change(n[k], b[k], up)}</button>`).join('')}</div><div id="pfDaily"></div></div>
          <p class="ag-f">${date(r.from, d1)} to ${date(r.to, d1)}, compared with the ${r.days} days before.</p></section>
        <div class="two"><div>${group('What Flytte earned', cash.map(([k, v, sub]) => fact(k, signed(v), sub)).join('') + row({ title: 'Left for Flytte', value: signed(n.left), sub: `${signed(b.left)} before`, cls: `total${n.left < 0 ? ' bad' : ''}` }), 'Before salaries, marketing and hosting.')}
          ${group('Still to come in', fact('Commission drivers owe', K.ugx(r.owed.total), plural(r.owed.drivers, 'driver')) + fact('Trips not paid yet', K.ugx(r.unpaid.total), plural(r.unpaid.trips, 'trip')))}</div>
        <div>${group('Against the plan', r.plan.rows.map(plan).join(''), `On plan means within ${r.plan.tolerance}%.${early ? ' It’s early, so treat these as a guide.' : ''}`)}</div></div>
        <div class="two"><div>${group('Riders', versus('Riders who rode', n.riders, b.riders) + versus('Took their first trip', n.newRiders, b.newRiders) + versus('Of those, came back', n.newRidersBackPct, b.newRidersBackPct, pc) + versus('Requests that found a driver', n.servedPct, b.servedPct, pc))}</div>
        <div>${group('Drivers', versus('Drivers who drove', n.drivers, b.drivers) + versus('Usual time to find one', n.acceptSecs, b.acceptSecs, secs) + versus('Usual wait for pickup', n.pickupMins, b.pickupMins, (v) => `${v} min`) + versus('Average rating', n.rating, b.rating))}</div></div>
        ${r.gaps.length ? `<div class="two"><div>${group('Where riders found nobody', r.gaps.map((g) => row({ title: esc(g.name || 'Unnamed place'), sub: `${plural(g.asked, 'request')} from ${plural(g.riders, 'rider')}`, value: count(g.unserved), act: `data-map="${Number(g.lat)},${Number(g.lng)}"` })).join(''), 'Sign up drivers here first.')}</div>
        <div><section class="ag"><h2 class="ag-h">When it happens</h2><div class="ag-box"><div id="pfHours"></div></div></section></div></div>` : ''}`;
      // Three months as weeks: ninety thin bars say nothing.
      const weekly = r.days > 45, bars = [];
      for (const x of r.series) { const at = weekly ? new Date(Date.parse(x.day) - ((new Date(x.day).getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10) : x.day; let z = bars[bars.length - 1]; if (!z || z.at !== at) bars.push(z = { at, trips: 0, fares: 0, commission: 0, unserved: 0 }); for (const [k] of BIG) z[k] += x[k]; }
      const draw = () => {
        const [k, t, show, unit] = BIG.find(([x]) => x === shown), el = K.$('#pfDaily', box);
        if (!bars.some((x) => x[k])) { el.className = 'hm-none'; el.textContent = k === 'unserved' ? 'Every rider found a driver' : `No ${t.toLowerCase()} in this time`; return; }
        columns(el, bars.map((x) => ({ label: date(x.at, r.days === 7 ? { weekday: 'short' } : d1), tip: (weekly ? 'Week of ' : '') + date(x.at, weekly ? d1 : { weekday: 'short', ...d1 }), value: x[k], more: k === 'trips' ? `${K.ugx(x.fares)} in fares` : plural(x.trips, 'trip') })), unit, [weekly ? 'Week' : 'Day', t], { show, short: extra.compact });
      };
      box.querySelectorAll('[data-show]').forEach((x) => x.onclick = () => { shown = x.dataset.show; box.querySelectorAll('[data-show]').forEach((y) => y.setAttribute('aria-pressed', y === x)); draw(); });
      box.querySelectorAll('[data-map]').forEach((x) => x.onclick = () => window.open(`https://www.google.com/maps?q=${x.dataset.map}`, '_blank', 'noopener'));
      draw();
      const hr = (h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
      if (r.gaps.length) columns(K.$('#pfHours', box), r.hours.map((x) => ({ label: hr(x.h), tip: `${hr(x.h)} to ${hr((x.h + 1) % 24)}`, value: x.unserved, more: `of ${plural(x.asked, 'request')}` })), 'without a driver', ['Hour', 'No driver']);
    }

    return { trips, riders, drivers, find, payouts, money, companies, safety, help, audit, performance, reports, openPerson, openTrip };
  };
})();
