// Mina sidor: det kunden ser efter inloggning.
(async function () {
  var E = window.EMIT, el = E.el, L = E.LABELS;
  var $ = function (id) { return document.getElementById(id); };
  var msg = $('msg');
  if (!E.client) {
    E.notice(msg, 'Mina sidor fungerar inte just nu. Ring 070-846 91 39 så hjälper vi er.', 'err');
    return;
  }
  var session = await E.requireSession();
  if (!session) return;
  $('logout').addEventListener('click', E.signOut);
  var db = E.client;

  var me = await E.loadMe(session.user.id);
  if (me.error) { E.notice(msg, 'Det gick inte att läsa ert konto. Försök igen om en stund.', 'err'); return; }
  if (me.isAdmin) $('adminlink').hidden = false;

  // Admin kan se Mina sidor precis som en kund ser dem: portal.html?kund=<företagets id>.
  // Det är bara utseendet; databasens regler avgör vad som faktiskt går att läsa.
  var previewId = me.isAdmin ? new URLSearchParams(window.location.search).get('kund') : null;
  var preview = !!previewId;
  var companyId = preview ? previewId : (me.profile && me.profile.company_id);
  // Admin utan eget kundföretag har inget att se här: direkt till adminvyn.
  if (!companyId && me.isAdmin) { window.location.replace('admin.html'); return; }
  if (!companyId) {
    E.notice(msg, me.isAdmin
      ? 'Du är inloggad som admin och har inget eget kundföretag. Öppna en kund i Admin och välj Visa som kunden för att se deras Mina sidor.'
      : 'Ert konto är inte kopplat till något företag än. Hör av er till oss så ordnar vi det.');
    return;
  }

  var compRes = await db.from('companies').select('*').eq('id', companyId).maybeSingle();
  if (compRes.error || !compRes.data) { E.notice(msg, 'Det gick inte att läsa ert företag. Försök igen om en stund.', 'err'); return; }
  var company = compRes.data;
  $('who').textContent = company.name;
  document.title = 'Mina sidor för ' + company.name + ' | EM-IT';

  if (preview) {
    var bn = $('preview');
    bn.hidden = false;
    bn.appendChild(el('p', {}, ['Du ser Mina sidor som ', el('strong', { text: company.name }), ' ser dem. Inget kan skickas härifrån.']));
    bn.appendChild(el('a', { class: 'btn small', href: 'admin.html#kund/' + companyId, text: 'Tillbaka till kundkortet' }));
    $('newbtn').hidden = true;
  }

  var first = !preview && me.profile && me.profile.full_name ? me.profile.full_name.trim().split(/\s+/)[0] : '';
  $('hello-title').textContent = 'Hej ' + (first || company.name) + '!';
  $('content').hidden = false;

  var data = { services: [], tickets: [], messages: [], agreements: [], events: [], invoices: [], people: [] };
  var failed = {};
  var openTickets = {};

  function take(name, res) {
    failed[name] = !!res.error;
    data[name] = res.error ? [] : (res.data || []);
  }

  async function loadAll() {
    var r = await Promise.all([
      db.from('services').select('*').eq('company_id', companyId).order('kind'),
      db.from('tickets').select('*').eq('company_id', companyId).order('created_at', { ascending: false }),
      db.from('ticket_messages').select('*').eq('company_id', companyId).eq('internal', false).order('created_at'),
      db.from('agreements').select('*').eq('company_id', companyId).order('created_at'),
      db.from('company_events').select('*').eq('company_id', companyId).eq('visible', true).order('happened_on', { ascending: false }).limit(200),
      db.from('invoices').select('*').eq('company_id', companyId).order('issued_on', { ascending: false }),
      db.from('profiles').select('id, email, full_name').eq('company_id', companyId).order('email')
    ]);
    ['services', 'tickets', 'messages', 'agreements', 'events', 'invoices', 'people'].forEach(function (n, i) { take(n, r[i]); });
  }

  async function loadTickets() {
    var r = await Promise.all([
      db.from('tickets').select('*').eq('company_id', companyId).order('created_at', { ascending: false }),
      db.from('ticket_messages').select('*').eq('company_id', companyId).eq('internal', false).order('created_at')
    ]);
    take('tickets', r[0]); take('messages', r[1]);
    renderTickets(); renderGlance(); renderDone();
  }

  function errorLine(list, text) { list.appendChild(el('li', {}, [el('p', { class: 'notice err', text: text })])); }

  // ---------- Översikten högst upp: hemsidan, ärenden och fakturor
  function invoiceAmount(inv) {
    if (inv.remaining !== null && inv.remaining !== undefined && inv.status !== 'paid') return Number(inv.remaining);
    if (inv.total_inc_vat !== null && inv.total_inc_vat !== undefined) return Number(inv.total_inc_vat);
    return Number(inv.amount_ex_vat || 0);
  }
  function tile(href, kind, label, value, detail) {
    return el('a', { class: 'tile', href: href }, [
      el('span', { class: 'tile-k', text: label }),
      el('strong', { class: 'tile-v' }, [el('span', { class: 'dot dot-' + kind, 'aria-hidden': 'true' }), value]),
      el('span', { class: 'tile-d', text: detail })
    ]);
  }
  function renderGlance() {
    var box = $('glance');
    E.clear(box);

    var s = data.services;
    var down = s.filter(function (x) { return x.status === 'nere'; }).length;
    var warn = s.filter(function (x) { return x.status === 'varning'; }).length;
    var checked = s.map(function (x) { return x.checked_at; }).filter(Boolean).sort().pop();
    var sKind = !s.length ? 'ingen' : (down ? 'nere' : (warn ? 'varning' : 'ok'));
    var sText = !s.length ? 'Inte upplagt än' : (down ? (down === 1 ? 'En sak är nere' : down + ' saker är nere')
      : (warn ? (warn === 1 ? 'En sak behöver ses över' : warn + ' saker behöver ses över') : 'Allt fungerar'));
    var sDetail = checked ? 'Kontrollerat ' + E.when(checked) : (s.length ? 'Vi håller koll åt er' : 'Visas när vi har lagt upp er hemsida');
    box.appendChild(tile('#drift', sKind, 'Hemsidan', sText, sDetail));

    var open = data.tickets.filter(function (t) { return t.status !== 'klart'; });
    var active = open.filter(function (t) { return t.status === 'pagar'; }).length;
    var answered = open.filter(function (t) { return !E.waitingForUs(t, data.messages) && t.status !== 'mottaget'; });
    var tKind = open.length ? 'varning' : 'ok';
    var tText = open.length ? (open.length === 1 ? 'Ett öppet ärende' : open.length + ' öppna ärenden') : 'Inga öppna ärenden';
    var tDetail = !open.length ? 'Skicka ett nytt när ni behöver hjälp'
      : (active ? (open.length === 1 ? 'Vi arbetar med det just nu' : (active === 1 ? 'Vi arbetar med ett av dem just nu' : 'Vi arbetar med ' + active + ' av dem just nu'))
        : (open.length === 1 ? 'Vi har tagit emot det' : 'Vi har tagit emot dem'));
    if (open.length && answered.length && !active) tDetail = 'Vi har svarat, se ärendet';
    box.appendChild(tile('#arenden', tKind, 'Ärenden', tText, tDetail));

    var unpaid = data.invoices.filter(function (inv) {
      var st = E.invoiceState(inv).kind;
      return st === 'obetald' || st === 'nere';
    });
    var overdue = unpaid.filter(function (inv) { return E.invoiceState(inv).kind === 'nere'; });
    var sum = unpaid.reduce(function (a, inv) { return a + invoiceAmount(inv); }, 0);
    var nextDue = unpaid.map(function (inv) { return inv.due_date; }).filter(Boolean).sort()[0];
    var iKind = !data.invoices.length ? 'ingen' : (overdue.length ? 'nere' : (unpaid.length ? 'varning' : 'ok'));
    var iText = !data.invoices.length ? 'Inga fakturor än' : (unpaid.length ? E.money(sum) + ' att betala' : 'Inget att betala');
    var iDetail = overdue.length ? (overdue.length === 1 ? 'En faktura har förfallit' : overdue.length + ' fakturor har förfallit')
      : (nextDue ? 'Förfaller ' + E.date(nextDue) : (data.invoices.length ? 'Alla fakturor är betalda' : 'Visas här när vi skickar en'));
    box.appendChild(tile('#fakturor', iKind, 'Fakturor', iText, iDetail));
  }

  // ---------- Hemsidan och driften
  function renderServices() {
    var list = $('services');
    E.clear(list);
    if (failed.services) return errorLine(list, 'Statusen gick inte att läsa just nu.');
    if (!data.services.length) {
      list.appendChild(el('li', { class: 'empty', text: 'Här visas status för er hemsida, domän och SSL när vi har lagt upp dem. Vi kontrollerar dem automatiskt varje timme.' }));
      return;
    }
    data.services.forEach(function (s) {
      var auto = s.auto_check && ['hemsida', 'doman', 'ssl'].indexOf(s.kind) !== -1;
      var isSite = s.kind === 'hemsida' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s.label);
      var name = isSite ? el('a', { href: 'https://' + s.label, target: '_blank', rel: 'noopener', text: s.label }) : el('span', { text: s.label });
      var lines = [L.service[s.status] || s.status];
      // "exempel.se är registrerad" säger samma sak som datumet, så visa bara datumet då.
      if (auto && s.check_message && !(s.kind === 'doman' && s.renews_on && / är registrerad$/.test(s.check_message))) lines.push(s.check_message);
      if (s.renews_on) lines.push((s.kind === 'doman' ? 'Registrerad till ' : 'Förnyas ') + E.date(s.renews_on));
      if (s.detail) lines.push(s.detail);
      lines = lines.map(function (x) { return String(x).trim().replace(/\.+$/, ''); }).filter(Boolean);
      list.appendChild(el('li', { class: 'svc' }, [
        el('span', { class: 'dot dot-' + s.status, 'aria-hidden': 'true' }),
        el('div', {}, [
          el('p', { class: 'svc-t' }, [(L.kind[s.kind] || s.kind) + ' ', name]),
          el('p', { class: 'svc-d', text: lines.join('. ') + '.' }),
          auto && s.checked_at ? el('p', { class: 'svc-m', text: 'Kontrollerat ' + E.when(s.checked_at) }) : null
        ])
      ]));
    });
  }

  // ---------- Ärenden med svar
  // Egna meddelanden heter "Ni", en kollegas visas med namn.
  function who(userId, name) {
    if (userId && userId === session.user.id) return 'Ni';
    var p = data.people.filter(function (x) { return x.id === userId; })[0];
    return (p && (p.full_name || p.email)) || name || 'Ni';
  }
  function replyForm(t) {
    var id = 'r-' + t.id;
    var ta = el('textarea', { id: id, rows: '3', maxlength: '4000', required: true });
    var b = el('button', { class: 'btn', type: 'submit', text: t.status === 'klart' ? 'Skicka och öppna ärendet igen' : 'Skicka svar' });
    var note = el('div');
    var f = el('form', { class: 'reply' }, [
      el('label', { for: id, text: t.status === 'klart' ? 'Behöver ni mer hjälp med det här?' : 'Svara eller lägg till mer information' }),
      ta, el('div', { class: 'row-actions' }, [b]), note
    ]);
    f.addEventListener('submit', async function (e) {
      e.preventDefault();
      var body = ta.value.trim();
      if (!body) { ta.focus(); return; }
      b.disabled = true;
      var res = await db.from('ticket_messages').insert({ ticket_id: t.id, body: body });
      b.disabled = false;
      if (res.error) { E.notice(note, 'Svaret gick inte att skicka. Försök igen.', 'err'); return; }
      openTickets[t.id] = true;
      await loadTickets();
    });
    return f;
  }
  function renderTickets() {
    var box = $('tickets');
    E.clear(box);
    if (failed.tickets) { box.appendChild(el('p', { class: 'notice err', text: 'Ärendena gick inte att läsa just nu.' })); return; }
    if (!data.tickets.length) {
      box.appendChild(el('p', { class: 'empty', text: 'Inga ärenden än. Vill ni ändra något på hemsidan eller behöver hjälp med IT:n? Skapa ett ärende så svarar vi här.' }));
      return;
    }
    var order = { mottaget: 0, pagar: 0, klart: 1 };
    var sorted = data.tickets.slice().sort(function (a, b) {
      return (order[a.status] - order[b.status]) || (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at);
    });
    sorted.forEach(function (t) {
      var msgs = data.messages.filter(function (m) { return m.ticket_id === t.id; });
      var last = msgs[msgs.length - 1];
      var meta = [L.category[t.category] || t.category, 'skickat ' + E.date(t.created_at)];
      if (last) meta.push((last.from_staff ? 'svar från oss ' : 'ert senaste svar ') + E.when(last.created_at));
      var d = el('details', { class: 'ticket' + (t.status === 'klart' ? ' done' : '') });
      if (openTickets[t.id]) d.open = true;
      d.addEventListener('toggle', function () { openTickets[t.id] = d.open; });
      d.appendChild(el('summary', {}, [
        el('span', { class: 'ticket-main' }, [el('span', { class: 't', text: t.title }), el('span', { class: 'm', text: meta.join(' · ') })]),
        el('span', { class: 'ticket-tags' }, [
          last && last.from_staff && t.status !== 'klart' ? el('span', { class: 'tag-wait', text: 'Svar från oss' }) : null,
          E.pill(t.status, L.status[t.status] || t.status)
        ])
      ]));
      var thread = el('ol', { class: 'thread' });
      if (t.description) thread.appendChild(E.messageItem({ from_staff: false, internal: false, body: t.description, created_at: t.created_at,
        author_name: who(t.created_by, null) }));
      msgs.forEach(function (m) {
        thread.appendChild(E.messageItem(m.from_staff ? m : Object.assign({}, m, { author_name: who(m.author_id, m.author_name) })));
      });
      var body = el('div', { class: 'ticket-body' });
      if (thread.children.length) body.appendChild(thread);
      else body.appendChild(el('p', { class: 'fine', text: 'Vi har tagit emot ärendet. Svaren syns här.' }));
      body.appendChild(preview ? el('p', { class: 'fine', text: 'Svar kan inte skickas i förhandsvisningen.' }) : replyForm(t));
      d.appendChild(body);
      box.appendChild(d);
    });
  }

  var form = $('ticketform'), newbtn = $('newbtn');
  function toggleForm(show) {
    form.hidden = !show;
    newbtn.setAttribute('aria-expanded', show ? 'true' : 'false');
    if (show) form.elements.title.focus();
  }
  newbtn.addEventListener('click', function () { toggleForm(form.hidden); });
  $('cancelticket').addEventListener('click', function () { form.reset(); toggleForm(false); newbtn.focus(); });
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (preview) return;
    var title = form.elements.title.value.trim();
    if (!title) { form.elements.title.focus(); return; }
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    var res = await db.from('tickets').insert({
      company_id: companyId, created_by: session.user.id,
      category: form.elements.category.value, title: title,
      description: form.elements.description.value.trim() || null
    });
    btn.disabled = false;
    if (res.error) { E.notice($('ticketmsg'), 'Ärendet gick inte att skicka. Försök igen.', 'err'); return; }
    E.notice($('ticketmsg'), '');
    form.reset();
    toggleForm(false);
    E.notice(msg, 'Tack! Vi har fått ert ärende och svarar här på Mina sidor.', 'ok');
    await loadTickets();
  });

  // ---------- Det här har vi gjort: arbetsloggen plus avslutade ärenden
  var showAllDone = false;
  function renderDone() {
    var list = $('done'), more = $('moredone');
    E.clear(list);
    if (failed.events) { errorLine(list, 'Loggen gick inte att läsa just nu.'); more.hidden = true; return; }
    var items = data.events.map(function (ev) { return { date: ev.happened_on, title: ev.title, body: ev.body }; })
      .concat(data.tickets.filter(function (t) { return t.status === 'klart'; }).map(function (t) {
        return { date: (t.updated_at || t.created_at).slice(0, 10), title: 'Klart: ' + t.title, body: null };
      }))
      .sort(function (a, b) { return b.date.localeCompare(a.date); });
    if (!items.length) {
      list.appendChild(el('li', { class: 'empty', text: 'Här samlar vi det vi gör åt er, till exempel ändringar på hemsidan, uppdateringar och avslutade ärenden.' }));
      more.hidden = true;
      return;
    }
    var limit = showAllDone ? items.length : 6;
    items.slice(0, limit).forEach(function (it) {
      list.appendChild(el('li', {}, [
        el('time', { datetime: it.date, text: E.date(it.date) }),
        el('span', { class: 't', text: it.title }),
        it.body ? el('p', { class: 'x', text: it.body }) : null
      ]));
    });
    more.hidden = items.length <= 6 || showAllDone;
  }
  $('moredone').addEventListener('click', function () { showAllDone = true; renderDone(); });

  // ---------- Avtal
  function renderAgreements() {
    var box = $('agreements');
    E.clear(box);
    if (failed.agreements) { box.appendChild(el('p', { class: 'notice err', text: 'Avtalet gick inte att läsa just nu.' })); return; }
    if (!data.agreements.length) {
      box.appendChild(el('p', { class: 'empty', text: 'Här visas ert avtal och vad som ingår när vi har lagt in det.' }));
      return;
    }
    data.agreements.forEach(function (a) {
      var inc = (a.includes || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      box.appendChild(el('div', { class: 'agreement' }, [
        el('h3', { text: a.name }),
        a.monthly_price !== null && a.monthly_price !== undefined
          ? el('p', { class: 'price' }, [E.money(a.monthly_price) + '/mån ', el('small', { text: 'exkl. moms' })]) : null,
        a.starts_on ? el('p', { class: 'fine', text: 'Sedan ' + E.date(a.starts_on) }) : null,
        inc.length ? el('ul', { class: 'includes' }, inc.map(function (x) { return el('li', { text: x }); })) : null,
        a.note ? el('p', { class: 'fine', text: a.note }) : null
      ]));
    });
  }

  // ---------- Fakturor
  var showAllInv = false;
  function renderInvoices() {
    var list = $('invoices'), more = $('moreinv');
    E.clear(list);
    if (failed.invoices) { errorLine(list, 'Fakturorna gick inte att läsa just nu.'); more.hidden = true; return; }
    if (!data.invoices.length) {
      list.appendChild(el('li', { class: 'empty', text: 'Inga fakturor än.' }));
      more.hidden = true;
      return;
    }
    var limit = showAllInv ? data.invoices.length : 5;
    data.invoices.slice(0, limit).forEach(function (inv) {
      var st = E.invoiceState(inv);
      var file = null;
      var label = 'Öppna faktura ' + inv.number + ' som PDF';
      if (inv.source === 'accounted') {
        file = el('button', { class: 'btn small ghost', type: 'button', text: 'PDF', 'aria-label': label,
          onclick: function () { E.openPdf('accounted', { action: 'pdf', id: inv.id }, msg); } });
      } else if (inv.pdf_path) {
        file = el('button', { class: 'btn small ghost', type: 'button', text: 'PDF', 'aria-label': label,
          onclick: async function () {
            // Tidsbegränsad länk: filen ligger i privat lagring.
            var signed = await db.storage.from('invoices').createSignedUrl(inv.pdf_path, 60);
            if (signed.error) { E.notice(msg, 'Fakturan gick inte att öppna.', 'err'); return; }
            window.location.assign(signed.data.signedUrl);
          } });
      }
      var amount = inv.total_inc_vat !== null && inv.total_inc_vat !== undefined ? inv.total_inc_vat : inv.amount_ex_vat;
      list.appendChild(el('li', { class: 'inv' }, [
        el('div', {}, [
          el('span', { class: 't', text: 'Faktura ' + inv.number }),
          el('span', { class: 'm', text: [E.date(inv.issued_on), inv.due_date && st.kind !== 'betald' ? 'förfaller ' + E.date(inv.due_date) : null, inv.description].filter(Boolean).join(' · ') })
        ]),
        el('div', { class: 'inv-r' }, [el('span', { class: 'amt', text: E.money(amount) }), E.pill(st.kind, st.text), file])
      ]));
    });
    more.hidden = data.invoices.length <= 5 || showAllInv;
  }
  $('moreinv').addEventListener('click', function () { showAllInv = true; renderInvoices(); });

  // ---------- Företagets uppgifter och vilka som kan logga in
  function renderCompany() {
    var dl = $('orginfo');
    E.clear(dl);
    [['Företag', company.name], ['Org.nr', company.org_number], ['Kontaktperson', company.contact_name], ['Telefon', company.phone],
      ['E-post', company.email], ['Adress', company.address], ['Hemsida', company.website]].forEach(function (row) {
      if (!row[1]) return;
      dl.appendChild(el('dt', { text: row[0] }));
      dl.appendChild(el('dd', { text: row[1] }));
    });
    var list = $('people');
    E.clear(list);
    if (failed.people) return errorLine(list, 'Listan gick inte att läsa just nu.');
    if (!data.people.length) { list.appendChild(el('li', { class: 'fine', text: 'Ingen än.' })); return; }
    data.people.forEach(function (p) {
      list.appendChild(el('li', { text: p.full_name ? p.full_name + ' (' + (p.email || '') + ')' : (p.email || '') }));
    });
  }

  await loadAll();
  renderGlance(); renderServices(); renderTickets(); renderDone(); renderAgreements(); renderInvoices(); renderCompany();
  // Öppna ett ärende direkt om adressen pekar på det, t.ex. från en länk i ett mejl.
  var hash = window.location.hash.match(/^#arende-([0-9a-f-]{36})$/);
  if (hash) { openTickets[hash[1]] = true; renderTickets(); $('arenden').scrollIntoView(); }
})();
