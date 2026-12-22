import { expect, request as playwrightRequest, test } from "@playwright/test";

/**
 * Owner-only hosted test (docs/110): a signed-out stranger is turned away at all three layers, each checked on its own.
 *
 * 1. Vercel layer (HOSTED_VERCEL_AUTH=1): with Vercel Authentication on "All Deployments", a request that does not carry
 *    the owner's bypass secret gets Vercel's own lock (401, or a redirect to Vercel's sign-in) and none of the app.
 *    These requests are made by a fresh client that never sees the bypass header. HOSTED_EXTRA_URLS (comma separated)
 *    adds the other addresses Vercel gives the same deployment, so every generated *.vercel.app address is covered.
 * 2. App layer (HOSTED_PRIVATE_SITE=1): past Vercel's lock (with the bypass header), PRIVATE_SITE still sends a
 *    signed-out visitor to sign-in, and every data API answers 401, for reads and for writes.
 * 3. Database layer (HOSTED_SUPABASE_URL + HOSTED_PUBLISHABLE_KEY, both public values): the database's own REST
 *    address refuses a request without a session for tables and functions alike (lock-anon.sql).
 *
 * Read-only: nothing here signs in, writes or changes anything. A check whose setting is missing is skipped, never passed.
 */
const base = process.env.HOSTED_URL ?? "";
const vercelAuth = process.env.HOSTED_VERCEL_AUTH === "1";
const privateSite = process.env.HOSTED_PRIVATE_SITE === "1";
const dbUrl = (process.env.HOSTED_SUPABASE_URL ?? "").replace(/\/$/, "");
const dbKey = process.env.HOSTED_PUBLISHABLE_KEY ?? "";

/** Text that appears only in the app's own pages, never in Vercel's lock page. */
const APP_MARKERS = [/Plate Postcard/i, /Vegetarian Food Platform/i, /data-testid=/, /\/_next\/static\//];
/** A spread of tables: the catalogue, nutrition, people, and private diary data. */
const TABLES = ["venues", "dishes", "food_items", "nutrient_values", "dietary_claims", "profiles_public", "role_assignments", "diary_entries", "reviews", "goal_versions"];
/** Functions a signed-out visitor could otherwise call, with arguments that match their real signatures. */
const FUNCTIONS: [string, Record<string, unknown>][] = [
  ["map_areas", { p_market: "boston" }],
  ["catalog_filter_options", { p_market: "boston", p_include_demo: false }],
  ["menu_preview_index", {}],
];

test.describe("Vercel layer: no bypass secret, no app", () => {
  test.skip(!vercelAuth, "Set HOSTED_VERCEL_AUTH=1 once Vercel Authentication covers all deployments");
  // The same answer on each project is enough; the phone project repeats it only to keep the report symmetrical.
  const urls = [base, ...(process.env.HOSTED_EXTRA_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean)];
  for (const url of urls) {
    test(`a stranger is stopped by Vercel at ${new URL(url).host}`, async () => {
      expect(url, "https only").toMatch(/^https:\/\//);
      const stranger = await playwrightRequest.newContext({ baseURL: url }); // no bypass header, no cookies
      try {
        for (const path of ["/", "/login", "/health", "/discover", "/api/v1/me", "/privacy"]) {
          const res = await stranger.get(path, { maxRedirects: 0 });
          const where = res.headers()["location"] ?? "";
          const locked = res.status() === 401 || res.status() === 403 || (res.status() >= 300 && res.status() < 400 && /vercel\.com/.test(where));
          expect(locked, `${path}: answered ${res.status()} ${where}`).toBe(true);
          const body = await res.text();
          for (const m of APP_MARKERS) expect(body, `${path}: no app content`).not.toMatch(m);
          expect(body, `${path}: not the app's health answer`).not.toContain('"status":"ok"');
        }
      } finally {
        await stranger.dispose();
      }
    });
  }
});

test.describe("App layer: PRIVATE_SITE closes everything but sign-in", () => {
  test.skip(!privateSite, "Set HOSTED_PRIVATE_SITE=1 when the site runs with PRIVATE_SITE=true");

  test("every data API refuses a request without a session", async ({ request }) => {
    for (const path of ["/api/v1/catalog", "/api/v1/places", "/api/v1/map", "/api/v1/protein", "/api/v1/recipes", "/api/v1/foods", "/api/v1/venues", "/api/v1/feed", "/api/v1/me"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(401);
      expect(await res.text(), `${path}: no data`).toBe('{"error":"unauthorized"}');
    }
  });

  test("a page form or server action sent without a session goes to sign-in", async ({ request }) => {
    for (const path of ["/discover", "/today", "/cook"]) {
      const res = await request.post(path, { maxRedirects: 0, headers: { "Next-Action": "0".repeat(40), "Content-Type": "text/plain;charset=UTF-8" }, data: "[]" });
      expect(res.status(), path).toBe(307);
      expect(new URL(res.headers()["location"] ?? "", base).pathname, path).toBe("/login");
    }
  });
});

test.describe("Database layer: the REST address answers nothing without a session", () => {
  test.skip(!dbUrl || !dbKey, "Set HOSTED_SUPABASE_URL and HOSTED_PUBLISHABLE_KEY (both public values)");

  test("tables are refused", async () => {
    const db = await playwrightRequest.newContext({ baseURL: dbUrl, extraHTTPHeaders: { apikey: dbKey } });
    try {
      for (const t of TABLES) {
        const res = await db.get(`/rest/v1/${t}?select=*&limit=1`);
        const body = await res.json().catch(() => null);
        expect(res.status(), `${t}: refused (${JSON.stringify(body).slice(0, 160)})`).toBeGreaterThanOrEqual(401);
        expect(body?.code, `${t}: refused for lack of permission, not some other reason`).toBe("42501");
      }
    } finally {
      await db.dispose();
    }
  });

  test("functions are refused", async () => {
    const db = await playwrightRequest.newContext({ baseURL: dbUrl, extraHTTPHeaders: { apikey: dbKey } });
    try {
      for (const [fn, args] of FUNCTIONS) {
        const res = await db.post(`/rest/v1/rpc/${fn}`, { data: args });
        const body = await res.json().catch(() => null);
        expect(res.status(), `${fn}: refused (${JSON.stringify(body).slice(0, 160)})`).toBeGreaterThanOrEqual(401);
        expect(body?.code, `${fn}: refused for lack of permission`).toBe("42501");
      }
    } finally {
      await db.dispose();
    }
  });
});
