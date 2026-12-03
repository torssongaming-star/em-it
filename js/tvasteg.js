// Tvåstegsverifiering för EM-IT:s egna konton: koppla en autentiseringsapp (TOTP) till kontot.
// Själva kravet ligger i databasen (private.is_admin kräver aal2) och i serverfunktionerna.
(async function () {
  var E = window.EMIT, el = E.el;
  var $ = function (id) { return document.getElementById(id); };
  var steps = ['step-wait', 'step-only', 'step-intro', 'step-scan', 'step-on'].map($);
  var qr = $('qr'), secret = $('secret'), verifyForm = $('verifyform'), vcode = $('vcode'), vcodeErr = $('vcode-err');
  var verifyBtn = $('verifybtn'), startBtn = $('startbtn'), addBtn = $('addbtn');
  var enrolling = null; // id för telefonen som håller på att kopplas

  function show(step, focusEl) {
    steps.forEach(function (s) { s.hidden = s !== step; });
    if (focusEl) focusEl.focus();
  }
  function label(b, text) { b.querySelector('.lbl').textContent = text; }
  function busy(b, on) {
    b.disabled = on;
    b.setAttribute('aria-busy', on ? 'true' : 'false');
  }
  function errText(err) {
    if (err && err.status === 429) return 'För många försök på kort tid. Vänta en minut och försök igen.';
    if (err && !err.status) return 'Det gick inte att nå servern. Kontrollera uppkopplingen och försök igen.';
    return 'Det gick inte just nu. Försök igen om en stund, eller ring 070-846 91 39.';
  }

  if (!E.client) {
    $('step-wait').querySelector('.auth-lead').textContent = 'Det här fungerar inte just nu.';
    return;
  }
  // Ingen inloggning: till inloggningen. Redan kopplad telefon men ingen kod: till kodsteget.
  var session = await E.requireSession();
  if (!session) return;
  if (!(await E.hasAdminRole(session.user.id))) { show($('step-only')); return; }

  async function factors() {
    var r = await E.client.auth.mfa.listFactors();
    if (r.error) throw r.error;
    return { verified: r.data.totp || [], all: r.data.all || [] };
  }

  // Supabase skickar QR-koden som SVG direkt i en data-adress. Tecken som # bryter en sådan adress,
  // så SVG:n kodas om. Är den redan base64 eller kodad används den som den är.
  function qrSrc(raw) {
    raw = String(raw || '');
    var comma = raw.indexOf(',');
    if (!/^data:image\/svg\+xml/i.test(raw) || comma === -1 || /;base64,/i.test(raw.slice(0, comma + 1))) return raw;
    var svg = raw.slice(comma + 1);
    try { if (svg.indexOf('<') === -1) svg = decodeURIComponent(svg); } catch (e) { /* använd som den är */ }
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function forget() {
    // QR-koden och den hemliga koden ska inte ligga kvar på sidan.
    qr.removeAttribute('src');
    secret.textContent = '';
    vcode.value = '';
  }

  function renderOn(list, lead) {
    var ul = $('factors');
    E.clear(ul);
    list.forEach(function (f) {
      var li = el('li', {}, [el('span', { text: f.friendly_name || 'Telefon' }), el('span', { class: 'auth-tip', text: 'Tillagd ' + E.date(f.created_at) })]);
      if (list.length > 1) {
        var rm = el('button', { class: 'auth-inline', type: 'button', text: 'Ta bort' });
        rm.addEventListener('click', async function () {
          if (rm.getAttribute('data-confirm') !== 'ja') {
            rm.setAttribute('data-confirm', 'ja');
            rm.textContent = 'Klicka igen för att ta bort';
            return;
          }
          rm.disabled = true;
          var out = await E.client.auth.mfa.unenroll({ factorId: f.id });
          if (out.error) { E.notice($('on-msg'), errText(out.error), 'err'); rm.disabled = false; return; }
          await E.client.auth.refreshSession();
          await refresh('Telefonen är borttagen.');
        });
        li.appendChild(rm);
      }
      ul.appendChild(li);
    });
    if (lead) $('on-lead').textContent = lead;
    E.notice($('on-msg'), '');
    show($('step-on'), $('on-title'));
  }

  async function refresh(lead) {
    try {
      var f = await factors();
      if (f.verified.length) renderOn(f.verified, lead);
      else show($('step-intro'), $('intro-title'));
    } catch (err) {
      show($('step-intro'));
      E.notice($('intro-msg'), errText(err), 'err');
    }
  }

  // ---------- Koppla en telefon
  async function enroll(button, msgTarget) {
    busy(button, true);
    E.notice(msgTarget, '');
    try {
      var f = await factors();
      // Halvfärdiga kopplingar från ett tidigare försök tas bort först.
      for (var i = 0; i < f.all.length; i++) {
        if (f.all[i].status !== 'verified') { try { await E.client.auth.mfa.unenroll({ factorId: f.all[i].id }); } catch (e) { /* inte avgörande */ } }
      }
      var base = 'Telefon ' + (f.verified.length + 1);
      var res = await E.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: base, issuer: 'EM-IT' });
      if (res.error && res.error.code === 'mfa_factor_name_conflict') {
        res = await E.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: base + ' ' + new Date().toISOString().slice(0, 16).replace('T', ' '), issuer: 'EM-IT' });
      }
      if (res.error) throw res.error;
      enrolling = res.data.id;
      qr.src = qrSrc(res.data.totp.qr_code);
      secret.textContent = (res.data.totp.secret || '').replace(/(.{4})/g, '$1 ').trim();
      E.notice($('scan-msg'), '');
      vcode.value = '';
      show($('step-scan'), $('scan-title'));
    } catch (err) {
      E.notice(msgTarget, errText(err), 'err');
    }
    busy(button, false);
  }
  startBtn.addEventListener('click', function () { enroll(startBtn, $('intro-msg')); });
  addBtn.addEventListener('click', function () { enroll(addBtn, $('on-msg')); });

  verifyForm.noValidate = true;
  vcode.addEventListener('input', function () {
    if (vcode.getAttribute('aria-invalid') === 'true') { vcode.setAttribute('aria-invalid', 'false'); vcodeErr.hidden = true; }
  });
  verifyForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    var code = vcode.value.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) {
      vcode.setAttribute('aria-invalid', 'true');
      vcodeErr.hidden = false;
      vcode.focus();
      return;
    }
    busy(verifyBtn, true);
    label(verifyBtn, 'Kontrollerar…');
    var out;
    try { out = await E.client.auth.mfa.challengeAndVerify({ factorId: enrolling, code: code }); } catch (err) { out = { error: { status: 0 } }; }
    busy(verifyBtn, false);
    label(verifyBtn, 'Slå på');
    if (out.error) {
      vcode.value = '';
      vcode.focus();
      E.notice($('scan-msg'), out.error.status === 422 || out.error.status === 400
        ? 'Koden stämmer inte. Vänta på nästa kod i appen och försök igen. Kontrollera också att klockan i telefonen går rätt.'
        : errText(out.error), 'err');
      return;
    }
    enrolling = null;
    forget();
    await refresh('Klart. Nästa gång du loggar in frågar vi efter en kod från appen.');
  });

  $('cancelbtn').addEventListener('click', async function () {
    if (enrolling) { try { await E.client.auth.mfa.unenroll({ factorId: enrolling }); } catch (e) { /* inte avgörande */ } }
    enrolling = null;
    forget();
    await refresh();
  });

  await refresh();
})();
