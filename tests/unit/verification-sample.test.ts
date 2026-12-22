import { describe, expect, it } from "vitest";
import { drawValidationSample, hardClasses, sampleSize, type SampleCandidate } from "@/contracts/verification-sample";

// Owner decision 28 Nov 2026 17:22 UTC, item 1: at least 10% of the passing records, never fewer than 30, a documented
// and repeatable selection that covers restaurants, menu formats, diet-claim scopes, branches and nutrition sources.
const mk = (i: number, over: Partial<SampleCandidate> = {}): SampleCandidate => ({
  dishId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  placeId: `p${i % 7}`,
  place: ["NAYA", "Cafe Landwer (Back Bay)", "Cafe Landwer (Cleveland Circle)", "Typhoon Asian Bistro", "Pho Pasteur", "Servia", "Thai Basil"][i % 7],
  label: `Dish ${i}`,
  sourceUrls: [i % 7 === 4 ? "https://example.test/menu.pdf" : "https://example.test/menu"],
  dietScope: i % 5 === 0 ? "section_or_menu" : "dish",
  nutrition: i % 3 === 0 ? "published" : "unknown",
  ingredients: i % 4 === 0 ? ["creamy tahini"] : ["rice"],
  ...over,
});

describe("validation sample", () => {
  it("is at least 10% and never fewer than 30, or every meal when there are fewer", () => {
    expect(sampleSize(276)).toBe(30);
    expect(sampleSize(400)).toBe(40);
    expect(sampleSize(12)).toBe(12);
  });

  it("is the same draw every time, whatever order the meals come in", () => {
    const rows = Array.from({ length: 276 }, (_, i) => mk(i));
    const a = drawValidationSample(rows, "seed-1").map((m) => m.dishId);
    const b = drawValidationSample([...rows].reverse(), "seed-1").map((m) => m.dishId);
    expect(a).toEqual(b);
    expect(a).toHaveLength(30);
    expect(drawValidationSample(rows, "seed-2").map((m) => m.dishId)).not.toEqual(a);
  });

  it("covers every restaurant and at least two of each harder class present", () => {
    const rows = Array.from({ length: 276 }, (_, i) => mk(i));
    const s = drawValidationSample(rows, "seed-1");
    expect(new Set(s.map((m) => m.place)).size).toBe(7);
    const multi = new Set(["cafe landwer"]);
    for (const k of ["menu from a PDF", "diet word from a section heading or a whole-menu claim", "nutrition printed by the restaurant", "ingredient wording that may hide something", "one branch of a brand with several branches"])
      expect(s.filter((m) => hardClasses(m, multi).includes(k)).length).toBeGreaterThanOrEqual(2);
    expect(s.every((m) => m.why.length > 0)).toBe(true);
  });
});
