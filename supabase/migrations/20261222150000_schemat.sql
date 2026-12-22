-- =====================================================================
-- TEK-KK: schemat bazy danych
-- Zasada: aplikacja w przeglądarce niczego nie „ukrywa” sama. O tym, kto
-- co widzi i zmienia, decyduje serwer (RLS = Row Level Security, czyli
-- reguły sprawdzane przy każdym wierszu tabeli).
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- ---------- LUDZIE I PROJEKTY ----------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text not null,
  position text,
  phone text,
  is_admin boolean not null default false,
  active boolean not null default true,
  must_change_password boolean not null default true,
  team_access smallint not null default 0 check (team_access between 0 and 2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.org_settings (
  id uuid primary key default gen_random_uuid(),
  only_row boolean not null default true unique check (only_row),
  name text not null default '',
  nip text,
  address text,
  updated_at timestamptz not null default now()
);
insert into public.org_settings(name) values ('Bin – Biuro Inżynierskie Sp. z o.o.');

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  address text,
  client_name text,
  status text not null default 'w_realizacji' check (status in ('przygotowanie','w_realizacji','zakonczony')),
  start_date date,
  finish_date date,
  description text,
  settings jsonb not null default '{"prep_days":7,"tender_days":21,"delivery_days":14,"remind_days":14}',
  is_demo boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.project_members (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('prezes','kierownik_budowy','inzynier','projektant')),
  perms jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (project_id, user_id)
);

create table public.login_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  event text not null default 'otwarcie' check (event in ('logowanie','otwarcie')),
  device text,
  at timestamptz not null default now()
);
create index on public.login_log(user_id, at desc);

create table public.presence (
  id uuid primary key references public.profiles(id) on delete cascade,
  last_login_at timestamptz,
  last_seen_at timestamptz
);

-- ---------- KONTRAHENCI, UMOWY ----------------------------------------
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  nip text,
  address text,
  representative text,
  contact_person text,
  email text,
  phone text,
  branch text,
  note text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- DOKUMENTY I RYSUNKI ---------------------------------------
create table public.drawings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  number text not null,
  title text not null default '',
  branch text not null default 'Architektura',
  current_revision_id uuid,
  archived boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.drawings(project_id);

create table public.drawing_revisions (
  id uuid primary key default gen_random_uuid(),
  drawing_id uuid not null references public.drawings(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  rev text not null,
  rev_date date,
  file_path text not null,
  file_name text not null,
  file_type text not null check (file_type in ('pdf','dxf')),
  size bigint,
  note text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.drawing_revisions(drawing_id);
create index on public.drawing_revisions(file_path);
alter table public.drawings add constraint drawings_current_rev_fk
  foreign key (current_revision_id) references public.drawing_revisions(id) on delete set null;

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null,
  category text not null default 'Inne',
  visibility text[] not null default '{}',
  current_version_id uuid,
  note text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.documents(project_id);

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  label text not null default '1',
  version_date date,
  file_path text not null,
  file_name text not null,
  mime text,
  size bigint,
  note text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.document_versions(document_id);
create index on public.document_versions(file_path);
alter table public.documents add constraint documents_current_ver_fk
  foreign key (current_version_id) references public.document_versions(id) on delete set null;

-- Tekst wyciągnięty z plików: czyta go wyszukiwarka i Claude
create table public.file_texts (
  id uuid primary key default gen_random_uuid(),
  file_path text not null unique,
  project_id uuid references public.projects(id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now()
);

-- ---------- UMOWY, HARMONOGRAM, ZAKRES --------------------------------
create table public.contracts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  number text,
  kind text not null default 'umowa' check (kind in ('umowa','zlecenie','aneks')),
  direction text not null default 'koszt' check (direction in ('koszt','przychod')),
  parent_id uuid references public.contracts(id) on delete set null,
  company_id uuid references public.companies(id) on delete set null,
  subject text not null default '',
  branch text,
  value_net numeric(14,2),
  vat_rate numeric(5,2) not null default 23,
  currency text not null default 'PLN',
  status text not null default 'do_przygotowania'
    check (status in ('do_przygotowania','w_przygotowaniu','wyslana','podpisana','zakonczona','rozwiazana')),
  sent_date date,
  signed_date date,
  start_date date,
  end_date date,
  retention_pct numeric(5,2),
  payment_days int,
  note text,
  fields jsonb not null default '{}',
  document_id uuid references public.documents(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.contracts(project_id);

create table public.contract_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  branch text,
  kind text not null default 'umowa',
  file_path text not null,
  file_name text not null,
  fields text[] not null default '{}',
  note text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.schedule_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  uid text,
  wbs text,
  name text not null,
  start_date date,
  finish_date date,
  baseline_start date,
  baseline_finish date,
  progress smallint not null default 0 check (progress between 0 and 100),
  is_milestone boolean not null default false,
  is_summary boolean not null default false,
  outline_level smallint not null default 1,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.schedule_tasks(project_id);

create table public.scope_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  lp text,
  branch text not null default '',
  name text not null,
  description text,
  unit text,
  qty numeric,
  task_id uuid references public.schedule_tasks(id) on delete set null,
  start_override date,
  prep_days int,
  tender_days int,
  delivery_days int,
  status text not null default 'do_policzenia'
    check (status in ('do_policzenia','policzone','zapytanie','negocjacje','umowa','wlasne')),
  owner_id uuid references public.profiles(id) on delete set null,
  contract_id uuid references public.contracts(id) on delete set null,
  note text,
  source text not null default 'reczne' check (source in ('reczne','import','ai')),
  confirmed boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.scope_items(project_id);

-- Budżet osobno, żeby osoba z dostępem do harmonogramu nie widziała kwot
create table public.scope_costs (
  id uuid primary key references public.scope_items(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  budget_net numeric(14,2),
  updated_at timestamptz not null default now()
);

-- ---------- SPRAWY (uwagi, zakres do pamiętania, notatki, ryzyka) -----
create table public.issues (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  num int,
  kind text not null default 'uwaga' check (kind in ('uwaga','zakres','notatka','zadanie','ryzyko')),
  title text not null,
  description text,
  status text not null default 'nowa' check (status in ('nowa','w_toku','do_sprawdzenia','zamknieta')),
  weight smallint not null default 2 check (weight between 1 and 4),
  due_date date,
  assignee_id uuid references public.profiles(id) on delete set null,
  company_name text,
  location text,
  drawing_id uuid references public.drawings(id) on delete set null,
  revision_id uuid references public.drawing_revisions(id) on delete set null,
  document_id uuid references public.documents(id) on delete cascade,
  page int not null default 1,
  x double precision,
  y double precision,
  space text check (space in ('pdf','dxf','img')),
  shape jsonb,
  probability smallint check (probability between 1 and 5),
  impact smallint check (impact between 1 and 5),
  mitigation text,
  is_private boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references public.profiles(id) on delete set null
);
create index on public.issues(project_id);
create index on public.issues(drawing_id);

create table public.issue_comments (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.issues(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null default 'komentarz' check (kind in ('komentarz','zmiana')),
  body text not null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.issue_comments(issue_id);

create table public.alert_states (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  key text not null,
  status text not null default 'nowy' check (status in ('nowy','w_toku','odlozony','zamkniety')),
  snooze_until date,
  note text,
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (project_id, key)
);

-- ---------- USTALENIA -------------------------------------------------
create table public.decisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  num int,
  happened_on date not null default current_date,
  happened_at time,
  title text not null,
  content text,
  source text not null default 'inne'
    check (source in ('mail','spotkanie','telefon','pismo','zdjecie','audio','dokument','inne')),
  participants text,
  status text not null default 'do_potwierdzenia' check (status in ('obowiazuje','do_potwierdzenia','nieaktualne')),
  ai_state text not null default 'brak' check (ai_state in ('brak','oczekuje','gotowe')),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.decisions(project_id, happened_on);

-- ---------- FAKTURY ---------------------------------------------------
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete set null,
  direction text not null check (direction in ('koszt','przychod')),
  number text not null,
  ksef_number text,
  kind text not null default 'VAT',
  issue_date date,
  sale_date date,
  due_date date,
  seller_nip text,
  seller_name text,
  buyer_nip text,
  buyer_name text,
  net numeric(14,2),
  vat numeric(14,2),
  gross numeric(14,2),
  currency text not null default 'PLN',
  contract_id uuid references public.contracts(id) on delete set null,
  corrected_number text,
  status text not null default 'do_sprawdzenia' check (status in ('do_sprawdzenia','zgodna','rozbieznosc')),
  source text not null default 'reczna' check (source in ('ksef','reczna')),
  note text,
  file_path text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index invoices_seller_number on public.invoices(coalesce(seller_nip,''), number);
create index on public.invoices(project_id);

create table public.payment_plan (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  planned_date date not null,
  amount_net numeric(14,2) not null default 0,
  invoice_id uuid references public.invoices(id) on delete set null,
  skipped boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.payment_plan(contract_id);

-- Zestawienie z księgowości wczytane do porównania
create table public.accounting_rows (
  id uuid primary key default gen_random_uuid(),
  period text not null,
  direction text not null check (direction in ('koszt','przychod')),
  number text not null,
  nip text,
  name text,
  issue_date date,
  gross numeric(14,2),
  created_at timestamptz not null default now()
);

-- ---------- ZESPÓŁ ----------------------------------------------------
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  user_id uuid unique references public.profiles(id) on delete set null,
  position text,
  limits jsonb not null default '{}', -- {"2027":{"days":26,"carried":3}}
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.leaves (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null default 'wypoczynkowy'
    check (kind in ('wypoczynkowy','na_zadanie','okolicznosciowy','bezplatny','odbior_nadgodzin','inna_nieobecnosc')),
  date_from date not null,
  date_to date not null,
  days numeric(5,1) not null,
  status text not null default 'wniosek' check (status in ('wniosek','zatwierdzony','odrzucony')),
  note text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  approved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (date_to >= date_from)
);
create index on public.leaves(employee_id);

create table public.calendar_periods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'ferie' check (kind in ('ferie','wakacje','przerwa','firma')),
  date_from date not null,
  date_to date not null,
  created_at timestamptz not null default now()
);
-- Źródło: komunikat MEN, kalendarz roku szkolnego 2026/2027 (kuratorium.waw.pl)
insert into public.calendar_periods(name, kind, date_from, date_to) values
 ('Zimowa przerwa świąteczna','przerwa','2026-12-23','2026-12-31'),
 ('Ferie: dolnośląskie, łódzkie, opolskie, podkarpackie, podlaskie, śląskie','ferie','2027-01-18','2027-01-31'),
 ('Ferie: lubelskie, mazowieckie, pomorskie, świętokrzyskie','ferie','2027-02-01','2027-02-14'),
 ('Ferie: kujawsko-pomorskie, lubuskie, małopolskie, warmińsko-mazurskie, wielkopolskie, zachodniopomorskie','ferie','2027-02-15','2027-02-28'),
 ('Wiosenna przerwa świąteczna','przerwa','2027-03-25','2027-03-30'),
 ('Wakacje letnie','wakacje','2027-06-26','2027-08-31');

create table public.advances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  given_on date not null default current_date,
  amount numeric(12,2) not null,
  purpose text,
  returned numeric(12,2) not null default 0,
  status text not null default 'otwarta' check (status in ('otwarta','rozliczona')),
  settled_on date,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.advance_items (
  id uuid primary key default gen_random_uuid(),
  advance_id uuid not null references public.advances(id) on delete cascade,
  spent_on date not null default current_date,
  description text not null,
  amount numeric(12,2) not null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

-- ---------- ZAŁĄCZNIKI, AI, HISTORIA ----------------------------------
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  parent_type text not null check (parent_type in ('sprawa','ustalenie','umowa','zaliczka')),
  parent_id uuid not null,
  file_path text not null,
  file_name text not null,
  mime text,
  size bigint,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.attachments(parent_id);
create index on public.attachments(file_path);

create table public.ai_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null default 'inne' check (kind in ('ustalenia','zakres','umowa','rewizja','ryzyka','inne')),
  title text not null,
  instruction text,
  ref_type text,
  ref_id uuid,
  status text not null default 'oczekuje' check (status in ('oczekuje','w_toku','gotowe','blad')),
  result text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.activity (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  module text not null,
  action text not null,
  label text,
  ref_id uuid,
  at timestamptz not null default now()
);
create index on public.activity(project_id, at desc);

-- ---------- TABELE UKRYTE (niedostępne z aplikacji) -------------------
create table private.setup (id boolean primary key default true check (id), code_hash text, used_at timestamptz);
create table private.ai_tokens (
  token_hash text primary key,
  file_path text not null,
  mode text not null check (mode in ('read','write')),
  expires_at timestamptz not null
);
revoke all on all tables in schema private from public, anon, authenticated;

-- =====================================================================
-- FUNKCJE UPRAWNIEŃ
-- security definer = funkcja działa z prawami właściciela bazy, więc może
-- sprawdzić tabelę uprawnień, zanim użytkownik cokolwiek zobaczy.
-- =====================================================================
create function private.is_active() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles where id = auth.uid() and active)
$$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles where id = auth.uid() and active and is_admin)
$$;
-- poziom: 0 brak, 1 podgląd, 2 edycja
create function private.can(p uuid, m text, lvl int) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or exists(
    select 1 from public.project_members pm join public.profiles pr on pr.id = pm.user_id
    where pm.project_id = p and pm.user_id = auth.uid() and pr.active
      and coalesce((pm.perms->>m)::int, 0) >= lvl)
$$;
create function private.can_any(m text, lvl int) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or exists(
    select 1 from public.project_members pm join public.profiles pr on pr.id = pm.user_id
    where pm.user_id = auth.uid() and pr.active and coalesce((pm.perms->>m)::int, 0) >= lvl)
$$;
create function private.is_member(p uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or exists(
    select 1 from public.project_members pm join public.profiles pr on pr.id = pm.user_id
    where pm.project_id = p and pm.user_id = auth.uid() and pr.active)
$$;
create function private.member_role(p uuid) returns text language sql stable security definer set search_path = '' as $$
  select role from public.project_members where project_id = p and user_id = auth.uid()
$$;
create function private.shares_project(u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active() and exists(
    select 1 from public.project_members a join public.project_members b on a.project_id = b.project_id
    where a.user_id = auth.uid() and b.user_id = u)
$$;
create function private.team_level() returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select case when is_admin then 2 else team_access end from public.profiles where id = auth.uid() and active), 0)
$$;
create function private.is_my_employee(e uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active() and exists(select 1 from public.employees where id = e and user_id = auth.uid())
$$;
create function private.is_my_advance(a uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active() and exists(
    select 1 from public.advances ad join public.employees e on e.id = ad.employee_id
    where ad.id = a and e.user_id = auth.uid())
$$;
create function private.can_see_document(d uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.documents x where x.id = d and private.can(x.project_id,'dokumenty',1)
    and (private.is_admin() or private.member_role(x.project_id) = any(x.visibility)))
$$;
create function private.issue_visible(p uuid, k text, priv boolean, author uuid, assignee uuid, doc uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_member(p)
    and (private.can(p,'sprawy',1) or assignee = auth.uid())
    and (not priv or author = auth.uid() or assignee = auth.uid() or private.is_admin())
    and (k <> 'ryzyko' or private.can(p,'ryzyka',1))
    and (doc is null or private.can_see_document(doc))
$$;
create function private.can_see_issue(i uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.issues x where x.id = i
    and private.issue_visible(x.project_id, x.kind, x.is_private, x.created_by, x.assignee_id, x.document_id))
$$;
create function private.can_see_parent(t text, pid uuid, parent uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select case t
    when 'sprawa' then private.can_see_issue(parent)
    when 'ustalenie' then exists(select 1 from public.decisions d where d.id = parent and private.can(d.project_id,'ustalenia',1))
    when 'umowa' then exists(select 1 from public.contracts c where c.id = parent and private.can(c.project_id,'umowy',1))
    when 'zaliczka' then private.team_level() >= 1 or private.is_my_advance(parent)
    else false end
$$;
create function private.can_edit_parent(t text, pid uuid, parent uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select case t
    when 'sprawa' then private.can_see_issue(parent) and exists(select 1 from public.issues x where x.id = parent
        and (private.can(x.project_id,'sprawy',2) or x.assignee_id = auth.uid()))
    when 'ustalenie' then exists(select 1 from public.decisions d where d.id = parent and private.can(d.project_id,'ustalenia',2))
    when 'umowa' then exists(select 1 from public.contracts c where c.id = parent and private.can(c.project_id,'umowy',2))
    when 'zaliczka' then private.team_level() >= 2 or private.is_my_advance(parent)
    else false end
$$;

-- Pliki: ścieżka = <id projektu | global>/<moduł>/<losowe id>/<nazwa>
create function private.storage_can_write(n text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare scope text := split_part(n,'/',1); m text := split_part(n,'/',2); p uuid;
begin
  if not private.is_active() then return false; end if;
  if scope = 'global' then
    return case m
      when 'zespol' then private.team_level() >= 2 or exists(select 1 from public.employees where user_id = auth.uid())
      when 'umowy' then private.can_any('umowy',2)
      when 'faktury' then private.can_any('faktury',2)
      else false end;
  end if;
  begin p := scope::uuid; exception when others then return false; end;
  if m = 'sprawy' then
    return private.can(p,'sprawy',2) or exists(select 1 from public.issues where project_id = p and assignee_id = auth.uid() and private.is_member(p));
  end if;
  return m in ('rysunki','dokumenty','umowy','faktury','ustalenia') and private.can(p, m, 2);
end $$;
create function private.storage_can_read(n text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active() and (
    exists(select 1 from public.drawing_revisions r where r.file_path = n and private.can(r.project_id,'rysunki',1))
    or exists(select 1 from public.document_versions v where v.file_path = n and private.can_see_document(v.document_id))
    or exists(select 1 from public.attachments a where a.file_path = n and private.can_see_parent(a.parent_type, a.project_id, a.parent_id))
    or exists(select 1 from public.contract_templates t where t.file_path = n and private.can_any('umowy',1))
    or exists(select 1 from public.invoices i where i.file_path = n
        and (case when i.project_id is null then private.can_any('faktury',2) else private.can(i.project_id,'faktury',1) end)))
$$;

-- =====================================================================
-- WYZWALACZE (trigger = czynność, którą baza wykonuje sama przy zapisie)
-- =====================================================================
create function private.touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create function private.stamp_author() returns trigger language plpgsql set search_path = '' as $$
begin if auth.uid() is not null then new.created_by := auth.uid(); end if; return new; end $$;

create function private.next_num() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext(tg_table_name || new.project_id::text));
  execute format('select coalesce(max(num),0)+1 from public.%I where project_id = $1', tg_table_name) into new.num using new.project_id;
  return new;
end $$;
create trigger num before insert on public.issues for each row execute function private.next_num();
create trigger num before insert on public.decisions for each row execute function private.next_num();

do $$ declare t text; begin
  foreach t in array array['profiles','org_settings','projects','companies','drawings','documents','contracts','schedule_tasks','scope_items','scope_costs','issues','alert_states','decisions','invoices','employees','leaves','advances'] loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch()', t);
  end loop;
  foreach t in array array['projects','companies','drawings','drawing_revisions','documents','document_versions','contracts','contract_templates','issues','issue_comments','decisions','invoices','leaves','advances','advance_items','attachments','ai_jobs'] loop
    execute format('create trigger author before insert on public.%I for each row execute function private.stamp_author()', t);
  end loop;
end $$;

-- Nowa rewizja / wersja staje się obowiązującą
create function private.set_current() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'drawing_revisions' then update public.drawings set current_revision_id = new.id where id = new.drawing_id;
  else update public.documents set current_version_id = new.id where id = new.document_id; end if;
  return null;
end $$;
create trigger set_current after insert on public.drawing_revisions for each row execute function private.set_current();
create trigger set_current after insert on public.document_versions for each row execute function private.set_current();

-- Sprawy: osoba bez prawa edycji może w swojej sprawie zmienić tylko status
create function private.issue_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare names jsonb := '{"nowa":"nowa","w_toku":"w toku","do_sprawdzenia":"do sprawdzenia","zamknieta":"zamknięta"}';
begin
  if auth.uid() is not null and not private.can(new.project_id,'sprawy',2)
     and (to_jsonb(new) - array['status','updated_at','closed_at','closed_by']) is distinct from (to_jsonb(old) - array['status','updated_at','closed_at','closed_by']) then
    raise exception 'Możesz zmienić tylko status przypisanej sprawy' using errcode = '42501';
  end if;
  if new.project_id is distinct from old.project_id then raise exception 'Nie można przenieść sprawy do innego projektu'; end if;
  if new.status = 'zamknieta' and old.status <> 'zamknieta' then new.closed_at := now(); new.closed_by := auth.uid();
  elsif new.status <> 'zamknieta' then new.closed_at := null; new.closed_by := null; end if;
  if new.status is distinct from old.status then
    insert into public.issue_comments(issue_id, project_id, kind, body, created_by)
    values (new.id, new.project_id, 'zmiana', 'Status: ' || (names->>old.status) || ' → ' || (names->>new.status), auth.uid());
  end if;
  return new;
end $$;
create trigger guard before update on public.issues for each row execute function private.issue_guard();

-- Wniosek urlopowy: pracownik składa, zatwierdza osoba z edycją modułu Zespół
create function private.leave_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if private.team_level() < 2 then new.status := 'wniosek'; new.approved_by := null;
  elsif new.status <> 'wniosek' and (tg_op = 'INSERT' or old.status is distinct from new.status) then new.approved_by := auth.uid(); end if;
  return new;
end $$;
create trigger guard before insert or update on public.leaves for each row execute function private.leave_guard();

create function private.profile_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.is_admin and old.active and (not new.is_admin or not new.active)
     and not exists(select 1 from public.profiles where is_admin and active and id <> old.id) then
    raise exception 'W aplikacji musi zostać co najmniej jeden aktywny administrator';
  end if;
  return new;
end $$;
create trigger guard before update on public.profiles for each row execute function private.profile_guard();

-- Historia zmian do pulpitu
create function private.log_activity() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); lbl text; pid uuid; act text;
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - array['updated_at','current_revision_id','current_version_id']) = (to_jsonb(old) - array['updated_at','current_revision_id','current_version_id']) then return null; end if;
  if (r->>'is_private')::boolean is true then return null; end if;
  pid := (r->>'project_id')::uuid;
  if tg_op = 'DELETE' and not exists(select 1 from public.projects where id = pid) then return null; end if;
  lbl := case tg_table_name
    when 'drawing_revisions' then (select d.number || ' rew. ' || (r->>'rev') from public.drawings d where d.id = (r->>'drawing_id')::uuid)
    when 'contracts' then coalesce(nullif(r->>'number',''), r->>'subject')
    when 'invoices' then r->>'number'
    else coalesce(r->>'title', r->>'name') end;
  act := case tg_op when 'INSERT' then 'dodano' when 'DELETE' then 'usunięto'
    else case when to_jsonb(old)->>'status' is distinct from r->>'status' then 'zmieniono status' else 'zmieniono' end end;
  insert into public.activity(project_id, user_id, module, action, label, ref_id) values (pid, auth.uid(), tg_argv[0], act, lbl, (r->>'id')::uuid);
  return null;
end $$;
create trigger log after insert or update or delete on public.issues for each row execute function private.log_activity('sprawy');
create trigger log after insert or delete on public.drawing_revisions for each row execute function private.log_activity('rysunki');
create trigger log after insert or update or delete on public.contracts for each row execute function private.log_activity('umowy');
create trigger log after insert or update or delete on public.invoices for each row execute function private.log_activity('faktury');
create trigger log after insert or update or delete on public.decisions for each row execute function private.log_activity('ustalenia');

-- =====================================================================
-- REGUŁY DOSTĘPU (RLS)
-- =====================================================================
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

create policy sel on public.profiles for select to authenticated using (id = (select auth.uid()) or (select private.is_admin()) or (is_admin and (select private.is_active())) or private.shares_project(id));
create policy upd on public.profiles for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy sel on public.org_settings for select to authenticated using ((select private.is_active()));
create policy upd on public.org_settings for update to authenticated using ((select private.is_admin()));

create policy sel on public.projects for select to authenticated using (private.is_member(id));
create policy ins on public.projects for insert to authenticated with check ((select private.is_admin()));
create policy upd on public.projects for update to authenticated using ((select private.is_admin()));
create policy del on public.projects for delete to authenticated using ((select private.is_admin()));

create policy sel on public.project_members for select to authenticated using (private.is_member(project_id));
create policy ins on public.project_members for insert to authenticated with check ((select private.is_admin()));
create policy upd on public.project_members for update to authenticated using ((select private.is_admin()));
create policy del on public.project_members for delete to authenticated using ((select private.is_admin()));

create policy sel on public.login_log for select to authenticated using ((select private.is_admin()));
create policy sel on public.presence for select to authenticated using ((select private.is_admin()));

create policy sel on public.companies for select to authenticated using ((select private.can_any('umowy',1)));
create policy ins on public.companies for insert to authenticated with check ((select private.can_any('umowy',2)));
create policy upd on public.companies for update to authenticated using ((select private.can_any('umowy',2)));
create policy del on public.companies for delete to authenticated using ((select private.is_admin()));

-- Tabele, w których prawo wynika wprost z modułu projektu
do $$ declare r record; begin
  for r in select * from (values
    ('drawings','rysunki'),('drawing_revisions','rysunki'),
    ('schedule_tasks','harmonogram'),('scope_items','harmonogram'),
    ('scope_costs','umowy'),('contracts','umowy'),('payment_plan','umowy'),
    ('decisions','ustalenia')) v(t,m) loop
    execute format('create policy sel on public.%I for select to authenticated using (private.can(project_id,%L,1))', r.t, r.m);
    execute format('create policy ins on public.%I for insert to authenticated with check (private.can(project_id,%L,2))', r.t, r.m);
    execute format('create policy upd on public.%I for update to authenticated using (private.can(project_id,%L,2)) with check (private.can(project_id,%L,2))', r.t, r.m, r.m);
    execute format('create policy del on public.%I for delete to authenticated using (private.can(project_id,%L,2))', r.t, r.m);
  end loop;
end $$;

-- Dokumenty: poziom wglądu ustawiany osobno dla każdego dokumentu
create policy sel on public.documents for select to authenticated using (private.can(project_id,'dokumenty',1)
  and ((select private.is_admin()) or private.member_role(project_id) = any(visibility)));
create policy ins on public.documents for insert to authenticated with check (private.can(project_id,'dokumenty',2)
  and ((select private.is_admin()) or private.member_role(project_id) = any(visibility)));
create policy upd on public.documents for update to authenticated using (private.can(project_id,'dokumenty',2)
  and ((select private.is_admin()) or private.member_role(project_id) = any(visibility)))
  with check (private.can(project_id,'dokumenty',2) and ((select private.is_admin()) or private.member_role(project_id) = any(visibility)));
create policy del on public.documents for delete to authenticated using ((select private.is_admin()));
create policy sel on public.document_versions for select to authenticated using (private.can_see_document(document_id));
create policy ins on public.document_versions for insert to authenticated with check (private.can(project_id,'dokumenty',2) and private.can_see_document(document_id));
create policy del on public.document_versions for delete to authenticated using ((select private.is_admin()));

create policy sel on public.file_texts for select to authenticated using (private.storage_can_read(file_path));
create policy ins on public.file_texts for insert to authenticated with check (private.storage_can_write(file_path));

-- Sprawy
create policy sel on public.issues for select to authenticated using (private.issue_visible(project_id, kind, is_private, created_by, assignee_id, document_id));
create policy ins on public.issues for insert to authenticated with check (private.can(project_id,'sprawy',2)
  and (kind <> 'ryzyko' or private.can(project_id,'ryzyka',2)) and (document_id is null or private.can_see_document(document_id)));
create policy upd on public.issues for update to authenticated
  using (private.issue_visible(project_id, kind, is_private, created_by, assignee_id, document_id)
    and (private.can(project_id,'sprawy',2) or assignee_id = (select auth.uid())))
  with check (private.can(project_id,'sprawy',2) or assignee_id = (select auth.uid()));
create policy del on public.issues for delete to authenticated using ((select private.is_admin()) or (created_by = (select auth.uid()) and private.can(project_id,'sprawy',2)));
create policy sel on public.issue_comments for select to authenticated using (private.can_see_issue(issue_id));
create policy ins on public.issue_comments for insert to authenticated with check (kind = 'komentarz' and private.can_edit_parent('sprawa', project_id, issue_id));

create policy sel on public.alert_states for select to authenticated using (private.is_member(project_id));
create policy ins on public.alert_states for insert to authenticated with check (private.can(project_id,'ryzyka',2));
create policy upd on public.alert_states for update to authenticated using (private.can(project_id,'ryzyka',2));

-- Faktury: nieprzypisane do projektu widzi tylko osoba z edycją faktur
create policy sel on public.invoices for select to authenticated using (case when project_id is null then private.can_any('faktury',2) else private.can(project_id,'faktury',1) end);
create policy ins on public.invoices for insert to authenticated with check (case when project_id is null then private.can_any('faktury',2) else private.can(project_id,'faktury',2) end);
create policy upd on public.invoices for update to authenticated
  using (case when project_id is null then private.can_any('faktury',2) else private.can(project_id,'faktury',2) end)
  with check (case when project_id is null then private.can_any('faktury',2) else private.can(project_id,'faktury',2) end);
create policy del on public.invoices for delete to authenticated using (case when project_id is null then private.can_any('faktury',2) else private.can(project_id,'faktury',2) end);
create policy alls on public.accounting_rows for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy sel on public.contract_templates for select to authenticated using ((select private.can_any('umowy',1)));
create policy ins on public.contract_templates for insert to authenticated with check ((select private.can_any('umowy',2)));
create policy upd on public.contract_templates for update to authenticated using ((select private.can_any('umowy',2)));
create policy del on public.contract_templates for delete to authenticated using ((select private.can_any('umowy',2)));

-- Zespół: każdy widzi siebie, reszta wg poziomu dostępu
create policy sel on public.employees for select to authenticated using ((select private.team_level()) >= 1 or (user_id = (select auth.uid()) and (select private.is_active())));
create policy ins on public.employees for insert to authenticated with check ((select private.team_level()) >= 2);
create policy upd on public.employees for update to authenticated using ((select private.team_level()) >= 2);
create policy del on public.employees for delete to authenticated using ((select private.is_admin()));
create policy sel on public.leaves for select to authenticated using ((select private.team_level()) >= 1 or private.is_my_employee(employee_id));
create policy ins on public.leaves for insert to authenticated with check ((select private.team_level()) >= 2 or private.is_my_employee(employee_id));
create policy upd on public.leaves for update to authenticated using ((select private.team_level()) >= 2 or (status = 'wniosek' and private.is_my_employee(employee_id)))
  with check ((select private.team_level()) >= 2 or private.is_my_employee(employee_id));
create policy del on public.leaves for delete to authenticated using ((select private.team_level()) >= 2 or (status = 'wniosek' and private.is_my_employee(employee_id)));
create policy sel on public.calendar_periods for select to authenticated using ((select private.is_active()));
create policy ins on public.calendar_periods for insert to authenticated with check ((select private.team_level()) >= 2);
create policy del on public.calendar_periods for delete to authenticated using ((select private.team_level()) >= 2);
create policy sel on public.advances for select to authenticated using ((select private.team_level()) >= 1 or private.is_my_employee(employee_id));
create policy ins on public.advances for insert to authenticated with check ((select private.team_level()) >= 2);
create policy upd on public.advances for update to authenticated using ((select private.team_level()) >= 2);
create policy del on public.advances for delete to authenticated using ((select private.team_level()) >= 2);
create policy sel on public.advance_items for select to authenticated using ((select private.team_level()) >= 1 or private.is_my_advance(advance_id));
create policy ins on public.advance_items for insert to authenticated with check ((select private.team_level()) >= 2
  or (private.is_my_advance(advance_id) and exists(select 1 from public.advances a where a.id = advance_id and a.status = 'otwarta')));
create policy del on public.advance_items for delete to authenticated using ((select private.team_level()) >= 2
  or (created_by = (select auth.uid()) and exists(select 1 from public.advances a where a.id = advance_id and a.status = 'otwarta')));

create policy sel on public.attachments for select to authenticated using (private.can_see_parent(parent_type, project_id, parent_id));
create policy ins on public.attachments for insert to authenticated with check (private.can_edit_parent(parent_type, project_id, parent_id));
create policy del on public.attachments for delete to authenticated using ((select private.is_admin()) or (created_by = (select auth.uid()) and private.can_edit_parent(parent_type, project_id, parent_id)));

create policy sel on public.ai_jobs for select to authenticated using ((select private.is_admin()));
create policy ins on public.ai_jobs for insert to authenticated with check ((select private.is_admin()));
create policy upd on public.ai_jobs for update to authenticated using ((select private.is_admin()));
create policy del on public.ai_jobs for delete to authenticated using ((select private.is_admin()));

create policy sel on public.activity for select to authenticated using (private.can(project_id, module, 1)
  and (module <> 'sprawy' or ref_id is null or action = 'usunięto' or private.can_see_issue(ref_id)));

-- ---------- PLIKI (Supabase Storage) ----------------------------------
insert into storage.buckets(id, name, public, file_size_limit) values ('tek-kk','tek-kk',false,52428800) on conflict (id) do nothing;
create policy tekkk_sel on storage.objects for select to authenticated using (bucket_id = 'tek-kk'
  and (private.storage_can_read(name) or (owner_id = (select auth.uid())::text and private.storage_can_write(name))));
create policy tekkk_ins on storage.objects for insert to authenticated with check (bucket_id = 'tek-kk' and private.storage_can_write(name));
create policy tekkk_del on storage.objects for delete to authenticated using (bucket_id = 'tek-kk'
  and ((select private.is_admin()) or (owner_id = (select auth.uid())::text and private.storage_can_write(name))));

-- =====================================================================
-- FUNKCJE WYWOŁYWANE Z APLIKACJI
-- =====================================================================
create function public.register_login(p_event text, p_device text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_active() then raise exception 'Konto jest nieaktywne' using errcode = '42501'; end if;
  insert into public.login_log(user_id, event, device) values (auth.uid(), case when p_event = 'logowanie' then 'logowanie' else 'otwarcie' end, left(p_device,120));
  insert into public.presence(id, last_login_at, last_seen_at) values (auth.uid(), now(), now())
  on conflict (id) do update set last_seen_at = now(), last_login_at = case when p_event = 'logowanie' then now() else public.presence.last_login_at end;
end $$;
create function public.touch_seen() returns void language sql security definer set search_path = '' as $$
  update public.presence set last_seen_at = now() where id = auth.uid()
$$;
create function public.password_changed() returns void language sql security definer set search_path = '' as $$
  update public.profiles set must_change_password = false where id = auth.uid()
$$;

-- 1400000 zapisane jako 1 400 000
create function private.zl(n numeric) returns text language sql immutable set search_path = '' as $$ select replace(to_char(round(n),'FM999,999,999,990'), ',', ' ') $$;

-- Alerty liczone na serwerze z aktualnych danych. „security invoker” =
-- każdy dostaje tylko alerty z danych, które i tak może zobaczyć.
create function public.project_alerts(p uuid)
returns table(key text, kind text, severity int, title text, detail text, due date, module text, ref_table text, ref_id uuid, status text, note text, snooze_until date)
language sql stable security invoker set search_path = '' as $$
with cfg as (
  select coalesce((settings->>'prep_days')::int,7) prep, coalesce((settings->>'tender_days')::int,21) tender,
         coalesce((settings->>'delivery_days')::int,14) delivery, coalesce((settings->>'remind_days')::int,14) remind,
         (now() at time zone 'Europe/Warsaw')::date today
  from public.projects where id = p and status <> 'zakonczony'
),
sc as (
  select s.*, coalesce(s.start_override, t.start_date) start_on,
    coalesce(s.start_override, t.start_date) - coalesce(s.delivery_days, c.delivery) contract_by,
    coalesce(s.start_override, t.start_date) - coalesce(s.delivery_days, c.delivery) - coalesce(s.tender_days, c.tender) rfq_by,
    coalesce(s.start_override, t.start_date) - coalesce(s.delivery_days, c.delivery) - coalesce(s.tender_days, c.tender) - coalesce(s.prep_days, c.prep) prep_by,
    c.today, c.remind,
    private.can(p,'umowy',1) sees_contracts,
    k.status contract_status
  from public.scope_items s cross join cfg c
  left join public.schedule_tasks t on t.id = s.task_id
  left join public.contracts k on k.id = s.contract_id
  where s.project_id = p and s.status <> 'wlasne'
),
steps as (
  select id, name, branch, start_on, today, remind,
    case status when 'do_policzenia' then prep_by when 'policzone' then rfq_by else contract_by end deadline,
    case status when 'do_policzenia' then 'policz' when 'policzone' then 'zapytaj' else 'umowa' end step
  from sc
  where start_on is not null and status <> 'umowa'
    and not (sees_contracts and start_on <= today + 3 and coalesce(contract_status,'') not in ('podpisana','zakonczona'))
),
raw as (
  select 'zakres:' || id || ':' || step as key, 'zakres'::text as kind,
    case when deadline < today - 7 then 4 when deadline <= today then 3 else 2 end as severity,
    (case step when 'policz' then 'Policz zakres i przygotuj zapytanie: ' when 'zapytaj' then 'Wyślij zapytanie ofertowe: ' else 'Podpisz umowę: ' end) || name as title,
    'Start robót ' || to_char(start_on,'DD.MM.YYYY') || case when branch <> '' then ', branża ' || branch else '' end as detail,
    deadline as due, 'harmonogram'::text as module, 'scope_items'::text as ref_table, id as ref_id
  from steps where deadline <= today + remind
  union all
  select 'bez_umowy:' || id, 'umowa', case when start_on <= today then 4 else 3 end,
    'Roboty bez podpisanej umowy: ' || name,
    case when start_on <= today then 'Zakres ruszył ' else 'Zakres rusza ' end || to_char(start_on,'DD.MM.YYYY') ||
      case when contract_status is null then ', brak umowy w ewidencji' else ', umowa czeka na podpis' end,
    start_on, 'umowy', 'scope_items', id
  from sc where sees_contracts and start_on <= today + 3 and coalesce(contract_status,'') not in ('podpisana','zakonczona')
  union all
  select 'niepowiazane', 'zakres', 2, 'Pozycje zakresu bez terminu: ' || count(*),
    'Powiąż je z harmonogramem albo wpisz datę startu, inaczej nie przypomnę o zapytaniu', null::date, 'harmonogram', 'scope_items', null::uuid
  from sc where start_on is null having count(*) > 0
  union all
  select 'ai_zakres', 'zakres', 1, 'Pozycje dodane przez AI do sprawdzenia: ' || count(*), 'Sprawdź i potwierdź je w tabeli zakresu', null, 'harmonogram', 'scope_items', null
  from sc where not confirmed having count(*) > 0
  union all
  select 'poslizg:' || t.id || ':' || (t.finish_date - t.baseline_finish), 'termin',
    case when t.finish_date - t.baseline_finish >= 14 then 4 when t.finish_date - t.baseline_finish >= 7 then 3 else 2 end,
    'Poślizg ' || (t.finish_date - t.baseline_finish) || ' dni: ' || t.name,
    'Plan pierwotny ' || to_char(t.baseline_finish,'DD.MM.YYYY') || ', teraz ' || to_char(t.finish_date,'DD.MM.YYYY'), t.finish_date, 'harmonogram','schedule_tasks', t.id
  from public.schedule_tasks t cross join cfg c where t.project_id = p and not t.is_summary and t.progress < 100 and t.finish_date - t.baseline_finish >= 3
  union all
  select 'po_terminie:' || t.id, 'termin', case when t.finish_date < c.today - 14 then 4 else 3 end,
    'Po terminie: ' || t.name, 'Koniec miał być ' || to_char(t.finish_date,'DD.MM.YYYY') || ', wykonanie ' || t.progress || '%', t.finish_date, 'harmonogram','schedule_tasks', t.id
  from public.schedule_tasks t cross join cfg c where t.project_id = p and not t.is_summary and t.progress < 100 and t.finish_date < c.today
  union all
  select 'nie_ruszylo:' || t.id, 'termin', case when t.start_date < c.today - 7 then 3 else 2 end,
    'Nie rozpoczęto: ' || t.name, 'Start miał być ' || to_char(t.start_date,'DD.MM.YYYY'), t.start_date, 'harmonogram','schedule_tasks', t.id
  from public.schedule_tasks t cross join cfg c where t.project_id = p and not t.is_summary and t.progress = 0 and t.start_date < c.today and t.finish_date >= c.today
  union all
  select 'umowa_wisi:' || k.id, 'umowa', case when k.start_date <= c.today + 7 then 3 else 2 end,
    'Umowa niepodpisana: ' || coalesce(nullif(k.number,''), k.subject), coalesce(co.name || ', ','') || 'w ewidencji od ' || to_char(k.created_at,'DD.MM.YYYY'), k.start_date, 'umowy','contracts', k.id
  from public.contracts k cross join cfg c left join public.companies co on co.id = k.company_id
  where k.project_id = p and k.status in ('do_przygotowania','w_przygotowaniu','wyslana')
    and (k.start_date <= c.today + 14 or k.created_at < now() - interval '14 days')
    and not exists(select 1 from sc where sc.contract_id = k.id and sc.start_on <= c.today + 3)
  union all
  select 'umowa_koniec:' || k.id, 'umowa', 2, 'Minął termin umowy: ' || coalesce(nullif(k.number,''), k.subject),
    'Koniec ' || to_char(k.end_date,'DD.MM.YYYY') || '. Zakończ ją w ewidencji albo dodaj aneks', k.end_date, 'umowy','contracts', k.id
  from public.contracts k cross join cfg c where k.project_id = p and k.status = 'podpisana' and k.end_date < c.today and k.kind <> 'aneks'
  union all
  select 'budzet:' || k.id, 'zakres', 3, 'Umowa przekracza budżet zakresu: ' || coalesce(nullif(k.number,''), k.subject),
    'Wartość ' || private.zl(k.value_net) || ' zł netto, budżet ' || private.zl(b.budget) || ' zł', null, 'umowy','contracts', k.id
  from public.contracts k join (select s.contract_id, sum(sc2.budget_net) budget from public.scope_items s join public.scope_costs sc2 on sc2.id = s.id where s.project_id = p group by 1) b on b.contract_id = k.id
  cross join cfg where k.project_id = p and k.direction = 'koszt' and b.budget > 0 and k.value_net > b.budget
  union all
  select 'brak_faktury:' || pp.id, 'faktura', case when k.direction = 'przychod' then case when pp.planned_date < c.today - 14 then 4 else 3 end else 2 end,
    (case when k.direction = 'przychod' then 'Nie wystawiono faktury: ' else 'Nie wpłynęła faktura: ' end) || pp.name,
    coalesce(co.name || ', ','') || 'plan ' || to_char(pp.planned_date,'DD.MM.YYYY') || ', ' || private.zl(pp.amount_net) || ' zł netto', pp.planned_date, 'faktury','payment_plan', pp.id
  from public.payment_plan pp join public.contracts k on k.id = pp.contract_id cross join cfg c left join public.companies co on co.id = k.company_id
  where pp.project_id = p and pp.invoice_id is null and not pp.skipped and pp.planned_date < c.today and k.status in ('podpisana','zakonczona') and private.can(p,'faktury',1)
  union all
  select 'faktura_bez_umowy:' || i.id, 'faktura', 3, 'Faktura bez umowy: ' || i.number, coalesce(case when i.direction = 'koszt' then i.seller_name else i.buyer_name end,'') || ', ' || private.zl(i.gross) || ' zł brutto', i.issue_date, 'faktury','invoices', i.id
  from public.invoices i cross join cfg where i.project_id = p and i.contract_id is null and i.status <> 'zgodna' and private.can(p,'umowy',1)
  union all
  select 'ponad_umowe:' || k.id, 'faktura', 4, 'Faktury przekraczają wartość umowy: ' || coalesce(nullif(k.number,''), k.subject),
    'Zafakturowano ' || private.zl(f.net) || ' zł netto, umowa z aneksami ' || private.zl(v.total) || ' zł', null, 'faktury','contracts', k.id
  from public.contracts k cross join cfg
  join (select contract_id, sum(net) net from public.invoices where project_id = p and contract_id is not null group by 1) f on f.contract_id = k.id
  join (select coalesce(parent_id, id) root, sum(value_net) total from public.contracts where project_id = p and status in ('podpisana','zakonczona') group by 1) v on v.root = k.id
  where k.project_id = p and k.parent_id is null and f.net > v.total + 1
  union all
  select 'sprawa:' || i.id, 'sprawa', least(4, i.weight + 1), 'Sprawa po terminie: ' || i.title,
    coalesce('Odpowiada: ' || pr.full_name, 'Brak osoby odpowiedzialnej'), i.due_date, 'sprawy','issues', i.id
  from public.issues i cross join cfg c left join public.profiles pr on pr.id = i.assignee_id
  where i.project_id = p and i.status <> 'zamknieta' and i.due_date < c.today
  union all
  select 'bez_osoby:' || i.id, 'sprawa', 3, 'Krytyczna sprawa bez osoby: ' || i.title, 'Przypisz osobę odpowiedzialną', i.due_date, 'sprawy','issues', i.id
  from public.issues i cross join cfg c where i.project_id = p and i.status <> 'zamknieta' and i.weight = 4 and i.assignee_id is null and (i.due_date is null or i.due_date >= c.today)
)
select r.key, r.kind, r.severity, r.title, r.detail, r.due, r.module, r.ref_table, r.ref_id,
  case when a.status = 'odlozony' and a.snooze_until <= (now() at time zone 'Europe/Warsaw')::date then 'nowy' else coalesce(a.status,'nowy') end,
  a.note, a.snooze_until
from raw r left join public.alert_states a on a.project_id = p and a.key = r.key
order by r.severity desc, r.due nulls last
$$;

-- Szukanie w treści dokumentów i rysunków. „security invoker” = działa z prawami
-- osoby pytającej, więc nie pokaże fragmentu pliku, którego nie wolno jej otworzyć.
create function public.search_texts(p uuid, q text) returns table(file_path text, page int, snippet text)
language sql stable security invoker set search_path = '' as $$
  with hit as (
    select t.file_path, t.content, strpos(lower(t.content), lower(q)) pos
    from public.file_texts t where t.project_id = p and length(trim(q)) >= 3 and strpos(lower(t.content), lower(q)) > 0 limit 40
  )
  select h.file_path,
    coalesce((select (m)[1]::int from regexp_matches(left(h.content, h.pos), '\[strona (\d+)\]', 'g') with ordinality r(m, o) order by o desc limit 1), 1),
    regexp_replace(substr(h.content, greatest(1, h.pos - 70), 190), '\s+', ' ', 'g')
  from hit h
$$;

-- ---------- FUNKCJE TYLKO DLA SERWERA I CLAUDE -------------------------
create function public.srv_check_setup(p_code text) returns boolean language sql security definer set search_path = '' as $$
  select exists(select 1 from private.setup where used_at is null and code_hash = encode(sha256(convert_to(p_code,'UTF8')),'hex'))
    and not exists(select 1 from public.profiles where is_admin)
$$;
create function public.srv_finish_setup() returns void language sql security definer set search_path = '' as $$ update private.setup set used_at = now() where id $$;
create function public.srv_use_token(p_token text, p_mode text) returns text language sql security definer set search_path = '' as $$
  delete from private.ai_tokens where token_hash = encode(sha256(convert_to(p_token,'UTF8')),'hex') and mode = p_mode and expires_at > now() returning file_path
$$;
-- Claude wywołuje to przez łącznik Supabase: jednorazowa przepustka do pliku na 10 minut
create function private.ai_grant(p_path text, p_mode text default 'read') returns text language plpgsql set search_path = '' as $$
declare t text := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
begin
  delete from private.ai_tokens where expires_at < now();
  insert into private.ai_tokens values (encode(sha256(convert_to(t,'UTF8')),'hex'), p_path, p_mode, now() + interval '10 minutes');
  return t;
end $$;

revoke execute on all functions in schema public from public, anon;
revoke execute on function public.srv_check_setup(text), public.srv_finish_setup(), public.srv_use_token(text,text) from authenticated;
grant execute on function public.srv_check_setup(text), public.srv_finish_setup(), public.srv_use_token(text,text) to service_role;
grant execute on function public.register_login(text,text), public.touch_seen(), public.password_changed(), public.project_alerts(uuid), public.search_texts(uuid,text) to authenticated, service_role;
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.ai_grant(text,text) from authenticated, service_role;

-- ---------- SYNCHRONIZACJA NA ŻYWO ------------------------------------
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename not in ('file_texts','login_log') loop
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end $$;
