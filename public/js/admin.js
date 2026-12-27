// Flytte admin console
(function () {
  const root = document.getElementById('root');
  // The sections, in groups, and the staff permission each needs (src/staff.js). Staff only see what their role allows.
  const GROUPS = [['', [['overview', 'Home', 'view', 'home'], ['find', 'Find', 'view', 'search']]],
    ['Trips', [['trips', 'Trips', 'trips.view', 'nav'], ['help', 'Customer help', 'help', 'help'], ['safety', 'Safety', 'help', 'shield']]],
    ['People', [['drivers', 'Drivers', 'drivers.view', 'idcard'], ['checks', 'Photo and plate checks', 'drivers.manage', 'camera'], ['riders', 'Riders', 'riders.view', 'person'], ['companies', 'Business accounts', 'business.view', 'work']]],
    ['Money', [['company', 'Company money', 'company', 'wallet'], ['payouts', 'Driver cash outs', 'money', 'cash'], ['money', 'Payments', 'money', 'momo'], ['performance', 'Performance', 'performance', 'chart'], ['exports', 'Reports', 'export', 'receipt']]],
    ['Settings', [['pricing', 'Pricing', 'settings.view', 'tag'], ['promos', 'Promotions', 'settings.view', 'gift'], ['driverRules', 'Driver rules', 'settings.view', 'settings']]],
    ['Control', [['staff', 'Staff', 'staff', 'user'], ['security', 'Security', 'company', 'lock'], ['system', 'System', 'company', 'bolt'], ['audit', 'Audit log', 'staff', 'list']]]];
  const ALL_TABS = GROUPS.flatMap(([, t]) => t), SHORT = { checks: 'Checks', company: 'Money', help: 'Help' };
  let me = null, perms = [], TABS = [], MTABS = [], MORE = [], extra = null, lists = null, codesLeft = null;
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
    const mob = ['overview', 'drivers', 'trips', 'company', 'help', 'checks'].filter((id) => TABS.some(([t]) => t === id)).slice(0, 4);
    MTABS = [...mob.map((id) => { const t = ALL_TABS.find(([x]) => x === id); return [id, SHORT[id] || t[1], t[3]]; }), ['more', 'More', 'menu']];
    MORE = TABS.filter(([id]) => !mob.includes(id)).map(([id]) => id);
    codesLeft = meOut.backupLeft;
    extra = FlytteAdmin({ can, me, form, go: (id) => { tab = id; location.hash = id; show(); }, tidy: { busy: busyBtn, codes: newCodes }, counts: refreshCounts,
      live: { stats: () => stats, start: startLive, columns } });
    lists = FlytteLists({ can, extra, form, me, tab: () => tab, counts: refreshCounts, columns, showDocs, addDriver, decide, told, who, night: nightShareBlock, roleName: (r) => ROLE_NAME[r] || r });
    if (!TABS.some(([id]) => id === tab)) tab = 'overview';
    watchIdle();
    root.innerHTML = `<div class="shell"><nav class="side" aria-label="Admin sections">
      <div class="logo" style="display:flex;align-items:center;gap:8px"><svg class="fl-mark" width="13.8" height="26" viewBox="0 0 76.82 145.05" aria-hidden="true"><path class="f1" fill="#073B42" d="M76.82 0V21.29C76.82 27.37 73.58 32.99 68.31 36.03L26.95 59.91C23.05 62.16 7.5 68.5 0 86.42V57.23C0 49.27 4.25 41.9 11.15 37.92L26.95 28.8Z"/><path class="f2" fill="#0E6E73" d="M68.7 52.48V72.14C68.7 79.23 64.92 85.78 58.78 89.33L38.18 101.22C31.23 105.24 26.95 112.65 26.95 120.68V145.05H0V116.04C0 101.26 7.89 87.6 20.69 80.2L26.95 76.59Z"/></svg><span class="fl-word">flytte</span></div>
      ${GROUPS.map(([name, tabs]) => { const mine = tabs.filter(([, , p]) => can(p)); return mine.length ? `${name ? `<h2>${name}</h2>` : ''}${mine.map(([id, n, , ic]) => `<button data-t="${id}">${K.ic(ic)}<span class="grow">${n}</span><span class="count hidden" id="c-${id}"></span></button>`).join('')}` : ''; }).join('')}
      <button class="who" id="meBtn"><span class="who-i">${K.esc((me.name || '?').trim()[0] || '?').toUpperCase()}</span><span class="grow"><b>${K.esc(me.name)}</b><small>${K.esc(me.roleName || '')}</small></span>${K.ic('chev', 'sm')}</button></nav>
      <header class="m-top"><svg class="fl-mark" width="11.7" height="22" viewBox="0 0 76.82 145.05" aria-hidden="true"><path class="f1" fill="#073B42" d="M76.82 0V21.29C76.82 27.37 73.58 32.99 68.31 36.03L26.95 59.91C23.05 62.16 7.5 68.5 0 86.42V57.23C0 49.27 4.25 41.9 11.15 37.92L26.95 28.8Z"/><path class="f2" fill="#0E6E73" d="M68.7 52.48V72.14C68.7 79.23 64.92 85.78 58.78 89.33L38.18 101.22C31.23 105.24 26.95 112.65 26.95 120.68V145.05H0V116.04C0 101.26 7.89 87.6 20.69 80.2L26.95 76.59Z"/></svg>
        <b>Flytte <span>Admin</span></b><a class="m-sos hidden" id="m-sos" href="#safety">SOS</a></header>
      <main id="main"></main>
      <nav class="m-tabs" aria-label="Admin sections">${MTABS.map(([id, n, ic]) => `<button data-mt="${id}"><span class="m-ic">${K.ic(ic)}<i class="m-count hidden" id="m-${id}"></i></span><span>${n}</span></button>`).join('')}</nav></div>`;
    root.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { tab = b.dataset.t; location.hash = tab; show(); });
    root.querySelectorAll('[data-mt]').forEach((b) => b.onclick = () => { K.haptic && K.haptic(); if (b.dataset.mt === 'more') return moreSheet(); tab = b.dataset.mt; location.hash = tab; show(); });
    new MutationObserver(() => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(() => fitPhone(K.$('#main'))); }).observe(K.$('#main'), { childList: true, subtree: true });
    K.$('#meBtn').onclick = meSheet;
    sock = K.socket(K.token());
    sock.on('admin:sos', (a) => { K.toast(`SOS from ${a.user} on trip #${a.tripId}`, 10000); beep(); refreshCounts(); if (tab === 'safety' || tab === 'overview') show(); });
    sock.on('admin:new_driver', (d) => { K.toast(d.ready ? `${d.name} sent every document. Ready to check.` : `New driver signed up: ${d.name}`); refreshCounts(); });
    sock.on('admin:withdrawal', () => refreshCounts());
    sock.on('admin:change', (c) => { K.toast(`${c.name} sent a new ${c.kind === 'photo' ? 'profile photo' : 'vehicle / number plate'} to check`); refreshCounts(); if (tab === 'checks') show(); });
    sock.on('admin:report', (r) => { K.toast(`${r.label}: ${r.driver} (trip #${r.tripId})${r.paused ? ' · driver paused automatically' : ''}`, 10000); beep(); refreshCounts(); if (tab === 'checks') show(); });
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
    const n = moreCounts(); set('more', MORE.reduce((a, id) => a + (n[id] || 0), 0));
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
    ({ ...extra, ...lists, overview: extra.home, checks, driverRules, pricing, promos, exports, staff: staffTab, safety: (m) => lists.safety(m, stats.nightShare) }[tab] || extra.home)(main).then(() => viewOnly(main)).catch((e) => { main.innerHTML = `<p class="error">${K.esc(e.message)}</p>`; });
  }

  // Settings and business accounts are read-only for staff whose role can't change them.
  function viewOnly(main) {
    const need = { driverRules: 'settings', pricing: 'settings', promos: 'settings' }[tab];
    if (!need || can(need)) return;
    main.querySelectorAll('input, select, textarea').forEach((x) => { x.disabled = true; });
    main.querySelectorAll('button').forEach((b) => { b.disabled = true; b.title = 'Your role can view this, not change it'; });
    const h = main.querySelector('h1');
    if (h && !main.querySelector('.view-only')) h.insertAdjacentHTML('afterend', '<p class="ls-intro view-only">You can look, but your role can’t change this.</p>');
  }

  const moreCounts = () => ({ payouts: stats.pendingWithdrawals, safety: stats.openSos, help: stats.openIssues, drivers: stats.pendingDrivers, checks: (stats.pendingChanges || 0) + (stats.openReports || 0) });
  const setRow = (ic, name, attrs, end = '') => `<button type="button" class="set-row" ${attrs}>${ic ? K.ic(ic) : ''}<span class="grow">${name}</span>${end}${K.ic('chev', 'sm')}</button>`;
  // The rest of the sections, as a sheet.
  function moreSheet() {
    const c = moreCounts();
    const m = K.modal(`<h2 data-done>More</h2><div class="set-card list">${setRow('person', `<b>${K.esc(me.name)}</b><small>${K.esc(me.roleName || '')}</small>`, 'data-me')}</div>
      ${GROUPS.map(([name, tabs]) => { const mine = tabs.filter(([id]) => MORE.includes(id)); return mine.length ? `${name ? `<h3 class="set-h">${name}</h3>` : ''}<div class="set-card list">${mine.map(([id, n, , ic]) => setRow(ic, `<b>${n}</b>`, `data-go="${id}" ${tab === id ? 'aria-current="page"' : ''}`, c[id] ? `<span class="count ${id === 'safety' ? 'red' : ''}">${c[id]}</span>` : '')).join('')}</div>` : ''; }).join('')}`);
    m.el.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => { m.close(); tab = b.dataset.go; location.hash = tab; show(); });
    K.$('[data-me]', m.el).onclick = () => { m.close(); meSheet(); };
  }
  // Your own account: light or dark, backup codes, sign out.
  function meSheet() {
    const now = K.themePref();
    const m = K.modal(`<h2 data-done>${K.esc(me.name)}</h2><h3 class="set-h">Appearance</h3>
      <div class="seg" role="radiogroup" aria-label="Appearance">${[['light', 'Light'], ['dark', 'Dark'], ['auto', 'Automatic']].map(([v, n]) => `<button type="button" role="radio" data-th="${v}" aria-checked="${v === now}">${n}</button>`).join('')}</div>
      <h3 class="set-h">Sign-in</h3><div class="set-card list">${setRow('lock', `<b>New backup codes</b>${codesLeft == null ? '' : `<small>${codesLeft} left</small>`}`, 'data-codes')}</div>
      <button class="btn btn-block red" data-out>Sign out</button>`);
    m.el.querySelectorAll('[data-th]').forEach((b) => b.onclick = () => { K.setTheme(b.dataset.th); m.el.querySelectorAll('[data-th]').forEach((x) => x.setAttribute('aria-checked', x === b)); });
    K.$('[data-codes]', m.el).onclick = () => { m.close(); newCodes(); };
    K.$('[data-out]', m.el).onclick = () => staffLogout();
  }
  function newCodes() {
    form('New backup codes', [['code', 'Code from your authenticator app', '', 'tel']], 'Next', async (v) => {
      const out = await K.api('/me/staff/backup-codes', { code: v.code });
      codesLeft = out.backupCodes.length;
      const text = 'Flytte Admin backup codes (each works once)\n' + out.backupCodes.join('\n') + '\n';
      const m2 = K.modal(`<h2 data-done>Your new backup codes</h2><p class="muted">Each one signs you in once if you lose your phone. Keep them private.</p>
        <div class="backup-codes">${out.backupCodes.map((c) => `<code>${K.esc(c)}</code>`).join('')}</div><button class="btn btn-block" id="c1">Copy</button><button class="btn btn-block" id="c2">Download</button>`);
      K.$('#c1', m2.el).onclick = () => copy(text, 'Backup codes copied');
      K.$('#c2', m2.el).onclick = () => download('flytte-backup-codes.txt', text, 'text/plain');
    }, 'Your old backup codes stop working.');
  }

  // Phones: tables become cards (each value labelled with its column), and long notes fold to two lines.
  function fitPhone(main) {
    if (!main) return;
    main.querySelectorAll('table:not(.fitted, .keep)').forEach((t) => {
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


  async function startLive() {
    liveMap = K.map('liveMap', K.KAMPALA, 12);
    liveLayer = L.layerGroup().addTo(liveMap);
    await loadLive();
    clearInterval(liveTimer); liveTimer = setInterval(loadLive, 5000);
  }

  // Night-trip sharing: whether SMS is set up, and what went out since Monday (Kampala time).
  function nightShareBlock(n) {
    if (!n) return '';
    const w = n.week || {}, on = { live: ['On', 'ok'], demo: ['Test mode', 'warn'] }[n.sms] || ['Off', 'bad'];
    const line = (title, value, sub) => extra.row({ title, value, sub });
    return extra.group('Night trips shared this week', line('Text messages', `<em class="tone ${on[1]}">${on[0]}</em>`) + line('Sent by text', w.sms || 0) + line('Offered on WhatsApp', w.whatsapp || 0, `${w.opened || 0} opened by the rider`) + line('Failed', w.failed || 0),
      on[0] === 'Off' ? 'Add EGOSMS_USERNAME and EGOSMS_PASSWORD in Railway. Until then riders send it on WhatsApp.' : '', 'id="nightShareKpis"');
  }

  async function loadLive() {
    if (!liveLayer) return;
    const live = await K.api('/admin/live').catch(() => null);
    if (!live || !document.getElementById('liveMap')) return;
    liveLayer.clearLayers();
    live.drivers.forEach((d) => L.marker([d.lat, d.lng], { icon: d.busy ? K.divIcon('<div style="width:16px;height:16px;border-radius:50%;background:#F2B544;border:3px solid #073B42"></div>', [16, 16]) : K.divIcon(`<div class="veh" style="width:30px;height:30px">${d.vehicle === 'car' ? '<svg viewBox="0 0 40 40" style="width:26px;height:26px"><rect x="12.5" y="4" width="15" height="32" rx="6" fill="#141414" stroke="#fff" stroke-width="1.6"/></svg>' : '<svg viewBox="0 0 40 40" style="width:26px;height:26px"><rect x="17" y="3" width="6" height="34" rx="3" fill="#141414" stroke="#fff" stroke-width="1.4"/><circle cx="20" cy="21" r="5.5" fill="#F2B544" stroke="#141414" stroke-width="1.8"/></svg>'}</div>`, [30, 30]) }).bindPopup(`<b>${K.esc(d.name)}</b><br>${K.esc(d.plate)}<br>${d.busy ? 'On a trip' : 'Free'}`).addTo(liveLayer));
    live.trips.filter((t) => t.status === 'requested').forEach((t) => L.marker([t.pickup.lat, t.pickup.lng], { icon: K.divIcon('<div class="pin-ci" style="background:#fff;border-color:#000"></div>', [16, 16]) }).bindPopup(`Trip #${t.id} · ${K.esc(t.rider.name)} · waiting`).addTo(liveLayer));
  }

  const who = (list) => list.map((x) => `${x.name} (${x.status === 'pending' ? 'waiting for approval' : x.status})`).join(', ');
  const told = (out) => (out.texted === undefined ? '' : out.texted ? '. They’ve been sent an SMS.' : '. The SMS didn’t go through, so please call them.');
  // Approve, reject or pause. If another driver has the same plate, the team decides whether they share the vehicle.
  async function decide(id, body) {
    try { return await K.api(`/admin/drivers/${id}/status`, body); }
    catch (e) {
      if (e.code === 'SAME_PLATE' && await extra.sure('Same number plate', `${K.esc(e.message)} Approve only if they share this vehicle.`, 'Approve', false)) return decide(id, { ...body, samePlateOk: true });
      if (e.code !== 'SAME_PLATE') K.toast(e.message, 6000);
      return null;
    }
  }
  const REASONS = ['Your face isn’t clear in the profile photo.', 'The National ID photo isn’t clear.', 'The driving permit photo isn’t clear.', 'The vehicle photos aren’t clear.', 'The number plate doesn’t match the vehicle photo.'];

  // Photo and plate checks: changes drivers asked for, and riders' reports that something didn't match.
  async function checks(main) {
    const [changes, reports] = await Promise.all([K.api('/admin/changes'), K.api('/admin/reports')]);
    const img = (src, cap) => `<figure>${src ? `<a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="${K.esc(cap)}" loading="lazy" decoding="async"></a>` : '<div class="noimg">None</div>'}<figcaption>${K.esc(cap)}</figcaption></figure>`;
    const veh = (v) => `<b class="plate-tag">${K.esc(v.plate || 'No plate')}</b><br><span class="small muted">${K.esc([v.vehicleColor, v.vehicleMake].filter(Boolean).join(' '))}</span>`;
    main.innerHTML = `<h1>Photo and plate checks</h1>
      <p class="ls-intro">Riders keep seeing the approved photo and plate until you decide.</p>
      ${changes.map((c) => `<div class="check-card" data-c="${c.id}">
          <div class="sos-h"><b>${K.esc(c.driver.name)}</b><span>${c.kind === 'photo' ? (c.driver.status === 'approved' ? 'New profile photo' : 'Sign-up photo') : 'New vehicle or plate'}, ${K.when(c.at)}</span></div>
          ${c.kind === 'photo'
            ? `<div class="doc-thumbs four">${img(c.current.photo, 'Approved photo')}${img(c.requested.photo, 'New photo')}${img(c.compare.national_id, 'National ID')}${img(c.compare.license, 'Driving permit')}</div>
               <p class="small muted">Is it clearly the same person?</p>`
            : `<div class="veh-compare"><div><span class="small muted">Now</span><br>${veh(c.current)}</div><div><span class="small muted">Asked for</span><br>${veh(c.requested)}</div></div>
               <div class="doc-thumbs">${img(c.current.photo, 'Vehicle now')}${img(c.requested.photo, 'New photo')}</div>
               <p class="small muted">Does the plate in the new photo match what they typed?</p>${c.samePlate ? `<p class="review-note pending"><span><b>Plate used twice</b>${K.esc(who(c.samePlate))}. Approve only if they share this vehicle.</span></p>` : ''}`}
          <div class="sos-b"><button type="button" class="btn btn-danger-soft" data-dec="reject">Reject</button><button type="button" class="btn btn-primary" data-dec="approve">Approve</button></div>
        </div>`).join('') || '<div class="ls-none">Nothing to check</div>'}
      <h2 class="ag-h rp-h">Reports from riders</h2><div id="reports"></div>`;
    const decided = async (id, decision, note, say) => { await K.api(`/admin/changes/${id}`, { decision, note }); K.toast(say); await refreshCounts(); show(); };
    main.querySelectorAll('[data-c]').forEach((card) => card.querySelectorAll('[data-dec]').forEach((b) => extra.press(b, async () => {
      if (b.dataset.dec === 'approve') return decided(card.dataset.c, 'approve', '', 'Approved. Riders see it from now on.');
      form('Reject this change', [['note', 'What’s wrong? The driver sees this', '', 'textarea']], 'Reject', async (v) => { if (!v.note.trim()) throw new Error('Write the reason, so the driver can fix it.'); await decided(card.dataset.c, 'reject', v.note.trim(), 'Rejected. The driver has been told why.'); });
    })));
    await lists.reports(K.$('#reports', main), reports, show);
  }

  // ---------- Settings pages: a title, a rounded group of fields, a short note ----------
  const fields = (title, rows, note = '') => `<section class="ag"><h2 class="ag-h">${title}</h2><div class="kpis">${rows.join('')}</div>${note ? `<p class="ag-f">${note}</p>` : ''}</section>`;
  const num = (id, label, value, more = 'min="0"') => `<div><label for="${id}">${label}</label><input id="${id}" type="number" inputmode="decimal" ${more} value="${value}"></div>`;
  const onOff = (id, label, on) => `<div><label><input type="checkbox" id="${id}" ${on ? 'checked' : ''}> ${label}</label></div>`;
  // An emptied or impossible box is pointed out, never saved as 0.
  function badField(root) {
    const wrong = [...root.querySelectorAll('input[type=number]')].find((i) => !i.value.trim() || !i.checkValidity() && !i.validity.stepMismatch);
    if (!wrong) return '';
    wrong.focus(); return wrong.value.trim() ? wrong.max ? `That number must be between ${wrong.min || 0} and ${wrong.max}.` : `That number must be ${wrong.min || 0} or more.` : 'Fill in this box first.';
  }

  async function driverRules(main) {
    const s = await K.api('/admin/settings'), d = s.drivers; let bonuses = s.bonuses;
    main.innerHTML = `<h1>Driver rules</h1><div class="two set-pg"><div>
        ${fields('Waiting and cancelling', [num('fw', 'Free waiting at pickup (min)', d.freeWaitMin, 'min="0" max="30"'), num('nf', 'No-show fee to driver (UGX)', d.noShowFee, 'min="0" step="500"'), num('cg', 'Free cancelling after a driver accepts (min)', d.cancelGraceMin, 'min="0" max="30"'), num('cf', 'Late cancelling fee to driver (UGX)', d.cancelFee, 'min="0" step="500"')], 'The no-show fee comes from the rider’s wallet, only when it covers it.')}
        ${fields('Pause cash trips when a driver owes', [num('dlb', 'Boda (UGX)', d.debtBoda, 'min="0" step="500"'), num('dlc', 'Car and Comfort (UGX)', d.debtCar, 'min="0" step="500"'), num('dln', 'New drivers (UGX)', d.debtNew, 'min="0" step="500"'), num('dld', 'New for this many days', d.newDays, 'min="0" max="90"')], 'Use 0 to never pause.')}</div>
      <div>${fields('Trips', [onOff('qn', 'Line up the next trip near drop-off', d.queueNext), onOff('sd', 'Show the destination before accepting', d.showDestination !== false), num('hh', 'Heading home, times a day', d.headingHomePerDay, 'min="0" max="10"')], 'With the destination hidden, drivers see only the trip length until they accept.')}
        ${fields('Safety', [num('mp', 'Pause after wrong face or plate reports', d.mismatchPauseReports, 'min="0" max="20"'), num('rd', 'Remind about documents (days before)', d.docReminderDays, 'min="1" max="90"')], 'Counts different riders over 30 days. Use 0 to never pause.')}
        <div id="bonus"></div></div></div>
      <button class="btn btn-primary" id="saveR">Save driver rules</button>`;
    const drawB = () => {
      const box = K.$('#bonus', main), edit = can('settings');
      box.innerHTML = extra.group('Bonuses', bonuses.map((b, i) => extra.row({ title: K.esc(b.title), sub: `${b.trips} trips in a ${b.period}`, value: `${K.ugx(b.reward)}<small>${b.active ? '<em class="tone ok">On</em>' : 'Off'}</small>`, act: `data-b="${i}"` })).join('') + (bonuses.length < 10 && edit ? extra.row({ title: 'Add a bonus', act: 'data-b="new"', cls: 'link', go: false }) : '') || extra.row({ title: 'None yet' }), 'Paid into the driver’s balance as soon as they reach it.');
      box.querySelectorAll('[data-b]').forEach((x) => { x.onclick = () => {
        const i = x.dataset.b === 'new' ? -1 : +x.dataset.b, b = bonuses[i] || { title: 'Complete 10 trips today', trips: 10, reward: 5000, period: 'day', active: true };
        const keep = async (list, say) => { bonuses = (await K.api('/admin/settings', { bonuses: list }, 'PUT')).bonuses; K.toast(say); drawB(); };
        const m = form(i < 0 ? 'Add a bonus' : 'Bonus', [['title', 'Name drivers see', b.title], ['trips', 'Trips', b.trips, 'number', { min: 1, max: 200 }], ['reward', 'Reward (UGX)', b.reward, 'number', { min: 0 }], ['period', 'In a', b.period, 'select', [['day', 'Day'], ['week', 'Week']]], ['active', 'On', b.active, 'check']], 'Save', (v) => {
          const wrong = badField(m.el); if (wrong) throw new Error(wrong);
          const nb = { ...b, title: v.title, trips: +v.trips, reward: +v.reward, period: v.period, active: !!v.active };
          return keep(i < 0 ? [...bonuses, nb] : bonuses.map((y, j) => (j === i ? nb : y)), 'Bonus saved');
        });
        if (i >= 0) { m.el.insertAdjacentHTML('beforeend', '<button type="button" class="btn btn-block red" data-rm>Remove this bonus</button>'); extra.press(K.$('[data-rm]', m.el), async () => { if (!(await extra.sure('Remove this bonus?', 'Drivers stop seeing it at once.', 'Remove'))) return; await keep(bonuses.filter((_, j) => j !== i), 'Bonus removed'); m.close(); }); }
      }; });
    };
    drawB();
    extra.press(K.$('#saveR'), async () => {
      const wrong = badField(main); if (wrong) return K.toast(wrong);
      const n = (x) => +K.$(x, main).value;
      await K.api('/admin/settings', { drivers: { freeWaitMin: n('#fw'), noShowFee: n('#nf'), cancelFee: n('#cf'), cancelGraceMin: n('#cg'), debtBoda: n('#dlb'), debtCar: n('#dlc'), debtNew: n('#dln'), newDays: n('#dld'), headingHomePerDay: n('#hh'), docReminderDays: n('#rd'), mismatchPauseReports: n('#mp'), queueNext: K.$('#qn').checked, showDestination: K.$('#sd').checked } }, 'PUT');
      K.toast('Driver rules saved. New trips use them straight away.');
    });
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
      m.el.innerHTML = `<h2 data-done>${K.esc(name)}</h2>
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
      m.dress();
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
        <button class="btn btn-primary btn-block btn-lg" type="submit" data-top="Add">Add</button>
      </form>`);
    const f = K.$('#df', m.el);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(f).entries());
      try { const out = await K.api('/admin/drivers', data); m.close(); K.toast(`${data.name} added. They can sign in to the Driver app now.${out.samePlate ? ` The same plate is used by ${who(out.samePlate)}.` : ''}`, out.samePlate ? 8000 : undefined); await refreshCounts(); show(); }
      catch (ex) { K.$('#err', m.el).textContent = ex.message; }
    };
  }

  async function pricing(main) {
    const s = await K.api('/admin/settings'), svc = s.services, fee = s.cashoutFee || {}, er = s.errand || {}, ps = s.pass || {}, dy = s.dynamic, ugx = (n) => K.ugx(n);
    main.innerHTML = `<h1>Pricing</h1><div id="rides"></div>
      <div class="two set-pg"><div>
        ${fields('Commission and matching', [num('cp', 'Flytte commission (%)', s.commissionPct, 'min="0" max="50"'), num('rad', 'Look for drivers within (km)', s.dispatchRadiusKm, 'min="1" max="30"'), num('to', 'Seconds to accept', s.offerTimeoutSec, 'min="8" max="60"')])}
        ${fields('Extras', [num('sf', 'Each extra stop (UGX)', s.stopFee, 'min="0" step="500"'), num('ef', 'Errand shopping fee (UGX)', er.shopFee ?? 2000, 'min="0" step="500"'), num('eb', 'Most a courier spends on an errand (UGX)', er.maxBudget ?? 200000, 'min="5000" step="5000"')])}
        ${fields('Driver cash outs', [num('mw', 'Smallest cash out (UGX)', s.minWithdrawal), num('cfp', 'Fee (%)', fee.pct ?? 3, 'min="0" max="10" step="0.1"'), num('cff', 'Plus a fixed fee (UGX)', fee.fixed ?? 0, 'min="0" step="50"'), num('cfw', 'Free cash outs a week', fee.freePerWeek ?? 0, 'min="0" max="7"')])}</div>
      <div>${fields('Busy times', [onOff('dyn', 'Raise fares when drivers are few', dy.enabled), onOff('wx', 'Raise fares when it rains', dy.weather), num('sens', 'How quickly fares rise (0.05 to 1)', dy.sensitivity, 'min="0.05" max="1" step="0.05"'), num('mb', 'Most a boda fare can multiply', dy.maxBoda, 'min="1" max="3" step="0.1"'), num('mc', 'Most a car fare can multiply', dy.maxCar, 'min="1" max="3" step="0.1"')], 'Riders always pay the price they accepted.')}
        <section class="ag" id="live">${extra.group('Central Kampala now', extra.row({ title: 'Checking…' }))}</section>
        ${fields(`Flytte Pass, ${ps.days ?? 30} days`, [onOff('ppe', 'Sell Flytte Pass', ps.enabled !== false), num('pp', 'Price (UGX)', ps.price ?? 15000, 'min="1000" step="500"'), num('ppc', 'Off each ride (%)', ps.percent ?? 10, 'min="0" max="50" step="1"'), num('ppm', 'Most off one ride (UGX)', ps.maxDiscount ?? 3000, 'min="0" step="500"')])}
        ${fields('Business and support', [num('bcl', 'Credit for new business accounts (UGX)', (s.business || {}).creditLimit ?? 0, 'min="0" step="10000"'), `<div><label for="sp">Support phone</label><input id="sp" type="tel" value="${K.esc(s.supportPhone || '')}" placeholder="Company number"></div>`], 'With credit at 0, business accounts pay first.')}</div></div>
      <button class="btn btn-primary" id="save">Save pricing</button>`;
    // Each ride type opens in a sheet and saves by itself, so nothing typed on the page is lost.
    const drawR = () => {
      const box = K.$('#rides', main);
      box.innerHTML = extra.group('Ride types', Object.entries(svc).map(([id, v]) => extra.row({ title: K.esc(v.name), sub: `${v.base.toLocaleString()} + ${v.perKm.toLocaleString()} a km + ${v.perMin} a min`, value: v.enabled ? `From ${v.minFare.toLocaleString()}${v.surge > 1 ? `<small>Always ×${v.surge}</small>` : ''}` : 'Off', act: `data-ride="${id}"` })).join(''), 'In UGX. Fares are rounded to the nearest UGX 100, or 500 above UGX 20,000.');
      box.querySelectorAll('[data-ride]').forEach((b) => { b.onclick = () => {
        const id = b.dataset.ride, v = svc[id], step = { min: 0, step: 50 };
        const m = form(v.name, [['base', 'To start (UGX)', v.base, 'number', step], ['perKm', 'Per km (UGX)', v.perKm, 'number', step], ['perMin', 'Per minute (UGX)', v.perMin, 'number', step], ['minFare', 'Lowest fare (UGX)', v.minFare, 'number', step], ['surge', 'Always multiply by', v.surge, 'number', { min: 1, max: 5, step: 0.1 }], ['blurb', 'What riders read under the name', v.blurb], ['enabled', 'Riders can book it', v.enabled, 'check']], 'Save', async (x) => {
          const wrong = badField(m.el); if (wrong) throw new Error(wrong);
          const out = await K.api('/admin/settings', { services: { [id]: { base: +x.base, perKm: +x.perKm, perMin: +x.perMin, minFare: +x.minFare, surge: +x.surge, blurb: x.blurb, enabled: !!x.enabled } } }, 'PUT');
          Object.assign(svc[id], out.services[id]); K.toast(`${v.name} saved. New requests use it right away.`); drawR();
        });
      }; });
    };
    drawR();
    const live = async () => {
      const box = K.$('#live', main); let c;
      try { c = await K.api('/admin/pricing/live'); } catch (e) { box.innerHTML = extra.group('Central Kampala now', extra.row({ title: K.esc(e.message) })); return; }
      const why = (x) => x.reasons.map((r) => ({ demand: 'Few drivers free', rain: 'Rain' }[r] || r)).join(', ') || 'Normal fares', set = c.rainSet == null ? '' : c.rainSet > 0 ? '4' : '0';
      box.innerHTML = extra.group('Central Kampala now', extra.row({ title: 'Boda and parcel', sub: why(c.boda), value: `×${c.boda.mult}` }) + extra.row({ title: 'Cars', sub: why(c.car), value: `×${c.car.mult}` }) + extra.row({ title: 'Rain', value: c.raining ? `${c.rainMm} mm an hour` : 'Dry' })
        + `<div class="ar"><div class="seg" role="radiogroup" aria-label="Rain">${[['', 'Live weather'], ['4', 'Raining'], ['0', 'Dry']].map(([v, t]) => `<button type="button" role="radio" data-rain="${v}" aria-checked="${v === set}">${t}</button>`).join('')}</div></div>`, 'Choose Raining or Dry only when the live weather is wrong.');
      box.querySelectorAll('[data-rain]').forEach((b) => { b.disabled = !can('settings'); b.onclick = async () => { try { await K.api('/admin/pricing/rain', { mm: b.dataset.rain === '' ? null : +b.dataset.rain }); await live(); } catch (e) { if (e.code !== 'CANCELLED') K.toast(e.message); } }; });
    };
    live();
    extra.press(K.$('#save'), async () => {
      const wrong = badField(main); if (wrong) return K.toast(wrong);
      const n = (x) => +K.$(x, main).value;
      await K.api('/admin/settings', { commissionPct: n('#cp'), dispatchRadiusKm: n('#rad'), offerTimeoutSec: n('#to'), minWithdrawal: n('#mw'), cashoutFee: { pct: n('#cfp'), fixed: n('#cff'), freePerWeek: n('#cfw') }, stopFee: n('#sf'), errand: { shopFee: n('#ef'), maxBudget: n('#eb') },
        pass: { price: n('#pp'), percent: n('#ppc'), maxDiscount: n('#ppm'), enabled: K.$('#ppe').checked }, business: { creditLimit: n('#bcl') }, supportPhone: K.$('#sp').value,
        dynamic: { enabled: K.$('#dyn').checked, weather: K.$('#wx').checked, sensitivity: n('#sens'), maxBoda: n('#mb'), maxCar: n('#mc') } }, 'PUT');
      K.toast('Pricing saved. New requests use it right away.');
    });
  }

  async function promos(main) {
    const [s, data] = await Promise.all([K.api('/admin/settings'), K.api('/admin/promos')]);
    const g = s.growth, edit = can('settings'), times = (n) => `${n} time${n === 1 ? '' : 's'}`, offer = (p) => (p.kind === 'flat' ? `${K.ugx(p.value)} off` : `${p.value}% off`), day = (x) => new Date(x).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Kampala' });
    main.innerHTML = `<h1>Promotions</h1><div class="two set-pg"><div>
        ${extra.group('Promo codes', data.promos.map((p, i) => extra.row({ title: K.esc(p.code), sub: `${offer(p)}, used ${times(p.uses)}`, value: p.active ? '<em class="tone ok">On</em>' : 'Off', act: `data-code="${i}"` })).join('') + (edit ? extra.row({ title: 'New promo code', act: 'data-new', cls: 'link', go: false }) : '') || extra.row({ title: 'None yet' }))}
        ${extra.group('Given so far', [['First-ride discounts', data.firstRide], ['Invite and points rewards', data.rewardsPaid], ['Promo codes', { n: data.promos.reduce((a, p) => a + p.uses, 0), spent: data.promos.reduce((a, p) => a + p.spent, 0) }]].map(([t, x]) => extra.row({ title: t, sub: times(x.n), value: K.ugx(x.spent) })).join(''), 'Flytte pays for these. Drivers always earn on the full fare.')}</div>
      <div>${fields('First ride', [onOff('fr-on', 'Discount on the first ride', g.firstRide.enabled), num('fr-p', 'Off (%)', g.firstRide.percent, 'min="0" max="100"'), num('fr-m', 'Up to (UGX)', g.firstRide.max, 'min="0" step="500"')])}
        ${fields('Invite a friend', [onOff('rf-on', 'Reward invites', g.referral.enabled), num('rf-a', 'The inviter gets (UGX)', g.referral.referrer, 'min="0" step="500"'), num('rf-b', 'The friend gets (UGX)', g.referral.friend, 'min="0" step="500"')])}
        ${fields('Flytte Rewards', [onOff('rw-on', 'Give points', g.rewards.enabled), num('rw-e', 'Points for every UGX 1,000', g.rewards.pointsPer1000), num('rw-p', 'Points to redeem', g.rewards.redeemPoints, 'min="1"'), num('rw-v', 'Worth (UGX)', g.rewards.redeemValue, 'min="0" step="500"')])}
        <button class="btn btn-primary" id="saveG">Save offers</button></div></div>`;
    extra.press(K.$('#saveG'), async () => {
      const wrong = badField(main); if (wrong) return K.toast(wrong);
      const n = (id) => +K.$('#' + id).value, on = (id) => K.$('#' + id).checked;
      await K.api('/admin/settings', { growth: { firstRide: { enabled: on('fr-on'), percent: n('fr-p'), max: n('fr-m') }, referral: { enabled: on('rf-on'), referrer: n('rf-a'), friend: n('rf-b') }, rewards: { enabled: on('rw-on'), pointsPer1000: n('rw-e'), redeemPoints: n('rw-p'), redeemValue: n('rw-v') } } }, 'PUT');
      K.toast('Offers saved');
    });
    main.querySelectorAll('[data-code]').forEach((b) => { b.onclick = () => {
      const p = data.promos[+b.dataset.code], line = (t, v) => (v ? extra.row({ title: t, value: v }) : '');
      const m = K.modal(`<h2 data-done>${K.esc(p.code)}</h2>
        ${extra.group('', line('Offer', offer(p)) + line('Most off a ride', p.max_discount ? K.ugx(p.max_discount) : '') + line('Lowest fare', p.min_fare ? K.ugx(p.min_fare) : '') + line('Ride types', p.services ? String(p.services).split(',').map((x) => K.esc((s.services[x.trim()] || { name: x }).name)).join(', ') : 'All') + line('For', p.first_ride_only ? 'First rides only' : 'Any ride') + line('Each rider', times(p.per_user)) + line('Ends', p.expires_at ? day(p.expires_at) : 'No end date') + line('Note', p.note ? K.esc(p.note) : ''))}
        ${extra.group('', line('Used', `${p.uses}${p.max_uses ? ` of ${p.max_uses}` : ''}`) + line('Cost so far', K.ugx(p.spent)))}
        ${extra.group('', extra.row({ title: p.active ? 'Switch off' : 'Switch on', act: 'data-flip', cls: p.active ? 'red' : 'link', go: false }))}`);
      extra.press(K.$('[data-flip]', m.el), async () => { await K.api(`/admin/promos/${p.code}/active`, { active: !p.active }); K.toast(p.active ? 'Switched off' : 'Switched on'); m.close(); promos(main); });
    }; });
    const add = K.$('[data-new]', main);
    if (add) add.onclick = () => form('New promo code', [['code', 'Code', '', 'text'], ['kind', 'Type', 'percent', 'select', [['percent', 'Percent off'], ['flat', 'UGX off']]], ['value', 'How much off', '', 'number', { min: 1 }], ['maxDiscount', 'Most off a ride (UGX), if you want a limit', '', 'number', { min: 0 }], ['minFare', 'Lowest fare it works on (UGX)', '', 'number', { min: 0 }],
      ['maxUses', 'How many times in all', '', 'number', { min: 1, placeholder: 'No limit' }], ['perUser', 'How many times each rider', 1, 'number', { min: 1 }], ['expiresAt', 'Last day', '', 'date'], ['service', 'Ride type', '', 'select', [['', 'All'], ...Object.entries(s.services).map(([id, v]) => [id, K.esc(v.name)])]], ['firstRideOnly', 'First rides only', false, 'check']], 'Create', async (v) => {
      await K.api('/admin/promos', { code: v.code, kind: v.kind, value: +v.value, maxDiscount: v.maxDiscount, minFare: v.minFare, maxUses: v.maxUses, perUser: v.perUser, expiresAt: v.expiresAt ? v.expiresAt + 'T23:59:59' : null, services: v.service ? [v.service] : [], firstRideOnly: !!v.firstRideOnly });
      K.toast('Promo code created'); promos(main);
    });
  }

  // ---------- Staff sign-in ----------
  const authBox = (inner) => {
    root.innerHTML = `<div class="staff-auth"><div class="card staff-card">
      <div class="logo-row"><svg class="fl-mark" width="13.8" height="26" viewBox="0 0 76.82 145.05" aria-hidden="true"><path fill="#073B42" d="M76.82 0V21.29C76.82 27.37 73.58 32.99 68.31 36.03L26.95 59.91C23.05 62.16 7.5 68.5 0 86.42V57.23C0 49.27 4.25 41.9 11.15 37.92L26.95 28.8Z"/><path fill="#0E6E73" d="M68.7 52.48V72.14C68.7 79.23 64.92 85.78 58.78 89.33L38.18 101.22C31.23 105.24 26.95 112.65 26.95 120.68V145.05H0V116.04C0 101.26 7.89 87.6 20.69 80.2L26.95 76.59Z"/></svg><b>Flytte <span>Admin</span></b></div>
      ${inner}</div></div>`;
    K.ready && K.ready();
  };
  const busyBtn = (f, on) => {
    const b = [...f.elements].find((x) => x.type === 'submit'); if (!b) return;
    b.disabled = on; if (on) b.dataset.label = b.dataset.label || b.textContent;
    if (on && b.closest('.pk-bar')) b.innerHTML = '<span class="spin"></span><span>Please wait</span>'; else b.textContent = on ? 'Please wait…' : b.dataset.label;
  };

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
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => K.toast(done)).catch(() => K.modal(`<h2 data-done>Copy this</h2><textarea readonly rows="6">${K.esc(text)}</textarea>`));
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

  // A small form in a dialog. fields: [name, label, value, type, options]. Types: any input, textarea, check, select (options: [[value, name]]).
  function form(title, list, button, onSave, note) {
    const box = ([n, l, v, t, o = {}]) => {
      const id = `ff-${n}`, val = K.esc(v == null ? '' : v);
      if (t === 'check') return `<label class="row ff-sw"><input type="checkbox" name="${n}" ${v ? 'checked' : ''}><span class="grow">${K.esc(l)}</span></label>`;
      const input = t === 'textarea' ? `<textarea id="${id}" name="${n}" rows="2" maxlength="200">${val}</textarea>` : t === 'select' ? `<select id="${id}" name="${n}">${o.map(([k, name]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${name}</option>`).join('')}</select>`
        : `<input id="${id}" name="${n}" type="${t || 'text'}" value="${val}" autocomplete="off" ${Object.entries(o).map(([k, x]) => `${k}="${x}"`).join(' ')}>`;
      return `<label for="${id}">${K.esc(l)}</label>${input}`;
    };
    const m = K.modal(`<h2>${K.esc(title)}</h2>${note ? `<p class="muted">${K.esc(note)}</p>` : ''}<form id="ff" novalidate>${list.map(box).join('')}
      <p class="error" id="ff-err" role="alert"></p><button class="btn btn-primary btn-block btn-lg" type="submit" ${button.length < 9 ? `data-top="${K.esc(button)}"` : ''}>${K.esc(button)}</button></form>`);
    const f = K.$('#ff', m.el);
    f.onsubmit = async (e) => {
      e.preventDefault(); busyBtn(f, true);
      try { await onSave(Object.fromEntries(new FormData(f).entries())); m.close(); }
      catch (ex) { K.$('#ff-err', m.el).textContent = ex.message; busyBtn(f, false); }
    };
    return m;
  }

  // A plain column chart: one series, one axis. Hover, tap or arrow keys show each value; the same
  // numbers are in the table underneath.
  function columns(el, rows, unit, heads, { show = (v) => v.toLocaleString(), short = show, slots = 0 } = {}) {   // slots: room for this many, so today's hours keep their places
    const max = Math.max(...rows.map((x) => x.value));
    const step = [1, 2, 5].flatMap((m) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((p) => m * 10 ** p)).sort((a, b) => a - b).find((s) => s * 4 >= max) || 1;
    const top = Math.max(step, Math.ceil(max / step) * step), ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
    const all = Math.max(rows.length, slots), every = Math.ceil(all / 6), best = rows.findIndex((x) => x.value === max);
    el.className = 'cols';
    el.innerHTML = `<div class="cols-plot" tabindex="0" role="img" aria-label="Column chart. The highest is ${show(max)} ${unit}, ${K.esc(rows[best].tip || rows[best].label)}. Use the arrow keys to read each value.">
        ${ticks.map((v) => `<i class="cols-grid" style="bottom:${(100 * v) / top}%"><span>${short(v)}</span></i>`).join('')}
        <div class="cols-bars">${rows.map((x, i) => `<div class="cols-hit" data-i="${i}"><b style="height:${(100 * x.value) / top}%">${max && i === best ? `<em>${short(x.value)}</em>` : ''}</b></div>`).join('')}${'<div class="cols-gap"></div>'.repeat(all - rows.length)}</div><div class="cols-tip hidden" role="status"></div></div>
      <div class="cols-x">${rows.map((x, i) => `<span>${i % every === 0 && (all < 12 || all - i > every / 2) ? K.esc(x.label) : ''}</span>`).join('')}${'<span></span>'.repeat(all - rows.length)}</div>
      <details class="no-print"><summary class="small">Show as a table</summary><table><thead><tr><th>${heads[0]}</th><th>${heads[1]}</th><th></th></tr></thead><tbody>${rows.map((x) => `<tr><td>${K.esc(x.tip || x.label)}</td><td>${show(x.value)}</td><td class="small muted">${K.esc(x.more)}</td></tr>`).join('')}</tbody></table></details>`;
    const plot = K.$('.cols-plot', el), tip = K.$('.cols-tip', el), hits = [...el.querySelectorAll('.cols-hit')];
    let at = -1;
    const pick = (i) => {
      hits.forEach((h, j) => h.classList.toggle('on', j === i)); at = i;
      tip.classList.toggle('hidden', i < 0); if (i < 0) return;
      const x = rows[i]; tip.innerHTML = '<b></b><span></span><span></span>';
      tip.children[0].textContent = `${show(x.value)} ${x.value === 1 ? unit.replace(/s$/, '') : unit}`; tip.children[1].textContent = x.tip || x.label; tip.children[2].textContent = x.more;
      const w = plot.clientWidth, c = hits[i].offsetLeft + hits[i].offsetWidth / 2 + hits[i].parentElement.offsetLeft;
      tip.style.left = Math.min(Math.max(0, c - tip.offsetWidth / 2), w - tip.offsetWidth) + 'px';
    };
    plot.onpointermove = plot.onpointerdown = (e) => { const h = e.target.closest('.cols-hit'); if (h) pick(+h.dataset.i); };
    plot.onpointerleave = () => pick(-1);
    plot.onfocus = () => { if (at < 0 && plot.matches(':focus-visible')) pick(rows.length - 1); };
    plot.onblur = () => pick(-1);
    plot.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); pick(at < 0 ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, at + d))); } };
  }

  // ---------- Reports ----------
  async function exports(main) {
    const ago = (d) => new Date(Date.now() + 3 * 3600e3 - d * 864e5).toISOString().slice(0, 10), today = ago(0);
    const kinds = [['trips', 'Trips', 'Fares, discounts, commission and refunds'], ['payments', 'Payments', 'Mobile Money and card, with Relworx’s fees'], ['payouts', 'Driver cash outs', 'What was sent, and the fees'],
      ['transactions', 'All money movements', 'Every change to a wallet or driver balance'], ...(can('staff') ? [['audit', 'Audit log', 'Everything staff did']] : [])];
    main.innerHTML = `<h1>Reports</h1><div class="cm"><section class="ag"><h2 class="ag-h">Dates</h2><div class="kpis"><div><label for="xf">From</label><input id="xf" type="date" value="${ago(30)}" max="${today}"></div><div><label for="xt">To</label><input id="xt" type="date" value="${today}" max="${today}"></div></div><p class="ag-f">Up to one year at a time.</p></section>
      ${extra.group('Download', kinds.map(([k, n, d]) => extra.row({ icon: 'receipt', title: n, sub: d, act: `data-x="${k}"`, go: false })).join(''), 'Opens in Excel or Google Sheets. Each download is noted in the audit log.')}</div>`;
    main.querySelectorAll('[data-x]').forEach((b) => extra.press(b, async () => {
      const res = await fetch(K.url(`/api/admin/export/${b.dataset.x}?from=${K.$('#xf').value}&to=${K.$('#xt').value}`), { headers: { Authorization: 'Bearer ' + K.token() } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Couldn’t make the file.');
      const name = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || `flytte-${b.dataset.x}.csv`;
      download(name, await res.text()); K.toast('Downloaded');
    }));
  }

  // ---------- Staff (super admin) ----------
  async function staffTab(main) {
    const r = await K.api('/admin/staff'), redo = () => staffTab(main);
    const state = (x) => (!x.active ? '<em class="tone bad">Off</em>' : x.authenticator ? '' : x.inviteUntil ? '<em class="tone warn">Invited</em>' : '<em class="tone warn">Not set up</em>');
    main.innerHTML = `<div class="ls-top"><h1>Staff</h1><button class="btn btn-primary" id="addStaff">${K.ic('plus')} Add staff</button></div><div class="cm">
      ${extra.group('', r.staff.map((x, i) => `<button type="button" class="ar li" data-s="${i}"><span class="av" aria-hidden="true">${K.esc((x.name || '?').trim()[0]).toUpperCase()}</span><span class="ar-t"><b>${K.esc(x.name)}${x.id === me.id ? ' (you)' : ''}</b><small>${r.roles[x.role] || K.esc(x.role)}</small></span><span class="ar-v">${state(x) || (x.lastSeen ? `<small>${K.when(x.lastSeen)}</small>` : '')}</span>${K.ic('chev', 'sm')}</button>`).join(''))}
      ${extra.group('', extra.row({ title: 'What each role can do', act: 'data-roles' }) + extra.row({ title: 'Upload a list of staff', act: 'id="upStaff"' }))}</div>`;
    K.$('[data-roles]', main).onclick = () => {
      const m = K.modal(`<h2 data-done>What each role can do</h2><div class="seg" role="radiogroup" aria-label="Role">${Object.entries(r.roles).map(([k, n], i) => `<button type="button" role="radio" data-r="${k}" aria-checked="${!i}">${n.replace('Super admin', 'Super')}</button>`).join('')}</div><div id="rl"></div>`);
      const draw = (k) => { K.$('#rl', m.el).innerHTML = extra.group('', PERM_ROWS.map(([p, n]) => { const yes = (r.perms[p] || []).includes(k); return `<div class="ar ${yes ? '' : 'no'}"><span class="ar-t"><b>${n}</b></span><span class="ar-v">${yes ? (p === 'refund' && k === 'support' ? `Up to ${K.ugx(r.supportRefundMax)}` : `${K.ic('check', 'sm')}<span class="sr-only">Yes</span>`) : 'No'}</span></div>`; }).join('')); };
      m.el.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { m.el.querySelectorAll('[data-r]').forEach((y) => y.setAttribute('aria-checked', y === b)); draw(b.dataset.r); }; }); draw(Object.keys(r.roles)[0]);
    };
    main.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => {
      const x = r.staff[+b.dataset.s], self = x.id === me.id, line = (t, v) => (v ? extra.row({ title: t, value: v }) : ''), act = (t, a, red) => extra.row({ title: t, act: `data-a="${a}"`, cls: red ? 'red' : 'link', go: false });
      const m = K.modal(`<h2 data-done>${K.esc(x.name)}</h2>
        ${extra.group('', line('Phone', K.esc(K.prettyPhone(x.phone))) + line('Role', r.roles[x.role]) + line('Status', state(x) || '<em class="tone ok">Active</em>') + line('Invite link works until', !x.authenticator && x.inviteUntil ? K.when(x.inviteUntil) : '') + line('Last active', x.lastSeen ? K.when(x.lastSeen) : 'Never'))}
        ${self ? '<p class="ag-f">Nobody can change their own access.</p>' : extra.group('', act('Edit name, phone or role', 'edit') + (x.active ? act('New invite link', 'link') : '') + act(x.active ? 'Turn off' : 'Turn on', 'flip', x.active))}`);
      const on = (a, fn) => { const y = K.$(`[data-a="${a}"]`, m.el); if (y) extra.press(y, fn); };
      on('edit', () => { m.close(); form(`Edit ${x.name}`, [['name', 'Full name', x.name], ['phone', 'Phone number', K.prettyPhone(x.phone)], ['role', 'Role', x.role, 'select', Object.entries(r.roles)]], 'Save', async (v) => {
        const { role, ...rest } = v; await K.api(`/admin/staff/${x.id}`, role === x.role ? rest : v); K.toast(role !== x.role ? 'Saved. They sign in again with the new role.' : 'Saved'); redo(); }, 'Changing the role signs them out.'); });
      on('link', async () => { if (!(await extra.sure('Make a new invite link?', `${K.esc(x.name)} chooses a new password and sets up the authenticator again.`, 'Make link', false))) return; const out = await K.api(`/admin/staff/${x.id}/invite`, {}); m.close(); showLinks([{ name: x.name, link: out.link }]); redo(); });
      on('flip', async () => { if (x.active && !(await extra.sure(`Turn off ${K.esc(x.name)}?`, 'They’re signed out at once and can’t sign in until you turn them back on.', 'Turn off'))) return; await K.api(`/admin/staff/${x.id}`, { active: !x.active }); K.toast(x.active ? 'Turned off and signed out' : 'Turned on'); m.close(); redo(); });
    }; });
    K.$('#addStaff').onclick = () => {
      const m = K.modal(`<h2>Add staff</h2><form id="sf" novalidate>
        <label for="sf-n">Full name</label><input id="sf-n" name="name" required>
        <label for="sf-p">Phone number</label><input id="sf-p" name="phone" type="tel" placeholder="0772 123456" required>
        <p class="small muted">Use a number that isn’t a rider or driver account.</p>
        <label for="sf-r">Role</label><select id="sf-r" name="role">${Object.entries(r.roles).map(([k, n]) => `<option value="${k}" ${k === 'support' ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <p class="error" id="sf-err"></p><button class="btn btn-primary btn-block btn-lg" type="submit" data-top="Add">Add</button></form>`);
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
        <button class="btn btn-primary btn-block btn-lg" id="upGo" data-top="Add" disabled>Add</button>`);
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
    ['business.manage', 'Business account credit'], ['staff', 'Staff and the audit log'], ['company', 'Company money, security and system']];
  // Invite links: shown once, to copy and send privately (WhatsApp, in person).
  function showLinks(list) {
    const good = list.filter((x) => x.link), bad = list.filter((x) => x.error);
    const m = K.modal(`<h2 data-done>${good.length ? 'Send each person their link' : 'Nobody was added'}</h2>
      ${good.length ? `<p class="small muted">Send each link privately, to that person only (WhatsApp or in person). It works once, for 48 hours. Anyone with the link can set up that account, so don’t post it in a group.</p>
        ${good.map((x, i) => `<div class="card" style="margin-bottom:8px"><b>${K.esc(x.name)}</b>${x.role ? ` · ${K.esc(ROLE_NAME[x.role] || x.role)}` : ''}<br><code class="link-code">${K.esc(x.link)}</code><br><button class="btn btn-sm" data-cp="${i}" style="margin-top:6px">Copy link</button></div>`).join('')}
        ${good.length > 1 ? '<button class="btn btn-sm" id="allCsv">Download all links (CSV)</button>' : ''}` : ''}
      ${bad.length ? `<h3 style="margin-top:12px">Not added (${bad.length})</h3><p class="small">${bad.map((x) => `Row ${x.row}: ${K.esc(x.name || '(no name)')}: ${K.esc(x.error)}`).join('<br>')}</p>` : ''}
      <button class="btn btn-block" data-close style="margin-top:10px">Done</button>`);
    m.el.querySelectorAll('[data-cp]').forEach((b) => b.onclick = () => copy(good[+b.dataset.cp].link, 'Link copied'));
    if (K.$('#allCsv', m.el)) K.$('#allCsv', m.el).onclick = () => download('flytte-staff-invites.csv', 'name,phone,role,invite link\n' + good.map((x) => [x.name, x.phone, ROLE_NAME[x.role] || x.role, x.link].map(csvCell).join(',')).join('\n') + '\n');
  }


  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#invite=')) { location.reload(); return; }
    const t = location.hash.slice(1); if (t && t !== tab && me) { tab = TABS.some(([id]) => id === t) ? t : 'overview'; show(); }
  });

  const invite = location.hash.startsWith('#invite=') ? location.hash.slice(8) : null;
  K.applyTheme();
  if (invite) { history.replaceState(null, '', location.pathname); K.session.clear(); inviteScreen(invite); }
  else if (K.token()) start(); else signIn();

  function beep() {
    try { const c = new AudioContext(); const o = c.createOscillator(); o.frequency.value = 660; o.connect(c.destination); o.start(); o.stop(c.currentTime + .6); } catch {}
  }
})();
