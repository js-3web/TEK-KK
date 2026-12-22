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
