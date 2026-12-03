// Startsidan: meny, filter för kundcase, mjuk inglidning och kontaktformuläret.
(function () {
  'use strict';

  // Sidhuvudet får en skugga när man har skrollat förbi toppen.
  var header = document.querySelector('[data-header]');
  function onScroll() { if (header) header.classList.toggle('is-scrolled', window.scrollY > 8); }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Menyn på mobil.
  var toggle = document.querySelector('.menu-toggle');
  var nav = document.getElementById('huvudmeny');
  function setMenu(open) {
    if (!toggle || !nav) return;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    nav.classList.toggle('is-open', open);
    var label = toggle.querySelector('.menu-label');
    if (label) label.textContent = open ? 'Stäng' : 'Meny';
  }
  if (toggle && nav) {
    toggle.addEventListener('click', function () { setMenu(toggle.getAttribute('aria-expanded') !== 'true'); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') { setMenu(false); toggle.focus(); }
    });
    var wide = window.matchMedia('(min-width: 901px)');
    var close = function () { if (wide.matches) setMenu(false); };
    if (wide.addEventListener) wide.addEventListener('change', close); else if (wide.addListener) wide.addListener(close);
  }

  // Innehållet glider in när det kommer in i bild.
  var reveals = document.querySelectorAll('.reveal');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) {
    reveals.forEach(function (el) { el.classList.add('is-in'); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        io.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    reveals.forEach(function (el) { io.observe(el); });
  }

  // Filter för kundcase.
  var filter = 'alla';
  var cases = document.querySelectorAll('.case[data-group]');
  var buttons = document.querySelectorAll('[data-filter]');
  function drawFilter() {
    cases.forEach(function (c) { c.hidden = !(filter === 'alla' || c.getAttribute('data-group') === filter); });
    buttons.forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-filter') === filter ? 'true' : 'false'); });
  }
  buttons.forEach(function (b) {
    b.addEventListener('click', function () { filter = b.getAttribute('data-filter'); drawFilter(); });
  });
  // En länk till ett visst kundcase visar alla, så att det inte är dolt.
  document.querySelectorAll('a[href^="#case-"]').forEach(function (a) {
    a.addEventListener('click', function () { filter = 'alla'; drawFilter(); });
  });
  drawFilter();

  // Knappar som förväljer vad förfrågan gäller.
  var amne = document.getElementById('f-amne');
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-pick]');
    if (el && amne) amne.value = el.getAttribute('data-pick');
  });

  // Den fasta raden i mobilen göms medan någon skriver, så att den inte skymmer fälten.
  var cta = document.querySelector('.mobile-cta');
  if (cta) {
    document.addEventListener('focusin', function (e) { if (e.target.matches('input, textarea, select')) cta.classList.add('is-hidden'); });
    document.addEventListener('focusout', function () { cta.classList.remove('is-hidden'); });
    // Raden behövs inte när toppen av sidan eller kontaktdelen syns, där finns samma knappar redan.
    var watch = [document.querySelector('.hero'), document.getElementById('kontakt')].filter(Boolean);
    if (watch.length && 'IntersectionObserver' in window) {
      var seen = new Set();
      var obs = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting) seen.add(en.target); else seen.delete(en.target); });
        cta.classList.toggle('is-off', seen.size > 0);
      }, { rootMargin: '0px 0px -25% 0px' });
      watch.forEach(function (el) { obs.observe(el); });
    }
  }

  document.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = String(new Date().getFullYear()); });

  // Kampanjinnehåll visas bara under kampanjen, och ett meddelande visas när den är slut.
  var today = new Date().toISOString().slice(0, 10);
  document.querySelectorAll('[data-visa-till]').forEach(function (el) { if (today > el.getAttribute('data-visa-till')) el.hidden = true; });
  document.querySelectorAll('[data-visa-efter]').forEach(function (el) { el.hidden = !(today > el.getAttribute('data-visa-efter')); });

  // Varifrån besökaren kom (t.ex. ?utm_source=google). Läses bara från adressen, inget sparas i webbläsaren.
  var source = '';
  try {
    source = (new URLSearchParams(window.location.search).get('utm_source') || '').toLowerCase().replace(/[^a-z0-9åäö-]/g, '').slice(0, 20);
  } catch (err) { source = ''; }

  // Kontaktformuläret sparar förfrågan i databasen.
  var form = document.getElementById('kontaktform');
  if (!form) return;
  var status = document.getElementById('form-status');
  function say(text) { if (status) status.textContent = text; }

  // Databaskopplingen är stor, så den laddas först när någon börjar fylla i formuläret.
  // Det gör att sidan laddar snabbare för alla andra.
  var clientPromise = null;
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Kunde inte ladda ' + src)); };
      document.head.appendChild(s);
    });
  }
  function getClient() {
    if (window.EMIT && window.EMIT.client) return Promise.resolve(window.EMIT.client);
    if (!clientPromise) {
      // Formuläret loggar inte in någon, så kopplingen sparar ingenting i besökarens webbläsare.
      clientPromise = loadScript('/js/vendor/supabase.js')
        .then(function () { return loadScript('/js/config.js'); })
        .then(function () {
          var cfg = window.EMIT_CONFIG || {};
          if (!window.supabase || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) return null;
          var mem = {};
          return window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
            auth: {
              persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
              storage: {
                getItem: function (k) { return k in mem ? mem[k] : null; },
                setItem: function (k, v) { mem[k] = v; },
                removeItem: function (k) { delete mem[k]; }
              }
            }
          });
        })
        .catch(function (err) { clientPromise = null; throw err; });
    }
    return clientPromise;
  }
  form.addEventListener('focusin', function () { getClient().catch(function () {}); });

  // Robotar fyller i allt direkt. En människa hinner inte skicka inom tre sekunder.
  var loadedAt = Date.now();

  // Dolt fält som bara robotar fyller i.
  var trap = document.createElement('input');
  trap.type = 'text'; trap.name = 'website'; trap.tabIndex = -1; trap.autocomplete = 'off';
  trap.setAttribute('aria-hidden', 'true');
  trap.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0';
  form.appendChild(trap);

  // Förfrågningar från kampanjsidan och från annonser märks, så att de syns i adminen.
  function topicFor(value) {
    var t = value;
    if (form.hasAttribute('data-kampanj')) t += ' – kampanj';
    if (source) t += ' (' + source + ')';
    return t.slice(0, 100);
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var f = form.elements;
    if (trap.value || Date.now() - loadedAt < 3000) { form.reset(); say('Tack! Vi har tagit emot er förfrågan och hör av oss.'); return; }
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    say('Skickar …');
    var res;
    try {
      var client = await getClient();
      if (!client) throw new Error('Ingen databaskoppling');
      res = await client.from('contact_requests').insert({
        name: f.namn.value.trim(), company: f.foretag.value.trim() || null, contact: f.kontakt.value.trim(),
        topic: topicFor(f.amne.value), message: f.meddelande.value.trim() || null
      });
    } catch (err) {
      res = { error: err };
    }
    btn.disabled = false;
    if (res.error) { say('Det gick inte att skicka just nu. Ring 070-846 91 39 eller mejla support@em-it.se.'); return; }
    form.reset();
    say('Tack! Vi har tagit emot er förfrågan och hör av oss.');
  });
})();
