// Välj eller byt lösenord. Sidan öppnas på fyra sätt:
//  - från välkomstmejlet (inbjudan): ?for=valkommen, eller #...type=invite
//  - från mejlet Glömt lösenordet: ?for=aterstall, eller #...type=recovery
//  - inloggad, från Mina sidor eller admin: ?for=byt
//  - direkt efter inloggning med ett lösenord som inte klarar kraven: ?for=svagt
(async function () {
  var E = window.EMIT;
  var $ = function (id) { return document.getElementById(id); };
  var steps = ['step-wait', 'step-set', 'step-done', 'step-mail', 'step-sent'].map($);
  var setForm = $('setform'), pw = $('newpw'), pwErr = $('pw-err'), saveBtn = $('savebtn'), setMsg = $('set-msg');
  var mailForm = $('mailform'), mailInput = $('mail-email'), mailErr = $('mail-email-err'), mailBtn = $('mailbtn'), mailMsg = $('mail-msg');

  var params = new URLSearchParams(window.location.search);
  var type = E.arrival ? E.arrival.get('type') : null;
  var errorCode = E.arrival ? (E.arrival.get('error_code') || (E.arrival.get('error') ? 'okant' : '')) : '';
  var MODES = ['valkommen', 'aterstall', 'byt', 'svagt'];
  var mode = type === 'invite' ? 'valkommen' : (type === 'recovery' ? 'aterstall' :
    (MODES.indexOf(params.get('for')) !== -1 ? params.get('for') : 'byt'));
  var fromAdmin = params.get('fran') === 'admin';

  var TEXT = {
    valkommen: { title: 'Välkommen till Mina sidor', lead: 'Välj ett lösenord för ert konto. Nästa gång loggar ni in med e-postadressen och lösenordet.', skip: true },
    aterstall: { title: 'Välj nytt lösenord', lead: 'Skriv ett nytt lösenord för ert konto. När det är sparat loggas ni ut på andra enheter.', skip: false },
    byt: { title: 'Byt lösenord', lead: 'Skriv ett nytt lösenord. När det är sparat loggas ni ut på andra enheter.', skip: false },
    svagt: { title: 'Välj ett starkare lösenord', lead: 'Lösenordet ni loggade in med klarar inte våra krav längre. Välj ett nytt, det tar en halv minut.', skip: true }
  };

  function show(step, focusEl) {
    steps.forEach(function (s) { s.hidden = s !== step; });
    if (focusEl) focusEl.focus();
  }
  function label(b, text) { b.querySelector('.lbl').textContent = text; }
  function busy(b, on) {
    b.disabled = on;
    b.setAttribute('aria-busy', on ? 'true' : 'false');
  }
  function showAddress(target, address) {
    E.clear(target);
    var at = address.lastIndexOf('@');
    if (at <= 0) { target.textContent = address; return; }
    target.appendChild(document.createTextNode(address.slice(0, at + 1)));
    target.appendChild(document.createElement('wbr'));
    target.appendChild(document.createTextNode(address.slice(at + 1)));
  }
  function setPwError(text) {
    pwErr.textContent = text;
    pwErr.hidden = !text;
    pw.setAttribute('aria-invalid', text ? 'true' : 'false');
  }

  // Länkens nycklar och felkoder ska inte ligga kvar i adressfältet eller historiken.
  // Körs först när Supabase har läst dem, annars hittas ingen inloggning.
  function cleanUrl() {
    if (!errorCode && !type) return;
    try { history.replaceState(null, '', window.location.pathname + '?for=' + mode); } catch (e) { /* får vara kvar */ }
  }

  E.passwordToggles(document);
  mailForm.noValidate = true;
  setForm.noValidate = true;

  if (!E.client) {
    $('step-wait').querySelector('.auth-lead').textContent = 'Det här fungerar inte just nu. Ring 070-846 91 39 så hjälper vi er.';
    return;
  }

  // ---------- Mejla en ny länk (när länken har gått ut eller ingen är inloggad)
  async function sendReset(address) {
    var res;
    try {
      res = await E.client.auth.resetPasswordForEmail(address, {
        redirectTo: new URL('nytt-losenord.html?for=aterstall', window.location.href).href
      });
    } catch (e) {
      return 'Det gick inte att nå servern. Kontrollera uppkopplingen och försök igen.';
    }
    var err = res.error;
    if (err && err.status === 429) return 'Ni har bett om flera mejl på kort tid. Vänta en minut och försök igen.';
    if (err && !err.status) return 'Det gick inte att nå servern. Kontrollera uppkopplingen och försök igen.';
    return '';
  }

  function showMail(expired) {
    if (expired) {
      $('mail-title').textContent = 'Länken fungerar inte längre';
      $('mail-lead').textContent = 'Länkar i mejlen fungerar en gång och bara en stund. Skriv er e-postadress så skickar vi en ny. Där väljer ni lösenordet.';
    }
    show($('step-mail'), $('mail-title'));
  }

  mailInput.addEventListener('input', function () {
    if (mailInput.getAttribute('aria-invalid') === 'true' && mailInput.checkValidity()) {
      mailInput.setAttribute('aria-invalid', 'false');
      mailErr.hidden = true;
    }
  });

  mailForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    mailInput.value = mailInput.value.trim();
    var ok = !!mailInput.value && mailInput.checkValidity();
    mailInput.setAttribute('aria-invalid', ok ? 'false' : 'true');
    mailErr.hidden = ok;
    if (!ok) { mailInput.focus(); return; }
    E.notice(mailMsg, '');
    busy(mailBtn, true);
    label(mailBtn, 'Skickar…');
    var problem = await sendReset(mailInput.value);
    busy(mailBtn, false);
    label(mailBtn, 'Skicka länken');
    if (problem) { E.notice(mailMsg, problem, 'err'); return; }
    showAddress($('sent-to'), mailInput.value);
    show($('step-sent'), $('sent-title'));
  });

  var res = await E.client.auth.getSession();
  cleanUrl();
  if (errorCode) { showMail(true); return; }
  var session = res.data && res.data.session;
  if (!session) { showMail(mode === 'valkommen' || mode === 'aterstall'); return; }
  // Har kontot tvåstegsverifiering krävs koden från appen innan lösenordet kan ändras.
  if (E.needsCode(await E.assurance())) { E.codeStep('losenord', mode); return; }

  // ---------- Inloggad: välj lösenordet
  var email = session.user.email || '';
  var t = TEXT[mode];
  document.title = t.title + ' | EM-IT';
  $('set-title').textContent = t.title;
  $('set-lead').textContent = t.lead;
  showAddress($('set-to'), email);
  $('username').value = email;
  $('skip').hidden = !t.skip;
  var home = $('home');
  home.href = fromAdmin ? 'admin.html' : 'portal.html';
  home.textContent = fromAdmin ? 'Tillbaka till admin' : 'Till Mina sidor';
  show($('step-set'), mode === 'byt' ? pw : $('set-title'));

  pw.addEventListener('input', function () { if (pw.getAttribute('aria-invalid') === 'true') setPwError(''); });

  setForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    E.notice(setMsg, '');
    var problem = E.passwordProblem(pw.value, email);
    if (problem) { setPwError(problem); pw.focus(); return; }
    setPwError('');
    busy(saveBtn, true);
    label(saveBtn, 'Sparar…');
    var out;
    try {
      out = await E.client.auth.updateUser({ password: pw.value });
    } catch (err) {
      out = { error: { status: 0 } };
    }
    var err = out.error;
    if (err && err.code === 'reauthentication_needed') {
      // Supabase kräver att man loggat in det senaste dygnet för att byta lösenord.
      // I stället mejlar vi en länk; den bekräftar att det är rätt person.
      var mailProblem = await sendReset(email);
      busy(saveBtn, false);
      label(saveBtn, 'Spara lösenordet');
      if (mailProblem) { E.notice(setMsg, mailProblem, 'err'); return; }
      showAddress($('sent-to'), email);
      $('sent-lead').textContent = 'Det var ett tag sedan ni loggade in, så vi behöver bekräfta att det är ni. Vi har mejlat en länk. Klicka på den och välj lösenordet där.';
      show($('step-sent'), $('sent-title'));
      return;
    }
    if (err) {
      busy(saveBtn, false);
      label(saveBtn, 'Spara lösenordet');
      if (err.code === 'weak_password' || err.code === 'same_password') setPwError(E.passwordError(err));
      else E.notice(setMsg, E.passwordError(err), 'err');
      pw.focus();
      return;
    }
    // Den som bytt eller återställt lösenordet loggas ut på andra enheter.
    if (mode !== 'valkommen') {
      try { await E.client.auth.signOut({ scope: 'others' }); } catch (e2) { /* inte avgörande */ }
    }
    pw.value = '';
    if (mode === 'byt') $('done-lead').textContent = 'Använd det nya lösenordet nästa gång ni loggar in.';
    var doneLink = $('step-done').querySelector('.auth-btn');
    if (fromAdmin) { doneLink.href = 'admin.html'; doneLink.textContent = 'Tillbaka till admin'; }
    show($('step-done'), $('done-title'));
  });
})();
