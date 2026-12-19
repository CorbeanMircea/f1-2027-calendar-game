-- Test of migration 041 (fantasy save-team). Scenario test: everything happens inside one transaction that ENDS IN
-- ROLLBACK, so nothing is kept. It builds its own test season (2997) with four weekends and moves time by editing the
-- session start times, so it does not depend on the real calendar. Run the whole file; the last result grid lists every
-- check: all rows must say ok = true.

begin;

create temp table t_results (n serial, name text, ok boolean, detail text);
create temp table t_saves (label text primary key, r jsonb);

-- helpers --------------------------------------------------------------------------------------------------------------
create function pg_temp.raises(p_sql text, p_fragment text default null) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return p_fragment is null or sqlerrm like '%' || p_fragment || '%';
end $$;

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

create function pg_temp.aid(p_code text) returns uuid language sql as $$
  select a.id from public.fantasy_assets a join public.drivers d on d.id = a.driver_id
  where d.season = 2997 and d.code = p_code $$;
create function pg_temp.tid(p_team text) returns uuid language sql as $$
  select a.id from public.fantasy_assets a where a.season = 2997 and a.kind = 'constructor' and a.team_name = p_team $$;
create function pg_temp.team(p_d1 text, p_d2 text, p_d3 text, p_c text) returns jsonb language sql as $$
  select jsonb_build_object('d1', pg_temp.aid(p_d1), 'd2', pg_temp.aid(p_d2), 'd3', pg_temp.aid(p_d3), 'c', pg_temp.tid(p_c)) $$;
create function pg_temp.save(p_user uuid, p_slots jsonb) returns jsonb language sql as $$
  select public.fantasy_save_team_core(p_user, 2997, p_slots) $$;
create function pg_temp.do_save(p_label text, p_user uuid, p_slots jsonb) returns void language sql as $$
  insert into t_saves values (p_label, pg_temp.save(p_user, p_slots)) $$;
create function pg_temp.logrows(p_user uuid) returns bigint language sql as $$
  select count(*) from public.fantasy_team_log where user_id = p_user $$;
create function pg_temp.num(p_label text, p_key text) returns integer language sql as $$
  select (r ->> p_key)::integer from t_saves where label = p_label $$;

-- fixtures: season 2997, four weekends -----------------------------------------------------------------------------------------
insert into public.fantasy_settings (season, enabled) values (2997, true);

insert into public.events (id, season, round, name, circuit, locality, country, start_date, end_date, has_sprint, status) values
  ('zz-e1', 2997, 1, 'Test GP 1', 'Test', 'Test', 'Test', current_date - 20, current_date - 18, false, 'scheduled'),
  ('zz-e2', 2997, 2, 'Test GP 2', 'Test', 'Test', 'Test', current_date + 3,  current_date + 5,  false, 'scheduled'),
  ('zz-e3', 2997, 3, 'Test GP 3', 'Test', 'Test', 'Test', current_date + 9,  current_date + 11, true,  'scheduled'),
  ('zz-e4', 2997, 4, 'Test GP 4', 'Test', 'Test', 'Test', current_date + 17, current_date + 19, true,  'scheduled');

insert into public.sessions (id, event_id, session_type, start_utc) values
  ('zz-e1-qualifying',         'zz-e1', 'qualifying',         now() - interval '20 days'),
  ('zz-e2-qualifying',         'zz-e2', 'qualifying',         now() + interval '3 days'),
  ('zz-e3-sprint_qualifying',  'zz-e3', 'sprint_qualifying',  now() + interval '9 days'),
  ('zz-e3-qualifying',         'zz-e3', 'qualifying',         now() + interval '10 days'),
  ('zz-e4-qualifying',         'zz-e4', 'qualifying',         now() + interval '17 days');   -- e4 is a sprint weekend with no Sprint Qualifying time

insert into public.drivers (id, season, code, full_name, team_name, car_number, external_id, is_active) values
  ('zz-ZAA', 2997, 'ZAA', 'Driver A', 'Team X', 70, 'za_a', true),
  ('zz-ZAB', 2997, 'ZAB', 'Driver B', 'Team X', 71, 'za_b', true),
  ('zz-ZAC', 2997, 'ZAC', 'Driver C', 'Team Y', 72, 'za_c', true),
  ('zz-ZAD', 2997, 'ZAD', 'Driver D', 'Team Y', 73, 'za_d', true),
  ('zz-ZAE', 2997, 'ZAE', 'Driver E', 'Team Y', 74, 'za_e', true),
  ('zz-ZAF', 2997, 'ZAF', 'Driver F', 'Team X', 75, 'za_f', true),
  ('zz-ZAG', 2997, 'ZAG', 'Stand-in G', 'Team X', 76, 'za_g', false);

insert into public.fantasy_assets (season, kind, driver_id)
select 2997, 'driver', d.id from public.drivers d where d.season = 2997;
insert into public.fantasy_assets (season, kind, team_name) values (2997, 'constructor', 'Team X'), (2997, 'constructor', 'Team Y');

insert into public.fantasy_prices (asset_id, from_event_id, price_tenths)
select pg_temp.aid(v.code), 'zz-e1', v.tenths
from (values ('ZAA', 300), ('ZAB', 250), ('ZAC', 200), ('ZAD', 150), ('ZAE', 100), ('ZAF', 50)) as v (code, tenths);
insert into public.fantasy_prices (asset_id, from_event_id, price_tenths) values
  (pg_temp.tid('Team X'), 'zz-e1', 400), (pg_temp.tid('Team Y'), 'zz-e1', 100);

-- 1. lock and open weekend ---------------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('open weekend: the first weekend that has not locked (round 2)',
   (select event_id from public.fantasy_open_event(2997)) = 'zz-e2'),
 ('lock: a normal weekend locks at Qualifying',
   public.fantasy_event_lock('zz-e2') = (select start_utc from public.sessions where id = 'zz-e2-qualifying')),
 ('lock: a sprint weekend locks at Sprint Qualifying',
   public.fantasy_event_lock('zz-e3') = (select start_utc from public.sessions where id = 'zz-e3-sprint_qualifying')),
 ('lock: a sprint weekend without a Sprint Qualifying time has no lock (unknown)',
   public.fantasy_event_lock('zz-e4') is null);

update public.events set status = 'cancelled' where id = 'zz-e2';
insert into t_results (name, ok) values
 ('open weekend: a cancelled event is skipped', (select event_id from public.fantasy_open_event(2997)) = 'zz-e3');
update public.events set status = 'scheduled' where id = 'zz-e2';

update public.fantasy_settings set first_event_id = 'zz-e3' where season = 2997;
insert into t_results (name, ok) values
 ('open weekend: nothing before the launch event is offered', (select event_id from public.fantasy_open_event(2997)) = 'zz-e3');
update public.fantasy_settings set first_event_id = null where season = 2997;

-- 2. prices ------------------------------------------------------------------------------------------------------------
insert into public.fantasy_prices (asset_id, from_event_id, price_tenths) values (pg_temp.aid('ZAD'), 'zz-e3', 170);
insert into t_results (name, ok) values
 ('price: before the new starting weekend the old price applies', public.fantasy_price_tenths(pg_temp.aid('ZAD'), 'zz-e2') = 150),
 ('price: from the new starting weekend the new price applies',   public.fantasy_price_tenths(pg_temp.aid('ZAD'), 'zz-e3') = 170);
insert into public.fantasy_prices (asset_id, from_event_id, price_tenths) values (pg_temp.aid('ZAD'), 'zz-e1', 140);
insert into t_results (name, ok) values
 ('price: a correction for the same starting weekend wins (latest row) and the history is kept',
   public.fantasy_price_tenths(pg_temp.aid('ZAD'), 'zz-e2') = 140
   and (select count(*) from public.fantasy_prices where asset_id = pg_temp.aid('ZAD')) = 3);

-- 3. building a team (the first build is free) ----------------------------------------------------------------------------------
select pg_temp.do_save('u1_first', '11111111-1111-1111-1111-111111111111', pg_temp.team('ZAA', 'ZAE', 'ZAF', 'Team Y'));
insert into t_results (name, ok) values
 ('save: a valid first team is accepted for the open weekend with the right cost',
   (select r ->> 'event_id' from t_saves where label = 'u1_first') = 'zz-e2' and pg_temp.num('u1_first', 'total_tenths') = 550),
 ('save: the first build uses no transfers',
   pg_temp.num('u1_first', 'transfers_used') = 0 and (select (r ->> 'first_build')::boolean from t_saves where label = 'u1_first')),
 ('save: four log rows, all classified as build',
   (select count(*) from public.fantasy_team_log where user_id = '11111111-1111-1111-1111-111111111111' and kind = 'build') = 4),
 ('save: the roster of the weekend equals the saved team',
   public.fantasy_roster_json('11111111-1111-1111-1111-111111111111', 'zz-e2') = pg_temp.team('ZAA', 'ZAE', 'ZAF', 'Team Y'));

select pg_temp.do_save('u1_again', '11111111-1111-1111-1111-111111111111', pg_temp.team('ZAA', 'ZAE', 'ZAF', 'Team Y'));
insert into t_results (name, ok) values
 ('save: saving the same team again writes nothing',
   pg_temp.logrows('11111111-1111-1111-1111-111111111111') = 4
   and (select r -> 'changed_slots' from t_saves where label = 'u1_again') = '[]'::jsonb);

-- 4. rules that must reject --------------------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('reject: over budget (cost $115M, budget $100M)',
   pg_temp.raises(format($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', %L::jsonb)$q$, pg_temp.team('ZAA', 'ZAB', 'ZAC', 'Team X')), 'Over budget')),
 ('reject: the same driver twice',
   pg_temp.raises(format($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', %L::jsonb)$q$, pg_temp.team('ZAA', 'ZAA', 'ZAF', 'Team Y')), 'twice')),
 ('reject: a constructor in a driver slot',
   pg_temp.raises(format($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', %L::jsonb)$q$,
      jsonb_build_object('d1', pg_temp.tid('Team Y'), 'd2', pg_temp.aid('ZAE'), 'd3', pg_temp.aid('ZAF'), 'c', pg_temp.tid('Team Y'))), 'does not fit')),
 ('reject: an unknown asset id',
   pg_temp.raises($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', '{"d1": "99999999-9999-9999-9999-999999999999", "d2": null, "d3": null, "c": null}'::jsonb)$q$, 'Unknown asset')),
 ('reject: a slot that is missing',
   pg_temp.raises($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', '{"d1": null, "d2": null, "d3": null}'::jsonb)$q$, 'four slots')),
 ('reject: an extra slot',
   pg_temp.raises($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', '{"d1": null, "d2": null, "d3": null, "c": null, "d4": null}'::jsonb)$q$, 'four slots')),
 ('reject: a value that is not an asset id',
   pg_temp.raises($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', '{"d1": "abc", "d2": null, "d3": null, "c": null}'::jsonb)$q$, 'valid asset id')),
 ('reject: an inactive driver who is not a registered stand-in',
   pg_temp.raises(format($q$select pg_temp.save('22222222-2222-2222-2222-222222222222', %L::jsonb)$q$,
      jsonb_build_object('d1', pg_temp.aid('ZAG'), 'd2', null, 'd3', null, 'c', null)), 'not on the grid')),
 ('reject: the rejected saves wrote nothing',
   pg_temp.logrows('11111111-1111-1111-1111-111111111111') = 4 and pg_temp.logrows('22222222-2222-2222-2222-222222222222') = 0);

-- 5. a stand-in registered for weekend 2: priced like the driver he replaces; an incomplete team is accepted ----------------------------
insert into public.driver_substitutions (event_id, out_driver_id, in_driver_id) values ('zz-e2', 'zz-ZAB', 'zz-ZAG');
select pg_temp.do_save('u2_partial', '22222222-2222-2222-2222-222222222222',
  jsonb_build_object('d1', pg_temp.aid('ZAG'), 'd2', null, 'd3', null, 'c', null));
insert into t_results (name, ok) values
 ('stand-in: priced like the driver he replaces', public.fantasy_price_tenths(pg_temp.aid('ZAG'), 'zz-e2') = 250),
 ('stand-in: can be picked once registered for the weekend, and an incomplete team is accepted',
   pg_temp.num('u2_partial', 'total_tenths') = 250 and pg_temp.logrows('22222222-2222-2222-2222-222222222222') = 1),
 ('stand-in: a driver substituted out is a free swap only for that weekend',
   public.fantasy_is_swap('zz-e2', pg_temp.aid('ZAB')) and not public.fantasy_is_swap('zz-e3', pg_temp.aid('ZAB')));

-- 6. the next weekend: transfers are counted against the previous roster ---------------------------------------------------------------
update public.sessions set start_utc = now() - interval '1 day' where id = 'zz-e2-qualifying';   -- weekend 2 is now locked
insert into t_results (name, ok) values
 ('open weekend: after the lock of weekend 2 the market moves to weekend 3', (select event_id from public.fantasy_open_event(2997)) = 'zz-e3');

select pg_temp.do_save('u1_two', '11111111-1111-1111-1111-111111111111', pg_temp.team('ZAB', 'ZAC', 'ZAF', 'Team Y'));
insert into t_results (name, ok) values
 ('transfers: two changed drivers use the two free transfers, no penalty',
   pg_temp.num('u1_two', 'transfers_used') = 2 and pg_temp.num('u1_two', 'extra_transfers') = 0 and pg_temp.num('u1_two', 'penalty_points') = 0),
 ('transfers: the two changes are classified as transfers',
   (select count(*) from public.fantasy_team_log where user_id = '11111111-1111-1111-1111-111111111111' and target_event_id = 'zz-e3' and kind = 'transfer') = 2),
 ('transfers: the locked weekend keeps its roster',
   public.fantasy_roster_json('11111111-1111-1111-1111-111111111111', 'zz-e2') = pg_temp.team('ZAA', 'ZAE', 'ZAF', 'Team Y'));

select pg_temp.do_save('u1_three', '11111111-1111-1111-1111-111111111111', pg_temp.team('ZAB', 'ZAC', 'ZAF', 'Team X'));
insert into t_results (name, ok) values
 ('transfers: a third change costs one extra transfer = 4 points',
   pg_temp.num('u1_three', 'transfers_used') = 3 and pg_temp.num('u1_three', 'extra_transfers') = 1 and pg_temp.num('u1_three', 'penalty_points') = 4);

select pg_temp.do_save('u1_back', '11111111-1111-1111-1111-111111111111', pg_temp.team('ZAA', 'ZAC', 'ZAF', 'Team X'));
insert into t_results (name, ok) values
 ('transfers: putting a previous driver back removes the transfer (counted on the result, not on the log)',
   pg_temp.num('u1_back', 'transfers_used') = 2 and pg_temp.num('u1_back', 'penalty_points') = 0 and pg_temp.num('u1_back', 'total_tenths') = 950);

-- a driver already in the team may stay even if he has left the grid; empty slots are filled for free
select pg_temp.do_save('u2_fill', '22222222-2222-2222-2222-222222222222', jsonb_build_object(
  'd1', pg_temp.aid('ZAG'), 'd2', pg_temp.aid('ZAC'), 'd3', pg_temp.aid('ZAF'), 'c', pg_temp.tid('Team Y')));
insert into t_results (name, ok) values
 ('transfers: an inactive driver already in the team can stay; filling empty slots is free',
   pg_temp.num('u2_fill', 'transfers_used') = 0 and pg_temp.num('u2_fill', 'total_tenths') = 600
   and (select count(*) from public.fantasy_team_log where user_id = '22222222-2222-2222-2222-222222222222' and target_event_id = 'zz-e3' and kind = 'build') = 3);

-- 7. free swap for a substituted-out driver --------------------------------------------------------------------------------------------
insert into public.driver_substitutions (event_id, out_driver_id, in_driver_id) values ('zz-e3', 'zz-ZAE', 'zz-ZAD');
insert into t_results (name, ok) values
 ('swap: with his previous driver substituted out for the weekend, that slot no longer counts as a transfer',
   public.fantasy_transfer_count('11111111-1111-1111-1111-111111111111', 'zz-e3',
     public.fantasy_roster_json('11111111-1111-1111-1111-111111111111', 'zz-e3')) = 1);
select pg_temp.do_save('u1_swap', '11111111-1111-1111-1111-111111111111', pg_temp.team('ZAA', 'ZAB', 'ZAF', 'Team X'));
insert into t_results (name, ok) values
 ('swap: the change is saved as a substitution swap and only the constructor change is a transfer',
   (select kind from public.fantasy_team_log where user_id = '11111111-1111-1111-1111-111111111111' and slot = 'd2'
    order by id desc limit 1) = 'substitution_swap'
   and pg_temp.num('u1_swap', 'transfers_used') = 1 and pg_temp.num('u1_swap', 'total_tenths') = 1000);

-- 8. closed states ----------------------------------------------------------------------------------------------------------------------
update public.fantasy_settings set enabled = false where season = 2997;
insert into t_results (name, ok) values
 ('closed: the market is closed while it is switched off',
   pg_temp.raises(format($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', %L::jsonb)$q$, pg_temp.team('ZAA', 'ZAB', 'ZAF', 'Team X')), 'not open'));
update public.fantasy_settings set enabled = true where season = 2997;

update public.sessions set start_utc = now() - interval '1 day' where id = 'zz-e3-sprint_qualifying';   -- weekend 3 locks; weekend 4 has no lock time
insert into t_results (name, ok) values
 ('closed: a weekend whose lock time is unknown keeps the market closed',
   pg_temp.raises(format($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', %L::jsonb)$q$, pg_temp.team('ZAA', 'ZAB', 'ZAF', 'Team X')), 'not known yet'));

insert into public.sessions (id, event_id, session_type, start_utc) values ('zz-e4-sprint_qualifying', 'zz-e4', 'sprint_qualifying', now() - interval '1 hour');
insert into t_results (name, ok) values
 ('closed: when every weekend has locked, nothing is open',
   (select count(*) from public.fantasy_open_event(2997)) = 0
   and pg_temp.raises(format($q$select pg_temp.save('11111111-1111-1111-1111-111111111111', %L::jsonb)$q$, pg_temp.team('ZAA', 'ZAB', 'ZAF', 'Team X')), 'No weekend is open'));

-- 9. who may call what -------------------------------------------------------------------------------------------------------------------
insert into t_results (name, ok) values
 ('access: someone who is not in the league cannot save a team',
   pg_temp.raises_as('authenticated', '33333333-3333-3333-3333-333333333333',
     $q$select public.fantasy_save_team(2997, '{"d1": null, "d2": null, "d3": null, "c": null}'::jsonb)$q$, '42501')),
 ('access: someone who is not in the league cannot read the market',
   pg_temp.raises_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select public.fantasy_market_state(2997)$q$, '42501')),
 ('access: a signed-in user cannot call the internal save function directly',
   pg_temp.raises_as('authenticated', '33333333-3333-3333-3333-333333333333',
     $q$select public.fantasy_save_team_core('33333333-3333-3333-3333-333333333333', 2997, '{"d1": null, "d2": null, "d3": null, "c": null}'::jsonb)$q$, '42501')),
 ('access: a signed-in user cannot call the internal price or roster functions',
   pg_temp.raises_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select public.fantasy_roster('33333333-3333-3333-3333-333333333333', 'zz-e2')$q$, '42501')
   and pg_temp.raises_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select public.fantasy_event_lock('zz-e2')$q$, '42501')),
 ('access: anon cannot save a team or read the market',
   pg_temp.raises_as('anon', '33333333-3333-3333-3333-333333333333',
     $q$select public.fantasy_save_team(2997, '{"d1": null, "d2": null, "d3": null, "c": null}'::jsonb)$q$, '42501')
   and pg_temp.raises_as('anon', '33333333-3333-3333-3333-333333333333', $q$select public.fantasy_market_state(2997)$q$, '42501')),
 ('access: admin functions refuse a signed-in user who is not an admin',
   pg_temp.raises_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select public.fantasy_admin_set_enabled(2997, true)$q$, '42501')
   and pg_temp.raises_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select public.fantasy_admin_set_price(null, 'zz-e4', 100)$q$, '42501')
   and pg_temp.raises_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select public.fantasy_admin_add_driver_asset('zz-ZAG')$q$, '42501')),
 ('access: every fantasy function has a fixed search_path and anon cannot run any',
   (select bool_and(p.proconfig::text like '%search_path=%' and not has_function_privilege('anon', p.oid, 'execute'))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'fantasy\_%' escape '\'));

-- result grid: every row must say ok = true
select n, name, ok from t_results order by n;
select case when bool_and(ok) then 'ALL ' || count(*) || ' CHECKS PASSED' else 'SOME CHECKS FAILED' end as summary from t_results;

rollback;
