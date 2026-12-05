import { Pool } from "pg";

/**
 * Privileged-account hygiene (docs/104). Many browser tests give their own disposable @example.test account the
 * founder role. Global setup notes when the run started; global teardown removes every role that was granted during
 * this run to an @example.test account, so no test leaves founder access behind, even when a test fails midway.
 * Roles granted before the run (for example a test copy's standing founder account) and every other address are
 * never touched. Local databases only, like every other test helper.
 */
const url = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const KEY = "VFP_ROLE_CLEANUP_SINCE";

export async function noteStart() {
  if (!/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error("Browser tests run only against a local database.");
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    process.env[KEY] = (await pool.query("select now()::text t")).rows[0].t as string;
  } finally {
    await pool.end();
  }
}

export async function removeRunRoles() {
  const since = process.env[KEY];
  if (!since) return;
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const { rowCount } = await pool.query(
      `delete from public.role_assignments r using auth.users u
        where u.id = r.user_id and u.email like '%@example.test' and r.created_at >= $1::timestamptz`,
      [since],
    );
    if (rowCount) console.log(`Removed ${rowCount} test-only role grants made during this run.`);
  } finally {
    await pool.end();
  }
}
