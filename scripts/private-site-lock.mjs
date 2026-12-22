// Owner-only hosted test (docs/110): close the database's own REST address to anyone without a session, by applying
// supabase/private-site/lock-anon.sql, then count what the signed-out ("anon") role can still reach.
//
//   node scripts/private-site-lock.mjs status              counts only, changes nothing
//   node scripts/private-site-lock.mjs apply [--confirm]   on a hosted project, a dry run unless --confirm is given
//
// Hosted: DATABASE_URL and VFP_HOSTED_REF in the environment (never printed); the address must belong to exactly that
// project (scripts/lib/db-target.mjs). Not for the launch: there the reviewed grants of the migrations stay.
// Rollback for the owner-only test: delete the hosted project (docs/110 section 6).
import { readFileSync } from "node:fs";
import pg from "pg";
import { assertTarget } from "./lib/db-target.mjs";

const args = process.argv.slice(2);
const command = args[0];
if (!["status", "apply"].includes(command ?? "")) {
  console.error("Use: node scripts/private-site-lock.mjs status | apply [--confirm]");
  process.exit(2);
}
const url = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const target = assertTarget(url, command, ["status", "apply"]);
const hosted = target.kind === "hosted";

const COUNTS = `select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                         where n.nspname = 'public' and c.relkind in ('r','v','m','p') and has_table_privilege('anon', c.oid, 'select'))::int tables,
                       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname = 'public' and p.proname <> 'rate_limit_hit' and has_function_privilege('anon', p.oid, 'execute'))::int functions,
                       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                         where n.nspname = 'public' and p.proname = 'rate_limit_hit' and has_function_privilege('anon', p.oid, 'execute'))::int limiter`;

const client = new pg.Client({ connectionString: url, ssl: hosted ? { rejectUnauthorized: false } : undefined });
await client.connect();
try {
  const where = hosted ? `hosted project ${target.ref}` : "the local database";
  const before = (await client.query(COUNTS)).rows[0];
  console.log(`${where}: signed-out role can read ${before.tables} tables and call ${before.functions} functions (sign-in rate limiter: ${before.limiter ? "yes" : "no"}).`);
  if (command === "apply") {
    if (hosted && !args.includes("--confirm")) {
      console.log(`Dry run on ${where}: would apply supabase/private-site/lock-anon.sql. Nothing changed. Add --confirm to apply.`);
    } else {
      await client.query(readFileSync(new URL("../supabase/private-site/lock-anon.sql", import.meta.url), "utf8"));
      const after = (await client.query(COUNTS)).rows[0];
      console.log(`Applied. Now: ${after.tables} tables, ${after.functions} functions (sign-in rate limiter: ${after.limiter ? "yes" : "no"}).`);
      if (after.tables !== 0 || after.functions !== 0 || after.limiter !== 1) {
        console.error("STOP: the lock did not take full effect. Do not deploy; report this.");
        process.exitCode = 1;
      }
    }
  }
} finally {
  await client.end();
}
