-- Undo 046. Avatars that use new items go back to the default helmet.
begin;
alter table public.profiles drop constraint if exists profiles_avatar_format;
update public.profiles set avatar = null where avatar ~ '-c1[0-9]-|-g[0-9]+-t';
alter table public.profiles add constraint profiles_avatar_format
  check (avatar is null or avatar ~ '^p([0-9]|1[01])-c[0-9](-b[0-9]-v[0-3]-s[0-2])?-n([1-9]|[1-9][0-9])$');
create or replace function public.set_avatar(p_avatar text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if p_avatar is null or p_avatar !~ '^p([0-9]|1[01])-c[0-9](-b[0-9]-v[0-3]-s[0-2])?-n([1-9]|[1-9][0-9])$' then
    raise exception 'Invalid avatar' using errcode = '22023';
  end if;
  update public.profiles set avatar = p_avatar where id = v_user;
  if not found then
    raise exception 'Join the friends group before choosing an avatar' using errcode = '22023';
  end if;
end;
$$;
notify pgrst, 'reload schema';
commit;
