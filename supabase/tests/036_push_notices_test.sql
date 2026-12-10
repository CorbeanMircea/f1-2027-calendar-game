-- Behaviour test for migration 036 (push delivery of change notices) and the read state of notices (035).
-- Run it in the Supabase SQL Editor or with the local runner. It adds devices and notifications, tries the rules, and ends with
-- an ERROR ON PURPOSE that rolls back EVERYTHING it did. The error message is the report.
--
-- Needs: three group members and migrations 021, 031, 035 and 036.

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
  v_ep1    text := 'https://push.test/t036-m1-phone';
  v_ep1b   text := 'https://push.test/t036-m1-laptop';
  v_ep2    text := 'https://push.test/t036-m2-phone';
  v_pay    jsonb;
  v_n1     uuid;
  v_n2     uuid;
  v_n3     uuid;
  v_n4     uuid;
  v_n5     uuid;
  v_n6     uuid;
  v_n7     uuid;
  v_n8     uuid;
  v_arr    uuid[];
  v_row    record;
begin
  -- ---------- setup (all rolled back at the end) ----------
  select array_agg(x.user_id order by x.joined_at) into v_users
  from (select gm.user_id, gm.joined_at from public.group_members gm order by gm.joined_at limit 3) x;
  if v_users is null or cardinality(v_users) < 3 then
    raise exception 'The test needs three group members';
  end if;
  v_m1 := v_users[1]; v_m2 := v_users[2]; v_m3 := v_users[3];

  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values
    (v_ep1,  v_m1, repeat('p', 30), repeat('a', 12)),
    (v_ep1b, v_m1, repeat('q', 30), repeat('b', 12)),
    (v_ep2,  v_m2, repeat('p', 30), repeat('a', 12));   -- player 3 has no device

  v_pay := jsonb_build_object('grand_prix', 'T036 Grand Prix', 'out', jsonb_build_object('code', 'STR'), 'in', jsonb_build_object('code', 'ZZR'));

  insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at)
    values (v_m1, 'substitution', gen_random_uuid(), v_pay, now() - interval '10 minutes', null) returning id into v_n1;
  insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at)
    values (v_m1, 'grid_penalty', gen_random_uuid(), v_pay, now() - interval '2 hours', null) returning id into v_n2;
  insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at)
    values (v_m1, 'prediction_corrected', gen_random_uuid(), v_pay, now() - interval '4 hours', null) returning id into v_n3;   -- too old
  insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at)
    values (v_m2, 'substitution', gen_random_uuid(), v_pay, now() - interval '5 minutes', now()) returning id into v_n4;        -- already read
  insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at)
    values (v_m2, 'grid_penalty_revoked', gen_random_uuid(), v_pay, now() - interval '1 minute', null) returning id into v_n5;
  insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at)
    values (v_m3, 'substitution', gen_random_uuid(), v_pay, now() - interval '5 minutes', null) returning id into v_n6;        -- no device
  insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at)
    values (v_m2, 'grid_penalty_updated', gen_random_uuid(), v_pay, now() - interval '3 hours', null) returning id into v_n7;   -- exactly 3 hours old
  insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at)
    values (v_m2, 'substitution_reverted', gen_random_uuid(), v_pay, now() - interval '3 hours' + interval '1 second', null) returning id into v_n8;

  -- ---------- which notices are due ----------
  select count(*) into n from public.due_push_notices() d where d.endpoint like 'https://push.test/t036-%';
  r := r || case when n = 6 then 'ok    ' else 'FAIL  ' end
         || '036 by default 6 rows are due: player 1 has 2 notices on 2 devices, player 2 has 2 notices on 1 device (' || n || E' rows)\n';

  select count(*) into n from public.due_push_notices() d where d.notification_id in (v_n3, v_n4, v_n6, v_n7);
  select count(*) into n2 from public.due_push_notices() d where d.notification_id in (v_n1, v_n2, v_n5, v_n8);
  r := r || case when n = 0 and n2 = 6 then 'ok    ' else 'FAIL  ' end
         || '036 a notice that is too old, already read, for a player without a device, or exactly 3 hours old is not due; one second younger is (' || n || '/' || n2 || E')\n';

  select array_agg(x.notification_id order by x.ord) into v_arr
  from public.due_push_notices() with ordinality as x(notification_id, endpoint, p256dh, auth, user_id, kind, payload, created_at, ord)
  where x.endpoint = v_ep1;
  r := r || case when v_arr = array[v_n2, v_n1] then 'ok    ' else 'FAIL  ' end || E'036 the oldest notice comes first\n';

  select * into v_row from public.due_push_notices() d where d.endpoint = v_ep1 and d.notification_id = v_n1;
  r := r || case when v_row.user_id = v_m1 and v_row.kind = 'substitution' and v_row.payload = v_pay and v_row.p256dh = repeat('p', 30)
                      and v_row.auth = repeat('a', 12) and v_row.created_at = (select pn.created_at from public.player_notifications pn where pn.id = v_n1)
                 then 'ok    ' else 'FAIL  ' end || E'036 a row carries the device keys, the kind, the payload and the creation time\n';

  select count(*) into n from public.due_push_notices() d
  where d.endpoint like 'https://push.test/t036-%'
    and not exists (select 1 from public.push_subscriptions s where s.endpoint = d.endpoint and s.user_id = d.user_id);
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '036 a notice only goes to devices of the player it belongs to (' || n || E' wrong rows)\n';

  select count(*) into n from public.due_push_notices(now(), interval '30 minutes') d where d.endpoint like 'https://push.test/t036-%';
  r := r || case when n = 3 then 'ok    ' else 'FAIL  ' end || '036 with a 30 minute window only the 10 and 1 minute old notices are due (' || n || E' rows)\n';
  select count(*) into n from public.due_push_notices(now(), interval '1 day') d where d.endpoint like 'https://push.test/t036-%';
  r := r || case when n = 9 then 'ok    ' else 'FAIL  ' end || '036 with a one day window the older unread notices are due too (' || n || E' rows)\n';
  select count(*) into n from public.due_push_notices(now() + interval '4 hours') d where d.endpoint like 'https://push.test/t036-%';
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '036 seen from 4 hours later every one of them is too old (' || n || E' rows)\n';

  -- ---------- reading a notice takes it off the list ----------
  perform set_config('request.jwt.claims', json_build_object('sub', v_m1, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_m1::text, true);
  set local role authenticated;
  begin n := public.mark_notifications_read(array[v_n1]); ok := true; msg := n::text;
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; n := -1; end;
  reset role;
  r := r || case when ok and n = 1 then 'ok    ' else 'FAIL  ' end || '035 a player marks his own notice as read: 1 row changed (' || msg || E')\n';
  select count(*) into n from public.due_push_notices() d where d.notification_id = v_n1;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '036 a notice that was read in the app is no longer pushed (' || n || E' rows)\n';

  perform set_config('request.jwt.claims', json_build_object('sub', v_m2, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_m2::text, true);
  set local role authenticated;
  begin n := public.mark_notifications_read(array[v_n2]); ok := true; msg := n::text;
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; n := -1; end;
  reset role;
  r := r || case when ok and n = 0 and exists (select 1 from public.player_notifications where id = v_n2 and read_at is null) then 'ok    ' else 'FAIL  ' end
         || '035 a player cannot mark somebody else''s notice as read (' || msg || E')\n';

  set local role authenticated;
  begin n := public.mark_notifications_read(); ok := true; msg := n::text;
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; n := -1; end;
  reset role;
  r := r || case when ok and n = 3 then 'ok    ' else 'FAIL  ' end || '035 marking all marks only the player''s own unread notices: 3 of player 2''s (' || msg || E')\n';
  select count(*) into n from public.due_push_notices(now(), interval '1 day') d where d.endpoint = v_ep2;
  r := r || case when n = 0 then 'ok    ' else 'FAIL  ' end || '036 once everything is read nothing is due for that device, whatever the window (' || n || E' rows)\n';

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role authenticated;
  begin n := public.mark_notifications_read(); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '28000'; msg := sqlstate; end;
  reset role;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '035 marking as read when not signed in is refused (' || msg || E')\n';

  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
  begin n := public.mark_notifications_read(); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  reset role;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '035 an anonymous visitor cannot mark notices as read (' || msg || E')\n';

  -- ---------- the delivery log ----------
  insert into public.push_notice_log (endpoint, notification_id) values (v_ep1, v_n2);
  select count(*) into n  from public.due_push_notices() d where d.notification_id = v_n2 and d.endpoint = v_ep1;
  select count(*) into n2 from public.due_push_notices() d where d.notification_id = v_n2 and d.endpoint = v_ep1b;
  r := r || case when n = 0 and n2 = 1 then 'ok    ' else 'FAIL  ' end
         || '036 once pushed to a device a notice is not pushed there again, but its other device still gets it (' || n || '/' || n2 || E')\n';
  begin insert into public.push_notice_log (endpoint, notification_id) values (v_ep1, v_n2); ok := false; msg := 'no error';
  exception when unique_violation then ok := true; msg := 'unique violation'; when others then ok := false; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '036 a notice cannot be logged twice for the same device (' || msg || E')\n';
  begin delete from public.player_notifications where id = v_n2; ok := true; msg := 'deleted';
  exception when others then ok := false; msg := sqlstate || ' ' || sqlerrm; end;
  r := r || case when ok and not exists (select 1 from public.push_notice_log where notification_id = v_n2) then 'ok    ' else 'FAIL  ' end
         || '036 deleting a notification removes its delivery log rows (' || msg || E')\n';

  -- ---------- permissions ----------
  perform set_config('request.jwt.claims', json_build_object('sub', v_m1, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_m1::text, true);
  set local role authenticated;
  begin perform * from public.due_push_notices(); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '036 a player cannot ask for due notices (' || msg || E')\n';
  begin perform count(*) from public.push_notice_log; ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '036 a player cannot read the notice delivery log (' || msg || E')\n';
  reset role;

  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  begin perform * from public.due_push_notices(); ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '036 an anonymous visitor cannot ask for due notices (' || msg || E')\n';
  begin perform count(*) from public.push_notice_log; ok := false; msg := 'no error';
  exception when others then ok := sqlstate = '42501'; msg := sqlstate; end;
  r := r || case when ok then 'ok    ' else 'FAIL  ' end || '036 an anonymous visitor cannot read the notice delivery log (' || msg || E')\n';
  reset role;

  select not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                     where p.oid = 'public.due_push_notices(timestamptz, interval)'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE')
    into ok;
  r := r || case when ok and not has_function_privilege('authenticated', 'public.due_push_notices(timestamptz, interval)', 'execute')
                  and not has_function_privilege('anon', 'public.due_push_notices(timestamptz, interval)', 'execute')
                  and has_function_privilege('service_role', 'public.due_push_notices(timestamptz, interval)', 'execute')
                 then 'ok    ' else 'FAIL  ' end || E'036 only the service role may call due_push_notices (nobody through PUBLIC)\n';

  raise exception E'036 PUSH NOTICES DATABASE TEST REPORT (this error is expected; everything was rolled back)\nRESULT: %\n%',
    case when r like '%FAIL%' then 'FAILURES' else 'ALL OK' end, r;
end;
$$;