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

  document.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = String(new Date().getFullYear()); });

  // Kontaktformuläret sparar förfrågan i databasen.
  var form = document.getElementById('kontaktform');
  if (!form) return;
  var status = document.getElementById('form-status');
  function say(text) { if (status) status.textContent = text; }
  // Dolt fält som bara robotar fyller i.
  var trap = document.createElement('input');
  trap.type = 'text'; trap.name = 'website'; trap.tabIndex = -1; trap.autocomplete = 'off';
  trap.setAttribute('aria-hidden', 'true');
  trap.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0';
  form.appendChild(trap);
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var E = window.EMIT, f = form.elements;
    if (!E || !E.client) { say('Formuläret är inte kopplat än, så inget har skickats. Ring eller mejla oss så länge.'); return; }
    if (trap.value) { form.reset(); say('Tack! Vi har tagit emot er förfrågan och hör av oss.'); return; }
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    say('Skickar …');
    var res;
    try {
      res = await E.client.from('contact_requests').insert({
        name: f.namn.value.trim(), company: f.foretag.value.trim() || null, contact: f.kontakt.value.trim(),
        topic: f.amne.value, message: f.meddelande.value.trim() || null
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
