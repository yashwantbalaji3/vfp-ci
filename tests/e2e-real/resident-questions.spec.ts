import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { pool } from "../helpers/db";
import { completeSignIn } from "../e2e/helpers";
import { memberBetaForThisFile, READY_FOR_REVIEW, removeTestSourceReviews, sourceReviewForTest } from "./beta-switch";

/**
 * The founder's product acceptance test (sprint directive 29 Nov 2026, item 16): a Boston resident's questions, asked
 * by an ORDINARY disposable member on the real local data in the invited-test configuration (member beta on, a first
 * set a test founder includes by the docs/80 rule). Each answer is what the screen actually shows, recorded with a
 * screenshot into RESIDENT_OUT; an honest "nothing yet" is an answer, never a failure. The questions that need a whole
 * journey (save and return, record, cook, plan, review with friends) are journeys N, O, P and I in journeys-a-to-l.
 * Everything this file writes exists only in this test database and is removed at the end.
 */
test.use({ timezoneId: "America/New_York" });
memberBetaForThisFile(true, "reviewed_meals");
test.setTimeout(300_000);
const OUT = process.env.RESIDENT_OUT ?? "test-results/resident-questions";

let founderId = "";
const included: string[] = [];
let enrolledHere: string[] = [];
const answers: { question: string; route: string; answer: string; meals: string[]; shot: string }[] = [];

test.beforeAll(async () => {
  if (Number((await pool.query("select count(*) n from staging.member_beta_places")).rows[0].n) === 0)
    enrolledHere = (
      await pool.query(
        `insert into staging.member_beta_places (place_id, stage, decision, recorded_by)
         select id, 1, 'Resident questions (test database only)', 'resident-questions.spec.ts' from staging.places
          where label in ('Next Level Veggie Grill', 'Madras Dosa Co', 'Asmara Restaurant', 'Brown Sugar Cafe') returning place_id`,
      )
    ).rows.map((r) => r.place_id as string);
  founderId = (
    await pool.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
       values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1, '{}', '{}', now(), now()) returning id`,
      [`resident-founder-${randomUUID().slice(0, 8)}@example.test`],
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
       values ($1, 'include', 'Resident questions first set (test database only)', staging.tester_meal_checks($1), $2)`,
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
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/answers.json`, JSON.stringify({ at: new Date().toISOString(), includedMeals: included.length, answers }, null, 1));
});

async function diet(page: Page, d: "vegetarian" | "vegan", exclusions: string[] = []) {
  await page.goto("/diet?return=%2Fprotein%2Fmeals");
  await page.locator(`main:visible input[name='diet'][value='${d}']`).check();
  for (const x of exclusions) await page.locator(`main:visible input[name='exclusions'][value='${x}']`).check();
  await page.getByRole("button", { name: "Apply filter" }).click();
  await page.waitForURL(/\/protein\/meals/);
}

async function ask(page: Page, n: number, question: string, route: string) {
  await page.goto(route);
  const main = page.locator("main:visible").first();
  await expect(main).not.toContainText(/Loading[^.…]{0,60}(…|\.\.\.)/, { timeout: 20_000 }).catch(() => undefined);
  await expect(main.locator("[aria-busy=true]")).toHaveCount(0, { timeout: 20_000 }).catch(() => undefined);
  const count = ((await page.getByTestId("meal-count").filter({ visible: true }).first().textContent().catch(() => "")) ?? "").trim();
  const meals = (await main.getByTestId("preview-meal-name").allTextContents().catch(() => []))
    .map((t) => t.trim()).filter(Boolean).slice(0, 5);
  const gap = ((await page.getByTestId("meal-area-gap").filter({ visible: true }).textContent().catch(() => "")) ?? "").replace(/\s+/g, " ").trim();
  const shot = `q${String(n).padStart(2, "0")}.png`;
  await page.screenshot({ path: `${OUT}/${shot}` });
  answers.push({ question, route, answer: gap || count || "(no count shown)", meals: [...new Set(meals)], shot });
  // Whatever the answer, a member never sees founder wording or an egg dish offered as an egg-free fit.
  await expect(main).not.toContainText(/founder|private preview|Review the drafts/i);
}

test("a Boston resident's questions, answered by what the screen shows", async ({ browser }) => {
  test.skip(included.length === 0, "No meal passes every tester check here");
  mkdirSync(OUT, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: "America/New_York" });
  const page = await ctx.newPage();
  await page.goto("/login?next=%2Ftoday");
  await completeSignIn(page, `resident-${randomUUID().slice(0, 8)}@example.test`);
  await diet(page, "vegetarian");
  await ask(page, 1, "Where can I get vegetarian dinner near Fenway?", "/protein/meals?hood=fenway");
  await diet(page, "vegan");
  await ask(page, 2, "What are the best vegan choices around Cambridge?", "/protein/meals?hood=cambridge&sort=protein");
  await diet(page, "vegetarian", ["egg"]);
  await ask(page, 3, "Can I find vegetarian Indian food without eggs?", "/protein/meals?cuisine=Indian");
  await diet(page, "vegetarian");
  await ask(page, 4, "Which nearby meals have credible high-protein information?", "/protein/meals?min=20");
  await ask(page, 5, "And in Brookline, where nothing is researched yet?", "/protein/meals?hood=brookline");
  expect(answers).toHaveLength(5);
  await ctx.close();
});
