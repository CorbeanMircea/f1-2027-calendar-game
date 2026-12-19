-- 042: Fantasy scoring and leaderboard (Driver Market, phase F3).
--
-- WHAT THIS DOES
--   * Adds the scoring of the fantasy game, calculated on read from the CURRENTLY APPROVED results (the same results the
--     prediction game uses). Nothing is stored: a corrected result that is approved later changes the points
--     automatically and points can never be counted twice.
--   * Players can call two functions: fantasy_leaderboard(season) and fantasy_event_breakdown(event, player).
--   * Internal helpers (not callable from the browser): the points of every driver in a session, the score of one team for one
--     weekend, the season totals and the "may this player see that team" rule.
--
-- RULES IMPLEMENTED
--   * Race: positions 1-8 score 25, 18, 15, 12, 10, 8, 6, 4 (positions 9 and 10 are not stored by the importer, so they do not
--     score). Pole position +5 (first of the Q3 order of the weekend's approved Qualifying result), fastest lap +2.
--   * Sprint: positions 1-8 score 8, 7, 6, 5, 4, 3, 2, 1; no bonuses.
--   * Constructor: the sum of the position points of its two drivers (no bonuses) in every scored session.
--   * A weekend is scored from the roster the player had at its lock (migration 041), so a player has no points before his first
--     team and a later transfer never changes an earlier weekend.
--   * A driver substituted out in a session is replaced in the slot, at no cost, by his stand-in (session_lineup_state). The pole
--     bonus stays with the driver who earned it. The same driver twice in a team counts once.
--   * The transfer penalty (extra transfers x penalty from fantasy_settings) is deducted in the weekend where the transfers were
--     made, once that weekend has an approved result. A weekend total can therefore be below zero.
--   * A weekend is PROVISIONAL while a scored session has no approved result yet, or while the Race is approved but the
--     Qualifying is not (the pole bonus is pending). The totals count what is approved so far.
--   * Another player's team can be opened only after the weekend has locked.
--
-- WHAT IT DOES NOT DO
--   * No tables, no data change, no page. predictions, results, scores, season picks, XP, deadlines, the importer and every
--     existing function and policy are untouched; results and the lineup state are only read.
--
-- ROLLBACK: supabase/maintenance/rollback_042_fantasy_scoring.sql
-- Run the whole file once in the Supabase SQL Editor (one transaction).

begin;

-- ---------------------------------------------------------------------------
-- 1. Points of every driver in one session (from the approved result)
-- ---------------------------------------------------------------------------

create function public.fantasy_session_driver_points(p_session_id text)
returns table (driver_id text, position_pts integer, fastest_lap_pts integer, pole_pts integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_type   text;
  v_event  text;
  v_data   jsonb;
  v_scale  integer[];
  v_pole   text;
begin
  select s.session_type, s.event_id, r.data into v_type, v_event, v_data
  from public.sessions s
  join public.results r on r.session_id = s.id and r.status = 'approved'
  where s.id = p_session_id;
  if not found then
    return;
  end if;

  if v_type = 'race' then
    v_scale := array[25, 18, 15, 12, 10, 8, 6, 4];
    select (qr.data -> 'q3_order') ->> 0 into v_pole
    from public.sessions qs
    join public.results qr on qr.session_id = qs.id and qr.status = 'approved'
    where qs.event_id = v_event and qs.session_type = 'qualifying';
  elsif v_type = 'sprint' then
    v_scale := array[8, 7, 6, 5, 4, 3, 2, 1];
  else
    return;
  end if;

  return query
  with pts as (
    select t.drv, v_scale[t.pos::integer] as p
    from jsonb_array_elements_text(v_data -> 'top8') with ordinality as t (drv, pos)
    where t.pos <= 8
  ), everyone as (
    select pts.drv from pts
    union select v_data ->> 'fastest_lap' where v_type = 'race' and v_data ->> 'fastest_lap' is not null
    union select v_pole where v_type = 'race' and v_pole is not null
  )
  select e.drv,
         coalesce(p.p, 0),
         case when v_type = 'race' and e.drv = v_data ->> 'fastest_lap' then 2 else 0 end,
         case when v_type = 'race' and e.drv = v_pole then 5 else 0 end
  from everyone e
  left join pts p on p.drv = e.drv;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. The score of one team for one weekend (null when the player has no team or nothing is approved yet)
-- ---------------------------------------------------------------------------

create function public.fantasy_event_score(p_user uuid, p_event_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_season        integer;
  v_set           public.fantasy_settings%rowtype;
  v_roster        jsonb;
  v_drivers       jsonb := '{}'::jsonb;
  v_team          text;
  v_slot          text;
  v_asset         uuid;
  v_name          text;
  v_labels        jsonb := '{}'::jsonb;
  v_s             record;
  v_stand         jsonb;
  v_seen          text[];
  v_picked        text;
  v_eff           text;
  v_pos           integer;
  v_fl            integer;
  v_pole          integer;
  v_items         jsonb;
  v_sess_total    integer;
  v_cpts          integer;
  v_sessions      jsonb := '[]'::jsonb;
  v_base          integer := 0;
  v_expected      integer := 0;
  v_scored        integer := 0;
  v_pole_pending  boolean := false;
  v_used          integer;
  v_extra         integer;
  v_penalty       integer;
begin
  select e.season into v_season from public.events e where e.id = p_event_id;
  if not found then
    return null;
  end if;
  select * into v_set from public.fantasy_settings where season = v_season;
  if not found then
    return null;
  end if;

  v_roster := public.fantasy_roster_json(p_user, p_event_id);
  foreach v_slot in array array['d1', 'd2', 'd3', 'c'] loop
    v_asset := nullif(v_roster ->> v_slot, '')::uuid;
    if v_asset is null then
      continue;
    end if;
    if v_slot = 'c' then
      select a.team_name into v_team from public.fantasy_assets a where a.id = v_asset;
      v_labels := v_labels || jsonb_build_object('c', v_team);
    else
      select a.driver_id, d.full_name into v_picked, v_name
      from public.fantasy_assets a left join public.drivers d on d.id = a.driver_id where a.id = v_asset;
      v_drivers := v_drivers || jsonb_build_object(v_slot, v_picked);
      v_labels := v_labels || jsonb_build_object(v_slot, v_name);
    end if;
  end loop;
  if v_drivers = '{}'::jsonb and v_team is null then
    return null;
  end if;

  for v_s in
    select s.id, s.session_type from public.sessions s
    where s.event_id = p_event_id and s.session_type in ('sprint', 'race')
    order by case s.session_type when 'sprint' then 1 else 2 end
  loop
    v_expected := v_expected + 1;
    if not exists (select 1 from public.results r where r.session_id = v_s.id and r.status = 'approved') then
      v_sessions := v_sessions || jsonb_build_object('session_id', v_s.id, 'type', v_s.session_type, 'approved', false, 'points', 0);
      continue;
    end if;
    v_scored := v_scored + 1;
    if v_s.session_type = 'race' and not exists (
         select 1 from public.sessions qs join public.results qr on qr.session_id = qs.id and qr.status = 'approved'
         where qs.event_id = p_event_id and qs.session_type = 'qualifying') then
      v_pole_pending := true;
    end if;

    select ls.o_stand_ins into v_stand from public.session_lineup_state(v_s.id) ls;
    v_stand := coalesce(v_stand, '{}'::jsonb);
    v_seen := '{}';
    v_items := '[]'::jsonb;
    v_sess_total := 0;

    foreach v_slot in array array['d1', 'd2', 'd3'] loop
      v_picked := v_drivers ->> v_slot;
      if v_picked is null then
        continue;
      end if;
      v_eff := coalesce(v_stand ->> v_picked, v_picked);
      v_pos := 0; v_fl := 0; v_pole := 0;
      if v_eff = any (v_seen) then
        v_items := v_items || jsonb_build_object('slot', v_slot, 'picked', v_picked, 'effective', v_eff, 'duplicate', true, 'points', 0);
      else
        v_seen := v_seen || v_eff;
        select p.position_pts, p.fastest_lap_pts, p.pole_pts into v_pos, v_fl, v_pole
        from public.fantasy_session_driver_points(v_s.id) p where p.driver_id = v_eff;
        v_pos := coalesce(v_pos, 0); v_fl := coalesce(v_fl, 0); v_pole := coalesce(v_pole, 0);
        v_sess_total := v_sess_total + v_pos + v_fl + v_pole;
        v_items := v_items || jsonb_build_object('slot', v_slot, 'picked', v_picked, 'effective', v_eff,
                     'position_pts', v_pos, 'fastest_lap_pts', v_fl, 'pole_pts', v_pole, 'points', v_pos + v_fl + v_pole);
      end if;
    end loop;

    v_cpts := 0;
    if v_team is not null then
      select coalesce(sum(p.position_pts), 0) into v_cpts
      from public.fantasy_session_driver_points(v_s.id) p
      join public.drivers d on d.id = p.driver_id
      where d.team_name = v_team;
      v_sess_total := v_sess_total + v_cpts;
    end if;

    v_base := v_base + v_sess_total;
    v_sessions := v_sessions || jsonb_build_object('session_id', v_s.id, 'type', v_s.session_type, 'approved', true,
                    'drivers', v_items, 'constructor', jsonb_build_object('team', v_team, 'points', v_cpts), 'points', v_sess_total);
  end loop;

  if v_scored = 0 then
    return null;
  end if;

  v_used    := public.fantasy_transfer_count(p_user, p_event_id, v_roster);
  v_extra   := greatest(v_used - v_set.free_transfers, 0);
  v_penalty := v_extra * v_set.transfer_penalty;

  return jsonb_build_object(
    'event_id', p_event_id,
    'roster', v_roster,
    'labels', v_labels,
    'sessions', v_sessions,
    'base_points', v_base,
    'transfers_used', v_used,
    'extra_transfers', v_extra,
    'penalty_points', v_penalty,
    'total_points', v_base - v_penalty,
    'scored_sessions', v_scored,
    'expected_sessions', v_expected,
    'pole_pending', v_pole_pending,
    'provisional', (v_scored < v_expected) or v_pole_pending
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Season totals per player (internal) and the rule for opening another player's team
-- ---------------------------------------------------------------------------

create function public.fantasy_season_totals(p_season integer)
returns table (o_user uuid, o_total integer, o_events integer, o_penalty integer, o_provisional boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r      record;
  e      record;
  s      jsonb;
  v_tot  integer;
  v_n    integer;
  v_pen  integer;
  v_prov boolean;
begin
  for r in select distinct l.user_id as uid from public.fantasy_team_log l where l.season = p_season loop
    v_tot := 0; v_n := 0; v_pen := 0; v_prov := false;
    for e in select ev.id from public.events ev where ev.season = p_season order by ev.round loop
      s := public.fantasy_event_score(r.uid, e.id);
      if s is not null then
        v_tot  := v_tot + (s ->> 'total_points')::integer;
        v_n    := v_n + 1;
        v_pen  := v_pen + (s ->> 'penalty_points')::integer;
        v_prov := v_prov or (s ->> 'provisional')::boolean;
      end if;
    end loop;
    o_user := r.uid; o_total := v_tot; o_events := v_n; o_penalty := v_pen; o_provisional := v_prov;
    return next;
  end loop;
end;
$$;

-- A player always sees his own team; another player's team only once the weekend has locked.
create function public.fantasy_can_view(p_viewer uuid, p_target uuid, p_event_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_viewer = p_target
      or coalesce(public.fantasy_event_lock(p_event_id) <= now(), false)
$$;

-- ---------------------------------------------------------------------------
-- 4. What players can call
-- ---------------------------------------------------------------------------

create function public.fantasy_leaderboard(p_season integer default 2027)
returns table (o_user uuid, o_name text, o_total integer, o_events integer, o_penalty integer, o_provisional boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if not exists (select 1 from public.group_members gm where gm.user_id = auth.uid()) then
    raise exception 'Only members of the league can see the fantasy leaderboard' using errcode = '42501';
  end if;
  return query
  select t.o_user, p.display_name, t.o_total, t.o_events, t.o_penalty, t.o_provisional
  from public.fantasy_season_totals(p_season) t
  join public.group_members gm on gm.user_id = t.o_user
  join public.profiles p on p.id = t.o_user
  order by t.o_total desc, p.display_name;
end;
$$;

create function public.fantasy_event_breakdown(p_event_id text, p_user uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := auth.uid();
  v_target uuid;
begin
  if v_viewer is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if not exists (select 1 from public.group_members gm where gm.user_id = v_viewer) then
    raise exception 'Only members of the league can see fantasy teams' using errcode = '42501';
  end if;
  v_target := coalesce(p_user, v_viewer);
  if v_target <> v_viewer and not exists (select 1 from public.group_members gm where gm.user_id = v_target) then
    raise exception 'Unknown player' using errcode = 'P0001';
  end if;
  if not public.fantasy_can_view(v_viewer, v_target, p_event_id) then
    raise exception 'Other players'' teams are hidden until the weekend locks' using errcode = '42501';
  end if;
  return coalesce(public.fantasy_event_score(v_target, p_event_id),
                  jsonb_build_object('event_id', p_event_id, 'scored_sessions', 0, 'total_points', 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Privileges and self-check
-- ---------------------------------------------------------------------------

revoke all on function public.fantasy_session_driver_points(text) from public, anon, authenticated;
revoke all on function public.fantasy_event_score(uuid, text) from public, anon, authenticated;
revoke all on function public.fantasy_season_totals(integer) from public, anon, authenticated;
revoke all on function public.fantasy_can_view(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.fantasy_leaderboard(integer) from public, anon, authenticated;
revoke all on function public.fantasy_event_breakdown(text, uuid) from public, anon, authenticated;

grant execute on function public.fantasy_leaderboard(integer) to authenticated;
grant execute on function public.fantasy_event_breakdown(text, uuid) to authenticated;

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
                      'fantasy_admin_set_price', 'fantasy_admin_add_driver_asset',
                      'fantasy_leaderboard', 'fantasy_event_breakdown'))
       is distinct from has_function_privilege('authenticated', r.oid, 'execute') then
      raise exception 'Unexpected execute privilege for authenticated on %', r.proname;
    end if;
    if r.proconfig is null or not (r.proconfig::text like '%search_path=%') then
      raise exception '% has no fixed search_path', r.proname;
    end if;
  end loop;
end $$;

commit;
