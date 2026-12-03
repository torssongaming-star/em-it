// Kopplar EM-IT-kunder till rätt kund i Accounted. Rena funktioner, så att de går att testa.
// Används när en koppling pekar på en kund som inte finns i bolaget (till exempel ett annat bolag i Accounted),
// och för kunder som inte är kopplade alls. Bara en säker träff räknas: samma org.nr, annars samma namn.

export type OurCompany = { id: string; name: string; org_number: string | null; accounted_customer_id: string | null };
export type AccCustomer = Record<string, unknown>;
export type Plan = { relink: { companyId: string; name: string; customerId: string; by: "orgnr" | "namn" }[]; unmatched: string[] };

export function orgDigits(v: unknown): string {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 12 ? d.slice(2) : d;
}

// "Ilyamo AB (Vilbergen Pizzeria)" och "Ilyamo AB" blir båda "ilyamo".
export function normName(v: unknown): string {
  return String(v ?? "").toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/\b(ab|hb|kb|aktiebolag|handelsbolag|ekonomisk förening|ek\. ?för\.?)\b/g, " ")
    .replace(/[^a-z0-9åäöéü]/g, "");
}

export function planLinks(companies: OurCompany[], customers: AccCustomer[]): Plan {
  const ids = new Set(customers.map((a) => String(a.id)));
  const taken = new Set(companies.map((c) => c.accounted_customer_id).filter((x): x is string => !!x && ids.has(x)));
  const plan: Plan = { relink: [], unmatched: [] };
  for (const c of companies) {
    if (c.accounted_customer_id && ids.has(c.accounted_customer_id)) continue;
    const free = customers.filter((a) => !taken.has(String(a.id)));
    const org = orgDigits(c.org_number);
    let hits = org.length === 10 ? free.filter((a) => orgDigits(a.org_number ?? a.organization_number) === org) : [];
    let by: "orgnr" | "namn" = "orgnr";
    const n = normName(c.name);
    if (!hits.length && n.length >= 3) { hits = free.filter((a) => normName(a.name) === n); by = "namn"; }
    if (hits.length === 1) {
      const id = String(hits[0].id);
      taken.add(id);
      plan.relink.push({ companyId: c.id, name: c.name, customerId: id, by });
    } else if (c.accounted_customer_id) {
      plan.unmatched.push(c.name);
    }
  }
  return plan;
}
