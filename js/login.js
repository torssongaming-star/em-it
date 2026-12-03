// Inloggning: e-post och lösenord. Den som inte har något lösenord, eller har glömt det,
// får en länk via mejl och väljer ett på nytt-losenord.html. Inloggningslänken finns kvar som andra väg.
(function () {
  var E = window.EMIT;
  var $ = function (id) { return document.getElementById(id); };
  var form = $('loginform'), input = $('email'), pw = $('password'), btn = $('loginbtn'), msg = $('msg');
  var emailErr = $('email-err'), pwErr = $('pw-err'), linkBtn = $('linkbtn'), forgot = $('forgot');
  var stepForm = $('step-form'), stepReset = $('step-reset'), stepSent = $('step-sent');
  var resetForm = $('resetform'), resetInput = $('reset-email'), resetErr = $('reset-email-err'), resetBtn = $('resetbtn');
  var resetMsg = $('reset-msg'), resetTitle = $('reset-title'), back = $('back');
  var sentTo = $('sent-to'), sentTitle = $('sent-title'), sentLead = $('sent-lead'), sentMsg = $('sent-msg');
  var resend = $('resend'), change = $('change');
  var stepCode = $('step-code'), codeForm = $('codeform'), codeInput = $('code'), codeErr = $('code-err');
  var codeBtn = $('codebtn'), codeMsg = $('code-msg'), codeTitle = $('code-title'), codeCancel = $('codecancel');
  var params = new URLSearchParams(window.location.search);
  var sedan = params.get('sedan'), pwMode = params.get('for');
  var WAIT = 60; // Supabase skickar högst ett mejl i minuten till samma adress.
  var timer = null;
  var email = '';
  var mode = 'link'; // 'link' = inloggningslänk, 'reset' = länk för att välja lösenord.

  var TEXT = {
    tooMany: 'Ni har bett om flera mejl på kort tid. Vänta en minut och försök igen.',
    offline: 'Det gick inte att nå servern. Kontrollera uppkopplingen och försök igen.'
  };
  var LEAD = {
    link: 'Om adressen finns hos oss har vi skickat en inloggningslänk dit. Klicka på länken i mejlet så kommer ni direkt till Mina sidor.',
    reset: 'Om adressen finns hos oss har vi skickat en länk dit. Klicka på länken i mejlet och välj ett nytt lösenord.'
  };

  E.passwordToggles(document);

  // Kom man hit från en länk som inte fungerade, säg varför.
  var fel = new URLSearchParams(window.location.search).get('fel');
  if (fel) {
    E.notice(msg, fel === 'otp_expired'
      ? 'Länken har gått ut eller redan använts. Logga in med lösenord, eller be om en ny länk.'
      : 'Inloggningen gick inte igenom. Försök igen.', 'err');
    try { history.replaceState(null, '', window.location.pathname); } catch (e) { /* adressen får vara kvar */ }
  }

  // Vart man ska efter inloggningen: tillbaka dit man var på väg, annars admin eller Mina sidor.
  async function go(userId) {
    var dest = E.afterCode(sedan, pwMode);
    if (!dest) dest = (await E.hasAdminRole(userId)) ? 'admin.html' : 'portal.html';
    window.location.replace(dest);
  }

  if (!E.client) {
    E.notice(msg, 'Inloggningen fungerar inte just nu. Ring 070-846 91 39 så hjälper vi er.', 'err');
    btn.disabled = true;
    linkBtn.disabled = true;
    return;
  }

  // Redan inloggad: fråga efter koden om kontot har tvåstegsverifiering, annars vidare direkt.
  E.client.auth.getSession().then(async function (res) {
    var session = res.data && res.data.session;
    if (!session) return;
    if (E.needsCode(await E.assurance())) showCode();
    else go(session.user.id);
  });

  // Egen kontroll i stället för webbläsarens bubbla, så att felet syns under fältet.
  form.noValidate = true;
  resetForm.noValidate = true;
  codeForm.noValidate = true;

  function label(b, text) { b.querySelector('.lbl').textContent = text; }
  function busy(b, on) {
    b.disabled = on;
    b.setAttribute('aria-busy', on ? 'true' : 'false');
  }
  function setInvalid(field, errEl, on) {
    field.setAttribute('aria-invalid', on ? 'true' : 'false');
    errEl.hidden = !on;
  }
  function emailOk(field, errEl) {
    field.value = field.value.trim();
    var ok = !!field.value && field.checkValidity();
    setInvalid(field, errEl, !ok);
    return ok;
  }
  [[input, emailErr], [resetInput, resetErr]].forEach(function (pair) {
    pair[0].addEventListener('input', function () {
      if (pair[0].getAttribute('aria-invalid') === 'true' && pair[0].checkValidity()) setInvalid(pair[0], pair[1], false);
    });
  });
  pw.addEventListener('input', function () { if (pw.value) setInvalid(pw, pwErr, false); });

  function show(step, focusEl) {
    [stepForm, stepReset, stepSent, stepCode].forEach(function (s) { s.hidden = s !== step; });
    if (focusEl) focusEl.focus();
  }

  // ---------- Logga in med lösenord
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var okEmail = emailOk(input, emailErr);
    var okPw = !!pw.value;
    setInvalid(pw, pwErr, !okPw);
    if (!okEmail) { input.focus(); return; }
    if (!okPw) { pw.focus(); return; }
    E.notice(msg, '');
    busy(btn, true);
    label(btn, 'Loggar in…');
    var res;
    try {
      res = await E.client.auth.signInWithPassword({ email: input.value, password: pw.value });
    } catch (err) {
      res = { error: { status: 0 } };
    }
    if (!res.error && res.data && res.data.session) {
      pw.value = '';
      // Lösenordet fungerar men klarar inte dagens krav: låt kunden välja ett nytt direkt.
      if (res.data.weakPassword) { sedan = 'losenord'; pwMode = 'svagt'; }
      if (E.needsCode(await E.assurance())) {
        busy(btn, false);
        label(btn, 'Logga in');
        showCode();
        return;
      }
      label(btn, 'Öppnar…');
      go(res.data.session.user.id);
      return;
    }
    busy(btn, false);
    label(btn, 'Logga in');
    var err = res.error || {};
    var text;
    if (err.code === 'invalid_credentials' || err.status === 400) {
      // Samma svar oavsett om det är adressen eller lösenordet som är fel.
      text = 'E-postadressen eller lösenordet stämmer inte. Har ni inte valt något lösenord än? Klicka på Glömt lösenordet.';
      pw.value = '';
      pw.focus();
    } else if (err.code === 'email_not_confirmed') {
      text = 'Kontot är inte aktiverat än. Använd länken i välkomstmejlet, eller klicka på Glömt lösenordet.';
    } else if (err.status === 429) {
      text = 'För många försök på kort tid. Vänta några minuter, eller logga in med en länk via mejl.';
    } else if (!err.status) {
      text = TEXT.offline;
    } else {
      text = 'Inloggningen gick inte igenom. Försök igen om en stund, eller ring 070-846 91 39.';
    }
    E.notice(msg, text, 'err');
  });

  // ---------- Mejl med länk (inloggning eller nytt lösenord)
  async function sendMail(kind, address) {
    var res;
    try {
      if (kind === 'reset') {
        res = await E.client.auth.resetPasswordForEmail(address, {
          redirectTo: new URL('nytt-losenord.html?for=aterstall', window.location.href).href
        });
      } else {
        res = await E.client.auth.signInWithOtp({
          email: address,
          // Bara redan upplagda användare kan logga in; okända adresser skapar inget konto.
          options: { shouldCreateUser: false, emailRedirectTo: new URL('portal.html', window.location.href).href }
        });
      }
    } catch (e) {
      return 'offline';
    }
    var err = res.error;
    if (err && err.status === 429) return 'tooMany';
    if (err && !err.status) return 'offline';
    // Samma svar oavsett om adressen finns, så att ingen kan ta reda på vilka som är kunder.
    return 'ok';
  }

  function countdown() {
    clearInterval(timer);
    var left = WAIT;
    resend.disabled = true;
    label(resend, 'Skicka länken igen om ' + left + ' s');
    timer = setInterval(function () {
      left -= 1;
      if (left > 0) { label(resend, 'Skicka länken igen om ' + left + ' s'); return; }
      clearInterval(timer);
      resend.disabled = false;
      label(resend, 'Skicka länken igen');
    }, 1000);
  }

  // Visar adressen och låter en lång adress radbrytas efter @ i stället för mitt i ett ord.
  function showAddress(address) {
    E.clear(sentTo);
    var at = address.lastIndexOf('@');
    if (at <= 0) { sentTo.textContent = address; return; }
    sentTo.appendChild(document.createTextNode(address.slice(0, at + 1)));
    sentTo.appendChild(document.createElement('wbr'));
    sentTo.appendChild(document.createTextNode(address.slice(at + 1)));
  }

  function showSent() {
    showAddress(email);
    sentLead.textContent = LEAD[mode];
    E.notice(sentMsg, '');
    show(stepSent, sentTitle);
    countdown();
  }

  linkBtn.addEventListener('click', async function () {
    setInvalid(pw, pwErr, false);
    if (!emailOk(input, emailErr)) { input.focus(); return; }
    E.notice(msg, '');
    email = input.value;
    mode = 'link';
    busy(linkBtn, true);
    label(linkBtn, 'Skickar…');
    var result = await sendMail('link', email);
    busy(linkBtn, false);
    label(linkBtn, 'Mejla mig en inloggningslänk i stället');
    if (result !== 'ok') { E.notice(msg, TEXT[result], 'err'); return; }
    showSent();
  });

  forgot.addEventListener('click', function () {
    resetInput.value = input.value.trim();
    setInvalid(resetInput, resetErr, false);
    E.notice(resetMsg, '');
    show(stepReset, resetTitle);
  });

  resetForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (!emailOk(resetInput, resetErr)) { resetInput.focus(); return; }
    E.notice(resetMsg, '');
    email = resetInput.value;
    mode = 'reset';
    busy(resetBtn, true);
    label(resetBtn, 'Skickar…');
    var result = await sendMail('reset', email);
    busy(resetBtn, false);
    label(resetBtn, 'Skicka länken');
    if (result !== 'ok') { E.notice(resetMsg, TEXT[result], 'err'); return; }
    showSent();
  });

  resend.addEventListener('click', async function () {
    busy(resend, true);
    label(resend, 'Skickar…');
    var result = await sendMail(mode, email);
    resend.setAttribute('aria-busy', 'false');
    if (result === 'ok') {
      E.notice(sentMsg, 'Vi har skickat en ny länk. Använd den i det senaste mejlet.', 'ok');
      countdown();
    } else {
      E.notice(sentMsg, TEXT[result], 'err');
      resend.disabled = false;
      label(resend, 'Skicka länken igen');
    }
  });

  // ---------- Kod från autentiseringsappen (tvåstegsverifiering)
  function showCode() {
    codeInput.value = '';
    codeInput.setAttribute('aria-invalid', 'false');
    codeErr.hidden = true;
    E.notice(codeMsg, '');
    show(stepCode, codeTitle);
    codeInput.focus();
  }

  codeInput.addEventListener('input', function () {
    if (codeInput.getAttribute('aria-invalid') === 'true') { codeInput.setAttribute('aria-invalid', 'false'); codeErr.hidden = true; }
    // Sex siffror inklistrade eller ifyllda av telefonen: skicka direkt.
    if (/^\d{6}$/.test(codeInput.value.replace(/\s/g, '')) && !codeBtn.disabled) codeForm.requestSubmit();
  });

  codeForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    var code = codeInput.value.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) {
      codeInput.setAttribute('aria-invalid', 'true');
      codeErr.hidden = false;
      codeInput.focus();
      return;
    }
    E.notice(codeMsg, '');
    busy(codeBtn, true);
    label(codeBtn, 'Kontrollerar…');
    var list;
    try { list = await E.client.auth.mfa.listFactors(); } catch (err) { list = { error: { status: 0 } }; }
    var factors = (list.data && list.data.totp) || [];
    var result = factors.length ? 'wrong' : 'none';
    // Har kontot flera telefoner provas koden mot var och en.
    for (var i = 0; i < factors.length; i++) {
      var out;
      try { out = await E.client.auth.mfa.challengeAndVerify({ factorId: factors[i].id, code: code }); } catch (err) { out = { error: { status: 0 } }; }
      if (!out.error) { result = 'ok'; break; }
      if (out.error.status === 429) { result = 'tooMany'; break; }
      if (!out.error.status) { result = 'offline'; break; }
    }
    if (list.error) result = list.error.status ? 'other' : 'offline';
    if (result === 'ok') {
      label(codeBtn, 'Öppnar…');
      var s = await E.client.auth.getSession();
      go(s.data.session.user.id);
      return;
    }
    busy(codeBtn, false);
    label(codeBtn, 'Bekräfta');
    codeInput.value = '';
    codeInput.focus();
    E.notice(codeMsg, {
      wrong: 'Koden stämmer inte. Vänta på nästa kod i appen och försök igen. Kontrollera också att klockan i telefonen går rätt.',
      tooMany: 'För många försök på kort tid. Vänta en minut och försök igen.',
      offline: TEXT.offline,
      none: 'Kontot har ingen telefon kopplad. Logga ut och logga in igen, eller ring 070-846 91 39.',
      other: 'Det gick inte att kontrollera koden just nu. Försök igen om en stund.'
    }[result], 'err');
  });

  codeCancel.addEventListener('click', async function () {
    try { await E.client.auth.signOut({ scope: 'local' }); } catch (e) { /* lokalt ändå */ }
    sedan = params.get('sedan');
    pwMode = params.get('for');
    try { history.replaceState(null, '', window.location.pathname); } catch (e) { /* får vara kvar */ }
    E.notice(msg, '');
    show(stepForm, input);
  });

  function backToLogin() {
    clearInterval(timer);
    E.notice(msg, '');
    if (email) input.value = email;
    show(stepForm, input.value ? pw : input);
  }
  back.addEventListener('click', backToLogin);
  change.addEventListener('click', backToLogin);
})();
