-- Rollback of migration 040 (fantasy foundation). Drops the four fantasy tables and their check functions.
-- It refuses to run if any player has saved a fantasy team, so no team is ever lost by accident: in that case make a
-- backup first and remove the guard consciously. lo_block_change() (migration 030) is shared and is NOT dropped.
-- Run the whole file once in the Supabase SQL Editor (one transaction).

begin;

do $$
begin
  if to_regclass('public.fantasy_team_log') is not null and exists (select 1 from public.fantasy_team_log) then
    raise exception 'Players have saved fantasy teams: make a backup before rolling back';
  end if;
end $$;

drop table if exists public.fantasy_team_log;
drop table if exists public.fantasy_prices;
drop table if exists public.fantasy_assets;
drop table if exists public.fantasy_settings;

drop function if exists public.fantasy_check_log_row();
drop function if exists public.fantasy_check_price_row();
drop function if exists public.fantasy_check_asset_row();

commit;
