import { defineConfig, devices } from "@playwright/test";

/**
 * Hosted acceptance (docs/105). Runs against an already deployed site named by HOSTED_URL, only after the owner has
 * authorized hosting. It starts no server, opens no database connection and needs no secret: everything is checked
 * over HTTPS as a visitor, or as a member through a saved browser sign-in (HOSTED_MEMBER_A_STATE / _B_STATE) that the
 * owner makes by signing in by hand. It reads only, with one opt-in exception: HOSTED_SIGNIN_CHECK=1 submits the
 * sign-in form once for an uninvited @example.test address, which sends no email on an invite-only site.
 */
const target = process.env.HOSTED_URL;
// Vercel Authentication on all deployments (owner-only test, docs/110): the run passes Vercel's lock with the project's
// "Protection Bypass for Automation" secret, read from the owner's environment and never printed. The checks that
// prove the lock itself holds make their own requests without it (tests/e2e-hosted/owner-only-layers.spec.ts).
const bypass = process.env.HOSTED_BYPASS_SECRET;
if (!target) throw new Error("Set HOSTED_URL to the hosted address, for example https://<name>.vercel.app");
export default defineConfig({
  testDir: "tests/e2e-hosted",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"], ["json", { outputFile: process.env.HOSTED_REPORT ?? "test-results/hosted-acceptance.json" }]],
  use: {
    baseURL: target,
    extraHTTPHeaders: bypass ? { "x-vercel-protection-bypass": bypass, "x-vercel-set-bypass-cookie": "samesitenone" } : undefined,
    trace: "off",
    actionTimeout: 30_000,
    navigationTimeout: 45_000,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH, args: ["--no-sandbox"] }
      : {},
  },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"] } },
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  ],
});
