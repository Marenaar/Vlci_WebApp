-- VLCI: databáze, zabezpečené funkce a úvodní hráči.
-- Spusť CELÉ najednou: Supabase → SQL Editor → New query → vložit → Run.
-- Na konci se zobrazí tabulka s úvodními PINy. Zobrazí se JEN JEDNOU, ulož si je.

create extension if not exists pgcrypto with schema extensions;

create table if not exists players (
  id serial primary key,
  name text not null,
  pin_hash text not null,
  must_change boolean not null default true,
  is_admin boolean not null default false,   -- správce (kapitán i admin)
  plays boolean not null default true,       -- zobrazuje se v docházce
  active boolean not null default true,
  failed int not null default 0,
  locked_until timestamptz
);
alter table players add column if not exists nickname text;   -- přezdívka (volitelná)
create table if not exists sessions (
  token uuid primary key default gen_random_uuid(),
  player_id int not null references players(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '90 days'
);
create table if not exists attendance (
  match_key text not null,                   -- datum zápasu YYYY-MM-DD
  player_id int not null references players(id) on delete cascade,
  status text not null check (status in ('yes','no','maybe')),
  updated_at timestamptz not null default now(),
  primary key (match_key, player_id)
);
create table if not exists catering (
  match_key text primary key,
  player_id int not null references players(id) on delete cascade,
  note text
);

-- Řádková bezpečnost zapnutá a ŽÁDNÉ politiky: z webu nejde číst ani zapisovat přímo do tabulek.
alter table players enable row level security;
alter table sessions enable row level security;
alter table attendance enable row level security;
alter table catering enable row level security;

-- ---------- pomocné funkce (z webu nedostupné) ----------
create or replace function _gen_pin() returns text language sql volatile
set search_path = public, extensions as $$
  select lpad((abs((('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint)) % 1000000)::text, 6, '0')
$$;

create or replace function _auth(p_token uuid, p_allow_change boolean default false)
returns players language plpgsql security definer set search_path = public, extensions as $$
declare p players;
begin
  select pl.* into p from sessions s join players pl on pl.id = s.player_id
   where s.token = p_token and s.expires_at > now() and pl.active;
  if not found then raise exception 'not_logged_in'; end if;
  if p.must_change and not p_allow_change then raise exception 'must_change'; end if;
  return p;
end $$;

revoke all on function _gen_pin() from public, anon, authenticated;
revoke all on function _auth(uuid, boolean) from public, anon, authenticated;

-- ---------- přihlášení ----------
create or replace function player_list() returns json
language sql security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', id, 'name', name, 'nickname', nickname) order by name), '[]'::json)
  from players where active
$$;

-- Chyby se vracejí jako JSON (ne výjimkou), aby se počítadlo špatných pokusů neodrolovalo.
create or replace function login(p_player int, p_pin text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare p players; t uuid;
begin
  select * into p from players where id = p_player and active;
  if not found then return json_build_object('error', 'bad_login'); end if;
  if p.locked_until is not null and p.locked_until > now() then
    return json_build_object('error', 'locked');
  end if;
  if p.pin_hash <> crypt(p_pin, p.pin_hash) then
    update players set
      locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' end,
      failed = case when failed + 1 >= 5 then 0 else failed + 1 end
    where id = p.id;
    return json_build_object('error', 'bad_login');
  end if;
  update players set failed = 0, locked_until = null where id = p.id;
  delete from sessions where player_id = p.id and expires_at < now();
  insert into sessions(player_id) values (p.id) returning token into t;
  return json_build_object('token', t, 'player_id', p.id, 'name', p.name, 'nickname', p.nickname,
                           'is_admin', p.is_admin, 'must_change', p.must_change);
end $$;

create or replace function change_pin(p_token uuid, p_old text, p_new text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare p players;
begin
  p := _auth(p_token, true);
  if p_new !~ '^[0-9]{6}$' then raise exception 'bad_pin_format'; end if;
  if p_new = p_old then raise exception 'same_pin'; end if;
  if p.pin_hash <> crypt(p_old, p.pin_hash) then raise exception 'bad_old'; end if;
  update players set pin_hash = crypt(p_new, gen_salt('bf')), must_change = false where id = p.id;
  return json_build_object('ok', true);
end $$;

-- ---------- data pro přihlášené ----------
create or replace function overview(p_token uuid) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  return json_build_object(
    'me', json_build_object('id', p.id, 'name', p.name, 'nickname', p.nickname, 'is_admin', p.is_admin),
    'players', (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'nickname', nickname) order by name), '[]'::json)
                from players where active and plays),
    'attendance', (select coalesce(json_agg(json_build_object('match', match_key, 'player', player_id, 'status', status)), '[]'::json)
                   from attendance where match_key >= to_char(current_date - 30, 'YYYY-MM-DD')),
    'catering', (select coalesce(json_agg(json_build_object('match', c.match_key, 'player', c.player_id, 'name', coalesce(nullif(pl.nickname, ''), pl.name))), '[]'::json)
                 from catering c join players pl on pl.id = c.player_id
                 where c.match_key >= to_char(current_date - 30, 'YYYY-MM-DD')));
end $$;

create or replace function set_attendance(p_token uuid, p_match text, p_status text, p_player int default null) returns json
language plpgsql security definer set search_path = public as $$
declare p players; target int;
begin
  p := _auth(p_token);
  if p_match !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad_match'; end if;
  target := coalesce(p_player, p.id);
  if target <> p.id and not p.is_admin then raise exception 'forbidden'; end if;
  if p_status is null then
    delete from attendance where match_key = p_match and player_id = target;
  else
    insert into attendance(match_key, player_id, status) values (p_match, target, p_status)
    on conflict (match_key, player_id) do update set status = excluded.status, updated_at = now();
  end if;
  return json_build_object('ok', true);
end $$;

-- p_player = null → zrušit. Hráč smí převzít jen volné občerstvení a zrušit jen své; správce smí vše.
create or replace function set_catering(p_token uuid, p_match text, p_player int default null, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare p players; cur int;
begin
  p := _auth(p_token);
  if p_match !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad_match'; end if;
  select player_id into cur from catering where match_key = p_match;
  if not p.is_admin then
    if p_player is not null and p_player <> p.id then raise exception 'forbidden'; end if;
    if cur is not null and cur <> p.id then raise exception 'taken'; end if;
  end if;
  if p_player is null then
    delete from catering where match_key = p_match;
  else
    insert into catering(match_key, player_id, note) values (p_match, p_player, p_note)
    on conflict (match_key) do update set player_id = excluded.player_id, note = excluded.note;
  end if;
  return json_build_object('ok', true);
end $$;

-- ---------- správa (kapitán i admin) ----------
create or replace function admin_players(p_token uuid) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  return (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'nickname', nickname, 'active', active,
            'is_admin', is_admin, 'plays', plays, 'must_change', must_change) order by name), '[]'::json) from players);
end $$;

create or replace function admin_add_player(p_token uuid, p_name text, p_plays boolean default true) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare p players; pin text; nid int;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'bad_name'; end if;
  pin := _gen_pin();
  insert into players(name, pin_hash, plays) values (trim(p_name), crypt(pin, gen_salt('bf')), p_plays) returning id into nid;
  return json_build_object('id', nid, 'pin', pin);
end $$;

create or replace function admin_reset_pin(p_token uuid, p_player int) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare p players; pin text;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  pin := _gen_pin();
  update players set pin_hash = crypt(pin, gen_salt('bf')), must_change = true, failed = 0, locked_until = null
   where id = p_player;
  delete from sessions where player_id = p_player;
  return json_build_object('pin', pin);
end $$;

create or replace function admin_update_player(p_token uuid, p_player int, p_name text, p_active boolean, p_is_admin boolean, p_plays boolean) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  if p_player = p.id and (not p_active or not p_is_admin) then raise exception 'self'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'bad_name'; end if;
  update players set name = trim(p_name), active = p_active, is_admin = p_is_admin, plays = p_plays where id = p_player;
  if not p_active then delete from sessions where player_id = p_player; end if;
  return json_build_object('ok', true);
end $$;

grant execute on function player_list(), login(int, text), change_pin(uuid, text, text), overview(uuid),
  set_attendance(uuid, text, text, int), set_catering(uuid, text, int, text), admin_players(uuid),
  admin_add_player(uuid, text, boolean), admin_reset_pin(uuid, int),
  admin_update_player(uuid, int, text, boolean, boolean, boolean) to anon;

-- ---------- přezdívka a statistiky docházky ----------
create or replace function set_nickname(p_token uuid, p_nick text) returns json
language plpgsql security definer set search_path = public as $$
declare p players; n text;
begin
  p := _auth(p_token);
  n := nullif(trim(coalesce(p_nick, '')), '');
  if n is not null and length(n) > 24 then raise exception 'bad_nick'; end if;
  update players set nickname = n where id = p.id;
  return json_build_object('ok', true);
end $$;

-- Počítá potvrzenou účast u odehraných zápasů (datum před dneškem), u kterých někdo vyplnil docházku.
create or replace function attendance_stats(p_token uuid) returns json
language plpgsql security definer set search_path = public as $$
declare p players; m int; today text := to_char(current_date, 'YYYY-MM-DD');
begin
  p := _auth(p_token);
  select count(distinct match_key) into m from attendance where match_key < today;
  return json_build_object('matches', m, 'players', (
    select coalesce(json_agg(row_to_json(s) order by s.name), '[]'::json) from (
      select pl.id, pl.name, pl.nickname,
             count(a.status) filter (where a.status = 'yes') as yes,
             count(a.status) filter (where a.status = 'no') as no,
             count(a.status) filter (where a.status = 'maybe') as maybe
      from players pl left join attendance a on a.player_id = pl.id and a.match_key < today
      where pl.active and pl.plays group by pl.id) s));
end $$;

grant execute on function set_nickname(uuid, text), attendance_stats(uuid) to anon;

-- ---------- ligy, sezony a zápasy ----------
-- Zápasy se stahují ze sipky.org do data.json. V tabulce fixtures je jen to, co správce přidal nebo změnil
-- (nový zápas, oprava údajů, odklad); aplikace tyto řádky položí přes stažený rozpis.
create table if not exists leagues (
  league_id int primary key,                 -- číslo ligy na sipky.org (…&league=83713)
  name text not null,
  season text not null,                      -- např. 2026/27
  team_id int not null,                      -- číslo našeho družstva na sipky.org
  is_current boolean not null default false
);
create unique index if not exists leagues_one_current on leagues (is_current) where is_current;
create table if not exists fixtures (
  id serial primary key,
  league_id int not null references leagues(league_id) on update cascade on delete cascade,
  match_id int unique,                       -- číslo utkání na sipky.org (volitelné)
  round int not null default 0,
  match_date date,                           -- null = odloženo, nový termín zatím není
  match_time text not null default '15:00',
  home boolean not null,
  opponent text not null,
  place text not null default '',
  original_date date                         -- původní termín odloženého zápasu
);
alter table leagues enable row level security;
alter table fixtures enable row level security;

insert into leagues(league_id, name, season, team_id, is_current)
select 83713, '2. liga F', '2026/27', 873473, true where not exists (select 1 from leagues);

-- Změna data zápasu: odpovědi v docházce platily pro starý termín, proto se smažou. Občerstvení se přesune se zápasem.
create or replace function _move_day(p_old date, p_new date) returns void
language plpgsql security definer set search_path = public as $$
declare o text := to_char(p_old, 'YYYY-MM-DD'); n text := to_char(p_new, 'YYYY-MM-DD');
begin
  if p_old is null or p_old is not distinct from p_new then return; end if;
  delete from attendance where match_key = o;
  if p_new is not null and not exists (select 1 from catering where match_key = n) then
    update catering set match_key = n where match_key = o;
  end if;
  delete from catering where match_key = o;
end $$;
revoke all on function _move_day(date, date) from public, anon, authenticated;

-- Veřejné: rozpis vidí i nepřihlášení a čte ho i import (scripts/fetch_data.py).
create or replace function schedule() returns json
language sql security definer set search_path = public as $$
  select json_build_object(
    'leagues', (select coalesce(json_agg(row_to_json(l) order by l.season desc, l.league_id desc), '[]'::json) from leagues l),
    'fixtures', (select coalesce(json_agg(row_to_json(f) order by f.match_date, f.id), '[]'::json) from fixtures f))
$$;

-- p_old = dosavadní číslo upravované ligy, null = nová liga.
create or replace function admin_save_league(p_token uuid, p_old int, p_league int, p_name text, p_season text, p_team int, p_current boolean) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  if coalesce(p_league, 0) <= 0 or coalesce(p_team, 0) <= 0 then raise exception 'bad_number'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'bad_league_name'; end if;
  if coalesce(p_season, '') !~ '^\d{4}/\d{2}$' then raise exception 'bad_season'; end if;
  if p_league is distinct from p_old and exists (select 1 from leagues where league_id = p_league) then raise exception 'league_exists'; end if;
  if p_current then update leagues set is_current = false where is_current; end if;
  if p_old is null then
    insert into leagues(league_id, name, season, team_id, is_current) values (p_league, trim(p_name), p_season, p_team, coalesce(p_current, false));
  else
    -- aktuální ligu nejde jen „odznačit“, vždy musí zůstat jedna; přepne se nastavením jiné
    update leagues set league_id = p_league, name = trim(p_name), season = p_season, team_id = p_team,
           is_current = is_current or coalesce(p_current, false) where league_id = p_old;
    if not found then raise exception 'not_found'; end if;
  end if;
  return json_build_object('ok', true);
end $$;

-- p_id = null → nový řádek (ručně přidaný zápas, nebo první změna zápasu ze sipky.org; p_from je pak jeho stažený termín).
-- p_postpone = true → původní termín se zapamatuje a zobrazuje.
create or replace function admin_save_fixture(p_token uuid, p_id int, p_league int, p_match int, p_round int, p_date date, p_time text,
  p_home boolean, p_opponent text, p_place text, p_from date default null, p_postpone boolean default false) returns json
language plpgsql security definer set search_path = public as $$
declare p players; f fixtures; prev date; nid int;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  if length(trim(coalesce(p_opponent, ''))) = 0 then raise exception 'bad_opponent'; end if;
  if coalesce(p_time, '') !~ '^([01]\d|2[0-3]):[0-5]\d$' then raise exception 'bad_time'; end if;
  if p_match is not null and exists (select 1 from fixtures where match_id = p_match and id is distinct from p_id) then raise exception 'match_exists'; end if;
  if p_id is not null then
    select * into f from fixtures where id = p_id;
    if not found then raise exception 'not_found'; end if;
    prev := f.match_date;
  else
    prev := p_from;
  end if;
  if p_date is null and not p_postpone and (p_id is null or prev is not null) then raise exception 'bad_date'; end if;
  if p_id is null then
    insert into fixtures(league_id, match_id, round, match_date, match_time, home, opponent, place, original_date)
    values (p_league, p_match, coalesce(p_round, 0), p_date, p_time, p_home, trim(p_opponent), trim(coalesce(p_place, '')),
            case when p_postpone then prev end) returning id into nid;
  else
    nid := p_id;
    update fixtures set match_id = p_match, round = coalesce(p_round, 0), match_date = p_date, match_time = p_time, home = p_home,
           opponent = trim(p_opponent), place = trim(coalesce(p_place, '')),
           original_date = case when p_postpone then coalesce(original_date, prev) else original_date end
     where id = p_id;
  end if;
  perform _move_day(prev, p_date);
  return json_build_object('id', nid);
end $$;

-- Smaže ručně přidaný zápas nebo zahodí úpravy zápasu ze sipky.org (p_back = termín, ke kterému se zápas vrací).
create or replace function admin_delete_fixture(p_token uuid, p_id int, p_back date default null) returns json
language plpgsql security definer set search_path = public as $$
declare p players; d date;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  delete from fixtures where id = p_id returning match_date into d;
  if not found then raise exception 'not_found'; end if;
  perform _move_day(d, p_back);
  return json_build_object('ok', true);
end $$;

grant execute on function schedule(), admin_save_league(uuid, int, int, text, text, int, boolean),
  admin_save_fixture(uuid, int, int, int, int, date, text, boolean, text, text, date, boolean),
  admin_delete_fixture(uuid, int, date) to anon;

-- ---------- tréninky ----------
create table if not exists trainings (
  id serial primary key,
  train_date date not null,
  train_time text not null,
  place text not null
);
-- Řádek = hráč je na trénink přihlášený, odhlášením se smaže.
create table if not exists training_players (
  training_id int not null references trainings(id) on delete cascade,
  player_id int not null references players(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (training_id, player_id)
);
alter table trainings enable row level security;
alter table training_players enable row level security;

-- Dnešek podle českého času (databáze běží v UTC).
create or replace function _today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Prague')::date
$$;
revoke all on function _today() from public, anon, authenticated;

-- Dnešní a budoucí tréninky. Vrací jen počet přihlášených a jestli je přihlášený volající, jména ostatních se do webu neposílají.
create or replace function training_list(p_token uuid) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  return (select coalesce(json_agg(json_build_object('id', t.id, 'date', t.train_date, 'time', t.train_time, 'place', t.place,
            'count', (select count(*) from training_players tp join players pl on pl.id = tp.player_id where tp.training_id = t.id and pl.active),
            'mine', exists (select 1 from training_players tp where tp.training_id = t.id and tp.player_id = p.id))
            order by t.train_date, t.train_time, t.id), '[]'::json)
          from trainings t where t.train_date >= _today());
end $$;

-- Každý přihlašuje a odhlašuje jen sám sebe.
create or replace function set_training(p_token uuid, p_training int, p_in boolean) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  if not exists (select 1 from trainings where id = p_training and train_date >= _today()) then raise exception 'not_found'; end if;
  if p_in then
    insert into training_players(training_id, player_id) values (p_training, p.id) on conflict do nothing;
  else
    delete from training_players where training_id = p_training and player_id = p.id;
  end if;
  return json_build_object('ok', true);
end $$;

-- p_id = null → nový trénink. Při změně data se přihlášení smažou, platila pro původní den.
create or replace function admin_save_training(p_token uuid, p_id int, p_date date, p_time text, p_place text) returns json
language plpgsql security definer set search_path = public as $$
declare p players; prev date; nid int := p_id;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  if p_date is null or p_date < _today() then raise exception 'bad_training_date'; end if;
  if coalesce(p_time, '') !~ '^([01]\d|2[0-3]):[0-5]\d$' then raise exception 'bad_training_time'; end if;
  if length(trim(coalesce(p_place, ''))) = 0 or length(trim(p_place)) > 120 then raise exception 'bad_place'; end if;
  if p_id is null then
    insert into trainings(train_date, train_time, place) values (p_date, p_time, trim(p_place)) returning id into nid;
  else
    select train_date into prev from trainings where id = p_id for update;
    if not found then raise exception 'not_found'; end if;
    update trainings set train_date = p_date, train_time = p_time, place = trim(p_place) where id = p_id;
    if prev <> p_date then delete from training_players where training_id = p_id; end if;
  end if;
  return json_build_object('id', nid);
end $$;

create or replace function admin_delete_training(p_token uuid, p_id int) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  if not p.is_admin then raise exception 'forbidden'; end if;
  delete from trainings where id = p_id;
  if not found then raise exception 'not_found'; end if;
  return json_build_object('ok', true);
end $$;

grant execute on function training_list(uuid), set_training(uuid, int, boolean),
  admin_save_training(uuid, int, date, text, text), admin_delete_training(uuid, int) to anon;

-- ---------- tréninkové zápasy ----------
-- Zápas se ukládá jednou, až po dohrání. Pravidla (začátek, zavírání) jsou samostatné údaje, ať jdou později přidat další typy.
-- Počet hráčů není omezený na dva a turnaj na zápasy jen odkáže, tabulky se kvůli tomu měnit nebudou.
create table if not exists practice_matches (
  id serial primary key,
  client_id uuid not null unique,            -- kód z telefonu, brání dvojímu uložení
  created_by int references players(id) on delete set null,
  played_at timestamptz not null default now(),
  game text not null,                        -- '501' nebo 'cricket_ct' (Cut Throat)
  in_rule text not null,                     -- single / double / master
  out_rule text not null,
  legs_to_win smallint not null,
  is_public boolean not null default false   -- true = vidí celý tým, false = jen hráči zápasu a kdo ho zapsal
);
alter table practice_matches add column if not exists sets_to_win smallint not null default 1;   -- 1 = bez setů; legs_to_win pak platí pro každý set
alter table practice_matches add column if not exists by_two boolean not null default false;     -- za vyrovnaného stavu se hraje do rozdílu dvou legů
create table if not exists practice_players (
  match_id int not null references practice_matches(id) on delete cascade,
  pos smallint not null,                     -- pořadí hráče od 0
  side smallint not null,                    -- strana, u dvojic ji budou mít dva hráči stejnou
  player_id int references players(id) on delete set null,
  guest_name text,                           -- host: jen jméno, bez účtu
  legs smallint not null,
  stats jsonb not null default '{}',
  primary key (match_id, pos)
);
alter table practice_players add column if not exists sets smallint not null default 0;
create index if not exists practice_players_player on practice_players(player_id);
-- Všechny šipky legu v pořadí, jak padly: násobek * 100 + pole (T20 = 320, střed 125 a 225, mimo = 0).
create table if not exists practice_legs (
  match_id int not null references practice_matches(id) on delete cascade,
  leg smallint not null,
  starter smallint not null,
  winner smallint not null,
  darts smallint[] not null,
  primary key (match_id, leg)
);
alter table practice_matches enable row level security;
alter table practice_players enable row level security;
alter table practice_legs enable row level security;

create or replace function _practice_visible(m practice_matches, p_player int) returns boolean
language sql stable security definer set search_path = public as $$
  select m.is_public or m.created_by is not distinct from p_player
      or exists (select 1 from practice_players pp where pp.match_id = m.id and pp.player_id = p_player)
$$;

create or replace function _practice_json(m practice_matches, p players) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', m.id, 'played_at', m.played_at, 'game', m.game, 'in', m.in_rule, 'out', m.out_rule,
    'legs_to_win', m.legs_to_win, 'sets_to_win', m.sets_to_win, 'by_two', m.by_two, 'is_public', m.is_public,
    'mine', m.created_by is not distinct from p.id, 'can_delete', p.is_admin or m.created_by is not distinct from p.id,
    'players', (select json_agg(json_build_object('id', pp.player_id, 'legs', pp.legs, 'sets', pp.sets, 'stats', pp.stats, 'guest', pp.guest_name is not null,
                  'name', coalesce(pp.guest_name, nullif(pl.nickname, ''), pl.name, 'Bývalý hráč')) order by pp.pos)
                from practice_players pp left join players pl on pl.id = pp.player_id where pp.match_id = m.id))
$$;
revoke all on function _practice_visible(practice_matches, int) from public, anon, authenticated;
revoke all on function _practice_json(practice_matches, players) from public, anon, authenticated;

-- Seznam po 20 zápasech od nejnovějšího (p_offset = kolik jich už je načtených) a soupiska pro výběr hráčů.
create or replace function practice_list(p_token uuid, p_offset int default 0) returns json
language plpgsql security definer set search_path = public as $$
declare p players; r json; n int;
begin
  p := _auth(p_token);
  with v as (select m, m.played_at, m.id from practice_matches m where _practice_visible(m, p.id)
             order by m.played_at desc, m.id desc limit 21 offset greatest(coalesce(p_offset, 0), 0)),
       top as (select * from v order by played_at desc, id desc limit 20)
  select (select count(*) from v), (select coalesce(json_agg(_practice_json(top.m, p) order by played_at desc, id desc), '[]'::json) from top) into n, r;
  return json_build_object('matches', r, 'more', n > 20, 'sets', true,          -- sets = databáze umí sety
    'players', (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'nickname', nickname) order by name), '[]'::json)
                from players where active and plays));
end $$;

create or replace function practice_detail(p_token uuid, p_id int) returns json
language plpgsql security definer set search_path = public as $$
declare p players; m practice_matches;
begin
  p := _auth(p_token);
  select * into m from practice_matches where id = p_id;
  if not found or not _practice_visible(m, p.id) then raise exception 'not_found'; end if;
  return json_build_object('match', _practice_json(m, p), 'legs',
    (select json_agg(json_build_object('starter', starter, 'winner', winner, 'darts', darts) order by leg) from practice_legs where match_id = m.id));
end $$;

-- p_match: { client_id, played_at, game, in, out, legs_to_win, sets_to_win, by_two, is_public, players: [{ id | guest, stats }], legs: [{ starter, winner, darts }] }
create or replace function save_practice(p_token uuid, p_match jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare
  p players; nid int; need int := (p_match->>'legs_to_win')::int; pls jsonb := p_match->'players'; lgs jsonb := p_match->'legs';
  sets int := coalesce((p_match->>'sets_to_win')::int, 1); two boolean := coalesce((p_match->>'by_two')::boolean, false);
  n int; won int[]; lg int[]; st int[]; x jsonb; i int; w int;
begin
  p := _auth(p_token);
  if coalesce(p_match->>'game', '') not in ('501', 'cricket_ct') or coalesce(p_match->>'in', '') not in ('single', 'double', 'master')
     or coalesce(p_match->>'out', '') not in ('single', 'double', 'master') or coalesce(need, 0) not between 1 and 20 or sets not between 1 and 20
     or jsonb_typeof(pls) is distinct from 'array' or jsonb_typeof(lgs) is distinct from 'array' then raise exception 'bad_practice'; end if;
  n := jsonb_array_length(pls);
  if n not between 2 and 8 or jsonb_array_length(lgs) not between need * sets and 500 then raise exception 'bad_practice'; end if;

  -- hráči: každý nejvýš jednou, aspoň jeden z týmu, host musí mít jméno
  if (select count(*) from jsonb_array_elements(pls) e where e->>'id' is not null) = 0
     or (select count(e->>'id') <> count(distinct e->>'id') from jsonb_array_elements(pls) e)
     or exists (select 1 from jsonb_array_elements(pls) e where length(coalesce(e->'stats', '{}')::text) > 1000
                or case when e->>'id' is null then length(trim(coalesce(e->>'guest', ''))) not between 1 and 24
                        else not exists (select 1 from players where id = (e->>'id')::int) end)
  then raise exception 'bad_practice'; end if;

  -- legy: platné šipky; zápas končí přesně posledním legem (won = legy celkem, lg = legy v setu, st = sety)
  won := array_fill(0, array[n]); lg := won; st := won;
  for i in 0 .. jsonb_array_length(lgs) - 1 loop
    x := lgs->i; w := (x->>'winner')::int;
    if w is null or w not between 0 and n - 1 or coalesce((x->>'starter')::int, -1) not between 0 and n - 1 or sets = any(st)
       or jsonb_typeof(x->'darts') is distinct from 'array' or jsonb_array_length(x->'darts') not between 1 and 3000
       or exists (select 1 from jsonb_array_elements_text(x->'darts') d where not (d::int in (0, 125, 225)
                  or (d::int / 100 between 1 and 3 and d::int % 100 between 1 and 20)))
    then raise exception 'bad_practice'; end if;
    won[w + 1] := won[w + 1] + 1; lg[w + 1] := lg[w + 1] + 1;
    if lg[w + 1] >= need and (not two or need = 1 or lg[w + 1] - 2 >= (select max(v) from unnest(lg) with ordinality t(v, o) where o <> w + 1)) then
      st[w + 1] := st[w + 1] + 1; lg := array_fill(0, array[n]);
    end if;
  end loop;
  if not sets = any(st) then raise exception 'bad_practice'; end if;

  insert into practice_matches(client_id, created_by, played_at, game, in_rule, out_rule, legs_to_win, sets_to_win, by_two, is_public)
  values ((p_match->>'client_id')::uuid, p.id, least(now(), coalesce((p_match->>'played_at')::timestamptz, now())),
          p_match->>'game', p_match->>'in', p_match->>'out', need, sets, two, coalesce((p_match->>'is_public')::boolean, false))
  on conflict (client_id) do nothing returning id into nid;
  if nid is null then                                       -- už uložený, jen se ztratila odpověď
    select id into nid from practice_matches where client_id = (p_match->>'client_id')::uuid and created_by = p.id;
    if nid is null then raise exception 'bad_practice'; end if;
    return json_build_object('id', nid);
  end if;
  insert into practice_players(match_id, pos, side, player_id, guest_name, legs, sets, stats)
  select nid, o - 1, o - 1, (e->>'id')::int, case when e->>'id' is null then trim(e->>'guest') end, won[o], st[o], coalesce(e->'stats', '{}')
    from jsonb_array_elements(pls) with ordinality t(e, o);
  insert into practice_legs(match_id, leg, starter, winner, darts)
  select nid, o - 1, (e->>'starter')::int, (e->>'winner')::int,
         array(select d::smallint from jsonb_array_elements_text(e->'darts') with ordinality z(d, k) order by k)
    from jsonb_array_elements(lgs) with ordinality t(e, o);
  return json_build_object('id', nid);
end $$;

-- Zveřejnit týmu nebo vrátit na soukromý smí jen ten, kdo zápas zapsal.
create or replace function set_practice_public(p_token uuid, p_id int, p_public boolean) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  update practice_matches set is_public = coalesce(p_public, false) where id = p_id and created_by = p.id;
  if not found then raise exception 'not_found'; end if;
  return json_build_object('ok', true);
end $$;

-- Smazat smí ten, kdo zápas zapsal, a správce.
create or replace function delete_practice(p_token uuid, p_id int) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  delete from practice_matches where id = p_id and (created_by = p.id or p.is_admin);
  if not found then raise exception 'not_found'; end if;
  return json_build_object('ok', true);
end $$;

grant execute on function practice_list(uuid, int), practice_detail(uuid, int), save_practice(uuid, jsonb),
  set_practice_public(uuid, int, boolean), delete_practice(uuid, int) to anon;

-- ---------- statistiky z tréninkových zápasů ----------
-- Číslo ze souhrnu hráče. Souhrn posílá telefon, proto se cokoli jiného než číslo bere jako nula.
create or replace function _practice_num(s jsonb, k text) returns numeric language sql immutable as $$
  select case when jsonb_typeof(s->k) = 'number' then (s->>k)::numeric else 0 end
$$;
revoke all on function _practice_num(jsonb, text) from public, anon, authenticated;

-- me: moje čísla ze všech mých zápasů, i soukromých (all = celkem, last = posledních 5 v každé hře).
-- team: aktivní hráči, jen ze zápasů ukázaných týmu, ať ze součtů nejde poznat soukromý zápas. Hosté se nepočítají.
create or replace function practice_stats(p_token uuid) returns json
language plpgsql security definer set search_path = public as $$
declare p players;
begin
  p := _auth(p_token);
  return (
    with r as (
      select m.game, m.is_public, pp.player_id, pp.legs, pp.stats s,
             (select sum(o.legs) from practice_players o where o.match_id = m.id) as legs_all,
             (select l.winner = pp.side from practice_legs l where l.match_id = m.id order by l.leg desc limit 1) as won,   -- zápas končí legem vítěze
             row_number() over (partition by pp.player_id, m.game order by m.played_at desc, m.id desc) as rn
      from practice_players pp join practice_matches m on m.id = pp.match_id
      where pp.player_id is not null
    ), scoped as (
      select 'all' as scope, r.* from r where player_id = p.id
      union all select 'last', r.* from r where player_id = p.id and rn <= 5
      union all select 'team', r.* from r join players a on a.id = r.player_id and a.active where r.is_public
    ), t as (
      select scope, game, player_id, json_build_object('id', player_id,
        'name', (select coalesce(nullif(nickname, ''), name) from players where id = player_id),
        'matches', count(*), 'wins', count(*) filter (where won), 'legs', sum(legs), 'legs_all', sum(legs_all),
        'darts', sum(_practice_num(s, 'darts')), 'points', sum(_practice_num(s, 'points')), 'marks', sum(_practice_num(s, 'marks')),
        'best', max(_practice_num(s, 'best')), 's95', sum(_practice_num(s, 's95')), 's133', sum(_practice_num(s, 's133')), 's170', sum(_practice_num(s, 's170')),
        'tries', sum(_practice_num(s, 'tries')), 'hits', sum(_practice_num(s, 'hits')), 'checkout', max(_practice_num(s, 'checkout')),
        'leg', coalesce(min(nullif(_practice_num(s, 'leg'), 0)), 0)) as j
      from scoped group by scope, game, player_id
    )
    select json_build_object(
      'me', (select coalesce(json_object_agg(game, x), '{}'::json) from (select game, json_object_agg(scope, j) x from t where scope <> 'team' group by game) q),
      'team', (select coalesce(json_object_agg(game, x), '{}'::json) from (select game, json_agg(j order by player_id) x from t where scope = 'team' group by game) q)));
end $$;
grant execute on function practice_stats(uuid) to anon;

-- ---------- úvodní hráči (soupiska ze sipky.org) + účet správce ----------
-- Spustí se jen na prázdné tabulce. Úvodní PINy se vypíšou jako výsledek tohoto dotazu.
with names(n, adm, pl) as (
  select * from (values
    ('Jan Dymacek', false, true), ('David Elbl', false, true), ('Petr Hanák', false, true),
    ('Miroslava Kiliánová', false, true), ('Kateřina Kozlová', false, true),
    ('Vendula Libánková', false, true), ('Martin Procházka', false, true),
    ('Jiří Rybáček', true, true),            -- kapitán = správce
    ('Roman Šandera', false, true), ('Martin Šmerda', false, true),
    ('Správce appky', true, false)           -- technický admin, v docházce se nezobrazuje
  ) v(n, adm, pl)
  where not exists (select 1 from players)
),
pins as (select n, adm, pl, _gen_pin() as pin from names),
ins as (
  insert into players(name, pin_hash, is_admin, plays)
  select n, extensions.crypt(pin, extensions.gen_salt('bf')), adm, pl from pins
  returning id
)
select n as jmeno, pin as uvodni_pin, case when adm then 'správce' else 'hráč' end as role
from pins order by adm desc, n;
