// Flytte admin: proving it's you, Home, Company money, Security and System. Loaded before admin.js, which calls Flytte.admin().
(function () {
  const plural = (n, one, many) => `${Number(n).toLocaleString()} ${n === 1 ? one : many || one + 's'}`;
  const signed = (n) => (n < 0 ? '−' : '') + K.ugx(Math.abs(n));
  const clock = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  // ---------- Apple-style lists ----------
  // A group: a small title, a rounded box of rows, a small note under it.
  const group = (title, rows, note = '', attrs = '') => `<section class="ag" ${attrs}>${title ? `<h2 class="ag-h">${title}</h2>` : ''}<div class="ag-box">${rows}</div>${note ? `<p class="ag-f">${note}</p>` : ''}</section>`;
  // A row. act: data attributes that make it a button. tone: ok, warn or bad colours the icon and value.
  const row = ({ icon, lead = '', title, sub, value, act, tone = '', go = true, cls = '' }) => {
    const tag = act ? 'button' : 'div';
    return `<${tag} class="ar ${cls} ${tone}" ${act ? `type="button" ${act}` : ''}>${lead}${icon ? `<span class="ar-ic">${K.ic(icon)}</span>` : ''}<span class="ar-t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${value != null && value !== '' ? `<span class="ar-v">${value}</span>` : ''}${act && go ? K.ic('chev', 'sm') : ''}</${tag}>`;
  };
  // A question with a red or normal answer. Resolves to true for yes.
  const sure = (title, text, yes, red = true) => new Promise((resolve) => {
    let r = false; const m = K.modal(`<h2>${title}</h2><p class="muted">${text}</p><button class="btn ${red ? 'btn-danger' : 'btn-primary'} btn-block btn-lg" data-yes>${yes}</button><button class="btn btn-block" data-close>Cancel</button>`, { ask: true, onClose: () => resolve(r) });
    K.$('[data-yes]', m.el).onclick = () => { r = true; m.close(); };
  });

  // ---------- Proving it's you ----------
  // Some requests come back asking for proof. This asks for the fingerprint or face (or a 6-digit code where that's
  // allowed), then sends the same request again with the one-time pass. The screens don't need to know.
  const raw = K.api;
  const say = (method, path, body) => {   // what's being approved, in words
    const b = body || {};
    if (path === '/admin/company/withdraw') return `Withdraw ${K.ugx(b.amount)}`;
    if (path === '/admin/company/record') return `Record ${K.ugx(b.amount)}`;
    if (path === '/admin/company/accounts') return 'Save a new number';
    if (path === '/admin/company/limit') return `Raise the daily limit to ${K.ugx(b.limit)}`;
    if (path === '/admin/company/unfreeze') return 'Turn payments back on';
    if (/settle$/.test(path)) return 'Settle this withdrawal';
    if (/^\/admin\/staff/.test(path)) return 'Change staff access';
    if (path === '/admin/settings') return 'Change settings';
    if (/promos/.test(path)) return 'Change a promo code';
    if (/refund$/.test(path)) return `Refund ${K.ugx(b.amount)}`;
    if (/adjust$/.test(path)) return `Change a balance by ${signed(+b.amount || 0)}`;
    if (/withdrawals/.test(path)) return 'Pay a driver';
    if (/keys/.test(path)) return 'Remove a passkey';
    return 'Approve this change';
  };
  const NO = 'Not confirmed, so nothing changed.';
  function proveIt(level, method, path, body) {
    return new Promise((resolve, reject) => {
      let pass = null;
      const m = K.modal(`<h2>Confirm it’s you</h2>
        <div class="step"><span class="step-ic">${K.ic('fingerprint')}</span><b>${K.esc(say(method, path, body))}</b>
          <button class="btn btn-primary btn-block btn-lg" data-key disabled>Use passkey</button>
          <form novalidate ${level === 'key' ? 'hidden' : ''}><label for="stepCode">Or type the code from your authenticator app</label>
            <input id="stepCode" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123 456"><button class="btn btn-block" type="submit">Use code</button></form>
          <p class="error" role="alert"></p></div>`, { onClose: () => (pass ? resolve(pass) : reject(Object.assign(new Error(NO), { code: 'CANCELLED' }))) });
      const key = K.$('[data-key]', m.el), f = K.$('form', m.el), err = K.$('.error', m.el);
      let opts = null;
      const load = async () => {
        key.disabled = true;
        try { opts = (await raw('/me/staff/step/options', { level, method, path, body: body || {} })).key; } catch (e) { err.textContent = e.message; return; }
        key.disabled = false;
        if (!opts) { key.hidden = true; const l = K.$('label', f); l.textContent = 'Type the code from your authenticator app'; }
      };
      const done = (p) => { pass = p; m.close(); };
      key.onclick = async () => {
        err.textContent = ''; key.disabled = true;
        try { done((await raw('/me/staff/step/prove', { credential: await K.passkey.use(opts) })).pass); }
        catch (e) { err.textContent = /^(NotAllowedError|AbortError)$/.test(e.name) ? 'That was cancelled. Try again.' : e.message; load(); }
      };
      f.onsubmit = async (e) => {
        e.preventDefault(); const b = f.querySelector('button'), code = f.stepCode.value.replace(/\s/g, '');
        if (!/^\d{6}$/.test(code)) { err.textContent = 'Type the 6 digits.'; return; }
        err.textContent = ''; b.disabled = true;
        try { done((await raw('/me/staff/step/prove', { code, method, path, body: body || {} })).pass); }
        catch (ex) { err.textContent = ex.message; b.disabled = false; f.stepCode.value = ''; f.stepCode.focus(); }
      };
      load();
    });
  }
  K.api = async (path, body, method, opts = {}) => {
    try { return await raw(path, body, method, opts); }
    catch (e) {
      if (e.code !== 'STEPUP' && e.code !== 'STEPUP_KEY') throw e;
      const verb = method || (body ? 'POST' : 'GET'), pass = await proveIt(e.code === 'STEPUP_KEY' ? 'key' : 'any', verb, path.split('?')[0], body);
      return raw(path, body, method, { ...opts, headers: { 'X-Flytte-Pass': pass } });
    }
  };

  window.FlytteAdmin = ({ can, go, form, tidy, me, live, counts }) => {
    const toastErr = (e) => { if (e.code !== 'CANCELLED') K.toast(e.message, 6000); };
    // Runs what a button does: one press at a time, and says what went wrong.
    const press = (el, fn) => { if (el) el.onclick = async () => { el.disabled = true; try { await fn(el); } catch (e) { toastErr(e); if (e.code === 'NEED_KEY') go('security'); } el.disabled = false; }; };
    const all = (root, sel, fn) => root.querySelectorAll(sel).forEach((el) => press(el, fn));

    // ---------- Home ----------
    const NEED = {
      sos: ['shield', (n) => plural(n, 'SOS alert'), 'safety', 'bad'], frozen: ['lock', () => 'Payments out are frozen', 'company', 'bad'], company: ['wallet', (n) => `${plural(n, 'company withdrawal')} about to leave`, 'company', 'warn'],
      unmatched: ['clock', (n) => `${plural(n, 'rider')} waiting over 2 minutes`, 'trips', 'warn'], stuck: ['trend', (n) => `${plural(n, 'trip')} open for over 3 hours`, 'trips', 'warn'],
      payments: ['momo', (n) => `${plural(n, 'payment')} not confirmed`, 'money'], cashouts: ['cash', (n) => `${plural(n, 'driver cash out')} to send`, 'payouts'],
      drivers: ['idcard', (n) => `${plural(n, 'driver')} to approve`, 'drivers'], expired: ['receipt', (n) => `${plural(n, 'driver document')} out of date`, 'drivers'],
      changes: ['camera', (n) => `${plural(n, 'photo or plate change')} to check`, 'checks'], reports: ['flag', (n) => `${plural(n, 'report')} about drivers`, 'checks'], issues: ['help', (n) => `${plural(n, 'help request')} to answer`, 'help'],
    };
    const SPANS = [['day', 'Today'], ['week', '7 days'], ['month', '30 days'], ['all', 'All']];
    const compact = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : n.toLocaleString());
    const count = (n) => Number(n).toLocaleString();
    // key, name, how it's written, and what the chart calls it
    const BIG = [['trips', 'Trips', count, 'trips'], ['fares', 'Fares', K.ugx, ''], ['commission', 'Commission', K.ugx, ''], ['joined', 'New riders', count, 'new riders']];
    let span = 'day', shown = 'trips', homeTimer = 0;
    // How a number moved against the time before. up: false when less is better.
    const change = (a, b, up = true) => {
      if (a == null || b == null || (!a && !b)) return '<small>No change</small>';
      const pc = b ? Math.round((100 * (a - b)) / Math.abs(b)) : null;
      return `<small>${a === b ? 'Same as before' : pc == null ? '<em class="flat">Up</em> from 0' : `<em class="${a > b === up ? 'up' : 'down'}">${a > b ? '▲' : '▼'} ${Math.abs(pc)}%</em> from ${compact(b)}`}</small>`;
    };
    async function home(main) {
      const [h] = await Promise.all([K.api('/admin/home'), counts()]);
      main.innerHTML = `<h1>${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Kampala' })}</h1>
        <div class="two" id="hmTop"></div>
        <section class="hm" aria-label="How Flytte is doing"><div class="seg hm-seg" role="radiogroup" aria-label="Period">${SPANS.map(([id, t]) => `<button type="button" role="radio" data-span="${id}" aria-checked="${id === span}" tabindex="${id === span ? 0 : -1}">${t}</button>`).join('')}</div><div id="hmNums" aria-live="polite"></div></section>
        <section class="ag"><h2 class="ag-h">Map</h2><div id="liveMap"></div><p class="ag-f">Black: free driver. Gold: on a trip. White: rider waiting.</p></section>`;
      const links = (el) => el.querySelectorAll('[data-to]').forEach((b) => b.onclick = () => go(b.dataset.to));
      const top = (x) => {
        const el = K.$('#hmTop', main), num = (label, v) => `<div class="fig"><span>${label}</span><b>${v}</b></div>`;
        el.innerHTML = group('Needs you', x.need.length ? x.need.filter((y) => NEED[y.kind]).map((y) => { const [icon, t, to, tone] = NEED[y.kind]; return row({ icon, title: t(y.n), tone: tone || '', act: `data-to="${to}"` }); }).join('') : row({ icon: 'check', title: 'Nothing is waiting', tone: 'ok' }))
          + group('Right now', `<div class="figs three keep">${num('On the road', x.now.live)}${num('Drivers online', x.now.online)}${num('Booked for later', x.now.scheduled)}</div>`, `${plural(x.all.drivers, 'approved driver')} and ${plural(x.all.riders, 'rider')} in all.`);
        links(el);
      };
      top(h);
      const box = K.$('#hmNums', main), segs = [...main.querySelectorAll('[data-span]')];
      const load = async () => {
        const want = span; box.classList.add('wait');
        const d = await K.api(`/admin/home/numbers?span=${want}`);
        if (want === span && box.isConnected) { numbers(box, d); links(box); box.classList.remove('wait'); }
      };
      const choose = (id) => { span = id; segs.forEach((b) => { const on = b.dataset.span === id; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }); load().catch((e) => { box.classList.remove('wait'); K.toast(e.message); }); };
      segs.forEach((b, i) => { b.onclick = () => choose(b.dataset.span); b.onkeydown = (e) => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); const n = segs[(i + s + segs.length) % segs.length]; n.focus(); choose(n.dataset.span); } }; });
      await load();
      // Kept fresh while it's open, but never under your finger.
      clearInterval(homeTimer);
      homeTimer = setInterval(async () => {
        if (!box.isConnected) return clearInterval(homeTimer);
        if (document.hidden || document.querySelector('.overlay') || box.matches(':hover, :focus-within')) return;
        try { top(await K.api('/admin/home')); await load(); } catch { box.classList.remove('wait'); }
      }, 60e3);
      await live.start();
    }
    function numbers(box, d) {
      const n = d.now, w = d.before, kla = { timeZone: 'Africa/Kampala' };
      const date = (x, o) => new Date(x).toLocaleDateString('en-GB', { ...kla, ...o });
      const versus = { day: 'yesterday by this time', week: 'the 7 days before', month: 'the 30 days before' }[d.span];
      const hr = (h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
      const name = (at) => {
        if (d.by === 'hour') return { label: hr(+at), tip: `${hr(+at)} to ${hr((+at + 1) % 24)}` };
        if (d.by === 'day') return { label: date(at, d.span === 'week' ? { weekday: 'short' } : { day: 'numeric', month: 'short' }), tip: date(at, { weekday: 'short', day: 'numeric', month: 'short' }) };
        if (d.by === 'week') return { label: date(at, { day: 'numeric', month: 'short' }), tip: `Week of ${date(at, { day: 'numeric', month: 'short' })}` };
        return { label: date(at, { month: 'short' }), tip: date(at, { month: 'long', year: 'numeric' }) };
      };
      const line = (title, value, cls = '') => row({ title, value, cls });
      const cash = [['Commission', n.commission], ['Flytte Pass sales', n.passes], ['Cash-out fees from drivers', n.cashoutFees], ['Rider discounts', -n.discounts], ['Invite rewards', -n.rewards], ['Driver bonuses', -n.bonuses], ['Refunds', -n.refunds], ['Payment fees', -n.fees]].filter(([k, v]) => v || k === 'Commission');
      const most = Math.max(1, ...d.services.map((s) => s.trips));
      const secs = (v) => (v < 90 ? `${v} sec` : `${Math.round(v / 6) / 10} min`);
      box.innerHTML = `<section class="ag"><div class="ag-box"><div class="figs hm-big" role="group" aria-label="Choose what the chart shows">${BIG.map(([k, t, show]) => `<button type="button" class="fig" data-show="${k}" aria-pressed="${k === shown}"><span>${t}</span><b>${show(n[k])}</b>${w ? change(n[k], w[k]) : ''}</button>`).join('')}</div><div id="hmChart"></div></div>
          <p class="ag-f">${versus ? `Compared with ${versus}.` : `Since ${date(d.from, { day: 'numeric', month: 'long', year: 'numeric' })}.`}</p></section>
        <div class="two"><div>${group('What Flytte earned', cash.map(([k, v]) => line(k, signed(v))).join('') + line('Left for Flytte', signed(n.left), `total${n.left < 0 ? ' bad' : ''}`), 'Before salaries, marketing and hosting.')}
          ${d.services.length ? group('Trips by type', d.services.map((s) => `<div class="ar hm-type"><span class="ar-t"><b>${K.SERVICE_LABEL[s.service] || K.esc(s.service)}</b><i style="width:${Math.max(2, (100 * s.trips) / most)}%"></i></span><span class="ar-v">${count(s.trips)}</span></div>`).join('')) : ''}</div>
        <div>${group('Riders and drivers', line('Riders who rode', count(n.riders)) + line('Drivers who drove', count(n.drivers)) + line('New drivers', count(n.newDrivers)) + (n.servedPct == null ? '' : line('Requests that found a driver', `${n.servedPct}%`)) + (n.acceptSecs == null ? '' : line('Usual time to find a driver', secs(n.acceptSecs))) + (n.rating == null ? '' : line('Average driver rating', n.rating.toFixed(1))))}
          ${can('performance') ? group('', row({ icon: 'trend', title: 'Full report', act: 'data-to="performance"' })) : ''}</div></div>`;
      const draw = () => {
        const [k, t, show, unit] = BIG.find(([x]) => x === shown), el = K.$('#hmChart', box);
        if (!d.series.some((x) => x[k])) { el.className = 'hm-none'; el.textContent = { day: `No ${t.toLowerCase()} yet today`, all: `No ${t.toLowerCase()} yet` }[d.span] || `No ${t.toLowerCase()} in this time`; return; }
        live.columns(el, d.series.map((x) => ({ ...name(x.at), value: x[k], more: k === 'trips' ? `${K.ugx(x.fares)} in fares` : k === 'joined' ? '' : plural(x.trips, 'trip') })), unit, [{ hour: 'Hour', day: 'Day', week: 'Week', month: 'Month' }[d.by], t], { show, short: compact, slots: d.by === 'hour' ? 24 : 0 });
      };
      box.querySelectorAll('[data-show]').forEach((b) => b.onclick = () => { shown = b.dataset.show; box.querySelectorAll('[data-show]').forEach((x) => x.setAttribute('aria-pressed', x === b)); draw(); });
      draw();
    }

    // ---------- Company money ----------
    const ST = { waiting: ['Waiting', 'warn'], sending: ['Sending', 'warn'], paid: ['Paid', 'ok'], recorded: ['Recorded', 'ok'], failed: ['Failed', 'bad'], cancelled: ['Cancelled', ''],
      successful: ['Added', 'ok'], pending: ['Waiting for PIN', 'warn'], expired: ['Not approved', ''] };
    let moneyTimer = 0;
    const nice = (n) => K.esc(String(n || '').toLowerCase().replace(/(^|[\s.'-])\p{L}/gu, (c) => c.toUpperCase()));   // Relworx sends names in capitals
    const pretty = (p) => K.esc(K.prettyPhone(p)), tile = (phone) => K.momoTile(K.momoNet(phone));
    const picked = (name, value, on, lead, title, sub) => `<label class="ar pick">${lead}<span class="ar-t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span><input type="radio" name="${name}" value="${value}" ${on ? 'checked' : ''}></label>`;
    let allMoves = false;
    async function company(main) {
      const c = await K.api('/admin/company'), redo = () => { if (main.querySelector('.cm')) company(main).catch(toastErr); };
      const keyReady = c.keys.some((k) => k.ready), known = c.balance != null, short = known && c.left < 0;
      const why = !c.available ? 'Mobile Money payouts aren’t set up in Railway yet.' : !known ? 'Relworx isn’t answering, so the balance can’t be read.' : c.frozenAt ? '' : !c.keys.length ? 'Add a passkey first. Every withdrawal needs it.' : !keyReady ? 'Your new passkey can approve money 24 hours after you added it.'
        : !c.accounts.length ? 'To withdraw, save the number the money should go to.' : !c.accounts.some((a) => a.ready) ? `Your saved number can be used from ${K.when(c.accounts[0].usableAt)}.` : c.canTake < c.min ? 'There isn’t enough to withdraw yet.' : c.leftToday < c.min ? 'You’ve reached today’s limit.' : '';

      // Whose money it is: one bar, and the same colours beside each amount.
      const kept = c.checking + c.queued + c.fees, parts = [['Flytte', '', Math.max(0, c.left || 0)], ['Riders', 'Wallets and prepaid trips', c.riders], ['Drivers', 'Earnings and cash outs', c.drivers], ['Businesses', 'Their wallets', c.business],
        ['Set aside', ['Fees', c.checking && 'payments being checked', c.queued && 'withdrawals on their way'].filter(Boolean).join(', '), kept]];
      const share = parts.map(([, , v], i) => (v > 0 ? `<i style="flex:${v} 0 0;background:var(--m${i + 1})"></i>` : '')).join('');
      const whose = group('Whose money it is', `${share ? `<div class="split" aria-hidden="true">${share}</div>` : ''}${parts.map(([t, sub, v], i) => row({ lead: `<i class="dot" style="background:var(--m${i + 1})"></i>`, title: t, sub, value: known || i ? K.ugx(v) : '–' })).join('')}${short ? row({ title: 'Missing', value: '−' + K.ugx(-c.left), tone: 'bad' }) : ''}${row({ title: 'In Relworx', value: known ? K.ugx(c.balance) : '–', cls: 'total' })}`);

      // Money in and out, newest first.
      const moves = [...c.withdrawals.map((x) => ({ ...x, out: true, act: `data-w="${x.id}"` })), ...c.added.map((x) => ({ ...x, act: `data-in="${K.esc(x.ref)}"` }))].sort((a, b) => new Date(b.at) - new Date(a.at)), shown = allMoves ? moves : moves.slice(0, 5);
      const line = (x) => {
        const [t] = ST[x.status] || [x.status], off = ['failed', 'cancelled', 'expired'].includes(x.status), open = ['waiting', 'sending', 'pending'].includes(x.status), who = x.label ? K.esc(x.label) : x.phone ? pretty(x.phone) : 'Mobile Money';
        return row({ lead: `<span class="mv ${x.out ? '' : 'in'}">${K.ic('arrowR')}</span>`, title: x.reason ? K.esc(x.reason) : who, sub: K.when(x.at), act: x.act, cls: 'li',
          value: `<span class="amt ${off ? 'off' : x.out ? '' : 'in'}">${x.out ? '−' : '+'}${K.ugx(x.amount)}</span>${off || open ? `<small class="tone ${open ? 'warn' : ''}">${x.status === 'waiting' && x.sendAfter ? `Leaves ${clock(x.sendAfter)}` : t}</small>` : ''}` });
      };
      const activity = group('Money in and out', (shown.map(line).join('') || row({ title: 'Nothing yet' })) + (moves.length > shown.length ? row({ title: `Show all ${moves.length}`, act: 'data-all', cls: 'link', go: false }) : '') + row({ title: 'Record a bank transfer', act: 'data-record', cls: 'link', go: false }),
        `${K.ugx(c.addedAll)} added and ${K.ugx(c.takenAll)} withdrawn since the start.`);

      const numbers = group('Where withdrawals go', c.accounts.map((a) => row({ lead: tile(a.phone), title: K.esc(a.label), sub: pretty(a.phone), value: a.ready ? 'Ready' : `<em class="tone warn">From ${K.when(a.usableAt)}</em>`, act: `data-acc="${a.id}"` })).join('') + row({ title: 'Add a number', act: 'data-add', cls: 'link', go: false }),
        c.accounts.some((a) => !a.ready) || !c.accounts.length ? 'For safety, a new number can be used after 24 hours.' : '');
      const used = c.limit ? Math.min(100, (100 * c.usedToday) / c.limit) : 100;
      const safety = group('Safety', row({ title: 'Daily limit', sub: `${K.ugx(c.usedToday)} used today${c.nextLimit != null ? `. ${K.ugx(c.nextLimit)} from ${K.when(c.nextLimitAt)}` : ''}${c.usedToday ? `<span class="lim"><i style="width:${used}%"></i></span>` : ''}`, value: K.ugx(c.limit), act: 'data-limit' }) + (c.frozenAt ? '' : row({ title: 'Freeze all payments out', act: 'data-freeze', cls: 'link red', go: false })), 'Every withdrawal waits one hour, so you can cancel it.');

      main.innerHTML = `<div class="cm"><h1>Company money</h1>
        ${c.frozenAt ? group('', row({ icon: 'lock', title: 'Payments out are frozen', sub: `By ${K.esc(c.frozenBy || 'a super admin')}, ${K.when(c.frozenAt)}. Nothing leaves Flytte, driver cash outs included.`, tone: 'bad' }) + row({ title: 'Turn payments back on', act: 'data-unfreeze', cls: 'link', go: false })) : ''}
        <div class="two"><div>
          <section class="ag"><div class="ag-box take"><span>Flytte can withdraw</span><strong>${known ? K.ugx(c.canTake) : '–'}</strong>
            ${short ? '<p class="tiny bad">Relworx holds less than people are owed. Add money before drivers cash out.</p>' : c.canTake > 0 ? `<p class="tiny">After Relworx’s fee of about ${K.ugx(c.left - c.canTake)}</p>` : ''}
            <div class="take-b"><button class="btn btn-lg ${short ? 'btn-primary' : ''}" id="cmAdd" ${c.canAdd ? '' : 'disabled'}>Add money</button><button class="btn btn-lg ${short ? '' : 'btn-primary'}" id="cmTake" ${why || c.frozenAt ? 'disabled' : ''}>Withdraw</button></div></div>${why ? `<p class="ag-f">${why}</p>` : ''}</section>
          ${!c.keys.length ? group('', row({ icon: 'fingerprint', title: 'Add a passkey', act: 'data-to="security"' })) : ''}
          ${whose}</div><div>${activity}${numbers}${safety}</div></div></div>`;
      main.querySelectorAll('[data-to]').forEach((b) => b.onclick = () => go(b.dataset.to));
      K.$('#cmTake', main).onclick = () => takeSheet(c, redo); K.$('#cmAdd', main).onclick = () => addSheet(c, redo);
      const more = K.$('[data-all]', main); if (more) more.onclick = () => { allMoves = true; redo(); };
      press(K.$('[data-add]', main), () => addNumber(redo));
      press(K.$('[data-unfreeze]', main), async () => { await K.api('/admin/company/unfreeze', {}); K.toast('Payments are back on'); redo(); });
      press(K.$('[data-freeze]', main), async () => { if (!(await sure('Freeze all payments out?', 'Company withdrawals and driver cash outs stop at once. Riders can still pay.', 'Freeze'))) return; await K.api('/admin/company/freeze', {}); K.toast('Frozen'); redo(); });
      press(K.$('[data-limit]', main), () => form('Daily limit', [['limit', 'The most that can leave in a day (UGX)', c.limit, 'number']], 'Save', async (v) => { const r = await K.api('/admin/company/limit', { limit: +v.limit }); K.toast(r && r.nextLimit != null ? 'The higher limit starts in 24 hours' : 'Limit saved'); redo(); }, 'A lower limit starts now. A higher one starts in 24 hours.'));
      press(K.$('[data-record]', main), () => form('Bank transfer', [['way', 'Which way did it go?', 'out', 'select', [['out', 'Out of Relworx, to a bank'], ['in', 'Into Relworx, from a bank']]], ['amount', 'Amount (UGX)', '', 'number'], ['fee', 'Relworx fee, if any (UGX)', '', 'number'], ['label', 'Bank', ''], ['reason', 'What it’s for', '']], 'Record',
        async (v) => { await K.api('/admin/company/record', { way: v.way, amount: +v.amount, fee: v.fee ? +v.fee : 0, label: v.label, reason: v.reason }); K.toast('Recorded'); redo(); }, 'Bank transfers are made in Relworx. This only writes it down, so the numbers stay right.'));
      main.querySelectorAll('[data-acc]').forEach((b) => b.onclick = () => numberSheet(c.accounts.find((x) => String(x.id) === b.dataset.acc), c, redo));
      main.querySelectorAll('[data-w]').forEach((b) => b.onclick = () => oneSheet(c.withdrawals.find((x) => String(x.id) === b.dataset.w), redo));
      main.querySelectorAll('[data-in]').forEach((b) => b.onclick = () => inSheet(c.added.find((x) => x.ref === b.dataset.in), redo));
      clearTimeout(moneyTimer);
      if (moves.some((x) => ['sending', 'waiting', 'pending'].includes(x.status))) moneyTimer = setTimeout(() => { if (!document.querySelector('.overlay')) redo(); }, 30e3);
    }

    const commas = (el, then) => { el.oninput = () => { const d = el.value.replace(/\D/g, '').slice(0, 9); el.value = d ? Number(d).toLocaleString('en-US') : ''; then(); }; }, plain = (el) => +el.value.replace(/\D/g, '');

    // Add money: a Mobile Money request to a saved number or any other. Whoever holds that phone approves it.
    function addSheet(c, redo, was = {}) {
      const on = was.from || (c.accounts[0] ? c.accounts[0].phone : 'other');
      const m = K.modal(`<h2>Add money</h2><form novalidate>
        <label for="ad-a">Amount (UGX)</label><input id="ad-a" name="amount" inputmode="numeric" autocomplete="off" placeholder="0" class="big-in" value="${was.amount ? Number(was.amount).toLocaleString('en-US') : ''}">
        ${c.accounts.length ? group('From', c.accounts.map((a) => picked('from', K.esc(a.phone), a.phone === on, tile(a.phone), K.esc(a.label), pretty(a.phone))).join('') + picked('from', 'other', on === 'other', K.momoPair(), 'Another number'), '', 'data-from') : ''}
        <div data-other>${K.momoField('ad-n')}</div>
        <label for="ad-r">What it’s for (optional)</label><input id="ad-r" name="note" maxlength="120" autocomplete="off" placeholder="Owner’s money" value="${K.esc(was.note || '')}">
        <p class="error" role="alert"></p><p class="tiny">Approve it on that phone with the Mobile Money PIN. Relworx takes its fee from the amount.</p>
        <button class="btn btn-primary" type="submit" data-top="Add">Add</button></form>`);
      const f = K.$('form', m.el), err = K.$('.error[role=alert]', f), num = K.bindMomoField(m.el, 'ad-n', was.other), other = K.$('[data-other]', m.el);
      const from = () => { const x = f.querySelector('[name=from]:checked'); return x ? x.value : 'other'; }, draw = () => { other.hidden = from() !== 'other'; err.textContent = ''; };
      f.querySelectorAll('[name=from]').forEach((x) => { x.onchange = draw; }); draw(); commas(f.elements.amount, () => { err.textContent = ''; });
      f.onsubmit = async (e) => {
        e.preventDefault(); const amount = plain(f.elements.amount), note = f.elements.note.value.trim();
        if (amount < c.addMin || amount > c.addMax) { err.textContent = `Enter an amount from ${K.ugx(c.addMin)} to ${K.ugx(c.addMax)}.`; f.elements.amount.focus(); return; }
        let phone = from(); if (phone === 'other') { const v = num.value(); if (!v) return; phone = v.phone; }
        const kept = { amount, note, from: from(), other: from() === 'other' ? phone : '' }; let out;
        tidy.busy(f, true);
        try { out = await K.api('/admin/company/add', { amount, phone, note }); } catch (ex) { err.textContent = ex.message; tidy.busy(f, false); return; }
        m.close(); const r = await K.awaitPayment(out, { retry: true });
        if (r === 'retry') return addSheet(c, redo, kept);
        redo();
      };
    }

    function takeSheet(c, redo) {
      const ready = c.accounts.filter((a) => a.ready), most = Math.min(c.canTake, c.leftToday, c.max);
      const m = K.modal(`<h2>Withdraw</h2><form novalidate>
        <label for="tk-a">Amount (UGX)</label><input id="tk-a" name="amount" inputmode="numeric" autocomplete="off" placeholder="0" class="big-in">
        <p class="tiny">Up to ${K.ugx(most)} now. <button type="button" class="link-btn use-all" data-most>Use it all</button></p>
        ${group('To', ready.map((a, i) => picked('to', a.id, !i, tile(a.phone), K.esc(a.label), pretty(a.phone))).join(''))}
        <label for="tk-r">What it’s for</label><input id="tk-r" name="reason" maxlength="120" autocomplete="off" placeholder="Office rent, January">
        <p class="error" role="alert"></p><p class="tiny">It leaves in one hour. You can cancel it until then.</p>
        <button class="btn btn-primary" type="submit" data-top="Withdraw">Withdraw</button></form>`);
      const f = K.$('form', m.el), err = K.$('.error', m.el), amount = f.elements.amount;
      commas(amount, () => { err.textContent = ''; });
      K.$('[data-most]', m.el).onclick = () => { amount.value = most.toLocaleString('en-US'); };
      f.onsubmit = async (e) => {
        e.preventDefault(); tidy.busy(f, true);
        try { await K.api('/admin/company/withdraw', { amount: plain(amount), accountId: +f.querySelector('[name=to]:checked').value, reason: f.elements.reason.value.trim() }); m.close(); K.toast('Withdrawal set. It leaves in one hour.', 5000); redo(); }
        catch (ex) { err.textContent = ex.message; tidy.busy(f, false); }
      };
    }

    // A new number: Relworx says whose it is before it's saved.
    function addNumber(redo) {
      form('Add a number', [['phone', 'MTN or Airtel number', '', 'tel'], ['label', 'Name it', 'Company MTN']], 'Next', async (v) => {
        const r = await K.api('/admin/company/name', { phone: v.phone });
        if (!(await sure(r.name ? nice(r.name) : 'Name not available', `${pretty(r.phone)}. ${r.name ? 'Is this the right person or company?' : 'Relworx couldn’t check whose number this is. Save it only if you’re certain.'}`, 'Save this number', false))) throw new Error('Not saved. Check the number.');
        await K.api('/admin/company/accounts', { phone: v.phone, label: v.label }); K.toast('Saved. It can be used in 24 hours.', 5000); redo();
      }, 'All super admins are told when a number is added.');
    }
    const fact = (title, value) => (value ? row({ title, value }) : '');
    function numberSheet(a, c, redo) {
      const sent = c.withdrawals.filter((w) => w.phone === a.phone && w.status === 'paid').reduce((n, w) => n + w.amount, 0);
      const m = K.modal(`<h2 data-done>${K.esc(a.label)}</h2>
        ${group('', fact('Number', pretty(a.phone)) + fact('Registered to', a.holder ? nice(a.holder) : 'Not known') + fact('Added', K.when(a.addedAt)) + fact('Status', a.ready ? '<em class="tone ok">Ready</em>' : `<em class="tone warn">From ${K.when(a.usableAt)}</em>`) + fact('Sent here', K.ugx(sent)))}
        ${group('', row({ title: 'Remove this number', act: 'data-gone', cls: 'link red', go: false }), 'Adding it again takes another 24 hours.')}`);
      press(K.$('[data-gone]', m.el), async () => {
        if (!(await sure(`Remove ${K.esc(a.label)}?`, 'Any withdrawal still waiting to go there is cancelled.', 'Remove'))) return;
        await K.api(`/admin/company/accounts/${a.id}/remove`, {}); m.close(); K.toast('Removed'); redo();
      });
    }

    const state = (x) => { const [t, tone] = ST[x.status] || [x.status, '']; return `<em class="tone ${tone}">${t}</em>`; };
    function inSheet(x, redo) {
      const m = K.modal(`<h2 data-done>${K.ugx(x.amount)}</h2>
        ${group('', fact('Status', state(x)) + fact('From', x.label ? K.esc(x.label) : x.phone ? pretty(x.phone) : '') + (x.label && x.phone ? fact('Number', pretty(x.phone)) : '') + fact('For', K.esc(x.reason || '')) + fact('When', K.when(x.at)) + fact('Asked by', K.esc(x.by || '')) + fact('Relworx’s fee', x.fee ? K.ugx(x.fee) : ''), K.esc(x.message || ''))}
        ${x.status !== 'successful' && x.kind !== 'bank' ? group('', row({ title: 'Check with Relworx', act: 'data-look', cls: 'link', go: false }), 'If you approved it, this finds out whether it arrived.') : ''}`);
      press(K.$('[data-look]', m.el), async () => { const r = await K.api(`/admin/payments/${encodeURIComponent(x.ref)}/recheck`, {}); m.close(); K.toast(r.status === 'successful' ? 'It arrived' : r.status === 'pending' ? 'Relworx is still waiting for the PIN' : 'It wasn’t paid. No money moved.', 5000); redo(); });
    }
    function oneSheet(w, redo) {
      const late = w.status === 'sending' && w.sentAt && Date.now() - new Date(w.sentAt).getTime() > 86400e3;
      const m = K.modal(`<h2 data-done>${K.ugx(w.amount)}</h2>
        ${group('', fact('Status', state(w)) + (w.status === 'waiting' ? fact('Leaves', K.when(w.sendAfter)) : '') + fact(w.kind === 'momo' ? 'To' : 'Bank', K.esc(w.label)) + (w.phone ? fact('Number', pretty(w.phone)) : '') + fact('For', K.esc(w.reason || '')) + fact('Asked', K.when(w.at)) + fact('Asked by', K.esc(w.by || '')) + fact('Finished', w.doneAt ? K.when(w.doneAt) : '') + fact('Ended by', K.esc(w.endedBy || '')) + fact('Relworx’s fee', w.fee ? K.ugx(w.fee) : ''), K.esc(w.message || ''))}
        ${w.status === 'waiting' ? group('', row({ title: 'Cancel this withdrawal', act: 'data-stop', cls: 'link red', go: false })) : ''}
        ${w.status === 'sending' ? group('', row({ title: 'Check with Relworx', act: 'data-look', cls: 'link', go: false })) : ''}
        ${late ? group('', row({ title: 'It was paid', act: 'data-set="paid"', cls: 'link', go: false }) + row({ title: 'It was never paid', act: 'data-set="failed"', cls: 'link red', go: false }), 'Relworx hasn’t answered for a day. Look at your Relworx statement, then settle it by hand.') : ''}`);
      press(K.$('[data-stop]', m.el), async () => { await K.api(`/admin/company/withdrawals/${w.id}/cancel`, {}); m.close(); K.toast('Cancelled. No money left.'); redo(); });
      press(K.$('[data-look]', m.el), async () => { const r = await K.api(`/admin/company/withdrawals/${w.id}/check`, {}); m.close(); K.toast(r.status === 'paid' ? 'Paid' : r.status === 'failed' ? 'It failed. The money is still in Relworx.' : 'Relworx is still working on it'); redo(); });
      all(m.el, '[data-set]', async (b) => { await K.api(`/admin/company/withdrawals/${w.id}/settle`, { status: b.dataset.set }); m.close(); K.toast('Settled'); redo(); });
    }

    // ---------- Security ----------
    async function security(main) {
      const s = await K.api('/admin/security'), redo = () => security(main).catch(toastErr);
      const others = s.sessions.filter((x) => !x.here);
      main.innerHTML = `<h1>Security</h1>
        ${s.supers < 2 ? group('', row({ icon: 'info', title: 'You’re the only super admin', sub: 'If you lose your phone and backup codes, nobody can let you back in.', tone: 'warn', act: 'data-to="staff"' })) : ''}
        <div class="two">
        ${group('Your passkeys', s.keys.map((k) => row({ icon: 'fingerprint', title: K.esc(k.device || 'Passkey'), sub: k.lastUsedAt ? `Used ${K.when(k.lastUsedAt)}` : `Added ${K.when(k.addedAt)}`, value: k.ready ? '' : `Money from ${K.when(k.moneyAt)}`, act: `data-key="${k.id}"` })).join('') + row({ title: 'Add a passkey', act: 'data-add', cls: 'link', go: false }), 'Your fingerprint or face. Company money can’t move without it.')}
        ${group('Your sign-in', row({ title: 'Backup codes left', value: s.backupCodes, tone: s.backupCodes < 3 ? 'warn' : '', act: 'data-codes' }) + row({ title: 'Super admins', value: s.supers, act: 'data-to="staff"' }) + row({ title: 'Staff accounts', value: s.staff, act: 'data-to="staff"' }) + row({ title: 'Alerts by text message', value: s.sms ? 'On' : 'Off', tone: s.sms ? '' : 'warn' }))}
        </div>
        ${group('Signed in now', s.sessions.map((x) => row({ icon: /phone|android|ipad/i.test(x.device || '') ? 'momo' : 'work', title: K.esc(x.name), sub: `${K.esc(x.device || 'Unknown device')}${x.ip ? `, ${K.esc(x.ip)}` : ''}`, value: x.here ? 'This device' : `Active ${K.when(x.lastSeen)}`, act: x.here ? '' : `data-end="${x.id}"` })).join(''), others.length ? 'Tap one to sign it out.' : '')}
        ${group('Alerts', s.alerts.map((a) => `<div class="ar"><span class="ar-t"><b class="wrap">${K.esc(a.text)}</b><small>${K.when(a.at)}</small></span></div>`).join('') || row({ title: 'None yet' }), 'Sent to every super admin.')}
        ${group('Audit log', row({ title: 'Check that nothing was altered', act: 'data-check', cls: 'link', go: false }) + row({ title: 'Read the log', act: 'data-to="audit"' }), '<span id="logSays">Every entry is sealed to the one before it. If someone edits or deletes one, this check finds it.</span>')}
        ${group('Emergency', s.frozenAt ? row({ title: 'Payments out are frozen', value: 'Open', act: 'data-to="company"', tone: 'bad' }) : row({ title: 'Freeze all payments out', act: 'data-freeze', cls: 'link red', go: false }))}`;
      main.querySelectorAll('[data-to]').forEach((b) => b.onclick = () => go(b.dataset.to));
      K.$('[data-codes]', main).onclick = () => tidy.codes();
      press(K.$('[data-freeze]', main), async () => { if (!(await sure('Freeze all payments out?', 'Company withdrawals and driver cash outs stop at once. Riders can still pay.', 'Freeze'))) return; await K.api('/admin/company/freeze', {}); K.toast('Frozen'); redo(); });
      press(K.$('[data-add]', main), () => addKey(redo));
      all(main, '[data-key]', async (b) => { if (!(await sure('Remove this passkey?', 'A new one can approve money only after 24 hours.', 'Remove'))) return; await K.api(`/me/staff/keys/${b.dataset.key}/remove`, {}); K.toast('Removed'); redo(); });
      all(main, '[data-end]', async (b) => { const x = s.sessions.find((y) => y.id === b.dataset.end); if (!(await sure(`Sign out ${K.esc(x.name)}?`, `${K.esc(x.device || 'This device')} is signed out at once.`, 'Sign out'))) return; await K.api(`/admin/security/sessions/${x.id}/end`, {}); K.toast('Signed out'); redo(); });
      press(K.$('[data-check]', main), async () => { const r = await K.api('/admin/security/log'), t = K.$('#logSays', main); t.textContent = r.ok ? `Checked just now: ${plural(r.lines || 0, 'entry', 'entries')}, nothing altered.` : 'The log has been altered. Change your password and call your developer now.'; t.className = r.ok ? 'tone ok' : 'tone bad'; });
    }
    async function addKey(redo) {
      if (!window.PublicKeyCredential) { K.toast('This browser can’t use passkeys. Open Admin in Safari or Chrome.', 6000); return; }
      form('Add a passkey', [['code', 'Code from your authenticator app', '', 'tel']], 'Next', async (v) => {
        const opts = await K.api('/me/staff/keys/options', { code: v.code });
        // A second tap: browsers only open the fingerprint or face check straight after one.
        setTimeout(() => {
          const m = K.modal(`<h2>Add a passkey</h2><div class="step"><span class="step-ic">${K.ic('fingerprint')}</span><b>Use this device’s fingerprint or face</b><button class="btn btn-primary btn-block btn-lg" data-go>Continue</button><p class="error" role="alert"></p></div>`);
          K.$('[data-go]', m.el).onclick = async (e) => {
            e.currentTarget.disabled = true;
            try { const r = await K.api('/me/staff/keys', { credential: await K.passkey.make(opts) }); m.close(); K.toast(new Date(r.moneyAt) > new Date(Date.now() + 60e3) ? 'Added. It can approve money in 24 hours.' : 'Passkey added', 5000); redo(); }
            catch (ex) { K.$('.error', m.el).textContent = /^(NotAllowedError|AbortError)$/.test(ex.name) ? 'That was cancelled. Close this and try again.' : ex.name === 'InvalidStateError' ? 'This device already has a passkey.' : ex.message; }
          };
        }, 320);
      }, 'All super admins are told when a passkey is added.');
    }

    // ---------- System ----------
    const SYS = { db: ['Database', 'list'], relworx: ['Mobile Money', 'momo'], cards: ['Card payments', 'card'], sms: ['Text messages', 'msg'], email: ['Email', 'mail'], phonePush: ['Android app notifications', 'bell'], routes: ['Routes and times', 'nav'], tiles: ['Map', 'pin'], search: ['Place search', 'search'], errors: ['Error reports', 'info'] };
    const PROBED = ['db', 'relworx', 'routes', 'tiles', 'search'];   // really tried just now; the rest only show whether they're set up
    const STATE = { set: ['Set up', ''], on: ['Working', 'ok'], off: ['Not set up', ''], down: ['Not answering', 'bad'], test: ['Test mode', 'warn'] };
    const long = (s) => (s < 3600 ? plural(Math.max(1, Math.floor(s / 60)), 'minute') : s < 172800 ? plural(Math.floor(s / 3600), 'hour') : plural(Math.floor(s / 86400), 'day'));
    async function system(main) {
      const s = await K.api('/admin/system'), p = s.payments, down = s.checks.filter((c) => c.state === 'down');
      const val = (k, v, tone = '') => row({ title: k, value: v, tone });
      main.innerHTML = `<h1>System</h1>
        ${down.length ? group('', down.map((c) => row({ icon: 'info', title: `${SYS[c.id][0]} isn’t answering`, tone: 'bad' })).join('')) : ''}
        <div class="two">
        ${group('Services', s.checks.map((c) => { const [t, tone] = STATE[c.state === 'on' && !PROBED.includes(c.id) ? 'set' : c.state] || STATE.off, slow = c.state === 'on' && c.ms > 2500; return row({ icon: SYS[c.id][1], title: SYS[c.id][0], sub: c.ms != null && c.state === 'on' ? `${c.ms.toLocaleString()} ms` : c.balance != null ? K.ugx(c.balance) : '', value: `<em class="tone ${slow ? 'warn' : tone}">${slow ? 'Slow' : t}</em>` }); }).join(''))}
        <div>${group('Payments, last 24 hours', val('Paid', p.good) + val('Failed', p.failed) + val('Not confirmed yet', p.stuck, p.stuck ? 'warn' : '') + val('Last one paid', p.last ? K.when(p.last) : 'None'))}
        ${group('Server', val('Running for', long(s.upSeconds)) + val('Memory used', `${s.memoryMb} MB`) + (s.version ? val('Version', K.esc(s.version)) : ''))}
        ${group('', row({ title: 'Check again', act: 'data-again', cls: 'link', go: false }), `Checked at ${clock(s.at)}.`)}</div></div>`;
      press(K.$('[data-again]', main), () => system(main));
    }
    return { home, company, security, system, group, row, sure, press, change, compact };
  };
})();
