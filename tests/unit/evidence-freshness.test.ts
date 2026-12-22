import { describe, expect, it } from "vitest";
import { DIET_EVIDENCE_DAYS, daysSince, evidenceAge, evidenceExpired, RECHECK_DAYS } from "@/contracts/evidence-freshness";

// docs/08: a restaurant's dietary claim is due for a re-check at 30 days and leaves strict matches at 60.
describe("how long dietary evidence counts", () => {
  const noon = Date.parse("2026-12-01T17:00:00Z");

  it("uses the documented numbers", () => {
    expect([RECHECK_DAYS, DIET_EVIDENCE_DAYS]).toEqual([30, 60]);
  });

  it("counts day 60 and not day 61", () => {
    expect(daysSince("2026-10-02", noon)).toBe(60);
    expect(evidenceExpired("2026-10-02", noon)).toBe(false);
    expect(daysSince("2026-10-01", noon)).toBe(61);
    expect(evidenceExpired("2026-10-01", noon)).toBe(true);
  });

  it("says a re-check is due from day 30", () => {
    expect(evidenceAge("2026-11-02", noon)).toBe("current");
    expect(evidenceAge("2026-11-01", noon)).toBe("due");
  });

  it("turns over at midnight in Boston, not in London", () => {
    // Day 60 is 30 November: still that day at 23:59 in Boston, although it is already 1 December in UTC.
    expect(evidenceExpired("2026-10-01", Date.parse("2026-12-01T04:59:00Z"))).toBe(false);
    expect(evidenceExpired("2026-10-01", Date.parse("2026-12-01T05:01:00Z"))).toBe(true);
  });

  it("counts whole days across the clock change on 1 November", () => {
    expect(daysSince("2026-10-31", Date.parse("2026-11-02T05:30:00Z"))).toBe(2);
  });

  it("treats evidence with no readable date as expired", () => {
    for (const d of [null, undefined, "", "last week"]) expect(evidenceExpired(d, noon)).toBe(true);
  });
});
