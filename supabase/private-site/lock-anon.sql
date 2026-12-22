-- Owner-only hosted test (docs/109 section 7): close the database's own front door to anyone without a session.
--
-- PRIVATE_SITE=true closes the app's pages and APIs to signed-out visitors, but the database's REST API answers on its
-- own address, and the public ("anon") key it needs is in every page the app serves, the sign-in page included. With
-- foundation data only there is no personal or research data to reach, but the owner asked that unauthorized visitors
-- reach no data at all (directive 30 Nov 2026 18:38 UTC, part 15). This removes every table, view, sequence and
-- function privilege from the anon role in the exposed schema, so a request without a session gets "permission denied".
--
-- Signed-in requests use the "authenticated" role and are unaffected; sign-in itself runs inside the auth service and its
-- invite-only hook runs as supabase_auth_admin, neither of which uses anon.
--
-- Run once, on the owner-test project only, after the migrations and before the first deploy:
--   psql "<the hosted database's connection string>" -f supabase/private-site/lock-anon.sql
-- Check: node scripts/release-preflight.mjs --stage owner-test (refuses while anon can read or call anything).
-- Rollback: delete the owner-test project (the approved rollback). It is not meant for any other database: the
-- launch stage keeps the reviewed anon grants of the migrations.

begin;
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon;
-- Objects created later (a new migration) don't quietly reopen it.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon;
-- The one exception: the sign-in page's rate limiter runs before anyone has a session. It answers only to a caller
-- holding the server's secret proof (RATE_LIMIT_KEY), reads and returns no data, and only counts requests.
grant execute on function public.rate_limit_hit(text, text, integer, integer) to anon;
commit;
