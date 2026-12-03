// Bjuder in en kund: skapar kontot, skickar inbjudningsmejl och kopplar kontot till ett företag.
// Bara admin får anropa.
import { corsHeaders, getCaller, json, service, siteOrigin } from "./common.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Fel metod." }, 405);

  const caller = await getCaller(req);
  if (!caller.isAdmin) return json(req, { error: "Bara för EM-IT." }, 403);

  let body: { email?: string; company_id?: string; full_name?: string };
  try { body = await req.json(); } catch { return json(req, { error: "Ogiltig förfrågan." }, 400); }

  const email = (body.email ?? "").trim().toLowerCase();
  const fullName = (body.full_name ?? "").trim().slice(0, 200) || null;
  const companyId = body.company_id ?? "";
  if (!EMAIL_RE.test(email) || email.length > 200) return json(req, { error: "Ogiltig e-postadress." }, 400);

  const company = await service.from("companies").select("id").eq("id", companyId).maybeSingle();
  if (!company.data) return json(req, { error: "Välj ett företag." }, 400);

  const { data, error } = await service.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${siteOrigin(req)}/nytt-losenord.html?for=valkommen`,
    data: { full_name: fullName },
  });
  if (error) {
    if (error.code === "email_exists" || /already/i.test(error.message)) {
      return json(req, { error: "Det finns redan ett konto med den adressen. Koppla det till företaget i listan över användare." }, 409);
    }
    if (error.status === 429 || error.code === "over_email_send_rate_limit") {
      return json(req, { error: "För många mejl har skickats den senaste timmen. Vänta en stund, eller koppla en egen e-posttjänst i Supabase." }, 429);
    }
    return json(req, { error: `Inbjudan misslyckades: ${error.message}` }, 400);
  }

  const userId = data.user.id;
  const upd = await service.from("profiles").upsert({ id: userId, email, full_name: fullName, company_id: companyId });
  if (upd.error) return json(req, { error: `Kontot skapades men kunde inte kopplas till företaget: ${upd.error.message}` }, 500);

  return json(req, { ok: true, user_id: userId });
});
