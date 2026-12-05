import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { pool } from "../helpers/db";

// Automatic source matching records and display addresses (owner decision 29 Nov 2026 02:42 UTC; migrations
// 20261129000100 and 20261129000200). Each record is append-only and written only by the right person.

async function tx(fn: (c: PoolClient) => Promise<void>) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await fn(c);
  } finally {
    await c.query("rollback").catch(() => {});
    c.release();
  }
}
const fails = async (c: PoolClient, sql: string, params: unknown[] = []) => {
  await c.query("savepoint s");
  try {
    await c.query(sql, params);
  } catch (e) {
    await c.query("rollback to savepoint s");
    return (e as { message: string }).message;
  }
  throw new Error(`Expected to fail: ${sql}`);
};
async function as(c: PoolClient, uid: string | null, sql: string, params: unknown[] = []) {
  await c.query(uid ? "set local role authenticated" : "set local role anon");
  if (uid) await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
  try {
    return (await c.query(sql, params)).rows;
  } finally {
    await c.query("reset role");
  }
}
async function user(c: PoolClient, roles: string[]) {
  const id = randomUUID();
  await c.query(
    `insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', '{}', now(), now())`,
    [id, `sm-${id.slice(0, 8)}@example.test`],
  );
  for (const r of roles) await c.query("insert into public.role_assignments (user_id, role) values ($1, $2)", [id, r]);
  return id;
}
const POLICY = "insert into staging.source_matching_policy (state, rule_version, approval, note, decided_by) values ('active', 'r1', 'A-1129-0242', 'n', $1)";
const SAMPLE = `insert into staging.source_matching_samples (seed, rule_version, places, meal_fingerprints, meals, facts, material_defects, minor_mismatches, result, report, recorded_by)
  values ('s', 'r1', '{A}', '{0123456789abcdef}', 10, 20, $2, 0, $3, 'r', $1)`;

afterAll(async () => {
  await pool.end();
});

describe("source matching policy records", () => {
  it("only the founder records the policy and holds; the research account may record a batch sample", () =>
    tx(async (c) => {
      const founder = await user(c, ["publisher"]);
      const curator = await user(c, ["curator"]);
      const member = await user(c, []);
      await c.query(POLICY, [founder]);
      expect(await fails(c, POLICY, [curator])).toMatch(/founder/);
      expect(await fails(c, POLICY, [member])).toMatch(/founder/);
      await c.query(SAMPLE, [curator, 0, "pass"]);
      expect(await fails(c, SAMPLE, [member, 0, "pass"])).toMatch(/research account/);
      expect(await fails(c, "insert into staging.source_matching_holds (scope, key, state, reason, decided_by) values ('place', 'A', 'held', 'x', $1)", [curator])).toMatch(/founder/);
      await c.query("insert into staging.source_matching_holds (scope, key, state, reason, decided_by) values ('place', 'A', 'held', 'x', $1)", [founder]);
    }));
  it("never lets a sample with a material defect pass, and keeps every record permanent", () =>
    tx(async (c) => {
      const founder = await user(c, ["publisher"]);
      expect(await fails(c, SAMPLE, [founder, 1, "pass"])).toMatch(/check constraint/);
      await c.query(SAMPLE, [founder, 1, "fail"]);
      await c.query(POLICY, [founder]);
      expect(await fails(c, "update staging.source_matching_policy set state = 'paused'")).toMatch(/permanent/);
      expect(await fails(c, "delete from staging.source_matching_samples")).toMatch(/permanent/);
    }));
  it("shows the state to the founder only", () =>
    tx(async (c) => {
      const founder = await user(c, ["publisher"]);
      const member = await user(c, []);
      await c.query(POLICY, [founder]);
      const r = (await as(c, founder, "select public.source_matching_state() r"))[0].r;
      expect(r.policy).toMatchObject({ state: "active", ruleVersion: "r1" });
      await c.query("savepoint m");
      await expect(as(c, member, "select public.source_matching_state() r")).rejects.toThrow();
      await c.query("rollback to savepoint m");
      await c.query("savepoint a");
      await expect(as(c, null, "select public.source_matching_state() r")).rejects.toThrow();
      await c.query("rollback to savepoint a");
    }));
});

describe("display addresses", () => {
  it("only the founder records one, append-only, and the candidate's own address stays unchanged", () =>
    tx(async (c) => {
      const founder = await user(c, ["publisher"]);
      const curator = await user(c, ["curator"]);
      const run = (await c.query("insert into catalog_import.import_runs (source_key, release, file_sha256, retrieved_at, thresholds, status) values ('boston_food_licenses', 'test', $1, now(), '{}', 'completed') returning id", ["0".repeat(64)])).rows[0].id;
      const cand = (await c.query("insert into catalog_import.place_candidates (name, street, postcode, lat, lon, category, quality, created_run) values ('Test Cafe', '144 Test Ave', '02215', 42.34, -71.1, 'restaurant', 'single_source', $1) returning id, street", [run])).rows[0];
      const add = "insert into catalog_import.display_addresses (candidate_id, street, postcode, source_url, source_retrieved_at, basis, decided_by) values ($1, '1375 Test St', '02215', 'https://example.test/loc', now(), 'b', $2)";
      expect(await fails(c, add, [cand.id, curator])).toMatch(/founder/);
      await c.query(add, [cand.id, founder]);
      expect(await fails(c, "update catalog_import.display_addresses set street = 'x'")).toMatch(/permanent/);
      expect((await c.query("select street from catalog_import.place_candidates where id = $1", [cand.id])).rows[0].street).toBe("144 Test Ave");
      await c.query("set local role authenticated");
      await c.query("savepoint r");
      await expect(c.query("select * from catalog_import.display_addresses")).rejects.toThrow();
      await c.query("rollback to savepoint r");
      await c.query("reset role");
    }));
});
