-- Admin kräver tvåstegsverifiering (3 december 2026).
-- Kör först när du har slagit på tvåstegsverifiering på tvasteg.html, annars kommer du inte åt admin
-- förrän du gjort det. Alla regler i databasen och lagringen använder private.is_admin(),
-- så den här ändringen räcker för att låsa allt som bara admin får göra till en inloggning med kod.
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.has_role(auth.uid(), 'admin')
     and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

-- Tappad telefon? Kör detta i SQL-editorn i Supabase (byt e-postadressen), logga in och slå på igen:
--   delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'DIN-EPOST');
