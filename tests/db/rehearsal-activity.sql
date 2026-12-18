-- LOCAL ONLY. Adds rows to tables the browser and API tests leave empty, so the reset rehearsal meets every kind of data.
do $$
declare
  v_user   uuid;
  v_notice uuid;
  v_sess   text := 'australia-2026-race';
  v_team   text;
begin
  select user_id into v_user from public.group_members order by joined_at limit 1;
  if v_user is null then raise exception 'No group member found: run npm run db:fresh first'; end if;
  if not exists (select 1 from public.sessions where id = v_sess) then raise exception 'Session % not found', v_sess; end if;
  select team_name into v_team from public.drivers where id = '2026-ver';

  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
    values ('https://push.rehearsal/ep1', v_user, repeat('p', 30), repeat('a', 12)) on conflict do nothing;
  insert into public.push_log (endpoint, session_id, kind)
    values ('https://push.rehearsal/ep1', v_sess, 'h1') on conflict do nothing;
  select id into v_notice from public.player_notifications where user_id = v_user limit 1;
  if v_notice is null then
    insert into public.player_notifications (user_id, kind, source_id, payload)
      values (v_user, 'substitution', gen_random_uuid(), '{}'::jsonb) returning id into v_notice;
  end if;
  insert into public.push_notice_log (endpoint, notification_id)
    values ('https://push.rehearsal/ep1', v_notice) on conflict do nothing;
  insert into public.import_log (season, event_id, session_type, action, detail)
    values (2026, 'australia-2026', 'race', 'unchanged', 'Rehearsal row');
  insert into public.season_predictions (user_id, season, drivers_pick, constructors_pick, half_value)
    values (v_user, 2026, '2026-ver', v_team, false) on conflict do nothing;
end
$$;