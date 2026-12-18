-- READ-ONLY. What is in the database right now: row counts, seasons, drivers, results, scores, notices, scheduled jobs.
-- It only reads. Run it on production in the Supabase SQL editor (and, to check it works, on the local test database).
select section, item, value
from (
  select 1 as o, 'rows in table' as section, t.table_name::text as item,
         (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', t.table_name), false, true, '')))[1]::text as value
  from information_schema.tables t
  where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
  union all
  select 2, 'events', season::text || ' ' || status, count(*)::text from public.events group by season, status
  union all
  select 3, 'drivers', season::text,
         count(*)::text || ' (' || count(*) filter (where is_active)::text || ' active, ' || count(external_id)::text || ' with a results-API id)'
  from public.drivers group by season
  union all
  select 4, 'sessions with a start time', e.season::text, count(*) filter (where s.start_utc is not null)::text || ' of ' || count(*)::text
  from public.sessions s join public.events e on e.id = s.event_id group by e.season
  union all
  select 5, 'results', e.season::text || ' ' || r.status, count(*)::text
  from public.results r join public.sessions s on s.id = r.session_id join public.events e on e.id = s.event_id group by e.season, r.status
  union all
  select 6, 'scores', e.season::text, count(*)::text
  from public.scores sc join public.sessions s on s.id = sc.session_id join public.events e on e.id = s.event_id group by e.season
  union all
  select 7, 'season picks', season::text, count(*)::text from public.season_predictions group by season
  union all
  select 7, 'season results', season::text || ' ' || status, count(*)::text from public.season_results group by season, status
  union all
  select 7, 'season scores', season::text, count(*)::text from public.season_scores group by season
  union all
  select 8, 'group members', role::text, count(*)::text from public.group_members group by role
  union all
  select 9, 'notices', kind || case when read_at is null then ' (unread)' else ' (read)' end, count(*)::text
  from public.player_notifications group by kind, read_at is null
  union all
  select 10, 'latest import log', x.created_at::text, x.action || ': ' || left(x.detail, 80)
  from (select created_at, action, detail from public.import_log order by created_at desc limit 5) x
  union all
  select 11, 'scheduled jobs', 'cron.job',
         case when to_regclass('cron.job') is not null then
           (xpath('/row/c/text()', query_to_xml(
             'select coalesce(string_agg(jobname || '' | '' || schedule || '' | active='' || active::text, '' ; '' order by jobname), ''none'') as c from cron.job',
             false, true, '')))[1]::text
         end
) q
order by o, section, item;