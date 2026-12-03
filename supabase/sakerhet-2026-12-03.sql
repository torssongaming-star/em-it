-- Extra skydd från säkerhetstestet 3 december 2026. Körs en gång i SQL-editorn i Supabase.
-- Radreglerna (RLS) skyddar redan all data. De här raderna gör att det förblir säkert
-- även om en regel en dag skulle tas bort eller ändras av misstag.

-- Anonyma besökare får bara skicka kontaktformuläret.
revoke all on table public.companies, public.invoices, public.profiles, public.services,
  public.tickets, public.user_roles, public.contact_requests from anon;
grant insert on table public.contact_requests to anon;

-- TRUNCATE går förbi radreglerna. Ingen av appens roller behöver det.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
