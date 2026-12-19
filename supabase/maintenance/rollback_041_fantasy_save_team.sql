-- Rollback of migration 041 (fantasy save-team). Drops the fantasy functions only; the tables and any saved teams of
-- migration 040 stay as they are. Run the whole file once in the Supabase SQL Editor (one transaction).

begin;

drop function if exists public.fantasy_admin_add_driver_asset(text);
drop function if exists public.fantasy_admin_set_price(uuid, text, integer);
drop function if exists public.fantasy_admin_set_enabled(integer, boolean);
drop function if exists public.fantasy_market_state(integer);
drop function if exists public.fantasy_save_team(integer, jsonb);
drop function if exists public.fantasy_save_team_core(uuid, integer, jsonb);
drop function if exists public.fantasy_transfer_count(uuid, text, jsonb);
drop function if exists public.fantasy_is_swap(text, uuid);
drop function if exists public.fantasy_roster_json(uuid, text);
drop function if exists public.fantasy_roster(uuid, text);
drop function if exists public.fantasy_price_tenths(uuid, text);
drop function if exists public.fantasy_open_event(integer);
drop function if exists public.fantasy_event_lock(text);

commit;
