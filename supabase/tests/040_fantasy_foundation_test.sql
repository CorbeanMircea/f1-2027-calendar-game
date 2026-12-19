-- Test of migration 040 (fantasy foundation). Scenario test: everything is created inside one transaction that ENDS IN
-- ROLLBACK, so nothing is kept. Intended for the local test stack (npm run db:fresh first); it also leaves a database
-- untouched if run elsewhere. Run the whole file; the last result grid lists every check: all rows must say ok = true.
-- It needs at least one 2027 event (the calendar migrations create them).

begin;

create temp table t_results (n serial, name text, ok boolean, detail text);
create temp table t_ctx as select id as ev from public.events where season = 2027 order by id limit 1;

-- helpers --------------------------------------------------------------------------------------------------------------
create function pg_temp.raises(p_sql text, p_state text default null) returns boolean
language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return p_state is null or sqlstate = p_state;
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

create function pg_temp.count_as(p_role text, p_sub uuid, p_sql text) returns bigint
language plpgsql as $$
declare n bigint;
begin
  perform set_config('request.jwt.claim.sub', p_sub::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub)::text, true);
  execute format('set local role %I', p_role);
  execute p_sql into n;
  execute 'reset role';
  return n;
end $$;

-- fixtures -------------------------------------------------------------------------------------------------------------
insert into public.fantasy_settings (season) values (2998);
insert into public.fantasy_settings (season) values (2027) on conflict (season) do nothing;

insert into public.drivers (id, season, code, full_name, team_name, car_number, external_id, is_active) values
  ('test-ZZA', 2027, 'ZZA', 'Test A', 'Test Team',  90, 'test_a', true),
  ('test-ZZB', 2027, 'ZZB', 'Test B', 'Test Team',  91, 'test_b', true),
  ('test-ZZE', 2998, 'ZZE', 'Test E', 'Other Team', 92, 'test_e', true);

insert into public.fantasy_assets (id, season, kind, driver_id) values
  ('00000000-0000-0000-0000-0000000000a1', 2027, 'driver', 'test-ZZA'),
  ('00000000-0000-0000-0000-0000000000a2', 2027, 'driver', 'test-ZZB'),
  ('00000000-0000-0000-0000-0000000000a4', 2998, 'driver', 'test-ZZE');
insert into public.fantasy_assets (id, season, kind, team_name) values
  ('00000000-0000-0000-0000-0000000000a3', 2027, 'constructor', 'Test Team');

-- 1. settings ----------------------------------------------------------------------------------------------------------
insert into t_results (name, ok, detail)
select 'a 2027 event exists (needed by this test)', (select count(*) from t_ctx) = 1, null;

insert into t_results (name, ok, detail)
select 'settings defaults: off, $100M, 2 free transfers, 4 points', enabled = false and budget_tenths = 1000
       and free_transfers = 2 and transfer_penalty = 4, null
from public.fantasy_settings where season = 2998;

insert into t_results (name, ok, detail)
select 'settings: budget 0 is rejected',
       pg_temp.raises($q$insert into public.fantasy_settings (season, budget_tenths) values (2997, 0)$q$, '23514'), null;

-- 2. assets ------------------------------------------------------------------------------------------------------------
insert into t_results (name, ok, detail) values
 ('assets: a driver asset without a driver is rejected',
   pg_temp.raises($q$insert into public.fantasy_assets (season, kind) values (2027, 'driver')$q$, '23514'), null),
 ('assets: a constructor asset with a driver is rejected',
   pg_temp.raises($q$insert into public.fantasy_assets (season, kind, driver_id, team_name) values (2027, 'constructor', 'test-ZZA', 'X')$q$, '23514'), null),
 ('assets: a second asset for the same driver is rejected',
   pg_temp.raises($q$insert into public.fantasy_assets (season, kind, driver_id) values (2027, 'driver', 'test-ZZA')$q$, '23505'), null),
 ('assets: a second asset for the same team is rejected',
   pg_temp.raises($q$insert into public.fantasy_assets (season, kind, team_name) values (2027, 'constructor', 'Test Team')$q$, '23505'), null),
 ('assets: a driver of another season is rejected',
   pg_temp.raises($q$insert into public.fantasy_assets (season, kind, driver_id) values (2027, 'driver', 'test-ZZE')$q$, '22023'), null),
 ('assets: an unknown season is rejected',
   pg_temp.raises($q$insert into public.fantasy_assets (season, kind, team_name) values (2996, 'constructor', 'Nope')$q$, '23503'), null);

-- 3. prices ------------------------------------------------------------------------------------------------------------
insert into public.fantasy_prices (asset_id, from_event_id, price_tenths)
select '00000000-0000-0000-0000-0000000000a1', ev, 120 from t_ctx;

insert into t_results (name, ok, detail) values
 ('prices: a valid price is stored',
   (select count(*) from public.fantasy_prices where asset_id = '00000000-0000-0000-0000-0000000000a1') = 1, null),
 ('prices: a price below $1.0M is rejected',
   pg_temp.raises(format($q$insert into public.fantasy_prices (asset_id, from_event_id, price_tenths) values ('00000000-0000-0000-0000-0000000000a2', %L, 5)$q$, (select ev from t_ctx)), '23514'), null),
 ('prices: an event of another season than the asset is rejected',
   pg_temp.raises(format($q$insert into public.fantasy_prices (asset_id, from_event_id, price_tenths) values ('00000000-0000-0000-0000-0000000000a4', %L, 100)$q$, (select ev from t_ctx)), '22023'), null),
 ('prices: update is blocked (append-only)',
   pg_temp.raises($q$update public.fantasy_prices set price_tenths = 130$q$, '55000'), null),
 ('prices: delete is blocked (append-only)',
   pg_temp.raises($q$delete from public.fantasy_prices$q$, '55000'), null);

-- a correction is a new row; the latest row (highest seq) for the same asset and event wins
insert into public.fantasy_prices (asset_id, from_event_id, price_tenths)
select '00000000-0000-0000-0000-0000000000a1', ev, 135 from t_ctx;

insert into t_results (name, ok, detail)
select 'prices: a correction keeps the old row and the latest row wins',
       (select count(*) from public.fantasy_prices where asset_id = '00000000-0000-0000-0000-0000000000a1') = 2
       and (select price_tenths from public.fantasy_prices
            where asset_id = '00000000-0000-0000-0000-0000000000a1' order by seq desc limit 1) = 135, null;

-- 4. team log ----------------------------------------------------------------------------------------------------------
insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind)
select '11111111-1111-1111-1111-111111111111', 2027, ev, 'd1', '00000000-0000-0000-0000-0000000000a1', 'build' from t_ctx;
insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind)
select '11111111-1111-1111-1111-111111111111', 2027, ev, 'c', '00000000-0000-0000-0000-0000000000a3', 'build' from t_ctx;
insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind)
select '22222222-2222-2222-2222-222222222222', 2027, ev, 'd1', '00000000-0000-0000-0000-0000000000a2', 'build' from t_ctx;

insert into t_results (name, ok, detail) values
 ('log: valid rows for two players are stored',
   (select count(*) from public.fantasy_team_log where user_id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222')) = 3, null),
 ('log: a driver asset in the constructor slot is rejected',
   pg_temp.raises(format($q$insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values ('11111111-1111-1111-1111-111111111111', 2027, %L, 'c', '00000000-0000-0000-0000-0000000000a2', 'transfer')$q$, (select ev from t_ctx)), '22023'), null),
 ('log: a constructor asset in a driver slot is rejected',
   pg_temp.raises(format($q$insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values ('11111111-1111-1111-1111-111111111111', 2027, %L, 'd2', '00000000-0000-0000-0000-0000000000a3', 'transfer')$q$, (select ev from t_ctx)), '22023'), null),
 ('log: an asset of another season is rejected',
   pg_temp.raises(format($q$insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values ('11111111-1111-1111-1111-111111111111', 2027, %L, 'd3', '00000000-0000-0000-0000-0000000000a4', 'transfer')$q$, (select ev from t_ctx)), '22023'), null),
 ('log: an event of another season is rejected',
   pg_temp.raises(format($q$insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values ('11111111-1111-1111-1111-111111111111', 2998, %L, 'd3', null, 'build')$q$, (select ev from t_ctx)), '22023'), null),
 ('log: an empty slot (asset null) is allowed',
   not pg_temp.raises(format($q$insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values ('11111111-1111-1111-1111-111111111111', 2027, %L, 'd3', null, 'transfer')$q$, (select ev from t_ctx))), null),
 ('log: an unknown slot is rejected',
   pg_temp.raises(format($q$insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values ('11111111-1111-1111-1111-111111111111', 2027, %L, 'x1', null, 'build')$q$, (select ev from t_ctx)), '23514'), null),
 ('log: an unknown kind is rejected',
   pg_temp.raises(format($q$insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values ('11111111-1111-1111-1111-111111111111', 2027, %L, 'd3', null, 'gift')$q$, (select ev from t_ctx)), '23514'), null),
 ('log: update is blocked (append-only)',
   pg_temp.raises($q$update public.fantasy_team_log set slot = 'd2'$q$, '55000'), null),
 ('log: delete is blocked (append-only)',
   pg_temp.raises($q$delete from public.fantasy_team_log$q$, '55000'), null),
 ('log: a user id without an account is accepted (no foreign key on purpose)',
   (select count(*) from public.fantasy_team_log where user_id = '22222222-2222-2222-2222-222222222222') = 1, null);

-- 5. access: browser roles -----------------------------------------------------------------------------------------------
insert into t_results (name, ok, detail) values
 ('access: a player sees only his own team log rows',
   pg_temp.count_as('authenticated', '11111111-1111-1111-1111-111111111111', $q$select count(*) from public.fantasy_team_log$q$) = 3, null),
 ('access: another player sees none of those rows',
   pg_temp.count_as('authenticated', '22222222-2222-2222-2222-222222222222', $q$select count(*) from public.fantasy_team_log where user_id = '11111111-1111-1111-1111-111111111111'$q$) = 0, null),
 ('access: someone who is not in the group sees no assets',
   pg_temp.count_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select count(*) from public.fantasy_assets$q$) = 0, null),
 ('access: someone who is not in the group sees no prices',
   pg_temp.count_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select count(*) from public.fantasy_prices$q$) = 0, null),
 ('access: someone who is not in the group sees no settings',
   pg_temp.count_as('authenticated', '33333333-3333-3333-3333-333333333333', $q$select count(*) from public.fantasy_settings$q$) = 0, null),
 ('access: a signed-in player cannot insert a log row',
   pg_temp.raises_as('authenticated', '11111111-1111-1111-1111-111111111111', format($q$insert into public.fantasy_team_log (user_id, season, target_event_id, slot, asset_id, kind) values ('11111111-1111-1111-1111-111111111111', 2027, %L, 'd2', null, 'build')$q$, (select ev from t_ctx)), '42501'), null),
 ('access: a signed-in player cannot change a price',
   pg_temp.raises_as('authenticated', '11111111-1111-1111-1111-111111111111', $q$update public.fantasy_prices set price_tenths = 10$q$, '42501'), null),
 ('access: a signed-in player cannot change the settings',
   pg_temp.raises_as('authenticated', '11111111-1111-1111-1111-111111111111', $q$update public.fantasy_settings set budget_tenths = 5000$q$, '42501'), null),
 ('access: anon cannot read the team log',
   pg_temp.raises_as('anon', '11111111-1111-1111-1111-111111111111', $q$select count(*) from public.fantasy_team_log$q$, '42501'), null),
 ('access: anon cannot read the prices',
   pg_temp.raises_as('anon', '11111111-1111-1111-1111-111111111111', $q$select count(*) from public.fantasy_prices$q$, '42501'), null);

-- result grid: every row must say ok = true
select n, name, ok from t_results order by n;
select case when bool_and(ok) then 'ALL ' || count(*) || ' CHECKS PASSED' else 'SOME CHECKS FAILED' end as summary from t_results;

rollback;
