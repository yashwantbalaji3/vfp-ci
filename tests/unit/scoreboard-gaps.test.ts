import { describe, expect, it } from "vitest";
import { HOODS } from "@/contracts/neighbourhoods";
import { areaGaps, scoreAreas, type AreaScore, type ScoreMeal } from "@/contracts/scoreboard";

const base: AreaScore = {
  hood: HOODS[0],
  listings: 100,
  identityVerified: 0,
  identityCorroborated: 0,
  singleSource: 0,
  directoryCuisines: 10,
  researchedRestaurants: 0,
  vegRelevantRestaurants: 0,
  independentVegRestaurants: 0,
  meals: 0,
  sourceMatched: 0,
  eligible: { vegetarian: 0, vegan: 0, egg_free: 0 },
  sourceExceptions: 0,
  dietExceptions: 0,
  printedProtein: 0,
  estimatedProtein: 0,
  unknownProtein: 0,
  memberEligible: 0,
  memberVisible: 0,
  menuCuisines: 0,
  oldestSource: null,
  level: "directory_only",
  memberEligibleRestaurants: 0,
  restaurants: [],
};
const now = new Date("2026-11-29T12:00:00Z");

describe("why an area has no meals for members (sprint 29 Nov 2026, 3.5)", () => {
  it("names the earliest missing stage, never a later one", () => {
    expect(areaGaps({ ...base, listings: 0 }, now).map((g) => g.stage)).toEqual(["directory"]);
    expect(areaGaps(base, now).map((g) => g.stage)).toEqual(["research"]);
    expect(areaGaps({ ...base, researchedRestaurants: 2, meals: 20 }, now).map((g) => g.stage)).toEqual(["source"]);
    expect(areaGaps({ ...base, researchedRestaurants: 2, meals: 20, sourceMatched: 20 }, now).map((g) => g.stage)).toEqual(["diet"]);
  });

  it("an area below the threshold still says the diet review and inclusion are missing", () => {
    const a = { ...base, researchedRestaurants: 2, meals: 20, sourceMatched: 20, eligible: { vegetarian: 8, vegan: 3, egg_free: 0 }, independentVegRestaurants: 1 };
    const g = areaGaps(a, now);
    expect(g.map((x) => x.stage)).toEqual(["threshold", "review"]);
    expect(g[0].words).toBe("1 of 3 independent restaurants with at least 3 vegetarian meals.");
    expect(g[0].next).toBe("Research 2 more restaurants with labelled menus here.");
  });

  it("an area meeting the threshold with eligible meals waits only on inclusion", () => {
    const a = { ...base, researchedRestaurants: 4, meals: 60, sourceMatched: 60, eligible: { vegetarian: 30, vegan: 10, egg_free: 5 }, independentVegRestaurants: 3, memberEligible: 12 };
    expect(areaGaps(a, now).map((g) => g.stage)).toEqual(["inclusion"]);
    expect(areaGaps({ ...a, memberVisible: 12 }, now)).toEqual([]);
  });

  it("reports an old saved menu whatever the other stages say", () => {
    const g = areaGaps({ ...base, researchedRestaurants: 1, meals: 5, oldestSource: "2026-07-01T00:00:00Z" }, now);
    expect(g.map((x) => x.stage)).toEqual(["source", "freshness"]);
    expect(g[1].words).toBe("The oldest saved menu here is 151 days old.");
  });
});

describe("researched, diet-supported and member-eligible restaurants (owner, 29 Nov 23:40 UTC, item 6)", () => {
  const hood = HOODS[0];
  const area = hood.areaPrefixes[0];
  const meal = (place: string, i: number, veg: boolean, source: "A" | "B" = "A"): ScoreMeal => ({
    place, placeId: place, area, cuisines: [], retrievedAt: "2026-11-20T00:00:00Z", autoMatched: true, founderReviewed: false, memberEligible: false, included: false,
    v: {
      source, nutrition: "unknown", eligibility: { vegetarian: false, vegan: false, egg_free: false },
      diet: { vegetarian: { outcome: veg ? "candidate" : "B" }, vegan: { outcome: "B" }, egg_free: { outcome: "B" } },
    } as never,
  });
  it("says why each researched restaurant does or doesn't count, and a second branch of a brand never counts twice", () => {
    const meals = [
      ...[0, 1, 2, 3].map((i) => meal("Green Bowl", i, true)),
      ...[0, 1, 2].map((i) => meal("Cafe X (Back Bay)", i, true)),
      ...[0, 1, 2].map((i) => meal("Cafe X (Fenway)", i, true)),
      ...[0, 1].map((i) => meal("Taqueria", i, true)),
      ...[0, 1, 2].map((i) => meal("Steak House", i, false)),
      ...[0, 1, 2].map((i) => meal("Image Menu", i, true, "B")),
      ...[0, 1, 2].map((i) => ({ ...meal("All Vegan Grill", i, true), menuStatementOnly: true })),
    ];
    const a = scoreAreas([], meals).find((x) => x.hood.key === hood.key)!;
    expect(a.researchedRestaurants).toBe(7);
    expect(a.independentVegRestaurants).toBe(2);
    const why = Object.fromEntries(a.restaurants.map((r) => [r.place, [r.counts, r.why]]));
    expect(why["Green Bowl"][0]).toBe(true);
    expect([why["Cafe X (Back Bay)"][0], why["Cafe X (Fenway)"][0]].sort()).toEqual([false, true]);
    expect(why["Taqueria"]).toEqual([false, "Only 2 of the 3 labelled vegetarian meals needed"]);
    expect(why["Steak House"]).toEqual([false, "No meal whose menu says vegetarian or vegan"]);
    expect(why["Image Menu"]).toEqual([false, "No meal matched to the saved menu yet"]);
    expect(why["All Vegan Grill"]).toEqual([false, "3 meals rest only on a whole-menu statement and their own entry has a word against it"]);
    expect(a.memberEligibleRestaurants).toBe(0);
  });
});
