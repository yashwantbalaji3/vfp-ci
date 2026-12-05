-- One more staging area for Casa Verde, 711 Centre St, Jamaica Plain (owner decision 4, 30 Nov 2026 18:38 UTC; charter
-- area "Jamaica Plain & Roxbury"). Jamaica Plain is part of Boston. Same function, one name added; add-only, no data changes.
create or replace function staging.area_city(p_area text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_area in ('central_square', 'harvard_square', 'kendall_square', 'inman_square', 'porter_square', 'west_cambridge') then 'Cambridge'
    when p_area in ('back_bay', 'fenway_kenmore', 'south_end', 'downtown', 'chinatown', 'beacon_hill', 'longwood', 'mission_hill', 'allston_brighton',
                    'seaport', 'east_boston', 'jamaica_plain') then 'Boston'
    when p_area = 'brookline' then 'Brookline'
  end;
$$;

-- Rollback: re-run staging.area_city from 20261130000100 (only if no staged place uses 'jamaica_plain').
