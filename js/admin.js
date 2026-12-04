// Admin: kunder, ärenden, förfrågningar, drift och fakturor på ett ställe.
(async function () {
  var E = window.EMIT, el = E.el, L = E.LABELS;
  var $ = function (id) { return document.getElementById(id); };
  var msg = $('msg');
  if (!E.client) {
    E.notice(msg, 'Sidan är inte kopplad till någon databas.', 'err');
    return;
  }
  var session = await E.requireSession();
  if (!session) return;
  $('logout').addEventListener('click', E.signOut);
  $('who').textContent = session.user.email || '';

  var me = await E.loadMe(session.user.id);
  // Det här är bara för utseendet. Det som faktiskt skyddar datan är reglerna i databasen.
  if (!me.isAdmin) {
    E.notice(msg, 'Den här sidan är bara för EM-IT.', 'err');
    return;
  }
  // Admin kräver tvåstegsverifiering. Databasen släpper inte fram admin utan den, så visa vägen dit.
  if ((await E.assurance()).current !== 'aal2') {
    E.clear(msg);
    msg.appendChild(el('section', { class: 'card gate' }, [
      el('h1', { text: 'Slå på tvåstegsverifiering' }),
      el('p', { text: 'Admin ser alla kunders uppgifter. Därför krävs en kod från en app i telefonen när du loggar in, utöver lösenordet eller länken. Det tar ett par minuter att slå på.' }),
      el('p', {}, [el('a', { class: 'btn', href: 'tvasteg.html', text: 'Slå på tvåstegsverifiering' })])
    ]));
    return;
  }
  $('content').hidden = false;
  var db = E.client;

  // ---------- Data. Allt hämtas på en gång och ritas om efter ändringar; det är få kunder.
  var D = { companies: [], profiles: [], roles: [], services: [], tickets: [], messages: [], agreements: [], events: [], invoices: [], requests: [] };
  var Q = {
    companies: function () { return db.from('companies').select('*').order('name'); },
    profiles: function () { return db.from('profiles').select('*').order('email'); },
    roles: function () { return db.from('user_roles').select('*'); },
    services: function () { return db.from('services').select('*').order('kind'); },
    tickets: function () { return db.from('tickets').select('*').order('created_at', { ascending: false }).limit(1000); },
    messages: function () { return db.from('ticket_messages').select('*').order('created_at').limit(5000); },
    agreements: function () { return db.from('agreements').select('*').order('created_at'); },
    events: function () { return db.from('company_events').select('*').order('happened_on', { ascending: false }).order('created_at', { ascending: false }).limit(2000); },
    invoices: function () { return db.from('invoices').select('*').order('issued_on', { ascending: false }).limit(1000); },
    requests: function () { return db.from('contact_requests').select('*').order('created_at', { ascending: false }).limit(500); }
  };
  var NAMES = { companies: 'Kunderna', profiles: 'Inloggningarna', roles: 'Rollerna', services: 'Driftstatusen', tickets: 'Ärendena',
    messages: 'Svaren', agreements: 'Avtalen', events: 'Arbetsloggen', invoices: 'Fakturorna', requests: 'Förfrågningarna' };
  async function load(names) {
    names = names || Object.keys(Q);
    var res = await Promise.all(names.map(function (n) { return Q[n](); }));
    var errs = [];
    res.forEach(function (r, i) { if (r.error) errs.push(NAMES[names[i]]); else D[names[i]] = r.data || []; });
    if (errs.length) E.notice(msg, errs.join(', ') + ' gick inte att läsa. Ladda om sidan om en stund.', 'err');
  }
  async function reload(names) { await load(names); render(); }

  // ---------- Små hjälpare
  function ok(res, what) {
    if (res.error) {
      E.notice(msg, (what || 'Det gick inte att spara') + ': ' + res.error.message, 'err');
      return false;
    }
    if (msg.querySelector('.notice.err')) E.notice(msg, '');
    return true;
  }
  function done(text) { E.notice(msg, text, 'ok'); }
  function company(id) { return D.companies.filter(function (c) { return c.id === id; })[0] || null; }
  function companyName(id) { var c = company(id); return c ? c.name : 'Okänd kund'; }
  function profile(id) { return D.profiles.filter(function (p) { return p.id === id; })[0] || null; }
  function personName(p) { return p ? (p.full_name || p.email || 'Okänd') : null; }
  function isAdminUser(id) { return D.roles.some(function (r) { return r.user_id === id && r.role === 'admin'; }); }
  function byCompany(list, id) { return list.filter(function (x) { return x.company_id === id; }); }
  function daysUntil(d) {
    var t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((new Date(d + 'T00:00:00') - t) / 86400000);
  }
  function unpaid(inv) { var k = E.invoiceState(inv).kind; return k === 'obetald' || k === 'nere'; }
  function overdue(inv) { return E.invoiceState(inv).kind === 'nere'; }
  function worst(services) {
    if (!services.length) return 'ingen';
    if (services.some(function (s) { return s.status === 'nere'; })) return 'nere';
    if (services.some(function (s) { return s.status === 'varning'; })) return 'varning';
    return 'ok';
  }
  var WORST = { ingen: 'inget upplagt', ok: 'allt fungerar', varning: 'behöver ses över', nere: 'något är nere' };
  function n(count, one, many) { return count === 1 ? one : count + ' ' + many; }
  function waiting() { return D.tickets.filter(function (t) { return E.waitingForUs(t, D.messages); }); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  function select(options, value, onchange, label) {
    var s = el('select', { 'aria-label': label || null });
    options.forEach(function (o) { s.appendChild(el('option', { value: o[0], text: o[1] })); });
    s.value = value === null || value === undefined ? '' : value;
    if (onchange) s.addEventListener('change', function () { onchange(s.value); });
    return s;
  }
  function field(label, input, hint) {
    var id = 'e' + Math.random().toString(36).slice(2, 9);
    input.id = id;
    return el('div', { class: 'f' }, [el('label', { for: id, text: label }), input, hint ? el('span', { class: 'fine', text: hint }) : null]);
  }
  function input(type, value, attrs) {
    var i = el('input', Object.assign({ type: type }, attrs || {}));
    i.value = value === null || value === undefined ? '' : value;
    return i;
  }
  function textarea(value, attrs) {
    var t = el('textarea', Object.assign({ rows: '3' }, attrs || {}));
    t.value = value || '';
    return t;
  }
  function checkbox(checked) { var c = el('input', { type: 'checkbox' }); c.checked = !!checked; return c; }
  function button(text, onclick, cls, label) {
    return el('button', { class: 'btn small ' + (cls || 'ghost'), type: 'button', text: text, 'aria-label': label || null, onclick: onclick });
  }
  // Borttagning kräver två klick i stället för en dialogruta.
  function removeButton(label, fn) {
    var armed = false;
    var b = button('Ta bort', null, 'ghost', 'Ta bort ' + label);
    b.addEventListener('click', function () {
      if (!armed) {
        armed = true;
        b.textContent = 'Säkert?';
        setTimeout(function () { armed = false; b.textContent = 'Ta bort'; }, 4000);
        return;
      }
      fn();
    });
    return b;
  }
  // Byter en rad i en lista mot ett redigeringsformulär. save() returnerar true när det gick bra.
  function editRow(li, fields, save) {
    var wrapper;
    var form = el('form', { class: 'edit' }, fields.concat([
      el('div', { class: 'row-actions' }, [
        el('button', { class: 'btn small', type: 'submit', text: 'Spara' }),
        button('Avbryt', function () { wrapper.remove(); li.hidden = false; })
      ])
    ]));
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var b = form.querySelector('button[type="submit"]');
      b.disabled = true;
      var saved = await save();
      b.disabled = false;
      if (saved) wrapper.remove();
    });
    li.hidden = true;
    wrapper = el('li', {}, [form]);
    li.parentNode.insertBefore(wrapper, li.nextSibling);
    var first = form.querySelector('input, select, textarea');
    if (first) first.focus();
  }
  function emptyItem(list, text) { list.appendChild(el('li', {}, [el('p', { class: 'empty', text: text })])); }
  function card(title, children, extra) {
    return el('section', { class: 'card' }, [el('div', { class: 'head' }, [el('h2', { text: title }), extra || null])].concat(children));
  }
  function tile(href, kind, label, value, detail) {
    return el('a', { class: 'tile', href: href }, [
      el('span', { class: 'tile-k', text: label }),
      el('strong', { class: 'tile-v' }, [el('span', { class: 'dot dot-' + kind, 'aria-hidden': 'true' }), value]),
      el('span', { class: 'tile-d', text: detail })
    ]);
  }
  function fillCompanySelect(sel) {
    var keep = sel.value;
    E.clear(sel);
    sel.appendChild(el('option', { value: '', text: 'Välj kund' }));
    D.companies.forEach(function (c) { sel.appendChild(el('option', { value: c.id, text: c.name })); });
    sel.value = keep;
  }
  function contactLink(text) {
    if (!text) return null;
    if (text.indexOf('@') !== -1) return el('a', { href: 'mailto:' + text, text: text });
    var digits = text.replace(/[^\d+]/g, '');
    return digits.length >= 6 ? el('a', { href: 'tel:' + digits, text: text }) : el('span', { text: text });
  }

  // ---------- Navigering: #oversikt, #kunder, #kund/<id>, #arenden, #arenden/<ärende>, #forfragningar, #drift, #fakturor
  var PANELS = ['oversikt', 'kunder', 'kund', 'nykund', 'arenden', 'forfragningar', 'drift', 'fakturor', 'konto'];
  var current = { tab: 'oversikt', id: null };
  var routed = false;
  var openTickets = {};
  function route() {
    var parts = decodeURIComponent(window.location.hash.replace(/^#/, '')).split('/');
    var tab = PANELS.indexOf(parts[0]) !== -1 ? parts[0] : 'oversikt';
    if (tab === 'kund' && !parts[1]) tab = 'kunder';
    if (tab !== current.tab || (parts[1] || null) !== current.id) editingCompany = false;
    current = { tab: tab, id: parts[1] || null };
    if (tab === 'arenden' && current.id) { openTickets[current.id] = true; ticketFilter = 'all'; }
    if (tab === 'nykund' && (!W || W.result || (current.id || '') !== W.startedFrom)) newWizard(current.id);
    document.querySelectorAll('[data-panel]').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== tab; });
    var navTab = tab === 'kund' || tab === 'nykund' ? 'kunder' : tab;
    document.querySelectorAll('nav.tabs a, .adm-who').forEach(function (a) {
      if (a.getAttribute('data-tab') === navTab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    showActiveTab();
    render();
    if (routed) {
      var h = document.querySelector('[data-panel="' + tab + '"] h1');
      if (h) h.focus();
      window.scrollTo(0, 0);
    }
    routed = true;
  }
  window.addEventListener('hashchange', route);

  function render() {
    renderCounts();
    ['s-company', 'i-company'].forEach(function (id) { fillCompanySelect($(id)); });
    if (current.tab === 'oversikt') renderOverview();
    else if (current.tab === 'kunder') renderCustomers();
    else if (current.tab === 'kund') renderCustomer(current.id);
    else if (current.tab === 'arenden') renderAllTickets();
    else if (current.tab === 'forfragningar') renderRequests();
    else if (current.tab === 'drift') renderServices();
    else if (current.tab === 'fakturor') renderInvoices();
    else if (current.tab === 'konto') renderMe();
    else if (current.tab === 'nykund') renderWizard();
    renderSide();
  }

  // Sidomenyn: ditt namn och initial längst ner.
  function renderSide() {
    var p = profile(session.user.id);
    var name = p && p.full_name ? p.full_name.trim() : '';
    $('me-name').textContent = name || 'Ditt konto';
    $('me-initial').textContent = (name || session.user.email || '?').trim().charAt(0).toUpperCase();
  }

  // På mobil är menyn en rad som går att svepa i sidled. Se till att den aktiva fliken syns.
  function showActiveTab() {
    var nav = document.querySelector('nav.adm-nav'), a = nav && nav.querySelector('a[aria-current="page"]');
    if (!a || nav.scrollWidth <= nav.clientWidth) return;
    var nr = nav.getBoundingClientRect(), ar = a.getBoundingClientRect();
    var left = ar.left - nr.left + nav.scrollLeft, right = ar.right - nr.left + nav.scrollLeft;
    if (left < nav.scrollLeft + 16) nav.scrollLeft = Math.max(0, left - 16);
    else if (right > nav.scrollLeft + nav.clientWidth - 36) nav.scrollLeft = right - nav.clientWidth + 36;
    navEdge();
  }
  // Tona ut kanten åt det håll där det finns fler flikar att svepa fram.
  function navEdge() {
    var nav = document.querySelector('nav.adm-nav');
    if (!nav) return;
    nav.classList.toggle('at-start', nav.scrollLeft <= 2);
    nav.classList.toggle('at-end', nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 2);
  }
  (function () {
    var nav = document.querySelector('nav.adm-nav');
    if (!nav) return;
    nav.addEventListener('scroll', navEdge, { passive: true });
    window.addEventListener('resize', navEdge);
  })();

  function renderCounts() {
    var w = waiting().length;
    var r = D.requests.filter(function (x) { return x.status === 'ny'; }).length;
    // Siffran syns, men skärmläsare får hela meningen i stället för bara en siffra.
    $('c-arenden').textContent = w ? String(w) : '';
    $('c-forfragningar').textContent = r ? String(r) : '';
    $('c-arenden-sr').textContent = w ? ', ' + w + ' väntar på svar' : '';
    $('c-forfragningar-sr').textContent = r ? ', ' + r + ' nya' : '';
    showActiveTab();
  }

  // ---------- Översikt: det som väntar på dig, och hur affären går
  function greeting() {
    var h = new Date().getHours();
    return h < 5 ? 'God natt' : h < 10 ? 'God morgon' : h < 18 ? 'Hej' : 'God kväll';
  }
  function sum(list, fn) { return list.reduce(function (a, x) { return a + (Number(fn(x)) || 0); }, 0); }
  function left(inv) {
    return inv.remaining !== null && inv.remaining !== undefined ? inv.remaining
      : (inv.total_inc_vat !== null && inv.total_inc_vat !== undefined ? inv.total_inc_vat : inv.amount_ex_vat);
  }
  function figure(href, label, value, detail, kind) {
    return el('a', { class: 'fig' + (kind && kind !== 'ok' ? ' fig-' + kind : ''), href: href }, [
      el('span', { class: 'fig-k', text: label }),
      el('strong', { class: 'fig-v', text: value }),
      el('span', { class: 'fig-d' }, [kind && kind !== 'ok' ? el('span', { class: 'dot dot-' + kind, 'aria-hidden': 'true' }) : null, detail])
    ]);
  }

  function renderOverview() {
    var newReq = D.requests.filter(function (r) { return r.status === 'ny'; });
    var wait = waiting();
    var problems = D.services.filter(function (s) { return s.status !== 'ok'; });
    // Domäner som snart går ut och som inte redan står med som ett driftproblem.
    var expiring = D.services.filter(function (s) { return s.kind === 'doman' && s.status === 'ok' && s.renews_on && daysUntil(s.renews_on) <= 45; });
    var od = D.invoices.filter(overdue);
    var up = D.invoices.filter(unpaid);
    var upSum = sum(up, left);

    // Att göra, viktigast först.
    var todo = [];
    newReq.forEach(function (r) {
      todo.push({ kind: 'Förfrågan', level: 'varning', title: r.name + (r.company ? ', ' + r.company : ''),
        meta: [r.topic, E.when(r.created_at)].filter(Boolean).join(', '), href: '#forfragningar', action: 'Öppna' });
    });
    wait.forEach(function (t) {
      var pub = D.messages.filter(function (m) { return m.ticket_id === t.id && !m.internal; });
      var since = pub.length ? pub[pub.length - 1].created_at : t.created_at;
      todo.push({ kind: 'Ärende', level: 'varning', title: companyName(t.company_id) + ': ' + t.title,
        meta: 'Väntar sedan ' + E.when(since), href: '#arenden/' + t.id, action: 'Svara' });
    });
    problems.forEach(function (s) {
      todo.push({ kind: 'Drift', level: s.status, title: companyName(s.company_id) + ': ' + (L.kind[s.kind] || s.kind) + ' ' + s.label,
        meta: s.check_message || (L.service[s.status] || s.status), href: '#kund/' + s.company_id, action: 'Kundkort' });
    });
    od.forEach(function (inv) {
      todo.push({ kind: 'Faktura', level: 'nere', title: companyName(inv.company_id) + ': faktura ' + inv.number + ' har förfallit',
        meta: (inv.due_date ? 'Förföll ' + E.date(inv.due_date) + ', ' : '') + E.money(left(inv)) + ' kvar', href: '#fakturor', action: 'Fakturor' });
    });
    expiring.forEach(function (s) {
      var d = daysUntil(s.renews_on);
      todo.push({ kind: 'Domän', level: d < 14 ? 'varning' : 'info', title: companyName(s.company_id) + ': ' + s.label + (d < 0 ? ' har gått ut' : ' går ut om ' + d + ' dagar'),
        meta: 'Gäller till ' + E.date(s.renews_on), href: '#kund/' + s.company_id, action: 'Kundkort' });
    });
    D.companies.forEach(function (c) {
      if (!byCompany(D.profiles, c.id).length) todo.push({ kind: 'Inbjudan', level: 'info', title: c.name + ' har ingen inloggning än',
        meta: 'Bjud in någon så att de ser sin status och kan skicka ärenden', href: '#kund/' + c.id, action: 'Bjud in' });
    });
    var rank = { nere: 0, varning: 1, info: 2 };
    todo.sort(function (a, b) { return rank[a.level] - rank[b.level]; });

    // Hälsningen överst.
    var p = profile(session.user.id);
    var first = p && p.full_name ? p.full_name.trim().split(/\s+/)[0] : '';
    $('hello').textContent = greeting() + (first ? ', ' + first : '');
    var urgent = todo.filter(function (x) { return x.level !== 'info'; }).length;
    var dayText = new Date().toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' });
    $('hello-sub').textContent = dayText.charAt(0).toUpperCase() + dayText.slice(1) + '. ' +
      (urgent ? (urgent === 1 ? 'En sak behöver dig i dag.' : urgent + ' saker behöver dig i dag.') : 'Inget brådskande väntar på dig.');

    // Nyckeltal i en remsa.
    var g = $('glance');
    E.clear(g);
    g.appendChild(figure('#forfragningar', 'Nya förfrågningar', String(newReq.length),
      newReq.length ? 'Ring eller mejla tillbaka' : 'Inga nya just nu', newReq.length ? 'varning' : 'ok'));
    g.appendChild(figure('#arenden', 'Väntar på svar', String(wait.length),
      wait.length ? 'Kunder som väntar på er' : 'Alla har fått svar', wait.length ? 'varning' : 'ok'));
    g.appendChild(figure('#drift', 'Drift', problems.length ? String(problems.length) : 'OK',
      problems.length ? (problems.length === 1 ? 'tjänst att se över' : 'tjänster att se över') : n(D.services.length, '1 tjänst kontrolleras', 'tjänster kontrolleras'),
      problems.some(function (s) { return s.status === 'nere'; }) ? 'nere' : (problems.length ? 'varning' : 'ok')));
    g.appendChild(figure('#fakturor', 'Obetalt', up.length ? E.money(upSum) : '0 kr',
      od.length ? n(od.length, '1 faktura har förfallit', 'fakturor har förfallit') : (up.length ? n(up.length, '1 faktura', 'fakturor') + ', inget förfallet' : 'Allt är betalt'),
      od.length ? 'nere' : 'ok'));

    // Att göra.
    var list = $('todo');
    E.clear(list);
    todo.forEach(function (x) {
      list.appendChild(el('li', { class: 'todo-' + x.level }, [
        el('div', {}, [
          el('span', { class: 'k', text: x.kind }),
          el('span', { class: 't', text: x.title }),
          x.meta ? el('span', { class: 'm', text: x.meta }) : null
        ]),
        el('a', { class: 'btn small ghost', href: x.href, text: x.action })
      ]));
    });
    $('todo-count').textContent = todo.length ? String(todo.length) : '';
    if (!todo.length) emptyItem(list, 'Inget väntar på dig just nu.');

    renderBusiness();
    renderOps();
  }

  // Affären: vad avtalen drar in och vad som fakturerats i år.
  function renderBusiness() {
    var box = $('biz');
    E.clear(box);
    var monthly = sum(D.agreements, function (a) { return a.monthly_price; });
    var withAgreement = {};
    D.agreements.forEach(function (a) { if (a.monthly_price) withAgreement[a.company_id] = true; });
    var year = String(new Date().getFullYear());
    var billed = sum(D.invoices.filter(function (i) { return String(i.issued_on || '').slice(0, 4) === year; }), function (i) { return i.amount_ex_vat; });
    var logins = D.companies.filter(function (c) { return byCompany(D.profiles, c.id).length; }).length;
    box.appendChild(el('h2', { text: 'Affären' }));
    box.appendChild(el('dl', { class: 'biz' }, [
      el('div', {}, [el('dt', { text: 'Avtal per månad' }), el('dd', {}, [el('strong', { text: E.money(monthly) }),
        el('span', { text: n(Object.keys(withAgreement).length, '1 kund med avtal', 'kunder med avtal') + ', exkl. moms' })])]),
      el('div', {}, [el('dt', { text: 'Fakturerat ' + year }), el('dd', {}, [el('strong', { text: E.money(billed) }),
        el('span', { text: 'exkl. moms' })])]),
      el('div', {}, [el('dt', { text: 'Kunder' }), el('dd', {}, [el('strong', { text: String(D.companies.length) }),
        el('span', { text: logins + ' av ' + D.companies.length + ' har inloggning' })])])
    ]));
  }

  // Drift just nu: kundernas sajter, problem först.
  function renderOps() {
    var box = $('ops');
    E.clear(box);
    var order = { nere: 0, varning: 1, ok: 2 };
    var sites = D.services.filter(function (s) { return s.kind === 'hemsida'; })
      .sort(function (a, b) { return (order[a.status] - order[b.status]) || companyName(a.company_id).localeCompare(companyName(b.company_id), 'sv'); });
    var last = D.services.reduce(function (m, s) { return s.checked_at && (!m || s.checked_at > m) ? s.checked_at : m; }, null);
    box.appendChild(el('div', { class: 'head' }, [el('h2', { text: 'Kundernas sajter' }), el('a', { class: 'more', href: '#drift', text: 'Drift' })]));
    var ul = el('ul', { class: 'sites' });
    sites.slice(0, 8).forEach(function (s) {
      ul.appendChild(el('li', {}, [
        el('span', { class: 'dot dot-' + s.status, 'aria-hidden': 'true' }),
        el('a', { href: '#kund/' + s.company_id }, [el('strong', { text: s.label }), el('span', { text: companyName(s.company_id) })]),
        el('span', { class: 'st', text: s.check_message || (L.service[s.status] || s.status) })
      ]));
    });
    if (!sites.length) ul.appendChild(el('li', {}, [el('p', { class: 'empty', text: 'Inga sajter läggs till än. Lägg till dem under Drift.' })]));
    box.appendChild(ul);
    if (last) box.appendChild(el('p', { class: 'fine', text: 'Kontrolleras varje timme. Senast ' + E.when(last) + '.' }));
  }

  // Namnet som kunderna ser när du svarar ("Emil på EM-IT", med foto).
  function renderMe() {
    var box = $('mecard');
    E.clear(box);
    var p = profile(session.user.id);
    var name = p && p.full_name ? p.full_name.trim() : '';
    var nm = input('text', name, { maxlength: '200', autocomplete: 'name' });
    var f = el('form', { class: 'inline' }, [field('Ditt namn', nm), el('button', { class: 'btn small', type: 'submit', text: 'Spara' })]);
    f.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!ok(await db.from('profiles').update({ full_name: nm.value.trim() || null }).eq('id', session.user.id))) return;
      done('Sparat. Dina svar visas nu med ' + (nm.value.trim() ? 'ditt förnamn.' : 'bara EM-IT.'));
      reload(['profiles']);
    });
    box.appendChild(el('h2', { text: 'Så ser kunderna dig' }));
    box.appendChild(el('p', { class: 'lead', text: name
      ? 'När du svarar på ett ärende står det "' + name.split(/\s+/)[0] + ' på EM-IT".'
      : 'Inget namn är ifyllt, så dina svar visas som "EM-IT". Fyll i ditt namn så ser kunderna vem som svarar, med foto.' }));
    box.appendChild(f);
  }

  // ---------- Kunder
  function renderCustomers() {
    var q = ($('q').value || '').trim().toLowerCase();
    var list = $('customers');
    E.clear(list);
    if (!D.companies.length) emptyItem(list, 'Inga kunder än. Lägg till den första med knappen ovan.');
    D.companies.filter(function (c) {
      return !q || [c.name, c.contact_name, c.org_number, c.email, c.phone].join(' ').toLowerCase().indexOf(q) !== -1;
    }).forEach(function (c) {
      var tickets = byCompany(D.tickets, c.id);
      var open = tickets.filter(function (t) { return t.status !== 'klart'; }).length;
      var waits = tickets.filter(function (t) { return E.waitingForUs(t, D.messages); }).length;
      var unp = byCompany(D.invoices, c.id).filter(unpaid).length;
      var users = byCompany(D.profiles, c.id).length;
      var agr = byCompany(D.agreements, c.id);
      var w = worst(byCompany(D.services, c.id));
      list.appendChild(el('li', { class: 'cust' }, [
        el('div', {}, [
          el('a', { class: 'cust-name', href: '#kund/' + c.id, text: c.name }),
          el('div', { class: 'cust-meta' }, [
            el('span', {}, [el('span', { class: 'dot dot-' + w, 'aria-hidden': 'true' }), 'Drift: ' + WORST[w]]),
            el('span', { text: open ? n(open, '1 öppet ärende', 'öppna ärenden') + (waits ? ', ' + waits + ' väntar på svar' : '') : 'Inga öppna ärenden' }),
            el('span', { text: unp ? n(unp, '1 obetald faktura', 'obetalda fakturor') : 'Inget obetalt' }),
            el('span', { text: users ? (users === 1 ? '1 inloggning' : users + ' inloggningar') : 'Ingen inloggning' }),
            el('span', { text: agr.length ? agr.map(function (a) { return a.name; }).join(', ') : 'Inget avtal inlagt' })
          ])
        ]),
        el('a', { class: 'btn small ghost', href: '#kund/' + c.id, text: 'Öppna kundkort', 'aria-label': 'Öppna kundkort för ' + c.name })
      ]));
    });
    if (D.companies.length && !list.children.length) emptyItem(list, 'Ingen kund matchar sökningen.');

    var loose = $('loose');
    E.clear(loose);
    var opts = [['', 'Välj kund']].concat(D.companies.map(function (c) { return [c.id, c.name]; }));
    D.profiles.filter(function (p) { return !p.company_id && !isAdminUser(p.id); }).forEach(function (p) {
      loose.appendChild(el('li', {}, [
        el('div', { class: 'main' }, [el('span', { class: 't', text: personName(p) }), el('span', { class: 'm', text: p.email || '' })]),
        el('div', { class: 'act' }, [select(opts, '', async function (v) {
          if (v && ok(await db.from('profiles').update({ company_id: v }).eq('id', p.id))) { done(personName(p) + ' är kopplad till ' + companyName(v) + '.'); reload(['profiles']); }
        }, 'Koppla ' + personName(p) + ' till en kund')])
      ]));
    });
    if (!loose.children.length) emptyItem(loose, 'Alla inloggningar är kopplade till en kund.');
  }
  $('q').addEventListener('input', renderCustomers);

  // ---------- Ny kund, steg för steg. Hämtar det som går från hemsidan, förfrågan och Accounted.
  var WZ_STEPS = ['Start', 'Uppgifter', 'Drift', 'Avtal', 'Inloggning', 'Granska'];
  var FREE_MAIL = /@(gmail|hotmail|outlook|live|yahoo|icloud|me|msn|telia|bredband|spray|comhem|tele2|bahnhof|protonmail|proton|gmx)\./i;
  var W = null;
  function newWizard(reqId) {
    W = { step: 0, startedFrom: reqId || '', source: reqId ? 'forfragan' : 'ny', requestId: reqId || '', accId: '', site: '',
      lookup: null, lookupError: '', busy: false, error: '', result: null,
      c: { name: '', org_number: '', contact_name: '', phone: '', email: '', address: '', website: '' }, from: {}, acc: '',
      svc: { hemsida: true, doman: true, ssl: true, backup: false, backupLabel: '' },
      agr: { tpl: '', price: '', starts_on: today() }, invite: { on: false, email: '', name: '', touched: false } };
    if (reqId) {
      var r = openRequests().filter(function (x) { return x.id === reqId; })[0];
      if (r) W.site = siteFromText(r.contact) || siteFromText(r.message) || '';
      else { W.source = 'ny'; W.requestId = ''; }
    }
  }
  function openRequests() { return D.requests.filter(function (r) { return r.status !== 'kund' && r.status !== 'avslutad'; }); }
  // Hemsida ur en e-postadress på företagets domän, eller en adress som står i texten.
  function siteFromText(t) {
    t = String(t || '');
    var m = t.match(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
    if (m && !FREE_MAIL.test(m[0])) return m[1].toLowerCase();
    var d = t.match(/\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:se|nu|com|net|org|eu|io|info|biz))\b/i);
    return d && !FREE_MAIL.test('@' + d[1]) ? d[1].toLowerCase() : '';
  }
  function hostOf(t) {
    var s = String(t || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[\/?#\s]/)[0].replace(/:\d+$/, '');
    return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(s) ? s : '';
  }
  function bareDomain(h) { var p = h.replace(/^www\./, '').split('.'); return p.length > 2 ? p.slice(-2).join('.') : p.join('.'); }
  function normName(t) { return String(t || '').toLowerCase().replace(/\b(ab|hb|kb|aktiebolag|handelsbolag)\b/g, '').replace(/[^a-z0-9åäöé]/g, ''); }
  function personalNumber(t) {
    var d = String(t || '').replace(/\D/g, ''); if (d.length === 12) d = d.slice(2);
    return d.length === 10 && Number(d[2]) < 2;
  }
  function setField(k, v, from) {
    if (!v || W.c[k]) return;
    W.c[k] = String(v).slice(0, 200);
    W.from[k] = from;
  }

  // Steg 1 -> 2: samla det som går att hämta.
  async function wizardCollect() {
    W.c = { name: '', org_number: '', contact_name: '', phone: '', email: '', address: '', website: '' };
    W.from = {}; W.lookup = null; W.lookupError = ''; W.acc = '';
    var req = W.source === 'forfragan' ? openRequests().filter(function (x) { return x.id === W.requestId; })[0] : null;
    var acc = W.source === 'accounted' ? (accCustomers || []).filter(function (x) { return x.id === W.accId; })[0] : null;
    if (acc) {
      W.acc = acc.id;
      ['name', 'org_number', 'contact_name', 'phone', 'email', 'address', 'website'].forEach(function (k) { setField(k, acc[k], 'Accounted'); });
    }
    if (req) {
      var mail = (req.contact || '').indexOf('@') !== -1;
      setField('name', req.company || req.name, 'förfrågan');
      setField('contact_name', req.name, 'förfrågan');
      setField(mail ? 'email' : 'phone', req.contact, 'förfrågan');
    }
    var host = hostOf(W.site);
    if (host) {
      var res = await E.callFunction('lookup-site', { body: { site: host } });
      if (!res.ok) W.lookupError = res.data.error || 'Hemsidan gick inte att läsa just nu.';
      else {
        W.lookup = res.data;
        if (!res.data.reachable) W.lookupError = host + ' svarade inte, så inget kunde hämtas därifrån.';
        var f = res.data.found || {};
        ['name', 'org_number', 'contact_name', 'phone', 'email', 'address'].forEach(function (k) { setField(k, f[k], 'hemsidan'); });
        host = res.data.host || host;
      }
      setField('website', host, 'du skrev');
    }
    if (W.c.org_number && personalNumber(W.c.org_number)) { W.c.org_number = ''; delete W.from.org_number; }
    // Koppla till Accounted om namnet eller org.nr redan finns där.
    if (!W.acc && accCustomers && accCustomers.length) {
      var hit = accCustomers.filter(function (a) {
        return (W.c.org_number && a.org_number === W.c.org_number) || (normName(a.name) && normName(a.name) === normName(W.c.name));
      })[0];
      if (hit) { W.acc = hit.id; W.from.acc = 'hittad'; }
    }
    // Avtal: förslag utifrån förfrågan, annars utifrån om kunden har en hemsida.
    var topic = req ? (req.topic || '') + ' ' + (req.message || '') : '';
    W.agr.tpl = /hosting|drift/i.test(topic) ? 'Hosting och drift' : /it|nätverk|dator|server|wifi/i.test(topic) && !/hemsida/i.test(topic) ? 'Serviceavtal IT'
      : /hemsida|sajt|webb/i.test(topic) ? 'Hemsida som tjänst' : '';
    var t = TEMPLATES.filter(function (x) { return x.name === W.agr.tpl; })[0];
    W.agr.price = t ? String(t.price) : '';
    W.svc = { hemsida: !!W.c.website, doman: !!W.c.website, ssl: !!W.c.website, backup: false, backupLabel: '' };
    W.invite = { on: !!W.c.email, email: W.c.email, name: W.c.contact_name, touched: false };
  }

  function wzDuplicates() {
    var n = normName(W.c.name), org = W.c.org_number, dom = W.c.website ? bareDomain(hostOf(W.c.website)) : '';
    return D.companies.filter(function (c) {
      return (n && normName(c.name) === n) || (org && c.org_number === org) || (dom && c.website && bareDomain(hostOf(c.website)) === dom);
    });
  }

  function wzField(label, key, attrs, hint) {
    var i = input((attrs && attrs.type) || 'text', W.c[key], Object.assign({ maxlength: '200' }, attrs || {}));
    i.addEventListener('input', function () { W.c[key] = i.value; delete W.from[key]; tag.hidden = true; });
    var f = field(label, i, hint);
    var tag = el('span', { class: 'wz-from', text: W.from[key] ? 'från ' + W.from[key] : '' });
    tag.hidden = !W.from[key] || W.from[key] === 'du skrev';
    f.querySelector('label').appendChild(tag);
    return f;
  }
  function wzCheck(label, checked, onchange, hint) {
    var c = checkbox(checked);
    c.addEventListener('change', function () { onchange(c.checked); });
    var id = 'w' + Math.random().toString(36).slice(2, 9);
    c.id = id;
    return el('div', { class: 'wz-check' }, [c, el('label', { for: id }, [el('span', { class: 't', text: label }), hint ? el('span', { class: 'm', text: hint }) : null])]);
  }
  function wzRadio(name, value, checked, label, hint, onchange) {
    var id = 'w' + Math.random().toString(36).slice(2, 9);
    var r = el('input', { type: 'radio', name: name, id: id, value: value });
    r.checked = checked;
    r.addEventListener('change', function () { if (r.checked) onchange(value); });
    return el('div', { class: 'wz-check' }, [r, el('label', { for: id }, [el('span', { class: 't', text: label }), hint ? el('span', { class: 'm', text: hint }) : null])]);
  }

  function renderWizard() {
    var box = $('nykund');
    E.clear(box);
    if (!W) newWizard('');
    box.appendChild(el('div', { class: 'head' }, [el('h1', { tabindex: '-1', text: 'Lägg till en kund' }),
      el('a', { class: 'back', href: '#kunder', text: W && W.result ? 'Till alla kunder' : 'Avbryt' })]));
    if (W.result) return renderWizardResult(box);
    var steps = el('ol', { class: 'wz-steps', 'aria-label': 'Steg' });
    WZ_STEPS.forEach(function (name, i) {
      var li = el('li', { class: i < W.step ? 'done' : i === W.step ? 'now' : '' });
      if (i < W.step) li.appendChild(el('button', { type: 'button', text: name, onclick: function () { W.step = i; renderWizard(); focusStep(); } }));
      else li.appendChild(el('span', { text: name }));
      if (i === W.step) li.setAttribute('aria-current', 'step');
      steps.appendChild(li);
    });
    box.appendChild(steps);
    var body = el('section', { class: 'card wz-card' });
    var form = el('form', { class: 'wz-form', novalidate: true });
    var parts = [wzStart, wzDetails, wzOps, wzAgreement, wzLogin, wzReview][W.step]();
    parts.forEach(function (p) { if (p) form.appendChild(p); });
    if (W.error) form.appendChild(el('p', { class: 'notice err', role: 'alert', text: W.error }));
    var nextText = W.step === 0 ? (hostOf(W.site) ? 'Hämta uppgifter' : 'Nästa') : W.step === 5 ? 'Skapa kunden' : 'Nästa';
    var next = el('button', { class: 'btn' + (W.step === 5 ? ' terra' : ''), type: 'submit', text: W.busy ? W.busyText : nextText });
    next.disabled = W.busy;
    if (W.busy) next.setAttribute('aria-busy', 'true');
    form.appendChild(el('div', { class: 'wz-nav' }, [
      W.step > 0 ? button('Tillbaka', function () { W.error = ''; W.step--; renderWizard(); focusStep(); }) : null, next
    ]));
    form.addEventListener('submit', function (e) { e.preventDefault(); wizardNext(); });
    body.appendChild(form);
    box.appendChild(body);
  }
  function focusStep() { var h = document.querySelector('#nykund .wz-card h2'); if (h) h.focus(); }

  async function wizardNext() {
    if (W.busy) return;
    W.error = '';
    if (W.step === 0) {
      if (W.source === 'forfragan' && !W.requestId) { W.error = 'Välj vilken förfrågan kunden kommer från.'; return renderWizard(); }
      if (W.source === 'accounted' && !W.accId) { W.error = 'Välj kunden i Accounted.'; return renderWizard(); }
      if (W.site && !hostOf(W.site)) { W.error = 'Skriv hemsidan som en adress, till exempel exempel.se.'; return renderWizard(); }
      W.busy = true; W.busyText = hostOf(W.site) ? 'Hämtar från ' + hostOf(W.site) + ' …' : 'Hämtar …';
      renderWizard();
      try { await wizardCollect(); } finally { W.busy = false; }
    } else if (W.step === 1) {
      if (!W.c.name.trim()) { W.error = 'Kunden behöver ett namn.'; return renderWizard(); }
      if (W.c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(W.c.email.trim())) { W.error = 'E-postadressen ser inte rätt ut.'; return renderWizard(); }
      if (W.c.website && !hostOf(W.c.website)) { W.error = 'Skriv hemsidan som en adress, till exempel exempel.se.'; return renderWizard(); }
      if (!W.invite.touched) { W.invite.email = W.c.email.trim(); W.invite.name = W.c.contact_name.trim(); W.invite.on = !!W.invite.email; }
      var hadSite = W.svc.hemsida || W.svc.doman || W.svc.ssl;
      if (W.c.website && !hadSite && !W.svcTouched) { W.svc.hemsida = W.svc.doman = W.svc.ssl = true; }
    } else if (W.step === 3) {
      if (W.agr.tpl && W.agr.price !== '' && !(Number(W.agr.price.replace(',', '.')) >= 0)) { W.error = 'Priset ska vara ett tal, till exempel 795.'; return renderWizard(); }
    } else if (W.step === 4) {
      if (W.invite.on && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(W.invite.email.trim())) { W.error = 'Skriv e-postadressen som inbjudan ska gå till.'; return renderWizard(); }
    } else if (W.step === 5) {
      return wizardCreate();
    }
    W.step++;
    renderWizard();
    focusStep();
  }

  function wzStart() {
    var reqs = openRequests();
    var accs = accCustomers || [];
    var reqSel = select([['', 'Välj förfrågan']].concat(reqs.map(function (r) { return [r.id, r.name + (r.company ? ', ' + r.company : '') + (r.topic ? ' (' + r.topic + ')' : '')]; })), W.requestId, function (v) {
      W.requestId = v;
      var r = reqs.filter(function (x) { return x.id === v; })[0];
      if (r && !W.site) { W.site = siteFromText(r.contact) || siteFromText(r.message); renderWizard(); }
    }, 'Förfrågan');
    var accSel = select([['', 'Välj kund i Accounted']].concat(accs.map(function (a) { return [a.id, a.name]; })), W.accId, function (v) {
      W.accId = v;
      var a = accs.filter(function (x) { return x.id === v; })[0];
      if (a && !W.site) { W.site = hostOf(a.website) || siteFromText(a.email); renderWizard(); }
    }, 'Kund i Accounted');
    var site = input('text', W.site, { maxlength: '200', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: 'exempel.se' });
    site.addEventListener('input', function () {
      W.site = site.value;
      var b = document.querySelector('#nykund .wz-nav .btn:not(.ghost)');
      if (b) b.textContent = hostOf(site.value) ? 'Hämta uppgifter' : 'Nästa';
    });
    function pick(v) { W.source = v; renderWizard(); }
    return [
      el('h2', { tabindex: '-1', text: 'Var kommer kunden ifrån?' }),
      el('fieldset', { class: 'wz-group' }, [
        el('legend', { class: 'sr-only', text: 'Var kommer kunden ifrån?' }),
        wzRadio('wz-src', 'ny', W.source === 'ny', 'En helt ny kund', null, pick),
        reqs.length ? wzRadio('wz-src', 'forfragan', W.source === 'forfragan', 'Från en förfrågan', n(reqs.length, '1 förfrågan är inte hanterad', 'förfrågningar är inte hanterade'), pick) : null,
        W.source === 'forfragan' ? el('div', { class: 'wz-sub' }, [field('Förfrågan', reqSel)]) : null,
        accs.length ? wzRadio('wz-src', 'accounted', W.source === 'accounted', 'Kunden finns redan i Accounted', 'Namn, org.nr och kontaktuppgifter hämtas därifrån', pick) : null,
        W.source === 'accounted' ? el('div', { class: 'wz-sub' }, [field('Kund i Accounted', accSel)]) : null
      ]),
      field('Kundens hemsida (valfritt)', site, 'Vi läser av sidan och fyller i namn, telefon, e-post, adress och org.nr som står där. Hemsida, domän och SSL läggs sedan upp i drift och kontrolleras direkt.')
    ];
  }

  function wzDetails() {
    var out = [el('h2', { tabindex: '-1', text: 'Stämmer uppgifterna?' })];
    var fetched = Object.keys(W.from).filter(function (k) { return k !== 'acc' && W.from[k] !== 'du skrev'; }).length;
    out.push(el('p', { class: 'lead', text: fetched ? 'Det som är hämtat är markerat. Ändra det som inte stämmer.' : 'Fyll i det du vet. Allt utom namnet går att lägga till senare.' }));
    if (W.lookupError) out.push(el('p', { class: 'notice', text: W.lookupError + ' Fyll i uppgifterna själv.' }));
    else if (W.lookup && W.lookup.reachable && !Object.keys(W.lookup.found || {}).filter(function (k) { return W.lookup.found[k]; }).length)
      out.push(el('p', { class: 'notice', text: 'Hemsidan gick att nå, men inga kontaktuppgifter stod där.' }));
    var dups = wzDuplicates();
    if (dups.length) out.push(el('p', { class: 'notice err' }, ['Det finns redan en kund som liknar den här: ',
      el('a', { href: '#kund/' + dups[0].id, text: dups[0].name }), '. Kontrollera att det inte är samma innan du går vidare.']));
    out.push(el('div', { class: 'wz-grid' }, [
      wzField('Företagsnamn', 'name', { required: true, autocomplete: 'off' }),
      wzField('Org.nr (valfritt)', 'org_number', { maxlength: '20', inputmode: 'numeric', autocomplete: 'off' },
        W.lookup && W.lookup.personal_number_skipped ? 'Sidan visar ett personnummer (enskild firma), så det hämtades inte. Fyll bara i det om ni behöver det.'
          : 'För enskild firma är org.nr ägarens personnummer. Fyll bara i det om ni behöver det.'),
      wzField('Kontaktperson', 'contact_name', { autocomplete: 'off' }),
      wzField('Telefon', 'phone', { type: 'tel', autocomplete: 'off' }),
      wzField('E-post', 'email', { type: 'email', autocomplete: 'off', spellcheck: 'false' }),
      wzField('Adress', 'address', { autocomplete: 'off' }),
      wzField('Hemsida', 'website', { inputmode: 'url', autocomplete: 'off', spellcheck: 'false' })
    ]));
    if (accCustomers && accCustomers.length) {
      var acc = select([['', 'Inte kopplad']].concat(accCustomers.map(function (a) { return [a.id, a.name]; })), W.acc, function (v) { W.acc = v; delete W.from.acc; });
      out.push(field('Koppling till Accounted', acc, W.from.acc === 'hittad' ? 'Hittad i Accounted på namn eller org.nr. Fakturorna hämtas automatiskt.' : 'Kopplade kunder får sina fakturor hämtade automatiskt.'));
    }
    return out;
  }

  function wzOps() {
    var host = hostOf(W.c.website);
    var out = [el('h2', { tabindex: '-1', text: 'Vad ska vi bevaka?' })];
    function set(k) { return function (v) { W.svc[k] = v; W.svcTouched = true; }; }
    if (host) {
      out.push(el('p', { class: 'lead', text: 'Det här kontrolleras automatiskt varje timme, och första gången direkt när kunden sparas.' }));
      out.push(el('fieldset', { class: 'wz-group' }, [
        el('legend', { class: 'sr-only', text: 'Automatisk drift' }),
        wzCheck('Hemsidan ' + host, W.svc.hemsida, set('hemsida'), 'Att den svarar, och hur snabbt'),
        wzCheck('Domänen ' + bareDomain(host), W.svc.doman, set('doman'), 'När den går ut, så att den inte glöms bort'),
        wzCheck('SSL-certifikatet', W.svc.ssl, set('ssl'), 'Att sidan går att öppna säkert')
      ]));
    } else {
      out.push(el('p', { class: 'lead', text: 'Ingen hemsida är angiven, så inget kan kontrolleras automatiskt. Gå tillbaka och fyll i hemsidan om kunden har en, eller lägg till drift senare på kundkortet.' }));
    }
    var label = input('text', W.svc.backupLabel, { maxlength: '200', placeholder: 'Till exempel Kontorsservern' });
    label.addEventListener('input', function () { W.svc.backupLabel = label.value; });
    out.push(el('fieldset', { class: 'wz-group' }, [
      el('legend', { class: 'sr-only', text: 'Drift som sätts för hand' }),
      wzCheck('Säkerhetskopia', W.svc.backup, function (v) { W.svc.backup = v; renderWizard(); }, 'Status sätts för hand')
    ]));
    if (W.svc.backup) out.push(el('div', { class: 'wz-sub' }, [field('Vad säkerhetskopieras?', label)]));
    return out;
  }

  function wzAgreement() {
    var out = [el('h2', { tabindex: '-1', text: 'Vilket avtal har kunden?' })];
    function pick(v) {
      W.agr.tpl = v;
      var t = TEMPLATES.filter(function (x) { return x.name === v; })[0];
      W.agr.price = t ? String(t.price) : '';
      renderWizard();
    }
    var g = el('fieldset', { class: 'wz-group' }, [el('legend', { class: 'sr-only', text: 'Avtal' })]);
    TEMPLATES.forEach(function (t) {
      g.appendChild(wzRadio('wz-agr', t.name, W.agr.tpl === t.name, t.name, E.money(t.price) + '/mån exkl. moms' + (t.note ? '. ' + t.note : ''), pick));
    });
    g.appendChild(wzRadio('wz-agr', '', !W.agr.tpl, 'Inget avtal just nu', 'Till exempel en kund som betalar per timme', pick));
    out.push(g);
    if (W.agr.tpl) {
      var price = input('text', W.agr.price, { inputmode: 'decimal', maxlength: '10' });
      price.addEventListener('input', function () { W.agr.price = price.value; });
      var start = input('date', W.agr.starts_on);
      start.addEventListener('input', function () { W.agr.starts_on = start.value; });
      out.push(el('div', { class: 'wz-grid' }, [field('Pris per månad, kr exkl. moms', price), field('Gäller från', start)]));
    }
    return out;
  }

  function wzLogin() {
    var out = [el('h2', { tabindex: '-1', text: 'Ska kunden kunna logga in?' })];
    out.push(el('p', { class: 'lead', text: 'På Mina sidor ser kunden status för sin hemsida, sina ärenden och fakturor. Du kan också bjuda in senare från kundkortet.' }));
    out.push(wzCheck('Bjud in till Mina sidor nu', W.invite.on, function (v) { W.invite.on = v; W.invite.touched = true; renderWizard(); },
      'De får ett mejl från support@em-it.se där de väljer ett lösenord'));
    if (W.invite.on) {
      var em = input('email', W.invite.email, { maxlength: '200', autocomplete: 'off', spellcheck: 'false' });
      em.addEventListener('input', function () { W.invite.email = em.value; W.invite.touched = true; });
      var nm = input('text', W.invite.name, { maxlength: '200', autocomplete: 'off' });
      nm.addEventListener('input', function () { W.invite.name = nm.value; W.invite.touched = true; });
      out.push(el('div', { class: 'wz-grid wz-sub' }, [field('E-post', em), field('Namn (valfritt)', nm)]));
    }
    return out;
  }

  function wzServices() {
    var host = hostOf(W.c.website), list = [];
    if (host && W.svc.hemsida) list.push({ kind: 'hemsida', label: host, auto_check: true });
    if (host && W.svc.doman) list.push({ kind: 'doman', label: bareDomain(host), auto_check: true });
    if (host && W.svc.ssl) list.push({ kind: 'ssl', label: host, auto_check: true });
    if (W.svc.backup) list.push({ kind: 'backup', label: W.svc.backupLabel.trim() || 'Säkerhetskopia', auto_check: false });
    return list;
  }
  function wzReview() {
    var svcs = wzServices();
    var req = W.requestId ? openRequests().filter(function (x) { return x.id === W.requestId; })[0] : null;
    var rows = [
      ['Kund', [W.c.name, W.c.org_number].filter(Boolean).join(', ')],
      ['Kontakt', [W.c.contact_name, W.c.phone, W.c.email].filter(Boolean).join(', ') || 'Inga kontaktuppgifter'],
      ['Adress', W.c.address || null],
      ['Hemsida', hostOf(W.c.website) || null],
      ['Accounted', W.acc ? accName(W.acc) : (accCustomers && accCustomers.length ? 'Inte kopplad' : null)],
      ['Drift', svcs.length ? svcs.map(function (s) { return (L.kind[s.kind] || s.kind) + ' ' + s.label; }).join(', ') : 'Inget'],
      ['Avtal', W.agr.tpl ? W.agr.tpl + ', ' + E.money(Number(String(W.agr.price).replace(',', '.')) || 0) + '/mån från ' + E.date(W.agr.starts_on) : 'Inget avtal'],
      ['Inloggning', W.invite.on ? 'Inbjudan skickas till ' + W.invite.email.trim() : 'Ingen inbjudan nu'],
      ['Förfrågan', req ? 'Från ' + req.name + ' markeras som kund' : null]
    ].filter(function (r) { return r[1]; });
    var dl = el('dl', { class: 'facts wz-facts' });
    rows.forEach(function (r) { dl.appendChild(el('dt', { text: r[0] })); dl.appendChild(el('dd', { text: r[1] })); });
    return [el('h2', { tabindex: '-1', text: 'Ser allt rätt ut?' }), el('p', { class: 'lead', text: 'När du skapar kunden sparas allt på en gång och driften kontrolleras direkt.' }), dl];
  }

  async function wizardCreate() {
    W.busy = true; W.busyText = 'Skapar kunden …';
    renderWizard();
    var steps = [];
    var c = W.c;
    var res = await db.from('companies').insert({
      name: c.name.trim(), org_number: c.org_number.trim() || null, contact_name: c.contact_name.trim() || null, phone: c.phone.trim() || null,
      email: c.email.trim() || null, address: c.address.trim() || null, website: hostOf(c.website) || null, accounted_customer_id: W.acc || null
    }).select('id').single();
    if (res.error) {
      W.busy = false;
      W.error = 'Kunden gick inte att spara: ' + res.error.message;
      return renderWizard();
    }
    var id = res.data.id;
    steps.push({ ok: true, text: c.name.trim() + ' är sparad' + (W.acc ? ' och kopplad till Accounted' : '') });

    if (W.requestId) {
      var u = await db.from('contact_requests').update({ status: 'kund', handled: true }).eq('id', W.requestId);
      steps.push({ ok: !u.error, text: u.error ? 'Förfrågan gick inte att markera som kund: ' + u.error.message : 'Förfrågan är markerad som kund' });
    }

    var svcs = wzServices();
    if (svcs.length) {
      var s = await db.from('services').insert(svcs.map(function (x) { return Object.assign({ company_id: id }, x); })).select('id, auto_check');
      if (s.error) steps.push({ ok: false, text: 'Driften gick inte att lägga upp: ' + s.error.message });
      else {
        W.busyText = 'Kontrollerar hemsidan …';
        renderWizard();
        await Promise.all((s.data || []).filter(function (x) { return x.auto_check; }).map(function (x) {
          return E.callFunction('check-services', { body: { id: x.id } });
        }));
        steps.push({ ok: true, svc: (s.data || []).map(function (x) { return x.id; }) });
      }
    }

    if (W.agr.tpl) {
      var t = TEMPLATES.filter(function (x) { return x.name === W.agr.tpl; })[0];
      var a = await db.from('agreements').insert({ company_id: id, name: t.name, monthly_price: Number(String(W.agr.price).replace(',', '.')) || null,
        starts_on: W.agr.starts_on || null, includes: t.includes, note: t.note });
      steps.push({ ok: !a.error, text: a.error ? 'Avtalet gick inte att spara: ' + a.error.message : 'Avtal: ' + t.name + ', ' + E.money(Number(String(W.agr.price).replace(',', '.')) || 0) + '/mån' });
    }

    if (W.invite.on) {
      W.busyText = 'Skickar inbjudan …';
      renderWizard();
      var inv = await E.callFunction('invite-user', { body: { email: W.invite.email.trim(), full_name: W.invite.name.trim(), company_id: id } });
      steps.push({ ok: inv.ok, text: inv.ok ? 'Inbjudan skickad till ' + W.invite.email.trim() : 'Inbjudan skickades inte: ' + (inv.data.error || 'okänt fel') + ' Du kan bjuda in från kundkortet.' });
    }

    await load(['companies', 'services', 'agreements', 'requests', 'profiles']);
    W.busy = false;
    W.result = { id: id, steps: steps };
    renderWizard();
    var h = document.querySelector('#nykund .wz-card h2');
    if (h) h.focus();
  }

  function renderWizardResult(box) {
    var r = W.result;
    var allOk = r.steps.every(function (s) { return s.ok; });
    var ul = el('ul', { class: 'wz-done' });
    r.steps.forEach(function (s) {
      if (s.svc) {
        D.services.filter(function (x) { return s.svc.indexOf(x.id) !== -1; }).forEach(function (x) {
          ul.appendChild(el('li', {}, [el('span', { class: 'dot dot-' + x.status, 'aria-hidden': 'true' }),
            el('span', {}, [el('strong', { text: (L.kind[x.kind] || x.kind) + ' ' + x.label }), ' ',
              el('span', { class: 'm', text: x.auto_check ? (x.check_message || 'Kontrolleras inom en timme') + (x.renews_on ? ', gäller till ' + E.date(x.renews_on) : '') : 'Status sätts för hand' })])]));
        });
      } else {
        ul.appendChild(el('li', {}, [el('span', { class: 'dot dot-' + (s.ok ? 'ok' : 'nere'), 'aria-hidden': 'true' }), el('span', { text: s.text })]));
      }
    });
    box.appendChild(el('section', { class: 'card wz-card' }, [
      el('h2', { tabindex: '-1', text: allOk ? 'Kunden är upplagd' : 'Kunden är upplagd, men allt gick inte' }),
      ul,
      el('div', { class: 'wz-nav' }, [
        el('a', { class: 'btn ghost', href: '#nykund', text: 'Lägg till en till', onclick: function (e) {
          e.preventDefault();
          newWizard('');
          if (window.location.hash !== '#nykund') window.location.hash = '#nykund';
          else { renderWizard(); focusStep(); }
        } }),
        el('a', { class: 'btn', href: '#kund/' + r.id, text: 'Öppna kundkortet' })
      ])
    ]));
  }

  // ---------- Kundkort
  var editingCompany = false;
  var TEMPLATES = [
    { name: 'Hemsida som tjänst', price: 795, includes: 'Design och bygge\nHosting, domän och SSL\nÄndringar och uppdateringar\nSupport från samma två personer', note: 'Startavgift 7 995 kr.' },
    { name: 'Hosting och drift', price: 595, includes: 'Hosting, SSL och uppdateringar\nNågon att ringa när något krånglar', note: null },
    { name: 'Serviceavtal IT', price: 1995, includes: 'Löpande skötsel av nätverk, datorer och servrar\nUpp till fem användare\nSamma person varje gång', note: 'Därefter 395 kr per användare och månad.' }
  ];

  function renderCustomer(id) {
    var box = $('kund');
    E.clear(box);
    var c = company(id);
    if (!c) {
      box.appendChild(el('h1', { tabindex: '-1', text: 'Kunden finns inte' }));
      box.appendChild(el('p', { class: 'lead', text: 'Den kan ha tagits bort.' }));
      box.appendChild(el('a', { class: 'back', href: '#kunder', text: 'Till alla kunder' }));
      return;
    }
    box.appendChild(el('div', { class: 'kund-head' }, [
      el('div', {}, [el('a', { class: 'back', href: '#kunder', text: '← Alla kunder' }), el('h1', { tabindex: '-1', text: c.name })]),
      el('div', { class: 'row-actions' }, [
        el('a', { class: 'btn ghost', href: 'portal.html?kund=' + encodeURIComponent(c.id), target: '_blank', rel: 'noopener', text: 'Visa som kunden' })
      ])
    ]));
    var grid = el('div', { class: 'kund-grid' });
    box.appendChild(grid);
    grid.appendChild(customerInfo(c));
    grid.appendChild(customerTickets(c));
    grid.appendChild(customerLog(c));
    grid.appendChild(customerAgreements(c));
    grid.appendChild(customerServices(c));
    grid.appendChild(customerUsers(c));
    grid.appendChild(customerInvoices(c));
    box.appendChild(el('p', { class: 'row-actions', style: 'margin-top:24px' }, [
      el('span', { class: 'fine', text: 'Tar du bort kunden försvinner även ärenden, avtal, logg, drift och fakturor som hör till den.' }),
      removeButton(c.name + ' och allt som hör till kunden', async function () {
        if (ok(await db.from('companies').delete().eq('id', c.id), 'Kunden gick inte att ta bort')) {
          done(c.name + ' är borttagen.');
          await load();
          window.location.hash = '#kunder';
        }
      })
    ]));
  }

  function customerInfo(c) {
    var body = el('div', {});
    if (!editingCompany) {
      var dl = el('dl', { class: 'facts' });
      [['Org.nr', c.org_number], ['Kontaktperson', c.contact_name], ['Telefon', c.phone], ['E-post', c.email], ['Adress', c.address], ['Hemsida', c.website],
        ['Accounted', c.accounted_customer_id ? accName(c.accounted_customer_id) : (accCustomers && accCustomers.length ? 'Inte kopplad' : null)]].forEach(function (r) {
        if (!r[1]) return;
        dl.appendChild(el('dt', { text: r[0] }));
        dl.appendChild(el('dd', {}, [r[0] === 'Telefon' || r[0] === 'E-post' ? contactLink(r[1]) : r[1]]));
      });
      body.appendChild(dl.children.length ? dl : el('p', { class: 'empty', text: 'Inga kontaktuppgifter än.' }));
      body.appendChild(el('p', { class: 'fine', text: 'Kunden ser de här uppgifterna under Era uppgifter på Mina sidor.' }));
      return card('Uppgifter', [body], button('Ändra', function () { editingCompany = true; render(); }, 'ghost', 'Ändra uppgifter för ' + c.name));
    }
    var name = input('text', c.name, { maxlength: '200', required: true });
    var org = input('text', c.org_number, { maxlength: '20' });
    var cn = input('text', c.contact_name, { maxlength: '200' });
    var ph = input('tel', c.phone, { maxlength: '40' });
    var em = input('email', c.email, { maxlength: '200' });
    var ad = input('text', c.address, { maxlength: '300' });
    var web = input('text', c.website, { maxlength: '200' });
    var fields = [field('Företagsnamn', name), field('Org.nr', org), field('Kontaktperson', cn), field('Telefon', ph), field('E-post', em), field('Adress', ad), field('Hemsida', web)];
    var acc = null;
    if (accCustomers && accCustomers.length) {
      acc = select([['', 'Inte kopplad']]
        .concat(c.accounted_customer_id && !accFound(c.accounted_customer_id) ? [[c.accounted_customer_id, 'Finns inte i Accounted än (kopplas automatiskt)']] : [])
        .concat(accCustomers.map(function (a) {
          return [a.id, a.name + (a.org_number ? ' (' + a.org_number + ')' : '')];
        })), c.accounted_customer_id);
      fields.push(field('Kund i Accounted', acc, 'Fakturorna hämtas automatiskt varannan timme.'));
    }
    var form = el('form', { class: 'stack' }, fields.concat([el('div', { class: 'row-actions' }, [
      el('button', { class: 'btn small', type: 'submit', text: 'Spara' }),
      button('Avbryt', function () { editingCompany = false; render(); })
    ])]));
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var upd = { name: name.value.trim(), org_number: org.value.trim() || null, contact_name: cn.value.trim() || null, phone: ph.value.trim() || null,
        email: em.value.trim() || null, address: ad.value.trim() || null, website: web.value.trim() || null };
      if (acc) upd.accounted_customer_id = acc.value || null;
      var res = await db.from('companies').update(upd).eq('id', c.id);
      if (res.error && res.error.code === '23505') { E.notice(msg, 'Den kunden i Accounted är redan kopplad till en annan kund.', 'err'); return; }
      if (!ok(res)) return;
      editingCompany = false;
      done('Uppgifterna är sparade.');
      reload(['companies']);
    });
    setTimeout(function () { name.focus(); }, 0);
    return card('Uppgifter', [form]);
  }

  function customerTickets(c) {
    var form = el('form', { class: 'stack box' }, [
      field('Vad gäller det?', select([['hemsida', 'Hemsida'], ['it', 'IT']], 'hemsida')),
      field('Rubrik', input('text', '', { maxlength: '200', required: true })),
      field('Beskrivning (valfritt)', textarea('', { maxlength: '4000' })),
      el('button', { class: 'btn small', type: 'submit', text: 'Lägg till ärendet' })
    ]);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = form.querySelectorAll('select, input, textarea');
      var res = await db.from('tickets').insert({ company_id: c.id, created_by: session.user.id, category: f[0].value, title: f[1].value.trim(),
        description: f[2].value.trim() || null, status: 'mottaget' }).select('id').single();
      if (!ok(res)) return;
      openTickets[res.data.id] = true;
      done('Ärendet är tillagt. Kunden ser det på Mina sidor.');
      reload(['tickets']);
    });
    var add = el('details', {}, [el('summary', { class: 'btn small ghost', text: 'Lägg till ett ärende åt kunden' }), form]);
    return card('Ärenden', [ticketList(byCompany(D.tickets, c.id), false), add]);
  }

  function customerLog(c) {
    var title = input('text', '', { maxlength: '200', required: true, placeholder: 'Till exempel: Uppdaterade öppettiderna' });
    var body = textarea('', { maxlength: '4000' });
    var day = input('date', today(), { required: true });
    var vis = checkbox(true);
    var form = el('form', { class: 'stack box' }, [field('Vad gjorde ni?', title), field('Mer om det (valfritt)', body), field('Datum', day),
      el('label', { class: 'row-actions' }, [vis, 'Syns för kunden på Mina sidor']), el('button', { class: 'btn small', type: 'submit', text: 'Spara i loggen' })]);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!ok(await db.from('company_events').insert({ company_id: c.id, title: title.value.trim(), body: body.value.trim() || null,
        happened_on: day.value, visible: vis.checked }))) return;
      done(vis.checked ? 'Sparat. Kunden ser det under Det här har vi gjort.' : 'Sparat som intern anteckning.');
      reload(['events']);
    });
    var list = el('ul', { class: 'list' });
    var evs = byCompany(D.events, c.id);
    if (!evs.length) emptyItem(list, 'Inget loggat än. Det kunden ser här visar vad månadsavgiften ger.');
    evs.forEach(function (ev) {
      list.appendChild(el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't' }, [ev.title, ev.visible ? null : el('span', { class: 'tag', text: 'Intern' })]),
          el('span', { class: 'm', text: E.date(ev.happened_on) }),
          ev.body ? el('span', { class: 'x', text: ev.body }) : null
        ]),
        el('div', { class: 'act' }, [
          button(ev.visible ? 'Dölj för kunden' : 'Visa för kunden', async function () {
            if (ok(await db.from('company_events').update({ visible: !ev.visible }).eq('id', ev.id))) reload(['events']);
          }),
          removeButton(ev.title, async function () { if (ok(await db.from('company_events').delete().eq('id', ev.id))) reload(['events']); })
        ])
      ]));
    });
    return card('Arbetslogg', [el('details', {}, [el('summary', { class: 'btn small terra', text: 'Logga något ni har gjort' }), form]), list]);
  }

  function customerAgreements(c) {
    var name = input('text', '', { maxlength: '200', required: true });
    var price = input('number', '', { min: '0', step: '1' });
    var since = input('date', '');
    var inc = textarea('', { maxlength: '2000', rows: '4' });
    var note = input('text', '', { maxlength: '1000' });
    var form = el('form', { class: 'stack box' }, [
      el('div', { class: 'templates' }, [el('span', { text: 'Fyll i från:' })].concat(TEMPLATES.map(function (t) {
        return button(t.name, function () { name.value = t.name; price.value = t.price; inc.value = t.includes; note.value = t.note || ''; if (!since.value) since.value = today(); });
      }))),
      field('Namn', name), field('Pris per månad, kr exkl. moms', price), field('Gäller från', since),
      field('Det här ingår', inc, 'En sak per rad. Visas som en lista för kunden.'), field('Notering (valfritt)', note),
      el('button', { class: 'btn small', type: 'submit', text: 'Lägg till avtalet' })
    ]);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!ok(await db.from('agreements').insert({ company_id: c.id, name: name.value.trim(), monthly_price: price.value === '' ? null : price.value,
        starts_on: since.value || null, includes: inc.value.trim() || null, note: note.value.trim() || null }))) return;
      done('Avtalet är sparat. Kunden ser det under Ert avtal.');
      reload(['agreements']);
    });
    var list = el('ul', { class: 'list' });
    var ags = byCompany(D.agreements, c.id);
    if (!ags.length) emptyItem(list, 'Inget avtal inlagt.');
    ags.forEach(function (a) {
      var li = el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't', text: a.name }),
          el('span', { class: 'm', text: [a.monthly_price !== null ? E.money(a.monthly_price) + '/mån exkl. moms' : null, a.starts_on ? 'sedan ' + E.date(a.starts_on) : null].filter(Boolean).join(' · ') }),
          a.includes ? el('span', { class: 'x', text: a.includes }) : null
        ]),
        el('div', { class: 'act' }, [
          button('Ändra', function () {
            var n = input('text', a.name, { maxlength: '200', required: true });
            var p = input('number', a.monthly_price, { min: '0', step: '1' });
            var s = input('date', a.starts_on);
            var i = textarea(a.includes, { maxlength: '2000', rows: '4' });
            var no = input('text', a.note, { maxlength: '1000' });
            editRow(li, [field('Namn', n), field('Pris per månad', p), field('Gäller från', s), field('Det här ingår', i), field('Notering', no)], async function () {
              if (!ok(await db.from('agreements').update({ name: n.value.trim(), monthly_price: p.value === '' ? null : p.value, starts_on: s.value || null,
                includes: i.value.trim() || null, note: no.value.trim() || null }).eq('id', a.id))) return false;
              reload(['agreements']);
              return true;
            });
          }, 'ghost', 'Ändra ' + a.name),
          removeButton(a.name, async function () { if (ok(await db.from('agreements').delete().eq('id', a.id))) reload(['agreements']); })
        ])
      ]);
      list.appendChild(li);
    });
    return card('Avtal', [list, el('details', {}, [el('summary', { class: 'btn small ghost', text: 'Lägg till ett avtal' }), form])]);
  }

  function customerServices(c) {
    var kind = select(KINDS, 'hemsida');
    var label = input('text', '', { maxlength: '200', required: true, placeholder: 'exempel.se' });
    var detail = input('text', '', { maxlength: '200' });
    var form = el('form', { class: 'stack box' }, [field('Typ', kind), field('Namn eller domän', label), field('Notering (syns för kunden)', detail),
      el('button', { class: 'btn small', type: 'submit', text: 'Lägg till' })]);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var res = await db.from('services').insert({ company_id: c.id, kind: kind.value, label: label.value.trim(), detail: detail.value.trim() || null }).select('id').single();
      if (!ok(res)) return;
      done('Tillagt. Kontrollerar direkt …');
      await reload(['services']);
      await E.callFunction('check-services', { body: { id: res.data.id } });
      reload(['services']);
    });
    var list = el('ul', { class: 'list' });
    var svs = byCompany(D.services, c.id);
    if (!svs.length) emptyItem(list, 'Inget upplagt. Lägg till hemsidan, domänen och SSL så kontrolleras de varje timme.');
    svs.forEach(function (s) { list.appendChild(serviceRow(s, false)); });
    return card('Drift', [list, el('details', {}, [el('summary', { class: 'btn small ghost', text: 'Lägg till hemsida, domän eller annat' }), form])]);
  }

  function customerUsers(c) {
    var em = input('email', '', { maxlength: '200', required: true, autocomplete: 'off' });
    var nm = input('text', '', { maxlength: '200', autocomplete: 'off' });
    var note = el('div');
    var form = el('form', { class: 'stack box' }, [field('E-postadress', em), field('Namn (valfritt)', nm),
      el('button', { class: 'btn small', type: 'submit', text: 'Skicka inbjudan' }), note]);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var b = form.querySelector('button[type="submit"]');
      b.disabled = true;
      var res = await E.callFunction('invite-user', { body: { email: em.value.trim(), full_name: nm.value.trim(), company_id: c.id } });
      b.disabled = false;
      if (!res.ok) { E.notice(note, res.data.error || 'Inbjudan misslyckades.', 'err'); return; }
      done('Inbjudan är skickad till ' + em.value.trim() + '.');
      reload(['profiles']);
    });
    var list = el('ul', { class: 'list' });
    var users = byCompany(D.profiles, c.id);
    if (!users.length) emptyItem(list, 'Ingen kan logga in än.');
    users.forEach(function (p) {
      var li = el('li', {}, [
        el('div', { class: 'main' }, [el('span', { class: 't', text: personName(p) }), p.full_name ? el('span', { class: 'm', text: p.email || '' }) : null]),
        el('div', { class: 'act' }, [
          isAdminUser(p.id) ? E.pill('pagar', 'Admin') : null,
          button('Ändra namn', function () {
            var n = input('text', p.full_name, { maxlength: '200' });
            editRow(li, [field('Namn', n)], async function () {
              if (!ok(await db.from('profiles').update({ full_name: n.value.trim() || null }).eq('id', p.id))) return false;
              reload(['profiles']);
              return true;
            });
          }, 'ghost', 'Ändra namn för ' + personName(p)),
          button('Koppla bort', async function () {
            if (ok(await db.from('profiles').update({ company_id: null }).eq('id', p.id))) { done(personName(p) + ' ser inte längre ' + c.name + ' på Mina sidor.'); reload(['profiles']); }
          }, 'ghost', 'Koppla bort ' + personName(p) + ' från ' + c.name)
        ])
      ]);
      list.appendChild(li);
    });
    return card('Inloggningar', [list, el('details', {}, [el('summary', { class: 'btn small ghost', text: 'Bjud in någon' }), form])]);
  }

  function customerInvoices(c) {
    var list = el('ul', { class: 'list' });
    var invs = byCompany(D.invoices, c.id);
    if (!invs.length) emptyItem(list, c.accounted_customer_id && accCustomers && accCustomers.length && !accFound(c.accounted_customer_id)
      ? 'Inga fakturor. Kunden finns inte i Accounted än, men kopplas automatiskt när du fakturerar den första gången.'
      : c.accounted_customer_id ? 'Inga fakturor än.' : 'Inga fakturor. Koppla kunden till Accounted under Uppgifter, eller fakturera den i Accounted så kopplas den automatiskt.');
    invs.slice(0, 8).forEach(function (inv) { list.appendChild(invoiceRow(inv, false)); });
    var extra = invs.length > 8 ? el('a', { class: 'back', href: '#fakturor', text: 'Alla ' + invs.length + ' fakturor' }) : null;
    return card('Fakturor', [list, extra]);
  }

  // ---------- Ärenden (används både i fliken och på kundkortet)
  var ticketFilter = 'open';
  document.querySelectorAll('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () {
      ticketFilter = b.getAttribute('data-filter');
      document.querySelectorAll('[data-filter]').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      renderAllTickets();
    });
  });
  function renderAllTickets() {
    document.querySelectorAll('[data-filter]').forEach(function (x) { x.setAttribute('aria-pressed', x.getAttribute('data-filter') === ticketFilter ? 'true' : 'false'); });
    var box = $('tickets');
    E.clear(box);
    var list = D.tickets.filter(function (t) { return ticketFilter === 'all' || t.status !== 'klart'; });
    box.appendChild(ticketList(list, true, ticketFilter === 'open' ? 'Inga öppna ärenden. Bra jobbat!' : 'Inga ärenden än.'));
    if (current.id) {
      var target = document.getElementById('t-' + current.id);
      if (target) target.scrollIntoView({ block: 'start' });
    }
  }
  function ticketList(tickets, showCompany, emptyText) {
    var box = el('div', { class: 'tickets' });
    if (!tickets.length) { box.appendChild(el('p', { class: 'empty', text: emptyText || 'Inga ärenden.' })); return box; }
    var rank = function (t) { return E.waitingForUs(t, D.messages) ? 0 : (t.status === 'klart' ? 2 : 1); };
    tickets.slice().sort(function (a, b) {
      return (rank(a) - rank(b)) || (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at);
    }).forEach(function (t) {
      var msgs = D.messages.filter(function (m) { return m.ticket_id === t.id; });
      var creator = profile(t.created_by);
      var wait = E.waitingForUs(t, D.messages);
      var meta = [showCompany ? companyName(t.company_id) : null, L.category[t.category] || t.category, 'skickat ' + E.when(t.created_at),
        creator ? 'av ' + personName(creator) : null].filter(Boolean);
      var d = el('details', { class: 'ticket' + (t.status === 'klart' ? ' done' : ''), id: 't-' + t.id });
      if (openTickets[t.id]) d.open = true;
      d.addEventListener('toggle', function () { openTickets[t.id] = d.open; });
      d.appendChild(el('summary', {}, [
        el('span', { class: 'ticket-main' }, [el('span', { class: 't', text: t.title }), el('span', { class: 'm', text: meta.join(' · ') })]),
        el('span', { class: 'ticket-tags' }, [wait ? el('span', { class: 'tag-wait', text: 'Väntar på svar' }) : null, E.pill(t.status, L.status[t.status] || t.status)])
      ]));
      var thread = el('ol', { class: 'thread' });
      if (t.description) thread.appendChild(E.messageItem({ from_staff: creator ? isAdminUser(creator.id) : false, internal: false,
        author_name: creator ? personName(creator) : null, body: t.description, created_at: t.created_at }, true));
      msgs.forEach(function (m) { thread.appendChild(E.messageItem(m, true)); });
      var body = el('div', { class: 'ticket-body' });
      if (thread.children.length) body.appendChild(thread);
      if (showCompany) body.appendChild(el('a', { class: 'back', href: '#kund/' + t.company_id, text: 'Kundkort för ' + companyName(t.company_id) }));
      body.appendChild(adminReply(t));
      d.appendChild(body);
      box.appendChild(d);
    });
    return box;
  }
  function adminReply(t) {
    var id = 'ar-' + t.id;
    var ta = el('textarea', { id: id, rows: '3', maxlength: '4000' });
    var bReply, bNote;
    async function send(internal) {
      var body = ta.value.trim();
      if (!body) { ta.focus(); return; }
      bReply.disabled = bNote.disabled = true;
      var res = await db.from('ticket_messages').insert({ ticket_id: t.id, body: body, internal: internal });
      bReply.disabled = bNote.disabled = false;
      if (!ok(res, 'Svaret gick inte att spara')) return;
      // Första svaret till kunden flyttar ärendet till Pågår.
      if (!internal && t.status === 'mottaget') await db.from('tickets').update({ status: 'pagar' }).eq('id', t.id);
      openTickets[t.id] = true;
      done(internal ? 'Anteckningen är sparad. Kunden ser den inte.' : 'Svaret är skickat. Kunden ser det på Mina sidor.');
      reload(['messages', 'tickets']);
    }
    bReply = el('button', { class: 'btn small terra', type: 'button', text: 'Svara kunden', onclick: function () { send(false); } });
    bNote = el('button', { class: 'btn small ghost', type: 'button', text: 'Spara som intern anteckning', onclick: function () { send(true); } });
    var status = select([['mottaget', 'Mottaget'], ['pagar', 'Pågår'], ['klart', 'Klart']], t.status, async function (v) {
      if (!ok(await db.from('tickets').update({ status: v }).eq('id', t.id))) return;
      openTickets[t.id] = true;
      if (v === 'klart') done('Klart. Ärendet syns under Det här har vi gjort på kundens Mina sidor.');
      reload(['tickets']);
    }, 'Status för ' + t.title);
    return el('div', { class: 'reply' }, [
      el('label', { for: id, text: 'Svar till kunden eller intern anteckning' }), ta,
      el('div', { class: 'row-actions' }, [bReply, bNote]),
      el('div', { class: 'row-actions' }, [el('span', { class: 'fine', text: 'Status' }), status,
        removeButton('ärendet ' + t.title, async function () {
          if (ok(await db.from('tickets').delete().eq('id', t.id))) reload(['tickets', 'messages']);
        })])
    ]);
  }

  // ---------- Förfrågningar från kontaktformuläret
  var REQ = [['ny', 'Ny'], ['kontaktad', 'Kontaktad'], ['offert', 'Offert skickad'], ['kund', 'Blev kund'], ['avslutad', 'Avslutad']];
  function renderRequests() {
    var list = $('requests');
    E.clear(list);
    if (!D.requests.length) return emptyItem(list, 'Inga förfrågningar än. De kommer hit från kontaktformuläret på hemsidan.');
    D.requests.forEach(function (r) {
      var li = el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't', text: r.name + (r.company ? ', ' + r.company : '') }),
          el('span', { class: 'm' }, [contactLink(r.contact), ' · ' + [r.topic, E.when(r.created_at)].filter(Boolean).join(' · ')]),
          r.message ? el('span', { class: 'x', text: r.message }) : null,
          r.note ? el('span', { class: 'm', text: 'Anteckning: ' + r.note }) : null
        ]),
        el('div', { class: 'act' }, [
          select(REQ, r.status, async function (v) {
            if (ok(await db.from('contact_requests').update({ status: v, handled: v === 'kund' || v === 'avslutad' }).eq('id', r.id))) reload(['requests']);
          }, 'Status för förfrågan från ' + r.name),
          button(r.note ? 'Ändra anteckning' : 'Anteckning', function () {
            var n = textarea(r.note, { maxlength: '2000' });
            editRow(li, [field('Anteckning (bara för er)', n)], async function () {
              if (!ok(await db.from('contact_requests').update({ note: n.value.trim() || null }).eq('id', r.id))) return false;
              reload(['requests']);
              return true;
            });
          }, 'ghost', 'Anteckning för ' + r.name),
          r.status !== 'kund' ? el('a', { class: 'btn small ghost', href: '#nykund/' + r.id, text: 'Skapa kund', 'aria-label': 'Skapa kund av förfrågan från ' + r.name }) : null,
          removeButton('förfrågan från ' + r.name, async function () {
            if (ok(await db.from('contact_requests').delete().eq('id', r.id))) reload(['requests']);
          })
        ])
      ]);
      list.appendChild(li);
    });
  }

  // ---------- Drift
  var KINDS = [['hemsida', 'Hemsidan'], ['doman', 'Domän'], ['ssl', 'SSL'], ['backup', 'Säkerhetskopia'], ['annat', 'Övrigt']];
  function serviceRow(s, showCompany) {
    var auto = s.auto_check && ['hemsida', 'doman', 'ssl'].indexOf(s.kind) !== -1;
    var li = el('li', {}, [
      el('div', { class: 'main' }, [
        el('span', { class: 't' }, [
          showCompany ? el('a', { href: '#kund/' + s.company_id, text: companyName(s.company_id) }) : null,
          (showCompany ? ' · ' : '') + (L.kind[s.kind] || s.kind),
          auto ? el('span', { class: 'tag', text: 'Automatisk' }) : null
        ]),
        el('span', { class: 'm', text: [s.label, s.detail, s.renews_on ? 'gäller till ' + E.date(s.renews_on) : null].filter(Boolean).join(' · ') }),
        auto && s.checked_at ? el('span', { class: 'm', text: (s.check_message ? s.check_message + ' · ' : '') + 'kontrollerat ' + E.when(s.checked_at) }) : null,
        auto && !s.checked_at ? el('span', { class: 'm', text: 'Kontrolleras inom en timme' }) : null,
        !auto ? el('span', { class: 'm', text: 'Status sätts för hand' }) : null
      ]),
      el('div', { class: 'act' }, [
        el('span', { class: 'dot dot-' + s.status, 'aria-hidden': 'true' }),
        // Automatiska rader får sin status från kontrollen varje timme. Bara de andra sätts för hand.
        auto ? el('span', { class: 'svc-state', text: L.service[s.status] || s.status })
          : select([['ok', 'Fungerar'], ['varning', 'Behöver ses över'], ['nere', 'Nere']], s.status, async function (v) {
            if (ok(await db.from('services').update({ status: v }).eq('id', s.id))) reload(['services']);
          }, 'Status för ' + s.label),
        button('Ändra', function () { editService(li, s); }, 'ghost', 'Ändra ' + s.label),
        removeButton(s.label, async function () { if (ok(await db.from('services').delete().eq('id', s.id))) reload(['services']); })
      ])
    ]);
    return li;
  }
  function editService(li, s) {
    var kind = select(KINDS, s.kind);
    var label = input('text', s.label, { maxlength: '200', required: true });
    var detail = input('text', s.detail, { maxlength: '200' });
    var renews = input('date', s.renews_on);
    var auto = checkbox(s.auto_check);
    editRow(li, [field('Typ', kind), field('Namn eller domän', label), field('Notering (syns för kunden)', detail),
      field('Förnyas', renews), field('Kontrollera automatiskt', auto)], async function () {
      if (!ok(await db.from('services').update({ kind: kind.value, label: label.value.trim(), detail: detail.value.trim() || null,
        renews_on: renews.value || null, auto_check: auto.checked }).eq('id', s.id))) return false;
      reload(['services']);
      return true;
    });
  }
  // ---------- Drift: ett kort per kund, problem först
  var driftManage = {};
  var RANK = { nere: 0, varning: 1, ok: 2 };
  function worst(list) {
    return list.reduce(function (w, s) { return RANK[s.status] < RANK[w] ? s.status : w; }, 'ok');
  }
  function serviceSummary(s) {
    var auto = s.auto_check && ['hemsida', 'doman', 'ssl'].indexOf(s.kind) !== -1;
    if (!auto) return (L.service[s.status] || s.status) + (s.detail ? '. ' + s.detail : '') + ' (sätts för hand)';
    if (!s.checked_at) return 'Kontrolleras inom en timme';
    if (s.kind === 'doman' && s.renews_on && s.status === 'ok') {
      var d = daysUntil(s.renews_on);
      return 'Gäller till ' + E.date(s.renews_on) + (d <= 60 ? ', om ' + d + ' dagar' : '');
    }
    if (s.kind === 'ssl' && s.status === 'ok') return 'Giltigt, förnyas automatiskt';
    return s.check_message || L.service[s.status] || s.status;
  }
  function driftCard(c, list) {
    var w = worst(list);
    var bad = list.filter(function (s) { return s.status !== 'ok'; }).length;
    var last = list.reduce(function (m, s) { return s.checked_at && (!m || s.checked_at > m) ? s.checked_at : m; }, null);
    var order = { hemsida: 0, doman: 1, ssl: 2, backup: 3, annat: 4 };
    list = list.slice().sort(function (a, b) { return (order[a.kind] - order[b.kind]) || a.label.localeCompare(b.label, 'sv'); });
    var card = el('section', { class: 'card dcard' + (w !== 'ok' ? ' dcard-' + w : ''), 'aria-label': companyName(c.id) });
    card.appendChild(el('div', { class: 'dcard-head' }, [
      el('h2', {}, [el('a', { href: '#kund/' + c.id, text: companyName(c.id) })]),
      el('span', { class: 'dstate dstate-' + w }, [el('span', { class: 'dot dot-' + w, 'aria-hidden': 'true' }),
        w === 'ok' ? 'Allt fungerar' : w === 'nere' ? (bad === 1 ? 'Något är nere' : bad + ' saker har problem') : (bad === 1 ? '1 sak att se över' : bad + ' saker att se över')])
    ]));
    if (driftManage[c.id]) {
      var ul = el('ul', { class: 'list' });
      list.forEach(function (s) { ul.appendChild(serviceRow(s, false)); });
      card.appendChild(ul);
    } else {
      var dl = el('ul', { class: 'dlist' });
      list.forEach(function (s) {
        dl.appendChild(el('li', { class: 'd-' + s.status }, [
          el('span', { class: 'dot dot-' + s.status, 'aria-hidden': 'true' }),
          el('span', { class: 'k', text: L.kind[s.kind] || s.kind }),
          el('span', { class: 'v' }, [el('strong', { text: s.label }), el('span', { class: 's', text: serviceSummary(s) })])
        ]));
      });
      card.appendChild(dl);
    }
    card.appendChild(el('div', { class: 'dcard-foot' }, [
      el('span', { class: 'fine', text: last ? 'Kontrollerat ' + E.when(last) : 'Inte kontrollerat än' }),
      el('div', { class: 'row-actions' }, [
        driftManage[c.id] ? button('Lägg till', function () { openDriftAdd(c.id); }, 'ghost') : null,
        button(driftManage[c.id] ? 'Klar' : 'Hantera', function () { driftManage[c.id] = !driftManage[c.id]; renderServices(); }, driftManage[c.id] ? 'solid' : 'ghost',
          (driftManage[c.id] ? 'Sluta hantera drift för ' : 'Hantera drift för ') + companyName(c.id))
      ])
    ]));
    return card;
  }
  function openDriftAdd(companyId) {
    var d = $('drift-add');
    d.open = true;
    $('s-company').value = companyId;
    d.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    $('s-label').focus({ preventScroll: true });
  }
  function renderServices() {
    var grid = $('drift-cards');
    var none = $('drift-empty');
    E.clear(grid);
    E.clear(none);
    var groups = D.companies.map(function (c) { return { c: c, list: byCompany(D.services, c.id) }; });
    var withOps = groups.filter(function (g) { return g.list.length; });
    var without = groups.filter(function (g) { return !g.list.length; });
    withOps.sort(function (a, b) { return (RANK[worst(a.list)] - RANK[worst(b.list)]) || companyName(a.c.id).localeCompare(companyName(b.c.id), 'sv'); });
    withOps.forEach(function (g) { grid.appendChild(driftCard(g.c, g.list)); });
    var problem = withOps.filter(function (g) { return worst(g.list) !== 'ok'; }).length;
    var last = D.services.reduce(function (m, s) { return s.checked_at && (!m || s.checked_at > m) ? s.checked_at : m; }, null);
    $('drift-sum').textContent = !withOps.length ? 'Ingen drift är upplagd än.'
      : (problem ? problem + ' av ' + withOps.length + ' kunder har något att se över.' : 'Allt fungerar hos ' + (withOps.length === 1 ? 'kunden' : 'alla ' + withOps.length + ' kunder') + '.') +
        (last ? ' Senast kontrollerat ' + E.when(last) + '.' : '');
    if (without.length) {
      none.appendChild(el('section', { class: 'card' }, [
        el('h2', { text: 'Ingen drift upplagd' }),
        el('ul', { class: 'list' }, without.map(function (g) {
          return el('li', {}, [
            el('div', { class: 'main' }, [el('a', { class: 't', href: '#kund/' + g.c.id, text: g.c.name })]),
            el('div', { class: 'act' }, [button('Lägg till drift', function () { openDriftAdd(g.c.id); }, 'ghost', 'Lägg till drift för ' + g.c.name)])
          ]);
        }))
      ]));
    }
  }
  $('serviceform').addEventListener('submit', async function (e) {
    e.preventDefault();
    var f = e.target;
    var res = await db.from('services').insert({
      company_id: f.elements.company_id.value, kind: f.elements.kind.value, label: f.elements.label.value.trim(),
      detail: f.elements.detail.value.trim() || null, renews_on: f.elements.renews_on.value || null
    }).select('id').single();
    if (!ok(res)) return;
    f.reset();
    await reload(['services']);
    // Kontrollera den nya raden direkt, så att status och datum syns utan att vänta en timme.
    await E.callFunction('check-services', { body: { id: res.data.id } });
    reload(['services']);
  });
  $('checknow').addEventListener('click', async function () {
    var b = $('checknow');
    b.disabled = true;
    b.textContent = 'Kontrollerar …';
    var res = await E.callFunction('check-services', { method: 'POST' });
    b.disabled = false;
    b.textContent = 'Kontrollera nu';
    if (!res.ok) { E.notice(msg, 'Kontrollen misslyckades: ' + (res.data.error || 'okänt fel'), 'err'); return; }
    done('Kontrollerade ' + res.data.checked + ' tjänster.');
    reload(['services']);
  });

  // ---------- Fakturor och Accounted
  var accCustomers = null; // null = inte hämtat, [] = ingen koppling
  async function loadAccounted() {
    var status = $('accstatus');
    var res = await E.callFunction('accounted', { query: { action: 'customers' } });
    if (!res.ok) {
      accCustomers = [];
      status.textContent = 'Kopplingen till Accounted fungerar inte just nu: ' + (res.data.error || 'okänt fel') + '.';
      $('syncnow').hidden = true;
      return;
    }
    if (!res.data.configured) {
      accCustomers = [];
      status.textContent = 'Accounted är inte kopplat än. När API-nyckeln är inlagd hämtas fakturorna automatiskt varannan timme.';
      $('syncnow').hidden = true;
      return;
    }
    accCustomers = res.data.customers || [];
    $('syncnow').hidden = false;
    renderAccStatus();
  }
  function renderAccStatus() {
    if (!accCustomers || $('syncnow').hidden) return;
    var mapped = D.companies.filter(function (c) { return accFound(c.accounted_customer_id); }).length;
    var lost = D.companies.filter(function (c) { return c.accounted_customer_id && !accFound(c.accounted_customer_id); });
    $('accstatus').textContent = 'Kopplat till Accounted. ' + mapped + ' av ' + D.companies.length +
      ' kunder är kopplade till en kund där, och deras fakturor hämtas automatiskt varannan timme. Kunder med samma org.nr eller namn kopplas av sig själva.' +
      (lost.length ? ' Finns inte i Accounted än: ' + lost.map(function (c) { return c.name; }).join(', ') +
        '. De kopplas automatiskt när du fakturerar dem första gången.' : '');
  }
  function accFound(id) { return !!id && (accCustomers || []).some(function (x) { return x.id === id; }); }
  function accName(id) {
    var c = (accCustomers || []).filter(function (x) { return x.id === id; })[0];
    return c ? c.name : (id ? 'finns inte i Accounted än, kopplas automatiskt vid första fakturan' : '');
  }
  $('syncnow').addEventListener('click', async function () {
    var b = $('syncnow');
    b.disabled = true;
    b.textContent = 'Hämtar …';
    var res = await E.callFunction('accounted', { query: { action: 'sync' }, method: 'POST' });
    b.disabled = false;
    b.textContent = 'Hämta från Accounted';
    if (!res.ok) { E.notice(msg, 'Hämtningen misslyckades: ' + (res.data.error || 'okänt fel'), 'err'); return; }
    var extra = (res.data.relinked && res.data.relinked.length ? ' Kopplade om ' + res.data.relinked.join(', ') + '.' : '') +
      (res.data.unmatched && res.data.unmatched.length ? ' Finns inte i Accounted än: ' + res.data.unmatched.join(', ') + '.' : '');
    done('Hämtade ' + res.data.invoices + ' fakturor för ' + res.data.customers + ' kunder.' + extra);
    reload(['invoices', 'companies']);
  });
  function invoiceRow(inv, showCompany) {
    var st = E.invoiceState(inv);
    var fromAcc = inv.source === 'accounted';
    var amount = inv.total_inc_vat !== null && inv.total_inc_vat !== undefined
      ? E.money(inv.total_inc_vat) + ' inkl. moms' : E.money(inv.amount_ex_vat) + ' exkl. moms';
    var li = el('li', {}, [
      el('div', { class: 'main' }, [
        el('span', { class: 't' }, ['Nr ' + inv.number, showCompany ? ' · ' : null, showCompany ? el('a', { href: '#kund/' + inv.company_id, text: companyName(inv.company_id) }) : null,
          fromAcc ? el('span', { class: 'tag', text: 'Accounted' }) : null]),
        el('span', { class: 'm', text: [E.date(inv.issued_on), inv.due_date ? 'förfaller ' + E.date(inv.due_date) : null,
          inv.description, amount, fromAcc || inv.pdf_path ? 'PDF finns' : 'Ingen PDF'].filter(Boolean).join(' · ') })
      ]),
      el('div', { class: 'act' }, [
        E.pill(st.kind, st.text),
        fromAcc ? button('PDF', function () { E.openPdf('accounted', { action: 'pdf', id: inv.id }, msg); }, 'ghost', 'Öppna faktura ' + inv.number) : null,
        fromAcc || !showCompany ? null : button(inv.paid ? 'Markera obetald' : 'Markera betald', async function () {
          if (ok(await db.from('invoices').update({ paid: !inv.paid }).eq('id', inv.id))) reload(['invoices']);
        }),
        fromAcc || !showCompany ? null : button('Ändra', function () { editInvoice(li, inv); }, 'ghost', 'Ändra faktura ' + inv.number),
        fromAcc || !showCompany ? null : removeButton('faktura ' + inv.number, async function () {
          if (inv.pdf_path) await db.storage.from('invoices').remove([inv.pdf_path]);
          if (ok(await db.from('invoices').delete().eq('id', inv.id))) reload(['invoices']);
        })
      ])
    ]);
    return li;
  }
  function renderInvoices() {
    var list = $('invoices');
    E.clear(list);
    renderAccStatus();
    if (!D.invoices.length) return emptyItem(list, 'Inga fakturor än.');
    D.invoices.forEach(function (inv) { list.appendChild(invoiceRow(inv, true)); });
  }
  function editInvoice(li, inv) {
    var number = input('text', inv.number, { maxlength: '40', required: true });
    var issued = input('date', inv.issued_on, { required: true });
    var due = input('date', inv.due_date);
    var desc = input('text', inv.description, { maxlength: '200' });
    var amount = input('number', inv.amount_ex_vat, { min: '0', step: '0.01', required: true });
    editRow(li, [field('Fakturanr', number), field('Datum', issued), field('Förfaller', due), field('Avser', desc),
      field('Belopp exkl. moms', amount)], async function () {
      if (!ok(await db.from('invoices').update({ number: number.value.trim(), issued_on: issued.value, due_date: due.value || null,
        description: desc.value.trim() || null, amount_ex_vat: amount.value }).eq('id', inv.id))) return false;
      reload(['invoices']);
      return true;
    });
  }
  $('invoiceform').addEventListener('submit', async function (e) {
    e.preventDefault();
    var f = e.target;
    var btn = f.querySelector('button[type="submit"]');
    var companyId = f.elements.company_id.value;
    var file = f.elements.file.files[0];
    var path = null;
    btn.disabled = true;
    if (file) {
      if (file.type !== 'application/pdf') {
        E.notice(msg, 'Filen måste vara en PDF.', 'err');
        btn.disabled = false;
        return;
      }
      // Första mappen är företagets id: det är den som åtkomstregeln i lagringen går på.
      path = companyId + '/' + Date.now() + '.pdf';
      var up = await db.storage.from('invoices').upload(path, file, { contentType: 'application/pdf', upsert: false });
      if (!ok(up, 'Filen gick inte att ladda upp')) { btn.disabled = false; return; }
    }
    var res = await db.from('invoices').insert({
      company_id: companyId, number: f.elements.number.value.trim(), issued_on: f.elements.issued_on.value,
      description: f.elements.description.value.trim() || null, amount_ex_vat: f.elements.amount.value, pdf_path: path
    });
    btn.disabled = false;
    if (!ok(res)) {
      if (path) await db.storage.from('invoices').remove([path]);
      return;
    }
    f.reset();
    reload(['invoices']);
  });

  await load();
  route();
  // Accounted-kunderna behövs för att visa och välja koppling på kundkortet.
  await loadAccounted();
  render();
})();
