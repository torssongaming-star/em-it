// Gemensamt för inloggning, Mina sidor och admin.
window.EMIT = (function () {
  var cfg = window.EMIT_CONFIG || {};
  var configured = typeof cfg.SUPABASE_URL === 'string' && /^https?:\/\//.test(cfg.SUPABASE_URL) &&
    typeof cfg.SUPABASE_ANON_KEY === 'string' && cfg.SUPABASE_ANON_KEY.length > 20;
  var client = null;
  // Adressen som sidan öppnades med, innan inloggningen hinner städa den.
  // En inloggningslänk som gått ut kommer tillbaka med felet här, t.ex. #error_code=otp_expired.
  var arrival = new URLSearchParams(window.location.hash.replace(/^#/, '') + '&' + window.location.search.replace(/^\?/, ''));
  if (configured && window.supabase && window.supabase.createClient) {
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  }

  // Bygger element utan innerHTML, så att text från kunder aldrig tolkas som kod.
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.indexOf('on') === 0 && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function date(v) {
    if (!v) return '';
    var d = new Date(v);
    return isNaN(d) ? '' : d.toLocaleDateString('sv-SE', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function money(v) {
    return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 }).format(Number(v || 0)) + ' kr';
  }
  function notice(target, text, kind) {
    clear(target);
    if (text) target.appendChild(el('p', { class: 'notice' + (kind ? ' ' + kind : ''), role: 'status', text: text }));
  }

  // Tvåstegsverifiering: current är nivån för den här inloggningen, next den som kontot klarar.
  // aal1 = lösenord eller länk, aal2 = även kod från appen. Själva skyddet ligger i databasen.
  async function assurance() {
    try {
      var r = await client.auth.mfa.getAuthenticatorAssuranceLevel();
      if (r.data) return { current: r.data.currentLevel, next: r.data.nextLevel };
    } catch (e) { /* räknas som aal1 */ }
    return { current: 'aal1', next: 'aal1' };
  }
  function needsCode(a) { return a.current !== 'aal2' && a.next === 'aal2'; }

  // Vart man skickas efter kodsteget. Bara fasta mål, så att adressen inte kan peka ut en annan sajt.
  var AFTER = { portal: 'portal.html', admin: 'admin.html', tvasteg: 'tvasteg.html' };
  var PW_MODES = ['valkommen', 'aterstall', 'byt', 'svagt'];
  function afterCode(sedan, mode) {
    if (sedan === 'losenord') return 'nytt-losenord.html?for=' + (PW_MODES.indexOf(mode) !== -1 ? mode : 'byt');
    return AFTER[sedan] || null;
  }
  function codeStep(sedan, mode) {
    window.location.replace('login.html?steg=kod&sedan=' + encodeURIComponent(sedan) + (mode ? '&for=' + encodeURIComponent(mode) : ''));
  }

  // Skickar besökaren till inloggningen om det saknas session, och till kodsteget om kontot har tvåstegsverifiering.
  async function requireSession() {
    if (!client) return null;
    var res = await client.auth.getSession();
    if (!res.data || !res.data.session) {
      // Berätta för inloggningssidan om länken inte fungerade, så att den kan förklara varför.
      var code = arrival.get('error_code') || (arrival.get('error') ? 'okant' : '');
      window.location.replace('login.html' + (code ? '?fel=' + encodeURIComponent(code) : ''));
      return null;
    }
    if (needsCode(await assurance())) {
      codeStep(/admin\.html$/.test(window.location.pathname) ? 'admin' : (/tvasteg\.html$/.test(window.location.pathname) ? 'tvasteg' : 'portal'));
      return null;
    }
    return res.data.session;
  }
  // Har kontot rollen admin? Läser bara den egna raden, vilket är tillåtet även före kodsteget.
  async function hasAdminRole(userId) {
    var r = await client.from('user_roles').select('role').eq('user_id', userId).eq('role', 'admin').maybeSingle();
    return !!(r.data);
  }
  async function loadMe(userId) {
    var p = await client.from('profiles').select('id, email, full_name, company_id, companies(id, name)').eq('id', userId).maybeSingle();
    var r = await client.from('user_roles').select('role').eq('user_id', userId);
    var roles = (r.data || []).map(function (x) { return x.role; });
    return { profile: p.data || null, isAdmin: roles.indexOf('admin') !== -1, error: p.error || r.error || null };
  }
  async function signOut() {
    if (client) await client.auth.signOut();
    window.location.href = 'index.html';
  }

  // Anropar en av serverfunktionerna i Supabase med den inloggades nyckel.
  // Svarar med { ok, status, data } eller, med raw: true, själva svaret.
  async function callFunction(name, opts) {
    opts = opts || {};
    var sess = await client.auth.getSession();
    var token = sess.data && sess.data.session ? sess.data.session.access_token : '';
    var qs = opts.query ? '?' + new URLSearchParams(opts.query).toString() : '';
    var res;
    try {
      res = await fetch(cfg.SUPABASE_URL + '/functions/v1/' + name + qs, {
        method: opts.method || (opts.body ? 'POST' : 'GET'),
        headers: Object.assign({ apikey: cfg.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token },
          opts.body ? { 'Content-Type': 'application/json' } : {}),
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
    } catch (e) {
      return { ok: false, status: 0, data: { error: 'Det gick inte att nå servern.' } };
    }
    if (opts.raw) return res;
    var data = {};
    try { data = await res.json(); } catch (e) { /* tomt svar */ }
    return { ok: res.ok, status: res.status, data: data };
  }

  // Öppnar en PDF som serverfunktionen skickar, i en ny flik.
  async function openPdf(name, query, errorTarget) {
    var win = window.open('', '_blank');
    var res = await callFunction(name, { query: query, raw: true });
    if (!res || !res.ok) {
      if (win) win.close();
      var msg = 'Fakturan gick inte att öppna.';
      try { msg = (await res.json()).error || msg; } catch (e) { /* inget */ }
      notice(errorTarget, msg, 'err');
      return;
    }
    var url = URL.createObjectURL(await res.blob());
    if (win) win.location.href = url; else window.location.assign(url);
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  var LABELS = {
    status: { mottaget: 'Mottaget', pagar: 'Pågår', klart: 'Klart' },
    category: { hemsida: 'Hemsida', it: 'IT' },
    kind: { hemsida: 'Hemsidan', doman: 'Domän', ssl: 'SSL', backup: 'Säkerhetskopia', annat: 'Övrigt' },
    service: { ok: 'Fungerar', varning: 'Behöver ses över', nere: 'Nere' },
    invoice: { sent: 'Obetald', overdue: 'Förfallen', partially_paid: 'Delbetald', paid: 'Betald',
      credited: 'Krediterad', cancelled: 'Makulerad', written_off: 'Avskriven' }
  };
  // Status och färg för en faktura, oavsett om den är inlagd för hand eller kommer från Accounted.
  function invoiceState(inv) {
    if (inv.paid) return { kind: 'betald', text: 'Betald' };
    if (inv.status === 'credited' || inv.status === 'cancelled' || inv.status === 'written_off') return { kind: 'klart', text: LABELS.invoice[inv.status] };
    var today = new Date().toISOString().slice(0, 10);
    if (inv.status === 'overdue' || (inv.due_date && inv.due_date < today)) return { kind: 'nere', text: 'Förfallen' };
    if (inv.status === 'partially_paid') return { kind: 'obetald', text: 'Delbetald' };
    return { kind: 'obetald', text: 'Obetald' };
  }
  function pill(kind, text) { return el('span', { class: 'pill pill-' + kind, text: text }); }

  // ---------- Lösenord
  var MIN_PASSWORD = 12; // Samma gräns ska stå i Supabase: Authentication, Email, Minimum password length.

  // Knappen Visa/Dölj bredvid ett lösenordsfält.
  function passwordToggles(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('.auth-show'), function (b) {
      var input = document.getElementById(b.getAttribute('aria-controls'));
      if (!input) return;
      b.addEventListener('click', function () {
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        b.setAttribute('aria-pressed', show ? 'true' : 'false');
        b.textContent = show ? 'Dölj' : 'Visa';
        input.focus();
      });
    });
  }

  // Kontroll innan ett nytt lösenord skickas. Svarar med en feltext, eller tom text om det går bra.
  // Supabase kontrollerar samma sak på servern, det här är bara för att ge svar direkt.
  function passwordProblem(pw, email) {
    var chars = Array.from(pw || '');
    if (!pw || !pw.trim()) return 'Skriv ett lösenord.';
    if (chars.length < MIN_PASSWORD) return 'Lösenordet behöver vara minst ' + MIN_PASSWORD + ' tecken. Nu är det ' + chars.length + '.';
    if (new TextEncoder().encode(pw).length > 72) return 'Lösenordet får vara högst 72 tecken.';
    if (new Set(chars).size < 4) return 'Lösenordet är för enkelt. Blanda fler olika tecken, eller skriv några ord i rad.';
    var name = (email || '').split('@')[0].toLowerCase();
    if (name.length >= 4 && pw.toLowerCase().indexOf(name) !== -1) return 'Lösenordet får inte innehålla er e-postadress.';
    return '';
  }

  // Felkoder från Supabase vid lösenordsbyte, i klartext.
  function passwordError(err) {
    var code = err && err.code;
    if (code === 'weak_password') return 'Lösenordet är för svagt. Välj minst ' + MIN_PASSWORD + ' tecken, gärna några ord i rad.';
    if (code === 'same_password') return 'Det är samma lösenord som ni har nu. Välj ett annat.';
    if (err && err.status === 429) return 'Ni har försökt många gånger på kort tid. Vänta några minuter och försök igen.';
    if (err && !err.status) return 'Det gick inte att nå servern. Kontrollera uppkopplingen och försök igen.';
    return 'Lösenordet gick inte att spara. Försök igen, eller ring 070-846 91 39 så hjälper vi er.';
  }

  // Datum och tid i klartext: "i dag 14:05", "i går 09:12" eller "3 dec. 14:05".
  function when(v) {
    if (!v) return '';
    var d = new Date(v);
    if (isNaN(d)) return '';
    var now = new Date();
    var diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) -
      new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    var time = d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
    if (diff === 0) return 'i dag ' + time;
    if (diff === 1) return 'i går ' + time;
    var opts = { day: 'numeric', month: 'short' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('sv-SE', opts) + ' ' + time;
  }

  // Vem på EM-IT som skrev, med foto när vi känner igen förnamnet.
  function staffPerson(name) {
    var n = (name || '').trim();
    if (!n || n.indexOf('@') !== -1) return { name: 'EM-IT', img: null };
    var first = n.split(/\s+/)[0];
    var img = /^sebastian$/i.test(first) ? '/images/sebastian-96.webp' : (/^emil$/i.test(first) ? '/images/emil-96.webp' : null);
    return { name: first + ' på EM-IT', img: img };
  }

  // Ett meddelande i en ärendetråd. I admin visas kundens namn eller e-post, på Mina sidor "Ni".
  function messageItem(m, admin) {
    var staff = m.from_staff;
    var who, face = null;
    if (staff) {
      var p = staffPerson(m.author_name);
      who = p.name;
      face = p.img ? el('img', { src: p.img, alt: '', width: '48', height: '48' }) : el('span', { class: 'msg-mark', 'aria-hidden': 'true' });
    } else if (admin) {
      who = m.author_name || 'Kunden';
    } else {
      who = m.author_name || 'Ni';
    }
    return el('li', { class: 'msg ' + (m.internal ? 'msg-internal' : (staff ? 'msg-staff' : 'msg-cust')) }, [
      el('div', { class: 'msg-head' }, [face, el('strong', { text: m.internal ? 'Intern anteckning, ' + who : who }),
        el('span', { class: 'msg-time', text: when(m.created_at) })]),
      el('p', { class: 'msg-body', text: m.body })
    ]);
  }

  // Ett öppet ärende väntar på oss om kunden skrev sist, eller om ingen på EM-IT har svarat än.
  function waitingForUs(ticket, messages) {
    if (ticket.status === 'klart') return false;
    var pub = messages.filter(function (m) { return m.ticket_id === ticket.id && !m.internal; });
    if (!pub.length) return ticket.status === 'mottaget';
    return !pub[pub.length - 1].from_staff;
  }

  return { configured: configured, client: client, el: el, clear: clear, date: date, money: money,
    notice: notice, requireSession: requireSession, loadMe: loadMe, signOut: signOut, LABELS: LABELS, pill: pill,
    callFunction: callFunction, openPdf: openPdf, invoiceState: invoiceState, when: when,
    messageItem: messageItem, waitingForUs: waitingForUs, arrival: arrival,
    assurance: assurance, needsCode: needsCode, afterCode: afterCode, codeStep: codeStep, hasAdminRole: hasAdminRole,
    MIN_PASSWORD: MIN_PASSWORD, passwordToggles: passwordToggles, passwordProblem: passwordProblem, passwordError: passwordError };
})();
