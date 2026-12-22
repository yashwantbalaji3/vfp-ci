import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { completeSignIn, expectNoSidewaysScroll } from "./helpers";

/**
 * "Hide numbers" (R-G, docs/05; backlog P1-5): a member can keep logging without seeing protein, calories or goal
 * grams in Today, the diary and the week. Nothing is deleted; turning it off brings every number back. The setting is
 * private: another member's diary is unaffected. Local production build and local Supabase only.
 */
test.use({ timezoneId: "America/New_York", viewport: { width: 375, height: 760 } });

const email = (label: string) => `hide-${label}-${randomUUID().slice(0, 8)}@example.test`;

async function signIn(page: Page, path: string, who: string) {
  await page.goto(`/login?next=${encodeURIComponent(path)}`);
  await completeSignIn(page, who);
  await expect(page).toHaveURL(new RegExp(path.split("?")[0]));
}
async function logOwnFood(page: Page, name: string, protein: string, kcal: string) {
  await page.goto("/diary/custom");
  await page.getByLabel("What was it?").fill(name);
  await page.getByLabel("Protein (g)", { exact: true }).fill(protein);
  await page.getByLabel("Calories (kcal)", { exact: true }).fill(kcal);
  await page.getByRole("button", { name: "Add to diary" }).click();
  await expect(page.getByTestId("diary-flash")).toHaveText("Added to your diary.");
}
async function expectAccessible(page: Page) {
  await page.waitForLoadState("networkidle");
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

test("hide numbers, keep logging, then show them again; another member is unaffected", async ({ page, browser }) => {
  const who = email("a");
  await signIn(page, "/diary/goals", who);
  await page.getByLabel(/protein.*day/i).first().fill("90");
  await page.getByRole("button", { name: /save/i }).first().click();
  await expect(page.getByTestId("goals-saved")).toBeVisible();
  await logOwnFood(page, "Tofu scramble test", "31", "420");

  // Numbers shown by default.
  await expect(page.getByTestId("day-protein")).toContainText("31");
  await expect(page.getByTestId("day-kcal")).toContainText("420");

  // Hide them.
  await page.goto("/diary/goals");
  await expect(page.getByTestId("hide-numbers-state")).toHaveText("Numbers are shown.");
  await page.getByTestId("hide-numbers-toggle").click();
  await expect(page.getByTestId("numbers-saved")).toContainText("hidden");
  await expect(page.getByTestId("hide-numbers-state")).toHaveText("Numbers are hidden.");
  await expectAccessible(page);

  for (const path of ["/diary", "/today", "/diary/week"]) {
    await page.goto(path);
    await expect(page.getByTestId("numbers-hidden-note").first()).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text, `${path} shows no intake numbers`).not.toMatch(/\b31\s*g\b|\b420\s*kcal\b|\b90\s*g\b|protein to go/i);
    await expectNoSidewaysScroll(page);
  }
  await page.goto("/diary");
  await expect(page.getByTestId("day-summary")).toHaveAttribute("data-numbers", "hidden");
  await expect(page.getByTestId("day-summary")).toContainText("1 item logged");
  await expect(page.getByTestId("diary-entry")).toContainText("Tofu scramble test");
  await expectAccessible(page);

  // Logging still works while hidden.
  await logOwnFood(page, "Lentil soup test", "18", "300");
  await expect(page.getByTestId("day-summary")).toContainText("2 items logged");

  // A second member still sees their own numbers.
  const other = await browser.newContext({ timezoneId: "America/New_York" });
  const p2 = await other.newPage();
  await signIn(p2, "/diary", email("b"));
  await logOwnFood(p2, "Bean burrito test", "22", "510");
  await expect(p2.getByTestId("day-protein")).toContainText("22");
  await other.close();

  // Show them again: nothing was lost.
  await page.goto("/diary/goals#numbers");
  await page.getByTestId("hide-numbers-toggle").click();
  await expect(page.getByTestId("numbers-saved")).toContainText("shown again");
  await page.goto("/diary");
  await expect(page.getByTestId("day-protein")).toContainText("49");
  await expect(page.getByTestId("day-kcal")).toContainText("720");
});
