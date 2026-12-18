-- Bahrain 2027 session times, set by hand on 18 Dec 2026 (the results API had no 2027 schedule yet).
-- Bahrain is UTC+3 all year, no daylight saving. Run in the Supabase SQL Editor.
-- Only fills sessions that still have no time, so running it again changes nothing.

update public.sessions set start_utc = '2027-03-12T15:30:00Z'
  where id = 'bahrain-2027-sprint_qualifying' and start_utc is null;  -- Fri 12 Mar, 18:30 local
update public.sessions set start_utc = '2027-03-13T12:00:00Z'
  where id = 'bahrain-2027-sprint' and start_utc is null;             -- Sat 13 Mar, 15:00 local
update public.sessions set start_utc = '2027-03-13T16:00:00Z'
  where id = 'bahrain-2027-qualifying' and start_utc is null;         -- Sat 13 Mar, 19:00 local
update public.sessions set start_utc = '2027-03-14T15:00:00Z'
  where id = 'bahrain-2027-race' and start_utc is null;               -- Sun 14 Mar, 18:00 local

-- Verification: expect 4 rows, all with times
select id, session_type, start_utc
from public.sessions
where event_id = 'bahrain-2027'
order by start_utc;
