-- Seed the 2027 fantasy market: settings (switched OFF), one asset per active 2027 driver and per team, and the
-- starting prices (set from the 2026 final standings, see the Driver Market proposal). Needs migration 040 and the
-- 2027 drivers (supabase/maintenance/seed_2027_drivers.sql). Run in the Supabase SQL Editor. One transaction.
-- Prices are in tenths of $M (390 = $39.0M) and apply from the first event, bahrain-2027.
-- Safe to run again: existing settings, assets and prices are left alone.

begin;

insert into public.fantasy_settings (season, enabled, first_event_id)
values (2027, false, 'bahrain-2027')
on conflict (season) do nothing;

insert into public.fantasy_assets (season, kind, driver_id)
select 2027, 'driver', d.id
from public.drivers d
where d.season = 2027 and d.is_active
  and not exists (select 1 from public.fantasy_assets a where a.driver_id = d.id);

insert into public.fantasy_assets (season, kind, team_name)
select distinct 2027, 'constructor', d.team_name
from public.drivers d
where d.season = 2027 and d.is_active
  and not exists (select 1 from public.fantasy_assets a
                  where a.season = 2027 and a.kind = 'constructor' and a.team_name = d.team_name);

with driver_prices (code, tenths) as (
  values ('ANT', 390), ('VER', 330), ('RUS', 299), ('NOR', 294), ('HAM', 293), ('LEC', 280),
         ('PIA', 238), ('HAD', 186), ('LAW', 154), ('GAS', 120), ('LIN', 104), ('COL', 101),
         ('BEA',  89), ('BOR',  77), ('HUL',  76), ('SAI',  71), ('ALO',  65), ('ALB',  62),
         ('CAM',  50), ('STR',  50), ('PER',  50), ('BOT',  50)
)
insert into public.fantasy_prices (asset_id, from_event_id, price_tenths)
select a.id, 'bahrain-2027', p.tenths
from driver_prices p
join public.drivers d on d.season = 2027 and d.code = p.code
join public.fantasy_assets a on a.driver_id = d.id
where not exists (select 1 from public.fantasy_prices fp where fp.asset_id = a.id);

with team_prices (team, tenths) as (
  values ('Mercedes', 420), ('Ferrari', 356), ('Red Bull', 335), ('McLaren', 334), ('Racing Bulls', 180),
         ('Alpine', 166), ('Haas', 131), ('Audi', 128), ('Williams', 118), ('Aston Martin', 110), ('Cadillac', 100)
)
insert into public.fantasy_prices (asset_id, from_event_id, price_tenths)
select a.id, 'bahrain-2027', p.tenths
from team_prices p
join public.fantasy_assets a on a.season = 2027 and a.kind = 'constructor' and a.team_name = p.team
where not exists (select 1 from public.fantasy_prices fp where fp.asset_id = a.id);

-- Self-check: 22 drivers, 11 constructors, every asset priced. Otherwise everything above is rolled back.
do $$
declare
  n_drv integer; n_con integer; n_unpriced integer;
begin
  select count(*) filter (where kind = 'driver'), count(*) filter (where kind = 'constructor')
    into n_drv, n_con from public.fantasy_assets where season = 2027;
  select count(*) into n_unpriced from public.fantasy_assets a
   where a.season = 2027 and not exists (select 1 from public.fantasy_prices p where p.asset_id = a.id);
  if n_drv <> 22 or n_con <> 11 or n_unpriced <> 0 then
    raise exception 'Seed check failed: % driver assets, % constructor assets, % without a price', n_drv, n_con, n_unpriced;
  end if;
end $$;

commit;

-- Look at the result: expect 22 + 11 rows
select a.kind, coalesce(d.code, a.team_name) as asset, (p.price_tenths / 10.0)::numeric(5, 1) as price_musd
from public.fantasy_assets a
left join public.drivers d on d.id = a.driver_id
join public.fantasy_prices p on p.asset_id = a.id
where a.season = 2027
order by a.kind, p.price_tenths desc;
