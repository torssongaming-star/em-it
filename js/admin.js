(async function () {
  var E = window.EMIT, el = E.el, L = E.LABELS;
  var $ = function (id) { return document.getElementById(id); };
  var msg = $('msg');
  if (!E.client) {
    E.notice(msg, 'Sidan är inte kopplad till någon databas än. Följ stegen i LÄS-MIG.md.', 'err');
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
  $('content').hidden = false;

  var db = E.client;
  var companies = [];
  var accCustomers = null; // null = inte hämtat, [] = ingen koppling eller inga kunder

  function ok(res, what) {
    if (res.error) {
      E.notice(msg, (what || 'Det gick inte att spara') + ': ' + res.error.message, 'err');
      return false;
    }
    // Ta bort ett gammalt felmeddelande, men låt en bekräftelse stå kvar.
    if (msg.querySelector('.notice.err')) E.notice(msg, '');
    return true;
  }
  function companyName(id) {
    var c = companies.filter(function (x) { return x.id === id; })[0];
    return c ? c.name : 'Okänt företag';
  }
  function select(options, value, onchange, label) {
    var s = el('select', { 'aria-label': label });
    options.forEach(function (o) { s.appendChild(el('option', { value: o[0], text: o[1] })); });
    s.value = value === null || value === undefined ? '' : value;
    if (onchange) s.addEventListener('change', function () { onchange(s.value); });
    return s;
  }
  function field(label, input) {
    var id = 'e' + Math.random().toString(36).slice(2, 9);
    input.id = id;
    return el('div', { class: 'f' }, [el('label', { for: id, text: label }), input]);
  }
  function input(type, value, attrs) {
    var i = el('input', Object.assign({ type: type }, attrs || {}));
    i.value = value === null || value === undefined ? '' : value;
    return i;
  }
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
  // Byter en rad i listan mot ett redigeringsformulär. save() returnerar true när det gick bra.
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
      var done = await save();
      b.disabled = false;
      if (done) wrapper.remove();
    });
    li.hidden = true;
    wrapper = el('li', {}, [form]);
    li.parentNode.insertBefore(wrapper, li.nextSibling);
    var first = form.querySelector('input, select');
    if (first) first.focus();
  }
  function empty(list, text) { list.appendChild(el('li', {}, [el('p', { class: 'empty', text: text })])); }
  function fillCompanySelect(sel) {
    var keep = sel.value;
    E.clear(sel);
    sel.appendChild(el('option', { value: '', text: 'Välj företag' }));
    companies.forEach(function (c) { sel.appendChild(el('option', { value: c.id, text: c.name })); });
    sel.value = keep;
  }
  function when(v) {
    if (!v) return '';
    var d = new Date(v);
    return d.toLocaleString('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  // ---------- Flikar
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-tab]'));
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      tabs.forEach(function (x) { x.setAttribute('aria-selected', x === t ? 'true' : 'false'); });
      document.querySelectorAll('[data-panel]').forEach(function (p) {
        p.hidden = p.getAttribute('data-panel') !== t.getAttribute('data-tab');
      });
    });
  });

  // ---------- Förfrågningar
  async function loadRequests() {
    var list = $('requests');
    var res = await db.from('contact_requests').select('*').order('created_at', { ascending: false }).limit(200);
    E.clear(list);
    if (!ok(res, 'Förfrågningarna gick inte att läsa')) return;
    if (!res.data.length) return empty(list, 'Inga förfrågningar än.');
    res.data.forEach(function (r) {
      list.appendChild(el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't', text: r.name + (r.company ? ' · ' + r.company : '') }),
          el('span', { class: 'm', text: [r.contact, r.topic, E.date(r.created_at)].filter(Boolean).join(' · ') }),
          r.message ? el('span', { class: 'x', text: r.message }) : null
        ]),
        el('div', { class: 'act' }, [
          r.handled ? E.pill('klart', 'Hanterad') : E.pill('mottaget', 'Ny'),
          button(r.handled ? 'Markera som ny' : 'Markera hanterad', async function () {
            if (ok(await db.from('contact_requests').update({ handled: !r.handled }).eq('id', r.id))) loadRequests();
          }),
          removeButton('förfrågan från ' + r.name, async function () {
            if (ok(await db.from('contact_requests').delete().eq('id', r.id))) loadRequests();
          })
        ])
      ]));
    });
  }

  // ---------- Ärenden
  async function loadTickets() {
    var list = $('tickets');
    var res = await db.from('tickets').select('*').order('created_at', { ascending: false }).limit(500);
    E.clear(list);
    if (!ok(res, 'Ärendena gick inte att läsa')) return;
    if (!res.data.length) return empty(list, 'Inga ärenden än.');
    res.data.forEach(function (t) {
      list.appendChild(el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't', text: t.title }),
          el('span', { class: 'm', text: [companyName(t.company_id), L.category[t.category], 'skickat ' + E.date(t.created_at)].join(' · ') }),
          t.description ? el('span', { class: 'x', text: t.description }) : null
        ]),
        el('div', { class: 'act' }, [
          select([['mottaget', 'Mottaget'], ['pagar', 'Pågår'], ['klart', 'Klart']], t.status, async function (v) {
            if (ok(await db.from('tickets').update({ status: v }).eq('id', t.id))) loadTickets();
          }, 'Status för ' + t.title),
          removeButton('ärendet ' + t.title, async function () {
            if (ok(await db.from('tickets').delete().eq('id', t.id))) loadTickets();
          })
        ])
      ]));
    });
  }

  // ---------- Accounted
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
    if (!accCustomers || !$('syncnow') || $('syncnow').hidden) return;
    var mapped = companies.filter(function (c) { return c.accounted_customer_id; }).length;
    $('accstatus').textContent = 'Kopplat till Accounted. ' + mapped + ' av ' + companies.length +
      ' kunder är kopplade till en kund där, och deras fakturor hämtas automatiskt varannan timme. Koppla kunder under fliken Kunder.';
  }
  function accName(id) {
    var c = (accCustomers || []).filter(function (x) { return x.id === id; })[0];
    return c ? c.name : (id ? 'kund ' + id.slice(0, 8) : '');
  }
  $('syncnow').addEventListener('click', async function () {
    var b = $('syncnow');
    b.disabled = true;
    b.textContent = 'Hämtar …';
    var res = await E.callFunction('accounted', { query: { action: 'sync' }, method: 'POST' });
    b.disabled = false;
    b.textContent = 'Hämta från Accounted';
    if (!res.ok) { E.notice(msg, 'Hämtningen misslyckades: ' + (res.data.error || 'okänt fel'), 'err'); return; }
    E.notice(msg, 'Hämtade ' + res.data.invoices + ' fakturor för ' + res.data.customers + ' kunder.', 'ok');
    loadInvoices();
  });

  // ---------- Företag och användare
  async function loadCompanies() {
    var res = await db.from('companies').select('*').order('name');
    if (!ok(res, 'Företagen gick inte att läsa')) return;
    companies = res.data;
    var list = $('companies');
    E.clear(list);
    if (!companies.length) empty(list, 'Inga företag än. Lägg till det första ovan.');
    companies.forEach(function (c) {
      var meta = [c.org_number || 'Inget org.nr angivet'];
      if (c.accounted_customer_id) meta.push('Accounted: ' + accName(c.accounted_customer_id));
      var li = el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't', text: c.name }),
          el('span', { class: 'm', text: meta.join(' · ') })
        ]),
        el('div', { class: 'act' }, [
          button('Ändra', function () { editCompany(li, c); }, 'ghost', 'Ändra ' + c.name),
          removeButton(c.name + ' och allt som hör till företaget', async function () {
            if (ok(await db.from('companies').delete().eq('id', c.id), 'Företaget gick inte att ta bort')) refreshAll();
          })
        ])
      ]);
      list.appendChild(li);
    });
    ['s-company', 'i-company', 'u-company'].forEach(function (id) { fillCompanySelect($(id)); });
    renderAccStatus();
  }
  function editCompany(li, c) {
    var name = input('text', c.name, { maxlength: '200', required: true });
    var org = input('text', c.org_number, { maxlength: '20' });
    var fields = [field('Företagsnamn', name), field('Org.nr', org)];
    var acc = null;
    if (accCustomers && accCustomers.length) {
      acc = select([['', 'Inte kopplad']].concat(accCustomers.map(function (a) {
        return [a.id, a.name + (a.org_number ? ' (' + a.org_number + ')' : '')];
      })), c.accounted_customer_id);
      fields.push(field('Kund i Accounted', acc));
    }
    editRow(li, fields, async function () {
      var upd = { name: name.value.trim(), org_number: org.value.trim() || null };
      if (acc) upd.accounted_customer_id = acc.value || null;
      var res = await db.from('companies').update(upd).eq('id', c.id);
      if (res.error && res.error.code === '23505') {
        E.notice(msg, 'Den kunden i Accounted är redan kopplad till ett annat företag.', 'err');
        return false;
      }
      if (!ok(res)) return false;
      refreshAll();
      return true;
    });
  }
  async function loadUsers() {
    var list = $('users');
    var res = await db.from('profiles').select('*').order('email');
    var roles = await db.from('user_roles').select('*');
    E.clear(list);
    if (!ok(res, 'Användarna gick inte att läsa') || !ok(roles, 'Rollerna gick inte att läsa')) return;
    var admins = roles.data.filter(function (r) { return r.role === 'admin'; }).map(function (r) { return r.user_id; });
    var opts = [['', 'Inget företag']].concat(companies.map(function (c) { return [c.id, c.name]; }));
    res.data.forEach(function (u) {
      list.appendChild(el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't', text: (u.full_name ? u.full_name + ' · ' : '') + (u.email || u.id) }),
          el('span', { class: 'm', text: u.company_id ? companyName(u.company_id) : 'Inte kopplad till något företag' })
        ]),
        el('div', { class: 'act' }, [
          admins.indexOf(u.id) !== -1 ? E.pill('pagar', 'Admin') : null,
          select(opts, u.company_id, async function (v) {
            if (ok(await db.from('profiles').update({ company_id: v || null }).eq('id', u.id))) loadUsers();
          }, 'Företag för ' + (u.email || 'användaren'))
        ])
      ]));
    });
  }
  $('companyform').addEventListener('submit', async function (e) {
    e.preventDefault();
    var f = e.target;
    var res = await db.from('companies').insert({ name: f.elements.name.value.trim(), org_number: f.elements.org_number.value.trim() || null });
    if (!ok(res)) return;
    f.reset();
    refreshAll();
  });
  $('inviteform').addEventListener('submit', async function (e) {
    e.preventDefault();
    var f = e.target, b = f.querySelector('button[type="submit"]');
    b.disabled = true;
    var res = await E.callFunction('invite-user', { body: {
      email: f.elements.email.value.trim(), full_name: f.elements.full_name.value.trim(), company_id: f.elements.company_id.value
    } });
    b.disabled = false;
    if (!res.ok) { E.notice($('invitemsg'), res.data.error || 'Inbjudan misslyckades.', 'err'); return; }
    E.notice($('invitemsg'), 'Inbjudan är skickad till ' + f.elements.email.value.trim() + '.', 'ok');
    f.reset();
    loadUsers();
  });

  // ---------- Drift
  var KINDS = [['hemsida', 'Hemsidan'], ['doman', 'Domän'], ['ssl', 'SSL'], ['backup', 'Säkerhetskopia'], ['annat', 'Övrigt']];
  async function loadServices() {
    var list = $('services');
    var res = await db.from('services').select('*').order('company_id').order('kind');
    E.clear(list);
    if (!ok(res, 'Driftstatusen gick inte att läsa')) return;
    if (!res.data.length) return empty(list, 'Inget upplagt än.');
    res.data.forEach(function (s) {
      var auto = s.auto_check && ['hemsida', 'doman', 'ssl'].indexOf(s.kind) !== -1;
      var li = el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't' }, [companyName(s.company_id) + ' · ' + (L.kind[s.kind] || s.kind),
            auto ? el('span', { class: 'tag', text: 'Automatisk' }) : null]),
          el('span', { class: 'm', text: [s.label, s.detail, s.renews_on ? 'förnyas ' + E.date(s.renews_on) : null].filter(Boolean).join(' · ') }),
          auto && s.checked_at ? el('span', { class: 'm', text: (s.check_message || '') + ' · kontrollerat ' + when(s.checked_at) }) : null
        ]),
        el('div', { class: 'act' }, [
          select([['ok', 'Fungerar'], ['varning', 'Behöver ses över'], ['nere', 'Nere']], s.status, async function (v) {
            if (ok(await db.from('services').update({ status: v }).eq('id', s.id))) loadServices();
          }, 'Status för ' + s.label),
          button('Ändra', function () { editService(li, s); }, 'ghost', 'Ändra ' + s.label),
          removeButton(s.label, async function () {
            if (ok(await db.from('services').delete().eq('id', s.id))) loadServices();
          })
        ])
      ]);
      list.appendChild(li);
    });
  }
  function editService(li, s) {
    var kind = select(KINDS, s.kind);
    var label = input('text', s.label, { maxlength: '200', required: true });
    var detail = input('text', s.detail, { maxlength: '200' });
    var renews = input('date', s.renews_on);
    var auto = el('input', { type: 'checkbox' });
    auto.checked = s.auto_check;
    editRow(li, [field('Typ', kind), field('Namn eller domän', label), field('Notering (syns för kunden)', detail),
      field('Förnyas', renews), field('Kontrollera automatiskt', auto)], async function () {
      var res = await db.from('services').update({
        kind: kind.value, label: label.value.trim(), detail: detail.value.trim() || null,
        renews_on: renews.value || null, auto_check: auto.checked
      }).eq('id', s.id);
      if (!ok(res)) return false;
      loadServices();
      return true;
    });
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
    await loadServices();
    // Kontrollera den nya raden direkt, så att status och datum syns utan att vänta en timme.
    await E.callFunction('check-services', { body: { id: res.data.id } });
    loadServices();
  });
  $('checknow').addEventListener('click', async function () {
    var b = $('checknow');
    b.disabled = true;
    b.textContent = 'Kontrollerar …';
    var res = await E.callFunction('check-services', { method: 'POST' });
    b.disabled = false;
    b.textContent = 'Kontrollera nu';
    if (!res.ok) { E.notice(msg, 'Kontrollen misslyckades: ' + (res.data.error || 'okänt fel'), 'err'); return; }
    E.notice(msg, 'Kontrollerade ' + res.data.checked + ' rader.', 'ok');
    loadServices();
  });

  // ---------- Fakturor
  async function loadInvoices() {
    var list = $('invoices');
    var res = await db.from('invoices').select('*').order('issued_on', { ascending: false }).limit(500);
    E.clear(list);
    if (!ok(res, 'Fakturorna gick inte att läsa')) return;
    if (!res.data.length) return empty(list, 'Inga fakturor än.');
    res.data.forEach(function (inv) {
      var st = E.invoiceState(inv);
      var fromAcc = inv.source === 'accounted';
      var amount = inv.total_inc_vat !== null && inv.total_inc_vat !== undefined
        ? E.money(inv.total_inc_vat) + ' inkl. moms' : E.money(inv.amount_ex_vat) + ' exkl. moms';
      var li = el('li', {}, [
        el('div', { class: 'main' }, [
          el('span', { class: 't' }, ['Nr ' + inv.number + ' · ' + companyName(inv.company_id),
            fromAcc ? el('span', { class: 'tag', text: 'Accounted' }) : null]),
          el('span', { class: 'm', text: [E.date(inv.issued_on), inv.due_date ? 'förfaller ' + E.date(inv.due_date) : null,
            inv.description, amount, fromAcc || inv.pdf_path ? 'PDF finns' : 'Ingen PDF'].filter(Boolean).join(' · ') })
        ]),
        el('div', { class: 'act' }, [
          E.pill(st.kind, st.text),
          fromAcc ? button('PDF', function () { E.openPdf('accounted', { action: 'pdf', id: inv.id }, msg); }, 'ghost', 'Öppna faktura ' + inv.number) : null,
          fromAcc ? null : button(inv.paid ? 'Markera obetald' : 'Markera betald', async function () {
            if (ok(await db.from('invoices').update({ paid: !inv.paid }).eq('id', inv.id))) loadInvoices();
          }),
          fromAcc ? null : button('Ändra', function () { editInvoice(li, inv); }, 'ghost', 'Ändra faktura ' + inv.number),
          fromAcc ? null : removeButton('faktura ' + inv.number, async function () {
            if (inv.pdf_path) await db.storage.from('invoices').remove([inv.pdf_path]);
            if (ok(await db.from('invoices').delete().eq('id', inv.id))) loadInvoices();
          })
        ])
      ]);
      list.appendChild(li);
    });
  }
  function editInvoice(li, inv) {
    var number = input('text', inv.number, { maxlength: '40', required: true });
    var issued = input('date', inv.issued_on, { required: true });
    var due = input('date', inv.due_date);
    var desc = input('text', inv.description, { maxlength: '200' });
    var amount = input('number', inv.amount_ex_vat, { min: '0', step: '0.01', required: true });
    editRow(li, [field('Fakturanr', number), field('Datum', issued), field('Förfaller', due), field('Avser', desc),
      field('Belopp exkl. moms', amount)], async function () {
      var res = await db.from('invoices').update({
        number: number.value.trim(), issued_on: issued.value, due_date: due.value || null,
        description: desc.value.trim() || null, amount_ex_vat: amount.value
      }).eq('id', inv.id);
      if (!ok(res)) return false;
      loadInvoices();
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
    loadInvoices();
  });

  async function refreshAll() {
    await loadCompanies();
    loadUsers(); loadServices(); loadInvoices(); loadTickets();
  }

  await loadCompanies();
  loadRequests(); loadTickets(); loadUsers(); loadServices(); loadInvoices();
  // Accounted-kunderna behövs för att visa vilka kunder som är kopplade.
  await loadAccounted();
  loadCompanies();
})();
