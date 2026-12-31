-- Read-only checks for 046. It only reads and ends in rollback.
begin;
do $$
begin
  if has_function_privilege('anon', 'public.set_avatar(text)', 'execute') then raise exception 'anon can set avatars'; end if;
  if not has_function_privilege('authenticated', 'public.set_avatar(text)', 'execute') then raise exception 'players cannot set avatars'; end if;
  if position('unlocks at level' in pg_get_functiondef('public.set_avatar(text)'::regprocedure)) = 0 then raise exception '046 is not installed'; end if;
end $$;
select 'PASS 046 avatar rewards' as result;
rollback;
