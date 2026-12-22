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

