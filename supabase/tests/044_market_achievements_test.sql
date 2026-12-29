-- Read-only checks for 044. Safe on the live database: it only reads and ends in rollback.
begin;
do $$
declare m record; n integer;
begin
  if has_function_privilege('anon', 'public.lo_achievements(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.lo_market_weekends()', 'execute')
     or has_table_privilege('authenticated', 'public.prediction_history', 'select') then
    raise exception 'something is open that should be closed';
  end if;
  for m in select user_id from public.group_members loop
    select count(*) into n from public.lo_achievements(m.user_id) a
      where a.sort_order >= 15;
    if n <> 15 then raise exception 'expected 15 new badges, got %', n; end if;
    perform 1 from public.lo_achievements(m.user_id) a group by a.achievement having count(*) > 1;
    if found then raise exception 'a badge appears twice'; end if;
  end loop;
end $$;
select 'PASS 044 market achievements' as result;
rollback;
