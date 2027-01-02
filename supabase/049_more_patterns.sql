-- 049: Eight more helmet patterns (15-22), each unlocked at a level that keeps its earlier item too.
--   15 Traces L3, 16 Slipstream L5, 17 Claw L6, 18 Honeycomb L7, 19 Waves L9, 20 Splinter L10, 21 Dragon scales L11, 22 Wings L14.
--   Existing avatar codes and unlocks do not change.
--   Run once in the Supabase SQL Editor, after 048.
--   To undo: supabase/maintenance/rollback_049_more_patterns.sql

begin;

alter table public.profiles drop constraint if exists profiles_avatar_format;
alter table public.profiles add constraint profiles_avatar_format
  check (avatar is null or avatar ~ '^p([0-9]|1[0-9]|2[0-2])-c([0-9]|1[0-9])(-b([0-9]|1[0-3])-v[0-4]-s[0-2])?-n([1-9]|[1-9][0-9])(-g([0-9]|10)-t[0-8]-r[0-6]-d[0-9](-f[0-6]-w[0-1]-k[0-2])?)?$');

create or replace function public.set_avatar(p_avatar text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_old text;
  v_xp integer;
  v_level integer := 1;
  v_need integer;
begin
  if v_user is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if p_avatar is null or p_avatar !~ '^p([0-9]|1[0-9]|2[0-2])-c([0-9]|1[0-9])(-b([0-9]|1[0-3])-v[0-4]-s[0-2])?-n([1-9]|[1-9][0-9])(-g([0-9]|10)-t[0-8]-r[0-6]-d[0-9](-f[0-6]-w[0-1]-k[0-2])?)?$' then
    raise exception 'Invalid avatar' using errcode = '22023';
  end if;
  select avatar into v_old from public.profiles where id = v_user;
  if not found then
    raise exception 'Join the friends group before choosing an avatar' using errcode = '22023';
  end if;
  select xp into v_xp from public.player_xp where user_id = v_user;
  while v_level < 50 and coalesce(v_xp, 0) >= round(100 * power(v_level::numeric, 1.6)) loop
    v_level := v_level + 1;
  end loop;

  select max(r.lvl) into v_need
  from (values
    ('c',10,2), ('g',1,3), ('d',1,5), ('t',1,6), ('r',1,7), ('c',11,9),
    ('g',2,10), ('d',2,11), ('t',2,13), ('r',2,14), ('c',12,15), ('g',3,16),
    ('d',3,17), ('t',3,19), ('c',13,20), ('g',4,21), ('d',4,22), ('r',3,23),
    ('t',4,24), ('c',14,26), ('g',5,27), ('d',5,28), ('c',15,29), ('g',6,30),
    ('t',5,31), ('r',4,32), ('d',6,33), ('c',16,34), ('g',7,36), ('t',6,37),
    ('d',7,38), ('r',5,39), ('c',17,40), ('g',8,41), ('t',7,42), ('d',8,43),
    ('c',18,44), ('g',9,45), ('r',6,46), ('t',8,47), ('d',9,48), ('c',19,49),
    ('g',10,50),
    ('b',10,4), ('p',12,8), ('p',13,8), ('b',11,12), ('v',4,12), ('b',12,18),
    ('p',14,25), ('b',13,35),
    ('f',1,4), ('f',2,8), ('f',3,12), ('f',4,18), ('f',5,25), ('f',6,35),
    ('p',15,3), ('p',16,5), ('p',17,6), ('p',18,7), ('p',19,9), ('p',20,10), ('p',21,11), ('p',22,14)
  ) as r (slot, item, lvl)
  where coalesce(substring(p_avatar from '(?:^|-)' || r.slot || '([0-9]+)')::integer, 0) = r.item
    and coalesce(substring(v_old from '(?:^|-)' || r.slot || '([0-9]+)')::integer, 0) <> r.item;
  if v_need > v_level then
    raise exception 'That item unlocks at level %', v_need using errcode = '22023';
  end if;

  update public.profiles set avatar = p_avatar where id = v_user;
end;
$$;

notify pgrst, 'reload schema';
commit;
