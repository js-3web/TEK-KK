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

