import { describe, expect, it } from "vitest";
import { HOODS } from "@/contracts/neighbourhoods";
import type { PreviewMeal, ProteinBasis } from "@/contracts/menu-preview";
import { averageWords, comparable, findOrigin, hoodOrigin, nearbyCard, nearestHood, orderFrom, proteinAverage, staleDays, topProtein } from "@/contracts/protein-discovery";

function meal(label: string, basis: ProteinBasis, low: number | null, high = low, extra: Partial<PreviewMeal> = {}): PreviewMeal {
  return {
    dishId: `00000000-0000-4000-8000-${String(label.length).padStart(12, "0")}`,
    placeId: "p",
    label,
    section: null,
    diet: "vegetarian_stated",
    excluded: null,
    evidence: {} as PreviewMeal["evidence"],
    protein: { basis, low, high, sortValue: low, words: "", portion: null, usda: null, unknownReason: null },
    kcal: null,
    priceUsd: null,
    historicalPrice: null,
    sourceUrl: null,
    checkedOn: "2026-11-20",
    confirmed: false,
    confirmedAutomatically: false,
    machine: { found: 0, notFound: 0, notChecked: 0, boundedByNextDish: 0 },
    autoChecks: [],
    exceptions: [],
    ...extra,
  };
}

describe("average known protein per meal", () => {
  it("averages the restaurant's own figures, shows the count, and leaves unknowns out (never zero)", () => {
    const a = proteinAverage([meal("A", "published", 30), meal("B", "published", 20), meal("C", "restaurant_estimate", 10), meal("D", "unknown", null)]);
    expect(a).toMatchObject({ kind: "average", source: "restaurant", grams: 20, used: 3, eligible: 4, incomplete: true });
    expect(averageWords(a)).toContain("from 3 of 4 meals");
  });

  it("never mixes the restaurant's figures with USDA estimates", () => {
    const a = proteinAverage([meal("A", "published", 40), meal("B", "usda_range", 10, 14), meal("C", "usda_range", 20, 24), meal("D", "usda_range", 30, 34)]);
    expect(a).toMatchObject({ kind: "average", source: "usda", used: 3, published: 0, estimated: 3, grams: 22 });
    expect(averageWords(a)).toContain("USDA estimates");
  });

  it("gives no average below the minimum: too few known figures, or under half the meals", () => {
    expect(proteinAverage([meal("A", "published", 30), meal("B", "published", 20)]).kind).toBe("too_few");
    const many = [meal("A", "published", 30), meal("B", "published", 20), meal("C", "published", 25), ...["D", "E", "F", "G"].map((l) => meal(l, "unknown", null))];
    expect(proteinAverage(many)).toEqual({ kind: "too_few", known: 3, eligible: 7 });
    expect(proteinAverage([meal("A", "unknown", null)])).toEqual({ kind: "none", eligible: 1 });
  });

  it("leaves out figures for a set weight, count or one of several sizes", () => {
    expect(comparable(meal("A", "published", 12, 12, { protein: { basis: "published", low: 12, high: 12, sortValue: 12, words: "", portion: "4 oz", usda: null, unknownReason: null } }))).toBe(false);
    expect(comparable(meal("A", "published", 12, 12, { protein: { basis: "published", low: 12, high: 12, sortValue: 12, words: "", portion: "Small", usda: null, unknownReason: null } }))).toBe(false);
    expect(comparable(meal("A", "published", 12, 12, { protein: { basis: "published", low: 12, high: 12, sortValue: 12, words: "", portion: "One Size", usda: null, unknownReason: null } }))).toBe(true);
  });
});

describe("top protein dish and cards", () => {
  it("ranks by the low end of a range, and unknown never ranks", () => {
    expect(topProtein([meal("Range", "published_range", 18, 40), meal("Fixed", "published", 25), meal("Unknown", "unknown", null)])?.label).toBe("Fixed");
    expect(topProtein([meal("Unknown", "unknown", null)])).toBeNull();
  });

  it("builds a card with an honest alternative when no protein is known, and a stale-menu note", () => {
    const place = { slug: "x", name: "X", street: "1 Main St", area: "Fenway", lat: 42.35, lon: -71.09, cuisines: [] };
    const c = nearbyCard(place, [meal("A", "unknown", null, null, { priceUsd: "12", checkedOn: "2026-01-01" }), meal("B", "unknown", null, null, { priceUsd: "16" })], new Map(), Date.parse("2026-11-30"));
    expect(c.top).toBeNull();
    expect(c.averageText).toBe("No protein figures on this menu yet");
    expect(c.price).toBe("$12 to $16");
    expect(c.staleDays).toBeGreaterThan(90);
  });
});

describe("where to look from", () => {
  it("works with no location: an area, a street or a restaurant we list", () => {
    const places = [{ name: "Cafe Landwer", street: "653 Boylston St", lat: 42.35, lon: -71.078 }];
    expect(findOrigin("fenway", places)?.hoodKey).toBe("fenway");
    expect(findOrigin("boylston", places)).toMatchObject({ kind: "place", lat: 42.35 });
    expect(findOrigin("nowhere at all", places)).toBeNull();
    expect(findOrigin("a", places)).toBeNull();
  });

  it("orders by distance from the chosen point, or by top protein with none", () => {
    const rows = [
      { name: "Far", lat: 42.37, lon: -71.04, topGrams: 40 },
      { name: "Near", lat: 42.349, lon: -71.095, topGrams: 10 },
    ];
    expect(orderFrom(rows, hoodOrigin(HOODS[0])).map((r) => r.name)).toEqual(["Near", "Far"]);
    expect(orderFrom(rows, null).map((r) => r.name)).toEqual(["Far", "Near"]);
  });

  it("knows when a position is outside the twelve areas", () => {
    expect(nearestHood({ lat: 42.349, lon: -71.095 })?.key).toBe("fenway");
    expect(nearestHood({ lat: 40.71, lon: -74.0 })).toBeNull();
  });

  it("says a menu is stale only after 60 days", () => {
    const now = Date.parse("2026-11-30");
    expect(staleDays("2026-11-01", now)).toBeNull();
    expect(staleDays("2026-10-01", now)).toBeNull(); // day 60
    expect(staleDays("2026-09-30", now)).toBe(61);
    expect(staleDays(null, now)).toBeNull();
  });
});
