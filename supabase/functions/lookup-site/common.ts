// Gemensam kod för EM-IT:s serverfunktioner. Samma fil finns i varje funktionsmapp.
import { createClient } from "npm:@supabase/supabase-js@2";

export const SITE_ORIGINS = [
  "https://em-it.vercel.app",
  "https://em-it.se",
  "https://www.em-it.se",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
];

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Klient med full åtkomst. Används bara på servern, efter att anroparen är kontrollerad.
export const service = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export function siteOrigin(req: Request): string {
  const o = req.headers.get("origin") ?? "";
  return SITE_ORIGINS.includes(o) ? o : SITE_ORIGINS[0];
}

export function corsHeaders(req: Request): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": siteOrigin(req),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Expose-Headers": "content-disposition",
    "Vary": "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json; charset=utf-8" },
  });
}

export type Caller = {
  userId: string | null;
  isAdmin: boolean;
  isCron: boolean;
  // Klient som agerar som den inloggade användaren, så att databasens regler gäller.
  asUser: ReturnType<typeof createClient> | null;
};

// Läser aal ur en inloggningsnyckel (JWT) som redan är kontrollerad.
function tokenAal(token: string): string {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4)));
    return typeof json.aal === "string" ? json.aal : "aal1";
  } catch {
    return "aal1";
  }
}

export async function getCaller(req: Request): Promise<Caller> {
  const result: Caller = { userId: null, isAdmin: false, isCron: false, asUser: null };

  const cronSecret = req.headers.get("x-cron-secret");
  if (cronSecret) {
    const { data } = await service.rpc("verify_cron_secret", { _secret: cronSecret });
    result.isCron = data === true;
    return result;
  }

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!token) return result;

  const { data, error } = await service.auth.getUser(token);
  if (error || !data?.user) return result;
  result.userId = data.user.id;

  const roles = await service.from("user_roles").select("role")
    .eq("user_id", data.user.id).eq("role", "admin").maybeSingle();
  // Admin räknas bara med tvåstegsverifiering (aal2), samma krav som private.is_admin() i databasen.
  // Nyckeln är redan kontrollerad av getUser ovan, så det går bra att läsa nivån ur den.
  result.isAdmin = !!roles.data && tokenAal(token) === "aal2";

  result.asUser = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return result;
}
