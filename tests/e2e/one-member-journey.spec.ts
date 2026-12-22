import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { M4 } from "../fixtures/ids";
import { completeSignIn, expectNoSidewaysScroll } from "./helpers";

/**
 * One person, all six pillars, in one sitting (owner directive 22 Dec 2026, section 7): every step uses what the step
 * before it saved. Demo data and a throwaway account only. Runs at the browser's own size: a phone on Chromium and on
 * the Safari engine, a computer screen on Firefox. The parts are tested in depth elsewhere (m2 to m5, n4, map11).
 */
test.use({ timezoneId: "America/New_York" });
test.setTimeout(240_000);

const seen = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });
type Entry = { name: string; cookSessionId?: string | null; nutrients: Record<string, { value: number | null }> };
const get = async (page: Page, path: string) => (await (await page.request.get(path)).json()).data;

test("search, filter, compare, join, save, log, set goals, cook, share, export and leave", async ({ page, browser }) => {
  const who = `one-${randomUUID().slice(0, 8)}@example.test`;
  const tag = randomUUID().slice(0, 6);
  /** Each screen: a title, no sideways scroll, and no error page. */
  const settled = async () => {
    await expect(page.locator("main h1:visible").first()).toBeVisible();
    await expect(page.getByText("Something went wrong on our side")).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  };

  await test.step("1-2. open Discover and search Boston for food that fits vegetarian", async () => {
    await page.goto("/discover");
    await expect(page.getByTestId("market-line")).toContainText("Boston");
    await page.getByTestId("diet-chip").click();
    await page.getByRole("radio", { name: /^Vegetarian/ }).check();
    await page.getByRole("button", { name: "Apply filter" }).click();
    await expect(page.getByTestId("diet-chip")).toContainText("Vegetarian");
    await page.getByLabel("Search dishes and places").fill("bowl");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/q=bowl/);
    await expect(page.getByTestId("results-heading")).toContainText(/confirmed match/);
    await settled();
  });

  await test.step("3. ask for at least 20 g of protein, and the choice stays on", async () => {
    await page.locator("details.sheet > summary").click();
    await page.getByLabel("Protein per serving").selectOption("20");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/protein=20/);
    await expect(page.locator("details.sheet > summary")).toContainText("1 on");
    await expect(page.getByLabel("Search dishes and places")).toHaveValue("bowl");
    await expect(page.getByRole("link", { name: "Demo chickpea power bowl" }).first()).toBeVisible();
    await settled();
  });

  await test.step("4. switch to the map and back, then open the restaurant and its dish", async () => {
    const views = page.getByRole("group", { name: "Show results as" });
    await views.getByRole("button", { name: "Map" }).click();
    await expect(page.getByTestId("map-view")).toBeVisible();
    await expect(page.locator(".map-pin, .map-bubble").first()).toBeAttached();
    await settled();
    await views.getByRole("button", { name: "List" }).click();
    await page.getByRole("link", { name: "Demo chickpea power bowl" }).first().click();
    await expect(page.getByTestId("food-name")).toHaveText("Demo chickpea power bowl");
    await settled();
    await page.locator('main a[href^="/venues/"]').first().click();
    await expect(page).toHaveURL(/\/venues\//);
    await settled();
    await page.goBack();
    await expect(page.getByTestId("food-name")).toHaveText("Demo chickpea power bowl");
  });

  await test.step("5. compare its protein with another dish", async () => {
    await page.getByRole("link", { name: "Compare protein" }).click();
    const panel = page.getByTestId("compare-panel");
    await expect(panel).toContainText("Comparing 1 of up to 3");
    await page.getByTestId("ranked-row").filter({ hasNotText: "Demo chickpea power bowl" }).first().getByRole("link", { name: /^Compare/ }).click();
    await expect(panel).toContainText("Comparing 2 of up to 3");
    await expect(panel).not.toContainText(/\b0 g/);
    await settled();
    await page.goBack();
    await page.goBack();
    await expect(page.getByTestId("food-name")).toHaveText("Demo chickpea power bowl");
  });

  await test.step("6-8. join from the dish, land back on it, save it and log it", async () => {
    await page.getByTestId("log-this").click();
    await expect(page).toHaveURL(/\/login\?next=/);
    await settled();
    await completeSignIn(page, who);
    await expect(page.getByTestId("log-food-name")).toHaveText("Demo chickpea power bowl");
    await page.getByLabel("Meal").selectOption("lunch");
    await page.getByRole("button", { name: "Add to diary" }).click();
    await expect(page.getByTestId("day-protein")).toHaveText("24 g");
    await settled();
    await page.getByRole("link", { name: "Edit Demo chickpea power bowl" }).click();
    await expect(page).toHaveURL(/\/diary\/edit\?/);
    await settled();
    await page.goto("/discover?q=chickpea");
    await expect(page.getByTestId("diet-chip"), "the guest's filter came along").toContainText("Vegetarian");
    await page.getByRole("link", { name: "Demo chickpea power bowl" }).first().click();
    await page.getByTestId("save-button").click();
    await expect(page.getByTestId("save-button")).toHaveText("Saved · Remove");
  });

  await test.step("9. a daily and a weekly goal", async () => {
    await page.goto("/diary/goals");
    await page.getByLabel("Protein per day (grams)").fill("60");
    await page.getByLabel("Home-cooked meals per week").fill("2");
    await page.getByRole("button", { name: "Save goals" }).click();
    await expect(page.getByTestId("goals-saved")).toBeVisible();
    await settled();
    await page.goto("/diary");
    await expect(page.getByTestId("day-goal")).toContainText("24 g recorded of your 60 g goal: 36 g to go.");
  });

  let cookedProtein = 0;
  await test.step("10-12. cook a recipe for two with a swap, then log one serving", async () => {
    await page.goto(`/cook/${M4.recipe(M4.paneerCurry)}`);
    await page.getByLabel("Protein", { exact: true }).selectOption(M4.line(M4.paneerCurry, 4));
    await expect(page.getByTestId("ingredients")).toContainText("tofu");
    await page.getByRole("spinbutton", { name: "Servings" }).fill("2");
    await page.getByRole("button", { name: "Update recipe" }).click();
    await expect(page.getByTestId("recipe-servings")).toHaveText("2 servings");
    await expect(page.getByTestId("ingredients"), "the swap survives a change of servings").toContainText("tofu");
    await settled();
    await page.getByTestId("start-cooking").click();
    await expect(page.getByTestId("cook-mode")).toBeVisible();
    await settled();
    while (await page.getByTestId("cook-next").isVisible()) {
      const before = await page.getByTestId("cook-progress").textContent();
      await page.getByTestId("cook-next").click();
      await expect(page.getByTestId("cook-progress")).not.toHaveText(before ?? "");
    }
    await page.getByTestId("cook-finish").click();
    await expect(page).toHaveURL(/\/done$/);
    await settled();
    await page.getByRole("radio", { name: "A different amount" }).check();
    await page.getByRole("spinbutton", { name: "Servings" }).fill("1");
    await page.getByTestId("ate-submit").click();
    await expect(page.getByTestId("diary-entry")).toHaveCount(2);
    const entries = (await get(page, "/api/v1/diary")).entries as Entry[];
    cookedProtein = entries.find((e) => e.cookSessionId)!.nutrients.protein_g.value!;
    expect(cookedProtein).toBeGreaterThan(0);
    await page.goto("/diary/week");
    await expect(page.getByTestId("week-home")).toContainText("1 of your 2");
    await settled();
  });

  await test.step("13. a review only for friends, and a private list", async () => {
    await page.goto("/friends/profile");
    await page.getByLabel("Handle", { exact: true }).fill(`one_${tag}`);
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(seen(page, "flash").filter({ hasText: "Profile saved." })).toBeVisible();
    await page.goto("/discover?q=chickpea");
    await page.getByRole("link", { name: "Demo chickpea power bowl" }).first().click();
    await seen(page, "write-review").click();
    await page.locator(".rating-pick label").filter({ hasText: /^4Very good$/ }).click();
    await page.getByLabel(/What would you tell a friend/).fill(`Filling lunch ${tag}`);
    await page.getByRole("radio", { name: /^My friends/ }).check();
    await settled();
    await page.getByRole("button", { name: "Save review" }).click();
    await expect(seen(page, "reviews-section")).toContainText(`Filling lunch ${tag}`);
    await page.goto("/friends/lists");
    await page.getByLabel("Title").fill(`Lunches ${tag}`);
    await page.getByRole("button", { name: "Create private list" }).click();
    await expect(seen(page, "flash").filter({ hasText: "It is private until you publish it" })).toBeVisible();
    await settled();
  });

  await test.step("14. it is all there in a second browser, and none of it for a visitor", async () => {
    const second = await browser.newContext({ timezoneId: "America/New_York" });
    const other = await second.newPage();
    const dish = page.getByTestId("food-name");
    await page.goto("/saved");
    await expect(page.getByTestId("saved-food")).toContainText("Demo chickpea power bowl");
    const dishUrl = await page.getByTestId("saved-food").getByRole("link", { name: "Demo chickpea power bowl", exact: true }).getAttribute("href");
    await other.goto(dishUrl!);
    await expect(other.getByTestId("food-name")).toHaveText("Demo chickpea power bowl");
    await expect(other.getByText(`Filling lunch ${tag}`)).toHaveCount(0);
    await other.goto("/login?next=/diary");
    await completeSignIn(other, who);
    await expect(other.getByTestId("diary-entry")).toHaveCount(2);
    await expect(other.getByTestId("day-protein")).toHaveText(`${Math.round((24 + cookedProtein) * 10) / 10} g`);
    await other.goto("/diary/goals");
    await expect(other.getByLabel("Protein per day (grams)")).toHaveValue("60");
    await other.goto("/friends/lists");
    await expect(other.getByText(`Lunches ${tag}`).first()).toBeVisible();
    await second.close();
    await page.goto(dishUrl!);
    await expect(dish).toBeVisible();
  });

  await test.step("15. download everything, then delete the account", async () => {
    await page.goto("/account");
    await settled();
    const download = page.getByTestId("download-data").getByRole("link", { name: /everything/ });
    const res = await page.request.get((await download.getAttribute("href"))!);
    expect(res.status()).toBe(200);
    const text = await res.text();
    for (const mine of ["Demo chickpea power bowl", `Filling lunch ${tag}`, `Lunches ${tag}`, `one_${tag}`]) expect(text, mine).toContain(mine);
    await page.goto("/account/delete");
    await settled();
    await page.getByLabel("Type DELETE to confirm").fill("DELETE");
    await page.getByRole("button", { name: "Delete my account and all my data" }).click();
    await expect(seen(page, "account-deleted")).toContainText("You are signed out on this browser");
    expect((await page.request.get("/api/v1/me")).status()).toBe(401);
  });
});

test("a short window (phone on its side, or strong zoom) keeps most of the recipe page readable", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto(`/cook/${M4.recipe(M4.dal)}`);
  await expect(page.getByTestId("start-cooking")).toBeAttached();
  await expectNoSidewaysScroll(page);
  const held = await page.evaluate(() =>
    [...document.querySelectorAll("body *")]
      .filter((e) => ["fixed", "sticky"].includes(getComputedStyle(e).position))
      .reduce((n, e) => n + e.getBoundingClientRect().height, 0));
  expect(held, "pixels of the 360 held by bars").toBeLessThan(120);
});
