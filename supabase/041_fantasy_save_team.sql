-- 041: Fantasy save-team (Driver Market, phase F2: the functions that build a team).
--
-- WHAT THIS DOES
--   * Adds the server-side rules of the fantasy market. Players call two functions: fantasy_market_state(season) to read
--     the open weekend, the prices and their team, and fantasy_save_team(season, slots) to save a team.
--   * Three admin functions (is_admin() inside): fantasy_admin_set_enabled, fantasy_admin_set_price,
--     fantasy_admin_add_driver_asset (for a stand-in driver).
--   * Internal helpers (not callable from the browser): the lock time of a weekend, the open weekend, the price of an asset
--     for a weekend, the roster of a player for a weekend, the transfer count and the save itself.
--
-- RULES IMPLEMENTED (all recalculated on the server, the browser supplies only the four slots)
--   * The market is open only when the season's fantasy_settings.enabled is true. It is OFF until you switch it on.
--   * Lock of a weekend = start of its Sprint Qualifying (sprint weekends) or Qualifying (other weekends). A weekend whose
--     lock time is not known yet keeps the market closed. The open weekend is the first one, from the launch event on,
--     whose lock has not passed yet (a cancelled event is skipped).
--   * A team has 3 different drivers (slots d1, d2, d3) and 1 constructor (slot c); slots may stay empty while building.
--     The total price (prices of the open weekend) must not exceed the budget.
--   * Only active drivers, or a stand-in registered for that weekend, can be newly picked. A driver already in the team
--     can stay even if he has since left the grid.
--   * Transfers: counted as slots whose asset differs from the previous weekend's roster. The first build, filling an empty
--     slot, putting back the previous asset, and replacing a driver who is substituted out for the weekend are free.
--     The function reports the count and the penalty points that would apply; the points are applied in phase F3.
--   * Every change is appended to fantasy_team_log (only the slots that changed); nothing else is written.
--
-- WHAT IT DOES NOT DO
--   * No scoring, no leaderboard, no page. predictions, results, scores, season picks, XP, deadlines, the importer and
--     every existing function and policy are untouched. Only the tables of migration 040 are written, and only through
--     fantasy_save_team and the admin functions.
--
-- ROLLBACK: supabase/maintenance/rollback_041_fantasy_save_team.sql
-- Run the whole file once in the Supabase SQL Editor (one transaction).

begin;

-- ---------------------------------------------------------------------------
-- 1. Internal helpers
-- ---------------------------------------------------------------------------

-- Lock time of a weekend: Sprint Qualifying start on sprint weekends, Qualifying start otherwise. Null = not known.
create function public.fantasy_event_lock(p_event_id text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select s.start_utc
  from public.events e
  join public.sessions s
    on s.event_id = e.id
   and s.session_type = case when e.has_sprint then 'sprint_qualifying' else 'qualifying' end
  where e.id = p_event_id
$$;

-- The weekend the market works on: the first one (from the launch event on) that has not locked. lock_at null = unknown.
create function public.fantasy_open_event(p_season integer)
returns table (event_id text, round integer, lock_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_first integer;
begin
  select coalesce(fe.round, 1) into v_first
  from public.fantasy_settings st
  left join public.events fe on fe.id = st.first_event_id
  where st.season = p_season;
  if not found then
    return;
  end if;

  return query
  select e.id, e.round, public.fantasy_event_lock(e.id)
  from public.events e
  where e.season = p_season
    and e.round >= v_first
    and coalesce(e.status, '') <> 'cancelled'
    and (public.fantasy_event_lock(e.id) is null or public.fantasy_event_lock(e.id) > now())
  order by e.round
  limit 1;
end;
$$;

-- Price (tenths of $M) of an asset for a weekend: the latest row of the latest starting weekend up to it. A stand-in driver
-- without a price of his own costs what the driver he replaced costs.
create function public.fantasy_price_tenths(p_asset_id uuid, p_event_id text)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_round   integer;
  v_price   integer;
  v_driver  text;
begin
  select te.round into v_round from public.events te where te.id = p_event_id;

  select p.price_tenths into v_price
  from public.fantasy_prices p
  join public.events fe on fe.id = p.from_event_id
  where p.asset_id = p_asset_id and fe.round <= v_round
  order by fe.round desc, p.seq desc
  limit 1;
  if v_price is not null then
    return v_price;
  end if;

  select a.driver_id into v_driver from public.fantasy_assets a where a.id = p_asset_id and a.kind = 'driver';
  if v_driver is null then
    return null;
  end if;

  select p.price_tenths into v_price
  from public.driver_substitutions ds
  join public.fantasy_assets oa on oa.driver_id = ds.out_driver_id
  join public.fantasy_prices p on p.asset_id = oa.id
  join public.events fe on fe.id = p.from_event_id
  where ds.in_driver_id = v_driver and fe.round <= v_round
  order by ds.registered_at desc, fe.round desc, p.seq desc
  limit 1;
  return v_price;
end;
$$;

-- The roster of a player for a weekend: per slot the latest log row aimed at that weekend or an earlier one.
create function public.fantasy_roster(p_user uuid, p_event_id text)
returns table (slot text, asset_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select s.slot,
         (select l.asset_id
          from public.fantasy_team_log l
          join public.events le on le.id = l.target_event_id
          where l.user_id = p_user and l.season = ev.season and l.slot = s.slot and le.round <= ev.round
          order by le.round desc, l.id desc
          limit 1)
  from (values ('d1'), ('d2'), ('d3'), ('c')) as s (slot)
  cross join public.events ev
  where ev.id = p_event_id
$$;

create function public.fantasy_roster_json(p_user uuid, p_event_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(r.slot, r.asset_id), '{}'::jsonb)
  from public.fantasy_roster(p_user, p_event_id) r
$$;

-- True when the asset is a driver who is substituted out for that weekend (his slot can be changed for free).
create function public.fantasy_is_swap(p_event_id text, p_asset_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.fantasy_assets a
    join public.driver_substitutions ds on ds.out_driver_id = a.driver_id and ds.event_id = p_event_id
    where a.id = p_asset_id and a.kind = 'driver'
  )
$$;

-- Number of transfers a team would use for a weekend: slots that differ from the previous weekend's roster (see the rules above).
create function public.fantasy_transfer_count(p_user uuid, p_event_id text, p_slots jsonb)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_season   integer;
  v_round    integer;
  v_prev_id  text;
  v_slot     text;
  v_new      uuid;
  v_prev     uuid;
  v_n        integer := 0;
begin
  select e.season, e.round into v_season, v_round from public.events e where e.id = p_event_id;
  if not found then
    return 0;
  end if;

  if not exists (select 1 from public.fantasy_team_log l join public.events le on le.id = l.target_event_id
                 where l.user_id = p_user and l.season = v_season and le.round < v_round) then
    return 0;   -- the first build is free
  end if;

  select e.id into v_prev_id from public.events e
  where e.season = v_season and e.round < v_round order by e.round desc limit 1;

  foreach v_slot in array array['d1', 'd2', 'd3', 'c'] loop
    v_new := nullif(p_slots ->> v_slot, '')::uuid;
    select r.asset_id into v_prev from public.fantasy_roster(p_user, v_prev_id) r where r.slot = v_slot;
    if v_new is not null and v_prev is not null and v_new <> v_prev
       and not public.fantasy_is_swap(p_event_id, v_prev) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Save a team (the core takes the user id so it can be tested; the public wrapper below checks who is calling)
-- ---------------------------------------------------------------------------

create function public.fantasy_save_team_core(p_user uuid, p_season integer, p_slots jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_set      public.fantasy_settings%rowtype;
  v_event    text;
  v_round    integer;
  v_lock     timestamptz;
  v_slot     text;
  v_new      uuid;
  v_cur      uuid;
  v_prev     uuid;
  v_asset    public.fantasy_assets%rowtype;
  v_price    integer;
  v_total    integer := 0;
  v_drivers  uuid[] := '{}';
  v_active   boolean;
  v_prev_id  text;
  v_history  boolean;
  v_kind     text;
  v_changed  text[] := '{}';
  v_map      jsonb := '{}'::jsonb;
  v_used     integer;
  v_extra    integer;
begin
  if p_user is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if p_slots is null or jsonb_typeof(p_slots) <> 'object'
     or (select count(*) from jsonb_object_keys(p_slots)) <> 4
     or not (p_slots ?& array['d1', 'd2', 'd3', 'c']) then
    raise exception 'The team needs exactly the four slots d1, d2, d3 and c (null for an empty slot)' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('fantasy:' || p_user::text || ':' || p_season::text, 0));

  select * into v_set from public.fantasy_settings where season = p_season;
  if not found or not v_set.enabled then
    raise exception 'The fantasy market is not open' using errcode = 'P0001';
  end if;

  select o.event_id, o.round, o.lock_at into v_event, v_round, v_lock from public.fantasy_open_event(p_season) o;
  if not found then
    raise exception 'No weekend is open for changes' using errcode = 'P0001';
  end if;
  if v_lock is null then
    raise exception 'The lock time of % is not known yet, so the market stays closed', v_event using errcode = 'P0001';
  end if;

  -- validate every slot
  foreach v_slot in array array['d1', 'd2', 'd3', 'c'] loop
    if jsonb_typeof(p_slots -> v_slot) not in ('string', 'null') then
      raise exception 'Slot % must be an asset id or null', v_slot using errcode = '22023';
    end if;
    begin
      v_new := nullif(p_slots ->> v_slot, '')::uuid;
    exception when invalid_text_representation then
      raise exception 'Slot % does not hold a valid asset id', v_slot using errcode = '22023';
    end;

    select r.asset_id into v_cur from public.fantasy_roster(p_user, v_event) r where r.slot = v_slot;

    if v_new is not null then
      select * into v_asset from public.fantasy_assets a where a.id = v_new;
      if not found or v_asset.season <> p_season then
        raise exception 'Unknown asset in slot %', v_slot using errcode = '22023';
      end if;
      if (v_slot = 'c') <> (v_asset.kind = 'constructor') then
        raise exception 'The asset does not fit slot %', v_slot using errcode = '22023';
      end if;
      if v_asset.kind = 'driver' then
        if v_new = any (v_drivers) then
          raise exception 'The same driver cannot be picked twice' using errcode = '22023';
        end if;
        v_drivers := v_drivers || v_new;
        if v_new is distinct from v_cur then   -- a driver already in the team may stay even if he has left the grid
          select d.is_active into v_active from public.drivers d where d.id = v_asset.driver_id;
          if not coalesce(v_active, false) and not exists (
               select 1 from public.driver_substitutions ds
               where ds.event_id = v_event and ds.in_driver_id = v_asset.driver_id) then
            raise exception 'This driver is not on the grid' using errcode = 'P0001';
          end if;
        end if;
      end if;
      v_price := public.fantasy_price_tenths(v_new, v_event);
      if v_price is null then
        raise exception 'This asset has no price yet' using errcode = 'P0001';
      end if;
      v_total := v_total + v_price;
    end if;
    v_map := v_map || jsonb_build_object(v_slot, v_new);
  end loop;

  if v_total > v_set.budget_tenths then
    raise exception 'Over budget: the team costs $%M and the budget is $%M',
      round(v_total / 10.0, 1), round(v_set.budget_tenths / 10.0, 1) using errcode = 'P0001';
  end if;

  -- write only the slots that changed
  v_history := exists (select 1 from public.fantasy_team_log l join public.events le on le.id = l.target_event_id
                       where l.user_id = p_user and l.season = p_season and le.round < v_round);
  select e.id into v_prev_id from public.events e where e.season = p_season and e.round < v_round order by e.round desc limit 1;

  foreach v_slot in array array['d1', 'd2', 'd3', 'c'] loop
    v_new := nullif(v_map ->> v_slot, '')::uuid;
    select r.asset_id into v_cur from public.fantasy_roster(p_user, v_event) r where r.slot = v_slot;
    if v_new is not distinct from v_cur then
      continue;
    end if;
    v_prev := null;
    if v_history and v_prev_id is not null then
      select r.asset_id into v_prev from public.fantasy_roster(p_user, v_prev_id) r where r.slot = v_slot;
    end if;
    if v_new is null or v_prev is null or v_new = v_prev then
      v_kind := 'build';
    elsif public.fantasy_is_swap(v_event, v_prev) then
      v_kind := 'substitution_swap';
    else
      v_kind := 'transfer';
    end if;
    insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind)
    values (p_user, p_season, v_event, v_slot, v_new, v_kind);
    v_changed := v_changed || v_slot;
  end loop;

  v_used  := public.fantasy_transfer_count(p_user, v_event, v_map);
  v_extra := greatest(v_used - v_set.free_transfers, 0);

  return jsonb_build_object(
    'event_id', v_event,
    'round', v_round,
    'lock_at', v_lock,
    'slots', v_map,
    'total_tenths', v_total,
    'budget_tenths', v_set.budget_tenths,
    'transfers_used', v_used,
    'free_transfers', v_set.free_transfers,
    'extra_transfers', v_extra,
    'penalty_points', v_extra * v_set.transfer_penalty,
    'changed_slots', to_jsonb(v_changed),
    'first_build', not v_history
  );
end;
$$;

create function public.fantasy_save_team(p_season integer, p_slots jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if not exists (select 1 from public.group_members gm where gm.user_id = auth.uid()) then
    raise exception 'Only members of the league can build a fantasy team' using errcode = '42501';
  end if;
  return public.fantasy_save_team_core(auth.uid(), p_season, p_slots);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Read the market (for the page of phase F4)
-- ---------------------------------------------------------------------------

create function public.fantasy_market_state(p_season integer default 2027)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_set    public.fantasy_settings%rowtype;
  v_event  text;
  v_round  integer;
  v_lock   timestamptz;
  v_found  boolean;
  v_state  text;
  v_roster jsonb;
begin
  if v_user is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if not exists (select 1 from public.group_members gm where gm.user_id = v_user) then
    raise exception 'Only members of the league can see the fantasy market' using errcode = '42501';
  end if;

  select * into v_set from public.fantasy_settings where season = p_season;
  if not found then
    raise exception 'There is no fantasy market for season %', p_season using errcode = 'P0001';
  end if;

  select o.event_id, o.round, o.lock_at into v_event, v_round, v_lock from public.fantasy_open_event(p_season) o;
  v_found := found;
  v_state := case when not v_set.enabled then 'disabled'
                  when not v_found then 'no_open_weekend'
                  when v_lock is null then 'lock_time_unknown'
                  else 'open' end;
  if v_found then
    v_roster := public.fantasy_roster_json(v_user, v_event);
  end if;

  return jsonb_build_object(
    'season', p_season,
    'state', v_state,
    'budget_tenths', v_set.budget_tenths,
    'free_transfers', v_set.free_transfers,
    'transfer_penalty', v_set.transfer_penalty,
    'event', case when v_found
                  then (select jsonb_build_object('id', e.id, 'round', e.round, 'name', e.name, 'lock_at', v_lock)
                        from public.events e where e.id = v_event)
                  else null end,
    'roster', v_roster,
    'transfers_used', case when v_found then public.fantasy_transfer_count(v_user, v_event, v_roster) else null end,
    'assets', case when v_found then (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'asset_id', a.id,
                 'kind', a.kind,
                 'code', d.code,
                 'name', coalesce(d.full_name, a.team_name),
                 'team', coalesce(d.team_name, a.team_name),
                 'car_number', d.car_number,
                 'price_tenths', public.fantasy_price_tenths(a.id, v_event),
                 'selectable', (a.kind = 'constructor') or coalesce(d.is_active, false) or exists (
                    select 1 from public.driver_substitutions ds
                    where ds.event_id = v_event and ds.in_driver_id = a.driver_id)
               ) order by a.kind, public.fantasy_price_tenths(a.id, v_event) desc nulls last), '[]'::jsonb)
        from public.fantasy_assets a
        left join public.drivers d on d.id = a.driver_id
        where a.season = p_season and public.fantasy_price_tenths(a.id, v_event) is not null)
      else '[]'::jsonb end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Admin functions
-- ---------------------------------------------------------------------------

create function public.fantasy_admin_set_enabled(p_season integer, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if p_enabled and not exists (select 1 from public.fantasy_assets a where a.season = p_season) then
    raise exception 'Season % has no fantasy assets yet', p_season using errcode = 'P0001';
  end if;
  update public.fantasy_settings set enabled = p_enabled where season = p_season;
  if not found then
    raise exception 'There is no fantasy market for season %', p_season using errcode = 'P0001';
  end if;
end;
$$;

-- A new price for an asset from a weekend on. Refused once that weekend has locked (history of locked weekends never changes).
create function public.fantasy_admin_set_price(p_asset_id uuid, p_from_event_id text, p_price_tenths integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lock timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  v_lock := public.fantasy_event_lock(p_from_event_id);
  if v_lock is not null and v_lock <= now() then
    raise exception 'That weekend has already locked: choose a later weekend' using errcode = 'P0001';
  end if;
  insert into public.fantasy_prices (asset_id, from_event_id, price_tenths, set_by)
  values (p_asset_id, p_from_event_id, p_price_tenths, auth.uid());
end;
$$;

-- Gives a driver row (typically a stand-in created by admin_register_substitution) a fantasy asset. Its price follows the
-- driver it replaces unless a price is set with fantasy_admin_set_price.
create function public.fantasy_admin_add_driver_asset(p_driver_id text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_season integer;
  v_id     uuid;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  select d.season into v_season from public.drivers d where d.id = p_driver_id;
  if not found then
    raise exception 'Unknown driver' using errcode = 'P0001';
  end if;
  select a.id into v_id from public.fantasy_assets a where a.driver_id = p_driver_id;
  if found then
    return v_id;
  end if;
  insert into public.fantasy_assets (season, kind, driver_id) values (v_season, 'driver', p_driver_id) returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Privileges: only five functions are callable by signed-in users, none by anon
-- ---------------------------------------------------------------------------

revoke all on function public.fantasy_event_lock(text) from public, anon, authenticated;
revoke all on function public.fantasy_open_event(integer) from public, anon, authenticated;
revoke all on function public.fantasy_price_tenths(uuid, text) from public, anon, authenticated;
revoke all on function public.fantasy_roster(uuid, text) from public, anon, authenticated;
revoke all on function public.fantasy_roster_json(uuid, text) from public, anon, authenticated;
revoke all on function public.fantasy_is_swap(text, uuid) from public, anon, authenticated;
revoke all on function public.fantasy_transfer_count(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.fantasy_save_team_core(uuid, integer, jsonb) from public, anon, authenticated;
revoke all on function public.fantasy_save_team(integer, jsonb) from public, anon, authenticated;
revoke all on function public.fantasy_market_state(integer) from public, anon, authenticated;
revoke all on function public.fantasy_admin_set_enabled(integer, boolean) from public, anon, authenticated;
revoke all on function public.fantasy_admin_set_price(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.fantasy_admin_add_driver_asset(text) from public, anon, authenticated;

grant execute on function public.fantasy_save_team(integer, jsonb) to authenticated;
grant execute on function public.fantasy_market_state(integer) to authenticated;
grant execute on function public.fantasy_admin_set_enabled(integer, boolean) to authenticated;
grant execute on function public.fantasy_admin_set_price(uuid, text, integer) to authenticated;
grant execute on function public.fantasy_admin_add_driver_asset(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Self-check: the whole file is rolled back if the privileges or search paths are not as intended
-- ---------------------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in
    select p.oid, p.proname, p.proconfig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'fantasy\_%' escape '\'
  loop
    if has_function_privilege('anon', r.oid, 'execute') then
      raise exception 'anon can run %', r.proname;
    end if;
    if (r.proname in ('fantasy_save_team', 'fantasy_market_state', 'fantasy_admin_set_enabled',
                      'fantasy_admin_set_price', 'fantasy_admin_add_driver_asset'))
       is distinct from has_function_privilege('authenticated', r.oid, 'execute') then
      raise exception 'Unexpected execute privilege for authenticated on %', r.proname;
    end if;
    if r.proconfig is null or not (r.proconfig::text like '%search_path=%') then
      raise exception '% has no fixed search_path', r.proname;
    end if;
  end loop;
end $$;

commit;
