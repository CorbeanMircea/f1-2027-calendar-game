-- Read-only checks for 043. Safe to run on the live database: it only reads and ends in rollback.
begin;
do $$
declare r record;
begin
  if has_function_privilege('anon', 'public.lo_market_xp(uuid)', 'execute') then
    raise exception 'anon can run lo_market_xp';
  end if;
  if not has_function_privilege('authenticated', 'public.lo_market_xp(uuid)', 'execute') then
    raise exception 'players cannot run lo_market_xp';
  end if;
  for r in select * from public.player_xp loop
    if r.xp <> greatest(0, r.session_xp + r.bonus_xp + r.market_xp) then
      raise exception 'XP does not add up for %', r.display_name;
    end if;
  end loop;
end $$;
select 'PASS 043 market xp' as result;
rollback;
