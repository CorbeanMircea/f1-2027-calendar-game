-- Seed the 2027 driver grid (official lineup published 26 Nov 2026).
-- Run in the Supabase SQL Editor. Safe to delete again with:
--   delete from public.drivers where season = 2027;

insert into public.drivers (id, season, code, full_name, team_name, car_number, external_id, is_active) values
  ('2027-ANT', 2027, 'ANT', 'Kimi Antonelli',     'Mercedes',     12,   'antonelli',      true),
  ('2027-RUS', 2027, 'RUS', 'George Russell',     'Mercedes',     63,   'russell',        true),
  ('2027-HAM', 2027, 'HAM', 'Lewis Hamilton',     'Ferrari',      44,   'hamilton',       true),
  ('2027-LEC', 2027, 'LEC', 'Charles Leclerc',    'Ferrari',      16,   'leclerc',        true),
  ('2027-VER', 2027, 'VER', 'Max Verstappen',     'Red Bull',     3,    'max_verstappen', true),
  ('2027-HAD', 2027, 'HAD', 'Isack Hadjar',       'Red Bull',     6,    'hadjar',         true),
  ('2027-NOR', 2027, 'NOR', 'Lando Norris',       'McLaren',      1,    'norris',         true),
  ('2027-PIA', 2027, 'PIA', 'Oscar Piastri',      'McLaren',      81,   'piastri',        true),
  ('2027-LAW', 2027, 'LAW', 'Liam Lawson',        'Racing Bulls', 30,   'lawson',         true),
  ('2027-LIN', 2027, 'LIN', 'Arvid Lindblad',     'Racing Bulls', 41,   'arvid_lindblad', true),
  ('2027-GAS', 2027, 'GAS', 'Pierre Gasly',       'Alpine',       10,   'gasly',          true),
  ('2027-COL', 2027, 'COL', 'Franco Colapinto',   'Alpine',       43,   'colapinto',      true),
  ('2027-BEA', 2027, 'BEA', 'Oliver Bearman',     'Haas',         87,   'bearman',        true),
  ('2027-CAM', 2027, 'CAM', 'Rafael Camara',      'Haas',         51, 'camara',         true),
  ('2027-HUL', 2027, 'HUL', 'Nico Hulkenberg',    'Audi',         27,   'hulkenberg',     true),
  ('2027-BOR', 2027, 'BOR', 'Gabriel Bortoleto',  'Audi',         5,    'bortoleto',      true),
  ('2027-SAI', 2027, 'SAI', 'Carlos Sainz',       'Williams',     55,   'sainz',          true),
  ('2027-ALB', 2027, 'ALB', 'Alex Albon',         'Williams',     23,   'albon',          true),
  ('2027-ALO', 2027, 'ALO', 'Fernando Alonso',    'Aston Martin', 14,   'alonso',         true),
  ('2027-STR', 2027, 'STR', 'Lance Stroll',       'Aston Martin', 18,   'stroll',         true),
  ('2027-PER', 2027, 'PER', 'Sergio Perez',       'Cadillac',     11,   'perez',          true),
  ('2027-BOT', 2027, 'BOT', 'Valtteri Bottas',    'Cadillac',     77,   'bottas',         true);

-- Verification: expect 22 rows, 11 teams, 2 drivers per team
select count(*) as drivers, count(distinct team_name) as teams
from public.drivers where season = 2027;

select team_name, count(*) as n, string_agg(code, ', ' order by code) as codes
from public.drivers where season = 2027
group by team_name order by team_name;