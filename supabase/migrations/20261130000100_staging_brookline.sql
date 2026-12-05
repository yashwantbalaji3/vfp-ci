-- One more staging area for the 30 Nov research (owner decision 30 Nov 2026 10:34 UTC, item 4): Anatolia Kebab House
-- at 305 Washington St, Brookline (charter area "Brookline"). Brookline is its own town, so the area's city is
-- 'Brookline'. Same function, one name added; add-only, no data changes.
create or replace function staging.area_city(p_area text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_area in ('central_square', 'harvard_square', 'kendall_square', 'inman_square', 'porter_square', 'west_cambridge') then 'Cambridge'
    when p_area in ('back_bay', 'fenway_kenmore', 'south_end', 'downtown', 'chinatown', 'beacon_hill', 'longwood', 'mission_hill', 'allston_brighton',
                    'seaport', 'east_boston') then 'Boston'
    when p_area = 'brookline' then 'Brookline'
  end;
$$;

-- Rollback: re-run staging.area_city from 20261128000300 (only if no staged place uses 'brookline').
