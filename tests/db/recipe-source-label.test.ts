import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pool } from "../helpers/db";

// Recipe source relabel (owner approval A-1202-2319; migration 20261202000200). The migration only renames the
// label of the original-recipe source, keeps its id and links, records the old label in the audit trail, and
// does nothing anywhere the row is absent or already renamed. Runs inside ONE rolled-back transaction.

const SOURCE = "a0000000-0000-4000-8000-00000000b101";
const MIGRATION = readFileSync("supabase/migrations/20261202000200_recipe_source_label.sql", "utf8");

describe("original-recipe source label", () => {
  it("renames only the label, audits once, and is a no-op when re-run", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query(
        `insert into public.sources (id, publisher, source_type, access_scope, is_demo, retrieved_at)
         values ($1, 'Vegetarian Food Platform recipes', 'original_recipe', 'public', false, '2026-11-20T00:00:00Z')
         on conflict (id) do update set publisher = excluded.publisher, retrieved_at = excluded.retrieved_at`,
        [SOURCE],
      );
      const audits = async () =>
        (await c.query("select reason from public.audit_events where entity_id = $1 and action = 'source.relabel'", [SOURCE])).rows;
      const before = await audits();

      await c.query(MIGRATION);
      const row = (await c.query("select publisher, source_type, is_demo, retrieved_at from public.sources where id = $1", [SOURCE])).rows[0];
      expect(row.publisher).toBe("Plate Postcard original recipes");
      expect(row.source_type).toBe("original_recipe");
      expect(row.is_demo).toBe(false);
      expect(new Date(row.retrieved_at).toISOString()).toBe("2026-11-20T00:00:00.000Z");
      const after = await audits();
      expect(after.length).toBe(before.length + 1);
      expect(after.at(-1)?.reason).toContain('"Vegetarian Food Platform recipes"');

      await c.query(MIGRATION);
      expect((await audits()).length).toBe(after.length);
    } finally {
      await c.query("rollback").catch(() => {});
      c.release();
    }
  });

  it("changes nothing where the source row is not loaded", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      const loaded = (await c.query("select count(*)::int n from public.sources where id = $1", [SOURCE])).rows[0].n;
      if (loaded) return; // a database with the real recipes loaded: the first test covers it
      const n = async () => (await c.query("select count(*)::int n from public.audit_events")).rows[0].n;
      const before = await n();
      await c.query(MIGRATION);
      expect(await n()).toBe(before);
      expect((await c.query("select count(*)::int n from public.sources where id = $1", [SOURCE])).rows[0].n).toBe(0);
    } finally {
      await c.query("rollback").catch(() => {});
      c.release();
    }
  });
});
