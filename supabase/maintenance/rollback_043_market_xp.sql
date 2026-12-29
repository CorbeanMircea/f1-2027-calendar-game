-- Undo 043: XP goes back to predictions and season picks only.
begin;
drop view public.player_xp;
create view public.player_xp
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
  (s.session_xp + coalesce(b.bonus_xp, 0))::integer as xp,
  s.sessions_scored,
  s.best_session,
  s.session_xp,
  coalesce(b.bonus_xp, 0)::integer as bonus_xp
from s
left join b on b.user_id = s.user_id;
revoke all on public.player_xp from anon, authenticated;
grant select on public.player_xp to authenticated;
drop function public.lo_market_xp(uuid);
notify pgrst, 'reload schema';
commit;
