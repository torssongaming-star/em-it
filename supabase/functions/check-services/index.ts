// Kontrollerar kundernas hemsidor, domäner och certifikat och sparar resultatet.
// Körs varje timme av databasens schemaläggare, och när admin klickar på "Kontrollera nu".
import { corsHeaders, getCaller, json, service } from "./common.ts";

type Service = {
  id: string;
  kind: "hemsida" | "doman" | "ssl" | "backup" | "annat";
  label: string;
  status: string;
  renews_on: string | null;
  auto_check: boolean;
};
type Result = { status?: "ok" | "varning" | "nere"; renews_on?: string | null; check_message: string };

const DAY = 24 * 60 * 60 * 1000;
const UA = "EM-IT driftkontroll (+https://em-it.se)";

// "https://www.exempel.se/sida" -> "www.exempel.se"
function hostOf(label: string): string | null {
  const s = label.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[/?#\s]/)[0].replace(/:\d+$/, "");
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}
// "www.exempel.se" -> "exempel.se" (räcker för .se, .nu, .com och liknande)
function registrable(host: string): string {
  const p = host.split(".");
  return p.length > 2 ? p.slice(-2).join(".") : host;
}
function daysUntil(iso: string): number {
  return Math.floor((new Date(iso).getTime() - Date.now()) / DAY);
}
function sv(n: number, d = 1): string {
  return n.toLocaleString("sv-SE", { maximumFractionDigits: d });
}
async function timedFetch(url: string, ms: number, init: RequestInit = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, headers: { "User-Agent": UA, ...(init.headers ?? {}) } });
  } finally {
    clearTimeout(t);
  }
}

async function checkWebsite(host: string): Promise<Result> {
  const start = performance.now();
  try {
    const r = await timedFetch(`https://${host}/`, 15000, { redirect: "follow" });
    await r.body?.cancel();
    const secs = (performance.now() - start) / 1000;
    if (r.status >= 500) return { status: "nere", check_message: `Svarar med fel (HTTP ${r.status})` };
    if (r.status >= 400) return { status: "varning", check_message: `Svarar med HTTP ${r.status}` };
    if (secs > 4) return { status: "varning", check_message: `Svarar långsamt (${sv(secs)} s)` };
    return { status: "ok", check_message: `Svarar på ${sv(secs)} s` };
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/abort/i.test(msg)) return { status: "nere", check_message: "Svarar inte (inget svar på 15 s)" };
    if (/certificate|tls|ssl/i.test(msg)) return { status: "nere", check_message: "Certifikatfel, sidan går inte att öppna säkert" };
    return { status: "nere", check_message: "Svarar inte" };
  }
}

async function rdapExpiry(domain: string): Promise<string | null> {
  const tld = domain.split(".").pop();
  const sources = tld === "se" || tld === "nu"
    ? [`https://rdap.iis.se/domain/${domain}`, `https://rdap.org/domain/${domain}`]
    : [`https://rdap.org/domain/${domain}`];
  for (const url of sources) {
    try {
      const r = await timedFetch(url, 10000, { headers: { Accept: "application/rdap+json, application/json" } });
      if (!r.ok) { await r.body?.cancel(); continue; }
      const data = await r.json();
      const ev = (data.events ?? []).find((e: { eventAction?: string }) => e.eventAction === "expiration");
      if (ev?.eventDate) return ev.eventDate;
    } catch { /* prova nästa källa */ }
  }
  return null;
}

// Internetstiftelsens whois (port 43), för .se och .nu när RDAP inte ger något svar.
async function whoisExpiry(domain: string): Promise<string | null> {
  const tld = domain.split(".").pop();
  if (tld !== "se" && tld !== "nu") return null;
  let conn: Deno.TcpConn | null = null;
  const timer = setTimeout(() => { try { conn?.close(); } catch { /* redan stängd */ } }, 10000);
  try {
    conn = await Deno.connect({ hostname: "whois.iis.se", port: 43 });
    await conn.write(new TextEncoder().encode(`${domain}\r\n`));
    const chunks: Uint8Array[] = [];
    const buf = new Uint8Array(4096);
    for (let i = 0; i < 64; i++) {
      const n = await conn.read(buf);
      if (n === null) break;
      chunks.push(buf.slice(0, n));
    }
    const text = new TextDecoder().decode(new Uint8Array(chunks.flatMap((c) => [...c])));
    const m = text.match(/^expires:\s*(\d{4}-\d{2}-\d{2})/im);
    return m ? `${m[1]}T00:00:00Z` : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    try { conn?.close(); } catch { /* redan stängd */ }
  }
}

async function checkDomain(host: string, current: string | null): Promise<Result> {
  const domain = registrable(host);
  const exp = (await rdapExpiry(domain)) ?? (await whoisExpiry(domain));
  if (!exp) {
    return { renews_on: current, check_message: "Utgångsdatum kunde inte hämtas automatiskt" };
  }
  const days = daysUntil(exp);
  const date = exp.slice(0, 10);
  if (days < 0) return { status: "nere", renews_on: date, check_message: `${domain} har gått ut` };
  if (days <= 30) return { status: "varning", renews_on: date, check_message: `${domain} går ut om ${days} dagar` };
  return { status: "ok", renews_on: date, check_message: `${domain} är registrerad` };
}

// Senaste certifikatets slutdatum, från de offentliga certifikatloggarna (crt.sh).
async function certExpiry(host: string): Promise<string | null> {
  try {
    const r = await timedFetch(`https://crt.sh/?q=${encodeURIComponent(host)}&output=json&exclude=expired&deduplicate=Y`, 20000);
    if (!r.ok) { await r.body?.cancel(); return null; }
    const rows: { name_value?: string; not_after?: string }[] = await r.json();
    const parent = host.split(".").slice(1).join(".");
    const names = new Set([host, `*.${parent}`]);
    let best: string | null = null;
    for (const row of rows) {
      const covers = (row.name_value ?? "").split("\n").some((n) => names.has(n.trim().toLowerCase()));
      if (covers && row.not_after && (!best || row.not_after > best)) best = row.not_after;
    }
    return best ? `${best}Z`.replace(/Z+$/, "Z") : null;
  } catch {
    return null;
  }
}

async function checkSsl(host: string, current: string | null): Promise<Result> {
  const site = await checkWebsite(host);
  if (site.status === "nere") {
    return { status: "nere", renews_on: current, check_message: site.check_message.startsWith("Certifikatfel") ? site.check_message : "Kunde inte kontrollera certifikatet, sidan svarar inte" };
  }
  const exp = await certExpiry(host);
  if (!exp) return { status: "ok", renews_on: current, check_message: "Certifikatet är giltigt" };
  const days = daysUntil(exp);
  const date = exp.slice(0, 10);
  if (days <= 7) return { status: "varning", renews_on: date, check_message: `Certifikatet går ut om ${days} dagar` };
  return { status: "ok", renews_on: date, check_message: "Certifikatet är giltigt och förnyas automatiskt" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });

  const caller = await getCaller(req);
  if (!caller.isAdmin && !caller.isCron) return json(req, { error: "Bara för EM-IT." }, 403);

  let onlyId: string | null = null;
  if (req.method === "POST") {
    try { onlyId = (await req.json())?.id ?? null; } catch { /* tom kropp = kontrollera allt */ }
  }

  let q = service.from("services").select("id, kind, label, status, renews_on, auto_check").eq("auto_check", true);
  if (onlyId) q = q.eq("id", onlyId);
  const { data, error } = await q;
  if (error) return json(req, { error: error.message }, 500);

  const results: { id: string; label: string; status: string; message: string }[] = [];
  for (const s of (data ?? []) as Service[]) {
    if (!["hemsida", "doman", "ssl"].includes(s.kind)) continue;
    const host = hostOf(s.label);
    let r: Result;
    if (!host) r = { check_message: "Namnet är ingen domän, så det kan inte kontrolleras automatiskt" };
    else if (s.kind === "hemsida") r = await checkWebsite(host);
    else if (s.kind === "doman") r = await checkDomain(host, s.renews_on);
    else r = await checkSsl(host, s.renews_on);

    const update: Record<string, unknown> = { checked_at: new Date().toISOString(), check_message: r.check_message };
    if (r.status) update.status = r.status;
    if (r.renews_on !== undefined) update.renews_on = r.renews_on;
    await service.from("services").update(update).eq("id", s.id);
    results.push({ id: s.id, label: s.label, status: (r.status ?? s.status), message: r.check_message });
  }
  return json(req, { checked: results.length, results });
});
