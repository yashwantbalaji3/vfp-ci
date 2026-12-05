import { expect, test, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { pool } from "../helpers/db";
import { completeSignIn } from "../e2e/helpers";
import { memberBetaForThisFile, READY_FOR_REVIEW, removeTestSourceReviews, sourceReviewForTest } from "./beta-switch";

/**
 * Founder visual acceptance package (owner directive 29 Nov 2026 02:42 UTC, Phase 6). An ORDINARY disposable member
 * on the real Boston data, in the invited-test configuration (member beta on, reviewed-meals mode, a first set a test
 * founder includes by the docs/80 rule), with a goal, a logged restaurant meal, a saved meal and a weekly plan. It
 * photographs each main screen at phone (390 px) and desktop (1440 px) width into SHOT_DIR, with a manifest. It
 * asserts only that each screen opened; looking at the pictures is the founder's review, not this file's. Everything
 * the file writes (decisions, saves, plans, the switch) exists only in this test database and is removed at the end.
 */
test.use({ timezoneId: "America/New_York" });
memberBetaForThisFile(true, "reviewed_meals");
test.setTimeout(900_000);
const OUT = process.env.SHOT_DIR ?? "test-results/visual-walkthrough";

let founderId = "";
const included: string[] = [];
let enrolledHere: string[] = [];

test.beforeAll(async () => {
  if (Number((await pool.query("select count(*) n from staging.member_beta_places")).rows[0].n) === 0)
    enrolledHere = (
      await pool.query(
        `insert into staging.member_beta_places (place_id, stage, decision, recorded_by)
         select id, 1, 'Visual walkthrough (test database only)', 'visual-walkthrough.spec.ts' from staging.places
          where label in ('Next Level Veggie Grill', 'Madras Dosa Co', 'Asmara Restaurant', 'Brown Sugar Cafe') returning place_id`,
      )
    ).rows.map((r) => r.place_id as string);
  founderId = (
    await pool.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
       values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1, '{}', '{}', now(), now()) returning id`,
      [`walkthrough-founder-${randomUUID().slice(0, 8)}@example.test`],
    )
  ).rows[0].id as string;
  await pool.query("insert into public.role_assignments (user_id, role) values ($1, 'publisher')", [founderId]);
  const ready = (
    await pool.query(
      `select id from (select d.id, row_number() over (partition by d.place_id order by staging.has_restaurant_protein(d.id) desc, d.label) n
                         from staging.dishes d where ${READY_FOR_REVIEW}) x where n <= 15 order by id`,
    )
  ).rows.map((r) => r.id as string);
  await sourceReviewForTest(founderId, ready);
  for (const id of ready) {
    await pool.query(
      `insert into staging.tester_meal_decisions (dish_id, decision, reason, checks, decided_by)
       values ($1, 'include', 'Visual walkthrough first set (test database only)', staging.tester_meal_checks($1), $2)`,
      [id, founderId],
    );
    included.push(id);
  }
});

test.afterAll(async () => {
  if (enrolledHere.length) await pool.query("delete from staging.member_beta_places where place_id = any($1::uuid[])", [enrolledHere]);
  if (included.length) await pool.query("delete from staging.tester_meal_decisions where decided_by = $1", [founderId]);
  if (founderId) {
    await removeTestSourceReviews(founderId);
    await pool.query("delete from public.role_assignments where user_id = $1", [founderId]);
  }
});

async function settle(page: Page) {
  const main = page.locator("main:visible").first();
  await expect(main).not.toContainText(/Loading[^.…]{0,60}(…|\.\.\.)/, { timeout: 20_000 }).catch(() => undefined);
  await expect(main.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

test("photograph the main screens as an ordinary member with real Boston data", async ({ browser }: { browser: Browser }) => {
  test.skip(included.length === 0, "No meal passes every tester check here");
  mkdirSync(OUT, { recursive: true });
  const email = `walkthrough-${randomUUID().slice(0, 8)}@example.test`;
  const setup = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/New_York" });
  const p = await setup.newPage();
  await p.goto("/login?next=%2Ftoday");
  await completeSignIn(p, email);
  const userId = (await pool.query("select id from auth.users where email = $1", [email])).rows[0].id as string;
  // A member's ordinary state: a vegetarian filter, a goal, one restaurant meal logged and saved, and a plan.
  await p.goto("/diet?return=%2Fdiscover");
  await p.locator("main:visible input[name='diet'][value='vegetarian']").check();
  await p.getByRole("button", { name: "Apply filter" }).click();
  await p.waitForURL(/\/discover/);
  await p.goto("/diary/goals");
  await p.getByLabel("Protein per day (grams)").fill("80");
  await p.getByRole("button", { name: "Save goals" }).click();
  await expect(p.getByTestId("goals-saved")).toBeVisible();
  const withFigure = (
    await pool.query("select d.id from staging.dishes d where d.id = any($1::uuid[]) and staging.has_restaurant_protein(d.id) order by d.label limit 1", [included])
  ).rows[0]?.id as string | undefined;
  const meal = withFigure ?? included[0];
  await p.goto(`/meals/${meal}`);
  await p.getByTestId("meal-save").filter({ visible: true }).click();
  await p.getByTestId("meal-log").filter({ visible: true }).click();
  await p.getByRole("button", { name: "Add to diary" }).click();
  await p.waitForURL(/\/diary(\?|$)/);
  await p.goto(`/meals/${included[1] ?? meal}`);
  await p.getByTestId("meal-plan").filter({ visible: true }).locator("summary").click();
  await p.getByLabel("Meal", { exact: true }).selectOption("dinner");
  await p.getByRole("button", { name: "Add to my week plan" }).click();
  const recipe = (await pool.query("select id from public.food_items where kind = 'recipe' and not is_demo and status = 'published' order by id limit 1")).rows[0]?.id as string;
  const place = (
    await pool.query(
      `select pl.slug from public.place_listings pl join staging.live_catalog_links k on k.candidate_id = pl.candidate_id
        join staging.dishes d on d.place_id = k.staging_place where d.id = $1 limit 1`,
      [meal],
    )
  ).rows[0]?.slug as string | undefined;
  const cookies = await setup.cookies();
  await setup.close();

  const screens: [string, string][] = [
    ["Today", "/today"],
    ["Discover", "/discover"],
    ["Search: tofu", "/search?q=tofu"],
    ["Restaurant meals near you", "/protein/meals"],
    ["A restaurant meal", `/meals/${meal}`],
    ["A restaurant", place ? `/places/${place}` : "/places"],
    ["Restaurant directory", "/places"],
    ["Protein Explorer", "/protein"],
    ["Saved", "/saved"],
    ["Diary", "/diary"],
    ["Goals", "/diary/goals"],
    ["Recipes", "/cook"],
    ["A recipe", recipe ? `/cook/${recipe}` : "/cook"],
    ["Week plan", "/cook/plan"],
    ["Friends", "/friends"],
    ["Account", "/account"],
  ];
  const manifest: { title: string; route: string; width: number; file: string; status: number | null }[] = [];
  for (const width of [390, 1440]) {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 800 ? 844 : 900 }, deviceScaleFactor: 2, isMobile: width < 800, hasTouch: width < 800, timezoneId: "America/New_York",
    });
    await ctx.addCookies(cookies);
    const page = await ctx.newPage();
    for (const [i, [title, route]] of screens.entries()) {
      const res = await page.goto(route);
      await settle(page);
      const file = `${String(i + 1).padStart(2, "0")}-${width}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "")}.png`;
      // What someone sees on opening the page, and after one scroll, each as the screen really shows it (fixed bars
      // stay at the edges). The second picture is taken only when the page is longer than one screen.
      await page.screenshot({ path: `${OUT}/${file}` });
      const vh = width < 800 ? 844 : 900;
      if ((await page.evaluate(() => document.documentElement.scrollHeight)) > vh + 80) {
        await page.evaluate((y) => window.scrollTo(0, y), vh - 120);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${OUT}/${file.replace(".png", "-2.png")}` });
      }
      manifest.push({ title, route: route.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>"), width, file, status: res?.status() ?? null });
      expect(res?.status() ?? 200, `${title} opened`).toBeLessThan(500);
      // An ordinary member never gets a link into the founder's review pages.
      await expect(page.locator("main a[href^='/places/review']"), `${title}: no founder link`).toHaveCount(0);
    }
    await ctx.close();
  }
  writeFileSync(`${OUT}/manifest.json`, JSON.stringify({ at: new Date().toISOString(), includedMeals: included.length, screens: manifest }, null, 1));
  await pool.query("delete from staging.preview_saves where user_id = $1", [userId]);
  await pool.query("delete from staging.preview_meal_plans where user_id = $1", [userId]);
});
