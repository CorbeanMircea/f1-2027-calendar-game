-- READ-ONLY. One line per function in the public schema: name | hash as stored | hash with line endings removed.
select p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid)) || '|' || md5(replace(pg_get_functiondef(p.oid), chr(13), '')) as line
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind in ('f', 'p')
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
order by p.oid::regprocedure::text;