// Applying to drive: about you, your vehicle, your documents. Fetched only by people who need it (K.loadApply).
(() => {
  const K = window.K;
  const STEPS = ['Profile', 'Vehicle', 'Documents'];
  const DRAFT = 'flytte_driver_form', KEEP = ['name', 'vehicleType', 'plate', 'vehicleColor', 'vehicleMake', 'momoNumber', 'woman'];
  const FACE = { guide: 'face', upload: true, title: 'Profile photo', hint: 'No helmet, cap or sunglasses.' };
  const taken = {};   // photos sent since the app opened, to show next to their name
  const sendPhoto = (kind, image, more) => K.upload('/driver/documents', { kind, image, ...more }).then(() => { taken[kind] = image; });
  const loading = (b, text) => { b.disabled = true; b.innerHTML = `<span class="spin" aria-hidden="true"></span>${text}`; };

  // The three stops, always in view. Finished ones can be opened again when `go` is given.
  const steps = (now, go) => `<ol class="ap-steps" aria-label="Your application">${STEPS.map((t, i) => {
    const n = i + 1, st = n < now ? 'done' : n === now ? 'now' : '';
    const inner = `<i aria-hidden="true">${n < now ? K.ic('check', 'sm') : n}</i><span>${t}</span>`;
    return `<li class="${st}"${n === now ? ' aria-current="step"' : ''}>${go && n < now ? `<button type="button" data-go="${n}">${inner}</button>` : `<div>${inner}</div>`}</li>`;
  }).join('')}</ol>`;
  const page = (root, now, { back, go, dir = 'fwd' }, body) => {
    root.innerHTML = `<div class="onb ap nav-${dir}"><div class="ap-top">${back ? `<button type="button" class="btn icon-btn btn-ghost" data-back aria-label="Back">${K.ic('back')}</button>` : ''}${steps(now, go)}</div>${body}</div>`;
    scrollTo(0, 0);
    const b = root.querySelector('[data-back]'); if (b) b.onclick = back;
    root.querySelectorAll('[data-go]').forEach((x) => { x.onclick = () => go(+x.dataset.go); });
  };

  // ---------- steps 1 and 2 ----------
  // draft: { e164, phoneToken, name } from the sign-in screens. edit: { user, driver, photo } for someone
  // who already applied and is correcting their details.
  function form(root, { draft, edit, step = 1, back, onDone }) {
    const e164 = edit ? edit.user.phone : draft.e164, country = K.countryOf(e164);
    const v = { vehicleType: 'boda', name: (draft && draft.name) || '' };
    let photo = null, pw = '';
    if (edit) {
      const d = edit.driver;
      Object.assign(v, { name: edit.user.name, vehicleType: d.vehicleType, plate: d.plate, vehicleMake: d.vehicleMake, vehicleColor: d.vehicleColor, woman: d.woman, momoNumber: d.momoNumber && d.momoNumber !== e164 ? K.prettyPhone(d.momoNumber) : '' });
    } else {
      // Kept on the phone as they go (never the password), so a dead battery or the phone closing
      // Flytte doesn't wipe the form. Cleared once the account is made.
      try {
        const d = JSON.parse(localStorage.getItem(DRAFT) || 'null');
        if (d && d.e164 === e164 && Date.now() - d.at < 7 * 864e5) {
          KEEP.forEach((k) => { if (d[k] != null && d[k] !== '') v[k] = d[k]; });
          photo = d.photo || null;
          if (d.step === 2 && draft.phoneToken && photo && String(v.name).trim().length >= 2) step = 2;
        }
      } catch {}
    }
    const keep = () => { if (edit) return; try { localStorage.setItem(DRAFT, JSON.stringify({ ...v, photo, e164, at: Date.now(), step })); } catch {} };
    const read = (f) => { KEEP.forEach((k) => { const el = f.elements[k]; if (el) v[k] = el.type === 'checkbox' ? el.checked : el.value; }); if (f.pw) pw = f.pw.value; keep(); };
    const go = (n, dir) => { step = n; keep(); (n === 1 ? you : vehicle)(dir); const h = root.querySelector('h1'); if (h) h.focus({ preventScroll: true }); };
    const wire = (f) => { f.addEventListener('input', () => read(f)); f.addEventListener('change', () => read(f)); };

    function you(dir) {
      const shown = photo || (edit && edit.photo);
      page(root, 1, { back, dir }, `<form id="f" novalidate class="ap-form">
        <h1 tabindex="-1">Your profile</h1>
        <div class="ap-card"><div class="ap-face"><button type="button" id="face" aria-describedby="face-note">${shown ? `<img src="${shown}" alt="Your profile photo">` : K.ic('user')}<span class="cam-badge">${K.ic('camera')}</span><span class="sr-only">${shown ? 'Take a new photo' : 'Take your photo'}</span></button>
          <div><b>Profile photo</b><small>Riders will see this</small></div></div>
        <p class="fld-note" id="face-note" role="alert"></p></div>
        <div class="ap-card"><label for="nm">Full name</label><input id="nm" name="name" autocomplete="name" placeholder="As on your National ID" value="${K.esc(v.name)}" required>
        <div class="phone-chip"><span class="flag" aria-hidden="true">${country.flag}</span><span class="num">+${country.cc} ${K.esc(K.prettyPhone(e164).replace(/^\+\d+ /, '').replace(/^0/, ''))}</span>${edit ? '' : '<button type="button" class="link-btn" data-chg>Change</button>'}</div>
        ${edit || draft.phoneToken ? '' : `<label for="pw">Password</label>${K.pwField('pw', 'new-password', 'At least 6 characters')}`}
        </div>
        <label class="ap-card ap-line"><span class="grow">Woman driver<small>For riders who ask for one</small></span><input type="checkbox" name="woman" value="1" ${v.woman ? 'checked' : ''}></label>
        <div class="onb-foot"><button class="btn btn-primary btn-block btn-lg" type="submit">Continue</button></div></form>`);
      const f = root.querySelector('#f'), note = f.querySelector('#face-note');
      if (f.pw) { f.pw.value = pw; K.bindEyes(f); }
      const live = K.live(f, { nm: K.rule.text('Enter your full name.', 2), pw: K.rule.password });
      wire(f);
      const chg = f.querySelector('[data-chg]'); if (chg) chg.onclick = back;
      f.querySelector('#face').onclick = async () => {
        const img = await K.camera(FACE); if (!img) return;
        photo = img; read(f); you('none');
      };
      f.onsubmit = (e) => {
        e.preventDefault(); read(f);
        const named = live.check();
        note.textContent = photo || (edit && edit.photo) ? '' : 'Add a profile photo.';
        if (note.textContent) { if (named) f.querySelector('#face').focus(); return; }
        if (named) go(2);
      };
    }

    function vehicle(dir) {
      page(root, 2, { back: () => go(1, 'back'), go: (n) => go(n, 'back'), dir }, `<form id="f" novalidate class="ap-form">
        <h1 tabindex="-1">Your vehicle</h1>
        <h2 class="set-h" id="vt-h">Vehicle type</h2><fieldset class="ap-veh" aria-labelledby="vt-h">${[['boda', 'Boda boda'], ['car', 'Car']].map(([id, t]) => `<label><input type="radio" name="vehicleType" value="${id}" ${v.vehicleType === id ? 'checked' : ''}><span class="art" aria-hidden="true">${K.artFor(null, id)}</span><b>${t}</b></label>`).join('')}</fieldset>
        <div class="ap-card"><label for="pl">Number plate</label><input id="pl" name="plate" autocapitalize="characters" autocomplete="off" placeholder="UFA 123X" value="${K.esc(v.plate || '')}" required>
        ${K.pickBox('mk', 'vehicleMake', 'Make and model', v.vehicleMake, false)}
        ${K.pickBox('co', 'vehicleColor', 'Colour', v.vehicleColor)}</div>
        <div class="ap-card"><p class="payto" id="payTo">${K.momoNet(e164) ? K.momoTile(K.momoNet(e164)) : K.ic('wallet', 'sm')}<span>Payout number<b class="ap-num">${K.esc(K.prettyPhone(e164))}</b></span><button type="button" class="link-btn" id="mmToggle">Change</button></p>
        <div id="mmWrap" hidden><label for="mm">Payout number</label><input id="mm" name="momoNumber" type="tel" inputmode="tel" placeholder="0772 123456" value="${K.esc(v.momoNumber || '')}"></div></div>
        <p class="error" role="alert"></p>
        <div class="onb-foot"><button class="btn btn-primary btn-block btn-lg" type="submit">Continue</button></div></form>`);
      const f = root.querySelector('#f'), err = f.querySelector('.error'), btn = f.querySelector('[type=submit]');
      const kind = () => f.elements.vehicleType.value;
      K.bindBox(f.mk, 'make', kind); K.bindBox(f.co, 'colour');
      // A boda's model doesn't stay behind when they switch to a car.
      f.querySelectorAll('[name=vehicleType]').forEach((x) => x.addEventListener('change', () => { if (f.mk.value && models(kind() === 'car' ? 'boda' : 'car').includes(f.mk.value)) K.setBox(f.mk, ''); }));
      const showMm = () => { f.querySelector('#payTo').hidden = true; f.querySelector('#mmWrap').hidden = false; };
      f.querySelector('#mmToggle').onclick = () => { showMm(); f.mm.focus(); };
      if (v.momoNumber) showMm();
      const live = K.live(f, { pl: K.rule.plate, mk: K.rule.text('Choose the make and model.', 2), co: K.rule.text('Choose the colour.', 2), mm: K.rule.phone({ optional: true, cc: country.id }) });
      wire(f);
      f.onsubmit = async (e) => {
        e.preventDefault(); err.textContent = ''; read(f);
        if (!live.check()) return;
        const data = { name: v.name.trim(), vehicleType: v.vehicleType, plate: K.plate(v.plate), vehicleMake: v.vehicleMake, vehicleColor: v.vehicleColor, woman: v.woman === true, momoNumber: v.momoNumber ? K.e164(v.momoNumber, country.id) : undefined };
        loading(btn, 'Saving…');
        try {
          if (edit) await K.api('/driver/application', data);
          else {
            const out = await K.api('/auth/register', { ...data, role: 'driver', phone: e164, phoneToken: draft.phoneToken || undefined, password: pw || undefined });
            try { localStorage.removeItem(DRAFT); } catch {}
            K.session.set(out);
          }
          // If this photo doesn't get through, the next step simply asks for it again.
          if (photo) await sendPhoto('photo', photo).catch(() => {});
          docs(root, { onDone });
        } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Continue'; }
      };
    }
    (step === 2 ? vehicle : you)();
  }

  // ---------- step 3 ----------
  const about = (car) => ({
    photo: { ic: 'user', hint: 'Your face', cam: FACE },
    license: { ic: 'card', hint: 'Number, expiry date and photo', sheet: 'Show the whole front side.' },
    national_id: { ic: 'idcard', hint: 'Front side', sheet: 'Show the whole front side.' },
    vehicle: { ic: 'camera', hint: 'Whole vehicle', cam: { guide: 'plate', upload: true, title: 'Vehicle front', hint: car ? 'Show the whole vehicle and number plate.' : 'Show the whole vehicle.' } },
    vehicle_back: { ic: 'camera', hint: 'With number plate', cam: { guide: 'plate', upload: true, title: 'Vehicle back', hint: 'Show the whole vehicle and number plate.' } },
  });

  async function docs(root, { onDone, back, dir = 'fwd' }) {
    let info, me;
    try { [info, me] = await Promise.all([K.api('/driver/documents'), K.api('/me')]); }
    catch (e) {
      root.innerHTML = `<div class="onb" style="text-align:center"><div class="state-box" role="alert" style="margin-top:30vh"><b>Couldn’t load your documents</b><span>${K.esc(e.message)}</span><button class="btn btn-primary" id="again">Try again</button></div></div>`;
      root.querySelector('#again').onclick = () => docs(root, { onDone, back }); return;
    }
    const d = me.driver, A = about(d.vehicleType === 'car'), kinds = Object.keys(info.kinds), has = (k) => !!info.uploaded[k];
    const redo = d.status === 'rejected';   // turned down with a reason: fix it and send it again
    const left = kinds.filter((k) => !has(k)), again = (dir2 = 'none') => docs(root, { onDone, back, dir: dir2 });
    const row = (k) => { const a = A[k] || { ic: 'camera', hint: '' }; return `<button type="button" class="doc ${has(k) ? 'done' : ''}" data-doc="${k}"><span class="ic">${taken[k] ? `<img src="${taken[k]}" alt="">` : K.ic(a.ic)}</span>
        <span class="grow"><span>${K.esc(info.kinds[k])}</span>${has(k) ? '' : `<small>${a.hint}</small>`}</span><span class="st">${has(k) && redo && !taken[k] ? '<span class="swap">Replace</span>' : has(k) ? `${K.ic('check', 'sm')}<span>Uploaded</span>` : '<span>Upload</span>'}</span></button>`; };
    const veh = kinds.filter((k) => /^vehicle/.test(k)), papers = kinds.filter((k) => !veh.includes(k) && (k !== 'photo' || !has(k) || redo));
    const edit = async (n) => {
      const pic = await K.api('/driver/photo').catch(() => ({}));
      form(root, { edit: { user: me.user, driver: d, photo: pic.url }, step: n, back: () => again('back'), onDone });
    };
    page(root, 3, { back, go: edit, dir }, `<h1 tabindex="-1">Documents</h1>
      ${redo ? `<div class="ap-card ap-why" role="status"><b>Not approved yet</b><p>${K.esc(d.rejectNote || '')}</p><small>Fix this, then send your application again.</small></div>` : ''}
      ${redo && !left.length ? '' : `<p class="lead">${kinds.length - left.length} of ${kinds.length} uploaded</p>
      <div class="ap-bar" aria-hidden="true"><i style="width:${Math.round((kinds.length - left.length) / kinds.length * 100)}%"></i></div>`}
      <h2 class="set-h">Identification</h2><div class="ap-list">${papers.map(row).join('')}</div>
      <h2 class="set-h">Vehicle</h2><div class="ap-list">${veh.map(row).join('')}</div>
      <p class="fine"><span data-help></span></p>
      <button type="button" class="ap-out" data-out>Log out</button>
      <div class="onb-foot"><p class="error" id="err" role="alert"></p><button class="btn btn-primary btn-block btn-lg" id="go">${redo ? 'Send again' : 'Submit application'}</button></div>`);
    const err = root.querySelector('#err');
    K.supportLink('Contact support', '').then((a) => { const h = root.querySelector('[data-help]'); if (h && a) h.innerHTML = 'Need help? ' + a; });
    root.querySelector('[data-out]').onclick = () => K.logout();
    root.querySelectorAll('[data-doc]').forEach((b) => { b.onclick = async () => {
      const k = b.dataset.doc, a = A[k] || A.national_id;
      if (a.sheet) { paper(k, info, d, a, again); return; }
      const img = await K.camera(a.cam); if (!img) return;
      const st = b.querySelector('.st'); st.innerHTML = '<span>Uploading…</span>'; b.disabled = true; err.textContent = '';
      try { await sendPhoto(k, img); if (b.isConnected) again(); }
      catch (ex) { err.textContent = ex.message; b.disabled = false; st.innerHTML = '<span>Try again</span>'; }
    }; });
    const send = root.querySelector('#go');
    send.onclick = async () => {
      if (!left.length) {
        if (redo) { loading(send, 'Sending…'); try { await K.api('/driver/application/again', {}); } catch (ex) { err.textContent = ex.message; send.disabled = false; send.textContent = 'Send again'; return; } }
        onDone(); return;
      }
      err.textContent = 'Upload the missing photos.';
      left.forEach((k) => root.querySelector(`[data-doc="${k}"]`).classList.add('need'));
      const first = root.querySelector('.doc.need'); first.scrollIntoView({ block: 'center', behavior: K.reduced() ? 'auto' : 'smooth' }); first.focus({ preventScroll: true });
    };
  }

  // The permit and the ID: a sharp photo from the phone's own camera or gallery, seen before it's sent.
  function paper(kind, info, d, a, after) {
    const permit = kind === 'license', today = new Date().toLocaleDateString('en-CA');
    let photo = null;
    const m = K.modal(`<h2>${K.esc(info.kinds[kind])}</h2><p class="muted">${a.sheet}</p>
      <form id="pf" novalidate><div class="ap-paper" id="view">${K.ic(a.ic)}</div>
      <div class="ap-two"><button type="button" class="btn btn-outline" data-src="cam">${K.ic('camera', 'sm')} Take photo</button><button type="button" class="btn btn-outline" data-src="lib">Upload photo</button></div>
      <input type="file" accept="image/*" capture="environment" id="src-cam" hidden><input type="file" accept="image/*" id="src-lib" hidden>
      ${permit ? `<label for="lc">Driving permit number</label><input id="lc" autocapitalize="characters" autocomplete="off" maxlength="40" value="${K.esc(d.licenseNo || '')}">
      <label for="ex">Expiry date</label><input id="ex" type="date" min="${today}" value="${(info.expires || {}).license || ''}">` : ''}
      <p class="error" role="alert"></p>
      <button class="btn btn-primary btn-block btn-lg" type="submit">Save</button><button type="button" class="btn btn-block" style="margin-top:8px" data-close>Cancel</button></form>`);
    const f = m.el.querySelector('#pf'), err = f.querySelector('.error'), btn = f.querySelector('[type=submit]');
    const live = permit ? K.live(f, { lc: K.rule.text('Enter your driving permit number.', 3), ex: { test: (x) => (!x ? 'Enter the expiry date.' : x < today ? 'This permit has expired. Upload a valid one.' : '') } }) : { check: () => true };
    f.querySelectorAll('[data-src]').forEach((b) => { b.onclick = () => f.querySelector('#src-' + b.dataset.src).click(); });
    f.querySelectorAll('input[type=file]').forEach((inp) => { inp.onchange = async () => {
      const file = inp.files[0]; inp.value = ''; if (!file) return;
      err.textContent = '';
      if (file.size > 25e6) { err.textContent = 'That file is too large. Choose a photo.'; return; }
      try { photo = await K.compressImage(file, 1600); f.querySelector('#view').innerHTML = `<img src="${photo}" alt="${K.esc(info.kinds[kind])}">`; f.querySelector('[data-src=cam]').innerHTML = `${K.ic('camera', 'sm')} Retake`; }
      catch (ex) { err.textContent = ex.message; }
    }; });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fine = live.check(); err.textContent = photo ? '' : 'Add a photo of the document.';
      if (!photo || !fine) return;
      loading(btn, 'Uploading…');
      try { await sendPhoto(kind, photo, permit ? { licenseNo: f.lc.value.trim(), expiresOn: f.ex.value } : {}); m.close(); after(); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Save'; }
    };
  }

  // ---------- sent, waiting for the team ----------
  function sent(root, { user, driver: d, supportPhone, onDone }) {
    const open = () => docs(root, { onDone, back: () => sent(root, { user, driver: d, supportPhone, onDone }) });
    page(root, 4, {}, `<div class="ap-sent"><span class="art" aria-hidden="true">${K.artFor(null, d.vehicleType)}</span>
      <h1 tabindex="-1">Application submitted</h1><p class="lead">You can start driving once you’re approved.</p></div>
      <div class="ap-card ap-kv"><div class="kv"><span>Name</span><b>${K.esc(user.name)}</b></div>
      <div class="kv"><span>Vehicle</span><b>${K.esc([d.vehicleColor, d.vehicleMake].filter(Boolean).join(' ') || (d.vehicleType === 'car' ? 'Car' : 'Boda boda'))}</b></div>
      <div class="kv"><span>Number plate</span><b>${K.esc(d.plate)}</b></div>
      <div class="kv"><span>Status</span><b><span class="badge warn">Under review</span></b></div></div>
      <div class="ap-list"><button type="button" class="ap-row" id="docs"><span class="ic">${K.ic('edit')}</span><span class="grow">Edit application</span>${K.ic('chev', 'sm')}</button>
      ${supportPhone ? `<a class="ap-row" href="tel:${K.esc(supportPhone.replace(/\s/g, ''))}"><span class="ic">${K.ic('phone')}</span><span class="grow">Call driver support</span>${K.ic('chev', 'sm')}</a>` : ''}</div>
      <button type="button" class="ap-out" id="out">Log out</button>
      <div class="onb-foot"><button class="btn btn-primary btn-block btn-lg" id="check">Refresh</button></div>`);
    root.querySelector('#check').onclick = () => location.reload();
    // The team's answer shows by itself, while the page is open or as soon as the driver is back on it.
    const here = root.firstElementChild, look = async () => {
      if (!here.isConnected) { clearInterval(tick); document.removeEventListener('visibilitychange', look); return; }
      if (document.visibilityState !== 'visible') return;
      const r = await K.api('/me').catch(() => null);
      if (r && r.driver && r.driver.status !== 'pending' && here.isConnected) location.reload();
    };
    const tick = setInterval(look, 30e3); document.addEventListener('visibilitychange', look);
    root.querySelector('#docs').onclick = open;
    root.querySelector('#out').onclick = () => K.logout();
  }

  // ---------- choosing the make and model, and the colour ----------
  // Makes first, then that make's models. Searching looks through all of them, and anything missing can be typed.
  const VEH = { boda: `
Bajaj: Boxer 100, Boxer 125, Boxer 150, CT 100, CT 125, Discover, Platina, Pulsar
TVS: HLX 100, HLX 125, HLX 150, Star, Apache
Honda: Ace 125, CB 125, CG 125, XL 125
Yamaha: AG 100, Crux, DT 125, YBR 125
Suzuki: AX 100, GN 125
Hero: Dawn, HF Deluxe, Hunter, Splendor
Haojue
Senke
Spiro
Gogo
Zembo`, car: `
Toyota: Allion, Alphard, Aqua, Auris, Avensis, Axio, Belta, Camry, Corolla, Crown, Fielder, Harrier, Hiace, Ipsum, Isis, Ist, Kluger, Land Cruiser Prado, Mark II, Mark X, Noah, Passo, Premio, Prius, Probox, Raum, RAV4, Rush, Sienta, Spacio, Succeed, Vanguard, Vitz, Voxy, Wish
Subaru: Forester, Impreza, Legacy, Outback, XV
Nissan: Bluebird, Dualis, Juke, March, Note, Serena, Sunny, Tiida, Wingroad, X-Trail
Honda: Airwave, Civic, CR-V, Fit, Odyssey, Stepwgn, Stream
Mazda: Atenza, Axela, CX-5, Demio, MPV, Premacy, Verisa
Mitsubishi: Colt, Galant, Lancer, Outlander, Pajero, RVR
Suzuki: Alto, Escudo, Every, Swift, SX4, Wagon R
Volkswagen: Golf, Passat, Polo, Tiguan, Touran
Mercedes-Benz: A-Class, B-Class, C-Class, E-Class
BMW: 1 Series, 3 Series, 5 Series, X3, X5
Audi: A3, A4, A6, Q5
Hyundai: Elantra, Santa Fe, Tucson, i10
Kia: Picanto, Rio, Sorento, Sportage
Ford: Escape, Focus, Ranger
Daihatsu: Mira, Move, Terios` };
  const lists = {}; for (const k in VEH) lists[k] = VEH[k].trim().split('\n').map((l) => { const [make, m] = l.split(': '); return { make, models: m ? m.split(', ') : [] }; });
  const models = (kind) => lists[kind].flatMap((x) => (x.models.length ? x.models.map((m) => `${x.make} ${m}`) : [x.make]));
  const COLOURS = { White: '#fff', Black: '#111', Silver: '#C9CDD2', Grey: '#7D8288', Blue: '#1F5FBF', Red: '#D22B2B', Maroon: '#6E1423', Green: '#1E7B45', Yellow: '#F5C518', Orange: '#F07C1B', Gold: '#C9A227', Brown: '#6F4A2D', Purple: '#6B3FA0' };
  const bare = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  function choose(list, now, kind = 'boda') {
    return new Promise((done) => {
      const colour = list === 'colour', title = colour ? 'Colour' : 'Make and model', all = colour ? Object.keys(COLOURS) : models(kind);
      let at = null, out = null;   // `at`: the make whose models are showing
      const m = K.modal(`<div class="pk-top"><div class="pk-bar"><button type="button" class="link-btn" data-pk="back"></button><h2>${title}</h2></div>
        <label class="pk-find">${K.ic('search', 'sm')}<input type="search" aria-label="Search" placeholder="Search" autocomplete="off" autocorrect="off" autocapitalize="words" enterkeyhint="search" maxlength="30"></label></div><div class="pk-list"></div>`, { onClose: () => { fit && fit.removeEventListener('resize', room); done(out); } });
      m.el.classList.add('pk');
      const q = m.el.querySelector('input'), host = m.el.querySelector('.pk-list'), h = m.el.querySelector('h2'), back = m.el.querySelector('[data-pk]');
      const row = (v, t, { go, tr } = {}) => `<button type="button" class="pk-row" data-${go ? 'go' : 'v'}="${K.esc(v)}"${!go && v === now ? ' aria-current="true"' : ''}>${colour && COLOURS[v] ? `<i style="background:${COLOURS[v]}"></i>` : ''}<span class="grow"${tr ? '' : ' data-no-tr'}>${K.esc(t)}</span>${go ? K.ic('chev', 'sm') : v === now ? K.ic('check', 'sm') : ''}</button>`;
      const said = {};   // colours as shown in their language, so either name finds one
      const paint = (dir) => {
        if (colour) host.querySelectorAll('[data-v]').forEach((b) => { said[b.dataset.v] = b.textContent; });
        const s = q.value.trim(), k = bare(s), from = at ? at.models.map((x) => `${at.make} ${x}`) : all;
        const own = at && !k.startsWith(bare(at.make)) ? `${at.make} ${s}` : s;
        const rows = k ? from.filter((x) => bare(x).includes(k) || bare(said[x] || '').includes(k)).map((x) => row(x, at ? x.slice(at.make.length + 1) : x, { tr: colour }))
          : colour ? all.map((x) => row(x, x, { tr: true }))
            : at ? at.models.map((x) => row(`${at.make} ${x}`, x)) : lists[kind].map((x) => row(x.make, x.make, { go: x.models.length }));
        if (k.length > 1 && !from.some((x) => [x, said[x] || ''].some((y) => bare(y) === bare(own)))) rows.push(`<button type="button" class="pk-row own" data-v="${K.esc(own)}"><span class="grow">Use “${K.esc(own)}”</span></button>`);
        if (!s) rows.push('<button type="button" class="pk-row own" data-type><span class="grow">Not on the list</span></button>');
        host.className = `pk-list${dir ? ` nav-${dir}` : ''}`; host.innerHTML = rows.length ? `<div>${rows.join('')}</div>` : '<p>No results</p>';
        h.textContent = at ? at.make : title; h.toggleAttribute('data-no-tr', !!at);
        back.innerHTML = at ? `${K.ic('back')}<span class="sr-only">Back</span>` : 'Cancel';
        m.el.scrollTop = 0;
      };
      q.oninput = () => paint();
      back.onclick = () => { if (!at) { m.close(); return; } at = null; q.value = ''; paint('back'); };
      host.onclick = (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.v) { out = b.dataset.v; m.close(); }
        else if (b.dataset.go) { at = lists[kind].find((x) => x.make === b.dataset.go); q.value = ''; paint('fwd'); back.focus({ preventScroll: true }); }
        else { q.placeholder = colour ? 'Type the colour' : at ? 'Type the model' : 'Type the make and model'; q.focus(); }
      };
      // Escape closes this list only, not a page underneath it.
      m.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); m.close(); } });
      // The last rows can be scrolled clear of the keyboard.
      const fit = window.visualViewport, room = () => { m.el.style.setProperty('--kb', `${Math.max(0, Math.round(innerHeight - fit.height - fit.offsetTop))}px`); };
      if (fit) fit.addEventListener('resize', room);
      paint();
    });
  }

  K.apply = { form, docs, sent, choose };
})();
