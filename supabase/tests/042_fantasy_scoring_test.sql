-- Test of migration 042 (fantasy scoring). Scenario test: everything happens inside one transaction that ENDS IN ROLLBACK, so
-- nothing is kept. It builds its own test season (2995) with four weekends, approved results written straight into the results
-- table, four players whose teams are written straight into the team log, and one stand-in driver. Run the whole file; the last
-- result grid lists every check: all rows must say ok = true.

begin;

create temp table t_results (n serial, name text, ok boolean, detail text);

-- helpers --------------------------------------------------------------------------------------------------------------
create function pg_temp.raises_as(p_role text, p_sub uuid, p_sql text, p_state text default null) returns boolean
language plpgsql as $$
declare v_state text;
begin
  perform set_config('request.jwt.claim.sub', p_sub::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub)::text, true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
    execute 'reset role';
    return false;
  exception when others then
    v_state := sqlstate;
    execute 'reset role';
    return p_state is null or v_state = p_state;
  end;
end $$;

create function pg_temp.did(p_code text) returns text language sql as $$ select 'zz-' || p_code $$;
create function pg_temp.aid(p_code text) returns uuid language sql as $$
  select a.id from public.fantasy_assets a join public.drivers d on d.id = a.driver_id where d.season = 2995 and d.code = p_code $$;
create function pg_temp.tid(p_team text) returns uuid language sql as $$
  select a.id from public.fantasy_assets a where a.season = 2995 and a.kind = 'constructor' and a.team_name = p_team $$;
create function pg_temp.put(p_user uuid, p_event text, p_d1 text, p_d2 text, p_d3 text, p_c text) returns void language sql as $$
  insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values
    (p_user, 2995, p_event, 'd1', pg_temp.aid(p_d1), 'build'), (p_user, 2995, p_event, 'd2', pg_temp.aid(p_d2), 'build'),
    (p_user, 2995, p_event, 'd3', pg_temp.aid(p_d3), 'build'), (p_user, 2995, p_event, 'c',  pg_temp.tid(p_c),  'build') $$;
create function pg_temp.ids(p_codes text) returns jsonb language sql as $$
  select jsonb_agg('zz-' || c order by o) from unnest(string_to_array(p_codes, ',')) with ordinality as t (c, o) $$;
create function pg_temp.result(p_session text, p_data jsonb) returns void language sql as $$
  insert into public.results (session_id, version, status, data) values (p_session, 1, 'approved', p_data) $$;
create function pg_temp.sc(p_user uuid, p_event text, p_key text) returns text language sql as $$
  select public.fantasy_event_score(p_user, p_event) ->> p_key $$;
create function pg_temp.pts(p_session text, p_code text, p_col text) returns integer language sql as $$
  select case p_col when 'pos' then position_pts when 'fl' then fastest_lap_pts else pole_pts end
  from public.fantasy_session_driver_points(p_session) where driver_id = 'zz-' || p_code $$;

-- players
create temp table t_u as select * from (values
  ('u1', '11111111-1111-1111-1111-111111111111'::uuid), ('u2', '22222222-2222-2222-2222-222222222222'::uuid),
  ('u3', '33333333-3333-3333-3333-333333333333'::uuid), ('u4', '44444444-4444-4444-4444-444444444444'::uuid)) as v (k, id);
create function pg_temp.u(p_k text) returns uuid language sql as $$ select id from t_u where k = p_k $$;

-- fixtures: season 2995 ----------------------------------------------------------------------------------------------------
insert into public.fantasy_settings (season, enabled) values (2995, true);

insert into public.events (id, season, round, name, circuit, locality, country, start_date, end_date, has_sprint, status) values
  ('zz-f1', 2995, 1, 'Test GP 1', 'Test', 'Test', 'Test', current_date - 40, current_date - 38, false, 'scheduled'),
  ('zz-f2', 2995, 2, 'Test GP 2', 'Test', 'Test', 'Test', current_date - 30, current_date - 28, true,  'scheduled'),
  ('zz-f3', 2995, 3, 'Test GP 3', 'Test', 'Test', 'Test', current_date - 20, current_date - 18, false, 'scheduled'),
  ('zz-f4', 2995, 4, 'Test GP 4', 'Test', 'Test', 'Test', current_date + 10, current_date + 12, false, 'scheduled');

insert into public.sessions (id, event_id, session_type, start_utc) values
  ('zz-f1-qualifying', 'zz-f1', 'qualifying', now() - interval '40 days'), ('zz-f1-race', 'zz-f1', 'race', now() - interval '39 days'),
  ('zz-f2-sprint_qualifying', 'zz-f2', 'sprint_qualifying', now() - interval '30 days'), ('zz-f2-qualifying', 'zz-f2', 'qualifying', now() - interval '29 days'),
  ('zz-f2-sprint', 'zz-f2', 'sprint', now() - interval '29 days'), ('zz-f2-race', 'zz-f2', 'race', now() - interval '28 days'),
  ('zz-f3-qualifying', 'zz-f3', 'qualifying', now() - interval '20 days'), ('zz-f3-race', 'zz-f3', 'race', now() - interval '19 days'),
  ('zz-f4-qualifying', 'zz-f4', 'qualifying', now() + interval '10 days'), ('zz-f4-race', 'zz-f4', 'race', now() + interval '11 days');

insert into public.drivers (id, season, code, full_name, team_name, car_number, external_id, is_active)
select 'zz-' || v.code, 2995, v.code, 'Driver ' || v.code, v.team, v.num, 'x_' || lower(v.code), v.act
from (values ('ZBA','T1',60,true), ('ZBB','T1',61,true), ('ZBC','T2',62,true), ('ZBD','T2',63,true), ('ZBE','T3',64,true),
             ('ZBF','T3',65,true), ('ZBG','T4',66,true), ('ZBH','T4',67,true), ('ZBI','T5',68,true), ('ZBJ','T5',69,true),
             ('ZBK','T1',70,false)) as v (code, team, num, act);

insert into public.fantasy_assets (season, kind, driver_id) select 2995, 'driver', d.id from public.drivers d where d.season = 2995;
insert into public.fantasy_assets (season, kind, team_name) select 2995, 'constructor', t from unnest(array['T1','T2','T3','T4','T5']) as t;

-- approved results
select pg_temp.result('zz-f1-qualifying', jsonb_build_object('q1_out', '[]'::jsonb, 'q2_out', '[]'::jsonb, 'q3_order', pg_temp.ids('ZBC,ZBA,ZBB,ZBD,ZBE,ZBF,ZBG,ZBH,ZBI,ZBJ')));
select pg_temp.result('zz-f1-race', jsonb_build_object('top8', pg_temp.ids('ZBA,ZBC,ZBB,ZBD,ZBE,ZBF,ZBG,ZBH'), 'fastest_lap', 'zz-ZBD', 'dnf_drivers', '[]'::jsonb, 'grid_top8', pg_temp.ids('ZBA,ZBB,ZBC,ZBD,ZBE,ZBF,ZBG,ZBH')));
select pg_temp.result('zz-f2-qualifying', jsonb_build_object('q1_out', '[]'::jsonb, 'q2_out', '[]'::jsonb, 'q3_order', pg_temp.ids('ZBA,ZBB,ZBC,ZBD,ZBE,ZBF,ZBG,ZBH,ZBI,ZBJ')));
select pg_temp.result('zz-f2-sprint', jsonb_build_object('top8', pg_temp.ids('ZBC,ZBA,ZBD,ZBB,ZBF,ZBE,ZBH,ZBG')));
select pg_temp.result('zz-f2-race', jsonb_build_object('top8', pg_temp.ids('ZBB,ZBD,ZBA,ZBC,ZBK,ZBG,ZBF,ZBE'), 'fastest_lap', 'zz-ZBK', 'dnf_drivers', '[]'::jsonb, 'grid_top8', pg_temp.ids('ZBA,ZBB,ZBC,ZBD,ZBE,ZBF,ZBG,ZBH')));
select pg_temp.result('zz-f3-race', jsonb_build_object('top8', pg_temp.ids('ZBB,ZBA,ZBD,ZBC,ZBE,ZBF,ZBG,ZBH'), 'fastest_lap', 'zz-ZBB', 'dnf_drivers', '[]'::jsonb, 'grid_top8', pg_temp.ids('ZBA,ZBB,ZBC,ZBD,ZBE,ZBF,ZBG,ZBH')));
-- a pending newer version and nothing else: must be ignored
insert into public.results (session_id, version, status, data)
values ('zz-f2-race', 2, 'pending', jsonb_build_object('top8', pg_temp.ids('ZBJ,ZBI,ZBH,ZBG,ZBF,ZBE,ZBD,ZBC'), 'fastest_lap', 'zz-ZBJ', 'dnf_drivers', '[]'::jsonb, 'grid_top8', pg_temp.ids('ZBA,ZBB,ZBC,ZBD,ZBE,ZBF,ZBG,ZBH')));

-- a session that has only a pending result (and one with only a superseded result)
insert into public.results (session_id, version, status, data)
values ('zz-f4-race', 1, 'pending', jsonb_build_object('top8', pg_temp.ids('ZBA,ZBB,ZBC,ZBD,ZBE,ZBF,ZBG,ZBH'), 'fastest_lap', 'zz-ZBA', 'dnf_drivers', '[]'::jsonb, 'grid_top8', pg_temp.ids('ZBA,ZBB,ZBC,ZBD,ZBE,ZBF,ZBG,ZBH')));
insert into public.results (session_id, version, status, data)
values ('zz-f4-qualifying', 1, 'superseded', jsonb_build_object('q1_out', '[]'::jsonb, 'q2_out', '[]'::jsonb, 'q3_order', pg_temp.ids('ZBJ,ZBI,ZBH,ZBG,ZBF,ZBE,ZBD,ZBC,ZBB,ZBA')));

-- a stand-in: ZBK replaces ZBH in the Race of weekend 2 only
insert into public.driver_substitutions (id, event_id, out_driver_id, in_driver_id) values ('aaaaaaaa-0000-0000-0000-000000000001', 'zz-f2', 'zz-ZBH', 'zz-ZBK');
insert into public.driver_substitution_sessions (substitution_id, session_id, action, batch_id)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'zz-f2-race', 'apply', gen_random_uuid());

-- teams (written straight into the log)
select pg_temp.put(pg_temp.u('u1'), 'zz-f1', 'ZBA', 'ZBC', 'ZBI', 'T1');
select pg_temp.put(pg_temp.u('u1'), 'zz-f2', 'ZBB', 'ZBD', 'ZBA', 'T2');     -- four changes: two free, two extra
select pg_temp.put(pg_temp.u('u2'), 'zz-f1', 'ZBH', 'ZBG', 'ZBI', 'T5');
select pg_temp.put(pg_temp.u('u3'), 'zz-f1', 'ZBD', 'ZBE', 'ZBF', 'T2');
select pg_temp.put(pg_temp.u('u4'), 'zz-f2', 'ZBH', 'ZBK', 'ZBA', 'T3');     -- first team at weekend 2; the stand-in is also in the team

-- 1. points of every driver in a session ----------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('race: positions 1-8 score 25,18,15,12,10,8,6,4',
   (select array_agg(pg_temp.pts('zz-f1-race', c, 'pos') order by o) from unnest(string_to_array('ZBA,ZBC,ZBB,ZBD,ZBE,ZBF,ZBG,ZBH', ',')) with ordinality as t (c, o))
   = array[25,18,15,12,10,8,6,4]),
 ('race: the fastest lap scores 2 and the pole 5 (first of the Q3 order)',
   pg_temp.pts('zz-f1-race', 'ZBD', 'fl') = 2 and pg_temp.pts('zz-f1-race', 'ZBC', 'pole') = 5
   and pg_temp.pts('zz-f1-race', 'ZBA', 'fl') = 0 and pg_temp.pts('zz-f1-race', 'ZBA', 'pole') = 0),
 ('race: a driver outside the top 8 who has the fastest lap still scores the bonus',
   (select count(*) from public.fantasy_session_driver_points('zz-f2-race') where driver_id = 'zz-ZBK' and fastest_lap_pts = 2 and position_pts = 10) = 1),
 ('sprint: positions 1-8 score 8..1 and there are no bonuses',
   (select array_agg(pg_temp.pts('zz-f2-sprint', c, 'pos') order by o) from unnest(string_to_array('ZBC,ZBA,ZBD,ZBB,ZBF,ZBE,ZBH,ZBG', ',')) with ordinality as t (c, o))
   = array[8,7,6,5,4,3,2,1]
   and (select coalesce(sum(fastest_lap_pts + pole_pts), 0) from public.fantasy_session_driver_points('zz-f2-sprint')) = 0),
 ('qualifying: no points of its own', (select count(*) from public.fantasy_session_driver_points('zz-f1-qualifying')) = 0),
 ('only the approved result counts: a newer pending version is ignored',
   pg_temp.pts('zz-f2-race', 'ZBB', 'pos') = 25 and pg_temp.pts('zz-f2-race', 'ZBJ', 'pos') is null),
 ('a session with only a pending result gives no points', (select count(*) from public.fantasy_session_driver_points('zz-f4-race')) = 0);

-- 2. one weekend of one team -----------------------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('weekend 1, player 1: drivers 25 + 18 + 5 (pole) + 0, constructor 40 = 88, no penalty for the first team',
   pg_temp.sc(pg_temp.u('u1'), 'zz-f1', 'total_points') = '88' and pg_temp.sc(pg_temp.u('u1'), 'zz-f1', 'penalty_points') = '0'),
 ('weekend 1, player 2: 4 + 6 + 0 + 0 = 10', pg_temp.sc(pg_temp.u('u2'), 'zz-f1', 'total_points') = '10'),
 ('weekend 1, player 3: the fastest lap counts for the driver (12 + 2 + 10 + 8) but not for his constructor (T2 = 18 + 12 = 30): 62', pg_temp.sc(pg_temp.u('u3'), 'zz-f1', 'total_points') = '62'),
 ('weekend 1 is complete (Qualifying and Race approved), not provisional',
   pg_temp.sc(pg_temp.u('u1'), 'zz-f1', 'provisional') = 'false' and pg_temp.sc(pg_temp.u('u1'), 'zz-f1', 'pole_pending') = 'false'),
 ('weekend 2, player 1: sprint 32 + race 93 = 125 before the penalty', pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'base_points') = '125'),
 ('weekend 2, player 1: four changes = two extra transfers = 8 points, deducted in this weekend (total 117)',
   pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'transfers_used') = '4' and pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'extra_transfers') = '2'
   and pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'penalty_points') = '8' and pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'total_points') = '117'),
 ('weekend 2 is scored for both a Sprint and a Race: two sessions, not provisional',
   pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'scored_sessions') = '2' and pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'expected_sessions') = '2'
   and pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'provisional') = 'false'),
 ('weekend 2, player 3 (team carried over, no penalty): sprint 27 + race 58 = 85', pg_temp.sc(pg_temp.u('u3'), 'zz-f2', 'total_points') = '85'),
 ('weekend 1 of player 1 is not changed by his later transfers', pg_temp.sc(pg_temp.u('u1'), 'zz-f1', 'total_points') = '88');

-- 3. stand-ins and duplicates -------------------------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('stand-in: the driver substituted out is replaced in his slot for that session (4... becomes 10 + 2 fastest lap)',
   (select (x ->> 'effective') = 'zz-ZBK' and (x ->> 'points')::int = 12
    from jsonb_array_elements((public.fantasy_event_score(pg_temp.u('u2'), 'zz-f2') -> 'sessions') -> 1 -> 'drivers') x
    where x ->> 'slot' = 'd1')),
 ('stand-in: only the Race of weekend 2 is affected (in the Sprint the driver keeps his own 2 points)',
   (select (x ->> 'effective') = 'zz-ZBH' and (x ->> 'points')::int = 2
    from jsonb_array_elements((public.fantasy_event_score(pg_temp.u('u2'), 'zz-f2') -> 'sessions') -> 0 -> 'drivers') x
    where x ->> 'slot' = 'd1')),
 ('stand-in: weekend 2 of player 2 = sprint 3 + race 20 = 23, and the next weekend is back to normal (10)',
   pg_temp.sc(pg_temp.u('u2'), 'zz-f2', 'total_points') = '23' and pg_temp.sc(pg_temp.u('u2'), 'zz-f3', 'total_points') = '10'),
 ('duplicate: the same driver twice in a team counts once (race 12 + 0 + 20 + 10, sprint 2 + 0 + 7 + 7)',
   pg_temp.sc(pg_temp.u('u4'), 'zz-f2', 'total_points') = '58'
   and (select count(*) from jsonb_array_elements((public.fantasy_event_score(pg_temp.u('u4'), 'zz-f2') -> 'sessions') -> 1 -> 'drivers') x where (x ->> 'duplicate')::boolean) = 1),
 ('the pole bonus stays with the driver who earned it (player 4 holds that driver: 15 + 5)',
   (select (x ->> 'pole_pts')::int = 5 from jsonb_array_elements((public.fantasy_event_score(pg_temp.u('u4'), 'zz-f2') -> 'sessions') -> 1 -> 'drivers') x where x ->> 'slot' = 'd3'));

-- 4. weekends with nothing to score, and the pending pole ------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('no team before the first team: player 4 has no weekend 1', public.fantasy_event_score(pg_temp.u('u4'), 'zz-f1') is null),
 ('a weekend without any approved result gives no score', public.fantasy_event_score(pg_temp.u('u1'), 'zz-f4') is null),
 ('pending pole: Race approved but Qualifying not approved = provisional, no pole points yet',
   pg_temp.sc(pg_temp.u('u1'), 'zz-f3', 'provisional') = 'true' and pg_temp.sc(pg_temp.u('u1'), 'zz-f3', 'pole_pending') = 'true'
   and pg_temp.sc(pg_temp.u('u1'), 'zz-f3', 'total_points') = '87'),
 ('pending pole: the points that exist are counted (player 3: 15 + 10 + 8 + 27 = 60)', pg_temp.sc(pg_temp.u('u3'), 'zz-f3', 'total_points') = '60');

-- 5. season totals ---------------------------------------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('season totals: player 1 = 88 + 117 + 87 = 292, 3 weekends, 8 penalty points, provisional',
   (select (o_total, o_events, o_penalty, o_provisional) = (292, 3, 8, true) from public.fantasy_season_totals(2995) where o_user = pg_temp.u('u1'))),
 ('season totals: player 2 = 43 and player 3 = 62 + 85 + 60 = 207',
   (select o_total from public.fantasy_season_totals(2995) where o_user = pg_temp.u('u2')) = 43
   and (select o_total from public.fantasy_season_totals(2995) where o_user = pg_temp.u('u3')) = 207),
 ('season totals: player 4 only counts the weekends since his first team (58 + 40 = 98, 2 weekends)',
   (select (o_total, o_events) = (98, 2) from public.fantasy_season_totals(2995) where o_user = pg_temp.u('u4'))),
 ('season totals: every player with a team appears once', (select count(*) from public.fantasy_season_totals(2995)) = 4);

-- 6. a corrected result: the old version is superseded, the new one approved; points follow, nothing is counted twice -------------------------
update public.results set status = 'superseded' where session_id = 'zz-f2-race' and version = 1;
update public.results set status = 'approved', data = jsonb_build_object('top8', pg_temp.ids('ZBD,ZBB,ZBA,ZBC,ZBK,ZBG,ZBF,ZBE'), 'fastest_lap', 'zz-ZBK', 'dnf_drivers', '[]'::jsonb, 'grid_top8', pg_temp.ids('ZBA,ZBB,ZBC,ZBD,ZBE,ZBF,ZBG,ZBH'))
 where session_id = 'zz-f2-race' and version = 2;
insert into t_results (name, ok) values
 ('correction: the weekend is rescored from the new approved version (player 1: race 100 instead of 93, total 124)',
   pg_temp.sc(pg_temp.u('u1'), 'zz-f2', 'total_points') = '124'),
 ('correction: the season total moves by the difference only (292 -> 299)',
   (select o_total from public.fantasy_season_totals(2995) where o_user = pg_temp.u('u1')) = 299);

-- 7. who may open whose team ------------------------------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('view: a player always opens his own team', public.fantasy_can_view(pg_temp.u('u1'), pg_temp.u('u1'), 'zz-f4')),
 ('view: another player''s team stays hidden before the lock', not public.fantasy_can_view(pg_temp.u('u2'), pg_temp.u('u1'), 'zz-f4')),
 ('view: another player''s team opens after the lock', public.fantasy_can_view(pg_temp.u('u2'), pg_temp.u('u1'), 'zz-f1'));

-- 8. who may call what ----------------------------------------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('access: someone who is not in the league cannot read the leaderboard',
   pg_temp.raises_as('authenticated', '99999999-9999-9999-9999-999999999999', $q$select * from public.fantasy_leaderboard(2995)$q$, '42501')),
 ('access: someone who is not in the league cannot open a team',
   pg_temp.raises_as('authenticated', '99999999-9999-9999-9999-999999999999', $q$select public.fantasy_event_breakdown('zz-f1')$q$, '42501')),
 ('access: a signed-in user cannot call the internal scoring functions',
   pg_temp.raises_as('authenticated', '99999999-9999-9999-9999-999999999999', $q$select public.fantasy_event_score('99999999-9999-9999-9999-999999999999', 'zz-f1')$q$, '42501')
   and pg_temp.raises_as('authenticated', '99999999-9999-9999-9999-999999999999', $q$select * from public.fantasy_season_totals(2995)$q$, '42501')
   and pg_temp.raises_as('authenticated', '99999999-9999-9999-9999-999999999999', $q$select * from public.fantasy_session_driver_points('zz-f1-race')$q$, '42501')),
 ('access: anon cannot read the leaderboard or open a team',
   pg_temp.raises_as('anon', '99999999-9999-9999-9999-999999999999', $q$select * from public.fantasy_leaderboard(2995)$q$, '42501')
   and pg_temp.raises_as('anon', '99999999-9999-9999-9999-999999999999', $q$select public.fantasy_event_breakdown('zz-f1')$q$, '42501')),
 ('access: every fantasy function has a fixed search_path and anon cannot run any',
   (select bool_and(p.proconfig::text like '%search_path=%' and not has_function_privilege('anon', p.oid, 'execute'))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'fantasy\_%' escape '\'));

-- result grid: every row must say ok = true
select n, name, ok from t_results order by n;
select case when bool_and(ok) then 'ALL ' || count(*) || ' CHECKS PASSED' else 'SOME CHECKS FAILED' end as summary from t_results;

rollback;
