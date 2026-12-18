-- LIGHTS OUT: reset from the 2026 rehearsal to the official 2027 season.
-- ONE atomic DO block: any error, and the default DRY RUN, undo everything.
--   DRY RUN (default): v_commit is false. It does all the work, checks everything, then stops with an ERROR whose message is the
--                      report. Nothing is kept.
--   REAL RUN: change the two lines marked "REAL RUN" below (v_commit to true, v_confirm to the phrase), then run it.
-- KEPT:    schema, functions, triggers, policies, grants, cron jobs, Vault, Auth settings, and the 2027 calendar (events + sessions).
-- EMPTIED: all game data, notices and logs, the change history, the non-2027 calendar and drivers, the group, profiles, push devices,
--          and every account (auth.users and everything that hangs on it).
-- No TRUNCATE, no CASCADE, no DROP. Only the four append-only triggers are switched off, only while their tables are emptied.
do $reset$
declare
  v_commit        boolean := false;      -- REAL RUN: true
  v_confirm       text    := '';         -- REAL RUN: 'RESET LIGHTS OUT 2027'
  v_events_2027   integer := 24;
  v_sessions_2027 integer := 68;
  v_tables text[] := array[
    'public.prediction_corrections', 'public.driver_substitution_sessions', 'public.grid_penalties', 'public.driver_substitutions',
    'public.push_notice_log', 'public.player_notifications', 'public.push_log', 'public.import_log',
    'public.season_scores', 'public.season_results', 'public.season_prediction_log', 'public.season_predictions',
    'public.scores', 'public.results', 'public.predictions',
    'public.push_subscriptions', 'public.group_members', 'public.groups', 'public.profiles',
    'auth.refresh_tokens', 'auth.mfa_amr_claims', 'auth.sessions', 'auth.identities', 'auth.one_time_tokens',
    'auth.mfa_factors', 'auth.flow_state', 'auth.audit_log_entries', 'auth.users'];
  v_triggers text[] := array['prediction_corrections_append_only', 'driver_substitution_sessions_append_only',
                             'grid_penalties_append_only', 'driver_substitutions_append_only'];
  v_t      text;
  v_n      bigint;
  v_ev     integer;
  v_se     integer;
  v_bad    text;
  v_left   text := '';
  v_before jsonb := '{}'::jsonb;
  v_report text := '';
  v_ev_all integer;
  v_se_all integer;
  v_dr_all integer;
begin
  if v_commit and v_confirm <> 'RESET LIGHTS OUT 2027' then
    raise exception 'Real run refused: v_confirm must be exactly RESET LIGHTS OUT 2027';
  end if;

  -- ---------- guards: stop before touching anything if the database is not what we expect ----------
  select count(*) into v_ev from public.events where season = 2027;
  select count(*) into v_se from public.sessions s join public.events e on e.id = s.event_id where e.season = 2027;
  if v_ev <> v_events_2027 or v_se <> v_sessions_2027 then
    raise exception 'Guard: the 2027 calendar has % events and % sessions, expected % and %', v_ev, v_se, v_events_2027, v_sessions_2027;
  end if;

  select string_agg(distinct season::text, ', ' order by season::text) into v_bad from public.events where season not in (2026, 2027, 9999);
  if v_bad is not null then raise exception 'Guard: events exist for unexpected seasons: %', v_bad; end if;
  select string_agg(distinct season::text, ', ' order by season::text) into v_bad from public.drivers where season not in (2026, 2027, 9999);
  if v_bad is not null then raise exception 'Guard: drivers exist for unexpected seasons: %', v_bad; end if;

  if exists (select 1 from public.predictions x join public.sessions s on s.id = x.session_id join public.events e on e.id = s.event_id where e.season = 2027)
     or exists (select 1 from public.results x join public.sessions s on s.id = x.session_id join public.events e on e.id = s.event_id where e.season = 2027)
     or exists (select 1 from public.scores x join public.sessions s on s.id = x.session_id join public.events e on e.id = s.event_id where e.season = 2027)
     or exists (select 1 from public.season_predictions where season = 2027)
     or exists (select 1 from public.season_results where season = 2027)
     or exists (select 1 from public.season_scores where season = 2027)
  then
    raise exception 'Guard: game data already exists for 2027; this reset would delete it. Review first.';
  end if;

  if exists (select 1 from public.driver_substitutions x join public.events e on e.id = x.event_id where e.season = 2027)
     or exists (select 1 from public.driver_substitution_sessions x join public.sessions s on s.id = x.session_id join public.events e on e.id = s.event_id where e.season = 2027)
     or exists (select 1 from public.grid_penalties x join public.sessions s on s.id = x.session_id join public.events e on e.id = s.event_id where e.season = 2027)
     or exists (select 1 from public.prediction_corrections x join public.sessions s on s.id = x.session_id join public.events e on e.id = s.event_id where e.season = 2027)
  then
    raise exception 'Guard: change history points at a 2027 event or session. Review first.';
  end if;

  -- ---------- counts before ----------
  foreach v_t in array v_tables loop
    execute format('select count(*) from %s', v_t) into v_n;
    v_before := v_before || jsonb_build_object(v_t, v_n);
  end loop;
  select count(*) into v_ev_all from public.events;
  select count(*) into v_se_all from public.sessions;
  select count(*) into v_dr_all from public.drivers;

  -- ---------- the change history: append-only, so its triggers are off only for these four deletes ----------
  alter table public.prediction_corrections        disable trigger prediction_corrections_append_only;
  alter table public.driver_substitution_sessions  disable trigger driver_substitution_sessions_append_only;
  alter table public.grid_penalties                disable trigger grid_penalties_append_only;
  alter table public.driver_substitutions          disable trigger driver_substitutions_append_only;
  delete from public.prediction_corrections;
  delete from public.driver_substitution_sessions;
  delete from public.grid_penalties;
  delete from public.driver_substitutions;
  alter table public.prediction_corrections        enable trigger prediction_corrections_append_only;
  alter table public.driver_substitution_sessions  enable trigger driver_substitution_sessions_append_only;
  alter table public.grid_penalties                enable trigger grid_penalties_append_only;
  alter table public.driver_substitutions          enable trigger driver_substitutions_append_only;

  -- ---------- notices and logs, season data, weekend data ----------
  delete from public.push_notice_log;
  delete from public.player_notifications;
  delete from public.push_log;
  delete from public.import_log;
  delete from public.season_scores;
  delete from public.season_results;
  delete from public.season_prediction_log;
  delete from public.season_predictions;
  delete from public.scores;
  delete from public.results;
  delete from public.predictions;

  -- ---------- the rehearsal calendar and drivers (the 2027 calendar stays) ----------
  delete from public.events where season <> 2027;       -- their sessions go with them
  delete from public.drivers where season <> 2027;

  -- ---------- people ----------
  delete from public.push_subscriptions;
  delete from public.group_members;
  delete from public.groups;
  delete from public.profiles;
  delete from auth.refresh_tokens;
  delete from auth.mfa_amr_claims;
  delete from auth.sessions;
  delete from auth.identities;
  delete from auth.one_time_tokens;
  delete from auth.flow_state;
  delete from auth.audit_log_entries;
  delete from auth.users;

  -- ---------- checks after (inside the same transaction) ----------
  foreach v_t in array v_tables loop
    execute format('select count(*) from %s', v_t) into v_n;
    if v_n <> 0 then v_left := v_left || v_t || ' (' || v_n || ') '; end if;
  end loop;
  select count(*) into v_n from public.events  where season <> 2027;
  if v_n <> 0 then v_left := v_left || 'events outside 2027 (' || v_n || ') '; end if;
  select count(*) into v_n from public.drivers where season <> 2027;
  if v_n <> 0 then v_left := v_left || 'drivers outside 2027 (' || v_n || ') '; end if;
  select count(*) into v_n from public.sessions s join public.events e on e.id = s.event_id where e.season <> 2027;
  if v_n <> 0 then v_left := v_left || 'sessions outside 2027 (' || v_n || ') '; end if;
  if v_left <> '' then raise exception 'Check failed (nothing was kept). Not empty: %', v_left; end if;

  select count(*) into v_ev from public.events where season = 2027;
  select count(*) into v_se from public.sessions s join public.events e on e.id = s.event_id where e.season = 2027;
  if v_ev <> v_events_2027 or v_se <> v_sessions_2027 then
    raise exception 'Check failed: the 2027 calendar is now % events and % sessions, expected % and %', v_ev, v_se, v_events_2027, v_sessions_2027;
  end if;
  select count(*) into v_n from pg_trigger where tgname = any (v_triggers) and tgenabled = 'O';
  if v_n <> 4 then raise exception 'Check failed: only % of the 4 append-only triggers are enabled', v_n; end if;

  -- ---------- report ----------
  foreach v_t in array v_tables loop
    v_report := v_report || rpad(v_t, 36) || lpad(coalesce(v_before ->> v_t, '0'), 8) || '  ->  0' || E'\n';
  end loop;
  v_report := 'KEPT: 2027 calendar ' || v_ev || ' events and ' || v_se || ' sessions; the 4 append-only triggers are enabled.' || E'\n'
           || 'events (all seasons)      ' || v_ev_all || '  ->  ' || v_ev || E'\n'
           || 'sessions (all seasons)    ' || v_se_all || '  ->  ' || v_se || E'\n'
           || 'drivers (all seasons)     ' || v_dr_all || '  ->  0' || E'\n' || v_report;

  if not v_commit then
    raise exception E'DRY RUN OK. This error is expected: NOTHING was changed.\n%', v_report;
  end if;
  raise notice E'RESET DONE.\n%', v_report;
end
$reset$;