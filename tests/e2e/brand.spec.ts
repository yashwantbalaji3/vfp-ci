import { expect, test } from "@playwright/test";
import { expectNoSidewaysScroll } from "./helpers";

/**
 * Plate Postcard branding (owner 2 Dec 2026, A-1202-2233): the owner's wordmark in the header on phones and wide
 * screens, page titles and social previews that carry the name, and the owner's icons for browser tabs, home screens
 * and the app manifest. Logos keep their own proportions (never stretched) and the old name is gone from the screen.
 */
const NAME = "Plate Postcard";

async function wordmarkRatio(page: import("@playwright/test").Page) {
  const logo = page.locator(".brand-mark:visible").first();
  await expect(logo).toHaveAttribute("alt", NAME);
  // Loaded from the site's own files, and drawn at the file's proportions (3:1).
  const info = await logo.evaluate((el: HTMLImageElement) => ({ ok: el.complete && el.naturalWidth > 0, w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height, nw: el.naturalWidth, nh: el.naturalHeight }));
  expect(info.ok).toBe(true);
  expect(Math.abs(info.w / info.h - info.nw / info.nh)).toBeLessThan(0.02);
  return info;
}

for (const width of [320, 390, 1280]) {
  test(`the header shows the Plate Postcard wordmark at ${width} px, undistorted`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/discover");
    const info = await wordmarkRatio(page);
    expect(info.h).toBeGreaterThanOrEqual(40);
    await expect(page.locator("body")).not.toContainText("Vegetarian Food Platform");
    await expectNoSidewaysScroll(page);
  });
}

test("titles, social previews and icons carry the new name", async ({ page, request }) => {
  await page.goto("/protein");
  await expect(page).toHaveTitle(`Protein Explorer · ${NAME}`);
  await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute("content", NAME);
  const og = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(og).toBeTruthy();
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#0f4e2e");

  for (const path of ["/favicon.ico", "/icon.png", "/apple-icon.png", "/opengraph-image.png", "/brand/plate-postcard-icon-512.png"]) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(200);
  }
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(manifestHref).toBeTruthy();
});

test("the web app manifest names Plate Postcard and lists the owner's icons", async ({ request }) => {
  const r = await request.get("/manifest.webmanifest");
  expect(r.status()).toBe(200);
  const m = await r.json();
  expect(m.name).toBe(NAME);
  expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(["192x192", "512x512"]);
});
