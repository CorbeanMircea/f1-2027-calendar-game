-- Read-only check for 045. It only reads and ends in rollback.
begin;
do $$
declare m record;
begin
  if has_function_privilege('anon', 'public.lo_achievements(uuid)', 'execute') then
    raise exception 'anon can run lo_achievements';
  end if;
  for m in select user_id from public.group_members loop
    if exists (select 1 from public.lo_achievements(m.user_id) a
               where a.achievement = 'season_points' and a.level = 0 and a.next_target <> 500) then
      raise exception 'old Season Points target';
    end if;
  end loop;
  if position('array[500,1000,2000,3000]' in pg_get_functiondef('public.lo_achievements(uuid)'::regprocedure)) = 0 then
    raise exception 'the new targets are not installed';
  end if;
end $$;
select 'PASS 045 season points targets' as result;
rollback;
