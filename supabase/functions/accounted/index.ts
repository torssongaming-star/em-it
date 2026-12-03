// Koppling till faktureringssystemet Accounted (https://www.accounted.se/docs/api).
//   GET  ?action=status     admin: är kopplingen uppsatt, och mot vilket bolag
//   GET  ?action=customers  admin: kunder i Accounted, för att koppla dem till EM-IT-kunder
//   POST ?action=sync       admin eller schemaläggaren: hämtar fakturor till kundportalen
//   GET  ?action=pdf&id=…   inloggad kund eller admin: fakturans PDF, om databasens regler tillåter
import { corsHeaders, getCaller, json, service } from "./common.ts";
import { planLinks, type OurCompany } from "./match.ts";

const BASE = "https://app.accounted.se/api/v1";
const KEY = Deno.env.get("ACCOUNTED_API_KEY") ?? "";
const FIXED_COMPANY = Deno.env.get("ACCOUNTED_COMPANY_ID") ?? "";

class AccountedError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function api(path: string, accept = "application/json"): Promise<Response> {
  const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${KEY}`, Accept: accept } });
  if (!r.ok) {
    let detail = "";
    try { const j = await r.json(); detail = j?.error?.message ?? j?.message ?? j?.error ?? ""; } catch { /* inget */ }
    if (r.status === 401) throw new AccountedError(401, "Accounted godkände inte API-nyckeln.");
    if (r.status === 403) throw new AccountedError(403, `API-nyckeln saknar behörighet${detail ? `: ${detail}` : ""}.`);
    if (r.status === 429) throw new AccountedError(429, "Accounted begränsar antalet anrop. Försök igen om en minut.");
    throw new AccountedError(r.status, `Accounted svarade ${r.status}${detail ? `: ${detail}` : ""}.`);
  }
  return r;
}

async function listAll<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const r = await api(`${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    const j = await r.json();
    out.push(...(j.data ?? []));
    cursor = j.meta?.next_cursor ?? null;
    if (!cursor) break;
  }
  return out;
}

type Company = { id: string; name?: string };
let companyCache: Company | null = null;

// Vilket bolag i Accounted som är EM-IT. Tas från nyckeln om den bara når ett bolag.
async function emitCompany(): Promise<Company> {
  if (companyCache) return companyCache;
  if (FIXED_COMPANY) return (companyCache = { id: FIXED_COMPANY });
  const j = await (await api("/api-key")).json();
  const d = j.data ?? j;
  const list: Company[] = (d.companies ?? d.reachable_companies ?? []).map((c: Record<string, unknown>) => ({
    id: String(c.id ?? c.company_id ?? ""),
    name: (c.name ?? c.company_name) as string | undefined,
  })).filter((c: Company) => c.id);
  if (list.length === 1) return (companyCache = list[0]);
  if (list.length === 0) throw new AccountedError(400, "API-nyckeln når inget bolag i Accounted.");
  throw new AccountedError(400, `API-nyckeln når flera bolag (${list.map((c) => c.name ?? c.id).join(", ")}). Ange vilket som är EM-IT i hemligheten ACCOUNTED_COMPANY_ID.`);
}

type AccInvoice = {
  id: string; invoice_number?: string | number | null; handle?: string; invoice_date: string; due_date?: string | null;
  status: string; document_type?: string; currency?: string; subtotal?: number | string; total?: number | string;
  remaining_amount?: number | string | null; customer_id?: string;
};

async function sync() {
  const company = await emitCompany();
  const { data: companies, error } = await service.from("companies").select("id, name, org_number, accounted_customer_id");
  if (error) throw new Error(error.message);

  // Rätta kopplingar som pekar fel, och koppla kunder som saknar koppling, innan fakturorna hämtas.
  const customers = await listAll<Record<string, unknown>>(`/companies/${company.id}/customers`);
  const plan = planLinks((companies ?? []) as OurCompany[], customers);
  const relinked: string[] = [];
  for (const r of plan.relink) {
    const up = await service.from("companies").update({ accounted_customer_id: r.customerId }).eq("id", r.companyId);
    if (up.error) continue;
    const row = (companies ?? []).find((c) => c.id === r.companyId);
    if (row) row.accounted_customer_id = r.customerId;
    relinked.push(r.name);
  }
  const known = new Set(customers.map((a) => String(a.id)));
  const mapped = (companies ?? []).filter((c) => c.accounted_customer_id && known.has(c.accounted_customer_id));

  let upserted = 0;
  const keep: string[] = [];
  for (const c of mapped) {
    const invoices = await listAll<AccInvoice>(
      `/companies/${company.id}/invoices?customer_id=${encodeURIComponent(c.accounted_customer_id!)}&document_type=invoice`,
    );
    const rows = invoices
      .filter((i) => i.status !== "draft" && (!i.document_type || i.document_type === "invoice"))
      .map((i) => {
        const remaining = i.remaining_amount === null || i.remaining_amount === undefined ? null : Number(i.remaining_amount);
        return {
          company_id: c.id,
          source: "accounted",
          external_id: String(i.id),
          number: String(i.invoice_number ?? i.handle ?? i.id),
          issued_on: i.invoice_date,
          due_date: i.due_date ?? null,
          description: null,
          amount_ex_vat: Number(i.subtotal ?? 0),
          total_inc_vat: i.total === undefined ? null : Number(i.total),
          remaining,
          paid: i.status === "paid" || (remaining === 0 && !["credited", "cancelled", "written_off"].includes(i.status)),
          status: i.status,
          currency: i.currency ?? "SEK",
          synced_at: new Date().toISOString(),
        };
      });
    if (rows.length) {
      const up = await service.from("invoices").upsert(rows, { onConflict: "external_id" });
      if (up.error) throw new Error(up.error.message);
      upserted += rows.length;
      keep.push(...rows.map((r) => r.external_id));
    }
  }

  // Ta bort fakturor från Accounted som inte längre hör till någon kopplad kund.
  const existing = await service.from("invoices").select("id, external_id").eq("source", "accounted");
  const stale = (existing.data ?? []).filter((r) => !keep.includes(r.external_id)).map((r) => r.id);
  if (stale.length) await service.from("invoices").delete().in("id", stale);

  return { company: company.name ?? company.id, customers: mapped.length, invoices: upserted, removed: stale.length, relinked, unmatched: plan.unmatched };
}

// Det guiden "Lägg till en kund" kan fylla i från Accounted. Fältnamnen skiljer sig lite mellan
// kundtyper, så flera namn prövas. Personnummer (enskild firma, privatperson) skickas aldrig vidare.
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null;
}
function orgOnly(v: unknown): string | null {
  const d = String(v ?? "").replace(/\D/g, "");
  const ten = d.length === 12 ? d.slice(2) : d;
  if (ten.length !== 10 || Number(ten[2]) < 2) return null;
  return `${ten.slice(0, 6)}-${ten.slice(6)}`;
}
function customerSummary(c: Record<string, unknown>) {
  const a = (c.address && typeof c.address === "object" ? c.address : c) as Record<string, unknown>;
  const street = str(a.street ?? a.address_line_1 ?? a.address1 ?? (typeof c.address === "string" ? c.address : null));
  const zip = str(a.postal_code ?? a.zip_code ?? a.zip);
  const city = str(a.city ?? a.locality);
  const address = [street, [zip, city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
  return {
    id: String(c.id),
    name: String(c.name ?? ""),
    org_number: orgOnly(c.org_number ?? c.organization_number),
    email: str(c.email ?? c.invoice_email),
    phone: str(c.phone ?? c.phone_number ?? c.telephone),
    contact_name: str(c.contact_person ?? c.contact_name ?? c.your_reference ?? c.reference),
    website: str(c.website ?? c.www),
    address,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  const caller = await getCaller(req);

  try {
    if (action === "pdf") {
      if (!caller.asUser) return json(req, { error: "Logga in först." }, 401);
      // Läses som den inloggade användaren: databasens regler avgör om fakturan får visas.
      const inv = await caller.asUser.from("invoices").select("external_id, number, source").eq("id", url.searchParams.get("id") ?? "").maybeSingle();
      const row = inv.data as { external_id: string; number: string; source: string } | null;
      if (!row || row.source !== "accounted") return json(req, { error: "Fakturan finns inte." }, 404);
      if (!KEY) return json(req, { error: "Kopplingen till Accounted är inte uppsatt." }, 503);
      const company = await emitCompany();
      const r = await api(`/companies/${company.id}/invoices/${encodeURIComponent(row.external_id)}/pdf`, "application/pdf");
      const safe = String(row.number).replace(/[^\w.-]/g, "");
      return new Response(r.body, {
        headers: { ...corsHeaders(req), "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="faktura-${safe}.pdf"`, "Cache-Control": "no-store" },
      });
    }

    if (action === "sync") {
      if (!caller.isAdmin && !caller.isCron) return json(req, { error: "Bara för EM-IT." }, 403);
      if (!KEY) return json(req, { configured: false, message: "Kopplingen till Accounted är inte uppsatt." });
      return json(req, { configured: true, ...(await sync()) });
    }

    if (!caller.isAdmin) return json(req, { error: "Bara för EM-IT." }, 403);

    if (action === "status") {
      if (!KEY) return json(req, { configured: false });
      const company = await emitCompany();
      return json(req, { configured: true, company: company.name ?? company.id });
    }

    if (action === "customers") {
      if (!KEY) return json(req, { configured: false, customers: [] });
      const company = await emitCompany();
      const list = await listAll<Record<string, unknown>>(`/companies/${company.id}/customers`);
      return json(req, {
        configured: true,
        customers: list.map(customerSummary).sort((a, b) => a.name.localeCompare(b.name, "sv")),
      });
    }

    return json(req, { error: "Okänd åtgärd." }, 400);
  } catch (e) {
    const status = e instanceof AccountedError ? (e.status >= 500 ? 502 : e.status === 401 ? 502 : e.status) : 500;
    return json(req, { error: e instanceof Error ? e.message : String(e) }, status);
  }
});
