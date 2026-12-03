// Läser en blivande kunds hemsida och hämtar det som står där: namn, telefon, e-post, adress och org.nr.
// Används av guiden "Lägg till en kund" i admin. Bara för admin, och bara vanliga domännamn.
//   POST { site: "exempel.se" }  ->  { host, domain, found: {...}, pages: [...], personal_number_skipped }
import { corsHeaders, getCaller, json } from "./common.ts";
import { hostOf, merge, parsePage, registrable, type Found } from "./parse.ts";

const UA = "EM-IT kunduppgifter (+https://em-it.se)";
const MAX_BYTES = 1_500_000;

async function getPage(url: string): Promise<{ html: string; url: string } | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { redirect: "follow", signal: ctrl.signal, headers: { "User-Agent": UA, Accept: "text/html" } });
    // Följ bara omdirigeringar som stannar på ett vanligt domännamn över https.
    const final = new URL(r.url || url);
    if (final.protocol !== "https:" || !hostOf(final.hostname)) { await r.body?.cancel(); return null; }
    if (!r.ok || !/html/i.test(r.headers.get("content-type") ?? "text/html")) { await r.body?.cancel(); return null; }
    const reader = r.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    await reader.cancel().catch(() => {});
    const buf = new Uint8Array(size);
    let o = 0;
    for (const c of chunks) { buf.set(c.subarray(0, Math.min(c.length, size - o)), o); o += c.length; if (o >= size) break; }
    return { html: new TextDecoder().decode(buf), url: final.href };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Fel metod." }, 405);

  const caller = await getCaller(req);
  if (!caller.isAdmin) return json(req, { error: "Bara för EM-IT." }, 403);

  let body: { site?: string };
  try { body = await req.json(); } catch { return json(req, { error: "Ogiltig förfrågan." }, 400); }
  const host = hostOf(String(body.site ?? "").slice(0, 300));
  if (!host) return json(req, { error: "Skriv en adress som exempel.se." }, 400);

  const pages: string[] = [];
  let found: Found = {};
  let personal = false;

  // Startsidan, och www-varianten om den första inte svarar.
  const tries = host.startsWith("www.") ? [host, host.slice(4)] : [host, "www." + host];
  let first: { html: string; url: string } | null = null;
  for (const h of tries) {
    first = await getPage(`https://${h}/`);
    if (first) break;
  }
  if (!first) {
    return json(req, { host, domain: registrable(host), reachable: false, found, pages, personal_number_skipped: false });
  }
  const home = parsePage(first.html, first.url);
  pages.push(first.url);
  found = home.found;
  personal = home.personalNumberSkipped;

  // Kontaktsidan, om något fortfarande saknas.
  const missing = !found.phone || !found.email || !found.address || !found.org_number;
  if (missing && home.contactUrl && hostOf(new URL(home.contactUrl).hostname)) {
    const c = await getPage(home.contactUrl);
    if (c) {
      const more = parsePage(c.html, c.url);
      // Namnet tas från startsidan; kontaktsidans titel är ofta bara "Kontakt".
      found = merge(found, { ...more.found, name: undefined });
      personal = personal || more.personalNumberSkipped;
      pages.push(c.url);
    }
  }

  return json(req, { host: new URL(first.url).hostname, domain: registrable(new URL(first.url).hostname), reachable: true, found, pages, personal_number_skipped: personal });
});
