-- READ-ONLY. A fingerprint of the public schema: run it on the LOCAL test database and on PRODUCTION and compare the output.
-- It only reads the catalogs. One row per kind of object; if every row is identical, the two databases have the same schema.
-- If a row differs, change the last line (see the end of the file) to list that kind in detail and compare the lists.
with facts(kind, name, hash) as (
  select 'column', c.table_name || '.' || c.column_name,
         md5(c.data_type || '|' || c.is_nullable || '|' || coalesce(c.column_default, ''))
  from information_schema.columns c
  where c.table_schema = 'public'
  union all
  select 'function', p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind in ('f', 'p')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  union all
  select 'view', c.relname::text, md5(pg_get_viewdef(c.oid, true))
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('v', 'm')
  union all
  select 'trigger', c.relname || '.' || t.tgname, md5(pg_get_triggerdef(t.oid, true))
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and not t.tgisinternal
  union all
  select 'constraint', c.relname || '.' || k.conname, md5(pg_get_constraintdef(k.oid))
  from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
  union all
  select 'index', i.tablename || '.' || i.indexname, md5(i.indexdef)
  from pg_indexes i
  where i.schemaname = 'public'
  union all
  select 'policy', p.tablename || '.' || p.policyname,
         md5(coalesce(p.cmd, '') || '|' || coalesce(array_to_string(p.roles, ','), '') || '|' || coalesce(p.qual, '') || '|' || coalesce(p.with_check, ''))
  from pg_policies p
  where p.schemaname = 'public'
  union all
  select 'row-level-security', c.relname::text, md5(c.relrowsecurity::text || '|' || c.relforcerowsecurity::text)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
  union all
  select 'table-grant', g.table_name || '.' || g.grantee, md5(string_agg(g.privilege_type, ',' order by g.privilege_type))
  from information_schema.role_table_grants g
  where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated', 'service_role')
  group by g.table_name, g.grantee
  union all
  select 'function-grant', p.oid::regprocedure::text,
         md5(has_function_privilege('anon', p.oid, 'execute')::text || has_function_privilege('authenticated', p.oid, 'execute')::text ||
             has_function_privilege('service_role', p.oid, 'execute')::text)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind in ('f', 'p')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
)
select kind, count(*) as items, md5(string_agg(name || ':' || hash, ',' order by name)) as fingerprint
from facts
group by kind
order by kind;

-- To see the detail of a kind that differs, replace the final select above with, for example:
--   select name, hash from facts where kind = 'function' order by name;
-- run it in both places and compare the two lists.