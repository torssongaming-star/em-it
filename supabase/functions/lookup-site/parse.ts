// Läser kunduppgifter ur en hemsidas HTML. Rena funktioner utan nätverk, så att de går att testa.

export type Found = {
  name?: string;
  phone?: string;
  email?: string;
  address?: string;
  org_number?: string;
};
export type Parsed = { found: Found; personalNumberSkipped: boolean; contactUrl: string | null };

const BLOCKED_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home.arpa", ".test", ".invalid", ".example"];

// "https://www.exempel.se/sida" -> "www.exempel.se". Bara vanliga domännamn, inga IP-adresser.
export function hostOf(input: string): string | null {
  const s = input.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[/?#\s]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(s)) return null;
  if (BLOCKED_SUFFIXES.some((x) => s.endsWith(x))) return null;
  return s;
}

// "www.exempel.se" -> "exempel.se"
export function registrable(host: string): string {
  const p = host.split(".");
  return p.length > 2 ? p.slice(-2).join(".") : host;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", aring: "å", auml: "ä", ouml: "ö", Aring: "Å", Auml: "Ä", Ouml: "Ö", eacute: "é", ndash: "–", mdash: "—" };
export function decode(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}
function clean(s: unknown, max = 200): string | undefined {
  if (typeof s !== "string") return undefined;
  const t = decode(s).replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : undefined;
}

export function textOf(html: string): string {
  return decode(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h\d|\/address|\/footer|\/section)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  ).replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*/g, "\n");
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[2] ?? m[3] ?? m[4] ?? "") : null;
}

// Svenska organisationsnummer har tredje siffran 2 eller högre. Annars är det ett personnummer,
// vilket betyder enskild firma. Det sparar vi inte automatiskt.
export function normalizeOrgNumber(raw: string): { value?: string; personal: boolean } {
  const digits = raw.replace(/\D/g, "");
  const d = digits.length === 12 ? digits.slice(2) : digits;
  if (d.length !== 10) return { personal: false };
  if (Number(d[2]) < 2) return { personal: true };
  return { value: `${d.slice(0, 6)}-${d.slice(6)}`, personal: false };
}

export function normalizePhone(raw: string): string | undefined {
  const shown = decode(raw).replace(/^tel:/i, "").trim();
  let s = shown.replace(/[^\d+]/g, "");
  if (s.startsWith("0046")) s = "+46" + s.slice(4);
  if (s.startsWith("+46")) s = "0" + s.slice(3).replace(/^0/, "");
  if (!/^0\d{6,11}$/.test(s)) return undefined;
  // Mobil och Stockholm formateras själva. Andra riktnummer har olika längd, så där behålls sidans egen skrivning.
  if (/^07\d{8}$/.test(s)) return `${s.slice(0, 3)}-${s.slice(3, 6)} ${s.slice(6, 8)} ${s.slice(8)}`;
  if (/^08\d{7,8}$/.test(s)) { const r = s.slice(2); return `08-${r.slice(0, r.length - 4)} ${r.slice(-4, -2)} ${r.slice(-2)}`; }
  if (/^0[\d\s-]+$/.test(shown) && /[\s-]/.test(shown)) return shown.replace(/\s+/g, " ").replace(/\s*-\s*/, "-");
  // Bara siffror (ofta från en tel:-länk): treställiga riktnummer känns igen, annars fyrställigt.
  const area = THREE_DIGIT_AREAS.includes(s.slice(0, 3)) ? 3 : 4;
  const r = s.slice(area);
  const g = r.length === 7 ? [r.slice(0, 3), r.slice(3, 5), r.slice(5)] : r.length === 6 ? [r.slice(0, 2), r.slice(2, 4), r.slice(4)]
    : r.length === 5 ? [r.slice(0, 3), r.slice(3)] : [r];
  return `${s.slice(0, area)}-${g.join(" ")}`;
}
const THREE_DIGIT_AREAS = ["010", "011", "013", "016", "018", "019", "020", "021", "023", "026", "031", "033", "035", "036", "040", "042", "044", "046", "054", "060", "063", "090"];

function pickEmail(list: string[], host: string): string | undefined {
  const ok = list.map((e) => e.trim().toLowerCase()).filter((e) =>
    /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) && !/^(no-?reply|noreply|example|exempel|privacy|gdpr|abuse|webmaster)@/.test(e) &&
    !/\.(png|jpe?g|gif|webp|svg)$/.test(e) && !/(sentry|wixpress|example\.com|domain\.com)/.test(e)
  );
  const own = ok.find((e) => e.endsWith("@" + registrable(host)));
  return own ?? ok[0];
}

type Node = Record<string, unknown>;
function walk(v: unknown, out: Node[]) {
  if (Array.isArray(v)) v.forEach((x) => walk(x, out));
  else if (v && typeof v === "object") {
    out.push(v as Node);
    const g = (v as Node)["@graph"];
    if (g) walk(g, out);
  }
}
const ORG_TYPES = /(Organization|LocalBusiness|Store|Restaurant|CafeOrCoffeeShop|FoodEstablishment|ProfessionalService|HomeAndConstructionBusiness|Plumber|Electrician|HVACBusiness|RoofingContractor|GeneralContractor|AutoRepair|HealthAndBeautyBusiness|LegalService|AccountingService|Dentist|MedicalBusiness|SportsActivityLocation|LodgingBusiness|Corporation)/;

function addressText(a: unknown): string | undefined {
  if (typeof a === "string") return clean(a);
  if (a && typeof a === "object") {
    const o = a as Node;
    const street = clean(o.streetAddress);
    const zip = clean(o.postalCode)?.replace(/^(\d{3})\s?(\d{2})$/, "$1 $2");
    const city = clean(o.addressLocality);
    const line2 = [zip, city].filter(Boolean).join(" ");
    const t = [street, line2].filter(Boolean).join(", ");
    return t || undefined;
  }
  return undefined;
}

function fromJsonLd(html: string): { found: Found; personal: boolean } {
  const found: Found = {};
  let personal = false;
  const nodes: Node[] = [];
  for (const m of html.matchAll(/<script[^>]+type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim()), nodes); } catch { /* trasig JSON-LD hoppas över */ }
  }
  const orgs = nodes.filter((n) => ORG_TYPES.test(String(n["@type"] ?? "")));
  for (const n of orgs) {
    found.name ??= clean(n.legalName) ?? clean(n.name);
    const tel = Array.isArray(n.telephone) ? n.telephone[0] : n.telephone;
    if (!found.phone && typeof tel === "string") found.phone = normalizePhone(tel);
    const mail = Array.isArray(n.email) ? n.email[0] : n.email;
    if (!found.email && typeof mail === "string") found.email = clean(mail.replace(/^mailto:/i, ""))?.toLowerCase();
    found.address ??= addressText(Array.isArray(n.address) ? n.address[0] : n.address);
    for (const key of ["taxID", "vatID", "identifier", "organizationNumber", "leiCode"]) {
      const v = n[key];
      const raw = typeof v === "string" ? v : (v && typeof v === "object" ? String((v as Node).value ?? "") : "");
      if (!found.org_number && raw) {
        // Momsnummer SE556677889901 -> 556677-8899
        const digits = raw.replace(/\D/g, "");
        const org = normalizeOrgNumber(/^\s*SE/i.test(raw) && digits.length === 12 ? digits.slice(0, 10) : raw);
        if (org.personal) personal = true;
        else if (org.value) found.org_number = org.value;
      }
    }
  }
  return { found, personal };
}

function siteTitle(html: string): string | undefined {
  const og = html.match(/<meta[^>]+property\s*=\s*["']og:site_name["'][^>]*>/i);
  const ogName = og ? clean(attr(og[0], "content")) : undefined;
  if (ogName) return ogName;
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = clean(t?.[1]);
  if (!title) return undefined;
  // "Startsida | Café Karlsson" -> den del som inte är ett sidnamn
  const parts = title.split(/\s+[|–—\-·•:]\s+/).map((p) => p.trim()).filter(Boolean);
  const generic = /^(hem|start|startsida|home|välkommen|welcome)$/i;
  const named = parts.filter((p) => !generic.test(p));
  return (named.length > 1 ? named[named.length - 1] : named[0] ?? parts[0])?.slice(0, 120);
}

const ORG_RE = /(?:org(?:anisations)?\.?\s*-?\s*(?:nr|nummer|no)\.?|organisationsnummer|org\.?\s*nr)\s*[:.]?\s*(\d{6}\s?-?\s?\d{4})/i;
const PHONE_RE = /(?:tel(?:efon|\.)?|ring(?:\s+oss)?|mobil|phone)\s*[:.]?\s*((?:\+46|0)[\d\s\-()]{6,16}\d)/i;
const ADDRESS_RE = /([A-ZÅÄÖ][A-Za-zÅÄÖåäöéü.\- ]{2,40}\s\d{1,4}\s?[A-Za-z]?)\s*[,\n]\s*(\d{3}\s?\d{2})\s+([A-ZÅÄÖ][a-zåäöé]+(?:[ -][A-ZÅÄÖ][a-zåäöé]+)?)/;

export function parsePage(html: string, pageUrl: string): Parsed {
  const host = hostOf(pageUrl) ?? "";
  const ld = fromJsonLd(html);
  const found: Found = { ...ld.found };
  let personal = ld.personal;
  const text = textOf(html);

  // Länkar: tel:, mailto: och en kontaktsida på samma sajt
  const tels: string[] = [];
  const mails: string[] = [];
  let contactUrl: string | null = null;
  for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = attr(m[0], "href");
    if (!href) continue;
    const h = decode(href).trim();
    if (/^tel:/i.test(h)) tels.push(h);
    else if (/^mailto:/i.test(h)) mails.push(h.replace(/^mailto:/i, "").split("?")[0]);
    else if (!contactUrl && /kontakt|contact|hitta-hit|om-oss/i.test(h)) {
      try {
        const u = new URL(h, pageUrl);
        if (u.protocol === "https:" && registrable(u.hostname) === registrable(host) && u.pathname !== new URL(pageUrl).pathname) contactUrl = u.href.split("#")[0];
      } catch { /* ogiltig länk */ }
    }
  }
  if (!found.phone) for (const t of tels) { const p = normalizePhone(t); if (p) { found.phone = p; break; } }
  if (!found.phone) { const m = text.match(PHONE_RE); if (m) found.phone = normalizePhone(m[1]); }
  if (!found.email) found.email = pickEmail(mails, host) ?? pickEmail(text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [], host);
  if (!found.org_number) {
    const m = text.match(ORG_RE);
    if (m) {
      const org = normalizeOrgNumber(m[1]);
      if (org.personal) personal = true;
      else if (org.value) found.org_number = org.value;
    }
  }
  if (!found.address) {
    const m = text.match(ADDRESS_RE);
    if (m) found.address = `${m[1].trim()}, ${m[2].replace(/\s/g, "").replace(/^(\d{3})(\d{2})$/, "$1 $2")} ${m[3]}`;
  }
  found.name ??= siteTitle(html);
  return { found, personalNumberSkipped: personal, contactUrl };
}

// Lägger ihop två omgångar: det som redan hittats står kvar.
export function merge(a: Found, b: Found): Found {
  return { name: a.name ?? b.name, phone: a.phone ?? b.phone, email: a.email ?? b.email, address: a.address ?? b.address, org_number: a.org_number ?? b.org_number };
}
