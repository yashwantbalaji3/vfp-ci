-- Rename the label of the original-recipe source to the product's new name.
-- Owner approval: Yash, 2 Dec 2026 23:19Z (APPROVALS A-1202-2319):
--   "Vegetarian Food Platform recipes" -> "Plate Postcard original recipes".
--
-- Only the display label (public.sources.publisher) changes. The source id, type, licence,
-- every source record, every recipe's link to this source and every logged-food snapshot stay
-- exactly as they were, so provenance is unchanged. The old label is kept in the append-only
-- audit trail (public.audit_events), which records what changed, from what and why.
--
-- The source row exists only where the original recipes were loaded (scripts/real-recipes.mjs,
-- scripts/lib/original-recipes.mjs). Anywhere else, or when run twice, this changes nothing and
-- writes no audit row.
--
-- Rollback (a new migration, never an edit of this file):
--   update public.sources set publisher = 'Vegetarian Food Platform recipes'
--    where id = 'a0000000-0000-4000-8000-00000000b101' and publisher = 'Plate Postcard original recipes';
--   select app.audit('source.relabel', 'source', 'a0000000-0000-4000-8000-00000000b101',
--     'Rollback of A-1202-2319: label restored to "Vegetarian Food Platform recipes".');

do $$
declare
  v_changed int;
begin
  update public.sources
     set publisher = 'Plate Postcard original recipes'
   where id = 'a0000000-0000-4000-8000-00000000b101'
     and source_type = 'original_recipe'
     and publisher = 'Vegetarian Food Platform recipes';
  get diagnostics v_changed = row_count;

  if v_changed = 1 then
    perform app.audit(
      'source.relabel', 'source', 'a0000000-0000-4000-8000-00000000b101',
      'Label changed from "Vegetarian Food Platform recipes" to "Plate Postcard original recipes" (product renamed; owner approval A-1202-2319). Source id, licence, records and recipe links unchanged.');
  end if;
end $$;
