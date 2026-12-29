-- 043: Driver Market points count as XP (lifetime, all market seasons).
--   lo_market_xp(user)  market points after transfer penalties
--   player_xp           xp now = session XP + season bonus XP + market XP; new column market_xp at the end
-- No stored data changes. Run once in the Supabase SQL Editor, after 042.
-- To undo: supabase/maintenance/rollback_043_market_xp.sql

begin;

create function public.lo_market_xp(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  -- only league members get an answer; everyone else gets 0
  select coalesce(sum(t.o_total), 0)::integer
  from public.fantasy_settings f
  cross join lateral public.fantasy_season_totals(f.season) t
  where t.o_user = p_user
    and (auth.uid() is null or exists (select 1 from public.group_members gm where gm.user_id = auth.uid()));
$$;

revoke all on function public.lo_market_xp(uuid) from public, anon, authenticated;
grant execute on function public.lo_market_xp(uuid) to authenticated;

create or replace view public.player_xp
with (security_invoker = true) as
with s as (
  select
    p.id as user_id,
    p.display_name,
    p.avatar,
    coalesce(sum(sc.points), 0)::integer as session_xp,
    count(sc.session_id)::integer        as sessions_scored,
    coalesce(max(sc.points), 0)::integer as best_session
  from public.profiles p
  left join public.scores sc on sc.user_id = p.id
  group by p.id, p.display_name, p.avatar
),
b as (
  select ss.user_id, sum(ss.points)::integer as bonus_xp
  from public.season_scores ss
  group by ss.user_id
)
select
  s.user_id,
  s.display_name,
  s.avatar,
  greatest(0, s.session_xp + coalesce(b.bonus_xp, 0) + public.lo_market_xp(s.user_id))::integer as xp,
  s.sessions_scored,
  s.best_session,
  s.session_xp,
  coalesce(b.bonus_xp, 0)::integer as bonus_xp,
  public.lo_market_xp(s.user_id) as market_xp
from s
left join b on b.user_id = s.user_id;

notify pgrst, 'reload schema';

commit;
