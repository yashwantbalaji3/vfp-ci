import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asMember, createTestUser, deleteTestUsers, pgError, pool } from "../helpers/db";
import { IDS } from "../fixtures/ids";

// Social at scale (backlog P1-6, migration 20261202000100): a ranking or list order is saved only if it is still the
// order the change was made from. A stale save is refused with ORDER_CHANGED instead of silently undoing a newer one.

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let ana = "";
let wes = "";
const call = async (who: string, sql: string, params: unknown[] = []): Promise<J> =>
  (await asMember(who, (c) => c.query(`select ${sql} as r`, params), { commit: true })).rows[0].r;
const fail = (who: string, sql: string, params: unknown[] = []) => pgError(call(who, sql, params));

beforeAll(async () => {
  ana = await createTestUser("order-ana");
  wes = await createTestUser("order-wes");
  for (const v of [IDS.venueDavis, IDS.venueCentral, IDS.venueAllston]) await call(ana, "public.save_review('venue', $1, 4, null, null, null, true)", [v]);
});
afterAll(async () => {
  await deleteTestUsers([ana, wes]);
  await pool.end();
});

describe("ranking order", () => {
  it("saves when the expected order matches and refuses a stale one", async () => {
    await call(ana, "public.set_ranking($1)", [[IDS.venueDavis, IDS.venueCentral]]);
    const seen = [IDS.venueDavis, IDS.venueCentral];
    await call(ana, "public.set_ranking($1, $2)", [[IDS.venueCentral, IDS.venueDavis], seen]);
    // A second tab still holds the old order.
    expect(await fail(ana, "public.set_ranking($1, $2)", [[IDS.venueDavis, IDS.venueCentral, IDS.venueAllston], seen])).toMatchObject({ code: "PT409", message: "ORDER_CHANGED" });
    const mine = await call(ana, "public.my_ranking(true)");
    expect(mine.entries.map((e: J) => e.venueId)).toEqual([IDS.venueCentral, IDS.venueDavis]);
  });

  it("an empty ranking is expected as an empty array; no expectation keeps the old behaviour", async () => {
    await call(ana, "public.set_ranking($1)", [[]]);
    await call(ana, "public.set_ranking($1, $2)", [[IDS.venueAllston], []]);
    await call(ana, "public.set_ranking($1)", [[IDS.venueDavis]]);
    expect((await call(ana, "public.my_ranking(true)")).entries.map((e: J) => e.venueId)).toEqual([IDS.venueDavis]);
  });
});

describe("list order", () => {
  let listId = "";
  const item = (kind: string, id: string, note?: string) => (note ? { kind, id, note } : { kind, id });

  it("saves when the expected items match (order and notes) and refuses a stale one", async () => {
    listId = (await call(ana, "public.save_list(null, 'Order test', null)")).listId;
    const first = [item("venue", IDS.venueDavis), item("food", IDS.bowl.item, "Extra sauce")];
    await call(ana, "public.set_list_items($1, $2, true)", [listId, JSON.stringify(first)]);
    const swapped = [first[1], first[0]];
    await call(ana, "public.set_list_items($1, $2, true, $3)", [listId, JSON.stringify(swapped), JSON.stringify(first)]);
    expect(await fail(ana, "public.set_list_items($1, $2, true, $3)", [listId, JSON.stringify([first[0]]), JSON.stringify(first)])).toMatchObject({ code: "PT409", message: "ORDER_CHANGED" });
    // A changed note is a change too.
    expect(await fail(ana, "public.set_list_items($1, $2, true, $3)", [listId, JSON.stringify(swapped), JSON.stringify([item("food", IDS.bowl.item, "Other note"), first[0]])])).toMatchObject({ code: "PT409" });
    const view = await call(ana, "public.list_view($1, 'manage', 'none', '{}', false, true)", [listId]);
    expect(view.items.map((i: J) => i.target.id)).toEqual([IDS.bowl.item, IDS.venueDavis]);
  });

  it("another member still gets not-found, never a conflict that reveals the list", async () => {
    expect(await fail(wes, "public.set_list_items($1, '[]', true, '[]')", [listId])).toMatchObject({ code: "PT404" });
  });

  it("anonymous visitors cannot call either function", async () => {
    const r = await pool.query(
      "select has_function_privilege('anon', 'public.set_ranking(uuid[], uuid[])', 'execute') as a, has_function_privilege('anon', 'public.set_list_items(uuid, jsonb, boolean, jsonb)', 'execute') as b",
    );
    expect(r.rows[0]).toEqual({ a: false, b: false });
  });
});
