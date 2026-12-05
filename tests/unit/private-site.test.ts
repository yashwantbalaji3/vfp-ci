import { describe, expect, it } from "vitest";
import { PRIVATE_SITE_OPEN } from "@/config/private-site";

describe("owner-only hosted test: what a signed-out visitor may open (docs/108 section 5)", () => {
  it("opens only sign-in, the legal pages and the health check", () => {
    for (const p of ["/login", "/auth/callback", "/auth/signout", "/privacy", "/terms", "/health", "/health/fault", "/icon.svg"]) expect(PRIVATE_SITE_OPEN.test(p), p).toBe(true);
  });
  it("closes everything else, including look-alike addresses", () => {
    for (const p of ["/", "/discover", "/today", "/places/menus", "/api/v1/diary", "/loginx", "/privacy-other", "/u/anyone", "/search", "/auth/other"]) expect(PRIVATE_SITE_OPEN.test(p), p).toBe(false);
  });
});
