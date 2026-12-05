-- Social at scale (backlog P1-6, M5-F1; owner direction 2 Dec 2026, A-1202-1915): saving a ranking or a list's order
-- was read-then-write-the-whole-order, so two saves at the same moment (two tabs, a double tap) could silently undo
-- each other. Both functions now take the order the member saw (p_expected) and refuse with ORDER_CHANGED (PT409)
-- when the stored order is different, under a lock, so a stale save never overwrites a newer one.
-- p_expected is optional (null = previous behaviour) so existing callers keep working.
-- Rollback: re-create the two functions from 20261114000400_m5_social.sql (and its grants); no data changes here.

drop function public.set_ranking(uuid[]);
create function public.set_ranking(p_venue_ids uuid[], p_expected uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_member();
  v_ids uuid[] := coalesce(p_venue_ids, '{}');
  v_now uuid[];
begin
  if cardinality(v_ids) > 200 or (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
    raise exception 'INVALID_RANKING' using errcode = 'PT422';
  end if;
  if exists (select 1 from unnest(v_ids) x
              where not exists (select 1 from public.reviews r where r.author_id = v_uid and r.venue_id = x)) then
    raise exception 'NOT_REVIEWED' using errcode = 'PT422';
  end if;
  -- One ranking save at a time per member, then compare with what the member saw.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ranking:' || v_uid::text, 0));
  if p_expected is not null then
    select coalesce(array_agg(e.venue_id order by e.position), '{}') into v_now from public.ranking_entries e where e.owner_id = v_uid;
    if v_now is distinct from p_expected then
      raise exception 'ORDER_CHANGED' using errcode = 'PT409';
    end if;
  end if;
  perform app.social_rate(v_uid, 'ranking', 120, interval '1 hour');
  delete from public.ranking_entries e where e.owner_id = v_uid;
  insert into public.ranking_entries (owner_id, venue_id, position)
  select v_uid, x.id, x.ord from unnest(v_ids) with ordinality as x(id, ord);
  return jsonb_build_object('count', cardinality(v_ids));
end;
$$;

drop function public.set_list_items(uuid, jsonb, boolean);
create function public.set_list_items(p_list_id uuid, p_items jsonb, p_include_demo boolean default false, p_expected jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_member();
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_now jsonb;
begin
  perform 1 from public.food_lists l where l.id = p_list_id and l.owner_id = v_uid for update;
  if not found then
    raise exception 'LIST_NOT_FOUND' using errcode = 'PT404';
  end if;
  -- The list row is locked above; compare the stored items (kind, id, note, in order) with what the member saw.
  if p_expected is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'kind', case when i.venue_id is not null then 'venue' else 'food' end,
             'id', coalesce(i.venue_id, i.food_item_id),
             'note', i.note) order by i.position), '[]'::jsonb)
      into v_now from public.food_list_items i where i.list_id = p_list_id;
    if v_now is distinct from (
         select coalesce(jsonb_agg(jsonb_build_object('kind', x.item ->> 'kind', 'id', (x.item ->> 'id')::uuid, 'note', app.clean_text(x.item ->> 'note', 200)) order by x.ord), '[]'::jsonb)
           from jsonb_array_elements(case when jsonb_typeof(p_expected) = 'array' then p_expected else '[]'::jsonb end) with ordinality as x(item, ord)) then
      raise exception 'ORDER_CHANGED' using errcode = 'PT409';
    end if;
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) > 100
     or exists (select 1 from jsonb_array_elements(v_items) x
                 where x ->> 'kind' is null or x ->> 'kind' not in ('venue', 'food')
                    or (x ->> 'id') is null or (x ->> 'id') !~ '^[0-9a-fA-F-]{36}$') then
    raise exception 'INVALID_ITEMS' using errcode = 'PT422';
  end if;
  if exists (select 1 from jsonb_array_elements(v_items) x
              where app.social_target(case when x ->> 'kind' = 'venue' then (x ->> 'id')::uuid end,
                                      case when x ->> 'kind' = 'food' then (x ->> 'id')::uuid end,
                                      'none', '{}', false, p_include_demo) is null) then
    raise exception 'TARGET_NOT_FOUND' using errcode = 'PT404';
  end if;
  perform app.social_rate(v_uid, 'list_write', 60, interval '1 hour');
  delete from public.food_list_items i where i.list_id = p_list_id;
  begin
    insert into public.food_list_items (list_id, venue_id, food_item_id, position, note)
    select p_list_id,
           case when x.item ->> 'kind' = 'venue' then (x.item ->> 'id')::uuid end,
           case when x.item ->> 'kind' = 'food' then (x.item ->> 'id')::uuid end,
           x.ord, app.clean_text(x.item ->> 'note', 200)
      from jsonb_array_elements(v_items) with ordinality as x(item, ord);
  exception when unique_violation then
    raise exception 'DUPLICATE_ITEM' using errcode = 'PT422';
  end;
  update public.food_lists l set updated_at = now() where l.id = p_list_id;
  return jsonb_build_object('listId', p_list_id, 'count', jsonb_array_length(v_items));
end;
$$;

revoke execute on function public.set_ranking(uuid[], uuid[]) from public, anon;
grant execute on function public.set_ranking(uuid[], uuid[]) to authenticated;
revoke execute on function public.set_list_items(uuid, jsonb, boolean, jsonb) from public, anon;
grant execute on function public.set_list_items(uuid, jsonb, boolean, jsonb) to authenticated;
