import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { existsSync } from "node:fs";

/**
 * Hosted acceptance (docs/105, the automated part of docs/99 section 8). Read-only checks against HOSTED_URL.
 * Run only after the owner authorizes hosting: `HOSTED_URL=https://… pnpm test:e2e:hosted`.
 * A plain-http or local target is refused unless HOSTED_ALLOW_LOCAL=1 (used only to rehearse the suite itself).
 */
const base = process.env.HOSTED_URL ?? "";
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(base);
const memberA = process.env.HOSTED_MEMBER_A_STATE;
const memberB = process.env.HOSTED_MEMBER_B_STATE;
/** The owner-only test (docs/108 section 5) runs with PRIVATE_SITE=true: a signed-out visitor sees only sign-in and the legal pages. */
const privateSite = process.env.HOSTED_PRIVATE_SITE === "1";

test.beforeAll(() => {
  if (local && process.env.HOSTED_ALLOW_LOCAL !== "1") throw new Error("HOSTED_URL is a local address; set HOSTED_ALLOW_LOCAL=1 only to rehearse");
  if (!local) expect(base, "the hosted site must use https").toMatch(/^https:\/\//);
});

/** Words that mean a secret or server-only configuration has leaked into something a browser receives. */
const SECRET_MARKERS = [/service_role/i, /sb_secret_/, /SUPABASE_SERVICE_ROLE/, /postgres(ql)?:\/\/[^"'\s]*@/, /RESEND_API_KEY/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
const STAFF_PAGES = ["/places/review", "/places/review/queue", "/places/review/scoreboard", "/places/menus/testers", "/editor", "/moderation"];
const PRIVATE_API = ["/api/v1/me", "/api/v1/diary", "/api/v1/me/export", "/api/v1/goals"];

async function scanForSecrets(request: APIRequestContext, page: Page, path: string) {
  const res = await page.goto(path);
  expect(res?.status(), `${path} opened`).toBeLessThan(400);
  const html = await page.content();
  const scripts = await page.locator("script[src]").evaluateAll((els) => els.map((e) => (e as HTMLScriptElement).src));
  const bodies = [html];
  for (const src of [...new Set(scripts)].filter((s) => s.startsWith(new URL(base).origin)).slice(0, 40)) bodies.push(await (await request.get(src)).text());
  for (const body of bodies) for (const marker of SECRET_MARKERS) expect(body, `${path}: nothing matching ${marker}`).not.toMatch(marker);
}

test.describe("as a visitor", () => {
  test("health answers ok and says nothing else", async ({ request }) => {
    const res = await request.get("/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  test("owner-only: a signed-out visitor sees only sign-in and the legal pages (HOSTED_PRIVATE_SITE=1)", async ({ request }) => {
    test.skip(!privateSite, "Set HOSTED_PRIVATE_SITE=1 when the site runs with PRIVATE_SITE=true");
    for (const path of ["/", "/discover", "/cook", "/search?q=tofu", "/places/menus", "/today", "/u/anyone"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(307);
      expect(new URL(res.headers()["location"] ?? "", base).pathname, path).toBe("/login");
    }
    for (const path of ["/login", "/privacy", "/terms"]) expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(200);
  });

  test("every page carries the security headers", async ({ request }) => {
    for (const path of ["/", "/discover", "/cook", "/login", "/privacy"]) {
      const res = await request.get(path, { maxRedirects: 5 });
      const h = res.headers();
      expect(h["content-security-policy"], path).toContain("frame-ancestors 'none'");
      expect(h["content-security-policy"], `${path}: no unsafe-eval in production`).not.toContain("unsafe-eval");
      expect(h["x-frame-options"], path).toBe("DENY");
      expect(h["x-content-type-options"], path).toBe("nosniff");
      expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
      if (!local) expect(h["strict-transport-security"], path).toContain("max-age=");
      expect(h["x-powered-by"], path).toBeUndefined();
    }
  });

  test("private data needs a session, and is never cached", async ({ request }) => {
    for (const path of PRIVATE_API) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(401);
      expect(res.headers()["cache-control"] ?? "", path).toContain("no-store");
    }
  });

  test("a write from another site is refused before anything else", async ({ request }) => {
    const res = await request.post("/api/v1/diary/entries", { headers: { Origin: "https://attacker.example", "Content-Type": "application/json" }, data: {} });
    expect([401, 403], "refused").toContain(res.status());
  });

  test("founder and staff pages are closed to a visitor and never indexed", async ({ page, request }) => {
    for (const path of STAFF_PAGES) {
      await page.goto(path);
      // Either the page does not exist in this release, or it says it is for the founder and asks to sign in.
      const main = page.locator("main:visible").first();
      await expect(main, path).toContainText(/couldn.t find that|sign in to continue|sign in/i, { timeout: 20_000 });
      await expect(main, path).not.toContainText(/record your decision|approve this|evidence saved/i);
    }
    for (const path of ["/editor", "/moderation", "/places/menus/testers"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      if (res.status() < 300) expect(res.headers()["x-robots-tag"] ?? "", path).toContain("noindex");
    }
  });

  test("no restaurant research data is shown before publication is approved", async ({ page }) => {
    for (const path of ["/places/menus", "/protein/meals", "/search?q=tofu"]) {
      await page.goto(path);
      const main = page.locator("main:visible").first();
      await expect(main, path).not.toContainText(/unverified preview|founder|not yet checked by/i);
    }
    await page.goto("/discover");
    await expect(page.locator("main:visible").first()).not.toContainText(/\bdemo\b/i);
  });

  test("the privacy notice and terms are reachable", async ({ page }) => {
    for (const path of ["/privacy", "/terms"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }), path).toBeVisible();
    }
  });

  test("no secret reaches the browser", async ({ request, page }) => {
    for (const path of ["/", "/discover", "/cook", "/login"]) await scanForSecrets(request, page, path);
  });

  test("errors are plain: an unknown address, a broken sign-in link and the test fault page show no technical detail", async ({ page, request }) => {
    const res = await page.goto("/this-page-does-not-exist-hosted-check");
    if (privateSite) {
      // Owner-only: every address but sign-in and the legal pages sends a visitor to sign in first.
      await expect(page).toHaveURL(/\/login\?next=/);
    } else {
      expect(res?.status()).toBe(404);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(/couldn.t find that/i);
    }
    await expect(page.locator("body")).not.toContainText(/Error:|at [A-Za-z]+ \(|node_modules|stack/);
    const cb = await request.get("/auth/callback?code=not-a-real-code", { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(cb.status());
    expect(cb.headers()["location"] ?? "").toMatch(/\/login\?error=/);
    // The forced-error page exists only where ALLOW_FAULT_TEST=true, which a hosted site never sets.
    if (!local) {
      await page.goto("/health/fault");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(/couldn.t find that/i);
      await expect(page.locator("body")).not.toContainText("secret-detail-that-must-not-be-shown");
    }
  });

  test("the private beta asks search engines not to index any page", async ({ page }) => {
    for (const path of ["/", "/discover", "/cook", "/login"]) {
      await page.goto(path);
      await expect(page.locator('meta[name="robots"]'), path).toHaveAttribute("content", /noindex/);
    }
  });

  test("an uninvited address gets the same generic answer and no account (opt-in)", async ({ page }) => {
    test.skip(process.env.HOSTED_SIGNIN_CHECK !== "1", "Set HOSTED_SIGNIN_CHECK=1 to submit the sign-in form once");
    await page.goto("/login");
    await page.getByLabel("Email address").fill(`hosted-uninvited-${Date.now()}@example.test`);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(page.getByRole("status").filter({ hasText: "a link is on its way" })).toBeVisible();
  });

  test("sign-in links are limited: the sixth request for one address in ten minutes is refused (opt-in)", async ({ page }, info) => {
    test.skip(process.env.HOSTED_RATE_LIMIT_CHECK !== "1", "Set HOSTED_RATE_LIMIT_CHECK=1 to submit the sign-in form six times");
    // Each visitor address may ask ten times in ten minutes, so one project is enough; a second would only hit that limit.
    test.skip(info.project.name !== "desktop", "Once is enough");
    const email = `hosted-limit-${Date.now()}@example.test`;
    // Earlier sign-ins from this same address count too, so the refusal may come sooner, never later.
    let refusedAt = 0;
    for (let i = 1; i <= 6 && !refusedAt; i++) {
      await page.goto("/login");
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("button", { name: "Email me a sign-in link" }).click();
      const answer = page.getByRole("status").filter({ hasText: /a link is on its way|Too many sign-in links/ });
      await expect(answer, `request ${i}`).toBeVisible();
      if (/Too many/.test((await answer.textContent()) ?? "")) refusedAt = i;
    }
    expect(refusedAt, "refused at the sixth request at the latest, and not the first").toBeGreaterThan(1);
  });

  test("the street map is closed to a signed-out visitor on the owner-only site (HOSTED_PRIVATE_SITE=1)", async ({ request }) => {
    test.skip(!privateSite, "Set HOSTED_PRIVATE_SITE=1 when the site runs with PRIVATE_SITE=true");
    const res = await request.get("/map-data/streets", { headers: { Range: "bytes=0-126" }, maxRedirects: 0 });
    expect(res.status()).toBe(401);
  });
});

test.describe("as a signed-in member (saved sign-in, optional)", () => {
  test.skip(!memberA || !existsSync(memberA), "Set HOSTED_MEMBER_A_STATE to a saved sign-in file (docs/105)");
  test.use({ storageState: memberA ?? undefined });

  test("the member reaches their own pages, and private answers are not cached", async ({ page }) => {
    for (const path of ["/today", "/diary", "/diary/goals", "/saved", "/account"]) {
      await page.goto(path);
      await expect(page, path).not.toHaveURL(/\/login/);
    }
    const me = await page.request.get("/api/v1/me");
    expect(me.status()).toBe(200);
    expect(me.headers()["cache-control"] ?? "").toContain("no-store");
    const exported = await page.request.get("/api/v1/me/export");
    expect(exported.status()).toBe(200);
  });

  test("the street map is our own file, answered in small pieces (HOSTED_MAP=1)", async ({ page }) => {
    test.skip(process.env.HOSTED_MAP !== "1", "Set HOSTED_MAP=1 when the deploy kit switched the map on");
    await page.goto("/today");
    const head = await page.request.get("/map-data/streets", { headers: { Range: "bytes=0-126" } });
    expect(head.status(), "one piece").toBe(206);
    expect((await head.body()).subarray(0, 7).toString("latin1")).toBe("PMTiles");
    const size = Number((head.headers()["content-range"] ?? "").split("/")[1]);
    expect(size, "the whole Boston file is there").toBeGreaterThan(1_000_000);
    const large = await page.request.get("/map-data/streets", { headers: { Range: `bytes=0-${size - 1}` } });
    expect(large.status(), "an oversized request is cut to one piece, not failed").toBe(206);
    expect((await large.body()).length).toBeLessThanOrEqual(4 * 1024 * 1024);
  });

  test("the sign-in cookies are sent only over https and not to other sites", async ({ page, context }) => {
    await page.goto("/today");
    const cookies = (await context.cookies()).filter((c) => /auth-token|vfp_ok/.test(c.name));
    expect(cookies.length, "a saved sign-in has its cookies").toBeGreaterThan(0);
    for (const c of cookies) {
      if (!local) expect(c.secure, `${c.name} is Secure`).toBe(true);
      expect(["Lax", "Strict"], `${c.name} SameSite`).toContain(c.sameSite);
    }
    const ok = cookies.find((c) => c.name === "vfp_ok");
    if (ok) expect(ok.httpOnly, "the eligibility cookie is HttpOnly").toBe(true);
  });

  test("an ordinary member is refused every founder and staff page", async ({ page }) => {
    for (const path of STAFF_PAGES) {
      await page.goto(path);
      await expect(page.locator("main:visible").first(), path).toContainText(/couldn.t find that|not available|is for the founder|doesn.t have (that|the [a-z]+) role/i, { timeout: 20_000 });
    }
  });

  test("two members see two different identities (no shared cache)", async ({ page, browser }) => {
    test.skip(!memberB || !existsSync(memberB), "Set HOSTED_MEMBER_B_STATE for the two-member check");
    await page.goto("/today");
    const meA = await page.request.get("/api/v1/me");
    expect(meA.status(), "member A signed in").toBe(200);
    const a = (await meA.json()).data?.userId as string;
    const other = await browser.newContext({ baseURL: base, storageState: memberB });
    const pageB = await other.newPage();
    await pageB.goto("/today");
    const meB = await pageB.request.get("/api/v1/me");
    expect(meB.status(), "member B signed in").toBe(200);
    const b = (await meB.json()).data?.userId as string;
    await other.close();
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(a).not.toBe(b);
  });
});
