import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { pool } from "../helpers/db";
import { completeSignIn, expectNoSidewaysScroll } from "../e2e/helpers";

/**
 * Location-first, protein-first Discover (owner directive 30 Nov 2026 18:38 UTC; docs/109 section 3), in real mode as a
 * disposable founder-role account (never the owner's own):
 *  - with no location at all, an area chosen by link or by typing sorts the restaurants by distance;
 *  - "Use my location" works out distances in the browser: no request and no address carries the position;
 *  - location refused or unavailable gives a plain way forward, never a dead end;
 *  - cards show a top protein dish with its basis, or say plainly that no figure is known;
 *  - a restaurant page's "Top protein dishes" shows an average only with its count, or says why there is none;
 *  - a home area is kept on this device only and browsing elsewhere doesn't change it.
 */
test.use({ timezoneId: "America/New_York" });
test.setTimeout(300_000);

let ready = false;
test.beforeAll(async () => {
  ready = (await pool.query("select count(*)::int n from staging.live_catalog_links")).rows[0].n >= 8;
});

async function founder(page: Page) {
  const email = `near-${randomUUID().slice(0, 8)}@example.test`;
  await page.goto("/login?next=%2Fdiscover");
  await completeSignIn(page, email);
  const id = (await pool.query("select id from auth.users where email = $1", [email])).rows[0].id;
  await pool.query("insert into public.role_assignments (user_id, role) values ($1, 'publisher') on conflict do nothing", [id]);
}

const a11y = async (page: Page) => {
  await expectNoSidewaysScroll(page);
  const r = await new AxeBuilder({ page }).include("[data-testid=protein-nearby]").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
};

for (const width of [390, 1280]) {
  test(`browse by area or typed street, with no location permission (${width}px)`, async ({ browser }) => {
    test.skip(!ready, "Needs the real menus loaded and linked");
    const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: [] });
    const page = await context.newPage();
    await founder(page);

    await page.goto("/discover?near=fenway");
    const section = page.getByTestId("protein-nearby");
    await expect(page.getByTestId("near-summary")).toContainText("Fenway & Kenmore");
    const first = page.getByTestId("near-card").first();
    await expect(first.locator(".dist")).toHaveText(/\d\.\d mi/);
    // Every card either names a top protein dish with its basis, or says plainly that none is known.
    for (const card of await page.getByTestId("near-card").all()) {
      const top = await card.getByTestId("near-top").count();
      if (top) await expect(card.getByTestId("near-top")).toContainText(/printed by the restaurant|restaurant's estimate|USDA estimate/);
      else await expect(card.getByTestId("near-top-none")).toContainText("No protein figure");
    }
    await a11y(page);

    // Location refused: a way forward, and the list still works.
    await page.getByTestId("near-me").click();
    await expect(page.getByTestId("near-note")).toContainText(/pick an area or type a street/i);

    // A typed street we list, then something we can't match.
    await page.getByTestId("near-q").fill("Boylston");
    await page.getByTestId("near-go").click();
    await expect(page.getByTestId("near-summary")).toContainText("Boylston");
    await page.getByTestId("near-q").fill("qqqqzz");
    await page.getByTestId("near-q").press("Enter");
    await expect(page.getByTestId("near-note")).toContainText("couldn't match");
    expect(page.url()).not.toContain("q=");

    // Home area: kept on this device; browsing another area doesn't change it.
    await page.locator('[data-testid=near-hoods] [data-hood="back-bay"]').click();
    await page.getByTestId("near-set-home").click();
    await page.locator('[data-testid=near-hoods] [data-hood="cambridge"]').click();
    await expect(page.getByTestId("near-go-home")).toContainText("Back Bay");
    await page.goto("/discover");
    await expect(page.getByTestId("near-summary")).toContainText("Back Bay");
    await expect(section).toBeVisible();
    await context.close();
  });
}

test("use my location: distances are worked out on the device and the position is never sent", async ({ browser }) => {
  test.skip(!ready, "Needs the real menus loaded and linked");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 42.3489, longitude: -71.0951 }, permissions: ["geolocation"] });
  const page = await context.newPage();
  await founder(page);
  const leaks: string[] = [];
  page.on("request", (r) => {
    if (/42\.348|71\.095/.test(`${r.url()} ${r.postData() ?? ""}`)) leaks.push(r.url());
  });
  await page.goto("/discover");
  await page.getByTestId("near-me").click();
  await expect(page.getByTestId("near-summary")).toContainText("your location");
  await expect(page.getByTestId("near-card").first().locator(".dist")).toHaveText(/\d\.\d mi/);
  expect(leaks).toEqual([]);
  expect(page.url()).not.toMatch(/42\.3|71\.0/);
  await context.close();
});

test("outside Boston: a plain message, not an empty list", async ({ browser }) => {
  test.skip(!ready, "Needs the real menus loaded and linked");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 40.7128, longitude: -74.006 }, permissions: ["geolocation"] });
  const page = await context.newPage();
  await founder(page);
  await page.goto("/discover");
  await page.getByTestId("near-me").click();
  await expect(page.getByTestId("near-note")).toContainText("outside the Boston area");
  await expect(page.getByTestId("near-card").first()).toBeVisible();
  await context.close();
});

test("a restaurant's top protein dishes: an average only with its count, unknown never counted as low", async ({ page }) => {
  test.skip(!ready, "Needs the real menus loaded and linked");
  await founder(page);
  await page.goto("/discover");
  const hrefs = await page.locator("[data-testid=near-card] h3 a").evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
  expect(hrefs.length).toBeGreaterThan(5);
  let averages = 0;
  for (const href of hrefs.slice(0, 8)) {
    await page.goto(href);
    const box = page.getByTestId("top-protein");
    await expect(box).toBeVisible();
    const avg = (await page.getByTestId("top-protein-average").textContent()) ?? "";
    expect(avg).toMatch(/from \d+ of \d+ meals|too few for an average|No protein figures|No meals to compare/);
    if (/from \d+ of \d+ meals/.test(avg)) averages += 1;
    if (await page.getByTestId("top-protein-dish").count()) {
      await expect(page.getByTestId("top-protein-dish").first()).toContainText(/\d+ g/);
      await expect(page.getByTestId("top-protein-dish").first()).toContainText(/printed by the restaurant|restaurant's estimate|USDA estimate/);
    } else await expect(page.getByTestId("top-protein-none")).toContainText("Unknown isn");
  }
  expect(averages).toBeGreaterThan(0);
});
