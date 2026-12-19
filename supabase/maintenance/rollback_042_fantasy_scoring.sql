-- Rollback of migration 042 (fantasy scoring). Drops the scoring functions only; tables, teams and prices stay.
-- Run the whole file once in the Supabase SQL Editor (one transaction).

begin;

drop function if exists public.fantasy_event_breakdown(text, uuid);
drop function if exists public.fantasy_leaderboard(integer);
drop function if exists public.fantasy_can_view(uuid, uuid, text);
drop function if exists public.fantasy_season_totals(integer);
drop function if exists public.fantasy_event_score(uuid, text);
drop function if exists public.fantasy_session_driver_points(text);

commit;
