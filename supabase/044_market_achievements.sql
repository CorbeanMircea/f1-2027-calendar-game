-- 044: Market and hidden achievements; Season Points and Leader count both games.
--   prediction_history   one row each time a player saves a changed prediction (from now on)
--   lo_market_weekends() every member's scored Market weekends (internal)
--   lo_achievements(uid) the signed-in player's achievements, same columns as player_achievements_all
-- No stored points change. Badges are worked out from all history, so a new season never removes one.
-- Run once in the Supabase SQL Editor, after 043. To undo: supabase/maintenance/rollback_044_market_achievements.sql

begin;

create table public.prediction_history (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  session_id text not null references public.sessions (id) on delete cascade,
  winner     text,
  changed_at timestamptz not null default now()
);
create index prediction_history_user_idx on public.prediction_history (user_id, session_id);
alter table public.prediction_history enable row level security;
revoke all on public.prediction_history from anon, authenticated;

create function public.lo_log_prediction()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- only the player's own saves; an admin correction is not the player changing his mind
  if auth.uid() = new.user_id and (tg_op = 'INSERT' or new.picks is distinct from old.picks) then
    insert into public.prediction_history (user_id, session_id, winner)
    values (new.user_id, new.session_id, new.picks -> 'top8' ->> 0);
  end if;
  return new;
end $$;
revoke all on function public.lo_log_prediction() from public, anon, authenticated;
create trigger lo_log_prediction after insert or update on public.predictions
  for each row execute function public.lo_log_prediction();

create function public.lo_market_weekends()
returns table (user_id uuid, season integer, round integer, event_name text, event_id text, score jsonb)
language sql stable security definer set search_path = '' as $$
  select m.user_id, e.season, e.round, e.name, e.id, x.score
  from public.group_members m
  cross join public.events e
  cross join lateral (select public.fantasy_event_score(m.user_id, e.id) as score) x
  where exists (select 1 from public.fantasy_settings f where f.season = e.season)
    and exists (select 1 from public.sessions s join public.results r on r.session_id = s.id and r.status = 'approved'
                where s.event_id = e.id and s.session_type in ('sprint', 'race'))
    and x.score is not null;
$$;
revoke all on function public.lo_market_weekends() from public, anon, authenticated;

create function public.lo_achievements(p_user uuid)
returns table (achievement text, sort_order integer, progress integer, level integer, max_level integer, step integer,
               next_target integer, next_step integer, earned_season integer, earned_round integer, earned_event text)
language sql stable security definer set search_path = '' as $$
with me as (
  select gm.user_id as uid from public.group_members gm
  where gm.user_id = p_user and (auth.uid() is null or auth.uid() = p_user)
),
mw as materialized (select * from public.lo_market_weekends()),
mine as (select w.* from mw w join me on me.uid = w.user_id),
-- every member's running total per round, predictions plus Market
rounds as (
  select season, round, event_name from public.player_event_progress
  union select season, round, event_name from mw
),
cum as (
  select m.user_id as uid, r.season, r.round, max(r.event_name) as event_name,
    (coalesce((select p.cumulative_points from public.player_event_progress p
               where p.user_id = m.user_id and p.season = r.season and p.round <= r.round order by p.round desc limit 1), 0)
     + coalesce((select sum((w.score ->> 'total_points')::integer) from mw w
                 where w.user_id = m.user_id and w.season = r.season and w.round <= r.round), 0))::integer as pts
  from public.group_members m cross join rounds r
  group by m.user_id, r.season, r.round
),
ranked as (
  select c.*, rank() over (partition by season, round order by pts desc) as pos,
         count(*) filter (where pts > 0) over (partition by season, round) as players
  from cum c
),
-- the signed-in player's predictions on sessions that have started
pred as (
  select p.session_id, p.picks, s.session_type, e.season, e.round, e.name as event_name, r.data as result, sc.points
  from me
  join public.predictions p on p.user_id = me.uid
  join public.sessions s on s.id = p.session_id
  join public.events e on e.id = s.event_id
  left join public.results r on r.session_id = s.id and r.status = 'approved'
  left join public.scores sc on sc.user_id = p.user_id and sc.session_id = p.session_id
),
hist as (
  select h.session_id, s.session_type, e.season, e.round, e.name as event_name,
         count(*) - 1 as changes,
         count(*) filter (where h.winner is distinct from h.before and h.before is not null) as winner_changes
  from (select x.*, lag(x.winner) over (partition by x.user_id, x.session_id order by x.id) as before
        from public.prediction_history x join me on me.uid = x.user_id) h
  join public.sessions s on s.id = h.session_id and s.start_utc <= now()
  join public.events e on e.id = s.event_id
  group by h.session_id, s.session_type, e.season, e.round, e.name
),
-- runs: weekends in a row without a transfer, and the same race winner in GPs in a row
calm as (
  select q.season, q.round, q.event_name, q.quiet,
         count(*) filter (where q.quiet) over (partition by q.season, q.grp order by q.round) as run
  from (select w.season, w.round, w.event_name, (w.score ->> 'transfers_used')::integer = 0 as quiet,
               count(*) filter (where (w.score ->> 'transfers_used')::integer > 0) over (partition by w.season order by w.round) as grp
        from mine w) q
),
winners as (
  select season, round, event_name, picks -> 'top8' ->> 0 as winner,
         round - row_number() over (partition by season, picks -> 'top8' ->> 0 order by round) as grp
  from pred where session_type = 'race'
    and exists (select 1 from public.sessions s where s.id = pred.session_id and s.start_utc <= now())
),
c (k, season, round, event_name, v) as (
  select 'season_points', x.season, x.round, x.event_name, x.pts from cum x join me on me.uid = x.uid
  union all
  select 'leader', x.season, x.round, x.event_name, 1 from ranked x join me on me.uid = x.uid
  where x.pos = 1 and x.pts > 0 and x.players >= 3
  union all
  select 'market_points', w.season, w.round, w.event_name,
         (sum((w.score ->> 'total_points')::integer) over (partition by w.season order by w.round))::integer from mine w
  union all
  select 'big_haul', season, round, event_name, (score ->> 'total_points')::integer from mine
  union all
  select 'top_market', w.season, w.round, w.event_name, 1 from mine w
  where (w.score ->> 'total_points')::integer > 0
    and (w.score ->> 'total_points')::integer = (select max((o.score ->> 'total_points')::integer) from mw o where o.event_id = w.event_id)
    and (select count(*) from mw o where o.event_id = w.event_id) >= 2
  union all
  select 'loyal_manager', season, round, event_name, 1 from mine where score -> 'roster' ?& array['d1','d2','d3','c']
  union all
  select 'set_and_forget', season, round, event_name, run::integer from calm where quiet
  union all
  select 'panic_buyer', season, round, event_name, 1 from mine where (score ->> 'extra_transfers')::integer >= 2
  union all
  select 'participation_trophy', season, round, event_name, 1 from mine
  where (score ->> 'base_points')::integer = 0 and not (score ->> 'provisional')::boolean
  union all
  select 'backmarkers', w.season, w.round, w.event_name, 1 from mine w
  where exists (select 1 from jsonb_array_elements(w.score -> 'sessions') s
                where s ->> 'type' = 'race' and (s ->> 'approved')::boolean
                  and (select count(*) from jsonb_array_elements(s -> 'drivers') d where (d ->> 'position_pts')::integer = 0) = 3)
  union all
  select 'family_business', w.season, w.round, w.event_name, 1 from mine w
  where (select count(*) from jsonb_each_text(w.score -> 'roster') slot
         join public.fantasy_assets a on a.id::text = slot.value
         join public.drivers d on d.id = a.driver_id
         where slot.key in ('d1','d2','d3') and d.team_name = w.score -> 'labels' ->> 'c') >= 2
  union all
  select 'jinx', season, round, event_name, 1 from pred
  where session_type = 'race' and coalesce(result -> 'dnf_drivers', '[]'::jsonb) ? (picks -> 'top8' ->> 0)
  union all
  select 'broken_crystal_ball', season, round, event_name, 1 from pred where points = 0
  union all
  select 'second_thoughts', season, round, event_name, winner_changes::integer from hist where session_type = 'race'
  union all
  select 'commitment_issues', season, round, event_name, changes::integer from hist
  union all
  select 'deja_vu', season, round, event_name, (count(*) over (partition by season, winner, grp order by round))::integer from winners
  union all
  select 'contrarian', pr.season, pr.round, pr.event_name, 1 from pred pr
  where pr.result is not null
    and (select count(*) from public.predictions o where o.session_id = pr.session_id) >= 3
    and (exists (
          select 1
          from jsonb_array_elements_text(coalesce(pr.result -> 'top8', pr.result -> 'q3_order')) with ordinality as a (drv, i)
          where coalesce(pr.picks -> 'top8', pr.picks -> 'q3_order') ->> (a.i::integer - 1) = a.drv
            and not exists (select 1 from public.predictions o, me
                            where o.session_id = pr.session_id and o.user_id <> me.uid
                              and coalesce(o.picks -> 'top8', o.picks -> 'q3_order') ->> (a.i::integer - 1) = a.drv))
      or (pr.picks ->> 'fastest_lap' = pr.result ->> 'fastest_lap'
          and not exists (select 1 from public.predictions o, me
                          where o.session_id = pr.session_id and o.user_id <> me.uid
                            and o.picks ->> 'fastest_lap' = pr.result ->> 'fastest_lap')))
),
def (k, sort_order, summed, targets, steps) as (values
  ('season_points', 8, false, array[250,500,1000,1500], array[1,2,3,4]),
  ('leader', 11, true, array[1,5,12], array[2,3,4]),
  ('market_points', 15, false, array[250,500,1000,1500], array[1,2,3,4]),
  ('big_haul', 16, false, array[60,90,120], array[2,3,4]),
  ('top_market', 17, true, array[1,5,12], array[2,3,4]),
  ('loyal_manager', 18, true, array[1,5,12,24], array[1,2,3,4]),
  ('set_and_forget', 19, false, array[5], array[3]),
  ('panic_buyer', 20, true, array[1], array[3]),
  ('participation_trophy', 21, true, array[1], array[3]),
  ('backmarkers', 22, true, array[1], array[3]),
  ('family_business', 23, true, array[1], array[3]),
  ('jinx', 24, true, array[1], array[3]),
  ('broken_crystal_ball', 25, true, array[1], array[3]),
  ('second_thoughts', 26, false, array[2], array[3]),
  ('deja_vu', 27, false, array[3], array[3]),
  ('commitment_issues', 28, false, array[3], array[3]),
  ('contrarian', 29, true, array[1], array[3])
),
run as (
  select c.k, c.season, c.round, c.event_name,
         case when d.summed then sum(c.v) over (partition by c.k order by c.season, c.round rows unbounded preceding) else c.v end as total
  from c join def d on d.k = c.k
),
tot as (
  select d.*, greatest(0, coalesce((select max(r.total) from run r where r.k = d.k), 0))::integer as progress
  from def d cross join me
),
graded as (
  select t.*, (select count(*) from unnest(t.targets) x where t.progress >= x)::integer as level from tot t
)
select g.k, g.sort_order, g.progress, g.level, cardinality(g.targets),
       coalesce(g.steps[g.level], 0), g.targets[g.level + 1], g.steps[g.level + 1], e.season, e.round, e.event_name
from graded g
left join lateral (
  select r.season, r.round, r.event_name from run r
  where r.k = g.k and r.total >= g.targets[g.level] order by r.season, r.round limit 1
) e on true
union all
-- every other badge stays exactly as before
select a.achievement, a.sort_order, a.progress, a.level, a.max_level, a.step, a.next_target, a.next_step,
       a.earned_season, a.earned_round, a.earned_event
from public.player_achievements_all a join me on me.uid = a.user_id
where a.achievement not in ('season_points', 'leader')
order by 2;
$$;
revoke all on function public.lo_achievements(uuid) from public, anon, authenticated;
grant execute on function public.lo_achievements(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
