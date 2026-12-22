import { describe, expect, it } from "vitest";
import { BRAND_REFERENCES, REFERENCE_NEVER, referenceFor } from "@/contracts/brand-menus";

// Owner decision 30 Nov 2026 10:34 UTC, item 2: a brand menu is reference evidence for names, ingredients and allergens only.
describe("brand menu references", () => {
  it("finds NAYA's brand menu for the Fenway and Summer Street branches by address, and nothing for other addresses", () => {
    expect(referenceFor("1375 Boylston St", "02215")?.brand).toBe("NAYA");
    expect(referenceFor("95  summer st", "02110")?.brand).toBe("NAYA");
    expect(referenceFor("41 Bond St", "02472")).toBeNull();
    expect(referenceFor("1375 Boylston St", "02116")).toBeNull();
  });
  it("never stands for price, availability or nutrition at a branch, and keeps every source version", () => {
    expect([...REFERENCE_NEVER]).toEqual(["availability at the branch", "price at the branch", "nutrition at the branch"]);
    for (const b of BRAND_REFERENCES) {
      expect(b.versions.length).toBeGreaterThanOrEqual(2);
      expect(b.versions.map((v) => v.savedAt)).toEqual([...b.versions.map((v) => v.savedAt)].sort());
      for (const x of b.branches) expect(x.evidence.length).toBeGreaterThan(0);
    }
  });
});
