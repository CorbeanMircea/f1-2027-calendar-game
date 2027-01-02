-- Read-only checks for 049. It only reads and ends in rollback.
begin;
do $$
declare
  v_fn text := pg_get_functiondef('public.set_avatar(text)'::regprocedure);
  v_re text := '^p([0-9]|1[0-9]|2[0-2])-c([0-9]|1[0-9])(-b([0-9]|1[0-3])-v[0-4]-s[0-2])?-n([1-9]|[1-9][0-9])(-g([0-9]|10)-t[0-8]-r[0-6]-d[0-9](-f[0-6]-w[0-1]-k[0-2])?)?$';
begin
  if has_function_privilege('anon', 'public.set_avatar(text)', 'execute') then raise exception 'anon can set avatars'; end if;
  if not has_function_privilege('authenticated', 'public.set_avatar(text)', 'execute') then raise exception 'players cannot set avatars'; end if;
  if position('(''p'',22,14)' in v_fn) = 0 or position(v_re in v_fn) = 0 then raise exception '049 is not installed'; end if;
  if 'p1-c10-b0-v0-s0-n27' !~ v_re or 'p1-c10-b0-v0-s0-n27-g0-t0-r0-d0' !~ v_re then raise exception 'old codes must stay valid'; end if;
  if 'p1-c10-b0-v0-s0-n27-g0-t0-r0-d0-f6-w1-k2' !~ v_re then raise exception 'new code refused'; end if;
  if 'p1-c10-b0-v0-s0-n27-g0-t0-r0-d0-f7-w0-k0' ~ v_re or 'p1-c10-b0-v0-s0-n27-f1-w0-k0' ~ v_re then raise exception 'bad code accepted'; end if;
  if 'p22-c1-b0-v0-s0-n27' !~ v_re or 'p23-c1-b0-v0-s0-n27' ~ v_re then raise exception 'pattern range is wrong'; end if;
end $$;
select 'PASS 049 more patterns' as result;
rollback;
