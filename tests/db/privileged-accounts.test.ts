import { describe, expect, it } from "vitest";
import { pool } from "../helpers/db";

/**
 * Privileged-account audit (owner request 29 Nov 2026 05:50 UTC, docs/104). Invented seed and demo accounts never hold
 * a role: the founder, research, moderator and admin roles belong only to real people or to a test's own disposable
 * account, which the test removes again.
 */
describe("no seed or demo account holds a role", () => {
  it("the freshly seeded database grants no role to any example.invalid or demo account", async () => {
    const { rows } = await pool.query(
      `select u.email, r.role from public.role_assignments r join auth.users u on u.id = r.user_id
        where u.email like '%@example.invalid' or coalesce(u.raw_user_meta_data->>'demo', '') = 'true'`,
    );
    expect(rows).toEqual([]);
  });
  it("the demo editorial collections still belong to their demo owner without any role", async () => {
    const { rows } = await pool.query(
      `select count(*)::int n from public.food_lists where is_editorial and owner_id = '00000000-0000-4000-8000-000000510004'`,
    );
    expect(rows[0].n).toBe(2);
  });
});
