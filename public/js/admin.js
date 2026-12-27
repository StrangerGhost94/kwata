// Flytte admin console
(function () {
  const root = document.getElementById('root');
  // Each section and the staff permission it needs (src/staff.js). Staff only see what their role allows.
  const ALL_TABS = [['overview', 'Overview', 'view'], ['performance', 'Performance', 'performance'], ['find', 'Find', 'view'], ['drivers', 'Drivers', 'drivers.view'], ['checks', 'Photo & plate checks', 'drivers.manage'], ['driverRules', 'Driver rules', 'settings.view'],
    ['riders', 'Riders', 'riders.view'], ['trips', 'Trips', 'trips.view'], ['pricing', 'Pricing', 'settings.view'], ['promos', 'Promotions', 'settings.view'], ['companies', 'Business', 'business.view'],
    ['help', 'Customer help', 'help'], ['safety', 'Safety', 'help'], ['payouts', 'Payouts', 'money'], ['money', 'Payments', 'money'], ['exports', 'Reports & exports', 'export'],
    ['staff', 'Staff', 'staff'], ['audit', 'Audit log', 'staff']];
  const ICON = { overview: 'chart', performance: 'chart', find: 'search', drivers: 'idcard', checks: 'camera', trips: 'list', help: 'help', riders: 'person', payouts: 'cash', safety: 'shield', driverRules: 'settings', pricing: 'tag', promos: 'gift', companies: 'work', money: 'wallet', exports: 'receipt', staff: 'person', audit: 'lock' };
  let me = null, perms = [], TABS = [], MTABS = [], MORE = [];
  const can = (p) => perms.includes(p);
  let fitRaf = 0;
  let tab = location.hash.slice(1) || 'overview';
  let stats = {}, liveMap, liveLayer, liveTimer, sock;

  // Staff sign in with their password and an authenticator code; an invite link sets both up.
  // (Started at the bottom of this file, once everything below is defined.)

  async function start() {
    let meOut;
    try { meOut = await K.api('/me'); } catch (e) { return signIn(e.message); }
    me = meOut.user; perms = me.perms || [];
    if (me.role !== 'admin') { K.session.clear(); return signIn('This account isn’t a Flytte staff account.'); }
    TABS = ALL_TABS.filter(([, , p]) => can(p)).map(([id, n]) => [id, n]);
    const mob = ['overview', 'drivers', 'checks', 'trips', 'help'].filter((id) => TABS.some(([t]) => t === id)).slice(0, 4);
    MTABS = [...mob.map((id) => [id, (TABS.find(([t]) => t === id) || [])[1].replace('Photo & plate checks', 'Checks'), ICON[id]]), ['more', 'More', 'menu']];
    MORE = TABS.filter(([id]) => !mob.includes(id)).map(([id, n]) => [id, n, ICON[id] || 'list']);
    if (!TABS.some(([id]) => id === tab)) tab = 'overview';
    watchIdle();
    root.innerHTML = `<div class="shell"><nav class="side" aria-label="Admin sections">
      <div class="logo" style="display:flex;align-items:center;gap:8px"><svg class="fl-mark" width="13.8" height="26" viewBox="0 0 76.82 145.05" aria-hidden="true"><path class="f1" fill="#073B42" d="M76.82 0V21.29C76.82 27.37 73.58 32.99 68.31 36.03L26.95 59.91C23.05 62.16 7.5 68.5 0 86.42V57.23C0 49.27 4.25 41.9 11.15 37.92L26.95 28.8Z"/><path class="f2" fill="#0E6E73" d="M68.7 52.48V72.14C68.7 79.23 64.92 85.78 58.78 89.33L38.18 101.22C31.23 105.24 26.95 112.65 26.95 120.68V145.05H0V116.04C0 101.26 7.89 87.6 20.69 80.2L26.95 76.59Z"/></svg><span class="fl-word">flytte</span></div>
      ${TABS.map(([id, n]) => `<button data-t="${id}">${n}<span class="count hidden" id="c-${id}"></span></button>`).join('')}
      <div class="who"><b>${K.esc(me.name)}</b><span>${K.esc(me.roleName || '')}</span>${meOut.backupLeft != null && meOut.backupLeft < 3 ? `<span class="warn">${meOut.backupLeft} backup code${meOut.backupLeft === 1 ? '' : 's'} left.</span>` : ''}
        <button class="link-btn" id="newCodes" style="color:rgba(255,255,255,.8);font-size:.8rem;padding:4px 0">New backup codes</button></div>
      <button id="out">Sign out</button></nav>
      <header class="m-top"><svg class="fl-mark" width="11.7" height="22" viewBox="0 0 76.82 145.05" aria-hidden="true"><path class="f1" fill="#073B42" d="M76.82 0V21.29C76.82 27.37 73.58 32.99 68.31 36.03L26.95 59.91C23.05 62.16 7.5 68.5 0 86.42V57.23C0 49.27 4.25 41.9 11.15 37.92L26.95 28.8Z"/><path class="f2" fill="#0E6E73" d="M68.7 52.48V72.14C68.7 79.23 64.92 85.78 58.78 89.33L38.18 101.22C31.23 105.24 26.95 112.65 26.95 120.68V145.05H0V116.04C0 101.26 7.89 87.6 20.69 80.2L26.95 76.59Z"/></svg>
        <b>Flytte <span>Admin</span></b><a class="m-sos hidden" id="m-sos" href="#safety">SOS</a></header>
      <main id="main"></main>
      <nav class="m-tabs" aria-label="Admin sections">${MTABS.map(([id, n, ic]) => `<button data-mt="${id}"><span class="m-ic">${K.ic(ic)}<i class="m-count hidden" id="m-${id}"></i></span><span>${n}</span></button>`).join('')}</nav></div>`;
    root.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { tab = b.dataset.t; location.hash = tab; show(); });
    root.querySelectorAll('[data-mt]').forEach((b) => b.onclick = () => { K.haptic && K.haptic(); if (b.dataset.mt === 'more') return moreSheet(); tab = b.dataset.mt; location.hash = tab; show(); });
    new MutationObserver(() => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(() => fitPhone(K.$('#main'))); }).observe(K.$('#main'), { childList: true, subtree: true });
    K.$('#out').onclick = () => staffLogout();
    K.$('#newCodes').onclick = () => form('New backup codes', [['code', 'Current code from your authenticator app', '']], 'Make new codes', async (v) => {
      const out = await K.api('/me/staff/backup-codes', { code: v.code });
      const text = 'Flytte Admin backup codes (each works once)\n' + out.backupCodes.join('\n') + '\n';
      const m2 = K.modal(`<h2>Your new backup codes</h2><p class="small muted">Your old backup codes no longer work. Each of these signs you in once if you lose your phone. Keep them private.</p>
        <div class="backup-codes">${out.backupCodes.map((c) => `<code>${K.esc(c)}</code>`).join('')}</div>
        <div class="row" style="gap:8px;margin-top:12px"><button class="btn fill" id="c1">Copy</button><button class="btn fill" id="c2">Download</button></div><button class="btn btn-block" data-close style="margin-top:10px">Done</button>`);
      K.$('#c1', m2.el).onclick = () => copy(text, 'Backup codes copied');
      K.$('#c2', m2.el).onclick = () => download('flytte-backup-codes.txt', text, 'text/plain');
    }, 'Your old backup codes stop working.');
    sock = K.socket(K.token());
    sock.on('admin:sos', (a) => { K.toast(`🚨 SOS from ${a.user} on trip #${a.tripId}`, 10000); beep(); refreshCounts(); if (tab === 'safety' || tab === 'overview') show(); });
    sock.on('admin:new_driver', (d) => { K.toast(d.ready ? `${d.name} sent every document. Ready to check.` : `New driver signed up: ${d.name}`); refreshCounts(); });
    sock.on('admin:withdrawal', () => refreshCounts());
    sock.on('admin:change', (c) => { K.toast(`${c.name} sent a new ${c.kind === 'photo' ? 'profile photo' : 'vehicle / number plate'} to check`); refreshCounts(); if (tab === 'checks') show(); });
    sock.on('admin:report', (r) => { K.toast(`⚠️ ${r.label}: ${r.driver} (trip #${r.tripId})${r.paused ? ' · driver paused automatically' : ''}`, 10000); beep(); refreshCounts(); if (tab === 'checks') show(); });
    sock.on('admin:trip', () => { if (tab === 'overview') loadLive(); });
    sock.on('admin:issue', (i) => { K.toast(`New ${i.role} report: ${i.label} (trip #${i.tripId})`, 8000); refreshCounts(); if (tab === 'help') show(); });
    await refreshCounts();
    show();
  }

  async function refreshCounts() {
    stats = await K.api('/admin/stats');
    const set = (id, n) => { for (const el of [K.$('#c-' + id), K.$('#m-' + id)]) if (el) { el.textContent = n > 99 ? '99+' : n; el.classList.toggle('hidden', !n); } };
    set('drivers', stats.pendingDrivers); set('safety', stats.openSos); set('help', stats.openIssues); set('payouts', stats.pendingWithdrawals);
    set('checks', (stats.pendingChanges || 0) + (stats.openReports || 0));
    set('more', (stats.openSos || 0) + (stats.pendingWithdrawals || 0) + (stats.openIssues || 0));
    const sos = K.$('#m-sos'); if (sos) { sos.textContent = `SOS ${stats.openSos}`; sos.classList.toggle('hidden', !stats.openSos); }
  }

  function show() {
    clearInterval(liveTimer);
    root.querySelectorAll('[data-t]').forEach((b) => b.setAttribute('aria-current', b.dataset.t === tab ? 'page' : 'false'));
    const inMore = MORE.some(([id]) => id === tab);
    root.querySelectorAll('[data-mt]').forEach((b) => b.setAttribute('aria-current', (b.dataset.mt === tab || (inMore && b.dataset.mt === 'more')) ? 'page' : 'false'));
    window.scrollTo(0, 0);
    const main = K.$('#main');
    main.innerHTML = K.skeleton('title-list', 5);
    ({ overview, performance: performanceTab, find, drivers, checks, driverRules, riders, trips, pricing, promos, companies, help, safety, payouts, money, exports, staff: staffTab, audit }[tab] || overview)(main).then(() => viewOnly(main)).catch((e) => { main.innerHTML = `<p class="error">${K.esc(e.message)}</p>`; });
  }

  // Settings and business accounts are read-only for staff whose role can't change them.
  function viewOnly(main) {
    const need = { driverRules: 'settings', pricing: 'settings', promos: 'settings', companies: 'business.manage' }[tab];
    if (!need || can(need)) return;
    main.querySelectorAll('input, select, textarea').forEach((x) => { x.disabled = true; });
    main.querySelectorAll('button').forEach((b) => { b.disabled = true; b.title = 'Your role can view this, not change it'; });
    const h = main.querySelector('h1');
    if (h && !main.querySelector('.view-only')) h.insertAdjacentHTML('afterend', '<p class="view-only badge warn" style="display:inline-block;margin:0 0 10px">View only: your role can’t change this</p>');
  }

  // The rest of the sections, as a sheet.
  function moreSheet() {
    const c = { payouts: stats.pendingWithdrawals, safety: stats.openSos, help: stats.openIssues, checks: (stats.pendingChanges || 0) + (stats.openReports || 0) };
    const m = K.modal(`<div class="more-sheet"><h2>More</h2>
      ${MORE.map(([id, n, ic]) => `<button class="more-row ${tab === id ? 'on' : ''}" data-go="${id}"><span class="mr-ic">${K.ic(ic)}</span><span class="grow">${n}</span>${c[id] ? `<span class="count ${id === 'safety' ? 'red' : ''}">${c[id]}</span>` : ''}${K.ic('chev')}</button>`).join('')}
      <button class="more-row out" data-go="out"><span class="mr-ic">${K.ic('logout')}</span><span class="grow">Sign out</span></button></div>`);
    m.el.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => {
      m.close();
      if (b.dataset.go === 'out') { staffLogout(); return; }
      tab = b.dataset.go; location.hash = tab; show();
    });
  }

  // Phones: tables become cards (each value labelled with its column), and long notes fold to two lines.
  function fitPhone(main) {
    if (!main) return;
    main.querySelectorAll('table:not(.fitted)').forEach((t) => {
      t.classList.add('fitted', 'cards');
      const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      t.querySelectorAll('tbody tr').forEach((tr) => {
        const tds = [...tr.children];
        if (tds.length === 1) { tds[0].classList.add('c-empty'); return; }
        tds.forEach((td, i) => {
          td.dataset.label = heads[i] || '';
          if (i === 0) td.classList.add('c-head');
          else if (!heads[i] && td.querySelector('button, a.btn')) td.classList.add('c-actions');
          else if (td.querySelector('input[type=text], input:not([type])') || td.textContent.trim().length > 34) td.classList.add('c-wide');
        });
      });
    });
    main.querySelectorAll('p.muted:not(.folded)').forEach((p) => {
      p.classList.add('folded');
      if (p.textContent.trim().length < 110 || p.closest('.card, table, .kpi')) return;
      p.classList.add('fold');
      const more = document.createElement('button'); more.type = 'button'; more.className = 'fold-btn'; more.textContent = 'More';
      more.onclick = () => { const open = p.classList.toggle('open'); more.textContent = open ? 'Less' : 'More'; };
      p.after(more);
    });
    ['save', 'saveR', 'saveG'].forEach((id) => { const b = main.querySelector('#' + id); if (b) b.classList.add('save-sticky'); });
  }

  const badge = (s) => `<span class="badge ${({ approved: 'ok', completed: 'ok', paid: 'ok', pending: 'warn', sending: 'warn', failed: 'bad', requested: 'warn', accepted: 'warn', arrived: 'warn', in_progress: 'warn', suspended: 'bad', rejected: 'bad', cancelled: 'bad', no_drivers: 'bad' })[s] || ''}">${K.esc(String(s).replace('_', ' '))}</span>`;

  async function overview(main) {
    await refreshCounts();
    const s = stats;
    main.innerHTML = `
      <h1>Today in Kampala</h1>
      ${s.openSos ? `<div class="sos-live">🚨 ${s.openSos} open SOS alert${s.openSos > 1 ? 's' : ''}. <a href="#safety" style="color:#fff">Review now</a></div>` : ''}
      <div class="kpis">
        <div class="kpi"><span class="small muted">Trips (24h)</span><b>${s.today.trips}</b></div>
        <div class="kpi"><span class="small muted">Rider spend (24h)</span><b>${K.ugx(s.today.gmv)}</b></div>
        <div class="kpi"><span class="small muted">Flytte revenue (24h)</span><b>${K.ugx(s.today.revenue)}</b></div>
        ${s.fees ? `<div class="kpi"><span class="small muted">Payment fees (24h)</span><b>${K.ugx(s.fees.inToday + s.fees.outToday)}</b><span class="small muted">charged by Relworx</span></div>` : ''}
        <div class="kpi"><span class="small muted">Drivers online</span><b>${s.onlineDrivers}</b><span class="small muted">of ${s.drivers} approved</span></div>
        <div class="kpi"><span class="small muted">Live trips</span><b>${s.activeTrips}</b></div>
        <div class="kpi"><span class="small muted">Riders</span><b>${s.riders}</b></div>
      </div>
      ${nightShareBlock(s.nightShare)}
      <h2>Live map</h2>
      <p class="small muted">Black vehicles are free drivers, gold markers are drivers on a trip, white circles are riders waiting.</p>
      <div id="liveMap"></div>
      <h2 style="margin-top:24px">All time</h2>
      <div class="kpis">
        <div class="kpi"><span class="small muted">Completed trips</span><b>${s.allTime.trips}</b></div>
        <div class="kpi"><span class="small muted">Rider spend</span><b>${K.ugx(s.allTime.gmv)}</b></div>
        <div class="kpi"><span class="small muted">Flytte revenue</span><b>${K.ugx(s.allTime.revenue)}</b></div>
        ${s.fees ? `<div class="kpi"><span class="small muted">Payment fees</span><b>${K.ugx(s.fees.inAll + s.fees.outAll)}</b><span class="small muted">${K.ugx(s.fees.inAll)} on payments${s.fees.inAmount ? ` (${(100 * s.fees.inAll / s.fees.inAmount).toFixed(1)}%)` : ''} · ${K.ugx(s.fees.outAll)} on payouts${s.fees.unknown ? ` · ${s.fees.unknown} still being checked` : ''}</span></div>
        <div class="kpi"><span class="small muted">Revenue after fees</span><b>${K.ugx(s.allTime.revenue - s.fees.inAll - s.fees.outAll)}</b></div>` : ''}
        ${s.byService.map((x) => `<div class="kpi"><span class="small muted">${K.SERVICE_LABEL[x.service] || x.service}</span><b>${x.trips}</b><span class="small muted">${K.ugx(x.gmv)}</span></div>`).join('')}
      </div>`;
    liveMap = K.map('liveMap', K.KAMPALA, 12);
    liveLayer = L.layerGroup().addTo(liveMap);
    await loadLive();
    liveTimer = setInterval(loadLive, 5000);
  }

  // Night-trip sharing: whether SMS is set up, and what went out since Monday (Kampala time).
  function nightShareBlock(n) {
    if (!n) return '';
    const w = n.week || {};
    const state = n.sms === 'live' ? `<b style="color:var(--go)">SMS is on</b><span class="small muted">EgoSMS keys are set${n.senderId ? ' · own sender ID' : ' · default sender'}</span>`
      : n.sms === 'demo' ? '<b>Test mode</b><span class="small muted">Local server: texts are printed in the log</span>'
      : '<b style="color:var(--stop)">SMS is off</b><span class="small muted">Add EGOSMS_USERNAME and EGOSMS_PASSWORD in Railway. Riders get a one-tap WhatsApp send meanwhile.</span>';
    return `<h2 style="margin-top:24px">Night-trip sharing</h2>
      <div class="kpis" id="nightShareKpis">
        <div class="kpi"><span class="small muted">Texts</span>${state}</div>
        <div class="kpi"><span class="small muted">Sent by SMS this week</span><b>${w.sms || 0}</b></div>
        <div class="kpi"><span class="small muted">Offered on WhatsApp this week</span><b>${w.whatsapp || 0}</b><span class="small muted">${w.opened || 0} opened by the rider</span></div>
        <div class="kpi"><span class="small muted">Failed this week</span><b>${w.failed || 0}</b></div>
      </div>`;
  }

  async function loadLive() {
    if (!liveLayer) return;
    const live = await K.api('/admin/live').catch(() => null);
    if (!live || !document.getElementById('liveMap')) return;
    liveLayer.clearLayers();
    live.drivers.forEach((d) => L.marker([d.lat, d.lng], { icon: d.busy ? K.divIcon('<div style="width:16px;height:16px;border-radius:50%;background:#F2B544;border:3px solid #073B42"></div>', [16, 16]) : K.divIcon(`<div class="veh" style="width:30px;height:30px">${d.vehicle === 'car' ? '<svg viewBox="0 0 40 40" style="width:26px;height:26px"><rect x="12.5" y="4" width="15" height="32" rx="6" fill="#141414" stroke="#fff" stroke-width="1.6"/></svg>' : '<svg viewBox="0 0 40 40" style="width:26px;height:26px"><rect x="17" y="3" width="6" height="34" rx="3" fill="#141414" stroke="#fff" stroke-width="1.4"/><circle cx="20" cy="21" r="5.5" fill="#F2B544" stroke="#141414" stroke-width="1.8"/></svg>'}</div>`, [30, 30]) }).bindPopup(`<b>${K.esc(d.name)}</b><br>${K.esc(d.plate)}<br>${d.busy ? 'On a trip' : 'Free'}`).addTo(liveLayer));
    live.trips.filter((t) => t.status === 'requested').forEach((t) => L.marker([t.pickup.lat, t.pickup.lng], { icon: K.divIcon('<div class="pin-ci" style="background:#fff;border-color:#000"></div>', [16, 16]) }).bindPopup(`Trip #${t.id} · ${K.esc(t.rider.name)} · waiting`).addTo(liveLayer));
  }

  async function drivers(main) {
    const list = await K.api('/admin/drivers');
    main.innerHTML = `<div class="row" style="align-items:flex-end;margin-bottom:6px"><div class="grow"><h1 style="margin:0">Drivers</h1>
        <p class="muted" style="margin:6px 0 0">Drivers apply in the Driver app and upload their documents. Check them here before approving, or add a driver you’ve met in person.</p></div>
        ${can('drivers.manage') ? `<button class="btn btn-primary" id="addDriver" style="flex:none">${K.ic('plus')} Add driver</button>` : ''}</div>
      <div class="table-wrap" style="margin-top:16px"><table><thead><tr><th>Driver</th><th>Vehicle</th><th>Permit</th><th>Trips</th><th>Rating</th><th title="Last 30 days: requests accepted · trips cancelled by the driver">Accept · cancel</th><th>Balance</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((d) => `<tr><td><button class="link-btn" data-person="${d.id}"><b>${K.esc(d.name)}</b></button><br><span class="small muted">${K.esc(K.prettyPhone(d.phone))}</span></td>
        <td>${K.vehicleEmoji(d.vehicleType)} <span class="plate-tag">${K.esc(d.plate)}</span><br><span class="small muted">${K.esc(d.vehicle)}</span>${d.samePlate ? `<br><span class="badge warn" title="${K.esc(who(d.samePlate))}">Plate used twice</span>` : ''}</td>
        <td>${K.esc(d.licenseNo)}${expiryTag(d.nextExpiry)}</td><td>${d.trips}</td><td>${d.rating ? '★ ' + d.rating : '—'}</td>
        <td>${d.acceptanceRate == null ? '<span class="muted">—</span>' : `${d.acceptanceRate}% / ${d.cancellationRate ?? 0}%`}</td>
        <td>${d.balance < 0 ? `<span style="color:var(--stop)">${K.ugx(d.balance)}</span><br><span class="tiny muted">owes commission</span>` : K.ugx(d.balance)}</td><td>${badge(d.status)}</td>
        <td style="white-space:nowrap">${can('drivers.docs') ? `<button class="btn btn-sm" data-docs="${d.id}" data-name="${K.esc(d.name)}" data-status="${d.status}" data-plate="${K.esc(d.plate)}" data-veh="${K.esc(d.vehicle)}" data-woman="${d.woman ? 1 : ''}" data-school="${d.school ? 1 : ''}">${d.status === 'pending' ? 'Check & approve' : 'Documents'} (${d.docs || 0}/${d.docsNeeded})</button>` : ''}
        ${!can('drivers.manage') ? '' : d.status !== 'approved' ? `<button class="btn btn-primary btn-sm" data-id="${d.id}" data-s="approved">Approve</button>` : `<button class="btn btn-sm" data-id="${d.id}" data-s="suspended">Suspend</button>`}
        ${can('users.password') ? `<button class="btn btn-ghost btn-sm" data-pw="${d.id}" data-name="${K.esc(d.name)}">Reset password</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No drivers yet. Click “Add driver” after you’ve met and checked them.</td></tr>'}
      </tbody></table></div>`;
    main.querySelectorAll('[data-s]').forEach((b) => b.onclick = async () => {
      const out = await decide(b.dataset.id, { status: b.dataset.s }); if (!out) return;
      K.toast(`Driver ${b.dataset.s}${told(out)}`); await refreshCounts(); show();
    });
    bindReset(main); bindPeople(main);
    if (K.$('#addDriver')) K.$('#addDriver').onclick = addDriver;
    main.querySelectorAll('[data-docs]').forEach((b) => b.onclick = () => showDocs(b.dataset.docs, b.dataset.name, b.dataset.status, { plate: b.dataset.plate, vehicle: b.dataset.veh, woman: !!b.dataset.woman, school: !!b.dataset.school, ...(({ samePlate, rejectNote }) => ({ samePlate, rejectNote }))(list.find((x) => String(x.id) === b.dataset.docs) || {}) }));
  }

  const who = (list) => list.map((x) => `${x.name} (${x.status === 'pending' ? 'waiting for approval' : x.status})`).join(', ');
  const told = (out) => (out.texted === undefined ? '' : out.texted ? '. They’ve been sent an SMS.' : '. The SMS didn’t go through, so please call them.');
  // Approve, reject or pause. If another driver has the same plate, the team decides whether they share the vehicle.
  async function decide(id, body) {
    try { return await K.api(`/admin/drivers/${id}/status`, body); }
    catch (e) {
      if (e.code === 'SAME_PLATE' && confirm(`${e.message} Approve only if they share this vehicle. Approve?`)) return decide(id, { ...body, samePlateOk: true });
      if (e.code !== 'SAME_PLATE') K.toast(e.message, 6000);
      return null;
    }
  }
  const REASONS = ['Your face isn’t clear in the profile photo.', 'The National ID photo isn’t clear.', 'The driving permit photo isn’t clear.', 'The vehicle photos aren’t clear.', 'The number plate doesn’t match the vehicle photo.'];

  function expiryTag(day) {
    if (!day) return '';
    const days = Math.round((Date.parse(day) - Date.parse(new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10))) / 86400e3);
    if (days < 0) return `<br><span class="badge bad">Document expired ${day}</span>`;
    if (days <= 30) return `<br><span class="badge warn">Expires in ${days} day${days === 1 ? '' : 's'}</span>`;
    return `<br><span class="tiny muted">Next expiry ${day}</span>`;
  }

  // Photo & plate checks: changes drivers asked for, and riders' reports that something didn't match.
  async function checks(main) {
    const [changes, reports] = await Promise.all([K.api('/admin/changes'), K.api('/admin/reports')]);
    const img = (src, cap) => `<figure>${src ? `<a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="${K.esc(cap)}" loading="lazy" decoding="async"></a>` : '<div class="noimg">None</div>'}<figcaption>${K.esc(cap)}</figcaption></figure>`;
    const veh = (v) => `<b class="plate-tag">${K.esc(v.plate || '—')}</b><br><span class="small muted">${K.esc([v.vehicleColor, v.vehicleMake].filter(Boolean).join(' ') || '—')}</span>`;
    const open = reports.filter((r) => !r.resolved), done = reports.filter((r) => r.resolved);
    main.innerHTML = `<h1>Photo & plate checks</h1>
      <p class="muted" style="max-width:760px">Drivers can’t change their photo or number plate on their own. Check each request against their ID, permit and vehicle photo. Riders keep seeing the approved details until you approve.</p>
      <h2 style="margin-top:22px">Waiting for you (${changes.length})</h2>
      ${changes.length ? changes.map((c) => `<div class="check-card" data-c="${c.id}">
          <div class="cc-head"><span><b>${K.esc(c.driver.name)}</b> <span class="small muted">${K.esc(c.driver.phone)} · ${K.when(c.at)}</span></span><span class="badge warn">${c.kind === 'photo' ? (c.driver.status === 'approved' ? 'New profile photo' : 'Sign-up photo') : 'Vehicle / plate change'}</span></div>
          ${c.kind === 'photo'
            ? `<div class="doc-thumbs four">${img(c.current.photo, 'Approved photo')}${img(c.requested.photo, 'New photo')}${img(c.compare.national_id, 'National ID')}${img(c.compare.license, 'Driving permit')}</div>
               <p class="small muted">Approve only if the new photo is clearly the same person as on the ID and permit.</p>`
            : `<div class="veh-compare"><div><span class="small muted">Now</span><br>${veh(c.current)}</div><div class="arrow">→</div><div><span class="small muted">Asked for</span><br>${veh(c.requested)}</div></div>
               <div class="doc-thumbs">${img(c.current.photo, 'Current vehicle photo')}${img(c.requested.photo, 'New vehicle photo (live)')}</div>
               <p class="small muted">Approve only if the plate in the new photo is readable and matches what they typed. Check the registration if anything looks off.</p>${c.samePlate ? `<p class="review-note pending"><span><b>Plate used twice</b>${K.esc(who(c.samePlate))}. Approve only if they share this vehicle.</span></p>` : ''}`}
          <div class="row" style="gap:8px;flex-wrap:wrap"><input class="fill" data-note placeholder="Reason, if you reject (the driver sees this)" maxlength="200" style="min-width:220px">
            <button class="btn btn-danger-soft" data-dec="reject">Reject</button><button class="btn btn-primary" data-dec="approve">Approve</button></div>
        </div>`).join('') : '<div class="card muted">Nothing waiting.</div>'}
      <h2 style="margin-top:28px">Reports from riders (${open.length} open)</h2>
      <p class="muted" style="max-width:760px">When riders report the wrong face or number plate, the driver is paused automatically after the number set in Driver rules (different riders, last 30 days).</p>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Report</th><th>Driver</th><th>Rider</th><th>Reports (30 days)</th><th></th></tr></thead><tbody>
        ${[...open, ...done].map((r) => `<tr class="${r.resolved ? 'faded' : ''}"><td>${K.when(r.at)}<br><span class="small muted">Trip #${r.tripId}</span></td>
          <td><b>${K.esc(r.label)}</b>${r.note ? `<br><span class="small">“${K.esc(r.note)}”</span>` : ''}</td>
          <td>${K.esc(r.driver.name)}<br><span class="plate-tag">${K.esc(r.driver.plate)}</span> ${badge(r.driver.status)}</td>
          <td>${K.esc(r.rider)}</td><td>${r.reports30}</td>
          <td style="white-space:nowrap">${r.resolved ? `<span class="small muted">${r.dismissed ? 'Not a problem' : 'Confirmed'}</span>`
            : `<button class="btn btn-sm" data-rep="${r.id}" data-act="confirm">Confirmed</button><button class="btn btn-ghost btn-sm" data-rep="${r.id}" data-act="dismiss">Not a problem</button>`}
            ${r.driver.status === 'approved' ? `<button class="btn btn-danger-soft btn-sm" data-drv="${r.driver.id}" data-s="suspended">Pause driver</button>` : r.driver.status === 'suspended' ? `<button class="btn btn-sm" data-drv="${r.driver.id}" data-s="approved">Reactivate</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No reports.</td></tr>'}
      </tbody></table></div>`;
    main.querySelectorAll('[data-c]').forEach((card) => card.querySelectorAll('[data-dec]').forEach((b) => b.onclick = async () => {
      const note = card.querySelector('[data-note]').value.trim();
      if (b.dataset.dec === 'reject' && !note) { K.toast('Write the reason first, so the driver can fix it.'); card.querySelector('[data-note]').focus(); return; }
      try { await K.api(`/admin/changes/${card.dataset.c}`, { decision: b.dataset.dec, note }); K.toast(b.dataset.dec === 'approve' ? 'Approved. Riders see it from now on.' : 'Rejected. The driver has been told why.'); await refreshCounts(); show(); }
      catch (e) { K.toast(e.message); }
    }));
    main.querySelectorAll('[data-rep]').forEach((b) => b.onclick = async () => { await K.api(`/admin/reports/${b.dataset.rep}`, { action: b.dataset.act }); await refreshCounts(); show(); });
    main.querySelectorAll('[data-drv]').forEach((b) => b.onclick = async () => { await K.api(`/admin/drivers/${b.dataset.drv}/status`, { status: b.dataset.s }); K.toast(b.dataset.s === 'approved' ? 'Driver reactivated' : 'Driver paused'); show(); });
  }

  // Driver rules: waiting time, no-show fee, cash commission limit, heading home, next trips, bonuses.
  async function driverRules(main) {
    const s = await K.api('/admin/settings');
    const d = s.drivers, bonuses = s.bonuses.slice();
    const draw = () => {
      main.innerHTML = `<h1>Driver rules</h1>
        <p class="muted" style="max-width:720px">These protect drivers and keep commission collected. Changes apply to new trips straight away.</p>
        <div class="kpis" style="max-width:720px">
          <div><label for="fw">Free waiting at pickup (min)</label><input id="fw" type="number" min="0" max="30" value="${d.freeWaitMin}"></div>
          <div><label for="nf">No-show fee to driver (UGX)</label><input id="nf" type="number" min="0" step="500" value="${d.noShowFee}"></div>
          <div><label for="cf">Late cancellation fee to driver (UGX)</label><input id="cf" type="number" min="0" step="500" value="${d.cancelFee}"></div>
          <div><label for="cg">Free cancellation after a driver accepts (minutes)</label><input id="cg" type="number" min="0" max="30" value="${d.cancelGraceMin}"></div>
          <div><label for="dlb">Boda: pause cash trips when owed (UGX)</label><input id="dlb" type="number" min="0" step="500" value="${d.debtBoda}"></div>
          <div><label for="dlc">Car &amp; Comfort: pause cash trips when owed (UGX)</label><input id="dlc" type="number" min="0" step="500" value="${d.debtCar}"></div>
          <div><label for="dln">New drivers: pause cash trips when owed (UGX)</label><input id="dln" type="number" min="0" step="500" value="${d.debtNew}"></div>
          <div><label for="dld">A driver counts as new for (days after approval)</label><input id="dld" type="number" min="0" max="90" value="${d.newDays}"></div>
          <div><label for="hh">Heading home uses per day</label><input id="hh" type="number" min="0" max="10" value="${d.headingHomePerDay}"></div>
          <div><label for="rd">Document reminder (days before)</label><input id="rd" type="number" min="1" max="90" value="${d.docReminderDays}"></div>
          <div><label for="mp">Pause driver after reports of wrong face or plate</label><input id="mp" type="number" min="0" max="20" value="${d.mismatchPauseReports}"></div>
          <div><label><input type="checkbox" id="qn" ${d.queueNext ? 'checked' : ''} style="width:auto"> Line up the next trip near drop-off</label></div>
          <div><label><input type="checkbox" id="sd" ${d.showDestination !== false ? 'checked' : ''} style="width:auto"> Show the destination before a driver accepts</label>
            <span class="small muted" style="display:block">Off: drivers see only the trip length until they accept. Fewer drivers skip short or out-of-the-way trips, but some may cancel after accepting.</span></div>
        </div>
        <p class="small muted" style="max-width:720px">Reports count different riders in the last 30 days; 0 means never pause automatically. The no-show fee is taken from the rider’s wallet only when it covers it. Set the cash limit to 0 to never pause cash trips. Set heading home to 0 to switch it off.</p>
        <h2 style="margin-top:26px">Bonuses</h2>
        <p class="muted" style="max-width:720px">Flytte pays these into the driver’s balance as soon as the target is reached, once per day or week (Kampala time). Drivers see their progress on the home screen.</p>
        <div class="table-wrap" style="max-width:820px"><table><thead><tr><th>Name drivers see</th><th>Trips</th><th>Reward (UGX)</th><th>Every</th><th>On</th><th></th></tr></thead><tbody>
          ${bonuses.map((b, i) => `<tr data-i="${i}"><td><input data-f="title" maxlength="60" value="${K.esc(b.title)}"></td>
            <td><input data-f="trips" type="number" min="1" max="200" value="${b.trips}" style="width:80px"></td>
            <td><input data-f="reward" type="number" min="0" step="500" value="${b.reward}" style="width:110px"></td>
            <td><select data-f="period"><option value="day" ${b.period === 'day' ? 'selected' : ''}>Day</option><option value="week" ${b.period === 'week' ? 'selected' : ''}>Week</option></select></td>
            <td><input data-f="active" type="checkbox" ${b.active ? 'checked' : ''} style="width:auto"></td>
            <td><button class="btn btn-ghost btn-sm" data-del="${i}">Remove</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No bonuses yet.</td></tr>'}
        </tbody></table></div>
        <button class="btn btn-sm" id="addB" style="margin:10px 0 22px" ${bonuses.length >= 10 ? 'disabled' : ''}>${K.ic('plus', 'sm')} Add bonus</button><br>
        <button class="btn btn-primary" id="saveR">Save driver rules</button>`;
      const read = () => main.querySelectorAll('tr[data-i]').forEach((tr) => {
        const b = bonuses[+tr.dataset.i];
        tr.querySelectorAll('[data-f]').forEach((x) => { b[x.dataset.f] = x.type === 'checkbox' ? x.checked : x.type === 'number' ? +x.value : x.value; });
      });
      K.$('#addB').onclick = () => { read(); bonuses.push({ title: 'Complete 10 trips today', trips: 10, reward: 5000, period: 'day', active: false }); draw(); };
      main.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { read(); bonuses.splice(+b.dataset.del, 1); draw(); });
      K.$('#saveR').onclick = async () => {
        read();
        try {
          const out = await K.api('/admin/settings', { drivers: { freeWaitMin: +K.$('#fw').value, noShowFee: +K.$('#nf').value, cancelFee: +K.$('#cf').value, cancelGraceMin: +K.$('#cg').value, debtBoda: +K.$('#dlb').value, debtCar: +K.$('#dlc').value, debtNew: +K.$('#dln').value, newDays: +K.$('#dld').value, headingHomePerDay: +K.$('#hh').value, docReminderDays: +K.$('#rd').value, mismatchPauseReports: +K.$('#mp').value, queueNext: K.$('#qn').checked, showDestination: K.$('#sd').checked }, bonuses }, 'PUT');
          Object.assign(d, out.drivers); bonuses.splice(0, bonuses.length, ...out.bonuses);
          K.toast('Driver rules saved.'); draw();
        } catch (e) { K.toast(e.message); }
      };
    };
    draw();
  }

  // Approving a driver: their photo next to the National ID and permit, and the plate they typed
  // next to the vehicle photo. Approving the driver approves the photo and plate too.
  async function showDocs(id, name, status, veh = {}) {
    const m = K.modal(`<h2>${K.esc(name)}</h2><div class="doc-thumbs"><i class="sk" style="height:180px"></i><i class="sk" style="height:180px"></i></div>`);
    m.el.classList.add('wide-modal');
    try {
      const docs = await K.api(`/admin/drivers/${id}/documents`);
      const by = (k) => docs.find((d) => d.kind === k && d.pending) || docs.find((d) => d.kind === k);
      const fig = (d, cap) => `<figure>${d ? `<a href="${d.url}" target="_blank" rel="noopener"><img src="${d.url}" alt="${K.esc(cap)}" loading="lazy" decoding="async"></a>` : '<div class="noimg">Not uploaded</div>'}<figcaption>${K.esc(cap)}${d ? `<br><span class="muted" style="font-weight:500">${K.when(d.at)}</span>` : ''}</figcaption></figure>`;
      const photo = by('photo');
      m.el.innerHTML = `<h2>${K.esc(name)}</h2>
        <h3 style="margin:10px 0 6px">Is this the same person?</h3>
        <div class="doc-thumbs four">${fig(photo, photo && photo.pending ? 'Profile photo (to check)' : 'Profile photo')}${fig(by('national_id'), 'National ID')}${fig(by('license'), 'Driving permit')}${fig(by('insurance'), 'Insurance (optional)')}</div>
        <h3 style="margin:14px 0 6px">Does the plate match?</h3>
        <div class="veh-compare"><div><span class="small muted">Typed at sign-up</span><br><b class="plate-tag">${K.esc(veh.plate || '—')}</b><br><span class="small muted">${K.esc(veh.vehicle || '')}</span></div>
          <div class="doc-thumbs" style="flex:1;max-width:520px">${fig(by('vehicle'), 'Vehicle front')}${fig(by('vehicle_back'), 'Vehicle back')}</div></div>
        ${veh.samePlate ? `<p class="review-note pending"><span><b>Plate used twice</b>${K.esc(who(veh.samePlate))}. Approve only if they share this vehicle.</span></p>` : ''}
        ${veh.rejectNote && status !== 'approved' ? `<p class="small"><b>${status === 'rejected' ? 'Rejected' : 'Rejected before, now sent again'}:</b> ${K.esc(veh.rejectNote)}</p>` : ''}
        <p class="small muted">${status !== 'approved' ? 'Approve only if the photo is clearly the person on the ID and permit, and the plate in the vehicle photo is the one typed. Approving the driver approves their photo and plate.' : 'This driver is approved. Photo and plate changes come to Photo & plate checks.'}</p>
        <label class="row" style="gap:8px;align-items:flex-start;margin-top:12px;font-weight:600"><input type="checkbox" id="wd" ${veh.woman ? 'checked' : ''} style="width:auto;margin-top:3px">
          <span>Woman driver<br><span class="small muted" style="font-weight:400">Gets requests from riders who ask for a woman driver. Tick only when the ID confirms it.</span></span></label>
        <label class="row" style="gap:8px;align-items:flex-start;margin-top:10px;font-weight:600"><input type="checkbox" id="sd" ${veh.school ? 'checked' : ''} style="width:auto;margin-top:3px">
          <span>Vetted for school runs<br><span class="small muted" style="font-weight:400">Can carry children on school runs. Tick only after a police check, two references and a meeting with the driver.</span></span></label>
        <form id="why" hidden style="margin-top:14px"><label for="rn">What should they fix? The driver sees this.</label>
          <input id="rn" maxlength="200" autocomplete="off">${K.picks(REASONS, 'rn', 'Common reasons')}
          <p class="error" role="alert"></p><button class="btn btn-danger-soft btn-block" type="submit">Reject and tell the driver</button><button class="btn btn-block" type="button" data-back style="margin-top:8px">Cancel</button></form>
        <div class="row" style="margin-top:14px" id="acts">
          ${status !== 'approved' ? `<button class="btn btn-danger-soft fill" data-st="rejected">Reject</button><button class="btn btn-primary fill" data-st="approved">Approve driver</button>` : '<button class="btn fill" data-close>Close</button>'}
        </div>`;
      K.$('#wd', m.el).onchange = async (e) => {
        try { await K.api(`/admin/drivers/${id}/woman`, { woman: e.target.checked }); K.toast(e.target.checked ? 'Marked as a woman driver' : 'No longer marked as a woman driver'); }
        catch (err) { e.target.checked = !e.target.checked; K.toast(err.message); }
      };
      K.$('#sd', m.el).onchange = async (e) => {
        try { await K.api(`/admin/drivers/${id}/school`, { school: e.target.checked }); K.toast(e.target.checked ? 'Vetted for school runs' : 'No longer on school runs'); }
        catch (err) { e.target.checked = !e.target.checked; K.toast(err.message); }
      };
      m.el.querySelectorAll('[data-st]').forEach((b) => b.onclick = async () => {
        if (b.dataset.st === 'rejected') { why.hidden = false; K.$('#acts', m.el).classList.add('hidden'); why.rn.focus(); return; }
        const out = await decide(id, { status: 'approved' }); if (!out) return;
        m.close(); K.toast(`Driver approved${told(out)}`, 5000); await refreshCounts(); show();
      });
      const why = K.$('#why', m.el); K.bindPicks(why);
      why.oninput = () => { why.querySelector('.error').textContent = ''; };
      why.querySelector('[data-back]').onclick = () => { why.hidden = true; K.$('#acts', m.el).classList.remove('hidden'); };
      why.onsubmit = async (e) => {
        e.preventDefault(); const note = why.rn.value.trim();
        if (!note) { why.querySelector('.error').textContent = 'Write the reason, so the driver can fix it.'; why.rn.focus(); return; }
        const out = await decide(id, { status: 'rejected', note }); if (!out) return;
        m.close(); K.toast(`Driver rejected${told(out)}`, 5000); await refreshCounts(); show();
      };
    } catch (e) { m.el.innerHTML = `<p class="error">${K.esc(e.message)}</p>`; }
  }

  function addDriver() {
    const m = K.modal(`<h2>Add a driver</h2>
      <p class="muted small">Only add drivers whose permit, logbook and National ID you’ve checked. Give them the phone and password to sign in to the Driver app at <b>${location.origin}/driver</b>.</p>
      <form id="df" novalidate>
        <label for="d-name">Full name</label><input id="d-name" name="name" required>
        <div class="row"><div class="fill"><label for="d-phone">Phone</label><input id="d-phone" name="phone" type="tel" placeholder="0772 123456" required></div>
          <div class="fill"><label for="d-pw">Starting password</label><input id="d-pw" name="password" minlength="6" required></div></div>
        <div class="row"><div class="fill"><label for="d-vt">Vehicle</label><select id="d-vt" name="vehicleType"><option value="boda">Boda boda</option><option value="car">Car</option></select></div>
          <div class="fill"><label for="d-plate">Number plate</label><input id="d-plate" name="plate" placeholder="UFA 123X" required></div></div>
        <div class="row"><div class="fill"><label for="d-make">Make and model</label><input id="d-make" name="vehicleMake" placeholder="Bajaj Boxer"></div>
          <div class="fill"><label for="d-color">Colour</label><input id="d-color" name="vehicleColor" placeholder="Red"></div></div>
        <div class="row"><div class="fill"><label for="d-lic">Driving permit no.</label><input id="d-lic" name="licenseNo" required></div>
          <div class="fill"><label for="d-momo">Mobile Money for payouts</label><input id="d-momo" name="momoNumber" type="tel" placeholder="Same as phone"></div></div>
        <p class="error" id="err"></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Add driver</button>
      </form>`);
    const f = K.$('#df', m.el);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(f).entries());
      try { const out = await K.api('/admin/drivers', data); m.close(); K.toast(`${data.name} added. They can sign in to the Driver app now.${out.samePlate ? ` The same plate is used by ${who(out.samePlate)}.` : ''}`, out.samePlate ? 8000 : undefined); await refreshCounts(); show(); }
      catch (ex) { K.$('#err', m.el).textContent = ex.message; }
    };
  }

  function bindReset(root) {
    root.querySelectorAll('[data-pw]').forEach((b) => b.onclick = () => {
      const m = K.modal(`<h2>Reset password</h2><p class="muted small">Set a new password for <b>${K.esc(b.dataset.name)}</b> and tell them in person or by phone.</p>
        <label for="np">New password</label><input id="np" minlength="6" autocomplete="off">
        <p class="error" id="err"></p><button class="btn btn-primary btn-block btn-lg" id="go">Save password</button>`);
      K.$('#go', m.el).onclick = async () => {
        try { await K.api(`/admin/users/${b.dataset.pw}/password`, { password: K.$('#np', m.el).value }); m.close(); K.toast('Password updated'); }
        catch (ex) { K.$('#err', m.el).textContent = ex.message; }
      };
    });
  }

  async function riders(main) {
    const list = await K.api('/admin/riders');
    main.innerHTML = `<h1>Riders</h1><div class="table-wrap"><table><thead><tr><th>Rider</th><th>Joined</th><th>Trips</th><th>Wallet</th><th></th></tr></thead><tbody>
      ${list.map((u) => `<tr><td><button class="link-btn" data-person="${u.id}"><b>${K.esc(u.name)}</b></button><br><span class="small muted">${K.esc(K.prettyPhone(u.phone))}</span></td><td>${K.when(u.created_at)}</td><td>${u.trips}</td><td>${K.ugx(u.wallet_balance)}</td>
        <td style="white-space:nowrap">${can('riders.block') ? `<button class="btn btn-sm ${u.blocked ? '' : 'btn-ghost'}" data-id="${u.id}" data-b="${!u.blocked}">${u.blocked ? 'Unblock' : 'Block'}</button>` : ''}
        ${can('users.password') ? `<button class="btn btn-ghost btn-sm" data-pw="${u.id}" data-name="${K.esc(u.name)}">Reset password</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No riders yet.</td></tr>'}
      </tbody></table></div>`;
    main.querySelectorAll('[data-b]').forEach((b) => b.onclick = async () => {
      if (b.dataset.b === 'true' && !confirm('Block this rider? They will not be able to book.')) return;
      await K.api(`/admin/users/${b.dataset.id}/block`, { blocked: b.dataset.b === 'true' }); show();
    });
    bindReset(main); bindPeople(main);
  }

  async function trips(main) {
    const list = await K.api('/admin/trips');
    main.innerHTML = `<h1>Trips</h1><p class="muted">The latest 100 trips. To find an older one, use <a href="#find">Find</a> with its number.</p>
      <div class="table-wrap"><table><thead><tr><th>Trip</th><th>Route</th><th>Rider</th><th>Driver</th><th>Fare</th><th>Paid</th><th></th></tr></thead><tbody>
      ${list.map(tripRow).join('') || '<tr><td colspan="7" class="muted">No trips yet.</td></tr>'}
      </tbody></table></div>`;
    bindTrips(main);
  }
  const LIVE_ST = ['scheduled', 'requested', 'accepted', 'arrived', 'in_progress'];
  // A trip row with its actions: refund (finance, support up to the limit) and cancel a stuck trip (operations).
  function tripRow(t) {
    const acts = [
      can('refund') && t.paymentMethod !== 'business' && (t.status === 'completed' || (t.status === 'cancelled' && t.cancelFee)) ? `<button class="btn btn-sm" data-refund="${t.id}">Refund</button>` : '',
      can('trips.manage') && LIVE_ST.includes(t.status) ? `<button class="btn btn-danger-soft btn-sm" data-cancel="${t.id}">Cancel trip</button>` : '',
    ].join(' ');
    return `<tr><td><span class="trip-id"><b>#${t.id}</b> · ${K.SERVICE_LABEL[t.service]}</span> ${badge(t.status)}<br><span class="small muted">${K.when(t.createdAt)}</span></td>
        <td class="small">${K.esc(t.pickup.address)} → ${K.esc(t.drop.address)}<br><span class="muted">${t.distanceKm.toFixed(1)} km</span></td>
        <td class="small">${K.esc(t.rider.name)}<br><span class="muted">${K.esc(K.prettyPhone(t.rider.phone))}</span></td><td class="small">${t.driver ? K.esc(t.driver.name) + '<br><span class="plate-tag">' + K.esc(t.driver.plate) + '</span>' : '—'}</td>
        <td><b>${K.ugx(t.fare)}</b><br><span class="small muted">Flytte ${K.ugx(t.commission)}</span></td><td class="small">${K.PAY_LABEL[t.paymentMethod] || K.esc(t.paymentMethod)}<br>${badge(t.paymentStatus)}${t.refunded ? `<br><span class="muted">Refunded ${K.ugx(t.refunded)}</span>` : ''}</td>
        <td style="white-space:nowrap">${acts}</td></tr>`;
  }

  async function pricing(main) {
    const s = await K.api('/admin/settings');
    const ids = Object.keys(s.services);
    main.innerHTML = `<h1>Pricing</h1>
      <p class="muted">Fare = (base + per km × distance + per minute × time in traffic, never below the minimum) × surge. Rounded to the nearest UGX 100 (nearest 500 above UGX 20,000). Default rates are set about 8–10% below Bolt’s Kampala prices.</p>
      <div class="table-wrap"><table class="price"><thead><tr><th>Ride type</th><th>Base</th><th>Per km</th><th>Per min</th><th>Minimum</th><th>Fixed boost ×</th><th>On</th><th>Description riders see</th></tr></thead><tbody>
      ${ids.map((id) => { const v = s.services[id]; return `<tr data-id="${id}"><td>${v.icon} <b>${K.esc(v.name)}</b></td>
        ${['base', 'perKm', 'perMin', 'minFare'].map((f) => `<td><input type="number" min="0" step="50" data-f="${f}" value="${v[f]}" aria-label="${f}"></td>`).join('')}
        <td><input type="number" min="1" max="5" step="0.1" data-f="surge" value="${v.surge}" aria-label="busy multiplier"></td>
        <td><input type="checkbox" data-f="enabled" ${v.enabled ? 'checked' : ''} style="width:auto" aria-label="enabled"></td>
        <td><input type="text" maxlength="60" data-f="blurb" value="${K.esc(v.blurb || '')}" aria-label="${K.esc(v.name)} description" style="min-width:200px"></td></tr>`; }).join('')}
      </tbody></table></div>
      <div class="kpis" style="max-width:720px">
        <div><label for="cp">Flytte commission (%)</label><input id="cp" type="number" min="0" max="50" value="${s.commissionPct}"></div>
        <div><label for="rad">Search radius (km)</label><input id="rad" type="number" min="1" max="30" value="${s.dispatchRadiusKm}"></div>
        <div><label for="to">Seconds to accept</label><input id="to" type="number" min="8" max="60" value="${s.offerTimeoutSec}"></div>
        <div><label for="mw">Min cash out (UGX)</label><input id="mw" type="number" min="0" value="${s.minWithdrawal}"></div>
        <div><label for="cfp">Driver cash-out fee (%)</label><input id="cfp" type="number" min="0" max="10" step="0.1" value="${(s.cashoutFee || {}).pct ?? 3}"></div>
        <div><label for="cff">Plus a fixed cash-out fee (UGX)</label><input id="cff" type="number" min="0" step="50" value="${(s.cashoutFee || {}).fixed ?? 0}"></div>
        <div><label for="cfw">Free cash outs per week</label><input id="cfw" type="number" min="0" max="7" value="${(s.cashoutFee || {}).freePerWeek ?? 0}"></div>
        <div><label for="sf">Fee per extra stop (UGX)</label><input id="sf" type="number" min="0" step="500" value="${s.stopFee}"></div>
        <div><label for="ef">Errand shopping fee (UGX)</label><input id="ef" type="number" min="0" step="500" value="${(s.errand || {}).shopFee ?? 2000}"></div>
        <div><label for="eb">Most a courier spends on one errand (UGX)</label><input id="eb" type="number" min="5000" step="5000" value="${(s.errand || {}).maxBudget ?? 200000}"></div>
        <div><label for="pp">Flytte Pass price (UGX for ${(s.pass || {}).days ?? 30} days)</label><input id="pp" type="number" min="1000" step="500" value="${(s.pass || {}).price ?? 15000}"></div>
        <div><label for="ppc">Flytte Pass discount (% off each ride)</label><input id="ppc" type="number" min="0" max="50" step="1" value="${(s.pass || {}).percent ?? 10}"></div>
        <div><label for="ppm">Flytte Pass most off one ride (UGX)</label><input id="ppm" type="number" min="0" step="500" value="${(s.pass || {}).maxDiscount ?? 3000}"></div>
        <div><label for="ppe">Sell Flytte Pass</label><select id="ppe"><option value="1" ${(s.pass || {}).enabled !== false ? 'selected' : ''}>Yes</option><option value="0" ${(s.pass || {}).enabled === false ? 'selected' : ''}>No</option></select></div>
        <div><label for="bcl">Credit for new business accounts (UGX, 0 = prepaid)</label><input id="bcl" type="number" min="0" step="10000" value="${(s.business || {}).creditLimit ?? 0}"></div>
        <div><label for="sp">Support phone</label><input id="sp" type="tel" value="${K.esc(s.supportPhone || '')}" placeholder="Not set: the company number is used"></div>
      </div>
      <h2 style="margin-top:26px">Dynamic pricing</h2>
      <p class="muted" style="max-width:720px">Like Bolt and Uber, fares rise automatically when an area has more ride requests than free drivers, or when it rains. Increases are gentle, smoothed and capped, and riders always pay the upfront price they accepted. “Fixed boost” above is a manual minimum on top of this.</p>
      <div class="kpis" style="max-width:720px">
        <div><label><input type="checkbox" id="dyn" ${s.dynamic.enabled ? 'checked' : ''} style="width:auto"> Automatic surge</label></div>
        <div><label><input type="checkbox" id="wx" ${s.dynamic.weather ? 'checked' : ''} style="width:auto"> Rain boost (live weather)</label></div>
        <div><label for="sens">Sensitivity (0.05–1)</label><input id="sens" type="number" min="0.05" max="1" step="0.05" value="${s.dynamic.sensitivity}"></div>
        <div><label for="mb">Max boda surge ×</label><input id="mb" type="number" min="1" max="3" step="0.1" value="${s.dynamic.maxBoda}"></div>
        <div><label for="mc">Max car surge ×</label><input id="mc" type="number" min="1" max="3" step="0.1" value="${s.dynamic.maxCar}"></div>
      </div>
      <div class="card" id="live" style="max-width:720px;margin:14px 0">Checking live conditions…</div>
      <div class="row" style="max-width:720px;margin-bottom:18px"><span class="grow small muted">Weather feed wrong or offline? Switch rain on or off by hand.</span>
        <button class="btn btn-sm" data-rain="4">It’s raining</button><button class="btn btn-sm" data-rain="0">Dry</button><button class="btn btn-sm btn-ghost" data-rain="">Use live weather</button></div>
      <button class="btn btn-primary" id="save">Save pricing</button>`;
    const live = async () => {
      try {
        const c = await K.api('/admin/pricing/live');
        const row = (n, x) => `<b>${n}:</b> ×${x.mult}${x.reasons.length ? ' (' + x.reasons.join(', ') + ')' : ''}`;
        K.$('#live').innerHTML = `<b>Central Kampala now</b><br>${row('Boda & parcel', c.boda)} · ${row('Cars', c.car)}<br>
          <span class="small muted">Rain: ${c.rainMm} mm/h${c.raining ? ' (raining)' : ''} · Traffic: ${c.traffic}${c.bodaDebug ? ` · Boda demand ${c.bodaDebug.demand.score.toFixed(1)} vs ${c.bodaDebug.supply} free riders · Car demand ${c.carDebug.demand.score.toFixed(1)} vs ${c.carDebug.supply} free drivers` : ''}</span>`;
      } catch (e) { K.$('#live').textContent = e.message; }
    };
    live();
    main.querySelectorAll('[data-rain]').forEach((b) => b.onclick = async () => {
      await K.api('/admin/pricing/rain', { mm: b.dataset.rain === '' ? null : +b.dataset.rain });
      K.toast(b.dataset.rain === '' ? 'Using live weather' : b.dataset.rain === '0' ? 'Rain boost off' : 'Rain boost on'); live();
    });
    K.$('#save').onclick = async () => {
      // An emptied or impossible box is pointed out, never saved as 0.
      const wrong = [...main.querySelectorAll('input[type=number]')].find((i) => !i.value.trim() || !i.checkValidity() && !i.validity.stepMismatch);
      if (wrong) { wrong.focus(); K.toast(wrong.value.trim() ? wrong.max ? `That number must be between ${wrong.min || 0} and ${wrong.max}.` : `That number must be ${wrong.min || 0} or more.` : 'Fill in this box first.'); return; }
      const num = (x) => +(typeof x === 'string' ? K.$(x) : x).value;
      const services = {};
      main.querySelectorAll('tr[data-id]').forEach((tr) => {
        const o = {};
        tr.querySelectorAll('[data-f]').forEach((i) => { o[i.dataset.f] = i.type === 'checkbox' ? i.checked : i.type === 'text' ? i.value : num(i); });
        services[tr.dataset.id] = o;
      });
      await K.api('/admin/settings', { services, commissionPct: num('#cp'), dispatchRadiusKm: num('#rad'), offerTimeoutSec: num('#to'), minWithdrawal: num('#mw'), cashoutFee: { pct: num('#cfp'), fixed: num('#cff'), freePerWeek: num('#cfw') }, stopFee: num('#sf'), errand: { shopFee: num('#ef'), maxBudget: num('#eb') },
        pass: { price: num('#pp'), percent: num('#ppc'), maxDiscount: num('#ppm'), enabled: K.$('#ppe').value === '1' }, business: { creditLimit: num('#bcl') }, supportPhone: K.$('#sp').value,
        dynamic: { enabled: K.$('#dyn').checked, weather: K.$('#wx').checked, sensitivity: num('#sens'), maxBoda: num('#mb'), maxCar: num('#mc') } }, 'PUT');
      K.toast('Pricing saved. New requests use it right away.');
    };
  }

  // Flytte for Business and Shops: who owes what, and each account's limit.
  async function companies(main) {
    const list = await K.api('/admin/companies');
    const owed = list.reduce((a, c) => a + c.balanceDue, 0);
    main.innerHTML = `<h1>Business accounts</h1>
      <p class="muted" style="max-width:720px">Companies top up a wallet that pays for their staff’s rides; shops’ deliveries are paid the same way. New accounts are prepaid. Give credit (a limit) only to accounts you trust to pay their bill. ${list.length} accounts · ${K.ugx(owed)} owed on credit. Pausing an account cancels its scheduled rides.</p>
      ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Account</th><th>Type</th><th>People</th><th>This month</th><th>Wallet</th><th>Owed</th><th>Credit limit</th><th></th></tr></thead><tbody>
      ${list.map((c) => `<tr><td><b>${K.esc(c.name)}</b><br><span class="small muted">${K.esc(c.adminName || '')} ${K.esc(c.adminPhone || '')}${c.email ? ' · ' + K.esc(c.email) : ''}</span></td>
        <td>${c.kind === 'merchant' ? 'Shop' : 'Company'}${c.status !== 'active' ? ' <span class="badge warn">Paused</span>' : ''}</td><td>${c.people}</td><td>${c.monthTrips} · ${K.ugx(c.monthSpent)}</td>
        <td>${K.ugx(c.wallet || 0)}</td><td><b>${K.ugx(c.balanceDue)}</b></td><td><input type="number" min="0" step="10000" value="${c.creditLimit}" data-lim="${c.id}" style="width:120px;margin:0"></td>
        <td style="white-space:nowrap"><button class="btn btn-sm" data-save="${c.id}">Save</button> <button class="btn btn-sm ${c.status === 'active' ? 'btn-danger-soft' : ''}" data-st="${c.id}" data-to="${c.status === 'active' ? 'paused' : 'active'}">${c.status === 'active' ? 'Pause' : 'Resume'}</button></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">No business or shop accounts yet. Riders open them from Account → Flytte for Business or Flytte for Shops.</p>'}`;
    main.querySelectorAll('[data-save]').forEach((b) => b.onclick = async () => { try { await K.api(`/admin/companies/${b.dataset.save}`, { creditLimit: +main.querySelector(`[data-lim="${b.dataset.save}"]`).value }); K.toast('Limit saved'); } catch (e) { K.toast(e.message); } });
    main.querySelectorAll('[data-st]').forEach((b) => b.onclick = async () => { try { await K.api(`/admin/companies/${b.dataset.st}`, { status: b.dataset.to }); companies(main); } catch (e) { K.toast(e.message); } });
  }

  async function promos(main) {
    const [s, data] = await Promise.all([K.api('/admin/settings'), K.api('/admin/promos')]);
    const g = s.growth;
    const svcs = Object.entries(s.services);
    main.innerHTML = `<h1>Promotions</h1>
      <p class="muted" style="max-width:720px">Flytte pays for every discount and reward. Drivers always earn on the full fare.</p>
      <div class="kpis" style="max-width:900px">
        <div class="kpi"><span class="small muted">First-ride discounts given</span><b>${data.firstRide.n}</b><span class="small muted">${K.ugx(data.firstRide.spent)}</span></div>
        <div class="kpi"><span class="small muted">Invite & points rewards paid</span><b>${data.rewardsPaid.n}</b><span class="small muted">${K.ugx(data.rewardsPaid.spent)}</span></div>
        <div class="kpi"><span class="small muted">Active promo codes</span><b>${data.promos.filter((p) => p.active).length}</b><span class="small muted">${K.ugx(data.promos.reduce((a, p) => a + p.spent, 0))} spent</span></div>
      </div>
      <h2 style="margin-top:22px">Automatic offers</h2>
      <div class="kpis" style="max-width:900px">
        <div><label><input type="checkbox" id="fr-on" ${g.firstRide.enabled ? 'checked' : ''} style="width:auto"> First-ride discount</label>
          <div class="row g-fields"><span><small>% off</small><input id="fr-p" type="number" min="0" max="100" value="${g.firstRide.percent}"></span><span><small>Up to (UGX)</small><input id="fr-m" type="number" min="0" step="500" value="${g.firstRide.max}"></span></div></div>
        <div><label><input type="checkbox" id="rf-on" ${g.referral.enabled ? 'checked' : ''} style="width:auto"> Invite a friend</label>
          <div class="row g-fields"><span><small>Inviter gets (UGX)</small><input id="rf-a" type="number" min="0" step="500" value="${g.referral.referrer}"></span><span><small>Friend gets (UGX)</small><input id="rf-b" type="number" min="0" step="500" value="${g.referral.friend}"></span></div></div>
        <div><label><input type="checkbox" id="rw-on" ${g.rewards.enabled ? 'checked' : ''} style="width:auto"> Flytte Rewards</label>
          <div class="row g-fields"><span><small>Points per UGX 1,000</small><input id="rw-e" type="number" min="0" value="${g.rewards.pointsPer1000}"></span><span><small>Points to redeem</small><input id="rw-p" type="number" min="1" value="${g.rewards.redeemPoints}"></span><span><small>Worth (UGX)</small><input id="rw-v" type="number" min="0" step="500" value="${g.rewards.redeemValue}"></span></div></div>
      </div>
      <button class="btn btn-primary" id="saveG">Save offers</button>
      <h2 style="margin-top:26px">Promo codes</h2>
      <form id="pf" class="card" style="max-width:900px;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;align-items:end">
        <div><label for="p-code">Code</label><input id="p-code" placeholder="KAMPALA20" style="text-transform:uppercase" required></div>
        <div><label for="p-kind">Type</label><select id="p-kind"><option value="percent">% off</option><option value="flat">UGX off</option></select></div>
        <div><label for="p-val">Value</label><input id="p-val" type="number" min="1" placeholder="20" required></div>
        <div><label for="p-max">Max discount (UGX)</label><input id="p-max" type="number" min="0" placeholder="optional"></div>
        <div><label for="p-min">Min fare (UGX)</label><input id="p-min" type="number" min="0" placeholder="0"></div>
        <div><label for="p-uses">Total uses</label><input id="p-uses" type="number" min="1" placeholder="unlimited"></div>
        <div><label for="p-per">Uses per rider</label><input id="p-per" type="number" min="1" value="1"></div>
        <div><label for="p-exp">Expires</label><input id="p-exp" type="date"></div>
        <div><label for="p-svc">Ride type</label><select id="p-svc"><option value="">All</option>${svcs.map(([id, v]) => `<option value="${id}">${K.esc(v.name)}</option>`).join('')}</select></div>
        <div><label><input type="checkbox" id="p-first" style="width:auto"> First rides only</label></div>
        <div><button class="btn btn-primary btn-block" type="submit">Create code</button></div>
        <p class="error" id="perr" style="grid-column:1/-1;margin:0"></p>
      </form>
      <div class="table-wrap" style="margin-top:14px"><table><thead><tr><th>Code</th><th>Offer</th><th>Rules</th><th>Used</th><th>Spent</th><th>Status</th><th></th></tr></thead><tbody>
        ${data.promos.map((p) => `<tr><td><b>${K.esc(p.code)}</b>${p.note ? `<br><span class="small muted">${K.esc(p.note)}</span>` : ''}</td>
          <td>${p.kind === 'flat' ? K.ugx(p.value) + ' off' : p.value + '% off'}${p.max_discount ? `<br><span class="small muted">max ${K.ugx(p.max_discount)}</span>` : ''}</td>
          <td class="small">${[p.first_ride_only ? 'First rides' : '', p.min_fare ? 'Min ' + K.ugx(p.min_fare) : '', p.services ? p.services : '', p.per_user + '× per rider', p.expires_at ? 'Until ' + new Date(p.expires_at).toLocaleDateString('en-UG') : ''].filter(Boolean).join(' · ')}</td>
          <td>${p.uses}${p.max_uses ? ' / ' + p.max_uses : ''}</td><td>${K.ugx(p.spent)}</td>
          <td>${badge(p.active ? 'approved' : 'suspended').replace('approved', 'active').replace('suspended', 'off')}</td>
          <td><button class="btn btn-sm" data-code="${K.esc(p.code)}" data-on="${!p.active}">${p.active ? 'Switch off' : 'Switch on'}</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No promo codes yet.</td></tr>'}
      </tbody></table></div>`;
    const v = (id) => K.$('#' + id).value;
    K.$('#saveG').onclick = async () => {
      await K.api('/admin/settings', { growth: {
        firstRide: { enabled: K.$('#fr-on').checked, percent: +v('fr-p'), max: +v('fr-m') },
        referral: { enabled: K.$('#rf-on').checked, referrer: +v('rf-a'), friend: +v('rf-b') },
        rewards: { enabled: K.$('#rw-on').checked, pointsPer1000: +v('rw-e'), redeemPoints: +v('rw-p'), redeemValue: +v('rw-v') },
      } }, 'PUT');
      K.toast('Offers saved');
    };
    K.$('#pf').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await K.api('/admin/promos', { code: v('p-code'), kind: v('p-kind'), value: +v('p-val'), maxDiscount: v('p-max'), minFare: v('p-min'), maxUses: v('p-uses'), perUser: v('p-per'), expiresAt: v('p-exp') ? v('p-exp') + 'T23:59:59' : null, services: v('p-svc') ? [v('p-svc')] : [], firstRideOnly: K.$('#p-first').checked });
        K.toast('Promo code created'); promos(main);
      } catch (err) { K.$('#perr').textContent = err.message; }
    };
    main.querySelectorAll('[data-code]').forEach((b) => b.onclick = async () => { await K.api(`/admin/promos/${b.dataset.code}/active`, { active: b.dataset.on === 'true' }); promos(main); });
  }

  async function safety(main) {
    const list = await K.api('/admin/sos');
    main.innerHTML = `<h1>Safety alerts</h1><p class="muted">Call the person first. If you can't reach them, call their emergency contact and the police (999).</p>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>From</th><th>Trip</th><th>Location</th><th>Emergency contact</th><th></th></tr></thead><tbody>
      ${list.map((a) => `<tr style="${a.resolved ? '' : 'background:rgba(200,50,43,.08)'}"><td class="small">${K.when(a.created_at)}</td>
        <td><b>${K.esc(a.name)}</b> (${a.role})<br><a href="tel:${K.esc(a.phone)}">${K.esc(K.prettyPhone(a.phone))}</a></td><td>#${a.trip_id}</td>
        <td>${a.lat ? `<a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${a.lat},${a.lng}">Open map</a>` : '—'}</td>
        <td>${a.emergency_contact ? `<a href="tel:${K.esc(a.emergency_contact)}">${K.esc(a.emergency_contact)}</a>` : '—'}</td>
        <td>${a.resolved ? badge('resolved') : `<button class="btn btn-sm btn-primary" data-id="${a.id}">Mark resolved</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No alerts. Good.</td></tr>'}
      </tbody></table></div>`;
    main.querySelectorAll('[data-id]').forEach((b) => b.onclick = async () => { await K.api(`/admin/sos/${b.dataset.id}/resolve`, {}); await refreshCounts(); show(); });
  }

  // Customer help: reports from a trip (lost items, fares, behaviour). Reply closes it and alerts the customer.
  async function help(main) {
    const [list, fb] = await Promise.all([K.api('/admin/issues'), K.api('/admin/feedback').catch(() => null)]);
    const open = list.filter((i) => i.status === 'open'), done = list.filter((i) => i.status !== 'open');
    const card = (i) => `<div class="card issue-card ${i.status}" style="margin-bottom:12px">
      <div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><b>${K.esc(i.label)}</b><span class="small muted">${K.when(i.at)} · trip #${i.tripId}</span></div>
      <p style="margin:6px 0">${K.esc(i.details || '')}</p>
      <p class="small muted" style="margin:0">From <b>${K.esc(i.from.name)}</b> (${i.role}) · <a href="tel:${K.esc(i.from.phone)}">${K.esc(K.prettyPhone(i.from.phone))}</a></p>
      <p class="small muted" style="margin:4px 0 0">${K.esc(String(i.trip.pickup).split(',')[0])} → ${K.esc(String(i.trip.drop).split(',')[0])} · ${K.ugx(i.trip.fare)} · ${K.esc(i.trip.paymentMethod)}
        ${can('refund') && i.tripId && i.trip.paymentMethod !== 'business' ? ` · <button class="link-btn" data-refund="${i.tripId}">Refund this trip</button>` : ''}</p>
      <p class="small muted" style="margin:4px 0 0">Rider: ${K.esc(i.trip.rider.name || '—')} <a href="tel:${K.esc(i.trip.rider.phone || '')}">${K.esc(K.prettyPhone(i.trip.rider.phone || ''))}</a>
        ${i.trip.driver ? ` · Driver: ${K.esc(i.trip.driver.name)} (${K.esc(i.trip.driver.plate || '')}) <a href="tel:${K.esc(i.trip.driver.phone)}">${K.esc(K.prettyPhone(i.trip.driver.phone))}</a>` : ''}</p>
      ${i.status === 'open' ? `<label for="rp${i.id}" style="margin-top:10px">Reply to the ${i.role}</label><textarea id="rp${i.id}" rows="2" maxlength="1000" placeholder="${i.kind === 'lost_item' ? 'e.g. Your driver has the phone and will drop it at the Kampala Road office tomorrow at 10am.' : 'What you found and what happens next'}"></textarea>
        <button class="btn btn-primary btn-sm" style="margin-top:8px" data-reply="${i.id}">Send reply and close</button>`
        : `<div class="issue-reply" style="margin-top:8px"><small>Your reply · ${K.when(i.resolvedAt)}</small>${K.esc(i.reply || '')}</div>`}</div>`;
    main.innerHTML = `<h1>Customer help</h1><p class="muted">Reports riders and drivers send from a trip. Call them if it’s urgent; your reply reaches them in the app and as a notification.</p>
      <h2>Open (${open.length})</h2>${open.map(card).join('') || '<p class="muted">Nothing waiting.</p>'}
      ${done.length ? `<h2 style="margin-top:24px">Resolved</h2>${done.slice(0, 40).map(card).join('')}` : ''}
      ${fb && fb.messages && fb.messages.length ? `<h2 style="margin-top:24px">Messages from Help</h2>${fb.messages.slice(0, 30).map((f) => `<div class="card" style="margin-bottom:8px"><span class="small muted">${K.esc(f.name)} (${f.role === 'driver' ? 'driver' : 'rider'}) · <a href="tel:${K.esc(f.phone)}">${K.esc(f.phone)}</a> · ${K.when(f.at)}</span><p style="margin:6px 0 0">${K.esc(f.note)}</p></div>`).join('')}` : ''}
      ${fb && fb.count ? `<h2 style="margin-top:24px">App ratings · ★ ${fb.average} from ${fb.count}</h2>${fb.items.slice(0, 30).map((f) => `<div class="card" style="margin-bottom:8px"><b>${'★'.repeat(f.stars)}${'☆'.repeat(5 - f.stars)}</b> <span class="small muted">${K.esc(f.name)} · ${K.when(f.at)}</span>${f.note ? `<p style="margin:6px 0 0">${K.esc(f.note)}</p>` : ''}</div>`).join('')}` : ''}`;
    bindTrips(main);
    main.querySelectorAll('[data-reply]').forEach((b) => b.onclick = async () => {
      const ta = K.$('#rp' + b.dataset.reply, main);
      if (!ta.value.trim()) { ta.focus(); return; }
      b.disabled = true;
      try { await K.api(`/admin/issues/${b.dataset.reply}`, { reply: ta.value.trim() }); K.toast('Reply sent'); await refreshCounts(); show(); }
      catch (e) { K.toast(e.message); b.disabled = false; }
    });
  }

  async function payouts(main) {
    const [list, po] = await Promise.all([K.api('/admin/withdrawals'), K.api('/admin/payouts').catch(() => ({ available: false }))]);
    const label = { pending: 'pending', sending: 'sending', paid: 'paid', failed: 'failed', rejected: 'rejected' };
    const intro = po.available
      ? `<p class="muted">Tap <b>Approve &amp; send</b> and Relworx pays the driver’s Mobile Money. It shows <b>paid</b> only once Relworx confirms; if it fails, the money goes back to the driver’s balance. ${po.autoMax ? `Cash outs up to ${K.ugx(po.autoMax)} are sent automatically.` : ''}</p>
         <div class="card" style="display:flex;gap:14px;align-items:center;margin:0 0 14px"><div class="grow"><span class="small muted">Relworx balance to pay from</span><div class="money">${po.balance == null ? '—' : K.ugx(po.balance)}</div></div><button class="btn btn-ghost btn-sm" id="poRefresh">Refresh</button></div>`
      : `<p class="muted">Send the money by Mobile Money, then mark it paid. Rejecting returns the amount to the driver's balance. (Relworx payouts aren’t set up.)</p>`;
    const actions = (w) => w.status === 'pending'
      ? `${po.available ? `<button class="btn btn-primary btn-sm" data-id="${w.id}" data-s="send">Approve &amp; send</button> <button class="btn btn-ghost btn-sm" data-id="${w.id}" data-s="paid" data-confirm="Mark it paid only if you already sent the money yourself.">Mark paid</button>` : `<button class="btn btn-primary btn-sm" data-id="${w.id}" data-s="paid">Mark paid</button>`} <button class="btn btn-ghost btn-sm" data-id="${w.id}" data-s="rejected">Reject</button>`
      : w.status === 'sending' ? `<button class="btn btn-ghost btn-sm" data-id="${w.id}" data-s="recheck">Check now</button>` : '';
    main.innerHTML = `<h1>Driver cash outs</h1>${intro}
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Driver</th><th>Send to</th><th>To send</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((w) => `<tr><td class="small">${K.when(w.created_at)}</td><td><b>${K.esc(w.name)}</b><br><span class="small muted">${K.esc(K.prettyPhone(w.phone))}</span></td><td>${K.esc(K.prettyPhone(w.momo_number))}</td><td><b>${K.ugx(w.amount - (w.driver_fee || 0))}</b>${w.driver_fee ? `<br><span class="small muted">${K.ugx(w.amount)} − ${K.ugx(w.driver_fee)}<br>driver’s fee</span>` : ''}${w.fee != null ? `<br><span class="small muted">Relworx took ${K.ugx(w.fee)}</span>` : ''}</td><td>${badge(label[w.status] || w.status)}${w.message ? `<br><span class="small muted">${K.esc(w.message)}</span>` : ''}</td>
        <td style="white-space:nowrap">${actions(w)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No cash-out requests.</td></tr>'}
      </tbody></table></div>`;
    if (K.$('#poRefresh', main)) K.$('#poRefresh', main).onclick = () => payouts(main);
    main.querySelectorAll('[data-s]').forEach((b) => b.onclick = async () => {
      if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
      if (b.dataset.s === 'send' && !confirm('Send this cash out to the driver’s Mobile Money now?')) return;
      b.disabled = true;
      try {
        const r = await K.api(`/admin/withdrawals/${b.dataset.id}`, { status: b.dataset.s });
        if (b.dataset.s === 'send') K.toast(r.withdrawal && r.withdrawal.status === 'paid' ? 'Paid ✅' : 'Sent to Relworx. It shows paid once Relworx confirms.', 4500);
      } catch (e) { K.toast(e.message, 6000); }
      await refreshCounts(); payouts(main);
    });
  }


  // ---------- Staff sign-in ----------
  const authBox = (inner) => {
    root.innerHTML = `<div class="staff-auth"><div class="card staff-card">
      <div class="logo-row"><svg class="fl-mark" width="13.8" height="26" viewBox="0 0 76.82 145.05" aria-hidden="true"><path fill="#073B42" d="M76.82 0V21.29C76.82 27.37 73.58 32.99 68.31 36.03L26.95 59.91C23.05 62.16 7.5 68.5 0 86.42V57.23C0 49.27 4.25 41.9 11.15 37.92L26.95 28.8Z"/><path fill="#0E6E73" d="M68.7 52.48V72.14C68.7 79.23 64.92 85.78 58.78 89.33L38.18 101.22C31.23 105.24 26.95 112.65 26.95 120.68V145.05H0V116.04C0 101.26 7.89 87.6 20.69 80.2L26.95 76.59Z"/></svg><b>Flytte <span>Admin</span></b></div>
      ${inner}</div></div>`;
    K.ready && K.ready();
  };
  const busyBtn = (f, on) => { const b = f.querySelector('button[type=submit]'); if (b) { b.disabled = on; if (on) b.dataset.label = b.dataset.label || b.textContent; b.textContent = on ? 'Please wait…' : b.dataset.label; } };

  function signIn(msg) {
    authBox(`<h1>Staff sign in</h1><p class="muted">For Flytte staff only. You need your password and the 6-digit code from your authenticator app.</p>
      <form id="si" novalidate>
        <label for="si-phone">Phone number</label><input id="si-phone" type="tel" autocomplete="username" placeholder="0772 123456" required>
        <label for="si-pw">Password</label><input id="si-pw" type="password" autocomplete="current-password" required>
        <div id="codeWrap" class="hidden"><label for="si-code">Code from your authenticator app</label>
          <input id="si-code" inputmode="numeric" autocomplete="one-time-code" placeholder="123 456" maxlength="11">
          <p class="small muted">Lost your phone? Type one of your backup codes instead (like <b>a1b2c-3d4e5</b>).</p></div>
        <p class="error" role="alert" id="si-err">${K.esc(msg || '')}</p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Continue</button>
      </form>`);
    const f = K.$('#si'), err = K.$('#si-err');
    K.$('#si-phone').focus();
    f.onsubmit = async (e) => {
      e.preventDefault(); err.textContent = '';
      const body = { phone: K.$('#si-phone').value, password: K.$('#si-pw').value };
      if (!K.$('#codeWrap').classList.contains('hidden')) body.code = K.$('#si-code').value.trim();
      busyBtn(f, true);
      try {
        const out = await K.api('/auth/login', body);
        if (out.setup) return setupScreen(out.ticket);
        if (out.needCode) { K.$('#codeWrap').classList.remove('hidden'); K.$('#si-code').focus(); busyBtn(f, false); return; }
        if (out.user.role !== 'admin') throw new Error('This isn’t a staff account. Riders and drivers use the Flytte apps.');
        K.session.set({ token: out.token, user: out.user });
        start();
      } catch (ex) { err.textContent = ex.message; busyBtn(f, false); if (body.code) { K.$('#si-code').value = ''; K.$('#si-code').focus(); } }
    };
  }

  async function inviteScreen(token) {
    authBox('<p class="muted">Opening your invite…</p>');
    let inv;
    try { inv = await K.api('/auth/staff/invite', { token }); } catch (e) { return signIn(e.message); }
    authBox(`<h1>Welcome, ${K.esc(inv.name.split(' ')[0])}</h1>
      <p class="muted">You’ve been added to Flytte as <b>${K.esc(inv.role)}</b>. Choose a password for ${K.esc(K.prettyPhone(inv.phone))}. Nobody else will know it, not even your super admin.</p>
      <form id="iv" novalidate>
        <input type="tel" autocomplete="username" value="${K.esc(inv.phone)}" hidden>
        <label for="iv-pw">New password (at least 10 characters)</label><input id="iv-pw" type="password" autocomplete="new-password" minlength="10" required>
        <label for="iv-pw2">Type it again</label><input id="iv-pw2" type="password" autocomplete="new-password" minlength="10" required>
        <p class="error" role="alert" id="iv-err"></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Next: set up your authenticator</button>
      </form>`);
    const f = K.$('#iv'), err = K.$('#iv-err');
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (K.$('#iv-pw').value !== K.$('#iv-pw2').value) { err.textContent = 'The two passwords are different.'; return; }
      busyBtn(f, true);
      try { const out = await K.api('/auth/staff/invite/accept', { token, password: K.$('#iv-pw').value }); setupScreen(out.ticket); }
      catch (ex) { err.textContent = ex.message; busyBtn(f, false); }
    };
  }

  // Authenticator setup: scan the QR code (or type the key), then enter the first code.
  async function setupScreen(ticket) {
    authBox('<p class="muted">Getting your authenticator ready…</p>');
    let s;
    try { s = await K.api('/auth/staff/setup/start', { ticket }); } catch (e) { return signIn(e.message); }
    authBox(`<h1>Set up your authenticator</h1>
      <p class="muted">Every time you sign in, Flytte asks for a 6-digit code from an app on your phone, so a stolen password or SIM card isn’t enough.</p>
      <ol class="steps">
        <li>Install <b>Google Authenticator</b> or <b>Microsoft Authenticator</b> on your phone.</li>
        <li>In the app, tap <b>+</b> and scan this code.</li>
      </ol>
      ${s.qr ? `<img class="qr" src="${s.qr}" alt="QR code for your authenticator app" width="200" height="200">` : ''}
      <p class="small muted">Can’t scan? Choose “Enter a setup key” and type: <b class="key">${K.esc(s.secret)}</b></p>
      <form id="su" novalidate>
        <label for="su-code">3. Type the 6-digit code the app shows</label>
        <input id="su-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123 456" required>
        <p class="error" role="alert" id="su-err"></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Finish</button>
      </form>`);
    const f = K.$('#su'), err = K.$('#su-err');
    K.$('#su-code').focus();
    f.onsubmit = async (e) => {
      e.preventDefault(); busyBtn(f, true);
      try {
        const out = await K.api('/auth/staff/setup/finish', { ticket, code: K.$('#su-code').value.replace(/\s/g, '') });
        K.session.set({ token: out.token, user: out.user });
        backupScreen(out.backupCodes);
      } catch (ex) { err.textContent = ex.message; busyBtn(f, false); }
    };
  }
  function backupScreen(codes) {
    authBox(`<h1>Save your backup codes</h1>
      <p class="muted">If you lose your phone, each of these codes signs you in once instead of the authenticator. Keep them somewhere safe and private (printed, or in a password manager). You won’t see them again.</p>
      <div class="backup-codes">${codes.map((c) => `<code>${K.esc(c)}</code>`).join('')}</div>
      <div class="row" style="gap:8px;margin:12px 0"><button class="btn fill" id="bcCopy">Copy</button><button class="btn fill" id="bcSave">Download</button></div>
      <label class="row" style="gap:8px;font-weight:600"><input type="checkbox" id="bcOk" style="width:auto"> I’ve saved my backup codes</label>
      <button class="btn btn-primary btn-block btn-lg" id="bcGo" disabled style="margin-top:12px">Open the admin console</button>`);
    const text = 'Flytte Admin backup codes (each works once)\n' + codes.join('\n') + '\n';
    K.$('#bcCopy').onclick = () => copy(text, 'Backup codes copied');
    K.$('#bcSave').onclick = () => download('flytte-backup-codes.txt', text, 'text/plain');
    K.$('#bcOk').onchange = (e) => { K.$('#bcGo').disabled = !e.target.checked; };
    K.$('#bcGo').onclick = () => start();
  }

  async function staffLogout() {
    try { await K.api('/auth/logout', { app: 'admin' }); } catch {}
    K.session.clear(); location.hash = ''; location.reload();
  }
  // Signed out after 30 minutes without touching the page (the live map's refreshes don't count).
  let idleTimer = 0, lastAct = Date.now();
  function watchIdle() {
    if (idleTimer) return;
    ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((ev) => window.addEventListener(ev, () => { lastAct = Date.now(); }, { passive: true }));
    idleTimer = setInterval(() => { if (Date.now() - lastAct > 30 * 60e3) { K.session.clear(); location.reload(); } }, 30e3);
  }

  // ---------- Small helpers ----------
  function copy(text, done = 'Copied') {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => K.toast(done)).catch(() => { prompt('Copy this:', text); });
  }
  function download(name, text, type = 'text/csv') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  // CSV text → rows of cells (handles quotes, commas and new lines inside quotes).
  function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    text = String(text).replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
      if (c === '"') q = true; else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
  }
  const ROLE_NAME = { super: 'Super admin', ops: 'Operations', support: 'Support', finance: 'Finance' };
  const csvCell = (v) => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

  // ---------- Find: people by name, phone or plate; a trip by its number ----------
  async function find(main) {
    main.innerHTML = `<h1>Find</h1><p class="muted">Search riders and drivers by name, phone number or number plate, or a trip by its number (e.g. 1042).</p>
      <form id="fq" class="row" style="gap:8px;max-width:620px"><input id="q" class="fill" placeholder="Name, phone, plate or trip number" autocomplete="off" value="${K.esc(sessionStorage.getItem('admin_q') || '')}"><button class="btn btn-primary" type="submit">Search</button></form>
      <div id="fr" style="margin-top:18px"></div>`;
    const run = async () => {
      const q = K.$('#q').value.trim(); sessionStorage.setItem('admin_q', q);
      const box = K.$('#fr');
      if (q.length < 2) { box.innerHTML = ''; return; }
      box.innerHTML = K.skeleton('title-list', 3);
      try {
        const r = await K.api('/admin/search?q=' + encodeURIComponent(q));
        box.innerHTML = `${r.trips.length ? `<h2>Trip</h2><div class="table-wrap"><table><thead><tr><th>Trip</th><th>Route</th><th>Rider</th><th>Driver</th><th>Fare</th><th>Paid</th><th></th></tr></thead><tbody>${r.trips.map(tripRow).join('')}</tbody></table></div>` : ''}
          <h2>People (${r.people.length})</h2>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Type</th><th>Wallet</th><th></th></tr></thead><tbody>
          ${r.people.map((p) => `<tr><td><b>${K.esc(p.name)}</b>${p.blocked ? ' <span class="badge bad">blocked</span>' : ''}</td><td>${K.esc(K.prettyPhone(p.phone))}</td>
            <td>${p.role === 'driver' ? `Driver ${p.plate ? `<span class="plate-tag">${K.esc(p.plate)}</span>` : ''} ${badge(p.driverStatus || '')}` : 'Rider'}</td><td>${K.ugx(p.wallet)}</td>
            <td><button class="btn btn-sm" data-person="${p.id}">Open</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No one found.</td></tr>'}
          </tbody></table></div>`;
        bindPeople(box); bindTrips(box);
      } catch (e) { box.innerHTML = `<p class="error">${K.esc(e.message)}</p>`; }
    };
    K.$('#fq').onsubmit = (e) => { e.preventDefault(); run(); };
    K.$('#q').focus();
    if (K.$('#q').value) run();
  }

  // ---------- A person's page ----------
  function bindPeople(el) { el.querySelectorAll('[data-person]').forEach((b) => b.onclick = () => openPerson(b.dataset.person)); }
  async function openPerson(id) {
    const m = K.modal(`<h2>Loading…</h2>${K.skeleton('title-list', 4)}`);
    m.el.classList.add('wide-modal');
    const draw = async () => {
      let p;
      try { p = await K.api('/admin/users/' + id); } catch (e) { m.el.innerHTML = `<p class="error">${K.esc(e.message)}</p>`; return; }
      const u = p.user, d = p.driver;
      m.el.innerHTML = `<h2>${K.esc(u.name)} ${u.blocked ? '<span class="badge bad">blocked</span>' : ''}</h2>
        <p class="muted" style="margin-top:0">${u.role === 'driver' ? 'Driver' : 'Rider'} · <a href="tel:${K.esc(u.phone)}">${K.esc(K.prettyPhone(u.phone))}</a>${u.email ? ' · ' + K.esc(u.email) : ''} · joined ${K.when(u.createdAt)}${u.rating ? ' · ★ ' + u.rating : ''}</p>
        <div class="kpis">
          <div class="kpi"><span class="small muted">Wallet</span><b>${K.ugx(u.wallet)}</b></div>
          ${d ? `<div class="kpi"><span class="small muted">Driver balance</span><b style="${d.balance < 0 ? 'color:var(--stop)' : ''}">${K.ugx(d.balance)}</b><span class="small muted">${d.balance < 0 ? 'owes Flytte commission' : 'Flytte owes the driver'}</span></div>
            <div class="kpi"><span class="small muted">Vehicle</span><b class="plate-tag" style="font-size:1.1rem">${K.esc(d.plate || '—')}</b><span class="small muted">${K.esc(d.vehicle)} · ${K.esc(d.status)}</span></div>` : ''}
          <div class="kpi"><span class="small muted">Completed trips</span><b>${p.counts.completed}</b><span class="small muted">${p.counts.issues} help reports${d ? ` · ${p.counts.reports} rider reports` : ''}</span></div>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:14px">
          ${can('users.manage') ? '<button class="btn btn-sm" data-act="edit">Edit name or phone</button><button class="btn btn-sm" data-act="signout">Sign out of all phones</button>' : ''}
          ${can('wallet.adjust') ? `<button class="btn btn-sm" data-act="adjust" data-acc="wallet">Change wallet</button>${d ? '<button class="btn btn-sm" data-act="adjust" data-acc="driver">Change driver balance</button>' : ''}` : ''}
          ${can('riders.block') ? `<button class="btn btn-sm ${u.blocked ? '' : 'btn-danger-soft'}" data-act="block">${u.blocked ? 'Unblock' : 'Block'}</button>` : ''}
        </div>
        <h3>Trips (latest 30)</h3>
        <div class="table-wrap"><table><thead><tr><th>Trip</th><th>Route</th><th>As</th><th>Paid</th><th></th></tr></thead><tbody>
          ${p.trips.map((t) => `<tr><td><b>#${t.id}</b> ${badge(t.status)}<br><span class="small muted">${K.when(t.at)}</span></td>
            <td class="small">${K.esc(String(t.pickup || '').split(',')[0])} → ${K.esc(String(t.drop || '').split(',')[0])}<br><span class="muted">with ${K.esc(t.other || '—')}</span></td>
            <td>${t.as}</td><td class="small">${K.ugx(t.paid)} · ${K.esc(K.PAY_LABEL[t.paymentMethod] || t.paymentMethod)}${t.refunded ? `<br><span class="muted">Refunded ${K.ugx(t.refunded)}</span>` : ''}</td>
            <td style="white-space:nowrap">${can('refund') && t.as === 'rider' && t.paymentMethod !== 'business' && (t.status === 'completed' || t.cancelFee) ? `<button class="btn btn-sm" data-refund="${t.id}">Refund</button>` : ''}
              ${can('trips.manage') && LIVE_ST.includes(t.status) ? `<button class="btn btn-danger-soft btn-sm" data-cancel="${t.id}">Cancel</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No trips.</td></tr>'}
        </tbody></table></div>
        <h3 style="margin-top:16px">Money in and out (latest 50)</h3>
        <div class="table-wrap"><table><thead><tr><th>When</th><th>What</th><th>Amount</th></tr></thead><tbody>
          ${p.transactions.map((x) => `<tr><td class="small">${K.when(x.at)}</td><td class="small">${K.esc(x.type.replace(/_/g, ' '))}${x.tripId ? ` · trip #${x.tripId}` : ''}<br><span class="muted">${K.esc(x.note || '')}</span></td><td style="${x.amount < 0 ? 'color:var(--stop)' : ''}">${K.ugx(x.amount)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing yet.</td></tr>'}
        </tbody></table></div>
        ${p.payments.length ? `<h3 style="margin-top:16px">Mobile Money and card payments</h3><div class="table-wrap"><table><thead><tr><th>When</th><th>For</th><th>Amount</th><th>Status</th></tr></thead><tbody>
          ${p.payments.map((x) => `<tr><td class="small">${K.when(x.at)}<br><span class="muted">${K.esc(x.ref)}</span></td><td>${K.esc(x.purpose)}</td><td>${K.ugx(x.amount)}</td><td>${badge(x.status)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <h3 style="margin-top:16px">Signed in on</h3>
        <p class="small">${p.sessions.map((x) => `${K.esc(x.device || 'Device')} <span class="muted">(last used ${K.when(x.lastSeen)})</span>`).join('<br>') || '<span class="muted">No phones signed in.</span>'}</p>
        <button class="btn btn-block" data-close style="margin-top:10px">Close</button>`;
      bindTrips(m.el, draw);
      const act = (a) => m.el.querySelector(`[data-act="${a}"]`);
      if (act('edit')) act('edit').onclick = () => form(`Edit ${u.name}`, [['name', 'Full name', u.name], ['phone', 'Phone number', K.prettyPhone(u.phone)]], 'Save', async (v) => { await K.api(`/admin/users/${id}/profile`, v); K.toast('Saved'); draw(); });
      if (act('signout')) act('signout').onclick = async () => { if (!confirm(`Sign ${u.name} out of every phone? They sign in again with their password or a code.`)) return; await K.api(`/admin/users/${id}/signout`, {}); K.toast('Signed out everywhere'); draw(); };
      m.el.querySelectorAll('[data-act="adjust"]').forEach((b) => b.onclick = () => {
        const drv = b.dataset.acc === 'driver';
        form(drv ? 'Change driver balance' : 'Change wallet', [['amount', 'Amount in UGX (use a minus to take money, e.g. -2000)', '', 'number'], ['reason', 'Reason (the person sees it)', '']],
          'Save', async (v) => { const r = await K.api(`/admin/users/${id}/adjust`, { account: b.dataset.acc, amount: +v.amount, reason: v.reason }); K.toast(`Done. Now ${K.ugx(r.after)}`); draw(); },
          `${drv ? 'Positive adds to what Flytte owes the driver; negative takes from it.' : 'The wallet can’t go below zero.'} Every change is in the audit log.`);
      });
      if (act('block')) act('block').onclick = async () => { if (!u.blocked && !confirm(`Block ${u.name}? They can’t use Flytte until unblocked.`)) return; await K.api(`/admin/users/${id}/block`, { blocked: !u.blocked }); draw(); };
    };
    await draw();
  }

  // A small form in a dialog. fields: [name, label, value, type]
  function form(title, fields, button, onSave, note) {
    const m = K.modal(`<h2>${K.esc(title)}</h2>${note ? `<p class="small muted">${K.esc(note)}</p>` : ''}<form id="ff" novalidate>
      ${fields.map(([n, l, v, t]) => `<label for="ff-${n}">${K.esc(l)}</label>${t === 'textarea' ? `<textarea id="ff-${n}" name="${n}" rows="2" maxlength="200">${K.esc(v || '')}</textarea>` : `<input id="ff-${n}" name="${n}" type="${t || 'text'}" value="${K.esc(v == null ? '' : v)}" autocomplete="off">`}`).join('')}
      <p class="error" id="ff-err"></p><button class="btn btn-primary btn-block btn-lg" type="submit">${K.esc(button)}</button></form>`);
    const f = K.$('#ff', m.el);
    f.onsubmit = async (e) => {
      e.preventDefault(); busyBtn(f, true);
      try { await onSave(Object.fromEntries(new FormData(f).entries())); m.close(); }
      catch (ex) { K.$('#ff-err', m.el).textContent = ex.message; busyBtn(f, false); }
    };
    return m;
  }

  // Refund and cancel buttons anywhere (trip rows, a person's page, customer help).
  function bindTrips(el, after) {
    const again = after || (() => show());
    el.querySelectorAll('[data-refund]').forEach((b) => b.onclick = () => {
      const id = b.dataset.refund;
      form(`Refund trip #${id}`, [['amount', 'Amount to refund (UGX)', '', 'number'], ['reason', 'Reason (the rider sees it)', '', 'textarea']], 'Refund to the rider’s wallet',
        async (v) => { const r = await K.api(`/admin/trips/${id}/refund`, { amount: +v.amount, reason: v.reason }); K.toast(`Refunded. ${K.ugx(r.left)} left that could still be refunded.`); again(); },
        `The money goes to the rider’s Flytte wallet. Flytte pays it; the driver keeps their earnings.${me.staffRole === 'support' ? ' Support can refund up to UGX 20,000 at a time.' : ''}`);
    });
    el.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = () => {
      const id = b.dataset.cancel;
      form(`Cancel trip #${id}`, [['reason', 'Why (the rider sees it)', '', 'textarea']], 'Cancel the trip',
        async (v) => { const r = await K.api(`/admin/trips/${id}/cancel`, { reason: v.reason }); K.toast(r.goods ? 'Cancelled. The courier already bought items: settle that with a balance change.' : 'Trip cancelled. No fees were charged.', 6000); again(); },
        'Use this when a trip is stuck, for example the driver’s phone died. Rider and driver are told; no fees are charged.');
    });
  }

  // ---------- Payments and the Relworx check ----------
  async function money(main, status = '', q = '') {
    const r = await K.api(`/admin/payments?status=${encodeURIComponent(status)}&q=${encodeURIComponent(q)}`);
    const b = r.books, diff = b.relworxBalance == null ? null : b.relworxBalance - b.expected;
    main.innerHTML = `<h1>Payments</h1>
      <p class="muted" style="max-width:760px">Every Mobile Money and card payment, and a check of the books. Payments that stay pending are confirmed with Relworx in the background; use <b>Ask Relworx</b> when a rider says they paid but the app didn’t see it.</p>
      <div class="kpis">
        <div class="kpi"><span class="small muted">Paid in through Relworx</span><b>${K.ugx(b.inAmount)}</b><span class="small muted">fees ${K.ugx(b.inFees)}</span></div>
        <div class="kpi"><span class="small muted">Paid out to drivers</span><b>${K.ugx(b.outAmount)}</b><span class="small muted">fees ${K.ugx(b.outFees)} · ${K.ugx(b.outWaiting)} waiting</span></div>
        <div class="kpi"><span class="small muted">Relworx balance now</span><b>${b.relworxBalance == null ? '—' : K.ugx(b.relworxBalance)}</b><span class="small muted">expected about ${K.ugx(b.expected)}${diff == null ? '' : ` · difference ${K.ugx(diff)}`}</span></div>
        <div class="kpi"><span class="small muted">Riders’ wallets (Flytte holds)</span><b>${K.ugx(b.riderWallets)}</b></div>
        <div class="kpi"><span class="small muted">Owed to drivers</span><b>${K.ugx(b.owedToDrivers)}</b><span class="small muted">drivers owe Flytte ${K.ugx(b.owedByDrivers)}</span></div>
        <div class="kpi"><span class="small muted">Need a look</span><b style="${b.stuck ? 'color:var(--stop)' : ''}">${b.stuck}</b><span class="small muted">stuck over 10 min · ${b.failedWeek} failed this week</span></div>
      </div>
      <p class="small muted" style="max-width:760px">“Expected” is money in, minus money out and Relworx fees. It differs when cash outs were sent by hand and marked paid, or when someone added money to the Relworx account directly. A difference that keeps growing is worth checking against the Relworx statement.</p>
      <form id="pf" class="row" style="gap:8px;flex-wrap:wrap;margin:10px 0">
        <select id="ps"><option value="">All</option>${['stuck', 'pending', 'successful', 'failed', 'expired'].map((s) => `<option value="${s}" ${s === status ? 'selected' : ''}>${s === 'stuck' ? 'Stuck (pending over 10 min)' : s}</option>`).join('')}</select>
        <input id="pq" class="fill" placeholder="Reference, name or phone" value="${K.esc(q)}" style="min-width:200px"><button class="btn" type="submit">Filter</button></form>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>For</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>
        ${r.payments.map((p) => `<tr><td class="small">${K.when(p.at)}<br><span class="muted">${K.esc(p.ref)}</span></td>
          <td><button class="link-btn" data-person="${p.user.id}">${K.esc(p.user.name)}</button><br><span class="small muted">${K.esc(K.prettyPhone(p.user.phone))}</span></td>
          <td class="small">${K.esc(p.purpose)}${p.tripId ? ` · trip #${p.tripId}` : ''}<br><span class="muted">${K.esc(p.provider || '')}</span></td>
          <td>${K.ugx(p.amount)}${p.fee != null ? `<br><span class="small muted">fee ${K.ugx(p.fee)}</span>` : ''}</td><td>${badge(p.status)}</td>
          <td>${p.status !== 'successful' && /relworx/.test(p.provider || '') ? `<button class="btn btn-sm" data-recheck="${K.esc(p.ref)}">Ask Relworx</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No payments.</td></tr>'}
      </tbody></table></div>`;
    K.$('#pf').onsubmit = (e) => { e.preventDefault(); money(main, K.$('#ps').value, K.$('#pq').value.trim()); };
    bindPeople(main);
    main.querySelectorAll('[data-recheck]').forEach((btn) => btn.onclick = async () => {
      btn.disabled = true;
      try { const out = await K.api(`/admin/payments/${encodeURIComponent(btn.dataset.recheck)}/recheck`, {}); K.toast(out.status === 'successful' ? 'Confirmed by Relworx and applied ✅' : `Relworx says: ${out.reason || out.status}`, 6000); }
      catch (e) { K.toast(e.message); }
      money(main, K.$('#ps').value, K.$('#pq').value.trim());
    });
  }

  // ---------- Reports and exports ----------
  // ---------- Performance: how the business is doing, against the time before and against the plan ----------
  let perfDays = 30;
  async function performanceTab(main) {
    const old = K.$('.perf', main); if (old) old.style.opacity = '.5';   // keep the page still while new dates load
    const r = await K.api(`/admin/performance?days=${perfDays}`);
    if (tab !== 'performance') return;
    const n = r.now, b = r.before, dash = '–';
    const num = (v, u) => (v == null ? dash : u === 'ugx' ? K.ugx(v) : u === '%' ? `${v}%` : Number(v).toLocaleString());
    const day = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Kampala' });
    // A number with its change against the time before. up: true when more is better, false when less is.
    // Percentages are compared in points, everything else in percent.
    const tile = (label, v, was, up, show = (x) => num(x)) => {
      let change = '';
      if (was !== undefined) {
        const pts = show(1) === '1%';
        if (v == null || was == null || (!was && !pts)) change = '<span class="small muted">nothing to compare yet</span>';
        else {
          const d = pts ? Math.round((v - was) * 10) / 10 : Math.round((100 * (v - was)) / Math.abs(was));
          change = `<span class="small pf-d${d ? ((d > 0) === up ? ' good' : ' bad') : ''}">${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${Math.abs(d)}${pts ? ' points' : '%'}</span> <span class="small muted">vs ${show(was)}</span>`;
        }
      }
      return `<div class="kpi"><span class="small muted">${label}</span><b>${v == null ? dash : show(v)}</b>${change}</div>`;
    };
    const ugx = (v) => (v < 0 ? '−' : '') + K.ugx(Math.abs(v)), pc = (v) => `${v}%`, secs = (v) => (v < 90 ? `${v} sec` : `${Math.round(v / 6) / 10} min`), min = (v) => `${v} min`;
    const money = [['Commission', n.commission, `${r.commissionPct}% of fares`], ['Flytte Pass sales', n.passes, ''], ['Cash-out fees from drivers', n.cashoutFees, ''], ['Rider discounts', -n.discounts, 'Flytte pays these, not the driver'],
      ['Invite rewards', -n.rewards, ''], ['Driver bonuses', -n.bonuses, ''], ['Refunds', -n.refunds, ''], ['Payment fees', -n.fees, 'Relworx, in and out']].filter(([k, v]) => v || k === 'Commission');
    const newish = r.plan.since && Date.now() - new Date(r.plan.since).getTime() < 60 * 864e5;
    main.innerHTML = `<div class="perf">
      <div class="row pf-top"><h1 class="grow">Performance</h1><button class="btn btn-sm no-print" id="pfPrint">Print or save as PDF</button></div>
      <p class="small muted">${day(r.from)} to ${day(r.to)}, compared with the ${r.days} days before.</p>
      <div class="row no-print pf-days" role="group" aria-label="Period">${[7, 30, 90].map((d) => `<button class="btn btn-sm" data-days="${d}" aria-pressed="${d === r.days}">Last ${d} days</button>`).join('')}</div>
      <div class="kpis">${tile('Completed trips', n.trips, b.trips, true)}${tile('Rider spend', n.fares, b.fares, true, ugx)}${tile('Left after direct costs', n.left, b.left, true, ugx)}${tile('Requests that got a driver', n.servedPct, b.servedPct, true, pc)}</div>
      <div class="card pf-card"><h2>Trips a day</h2><div id="pfDaily"></div></div>

      <h2>Against the plan</h2>
      <p class="small muted">The plan expects each number to be within ${r.plan.tolerance}% after the first 60 days.${newish ? ' It’s still early, so treat these as a guide.' : ''}</p>
      <div class="table-wrap"><table><thead><tr><th>What</th><th>Plan</th><th>Now</th><th>Difference</th><th>Result</th></tr></thead><tbody>${r.plan.rows.map((x) => `<tr><td><b>${x.label}</b></td><td>${x.max ? 'up to ' : ''}${num(x.plan, x.unit)}</td><td>${num(x.actual, x.unit)}</td><td>${x.off == null ? dash : `${x.off > 0 ? '+' : x.off < 0 ? '−' : ''}${Math.abs(x.off)}%`}</td>
        <td>${x.ok == null ? '<span class="muted">No trips yet</span>' : x.ok ? '<span class="badge ok">✓ On plan</span>' : '<span class="badge bad">! Off plan</span>'}</td></tr>`).join('')}</tbody></table></div>

      <h2>Money</h2>
      <div class="table-wrap"><table class="pf-money"><thead><tr><th>Line</th><th>Amount</th><th>Note</th></tr></thead><tbody>${money.map(([k, v, note]) => `<tr><td>${k}</td><td class="n">${ugx(v)}</td><td class="small muted">${note}</td></tr>`).join('')}
        <tr><td><b>Left after direct costs</b></td><td class="n"><b>${ugx(n.left)}</b></td><td class="small muted">Before salaries, marketing, licences and hosting</td></tr></tbody></table></div>
      <div class="kpis"><div class="kpi"><span class="small muted">Commission drivers owe now</span><b>${K.ugx(r.owed.total)}</b><span class="small muted">${r.owed.drivers} driver${r.owed.drivers === 1 ? '' : 's'}</span></div>
        <div class="kpi"><span class="small muted">Trips riders haven’t paid yet</span><b>${K.ugx(r.unpaid.total)}</b><span class="small muted">${r.unpaid.trips} trip${r.unpaid.trips === 1 ? '' : 's'}</span></div></div>

      <h2>Riders and drivers</h2>
      <div class="kpis">${tile('Riders who took a trip', n.riders, b.riders, true)}${tile('New riders', n.newRiders, b.newRiders, true)}${tile('New riders who came back', n.newRidersBackPct, b.newRidersBackPct, true, pc)}${tile('Drivers who did a trip', n.drivers, b.drivers, true)}
        ${tile('Typical time to find a driver', n.acceptSecs, b.acceptSecs, false, secs)}${tile('Typical wait for pickup', n.pickupMins, b.pickupMins, false, min)}${tile('Average driver rating', n.rating)}</div>

      <h2>Where riders found nobody</h2>
      <p class="small muted">${n.unserved ? `${n.unserved} of ${n.asked} requests ended without a driver, or the rider gave up waiting. Sign up or send drivers here first.` : 'Every request got a driver in this period.'}</p>
      ${r.gaps.length ? `<div class="table-wrap"><table><thead><tr><th>Area</th><th>No driver</th><th>All requests</th><th>Riders</th><th></th></tr></thead><tbody>${r.gaps.map((g) => `<tr><td><b>${K.esc(g.name || 'Unnamed place')}</b></td><td>${g.unserved}</td><td>${g.asked}</td><td>${g.riders}</td><td><a class="no-print" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${Number(g.lat)},${Number(g.lng)}">Map</a></td></tr>`).join('')}</tbody></table></div>
      <div class="card pf-card"><h2>When it happens</h2><p class="small muted">Requests with no driver, by hour of the day.</p><div id="pfHours"></div></div>` : ''}</div>`;
    main.querySelectorAll('[data-days]').forEach((x) => x.onclick = () => { perfDays = +x.dataset.days; performanceTab(main).catch((e) => K.toast(e.message)); });
    K.$('#pfPrint').onclick = () => window.print();
    columns(K.$('#pfDaily'), r.series.map((x) => ({ label: day(x.day), value: x.trips, more: `${K.ugx(x.commission)} commission` })), 'trips', ['Day', 'Trips']);
    const hr = (h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
    if (r.gaps.length) columns(K.$('#pfHours'), r.hours.map((x) => ({ label: hr(x.h), tip: `${hr(x.h)} to ${hr((x.h + 1) % 24)}`, value: x.unserved, more: `of ${x.asked} requests` })), 'without a driver', ['Hour', 'No driver']);
  }

  // A plain column chart: one series, one axis. Hover, tap or arrow keys show each value; the same
  // numbers are in the table underneath.
  function columns(el, rows, unit, heads) {
    const max = Math.max(...rows.map((x) => x.value));
    const step = [1, 2, 5].flatMap((m) => [0, 1, 2, 3, 4, 5].map((p) => m * 10 ** p)).sort((a, b) => a - b).find((s) => s * 4 >= max) || 1;
    const top = Math.max(step, Math.ceil(max / step) * step), ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
    const every = Math.ceil(rows.length / 6), best = rows.findIndex((x) => x.value === max);
    el.className = 'cols';
    el.innerHTML = `<div class="cols-plot" tabindex="0" role="img" aria-label="Column chart. The highest is ${max} ${unit}, ${K.esc(rows[best].tip || rows[best].label)}. Use the arrow keys to read each value.">
        ${ticks.map((v) => `<i class="cols-grid" style="bottom:${(100 * v) / top}%"><span>${v.toLocaleString()}</span></i>`).join('')}
        <div class="cols-bars">${rows.map((x, i) => `<div class="cols-hit" data-i="${i}"><b style="height:${(100 * x.value) / top}%">${max && i === best ? `<em>${x.value.toLocaleString()}</em>` : ''}</b></div>`).join('')}</div><div class="cols-tip hidden" role="status"></div></div>
      <div class="cols-x">${rows.map((x, i) => `<span>${i % every === 0 ? K.esc(x.label) : ''}</span>`).join('')}</div>
      <details class="no-print"><summary class="small">Show as a table</summary><table><thead><tr><th>${heads[0]}</th><th>${heads[1]}</th><th></th></tr></thead><tbody>${rows.map((x) => `<tr><td>${K.esc(x.tip || x.label)}</td><td>${x.value.toLocaleString()}</td><td class="small muted">${K.esc(x.more)}</td></tr>`).join('')}</tbody></table></details>`;
    const plot = K.$('.cols-plot', el), tip = K.$('.cols-tip', el), hits = [...el.querySelectorAll('.cols-hit')];
    let at = -1;
    const pick = (i) => {
      hits.forEach((h, j) => h.classList.toggle('on', j === i)); at = i;
      tip.classList.toggle('hidden', i < 0); if (i < 0) return;
      const x = rows[i]; tip.innerHTML = '<b></b><span></span><span></span>';
      tip.children[0].textContent = `${x.value.toLocaleString()} ${unit === 'trips' && x.value === 1 ? 'trip' : unit}`; tip.children[1].textContent = x.tip || x.label; tip.children[2].textContent = x.more;
      const w = plot.clientWidth, c = hits[i].offsetLeft + hits[i].offsetWidth / 2 + hits[i].parentElement.offsetLeft;
      tip.style.left = Math.min(Math.max(0, c - tip.offsetWidth / 2), w - tip.offsetWidth) + 'px';
    };
    plot.onpointermove = plot.onpointerdown = (e) => { const h = e.target.closest('.cols-hit'); if (h) pick(+h.dataset.i); };
    plot.onpointerleave = () => pick(-1);
    plot.onfocus = () => { if (at < 0 && plot.matches(':focus-visible')) pick(rows.length - 1); };
    plot.onblur = () => pick(-1);
    plot.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); pick(at < 0 ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, at + d))); } };
  }

  async function exports(main) {
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    const monthAgo = new Date(Date.now() + 3 * 3600e3 - 30 * 86400e3).toISOString().slice(0, 10);
    const kinds = [['trips', 'Trips', 'Every trip with fare, discount, commission, refunds, fees and payment.'], ['payments', 'Payments', 'Mobile Money and card payments with Relworx fees.'],
      ['payouts', 'Driver cash outs', 'Every cash out, its status and fees.'], ['transactions', 'All money movements', 'Wallets and driver balances: top-ups, trip payments, commission, refunds, adjustments.'],
      ...(can('staff') ? [['audit', 'Audit log', 'Everything staff did, with who and when.']] : [])];
    main.innerHTML = `<h1>Reports &amp; exports</h1><p class="muted">Download a CSV file to open in Excel or Google Sheets. Dates are Kampala time; up to one year at a time. Each download is noted in the audit log.</p>
      <div class="row" style="gap:12px;flex-wrap:wrap;max-width:520px"><div class="fill"><label for="xf">From</label><input id="xf" type="date" value="${monthAgo}" max="${today}"></div><div class="fill"><label for="xt">To</label><input id="xt" type="date" value="${today}" max="${today}"></div></div>
      <div style="margin-top:14px">${kinds.map(([k, n, d]) => `<div class="card" style="display:flex;gap:12px;align-items:center;margin-bottom:10px;max-width:720px"><div class="grow"><b>${n}</b><br><span class="small muted">${d}</span></div><button class="btn btn-sm" data-x="${k}">Download CSV</button></div>`).join('')}</div>`;
    main.querySelectorAll('[data-x]').forEach((b) => b.onclick = async () => {
      b.disabled = true;
      try {
        const res = await fetch(K.url(`/api/admin/export/${b.dataset.x}?from=${K.$('#xf').value}&to=${K.$('#xt').value}`), { headers: { Authorization: 'Bearer ' + K.token() } });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Couldn’t make the file.');
        const name = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || `flytte-${b.dataset.x}.csv`;
        download(name, await res.text());
      } catch (e) { K.toast(e.message); }
      b.disabled = false;
    });
  }

  // ---------- Staff (super admin) ----------
  async function staffTab(main) {
    const r = await K.api('/admin/staff');
    const roleSel = (id, cur, dis) => `<select data-role="${id}" ${dis ? 'disabled' : ''}>${Object.entries(r.roles).map(([k, n]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    const state = (x) => !x.active ? '<span class="badge bad">off</span>' : x.authenticator ? '<span class="badge ok">active</span>' : x.inviteUntil ? `<span class="badge warn">invited</span><br><span class="tiny muted">link works until ${K.when(x.inviteUntil)}</span>` : '<span class="badge warn">not set up</span>';
    main.innerHTML = `<div class="row" style="align-items:flex-end;margin-bottom:6px;gap:8px;flex-wrap:wrap"><div class="grow"><h1 style="margin:0">Staff</h1>
        <p class="muted" style="margin:6px 0 0;max-width:720px">Add the people who work in this console. Each gets a one-time invite link (valid ${48} hours) to choose their own password and set up an authenticator app. Their role decides what they can see and do.</p></div>
        <button class="btn" id="upStaff">Upload a list</button><button class="btn btn-primary" id="addStaff">${K.ic('plus')} Add staff</button></div>
      <div class="table-wrap" style="margin-top:14px"><table><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Last active</th><th></th></tr></thead><tbody>
        ${r.staff.map((x) => { const self = x.id === me.id; return `<tr class="${x.active ? '' : 'faded'}"><td><b>${K.esc(x.name)}</b>${self ? ' <span class="small muted">(you)</span>' : ''}<br><span class="small muted">${K.esc(K.prettyPhone(x.phone))}</span></td>
          <td>${roleSel(x.id, x.role, self)}</td><td>${state(x)}</td><td class="small">${x.lastSeen ? K.when(x.lastSeen) : '—'}</td>
          <td style="white-space:nowrap">${self ? '' : `${x.active ? `<button class="btn btn-sm" data-inv="${x.id}" data-name="${K.esc(x.name)}">New invite link</button>` : ''}
            <button class="btn btn-sm ${x.active ? 'btn-danger-soft' : ''}" data-on="${x.id}" data-v="${!x.active}" data-name="${K.esc(x.name)}">${x.active ? 'Turn off' : 'Turn on'}</button>
            <button class="btn btn-ghost btn-sm" data-edit="${x.id}" data-name="${K.esc(x.name)}" data-phone="${K.esc(x.phone)}">Edit</button>`}</td></tr>`; }).join('')}
      </tbody></table></div>
      <h2 style="margin-top:26px">What each role can do</h2>
      <div class="table-wrap"><table><thead><tr><th>Area</th>${Object.values(r.roles).map((n) => `<th>${n}</th>`).join('')}</tr></thead><tbody>
        ${PERM_ROWS.map(([p, n]) => `<tr><td>${n}</td>${Object.keys(r.roles).map((k) => `<td>${(r.perms[p] || []).includes(k) ? (p === 'refund' && k === 'support' ? `Up to ${K.ugx(r.supportRefundMax)}` : '✓') : '<span class="muted">—</span>'}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>`;
    main.querySelectorAll('[data-role]').forEach((s) => s.onchange = async () => {
      if (!confirm(`Change this person’s role to ${r.roles[s.value]}? They’ll be signed out and sign in again with the new access.`)) { staffTab(main); return; }
      try { await K.api(`/admin/staff/${s.dataset.role}`, { role: s.value }); K.toast('Role changed'); } catch (e) { K.toast(e.message); }
      staffTab(main);
    });
    main.querySelectorAll('[data-on]').forEach((b) => b.onclick = async () => {
      const on = b.dataset.v === 'true';
      if (!on && !confirm(`Turn off ${b.dataset.name}? They’re signed out everywhere at once and can’t sign in until turned back on.`)) return;
      try { await K.api(`/admin/staff/${b.dataset.on}`, { active: on }); K.toast(on ? 'Turned on' : 'Turned off and signed out'); } catch (e) { K.toast(e.message); }
      staffTab(main);
    });
    main.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => form(`Edit ${b.dataset.name}`, [['name', 'Full name', b.dataset.name], ['phone', 'Phone number', K.prettyPhone(b.dataset.phone)]], 'Save',
      async (v) => { await K.api(`/admin/staff/${b.dataset.edit}`, v); K.toast('Saved'); staffTab(main); }));
    main.querySelectorAll('[data-inv]').forEach((b) => b.onclick = async () => {
      if (!confirm(`Make a new invite link for ${b.dataset.name}? Use it when their link ran out or they lost their phone. When they open it they choose a new password and set up the authenticator again.`)) return;
      try { const out = await K.api(`/admin/staff/${b.dataset.inv}/invite`, {}); showLinks([{ name: b.dataset.name, link: out.link }]); staffTab(main); } catch (e) { K.toast(e.message); }
    });
    K.$('#addStaff').onclick = () => {
      const m = K.modal(`<h2>Add staff</h2><form id="sf" novalidate>
        <label for="sf-n">Full name</label><input id="sf-n" name="name" required>
        <label for="sf-p">Phone number</label><input id="sf-p" name="phone" type="tel" placeholder="0772 123456" required>
        <p class="small muted">Use a number that isn’t a rider or driver account.</p>
        <label for="sf-r">Role</label><select id="sf-r" name="role">${Object.entries(r.roles).map(([k, n]) => `<option value="${k}" ${k === 'support' ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <p class="error" id="sf-err"></p><button class="btn btn-primary btn-block btn-lg" type="submit">Add and make invite link</button></form>`);
      const f = K.$('#sf', m.el);
      f.onsubmit = async (e) => {
        e.preventDefault(); busyBtn(f, true);
        try { const out = await K.api('/admin/staff', Object.fromEntries(new FormData(f).entries())); m.close(); showLinks([out]); staffTab(main); }
        catch (ex) { K.$('#sf-err', m.el).textContent = ex.message; busyBtn(f, false); }
      };
    };
    K.$('#upStaff').onclick = () => {
      const m = K.modal(`<h2>Upload a staff list</h2>
        <p class="small muted">A CSV file (Excel: <b>File → Save as → CSV</b>) with three columns: <b>name, phone, role</b>. Role is Super admin, Operations, Support or Finance. Up to 100 people.</p>
        <button class="btn btn-sm" id="tpl">Download an example file</button>
        <label for="up" style="margin-top:12px">Choose the file</label><input id="up" type="file" accept=".csv,text/csv,text/plain">
        <div id="prev" class="small" style="margin-top:10px"></div><p class="error" id="up-err"></p>
        <button class="btn btn-primary btn-block btn-lg" id="upGo" disabled>Add these staff</button>`);
      let rows = [];
      K.$('#tpl', m.el).onclick = () => download('flytte-staff-example.csv', 'name,phone,role\nAisha Nakato,0772 123456,Support\nJohn Okello,0701 234567,Operations\n');
      K.$('#up', m.el).onchange = async (e) => {
        const file = e.target.files[0]; if (!file) return;
        if (file.size > 200000) { K.$('#up-err', m.el).textContent = 'That file is too big for a staff list.'; return; }
        const cells = parseCsv(await file.text());
        const head = (cells[0] || []).map((x) => x.toLowerCase());
        const hasHead = head.includes('name') || head.includes('phone');
        const col = (n, i) => (hasHead ? head.indexOf(n) : i);
        rows = cells.slice(hasHead ? 1 : 0).map((c) => ({ name: c[col('name', 0)] || '', phone: c[col('phone', 1)] || '', role: c[col('role', 2)] || '' }));
        K.$('#prev', m.el).innerHTML = rows.length ? `<b>${rows.length} ${rows.length === 1 ? 'person' : 'people'}</b> found:<br>${rows.slice(0, 8).map((x) => `${K.esc(x.name)} · ${K.esc(x.phone)} · ${K.esc(x.role)}`).join('<br>')}${rows.length > 8 ? '<br>…' : ''}` : '';
        K.$('#up-err', m.el).textContent = rows.length ? '' : 'No rows found. Check the columns are name, phone, role.';
        K.$('#upGo', m.el).disabled = !rows.length;
      };
      K.$('#upGo', m.el).onclick = async () => {
        K.$('#upGo', m.el).disabled = true;
        try { const out = await K.api('/admin/staff/bulk', { rows }); m.close(); showLinks(out.results); staffTab(main); }
        catch (ex) { K.$('#up-err', m.el).textContent = ex.message; K.$('#upGo', m.el).disabled = false; }
      };
    };
  }
  const PERM_ROWS = [['view', 'Overview, live map, find people'], ['performance', 'Performance: trips, money and results against the plan'], ['drivers.manage', 'Approve, suspend and add drivers'], ['drivers.docs', 'See ID and permit documents'], ['riders.block', 'Block riders and drivers'],
    ['users.manage', 'Edit accounts, sign out of all phones'], ['users.password', 'Reset passwords'], ['trips.manage', 'Cancel a stuck trip'], ['help', 'Customer help and SOS'], ['refund', 'Refund trips'],
    ['wallet.adjust', 'Change wallets and driver balances'], ['money', 'Payments and driver cash outs'], ['export', 'Download reports'], ['settings', 'Pricing, commission, driver rules, promotions'],
    ['business.manage', 'Business account credit'], ['staff', 'Staff and the audit log']];
  // Invite links: shown once, to copy and send privately (WhatsApp, in person).
  function showLinks(list) {
    const good = list.filter((x) => x.link), bad = list.filter((x) => x.error);
    const m = K.modal(`<h2>${good.length ? 'Send each person their link' : 'Nobody was added'}</h2>
      ${good.length ? `<p class="small muted">Send each link privately, to that person only (WhatsApp or in person). It works once, for 48 hours. Anyone with the link can set up that account, so don’t post it in a group.</p>
        ${good.map((x, i) => `<div class="card" style="margin-bottom:8px"><b>${K.esc(x.name)}</b>${x.role ? ` · ${K.esc(ROLE_NAME[x.role] || x.role)}` : ''}<br><code class="link-code">${K.esc(x.link)}</code><br><button class="btn btn-sm" data-cp="${i}" style="margin-top:6px">Copy link</button></div>`).join('')}
        ${good.length > 1 ? '<button class="btn btn-sm" id="allCsv">Download all links (CSV)</button>' : ''}` : ''}
      ${bad.length ? `<h3 style="margin-top:12px">Not added (${bad.length})</h3><p class="small">${bad.map((x) => `Row ${x.row}: ${K.esc(x.name || '(no name)')}: ${K.esc(x.error)}`).join('<br>')}</p>` : ''}
      <button class="btn btn-block" data-close style="margin-top:10px">Done</button>`);
    m.el.querySelectorAll('[data-cp]').forEach((b) => b.onclick = () => copy(good[+b.dataset.cp].link, 'Link copied'));
    if (K.$('#allCsv', m.el)) K.$('#allCsv', m.el).onclick = () => download('flytte-staff-invites.csv', 'name,phone,role,invite link\n' + good.map((x) => [x.name, x.phone, ROLE_NAME[x.role] || x.role, x.link].map(csvCell).join(',')).join('\n') + '\n');
  }

  // ---------- Audit log (super admin) ----------
  async function audit(main) {
    const [list, st] = await Promise.all([K.api('/admin/audit'), K.api('/admin/staff')]);
    let rows = list;
    const fmt = (d) => d == null ? '' : typeof d !== 'object' ? K.esc(String(d)) : Object.entries(d).map(([k, v]) => `<span class="muted">${K.esc(k)}:</span> ${K.esc(typeof v === 'object' ? JSON.stringify(v) : String(v))}`).join(' · ');
    const draw = (more) => {
      const body = rows.map((x) => `<tr><td class="small">${K.when(x.at)}</td><td>${x.staff ? `<b>${K.esc(x.staff.name)}</b><br><span class="small muted">${K.esc(ROLE_NAME[x.staff.role] || x.staff.role || '')}</span>` : '—'}</td>
        <td><b>${K.esc(x.action)}</b>${x.target ? `<br><span class="small muted">${K.esc(x.target)}</span>` : ''}</td><td class="small" style="max-width:420px;overflow-wrap:anywhere">${fmt(x.detail)}</td><td class="small muted">${K.esc(x.ip || '')}</td></tr>`).join('');
      K.$('#al').innerHTML = body || '<tr><td colspan="5" class="muted">Nothing yet.</td></tr>';
      K.$('#older').classList.toggle('hidden', !more);
    };
    main.innerHTML = `<h1>Audit log</h1><p class="muted" style="max-width:760px">Every change made in this console, who made it and when, plus staff sign-ins. Nobody can edit or delete it from here. Passwords and codes are never recorded.</p>
      <form id="af" class="row" style="gap:8px;flex-wrap:wrap;margin:10px 0"><select id="as"><option value="">All staff</option>${st.staff.map((x) => `<option value="${x.id}">${K.esc(x.name)}</option>`).join('')}</select>
        <input id="aq" class="fill" placeholder="Search: refund, trip 1042, a name…" style="min-width:200px"><button class="btn" type="submit">Filter</button></form>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th><th>From</th></tr></thead><tbody id="al"></tbody></table></div>
      <button class="btn" id="older" style="margin-top:10px">Show older</button>`;
    const qs = () => `staff=${K.$('#as').value}&q=${encodeURIComponent(K.$('#aq').value.trim())}`;
    K.$('#af').onsubmit = async (e) => { e.preventDefault(); rows = await K.api('/admin/audit?' + qs()); draw(rows.length === 100); };
    K.$('#older').onclick = async () => { const more = await K.api(`/admin/audit?${qs()}&before=${rows[rows.length - 1].id}`); rows = rows.concat(more); draw(more.length === 100); };
    draw(rows.length === 100);
  }

  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#invite=')) { location.reload(); return; }
    const t = location.hash.slice(1); if (t && t !== tab && me) { tab = TABS.some(([id]) => id === t) ? t : 'overview'; show(); }
  });

  const invite = location.hash.startsWith('#invite=') ? location.hash.slice(8) : null;
  if (invite) { history.replaceState(null, '', location.pathname); K.session.clear(); inviteScreen(invite); }
  else if (K.token()) start(); else signIn();

  function beep() {
    try { const c = new AudioContext(); const o = c.createOscillator(); o.frequency.value = 660; o.connect(c.destination); o.start(); o.stop(c.currentTime + .6); } catch {}
  }
})();
