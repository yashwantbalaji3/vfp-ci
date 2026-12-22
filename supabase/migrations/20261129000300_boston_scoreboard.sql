-- Boston scoreboard (owner directive 29 Nov 2026 02:42 UTC, Phase 3.5): directory counts per area label, for the
-- founder's single scoreboard page. Read-only and founder only. Directory listings are identities, never menu or
-- diet coverage; the page keeps the two apart.
create function public.boston_scoreboard_listings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_founder();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'area', q.area, 'listings', q.listings, 'verified', q.verified, 'corroborated', q.corroborated, 'singleSource', q.single_source,
             'withCuisine', q.with_cuisine, 'cuisines', q.cuisines) order by q.area)
      from (
        select l.area,
               count(*) as listings,
               count(*) filter (where l.identity_status = 'verified') as verified,
               count(*) filter (where l.identity_status = 'corroborated') as corroborated,
               count(*) filter (where l.identity_status = 'single_source') as single_source,
               count(*) filter (where jsonb_array_length(coalesce(l.cuisines, '[]'::jsonb)) > 0) as with_cuisine,
               (select count(distinct c ->> 'cuisine') from public.place_listings l2, jsonb_array_elements(coalesce(l2.cuisines, '[]'::jsonb)) c
                 where l2.area is not distinct from l.area and l2.market_slug = 'boston' and l2.visibility in ('preview', 'public')) as cuisines
          from public.place_listings l
         where l.market_slug = 'boston' and l.visibility in ('preview', 'public')
         group by l.area) q), '[]'::jsonb);
end;
$$;
revoke all on function public.boston_scoreboard_listings() from public, anon;
grant execute on function public.boston_scoreboard_listings() to authenticated;
