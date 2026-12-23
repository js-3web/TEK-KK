-- =====================================================================
-- KOMUNIKATOR PROJEKTU
-- Rozmowa ogólna widoczna dla całego projektu i rozmowy w wybranym gronie.
-- Wiadomość nie przechowuje nazw rysunków ani umów, tylko wskazanie
-- (rodzaj i numer wiersza). Nazwę pokazuje dopiero aplikacja odbiorcy,
-- i tylko wtedy, gdy ma on dostęp do tego elementu.
-- Ta migracja wyłącznie dodaje nowe rzeczy, nie zmienia istniejących reguł.
-- =====================================================================
create extension if not exists pg_net;

create table public.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text check (length(name) <= 80), -- puste: rozmowa nazywa się od uczestników
  is_general boolean not null default false,
  last_message_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.chat_rooms(project_id);
create unique index chat_rooms_one_general on public.chat_rooms(project_id) where is_general;

create table public.chat_room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (room_id, user_id)
);
create index on public.chat_room_members(user_id);

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null default 'wiadomosc' check (kind in ('wiadomosc','zmiana')),
  body text not null default '' check (length(body) <= 4000),
  links jsonb not null default '[]', -- [{"t":"drawings","id":"…"}]
  files jsonb not null default '[]', -- [{"file_path":"…","file_name":"…","mime":"…","size":1}]
  reply_to uuid references public.chat_messages(id) on delete set null,
  is_ai boolean not null default false,
  deleted_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.chat_messages(room_id, created_at desc);
create index on public.chat_messages(created_at desc);
create index on public.chat_messages(project_id);
create index on public.chat_messages(reply_to);

-- Do którego miejsca ktoś doczytał rozmowę i czy ją wyciszył
create table public.chat_reads (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default 'epoch',
  muted boolean not null default false,
  unique (room_id, user_id)
);
create index on public.chat_reads(user_id);

-- Urządzenia, które mają dostawać powiadomienia (adres skrzynki w usłudze Google, Apple, Mozilli lub Microsoftu)
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device text,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions(user_id);

create table private.push_queue (id bigint generated always as identity primary key, message_id uuid not null, created_at timestamptz not null default now());
create table private.config (key text primary key, value text not null);
insert into private.config values ('adres_serwera', 'https://jwdifhibywgizoiuwidt.supabase.co');
revoke all on private.push_queue, private.config from public, anon, authenticated;

-- ---------- UPRAWNIENIA -----------------------------------------------
-- 1 = czyta: uczestnik, a w rozmowach w wybranym gronie także administrator.
-- 2 = pisze: tylko uczestnik. Administrator najpierw dołącza, co widzą wszyscy.
create function private.chat_can(r uuid, lvl int) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.chat_rooms x where x.id = r and private.can(x.project_id,'rozmowy',lvl)
    and (x.is_general or (lvl = 1 and private.is_admin())
      or exists(select 1 from public.chat_room_members m where m.room_id = r and m.user_id = auth.uid())))
$$;
-- Czy wskazana osoba może w ogóle rozmawiać w tym projekcie
create function private.chat_user_ok(u uuid, p uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles pr where pr.id = u and pr.active and (pr.is_admin or exists(
    select 1 from public.project_members pm where pm.project_id = p and pm.user_id = u and coalesce((pm.perms->>'rozmowy')::int, 0) >= 1)))
$$;
-- Pliki rozmów leżą pod <projekt>/rozmowy/<rozmowa>/<losowe id>/<nazwa>
create function private.chat_can_file(n text, lvl int) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare r uuid;
begin
  if split_part(n,'/',2) <> 'rozmowy' then return false; end if;
  begin r := split_part(n,'/',3)::uuid; exception when others then return false; end;
  return exists(select 1 from public.chat_rooms x where x.id = r and x.project_id::text = split_part(n,'/',1)) and private.chat_can(r, lvl);
end $$;

-- ---------- WYZWALACZE ------------------------------------------------
create function private.chat_general_room() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.chat_rooms(project_id, name, is_general, created_by) values (new.id, 'Ogólna', true, null) on conflict do nothing;
  return null;
end $$;
create trigger chat_room after insert on public.projects for each row execute function private.chat_general_room();
insert into public.chat_rooms(project_id, name, is_general, created_by) select id, 'Ogólna', true, null from public.projects;

create function private.chat_message_check() returns trigger language plpgsql security definer set search_path = '' as $$
declare x jsonb; prefix text;
begin
  select r.project_id into new.project_id from public.chat_rooms r where r.id = new.room_id;
  if auth.uid() is not null and pg_trigger_depth() = 1 then -- człowiek z aplikacji: tych pól nie ustawia sam
    if current_setting('tekkk.zmiana', true) is distinct from '1' then new.kind := 'wiadomosc'; end if;
    new.created_by := auth.uid(); new.is_ai := false; new.deleted_at := null; new.created_at := clock_timestamp();
  end if;
  new.body := btrim(new.body, E' \n\r\t');
  if jsonb_typeof(new.links) <> 'array' or jsonb_typeof(new.files) <> 'array' or jsonb_array_length(new.links) > 10 or jsonb_array_length(new.files) > 10 then
    raise exception 'Do jednej wiadomości dodasz najwyżej 10 plików i 10 odnośników';
  end if;
  if new.body = '' and new.links = '[]' and new.files = '[]' then raise exception 'Wiadomość jest pusta'; end if;
  for x in select * from jsonb_array_elements(new.links) loop
    if not coalesce(x->>'t' in ('drawings','issues','documents','contracts','invoices','decisions','schedule_tasks','scope_items'), false) or (x->>'id')::uuid is null then
      raise exception 'Nieznany rodzaj odnośnika';
    end if;
  end loop;
  prefix := new.project_id || '/rozmowy/' || new.room_id || '/';
  for x in select * from jsonb_array_elements(new.files) loop
    if not coalesce(starts_with(x->>'file_path', prefix), false) or coalesce(x->>'file_name','') = '' then raise exception 'Plik nie należy do tej rozmowy'; end if;
  end loop;
  if new.reply_to is not null and not exists(select 1 from public.chat_messages m where m.id = new.reply_to and m.room_id = new.room_id) then new.reply_to := null; end if;
  return new;
end $$;
create trigger check_message before insert on public.chat_messages for each row execute function private.chat_message_check();

-- Usuwa z wyszukiwarki tekst odczytany z plików rozmowy. Zostaje, jeśli ktoś przeniósł plik do sprawy albo ustalenia.
create function private.chat_file_used(n text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.attachments a where a.file_path = n)
$$;
create function private.chat_room_delete() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.file_texts t where starts_with(t.file_path, old.project_id || '/rozmowy/' || old.id || '/') and not private.chat_file_used(t.file_path);
  return old;
end $$;
create trigger clean_texts before delete on public.chat_rooms for each row execute function private.chat_room_delete();

-- Wiadomości się nie poprawia. Jedyna zmiana to usunięcie treści, a ślad, że wiadomość była, zostaje.
create function private.chat_message_delete() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return new; end if;
  new := old;
  if old.kind = 'wiadomosc' and old.deleted_at is null then
    new.deleted_at := now(); new.body := ''; new.links := '[]'; new.files := '[]';
    delete from public.file_texts t where t.file_path in (select f->>'file_path' from jsonb_array_elements(old.files) f) and not private.chat_file_used(t.file_path);
  end if;
  return new;
end $$;
create trigger only_delete before update on public.chat_messages for each row execute function private.chat_message_delete();

-- Po zapisaniu wiadomości baza „puka” do funkcji serwerowej, która roześle powiadomienia.
-- Samo puknięcie nic nie zawiera: co i do kogo wysłać, funkcja bierze z kolejki w bazie.
create function private.chat_after_message() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.chat_rooms set last_message_at = new.created_at where id = new.room_id;
  if new.kind = 'wiadomosc' and exists(select 1 from public.push_subscriptions s where s.user_id is distinct from new.created_by) then
    insert into private.push_queue(message_id) values (new.id);
    begin
      perform net.http_post(url := (select value from private.config where key = 'adres_serwera') || '/functions/v1/powiadom', body := '{}'::jsonb, timeout_milliseconds := 15000);
    exception when others then raise warning 'Powiadomienie nie wyszło: %', sqlerrm; -- wiadomość jest ważniejsza niż powiadomienie
    end;
  end if;
  return null;
end $$;
create trigger after_message after insert on public.chat_messages for each row execute function private.chat_after_message();

-- ---------- REGUŁY DOSTĘPU --------------------------------------------
do $$ declare t text; begin
  foreach t in array array['chat_rooms','chat_room_members','chat_messages','chat_reads','push_subscriptions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant delete on public.chat_rooms, public.push_subscriptions to authenticated;
grant insert, update on public.chat_messages to authenticated;

create policy sel on public.chat_rooms for select to authenticated using (private.chat_can(id, 1));
create policy del on public.chat_rooms for delete to authenticated using (not is_general and (select private.is_admin()));
create policy sel on public.chat_room_members for select to authenticated using (private.chat_can(room_id, 1));
create policy sel on public.chat_messages for select to authenticated using (private.chat_can(room_id, 1));
create policy ins on public.chat_messages for insert to authenticated with check (private.chat_can(room_id, 2));
create policy upd on public.chat_messages for update to authenticated using (private.chat_can(room_id, 1) and (created_by = (select auth.uid()) or (select private.is_admin())));
create policy sel on public.chat_reads for select to authenticated using (private.chat_can(room_id, 1));
create policy sel on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy del on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));

-- Osobne reguły plików, dokładane do istniejących (wystarczy, że jedna pozwala)
create policy tekkk_chat_sel on storage.objects for select to authenticated using (bucket_id = 'tek-kk' and private.chat_can_file(name, 1));
create policy tekkk_chat_ins on storage.objects for insert to authenticated with check (bucket_id = 'tek-kk' and private.chat_can_file(name, 2));
create policy tekkk_chat_del on storage.objects for delete to authenticated using (bucket_id = 'tek-kk' and owner_id = (select auth.uid())::text and private.chat_can_file(name, 1) and not private.chat_file_used(name));
create policy chat_sel on public.file_texts for select to authenticated using (private.chat_can_file(file_path, 1));
create policy chat_ins on public.file_texts for insert to authenticated with check (private.chat_can_file(file_path, 2));

-- ---------- FUNKCJE WYWOŁYWANE Z APLIKACJI -----------------------------
-- Nowa rozmowa (p_room puste) albo zmiana nazwy i uczestników istniejącej
create function public.chat_save_room(p_room uuid, p_project uuid, p_name text, p_users uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); r public.chat_rooms; nm text := nullif(btrim(coalesce(p_name,'')),''); people uuid[]; found uuid; txt text;
begin
  if p_room is null then
    if not private.can(p_project,'rozmowy',2) then raise exception 'Nie masz uprawnień do zakładania rozmów' using errcode = '42501'; end if;
    people := array(select distinct u from unnest(coalesce(p_users,'{}') || me) u where u is not null);
  else
    select * into r from public.chat_rooms where id = p_room for update;
    if r.id is null or r.is_general or not (private.is_admin() or (r.created_by = me and private.chat_can(r.id,2))) then
      raise exception 'Tę rozmowę zmienia osoba, która ją założyła, albo administrator' using errcode = '42501';
    end if;
    p_project := r.project_id;
    people := array(select distinct u from unnest(coalesce(p_users,'{}')) u where u is not null);
  end if;
  if exists(select 1 from unnest(people) u where not private.chat_user_ok(u, p_project)
      and not exists(select 1 from public.chat_room_members m where m.room_id = p_room and m.user_id = u)) then
    raise exception 'Co najmniej jedna z tych osób nie ma dostępu do rozmów w tym projekcie';
  end if;
  if cardinality(people) < 2 then raise exception 'Wybierz co najmniej jedną osobę'; end if;

  if p_room is null then
    if nm is null then -- rozmowa z tymi samymi osobami już jest: otwieramy ją zamiast zakładać drugą
      select x.id into found from public.chat_rooms x where x.project_id = p_project and not x.is_general and x.name is null
        and (select array_agg(m.user_id order by m.user_id) from public.chat_room_members m where m.room_id = x.id) = (select array_agg(u order by u) from unnest(people) u) limit 1;
      if found is not null then return found; end if;
    end if;
    insert into public.chat_rooms(project_id, name, created_by) values (p_project, nm, me) returning * into r;
    insert into public.chat_room_members(room_id, user_id) select r.id, u from unnest(people) u;
    return r.id;
  end if;

  update public.chat_rooms set name = nm where id = r.id and name is distinct from nm;
  with gone as (delete from public.chat_room_members m where m.room_id = r.id and m.user_id <> all(people) returning m.user_id),
       fresh as (insert into public.chat_room_members(room_id, user_id) select r.id, u from unnest(people) u on conflict do nothing returning user_id)
  select concat_ws('. ',
    (select 'Dołączyli do rozmowy: ' || string_agg(p.full_name, ', ' order by p.full_name) from fresh f join public.profiles p on p.id = f.user_id),
    (select 'Nie uczestniczą już w rozmowie: ' || string_agg(p.full_name, ', ' order by p.full_name) from gone g join public.profiles p on p.id = g.user_id)) into txt;
  if txt <> '' then
    perform set_config('tekkk.zmiana', '1', true);
    insert into public.chat_messages(room_id, project_id, kind, body) values (r.id, r.project_id, 'zmiana', left(txt, 4000));
    perform set_config('tekkk.zmiana', '', true);
  end if;
  return r.id;
end $$;

create function public.chat_set_read(p_room uuid, p_at timestamptz default null, p_muted boolean default null) returns public.chat_reads
language plpgsql security definer set search_path = '' as $$
declare r public.chat_reads;
begin
  if not private.chat_can(p_room, 1) then raise exception 'Nie masz dostępu do tej rozmowy' using errcode = '42501'; end if;
  insert into public.chat_reads as c (room_id, user_id, last_read_at, muted) values (p_room, auth.uid(), coalesce(least(p_at, now()), 'epoch'), coalesce(p_muted, false))
  on conflict (room_id, user_id) do update set last_read_at = greatest(c.last_read_at, coalesce(least(p_at, now()), c.last_read_at)), muted = coalesce(p_muted, c.muted) returning * into r;
  return r;
end $$;

-- Zapisuje to urządzenie na listę powiadomień. Adres musi należeć do znanej usługi,
-- inaczej ktoś mógłby kazać serwerowi wysyłać zapytania pod dowolny adres.
create function public.push_save(p_endpoint text, p_p256dh text, p_auth text, p_device text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_active() then raise exception 'Konto jest nieaktywne' using errcode = '42501'; end if;
  if p_endpoint !~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|google\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)/' or length(p_endpoint) > 2000 then
    raise exception 'Ta przeglądarka używa nieznanej usługi powiadomień';
  end if;
  insert into public.push_subscriptions(user_id, endpoint, p256dh, auth, device) values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_device, 120))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device;
end $$;

-- ---------- FUNKCJE TYLKO DLA SERWERA I CLAUDE -------------------------
create function public.srv_vapid(p_public text default null, p_private text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_public is not null and p_private is not null then
    insert into private.config values ('vapid', jsonb_build_object('public', p_public, 'private', p_private)::text) on conflict do nothing;
  end if;
  return (select value::jsonb from private.config where key = 'vapid');
end $$;

-- Zdejmuje z kolejki czekające wiadomości i zwraca, co i na które urządzenia wysłać
create function public.srv_push_take() returns jsonb language sql security definer set search_path = '' as $$
  with q as (delete from private.push_queue where id > 0 returning message_id, created_at),
  m as (
    select msg.id, msg.room_id, msg.project_id, msg.created_by, msg.created_at, r.is_general,
      case when msg.is_ai then 'Claude' else coalesce(a.full_name, 'TEK-KK') end || ' (' || coalesce(case when not r.is_general then r.name || ', ' end, '') || p.code || ')' title,
      case when msg.body <> '' then left(msg.body, 180)
        when msg.files <> '[]' then case when msg.files->0->>'mime' like 'image/%' then case when jsonb_array_length(msg.files) > 1 then 'Zdjęcia: ' || jsonb_array_length(msg.files) else 'Zdjęcie' end else 'Plik: ' || left(msg.files->0->>'file_name', 120) end
        else 'Odnośnik do elementu projektu' end body
    from q join public.chat_messages msg on msg.id = q.message_id join public.chat_rooms r on r.id = msg.room_id join public.projects p on p.id = msg.project_id
      left join public.profiles a on a.id = msg.created_by
    where q.created_at > now() - interval '30 minutes' and msg.deleted_at is null
  )
  select coalesce(jsonb_agg(jsonb_build_object('title', m.title, 'body', m.body, 'room', m.room_id, 'path', 'p/' || m.project_id || '/rozmowy/' || m.room_id, 'subs', s.subs) order by m.created_at), '[]')
  from m cross join lateral (
    select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'keys', jsonb_build_object('p256dh', s.p256dh, 'auth', s.auth))) subs
    from public.push_subscriptions s
    where s.user_id is distinct from m.created_by and private.chat_user_ok(s.user_id, m.project_id)
      and (m.is_general or exists(select 1 from public.chat_room_members x where x.room_id = m.room_id and x.user_id = s.user_id))
      and not exists(select 1 from public.chat_reads c where c.room_id = m.room_id and c.user_id = s.user_id and (c.muted or c.last_read_at >= m.created_at))
  ) s where s.subs is not null
$$;

-- Claude pisze w rozmowie jako „Claude”: select private.claude_message('<rozmowa>', 'treść', '[{"t":"issues","id":"…"}]');
create function private.claude_message(p_room uuid, p_body text, p_links jsonb default '[]', p_reply uuid default null) returns uuid
language sql set search_path = '' as $$
  insert into public.chat_messages(room_id, project_id, body, links, reply_to, is_ai, created_by)
  select r.id, r.project_id, p_body, p_links, p_reply, true, null from public.chat_rooms r where r.id = p_room returning id
$$;

revoke execute on function public.chat_save_room(uuid,uuid,text,uuid[]), public.chat_set_read(uuid,timestamptz,boolean), public.push_save(text,text,text,text), public.srv_vapid(text,text), public.srv_push_take() from public, anon, authenticated;
grant execute on function public.chat_save_room(uuid,uuid,text,uuid[]), public.chat_set_read(uuid,timestamptz,boolean), public.push_save(text,text,text,text) to authenticated, service_role;
grant execute on function public.srv_vapid(text,text), public.srv_push_take() to service_role;
revoke execute on function private.chat_can(uuid,int), private.chat_user_ok(uuid,uuid), private.chat_can_file(text,int), private.chat_general_room(), private.chat_message_check(), private.chat_file_used(text), private.chat_room_delete(), private.chat_message_delete(), private.chat_after_message(), private.claude_message(uuid,text,jsonb,uuid) from public, anon;
grant execute on function private.chat_can(uuid,int), private.chat_can_file(text,int), private.chat_file_used(text) to authenticated, service_role;

-- Osoby dodane do projektów przed tą zmianą mogą czytać i pisać
update public.project_members set perms = perms || '{"rozmowy":2}' where not perms ? 'rozmowy';

alter publication supabase_realtime add table public.chat_rooms, public.chat_room_members, public.chat_messages, public.chat_reads;
