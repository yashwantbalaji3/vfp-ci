import { defineConfig, devices } from "@playwright/test";

/**
 * Cross-browser run (backlog P1-3): the core member journeys on the Safari engine (WebKit, iPhone size) and Firefox,
 * against the local production build and local Supabase with demo data only, like the main browser suite.
 * Runs in the public CI copy (.github/workflows/cross-browser.yml), where the two browsers are installed; this cloud
 * workspace has Chromium only. WebKit is the closest automated stand-in for Safari, not Safari itself: a short manual
 * Safari pass on a real iPhone stays part of the release gate (docs/72).
 */
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: [
    "one-member-journey.spec.ts",
    "r1-journeys.spec.ts",
    "m3-diary.spec.ts",
    "m4-cooking.spec.ts",
    "m5-social.spec.ts",
    "map11-map.spec.ts",
    "mobile-bottom-nav.spec.ts",
    "legal-pages.spec.ts",
    "auth-and-cache.spec.ts",
    "n4-protein-journey.spec.ts",
    "first-visit-and-city.spec.ts",
  ],
  fullyParallel: false,
  globalSetup: "./tests/global/setup.ts",
  globalTeardown: "./tests/global/teardown.ts",
  workers: 1,
  timeout: 90_000,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3000", trace: "off", screenshot: "only-on-failure" },
  projects: [
    { name: "webkit-iphone", use: { ...devices["iPhone 14"] } },
    {
      name: "firefox-desktop",
      use: {
        ...devices["Desktop Firefox"],
        // CI machines have no graphics card, and Firefox refuses software WebGL by default, so the map could never
        // draw there. Real visitors' Firefox uses their graphics card; this only lets the test machine draw the map.
        // Headless Firefox on CI has no screen buffer, and its software renderer crashed pages there ("RenderCompositorSWGL
        // failed mapping default framebuffer", then the page process exits). In CI it runs with a window on a virtual screen
        // (xvfb-run in the workflow) instead.
        headless: !process.env.CI,
        launchOptions: { firefoxUserPrefs: { "webgl.force-enabled": true } },
      },
    },
  ],
  webServer: {
    command: "pnpm start --port 3000",
    url: "http://localhost:3000/health",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
