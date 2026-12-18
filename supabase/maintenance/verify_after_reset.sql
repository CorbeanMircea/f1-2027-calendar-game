-- READ-ONLY. Checks after the reset. Every line should say PASS (INFO lines are for you to read).
select check_name, case when info then 'INFO' when ok then 'PASS' else 'FAIL' end as result, detail
from (
  select 1 as o, 'the 2027 calendar is intact: 24 events and 68 sessions' as check_name,
         ((select count(*) from public.events where season = 2027) = 24
          and (select count(*) from public.sessions s join public.events e on e.id = s.event_id where e.season = 2027) = 68) as ok,
         false as info,
         (select count(*) from public.events where season = 2027)::text || ' events, '
           || (select count(*) from public.sessions s join public.events e on e.id = s.event_id where e.season = 2027)::text || ' sessions' as detail
  union all
  select 2, 'nothing left outside 2027 (events, sessions, drivers)',
         not exists (select 1 from public.events where season <> 2027) and not exists (select 1 from public.drivers where season <> 2027),
         false,
         (select count(*) from public.events where season <> 2027)::text || ' events, '
           || (select count(*) from public.drivers where season <> 2027)::text || ' drivers outside 2027'
  union all
  select 3, 'all game, history, notice and log tables are empty',
         (select sum(n) from (
            select count(*) as n from public.predictions union all select count(*) from public.results union all select count(*) from public.scores
            union all select count(*) from public.season_scores union all select count(*) from public.season_results
            union all select count(*) from public.season_prediction_log union all select count(*) from public.season_predictions
            union all select count(*) from public.prediction_corrections union all select count(*) from public.driver_substitution_sessions
            union all select count(*) from public.grid_penalties union all select count(*) from public.driver_substitutions
            union all select count(*) from public.push_notice_log union all select count(*) from public.player_notifications
            union all select count(*) from public.push_log union all select count(*) from public.import_log) x) = 0,
         false, 'rows left: ' || (select sum(n) from (
            select count(*) as n from public.predictions union all select count(*) from public.results union all select count(*) from public.scores
            union all select count(*) from public.season_scores union all select count(*) from public.season_results
            union all select count(*) from public.season_prediction_log union all select count(*) from public.season_predictions
            union all select count(*) from public.prediction_corrections union all select count(*) from public.driver_substitution_sessions
            union all select count(*) from public.grid_penalties union all select count(*) from public.driver_substitutions
            union all select count(*) from public.push_notice_log union all select count(*) from public.player_notifications
            union all select count(*) from public.push_log union all select count(*) from public.import_log) y)::text
  union all
  select 4, 'no groups, profiles, memberships or push devices',
         (select (select count(*) from public.groups) + (select count(*) from public.profiles)
                 + (select count(*) from public.group_members) + (select count(*) from public.push_subscriptions)) = 0,
         false, 'groups ' || (select count(*) from public.groups)::text || ', profiles ' || (select count(*) from public.profiles)::text
                || ', members ' || (select count(*) from public.group_members)::text || ', devices ' || (select count(*) from public.push_subscriptions)::text
  union all
  select 5, 'no accounts, identities or sessions in auth',
         (select (select count(*) from auth.users) + (select count(*) from auth.identities) + (select count(*) from auth.sessions)
                 + (select count(*) from auth.refresh_tokens) + (select count(*) from auth.mfa_amr_claims) + (select count(*) from auth.one_time_tokens)
                 + (select count(*) from auth.flow_state) + (select count(*) from auth.audit_log_entries)) = 0,
         false, 'users ' || (select count(*) from auth.users)::text || ', identities ' || (select count(*) from auth.identities)::text
                || ', sessions ' || (select count(*) from auth.sessions)::text || ', refresh tokens ' || (select count(*) from auth.refresh_tokens)::text
  union all
  select 6, 'the four append-only triggers are enabled',
         (select count(*) from pg_trigger where tgname in ('prediction_corrections_append_only', 'driver_substitution_sessions_append_only',
            'grid_penalties_append_only', 'driver_substitutions_append_only') and tgenabled = 'O') = 4,
         false, (select count(*) from pg_trigger where tgenabled = 'O' and tgname like '%append_only')::text || ' enabled'
  union all
  select 7, 'the 62 functions are still there',
         (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind in ('f', 'p')
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')) = 62,
         false, 'run schema_fingerprint.sql too: every line must equal the one from before the reset'
  union all
  select 8, 'scheduled jobs (read them)', true, true,
         case when to_regclass('cron.job') is not null then
           (xpath('/row/c/text()', query_to_xml(
             'select coalesce(string_agg(jobname || '' active='' || active::text, '' ; '' order by jobname), ''none'') as c from cron.job',
             false, true, '')))[1]::text
         else 'not present here' end
  union all
  select 9, 'vault secret names (read them)', true, true,
         case when to_regclass('vault.secrets') is not null then
           (xpath('/row/c/text()', query_to_xml('select coalesce(string_agg(name, '', '' order by name), ''none'') as c from vault.secrets', false, true, '')))[1]::text
         else 'not present here' end
  union all
  select 10, '2027 drivers loaded (expected 0 until step M7)', true, true, (select count(*) from public.drivers where season = 2027)::text
) q
order by o;