-- Zaawansowanie prac: waga zadania, data ostatniego wpisu i powiązania między zadaniami
-- (potrzebne do ścieżki krytycznej). Dane projektu i kamienie milowe do wpisania raz.

alter table public.schedule_tasks
  add column weight numeric(12,3) check (weight >= 0),
  add column progress_on date,
  add column links jsonb not null default '[]' check (jsonb_typeof(links) = 'array'); -- [{id, t: FS|SS|FF|SF, lag: dni robocze}]
alter table public.projects
  add column details jsonb not null default '{}' check (jsonb_typeof(details) = 'object');

create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  due_date date not null,
  description text,
  done_on date,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.milestones(project_id, due_date);
create trigger touch before update on public.milestones for each row execute function private.touch();
create trigger author before insert on public.milestones for each row execute function private.stamp_author();

alter table public.milestones enable row level security;
revoke all on public.milestones from anon;
grant select, insert, update, delete on public.milestones to authenticated;
grant all on public.milestones to service_role;
create policy sel on public.milestones for select to authenticated using (private.is_member(project_id));
create policy ins on public.milestones for insert to authenticated with check ((select private.is_admin()));
create policy upd on public.milestones for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy del on public.milestones for delete to authenticated using ((select private.is_admin()));
alter publication supabase_realtime add table public.milestones;

-- Alert o zbliżającym się i przekroczonym kamieniu milowym. Dopisujemy jedną gałąź do istniejącej funkcji.
do $patch$
declare d text := pg_get_functiondef('public.project_alerts(uuid)'::regprocedure);
  anchor text := 'select ''poslizg:'' ||';
begin
  if (length(d) - length(replace(d, anchor, ''))) / length(anchor) <> 1 then raise exception 'project_alerts: nie znalazłem miejsca na wpis'; end if;
  execute replace(d, anchor, $new$select 'kamien:' || m.id || ':' || m.due_date, 'termin', case when m.due_date < c.today then 4 when m.due_date <= c.today + 7 then 3 else 2 end,
    case when m.due_date < c.today then 'Minął termin: ' else 'Zbliża się termin: ' end || m.name, coalesce(m.description, 'Kamień milowy projektu'), m.due_date, 'harmonogram', 'milestones', m.id
  from public.milestones m cross join cfg c where m.project_id = p and m.done_on is null and m.due_date <= c.today + 21 and private.can(p, 'harmonogram', 1)
  union all
  $new$ || anchor);
end $patch$;
