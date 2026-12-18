-- READ-ONLY. Foreign keys that touch the public schema or auth.users (with what happens on delete), and the triggers on public tables.
select 'fk' as kind,
       c.conrelid::regclass::text as from_table,
       (select string_agg(a.attname, ', ' order by x.n)
          from unnest(c.conkey) with ordinality as x(attnum, n)
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = x.attnum) as columns,
       c.confrelid::regclass::text as to_table,
       case c.confdeltype when 'a' then 'no action' when 'r' then 'restrict' when 'c' then 'cascade'
                          when 'n' then 'set null' when 'd' then 'set default' end as on_delete
from pg_constraint c
where c.contype = 'f' and (c.connamespace = 'public'::regnamespace or c.confrelid = 'auth.users'::regclass)
union all
select 'trigger', t.tgrelid::regclass::text, t.tgname::text, pg_get_triggerdef(t.oid, true), null::text
from pg_trigger t
where not t.tgisinternal and t.tgrelid in (select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace)
order by 1, 2, 3;