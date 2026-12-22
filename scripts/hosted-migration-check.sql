-- Read-only checks to run after the pending hosted migrations (docs/124 section 2). One row per check; every "ok" must be t.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/hosted-migration-check.sql
-- Prints counts and yes/no only: no address, no person, no restaurant.
begin read only;
select 'migrations: 107 applied, newest 20261222000100' as check, count(*) = 107 and max(version) = '20261222000100' as ok, count(*)::text as detail
  from supabase_migrations.schema_migrations
union all
select '20261202000100: ranking and list saves take the expected order', count(*) = 2, string_agg(pg_get_function_identity_arguments(oid), ' | ')
  from pg_proc where pronamespace = 'public'::regnamespace and proname in ('set_ranking', 'set_list_items') and pg_get_function_identity_arguments(oid) like '%p_expected%'
union all
select '20261202000100: no old version of either function is left', count(*) = 0, count(*)::text
  from pg_proc where pronamespace = 'public'::regnamespace and proname in ('set_ranking', 'set_list_items') and pg_get_function_identity_arguments(oid) not like '%p_expected%'
union all
select '20261202000200: recipe source carries the new label', count(*) = 1, coalesce(max(publisher), 'no row')
  from public.sources where id = 'a0000000-0000-4000-8000-00000000b101' and publisher = 'Plate Postcard original recipes'
union all
select '20261222000100: diet evidence lasts 60 days', app.diet_evidence_days() = 60, app.diet_evidence_days()::text
union all
select '20261222000100: day 60 is current, day 61 is not',
       not app.diet_evidence_expired(date '2026-10-01', timestamptz '2026-11-30 12:00-05') and app.diet_evidence_expired(date '2026-10-01', timestamptz '2026-12-01 12:00-05'), 'fixed dates'
union all
select 'signed-out lock still holds: no table readable', count(*) = 0, count(*)::text
  from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v', 'm', 'p') and has_table_privilege('anon', oid, 'select')
union all
select 'signed-out lock still holds: only the rate limiter callable', count(*) = 1 and bool_and(proname = 'rate_limit_hit'), count(*)::text
  from pg_proc where pronamespace = 'public'::regnamespace and has_function_privilege('anon', oid, 'execute')
union all
select 'every table in the open schema has row security on', count(*) = 0, count(*)::text
  from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity
union all
select 'every publication switch is off', count(*) filter (where enabled) = 0 and count(*) >= 5, count(*)::text from app.platform_switches
union all
select 'member beta is off', count(*) filter (where enabled) = 0, count(*)::text from staging.member_beta_switch
union all
select 'sign-up is by invitation only', count(*) > 0 and bool_and(enabled), count(*)::text from app.invite_settings
union all
select 'no restaurant is stored or listed', (select count(*) from staging.places) = 0 and (select count(*) from public.place_listings) = 0,
       (select count(*) from public.place_listings)::text;
rollback;
