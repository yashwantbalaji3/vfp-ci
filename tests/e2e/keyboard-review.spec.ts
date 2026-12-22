import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { VENUE, completeSignIn } from "./helpers";

/**
 * Keyboard only (backlog P1-2, M5-F1 "keyboard-only browser test for writing a review"): a member writes and saves a
 * review without a mouse. Every control the keyboard reaches shows a visible focus indicator (WCAG 2.4.7), the
 * rating is chosen with the arrow keys, and the saved review is the one typed. This does not replace the manual
 * screen-reader pass, which stays a release-gate item (docs/72).
 */
test.use({ timezoneId: "America/New_York", viewport: { width: 390, height: 844 } });

async function focusVisible(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { tag: "body", visible: false };
    // A styled radio may draw its ring on its label (:focus-within) instead of on the hidden input itself.
    const shows = (x: Element | null) => {
      if (!x) return false;
      const s = getComputedStyle(x);
      return (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none";
    };
    const outline = shows(el) || (el instanceof HTMLInputElement && shows(el.closest("label")));
    const ring = false;
    return { tag: `${el.tagName.toLowerCase()}${el.getAttribute("name") ? `[name=${el.getAttribute("name")}]` : ""}`, visible: outline || ring };
  });
}

/** Presses Tab until the focused element matches, checking the focus ring on every stop. */
async function tabTo(page: Page, match: (tag: string) => boolean, max = 60) {
  const trail: string[] = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const f = await focusVisible(page);
    trail.push(f.tag);
    if (f.tag === "body") continue; // focus passed through the page edge (browser UI); not a stop on the page
    expect(f.visible, `focus is visible on ${f.tag}`).toBe(true);
    if (match(f.tag)) return f.tag;
  }
  throw new Error(`never reached the control by keyboard; focus went: ${trail.join(" ")}`);
}

test("write and save a review with the keyboard only", async ({ page }) => {
  await page.goto(`/login?next=${encodeURIComponent(`/review?kind=venue&id=${VENUE.central}`)}`);
  await completeSignIn(page, `kbd-${randomUUID().slice(0, 8)}@example.test`);
  await expect(page).toHaveURL(/\/review\?kind=venue/);
  // Start from the page heading: clicking plain text gives the page keyboard focus there (in CI the document itself
  // may not have focus yet after the sign-in redirect, and Tab would then stay outside the page).
  await page.locator("main h1").first().click();

  await tabTo(page, (t) => t === "input[name=rating]");
  // Space picks the first rating; arrow keys move within the group: three steps right is "4".
  await page.keyboard.press("Space");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(page.locator('input[name="rating"]:checked')).toHaveValue("4");

  await tabTo(page, (t) => t.startsWith("textarea"));
  await page.keyboard.type("Typed with the keyboard only.");
  await tabTo(page, (t) => t === "input[name=audience]");
  await expect(page.locator('input[name="audience"]:checked')).toHaveValue("private");
  await tabTo(page, (t) => t === "button");
  // The first button after the audience choices is Save review.
  await expect(page.locator(":focus")).toHaveText(/Save review/);
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/venues/${VENUE.central}`));
  await page.goto(`/review?kind=venue&id=${VENUE.central}`);
  await expect(page.locator('input[name="rating"]:checked')).toHaveValue("4");
  await expect(page.locator("textarea")).toHaveValue("Typed with the keyboard only.");
});
