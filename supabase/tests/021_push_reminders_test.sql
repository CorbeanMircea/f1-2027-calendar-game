-- Behaviour test for migration 021 (push reminders): registering a device, and "who is due a reminder right now".
-- Run it in the Supabase SQL Editor or with the local runner. It uses the real 2027 Bahrain (sprint weekend) and Saudi Arabia events,
-- moves their session times, adds devices and predictions, and ends with an ERROR ON PURPOSE that rolls back EVERYTHING it did.
-- The error message is the report.
--
-- Needs: three group members, the 2027 events and sessions, and migration 021.

do $$
declare
  r        text := '';
  ok       boolean;
  msg      text;
  n        integer;
  n2       integer;
  v_users  uuid[];
  v_m1     uuid;
  v_m2     uuid;
  v_m3     uuid;
  v_user   uuid;
  v_name   text;
  v_row    record;
  v_arr    text[];
  v_own    integer;
  v_t_sq   timestamptz;
  v_t_q    timestamptz;
  v_ua     text;
  v_sq     text := 'bahrain-2027-sprint_qualifying';
  v_q      text := 'bahrain-2027-qualifying';
  v_sp     text := 'bahrain-2027-sprint';
  v_rc     text := 'bahrain-2027-race';
  v_sa_q   text := 'saudi-arabia-2027-qualifying';
  v_sa_r   text := 'saudi-arabia-2027-race';
  v_ep1    text := 'https://push.test/t021-m1-phone';
  v_ep1b   text := 'https://push.test/t021-m1-laptop';
  v_ep2    text := 'https://push.test/t021-m2-phone';
  v_ep3    text := 'https://push.test/t021-m3-phone';
  v_new    text := 'https://push.test/t021-new-device';
begin
  -- ---------- setup (all rolled back at the end) ----------
  select array_agg(x.user_id order by x.joined_at) into v_users
  from (select gm.user_id, gm.joined_at from public.group_members gm order by gm.joined_at limit 3) x;
  if v_users is null or cardinality(v_users) < 3 then
    raise exception 'The test needs three group members';
  end if;
  v_m1 := v_users[1]; v_m2 := v_users[2]; v_m3 := v_users[3];

  select count(*) into n from public.sessions where id in (v_sq, v_q, v_sp, v_rc, v_sa_q, v_sa_r);
  if n <> 6 then raise exception 'The test needs the 2027 Bahrain (sprint weekend) and Saudi Arabia sessions (found % of 6)', n; end if;
  select e.name into v_name from public.events e where e.id = 'bahrain-2027';

  update public.sessions set start_utc = now() + interval '50 minutes' where id = v_sq;
  update public.sessions set start_utc = now() + interval '2 hours'    where id = v_q;
  update public.sessions set start_utc = now() + interval '1 day'      where id in (v_sp, v_rc, v_sa_r);
  update public.sessions set start_utc = now() + interval '4 hours'    where id = v_sa_q;
  select start_utc into v_t_sq from public.sessions where id = v_sq;
  select start_utc into v_t_q  from public.sessions where id = v_q;

  -- four devices: player 1 has two, players 2 and 3 one each
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values
    (v_ep1,  v_m1, repeat('p', 30), repeat('a', 12)),
    (v_ep1b, v_m1, repeat('q', 30), repeat('b', 12)),
    (v_ep2,  v_m2, repeat('p', 30), repeat('a', 12)),
    (v_ep3,  v_m3, repeat('p', 30), repeat('a', 12));

  -- ---------- registering a device ----------
  perform set_config('request.jwt.claims', json_build_object('sub', v_m1, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_m1::text, true);
  set local role authenticated;
  v_ua := repeat('x', 300);
  begin perform public.save_push_subscription(v_new, repeat('p', 30), repeat('a', 12), v_ua); ok := true; msg := 'saved';
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; end;
  reset role;
  select * into v_row from public.push_subscriptions where endpoint = v_new;
  r := r || case when ok and v_row.user_id = v_m1 and char_length(v_row.user_agent) = 200 and v_row.last_ok_at is null then 'ok    ' else 'FAIL  ' end
         || '021 a member saves a device; it belongs to him and a long user agent is cut to 200 characters (' || msg || E')\n';

  set local role authenticated;
  begin perform public.save_push_subscription('http://push.test/plain', repeat('p', 30), repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '22023'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 an endpoint that is not https is refused (' || msg || E')\n';
  begin perform public.save_push_subscription(null, repeat('p', 30), repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '22023'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a missing endpoint is refused (' || msg || E')\n';
  begin perform public.save_push_subscription('https://' || repeat('a', 1500), repeat('p', 30), repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '22023'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 an endpoint longer than 1500 characters is refused (' || msg || E')\n';
  begin perform public.save_push_subscription('https://push.test/x', 'short', repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '22023'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a key that is too short is refused (' || msg || E')\n';
  begin perform public.save_push_subscription('https://push.test/x', repeat('p', 201), repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '22023'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a key that is too long is refused (' || msg || E')\n';
  begin perform public.save_push_subscription('https://push.test/x', repeat('p', 30), 'abc'); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '22023'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 an auth secret that is too short is refused (' || msg || E')\n';
  reset role;

  -- the same device registered by another player moves to him and is treated as new (last_ok_at cleared)
  update public.push_subscriptions set last_ok_at = now() where endpoint = v_new;
  perform set_config('request.jwt.claims', json_build_object('sub', v_m2, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_m2::text, true);
  set local role authenticated;
  begin perform public.save_push_subscription(v_new, repeat('r', 30), repeat('c', 12), 'new phone'); ok := true; msg := 'saved';
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; end;
  reset role;
  select * into v_row from public.push_subscriptions where endpoint = v_new;
  r := r || case when ok and v_row.user_id = v_m2 and v_row.last_ok_at is null and v_row.p256dh = repeat('r', 30) and v_row.user_agent = 'new phone'
                 then 'ok    ' else 'FAIL  ' end || '021 a device registered again by another player moves to him and starts fresh (' || msg || E')\n';

  -- not signed in, and signed in but not in the group
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role authenticated;
  begin perform public.save_push_subscription('https://push.test/x', repeat('p', 30), repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '28000'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 saving a device when not signed in is refused (' || msg || E')\n';
  begin perform public.remove_push_subscription(v_new); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '28000'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 removing a device when not signed in is refused (' || msg || E')\n';
  reset role;

  v_user := gen_random_uuid();
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_user::text, true);
  set local role authenticated;
  begin perform public.save_push_subscription('https://push.test/x', repeat('p', 30), repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '22023' and sqlerrm like 'Join the friends group%'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 someone who has not joined the group cannot turn reminders on (' || msg || E')\n';
  reset role;

  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  begin perform public.save_push_subscription('https://push.test/x', repeat('p', 30), repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 an anonymous visitor cannot call save_push_subscription (' || msg || E')\n';
  reset role;

  -- removing: only your own device
  perform set_config('request.jwt.claims', json_build_object('sub', v_m1, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_m1::text, true);
  set local role authenticated;
  begin perform public.remove_push_subscription(v_ep2); ok := true; msg := 'no error';
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; end;
  reset role;
  r := r || case when ok and exists (select 1 from public.push_subscriptions where endpoint = v_ep2 and user_id = v_m2) then 'ok    ' else 'FAIL  ' end
         || '021 removing somebody else''s device does nothing (' || msg || E')\n';

  perform set_config('request.jwt.claims', json_build_object('sub', v_m2, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_m2::text, true);
  set local role authenticated;
  begin perform public.remove_push_subscription(v_new); ok := true; msg := 'removed';
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; end;
  reset role;
  r := r || case when ok and not exists (select 1 from public.push_subscriptions where endpoint = v_new) then 'ok    ' else 'FAIL  ' end
         || '021 a player can remove his own device (' || msg || E')\n';

  -- ---------- what players can and cannot see or write ----------
  select count(*) into v_own from public.push_subscriptions where user_id = v_m1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_m1, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_m1::text, true);
  set local role authenticated;
  select count(*) into n  from public.push_subscriptions where user_id <> v_m1;
  select count(*) into n2 from public.push_subscriptions;
  r := r || case when n = 0 and n2 = v_own and v_own = 2 then 'ok    ' else 'FAIL  ' end
         || '021 a player sees only his own devices (others ' || n || ', own ' || n2 || E')\n';

  begin insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://push.test/t021-direct', v_m1, repeat('p', 30), repeat('a', 12)); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a player cannot insert a device directly (' || msg || E')\n';
  begin update public.push_subscriptions set auth = 'tampered' where endpoint = v_ep1; ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a player cannot change a device directly (' || msg || E')\n';
  begin delete from public.push_subscriptions where endpoint = v_ep1; ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a player cannot delete a device directly (' || msg || E')\n';
  begin perform count(*) from public.push_log; ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a player cannot read the reminder log (' || msg || E')\n';
  begin insert into public.push_log (endpoint, session_id, kind) values (v_ep1, v_sq, 'h1'); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a player cannot write the reminder log (' || msg || E')\n';
  begin perform * from public.due_push_reminders(); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 a player cannot ask who is due a reminder (' || msg || E')\n';
  reset role;

  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  begin perform count(*) from public.push_subscriptions; ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 an anonymous visitor cannot read devices (' || msg || E')\n';
  begin perform * from public.due_push_reminders(); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 an anonymous visitor cannot ask who is due a reminder (' || msg || E')\n';
  reset role;

  r := r || case when has_function_privilege('authenticated', 'public.save_push_subscription(text,text,text,text)', 'execute')
                  and has_function_privilege('authenticated', 'public.remove_push_subscription(text)', 'execute')
                  and not has_function_privilege('anon', 'public.save_push_subscription(text,text,text,text)', 'execute')
                  and not has_function_privilege('anon', 'public.remove_push_subscription(text)', 'execute')
                 then 'ok    ' else 'FAIL  ' end || E'021 players may call save and remove, anonymous visitors may not\n';
  select not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                     where p.oid = 'public.due_push_reminders(timestamptz)'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE')
    into ok;
  r := r || case when ok and not has_function_privilege('authenticated', 'public.due_push_reminders(timestamptz)', 'execute')
                  and not has_function_privilege('anon', 'public.due_push_reminders(timestamptz)', 'execute')
                  and has_function_privilege('service_role', 'public.due_push_reminders(timestamptz)', 'execute')
                 then 'ok    ' else 'FAIL  ' end || E'021 only the service role may call due_push_reminders (nobody through PUBLIC)\n';

  -- ---------- who is due a reminder ----------
  -- Bahrain: Sprint Qualifying in 50 minutes (h1), Qualifying in 2 hours (h3); Saudi Arabia: Qualifying in 4 hours (not yet).
  set local role service_role;
  begin
    select count(*) into n from public.due_push_reminders() d where d.endpoint like 'https://push.test/t021-%' and d.lock_id in (v_sq, v_q);
    ok := true; msg := n::text;
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; n := -1; end;
  reset role;
  r := r || case when ok and n = 8 then 'ok    ' else 'FAIL  ' end
         || '021 the reminder job (service role) gets one row per device and deadline: 4 devices x 2 deadlines (' || msg || E')\n';

  select count(*) into n from (
    select d.endpoint from public.due_push_reminders() d
    where d.endpoint like 'https://push.test/t021-%' and d.lock_id in (v_sq, v_q) group by d.endpoint having count(*) = 2) x;
  r := r || case when n = 4 then 'ok    ' else 'FAIL  ' end || '021 every device is listed for both deadlines, and a player with two devices gets a row for each (' || n || E' devices)\n';

  select * into v_row from public.due_push_reminders() d where d.endpoint = v_ep1 and d.lock_id = v_sq;
  r := r || case when v_row.kind = 'h1' and v_row.missing = array['sprint_qualifying', 'sprint'] and v_row.lock_at = v_t_sq
                      and v_row.event_name = v_name and v_row.user_id = v_m1 and v_row.p256dh = repeat('p', 30) and v_row.auth = repeat('a', 12)
                 then 'ok    ' else 'FAIL  ' end
         || E'021 a Sprint Qualifying deadline under an hour away is kind h1 and covers Sprint Qualifying and the Sprint, with the device keys\n';
  select * into v_row from public.due_push_reminders() d where d.endpoint = v_ep1 and d.lock_id = v_q;
  r := r || case when v_row.kind = 'h3' and v_row.missing = array['qualifying', 'race'] and v_row.lock_at = v_t_q and v_row.event_name = v_name
                 then 'ok    ' else 'FAIL  ' end
         || E'021 a Qualifying deadline between one and three hours away is kind h3 and covers Qualifying and the Race\n';

  select count(*) into n from public.due_push_reminders() d where d.lock_id = v_sa_q;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '021 a deadline more than three hours away is not due yet (' || n || E' rows)\n';

  -- predictions remove what is missing, per session
  insert into public.predictions (user_id, session_id, picks) values (v_m1, v_rc, '{}'::jsonb);
  select d.missing into v_arr from public.due_push_reminders() d where d.endpoint = v_ep1 and d.lock_id = v_q;
  r := r || case when v_arr = array['qualifying'] then 'ok    ' else 'FAIL  ' end || E'021 after predicting the Race only Qualifying is still missing\n';

  insert into public.predictions (user_id, session_id, picks) values (v_m1, v_q, '{}'::jsonb);
  select count(*) into n  from public.due_push_reminders() d where d.endpoint in (v_ep1, v_ep1b) and d.lock_id = v_q;
  select count(*) into n2 from public.due_push_reminders() d where d.endpoint in (v_ep1, v_ep1b) and d.lock_id = v_sq;
  r := r || case when n = 0 and n2 = 2 then 'ok    ' else 'FAIL  ' end
         || '021 when both Qualifying and Race are predicted that deadline is complete for both devices, the Sprint one is not (' || n || '/' || n2 || E')\n';

  insert into public.predictions (user_id, session_id, picks) values (v_m2, v_sp, '{}'::jsonb);
  select d.missing into v_arr from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sq;
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_q and d.missing = array['qualifying', 'race'];
  r := r || case when v_arr = array['sprint_qualifying'] and n = 1 then 'ok    ' else 'FAIL  ' end
         || E'021 after predicting the Sprint only Sprint Qualifying is missing, and the other deadline is unaffected\n';

  insert into public.predictions (user_id, session_id, picks) values (v_m1, v_sq, '{}'::jsonb), (v_m1, v_sp, '{}'::jsonb);
  select count(*) into n from public.due_push_reminders() d where d.endpoint in (v_ep1, v_ep1b) and d.lock_id in (v_sq, v_q);
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '021 a player who predicted everything gets no reminder on any device (' || n || E' rows)\n';

  insert into public.predictions (user_id, session_id, picks) values (v_m3, v_sa_r, '{}'::jsonb);
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep3 and d.lock_id in (v_sq, v_q);
  r := r || case when n = 2 then 'ok    ' else 'FAIL  ' end || '021 a prediction for a different weekend does not count (' || n || E' rows)\n';

  -- the log prevents repeats, per device, deadline and kind
  insert into public.push_log (endpoint, session_id, kind) values (v_ep3, v_sq, 'h1'), (v_ep2, v_q, 'h1');
  select count(*) into n  from public.due_push_reminders() d where d.endpoint = v_ep3 and d.lock_id = v_sq;
  select count(*) into n2 from public.due_push_reminders() d where d.endpoint = v_ep3 and d.lock_id = v_q;
  r := r || case when n = 0 and n2 = 1 then 'ok    ' else 'FAIL  ' end
         || '021 a reminder already sent to a device is not sent again, but its other deadline still is (' || n || '/' || n2 || E')\n';
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_q and d.kind = 'h3';
  r := r || case when n = 1 then 'ok    ' else 'FAIL  ' end || E'021 a log entry for the other kind (h1) does not suppress the h3 reminder\n';
  begin insert into public.push_log (endpoint, session_id, kind) values (v_ep1, v_q, 'h2'); ok := false; msg := 'no error';
  exception when check_violation then ok := true; msg := 'check violation'; when others then ok := false; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '021 the log only accepts the kinds h3 and h1 (' || msg || E')\n';

  -- time passes: 70 minutes later Sprint Qualifying (in 50) has started and Qualifying (in 120) is under an hour away
  select count(*) into n from public.due_push_reminders(now() + interval '70 minutes') d where d.lock_id = v_sq;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '021 once a deadline has started it is never due (' || n || E' rows)\n';
  select d.kind into msg from public.due_push_reminders(now() + interval '70 minutes') d where d.endpoint = v_ep3 and d.lock_id = v_q;
  r := r || case when msg = 'h1' then 'ok    ' else 'FAIL  ' end || '021 the same deadline changes from h3 to h1 as it gets closer (' || coalesce(msg, 'none') || E')\n';
  select count(*) into n from public.due_push_reminders(now() + interval '70 minutes') d where d.endpoint = v_ep2 and d.lock_id = v_q;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '021 the h1 reminder already sent to a device is not sent again (' || n || E' rows)\n';
  select count(*) into n from public.due_push_reminders(now() + interval '2 hours') d where d.endpoint = v_ep3 and d.lock_id = v_q;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '021 a deadline exactly at that moment is not due (' || n || E' rows)\n';
  select count(*) into n from public.due_push_reminders(now() + interval '2 hours' - interval '1 second') d where d.endpoint = v_ep3 and d.lock_id = v_q;
  r := r || case when n = 1 then 'ok    ' else 'FAIL  ' end || '021 one second before the deadline it is due (' || n || E' rows)\n';

  -- the edges of the windows, on Saudi Arabia, for player 2's device
  update public.sessions set start_utc = now() + interval '3 hours' where id = v_sa_q;
  select * into v_row from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when v_row.kind = 'h3' and v_row.missing = array['qualifying', 'race'] and v_row.event_name = (select e.name from public.events e where e.id = 'saudi-arabia-2027')
                 then 'ok    ' else 'FAIL  ' end || E'021 exactly 3 hours away is due as h3, and a normal weekend covers Qualifying and the Race\n';
  update public.sessions set start_utc = now() + interval '3 hours 1 second' where id = v_sa_q;
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || E'021 3 hours and 1 second away is not due yet\n';
  update public.sessions set start_utc = now() + interval '1 hour' where id = v_sa_q;
  select d.kind into msg from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when msg = 'h1' then 'ok    ' else 'FAIL  ' end || '021 exactly 1 hour away is h1 (' || coalesce(msg, 'none') || E')\n';
  update public.sessions set start_utc = now() + interval '1 hour 1 second' where id = v_sa_q;
  select d.kind into msg from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when msg = 'h3' then 'ok    ' else 'FAIL  ' end || '021 1 hour and 1 second away is still h3 (' || coalesce(msg, 'none') || E')\n';
  update public.sessions set start_utc = now() where id = v_sa_q;
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || E'021 a deadline that is starting right now is not due\n';
  update public.sessions set start_utc = now() - interval '1 second' where id = v_sa_q;
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || E'021 a deadline that has passed is not due\n';
  update public.sessions set start_utc = null where id = v_sa_q;
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || E'021 an unconfirmed (unknown) time is never due\n';

  update public.sessions set start_utc = now() + interval '2 hours' where id = v_sa_q;
  update public.events set status = 'cancelled' where id = 'saudi-arabia-2027';
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || E'021 a cancelled event never sends reminders\n';
  update public.events set status = 'scheduled' where id = 'saudi-arabia-2027';
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.lock_id = v_sa_q;
  r := r || case when n = 1 then 'ok    ' else 'FAIL  ' end || E'021 and it is due again when the event is scheduled again\n';

  update public.sessions set start_utc = now() + interval '10 days' where id = v_sa_q;
  update public.sessions set start_utc = now() + interval '2 hours' where id = v_sa_r;
  select count(*) into n from public.due_push_reminders() d where d.endpoint = v_ep2 and d.event_name = (select e.name from public.events e where e.id = 'saudi-arabia-2027');
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || E'021 a Race starting soon is not a deadline by itself: only Qualifying and Sprint Qualifying are\n';

  raise exception E'021 PUSH REMINDERS DATABASE TEST REPORT (this error is expected; everything was rolled back)\nRESULT: %\n%',
    case when r like '%FAIL%' then 'FAILURES' else 'ALL OK' end, r;
end;
$$;