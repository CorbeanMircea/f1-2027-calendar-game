-- 040: Fantasy foundation (Driver Market, phase F1: tables only).
--
-- WHAT THIS DOES
--   * Creates four NEW tables for the separate fantasy game: fantasy_settings, fantasy_assets, fantasy_prices,
--     fantasy_team_log (append-only), plus insert-time checks that keep their rows consistent.
--   * Row level security: group members can read settings, assets and prices; a player can read only his own team log.
--     Nobody can write from the browser (no insert, update or delete privilege): the save-team function of phase F2 will.
--
-- WHAT IT DOES NOT DO
--   * No rows are created (the data goes in with supabase/maintenance/seed_fantasy_2027.sql).
--   * Nothing is scored, no function a player can call exists yet, no page reads these tables.
--   * predictions, results, scores, season picks, XP, achievements, deadlines, the importer and every existing
--     function and policy are not touched. Only lo_block_change() from migration 030 is reused.
--
-- DESIGN NOTES
--   * Money is stored in tenths of a million (390 = $39.0M) as integers, never as floats.
--   * fantasy_team_log.user_id has NO foreign key to auth.users on purpose: the table is append-only and a cascade
--     delete from a deleted account would be blocked by the trigger. Deleted players simply drop out of the leaderboard
--     (which joins profiles).
--   * fantasy_prices keeps every price ever set (latest row per asset and starting event wins), so history is permanent.
--
-- ROLLBACK: supabase/maintenance/rollback_040_fantasy_foundation.sql
-- Run the whole file once in the Supabase SQL Editor. It is one transaction: it either applies completely or not at all.

begin;

-- ---------------------------------------------------------------------------
-- 1. Settings (one row per season)
-- ---------------------------------------------------------------------------

create table public.fantasy_settings (
  season            integer     primary key,
  enabled           boolean     not null default false,
  budget_tenths     integer     not null default 1000 check (budget_tenths > 0),
  free_transfers    integer     not null default 2    check (free_transfers >= 0),
  transfer_penalty  integer     not null default 4    check (transfer_penalty >= 0),
  first_event_id    text        references public.events (id),
  created_at        timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Assets: one row per driver and per constructor of a season (no duplicate driver or team records)
-- ---------------------------------------------------------------------------

create table public.fantasy_assets (
  id          uuid        primary key default gen_random_uuid(),
  season      integer     not null references public.fantasy_settings (season),
  kind        text        not null check (kind in ('driver', 'constructor')),
  driver_id   text        references public.drivers (id),
  team_name   text,
  created_at  timestamptz not null default now(),
  constraint fantasy_assets_shape check (
    (kind = 'driver'      and driver_id is not null and team_name is null)
    or
    (kind = 'constructor' and team_name is not null and driver_id is null and btrim(team_name) <> '')
  )
);
create unique index fantasy_assets_driver_uq on public.fantasy_assets (driver_id) where kind = 'driver';
create unique index fantasy_assets_team_uq   on public.fantasy_assets (season, team_name) where kind = 'constructor';

-- ---------------------------------------------------------------------------
-- 3. Prices: append-only history. The price of an asset for an event is the latest row (highest seq) among the rows
--    whose from_event_id is that event or an earlier one.
-- ---------------------------------------------------------------------------

create table public.fantasy_prices (
  seq            bigint      generated always as identity primary key,
  asset_id       uuid        not null references public.fantasy_assets (id),
  from_event_id  text        not null references public.events (id),
  price_tenths   integer     not null check (price_tenths between 10 and 2000),
  set_by         uuid,       -- no foreign key: the audit identity must outlive the account
  created_at     timestamptz not null default now()
);
create index fantasy_prices_asset_idx on public.fantasy_prices (asset_id, from_event_id, seq);

-- ---------------------------------------------------------------------------
-- 4. Team log: append-only. One row per change of one slot, for the weekend it applies to. asset_id null = slot emptied.
--    The roster of a weekend is rebuilt from this log (latest row per slot with a target weekend up to that one).
-- ---------------------------------------------------------------------------

create table public.fantasy_team_log (
  id               bigint      generated always as identity primary key,
  user_id          uuid        not null,   -- no foreign key (see the design notes)
  season           integer     not null references public.fantasy_settings (season),
  target_event_id  text        not null references public.events (id),
  slot             text        not null check (slot in ('d1', 'd2', 'd3', 'c')),
  asset_id         uuid        references public.fantasy_assets (id),
  kind             text        not null check (kind in ('build', 'transfer', 'substitution_swap')),
  created_at       timestamptz not null default now()
);
create index fantasy_team_log_user_idx on public.fantasy_team_log (user_id, season, target_event_id, id);

-- ---------------------------------------------------------------------------
-- 5. Insert-time checks (defence in depth: the only writer will be the F2 function)
-- ---------------------------------------------------------------------------

create function public.fantasy_check_asset_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_season integer;
begin
  if new.kind = 'driver' and new.driver_id is not null then
    select d.season into v_season from public.drivers d where d.id = new.driver_id;
    if v_season is distinct from new.season then
      raise exception 'The driver belongs to another season' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

create function public.fantasy_check_price_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_asset_season integer;
  v_event_season integer;
begin
  select a.season into v_asset_season from public.fantasy_assets a where a.id = new.asset_id;
  select e.season into v_event_season from public.events e where e.id = new.from_event_id;
  if v_asset_season is distinct from v_event_season then
    raise exception 'The event belongs to another season than the asset' using errcode = '22023';
  end if;
  return new;
end;
$$;

create function public.fantasy_check_log_row()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_kind          text;
  v_asset_season  integer;
  v_event_season  integer;
begin
  if new.asset_id is not null then
    select a.kind, a.season into v_kind, v_asset_season from public.fantasy_assets a where a.id = new.asset_id;
    if v_asset_season is distinct from new.season then
      raise exception 'The asset belongs to another season' using errcode = '22023';
    end if;
    if (new.slot = 'c') <> (v_kind = 'constructor') then
      raise exception 'The asset does not fit the slot' using errcode = '22023';
    end if;
  end if;
  select e.season into v_event_season from public.events e where e.id = new.target_event_id;
  if v_event_season is distinct from new.season then
    raise exception 'The event belongs to another season' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger fantasy_assets_check
  before insert on public.fantasy_assets
  for each row execute function public.fantasy_check_asset_row();

create trigger fantasy_prices_check
  before insert on public.fantasy_prices
  for each row execute function public.fantasy_check_price_row();

create trigger fantasy_team_log_check
  before insert on public.fantasy_team_log
  for each row execute function public.fantasy_check_log_row();

create trigger fantasy_prices_append_only
  before update or delete on public.fantasy_prices
  for each row execute function public.lo_block_change();

create trigger fantasy_team_log_append_only
  before update or delete on public.fantasy_team_log
  for each row execute function public.lo_block_change();

-- ---------------------------------------------------------------------------
-- 6. Row level security and privileges: read only, nothing can be written from the browser
-- ---------------------------------------------------------------------------

alter table public.fantasy_settings enable row level security;
alter table public.fantasy_assets   enable row level security;
alter table public.fantasy_prices   enable row level security;
alter table public.fantasy_team_log enable row level security;

create policy "group members read fantasy settings"
  on public.fantasy_settings for select to authenticated
  using (exists (select 1 from public.group_members gm where gm.user_id = auth.uid()));

create policy "group members read fantasy assets"
  on public.fantasy_assets for select to authenticated
  using (exists (select 1 from public.group_members gm where gm.user_id = auth.uid()));

create policy "group members read fantasy prices"
  on public.fantasy_prices for select to authenticated
  using (exists (select 1 from public.group_members gm where gm.user_id = auth.uid()));

-- Own rows only for now. Other players' teams become readable after the lock in phase F3, through a function.
create policy "players read their own fantasy team log"
  on public.fantasy_team_log for select to authenticated
  using (user_id = auth.uid());

revoke all on public.fantasy_settings, public.fantasy_assets, public.fantasy_prices, public.fantasy_team_log
  from anon, authenticated;
grant select on public.fantasy_settings, public.fantasy_assets, public.fantasy_prices, public.fantasy_team_log
  to authenticated;

revoke all on function public.fantasy_check_asset_row() from public, anon, authenticated;
revoke all on function public.fantasy_check_price_row() from public, anon, authenticated;
revoke all on function public.fantasy_check_log_row()   from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Self-check: the whole file is rolled back if anything above is not as intended
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['fantasy_settings', 'fantasy_assets', 'fantasy_prices', 'fantasy_team_log'] loop
    if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'public' and c.relname = t and c.relrowsecurity) then
      raise exception 'Row level security is not enabled on %', t;
    end if;
    if has_table_privilege('anon', 'public.' || t, 'select, insert, update, delete') then
      raise exception 'anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', 'public.' || t, 'insert, update, delete') then
      raise exception 'authenticated can write to %', t;
    end if;
    if not has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception 'authenticated cannot read %', t;
    end if;
  end loop;

  if (select count(*) from pg_trigger
      where tgrelid in ('public.fantasy_prices'::regclass, 'public.fantasy_team_log'::regclass)
        and tgname in ('fantasy_prices_append_only', 'fantasy_team_log_append_only')) <> 2 then
    raise exception 'The append-only triggers are missing';
  end if;
end $$;

commit;
