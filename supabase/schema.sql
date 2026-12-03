-- EM-IT kundportal: databas och åtkomstregler
-- Redan körd i Supabase-projektet "em-it". Behövs bara om databasen ska byggas upp på nytt.

-- ---------- Typer
create type public.app_role as enum ('admin', 'customer');
create type public.ticket_category as enum ('hemsida', 'it');
create type public.ticket_status as enum ('mottaget', 'pagar', 'klart');
create type public.service_kind as enum ('hemsida', 'doman', 'ssl', 'backup', 'annat');
create type public.service_status as enum ('ok', 'varning', 'nere');

-- ---------- Tabeller
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 200),
  org_number text,
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  company_id uuid references public.companies (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Roller ligger i en egen tabell så att ingen kan ge sig själv en roll via sin profil.
create table public.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  primary key (user_id, role)
);

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  category public.ticket_category not null,
  title text not null check (char_length(title) between 1 and 200),
  description text check (description is null or char_length(description) <= 4000),
  status public.ticket_status not null default 'mottaget',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  kind public.service_kind not null,
  label text not null check (char_length(label) between 1 and 200),
  status public.service_status not null default 'ok',
  detail text,
  renews_on date,
  updated_at timestamptz not null default now()
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  number text not null,
  issued_on date not null,
  description text,
  amount_ex_vat numeric(10, 2) not null,
  paid boolean not null default false,
  pdf_path text,
  created_at timestamptz not null default now()
);

-- Förfrågningar från kontaktformuläret på startsidan.
create table public.contact_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 200),
  company text check (company is null or char_length(company) <= 200),
  contact text not null check (char_length(contact) between 3 and 200),
  topic text check (topic is null or char_length(topic) <= 100),
  message text check (message is null or char_length(message) <= 4000),
  handled boolean not null default false,
  created_at timestamptz not null default now()
);

create index on public.profiles (company_id);
create index on public.tickets (company_id, created_at desc);
create index on public.services (company_id);
create index on public.invoices (company_id, issued_on desc);

-- ---------- Hjälpfunktioner (security definer, så att reglerna inte läser tabellen de skyddar)
create or replace function public.has_role(_user uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user and role = _role);
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role(auth.uid(), 'admin');
$$;

create or replace function public.current_company_id()
returns uuid language sql stable security definer set search_path = public as $$
  select company_id from public.profiles where id = auth.uid();
$$;

-- Ny användare får automatiskt en profil (utan företag tills en admin kopplar den).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger tickets_touch before update on public.tickets
  for each row execute function public.touch_updated_at();
create trigger services_touch before update on public.services
  for each row execute function public.touch_updated_at();

-- ---------- Rättigheter på tabellnivå (reglerna nedan avgör vilka rader)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on
  public.companies, public.profiles, public.user_roles, public.tickets,
  public.services, public.invoices, public.contact_requests
  to authenticated;
grant insert on public.contact_requests to anon;

-- ---------- Radnivåsäkerhet
alter table public.companies enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.tickets enable row level security;
alter table public.services enable row level security;
alter table public.invoices enable row level security;
alter table public.contact_requests enable row level security;

-- Företag: kunden ser sitt eget, admin allt.
create policy companies_select on public.companies for select to authenticated
  using (public.is_admin() or id = public.current_company_id());
create policy companies_admin on public.companies for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Profiler: man ser sin egen. Bara admin får ändra (annars kunde en kund byta företag).
create policy profiles_select on public.profiles for select to authenticated
  using (public.is_admin() or id = auth.uid());
create policy profiles_admin on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Roller: man ser sina egna, bara admin ändrar.
create policy roles_select on public.user_roles for select to authenticated
  using (public.is_admin() or user_id = auth.uid());
create policy roles_admin on public.user_roles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Ärenden: kunden ser och skapar för sitt eget företag, alltid med status "mottaget".
create policy tickets_select on public.tickets for select to authenticated
  using (public.is_admin() or company_id = public.current_company_id());
create policy tickets_insert on public.tickets for insert to authenticated
  with check (
    company_id = public.current_company_id()
    and created_by = auth.uid()
    and status = 'mottaget'
  );
create policy tickets_admin on public.tickets for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Tjänster och fakturor: kunden läser sitt eget, admin sköter allt.
create policy services_select on public.services for select to authenticated
  using (public.is_admin() or company_id = public.current_company_id());
create policy services_admin on public.services for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy invoices_select on public.invoices for select to authenticated
  using (public.is_admin() or company_id = public.current_company_id());
create policy invoices_admin on public.invoices for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Kontaktformuläret: vem som helst får skicka in, bara admin får läsa.
create policy contact_insert on public.contact_requests for insert to anon, authenticated
  with check (handled = false);
create policy contact_admin_select on public.contact_requests for select to authenticated
  using (public.is_admin());
create policy contact_admin_update on public.contact_requests for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy contact_admin_delete on public.contact_requests for delete to authenticated
  using (public.is_admin());

-- ---------- Fakturor som PDF: privat lagring, en mapp per företag
insert into storage.buckets (id, name, public)
values ('invoices', 'invoices', false)
on conflict (id) do nothing;

create policy invoices_files_select on storage.objects for select to authenticated
  using (
    bucket_id = 'invoices'
    and (public.is_admin() or (storage.foldername(name))[1] = public.current_company_id()::text)
  );
create policy invoices_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'invoices' and public.is_admin());
create policy invoices_files_update on storage.objects for update to authenticated
  using (bucket_id = 'invoices' and public.is_admin())
  with check (bucket_id = 'invoices' and public.is_admin());
create policy invoices_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'invoices' and public.is_admin());

-- ---------- Hjälpfunktionerna ska inte kunna anropas av utloggade besökare
revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.current_company_id() from public, anon;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.has_role(uuid, public.app_role) to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.current_company_id() to authenticated;

-- ---------- Flytta hjälpfunktionerna till ett schema som API:et inte exponerar,
-- så att de inte går att anropa via /rest/v1/rpc. Reglerna ovan pekar automatiskt om.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.has_role(uuid, public.app_role) set schema private;
alter function public.is_admin() set schema private;
alter function public.current_company_id() set schema private;
alter function public.handle_new_user() set schema private;

create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select private.has_role(auth.uid(), 'admin');
$$;
revoke execute on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

-- ---------- Koppling till Accounted och automatiska driftkontroller
alter table public.companies add column accounted_customer_id text unique;

alter table public.invoices
  add column source text not null default 'manual' check (source in ('manual', 'accounted')),
  add column external_id text unique,
  add column due_date date,
  add column status text,
  add column total_inc_vat numeric(12, 2),
  add column remaining numeric(12, 2),
  add column currency text not null default 'SEK',
  add column synced_at timestamptz;

alter table public.services
  add column auto_check boolean not null default true,
  add column checked_at timestamptz,
  add column check_message text;

-- Hemlig nyckel som schemalagda körningar skickar med till serverfunktionerna.
create table private.settings (key text primary key, value text not null);
revoke all on private.settings from public, anon, authenticated;
insert into private.settings (key, value)
values ('cron_secret', encode(extensions.gen_random_bytes(32), 'hex'));

create or replace function public.verify_cron_secret(_secret text)
returns boolean language sql stable security definer set search_path = private as $$
  select exists (select 1 from private.settings where key = 'cron_secret' and value = _secret);
$$;
revoke execute on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;

-- ---------- Schemaläggning
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create or replace function private.call_function(_path text)
returns bigint language sql security definer set search_path = private, extensions as $$
  select net.http_post(
    url := 'https://eafgstgqpsrtwwdewbsq.supabase.co/functions/v1/' || _path,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from private.settings where key = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$$;
revoke execute on function private.call_function(text) from public, anon, authenticated;

select cron.schedule('emit-check-services', '17 * * * *', $$select private.call_function('check-services')$$);
select cron.schedule('emit-accounted-sync', '41 */2 * * *', $$select private.call_function('accounted?action=sync')$$);

-- ---------- Kundportal 2 (december 2026): svar på ärenden, avtal, arbetslogg, kontaktuppgifter, status på förfrågningar
alter table public.companies
  add column contact_name text check (contact_name is null or char_length(contact_name) <= 200),
  add column phone text check (phone is null or char_length(phone) <= 40),
  add column email text check (email is null or char_length(email) <= 200),
  add column address text check (address is null or char_length(address) <= 300),
  add column website text check (website is null or char_length(website) <= 200);

create policy profiles_same_company on public.profiles for select to authenticated
  using (company_id is not null and company_id = private.current_company_id());

create table public.agreements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  monthly_price numeric(10, 2) check (monthly_price is null or monthly_price >= 0),
  starts_on date,
  includes text check (includes is null or char_length(includes) <= 2000),
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now()
);
create index on public.agreements (company_id);

create table public.company_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  body text check (body is null or char_length(body) <= 4000),
  visible boolean not null default true,
  happened_on date not null default current_date,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.company_events (company_id, happened_on desc);

create table public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,
  author_name text,
  from_staff boolean not null default false,
  internal boolean not null default false,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index on public.ticket_messages (ticket_id, created_at);
create index on public.ticket_messages (company_id);

-- Företag, avsändare och namn sätts av databasen, inte av det som skickas in.
create or replace function private.prepare_ticket_message()
returns trigger language plpgsql security definer set search_path = public, private as $$
begin
  select t.company_id into new.company_id from public.tickets t where t.id = new.ticket_id;
  new.author_id := auth.uid();
  new.from_staff := coalesce(private.is_admin(), false);
  if not new.from_staff then
    new.internal := false;
  end if;
  select coalesce(nullif(p.full_name, ''), p.email) into new.author_name from public.profiles p where p.id = auth.uid();
  new.created_at := now();
  return new;
end;
$$;

-- Ett svar flyttar upp ärendet, och ett svar från kunden öppnar ett avslutat ärende igen.
create or replace function private.after_ticket_message()
returns trigger language plpgsql security definer set search_path = public, private as $$
begin
  if new.internal then
    return null;
  end if;
  update public.tickets
     set updated_at = now(),
         status = case when not new.from_staff and status = 'klart' then 'mottaget'::public.ticket_status else status end
   where id = new.ticket_id;
  return null;
end;
$$;
revoke execute on function private.prepare_ticket_message() from public, anon, authenticated;
revoke execute on function private.after_ticket_message() from public, anon, authenticated;
create trigger ticket_messages_prepare before insert on public.ticket_messages
  for each row execute function private.prepare_ticket_message();
create trigger ticket_messages_after after insert on public.ticket_messages
  for each row execute function private.after_ticket_message();

grant select, insert, update, delete on public.agreements, public.company_events, public.ticket_messages to authenticated;
revoke all on public.agreements, public.company_events, public.ticket_messages from anon;
alter table public.agreements enable row level security;
alter table public.company_events enable row level security;
alter table public.ticket_messages enable row level security;

create policy agreements_select on public.agreements for select to authenticated
  using (private.is_admin() or company_id = private.current_company_id());
create policy agreements_admin on public.agreements for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy events_select on public.company_events for select to authenticated
  using (private.is_admin() or (visible and company_id = private.current_company_id()));
create policy events_admin on public.company_events for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy messages_select on public.ticket_messages for select to authenticated
  using (private.is_admin() or (not internal and company_id = private.current_company_id()));
create policy messages_insert on public.ticket_messages for insert to authenticated
  with check (company_id = private.current_company_id() and author_id = auth.uid() and not from_staff and not internal);
create policy messages_admin on public.ticket_messages for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

alter table public.contact_requests
  add column status text not null default 'ny' check (status in ('ny', 'kontaktad', 'offert', 'kund', 'avslutad')),
  add column note text check (note is null or char_length(note) <= 2000);
update public.contact_requests set status = 'avslutad' where handled;
drop policy contact_insert on public.contact_requests;
create policy contact_insert on public.contact_requests for insert to anon, authenticated
  with check (handled = false and status = 'ny' and note is null);

-- ---------- Extra skydd (säkerhetstest 2026-12-03), samma som sakerhet-2026-12-03.sql
revoke all on table public.companies, public.invoices, public.profiles, public.services,
  public.tickets, public.user_roles, public.contact_requests from anon;
grant insert on table public.contact_requests to anon;
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
