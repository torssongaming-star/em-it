// Inloggning: skickar en inloggningslänk till kundens e-post. Inget lösenord behövs.
(function () {
  var E = window.EMIT;
  var $ = function (id) { return document.getElementById(id); };
  var form = $('loginform'), input = $('email'), btn = $('sendbtn'), msg = $('msg'), emailErr = $('email-err');
  var stepForm = $('step-form'), stepSent = $('step-sent'), sentTo = $('sent-to'), sentTitle = $('sent-title');
  var sentMsg = $('sent-msg'), resend = $('resend'), change = $('change');
  var WAIT = 60; // Supabase skickar högst en länk i minuten till samma adress.
  var timer = null;
  var email = '';

  var TEXT = {
    tooMany: 'Ni har bett om flera länkar på kort tid. Vänta en minut och försök igen.',
    offline: 'Det gick inte att nå servern. Kontrollera uppkopplingen och försök igen.'
  };

  // Kom man hit från en inloggningslänk som inte fungerade, säg varför.
  var fel = new URLSearchParams(window.location.search).get('fel');
  if (fel) {
    E.notice(msg, fel === 'otp_expired'
      ? 'Länken har gått ut eller redan använts. Skicka en ny länk här nedanför.'
      : 'Inloggningen gick inte igenom. Skicka en ny länk och försök igen.', 'err');
    try { history.replaceState(null, '', window.location.pathname); } catch (e) { /* adressen får vara kvar */ }
  }

  if (!E.client) {
    E.notice(msg, 'Inloggningen fungerar inte just nu. Ring 070-846 91 39 så hjälper vi er.', 'err');
    btn.disabled = true;
    return;
  }

  // Redan inloggad: direkt till Mina sidor.
  E.client.auth.getSession().then(function (res) {
    if (res.data && res.data.session) window.location.replace('portal.html');
  });

  // Egen kontroll av adressen i stället för webbläsarens bubbla, så att felet syns under fältet.
  form.noValidate = true;

  function label(b, text) { b.querySelector('.lbl').textContent = text; }
  function busy(b, on) {
    b.disabled = on;
    b.setAttribute('aria-busy', on ? 'true' : 'false');
  }

  async function sendLink(address) {
    var res;
    try {
      res = await E.client.auth.signInWithOtp({
        email: address,
        // Bara redan upplagda användare kan logga in; okända adresser skapar inget konto.
        options: { shouldCreateUser: false, emailRedirectTo: new URL('portal.html', window.location.href).href }
      });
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
    label(resend, 'Skicka länken igen om\u00a0' + left + '\u00a0s');
    timer = setInterval(function () {
      left -= 1;
      if (left > 0) { label(resend, 'Skicka länken igen om\u00a0' + left + '\u00a0s'); return; }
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

  function setInvalid(on) {
    input.setAttribute('aria-invalid', on ? 'true' : 'false');
    emailErr.hidden = !on;
  }

  input.addEventListener('input', function () {
    if (input.getAttribute('aria-invalid') === 'true' && input.checkValidity()) setInvalid(false);
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    input.value = input.value.trim();
    if (!input.value || !input.checkValidity()) {
      setInvalid(true);
      input.focus();
      return;
    }
    setInvalid(false);
    E.notice(msg, '');
    email = input.value;
    busy(btn, true);
    label(btn, 'Skickar…');
    var result = await sendLink(email);
    busy(btn, false);
    label(btn, 'Skicka inloggningslänk');
    if (result !== 'ok') {
      E.notice(msg, TEXT[result], 'err');
      return;
    }
    showAddress(email);
    E.notice(sentMsg, '');
    stepForm.hidden = true;
    stepSent.hidden = false;
    sentTitle.focus();
    countdown();
  });

  resend.addEventListener('click', async function () {
    busy(resend, true);
    label(resend, 'Skickar…');
    var result = await sendLink(email);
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

  change.addEventListener('click', function () {
    clearInterval(timer);
    E.notice(msg, '');
    stepSent.hidden = true;
    stepForm.hidden = false;
    input.focus();
    input.select();
  });
})();
