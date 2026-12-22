import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MenuDish, MenuPlace } from "@/contracts/menu-review";
import { dietGroups } from "@/contracts/diet-groups";
import { entryWords, P106_1_VEGETARIAN, scopedExceptionGroups, scopedMenuDryRun, scopedMenuStatement, scopedValidationSample, sharedMenus, statementCountsForVegetarian, statementOnlyClaims, unqualifiedAnimalWords } from "@/contracts/scoped-claims";
import { previewMeals } from "@/contracts/menu-preview";
import { mealFit } from "@/contracts/meal-eligibility";

// Proposals P-106-1 and P-106-2 (docs/106). Invented dishes only; nothing here decides anything.
// These facts were checked on fixed days in November 2026; the clock stays beside them so the 60-day rule never turns the tests red.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-01T17:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

const SRC = "00000000-0000-4000-8000-000000000001";
const SRC2 = "00000000-0000-4000-8000-000000000002";
let n = 0;
const fact = (kind: string, value: Record<string, unknown>, detail = "found", subject: string | null = null, sourceId = SRC) => ({
  factId: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, kind, subject, value, unknown: false, unknownReason: null, status: "submitted", confidence: "high", sourceId,
  checkedOn: "2026-11-28", access: "private_pilot", confirmAs: "transcription", canConfirm: true, canReject: true,
  statuses: { extracted: true, transcriptionConfirmed: false, dietaryVerified: false, nutritionVerified: false, reuseEligible: false, publicationApproved: false },
  machineCheck: { result: "found", detail, pageSavedAt: "2026-11-28T00:00:00Z", at: "2026-11-28T00:00:00Z" },
});
const WHOLE = `A statement covering the whole menu ("all american vegan menu") says it is all vegan; the word is not next to the dish.`;
const dish = (label: string, diet: "whole" | "own" | null, price = "12.00", sourceId = SRC): MenuDish =>
  ({
    dishId: `00000000-0000-4000-9000-${String(++n).padStart(12, "0")}`, label, options: [], estimate: null, corrections: [],
    structure: { type: "complete_meal", parentDishId: null, section: null, portion: null, basis: "source_section", evidence: null },
    facts: [
      fact("menu_item", { listed: true }, "found", null, sourceId),
      fact("price", { usd: price }, "found", null, sourceId),
      ...(diet ? [fact("dietary_status", { claim: "vegan", status: "yes" }, diet === "whole" ? WHOLE : `The word "vegan" appears shortly after the dish name.`, "vegan", sourceId)] : []),
    ],
  }) as unknown as MenuDish;

describe("P-106-1: a whole-menu vegan statement, scoped to what the dish's own entry says", () => {
  it("never reads 'veggie' as egg, and lets a plant word qualify the next word", () => {
    expect(unqualifiedAnimalWords("Signature Veggie Burger")).toEqual([]);
    expect(unqualifiedAnimalWords("Bowl with vegan cheese and oat milk")).toEqual([]);
    expect(unqualifiedAnimalWords("Truffle Mac + Cheese")).toEqual(["cheese"]);
    expect(unqualifiedAnimalWords("Chik'n Bacon Ranch")).toEqual(["bacon", "ranch"]);
  });

  it("a dish whose name names an animal product goes to a person, even on an all-vegan menu", () => {
    expect(scopedMenuStatement(dish("Truffle Mac + Cheese", "whole"), [])).toMatchObject({ outcome: "person" });
    expect(scopedMenuStatement(dish("Organic Strawberry Ice Cream", "whole"), [])).toMatchObject({ outcome: "person" });
  });

  it("listed ingredients count too", () => {
    expect(scopedMenuStatement(dish("Harvest Bowl", "whole"), ["kale", "honey glaze"])).toMatchObject({ outcome: "person", reason: expect.stringContaining("honey") });
  });

  it("a dish with nothing against the statement would qualify; a dish with its own label is not this rule's business", () => {
    expect(scopedMenuStatement(dish("All Hale Kale", "whole"), ["kale", "quinoa"])).toMatchObject({ outcome: "would_qualify" });
    expect(scopedMenuStatement(dish("Vegan Burger", "own"), [])).toBeNull();
    expect(scopedMenuStatement(dish("House Salad", null), [])).toBeNull();
  });

  it("a meal with no listed ingredients drafted cannot qualify: its own entry was never checked (validation, 29 Nov)", () => {
    expect(scopedMenuStatement(dish("Buddha Brunch Bowl", "whole"), [])).toMatchObject({ outcome: "no_ingredients" });
    expect(scopedMenuStatement(dish("Buddha Brunch Bowl", "whole"), ["  "])).toMatchObject({ outcome: "no_ingredients" });
    // A name that already speaks against the statement still goes to a person first.
    expect(scopedMenuStatement(dish("Avocado Bacon Cobb", "whole"), [])).toMatchObject({ outcome: "person" });
  });

  it("the dry run covers vegetarian and vegan whole-menu groups and never egg-free", () => {
    const ds = [dish("All Hale Kale", "whole"), dish("Mac + Cheese", "whole")];
    const rows = ds.map((d) => ({ place: "Test Grill", dish: d, v: { eligibility: { vegetarian: true, vegan: true, egg_free: true } } }));
    const run = scopedMenuDryRun(dietGroups(rows as never), (id) => ({ dish: ds.find((d) => d.dishId === id)!, ingredients: ["kale"] }));
    expect(run.map((x) => x.filter).sort()).toEqual(["vegan", "vegetarian"]);
    // Cheese speaks against vegan, not vegetarian (30 Nov 2026): Mac + Cheese goes to a person only for vegan.
    const by = Object.fromEntries(run.map((x) => [x.filter, x.verdicts.map((v) => v.outcome)]));
    expect(by.vegan).toEqual(["would_qualify", "person"]);
    expect(by.vegetarian).toEqual(["would_qualify", "would_qualify"]);
  });
});

describe("P-106-2: one menu page drafted for several branches", () => {
  const branch = (label: string, dishes: MenuDish[], urls: [string, string][]) =>
    ({ placeId: `00000000-0000-4000-a000-${String(++n).padStart(12, "0")}`, label, dishes, sources: urls.map(([sourceId, url]) => ({ sourceId, url })) }) as unknown as MenuPlace;

  it("counts the dishes both branches share, the ones only one has, and where prices differ", () => {
    const a = branch("Pizza Co (Back Bay)", [dish("Margherita", null, "15.00"), dish("Garlic Knots", null, "6.00"), dish("Kale Salad", null, "11.00")], [[SRC, "https://example.test/menu"]]);
    const b = branch("Pizza Co (East Boston)", [dish("Margherita", null, "14.00"), dish("Garlic knots!", null, "6.00"), dish("Calzone", null, "13.00")], [[SRC, "https://example.test/menu"]]);
    expect(sharedMenus([a, b])).toEqual([
      { url: "https://example.test/menu", branches: [{ placeId: a.placeId, label: a.label, dishes: 3 }, { placeId: b.placeId, label: b.label, dishes: 3 }], sharedDishes: 2, branchOnly: 2, priceDiffers: 1, priceSame: 1 },
    ]);
  });

  it("a page only one restaurant was drafted from, or one with no dishes, is not a shared menu", () => {
    const a = branch("Only One", [dish("Dal", null)], [[SRC, "https://example.test/one"]]);
    const b = branch("Locations Page", [dish("Dal", null, "9.00", SRC2)], [[SRC2, "https://example.test/two"], [SRC, "https://example.test/one-locations"]]);
    expect(sharedMenus([a, b])).toEqual([]);
  });
});

describe("P-106-1 validation sample", () => {
  const v = (id: string, outcome: "would_qualify" | "person") => ({ dishId: id, label: id, outcome, reason: "" });
  it("never draws a meal for a person, at most ten, the same draw whatever the input order", () => {
    const all = [...Array.from({ length: 38 }, (_, i) => v(`q${i}`, "would_qualify")), v("p1", "person"), v("p2", "person"), v("p3", "person")];
    const a = scopedValidationSample(all);
    const b = scopedValidationSample([...all].reverse());
    expect(a).toHaveLength(10);
    expect(a.map((x) => x.dishId)).toEqual(b.map((x) => x.dishId));
    expect(a.some((x) => x.outcome === "person")).toBe(false);
  });
  it("takes every qualifying meal when there are fewer than ten", () => {
    expect(scopedValidationSample([v("a", "would_qualify"), v("b", "person")]).map((x) => x.dishId)).toEqual(["a"]);
  });
});

describe("P-106-1 Option A: plant alternatives versus unresolved animal words (30 Nov 2026)", () => {
  it("names a plant word right before, or the restaurant's own '(less)', as a plant alternative", () => {
    expect(entryWords("vegan steak, organic tempeh bacon, almond parmesan, egg-free mayo, crispy battered fish(less) filets, turkey(less) cutlet")).toEqual({
      alternatives: ["vegan steak", "tempeh bacon", "almond parmesan", "egg-free mayo", "fish(less)", "turkey(less)"],
      unresolved: [],
    });
  });
  it("keeps everything else unresolved, including brand names and a plant word that is not right before", () => {
    expect(entryWords("sunny side up Yo! Egg, Beyond Steak® filet, soy glazed chicken, pepper jack cheese, Tex-Mex beefy crumbles, walnut taco meat").unresolved).toEqual(
      ["egg", "steak", "chicken", "jack", "cheese", "beefy", "meat"],
    );
  });
  it("a meal qualifies only when every animal word on its entry is a named plant version, and says which", () => {
    const d = dish("Kimchi Steak Bowl", "whole");
    const ok = scopedMenuStatement(d, ["bulgogi vegan steak", "kimchi", "brown rice"])!;
    expect(ok.outcome).toBe("would_qualify");
    expect(ok.alternatives).toEqual(["vegan steak"]);
    const no = scopedMenuStatement(dish("Steak Taco", "whole"), ["seasoned carne asada vegan steak", "pepper jack cheese"])!;
    expect(no.outcome).toBe("person");
    expect(no.unresolved).toEqual(["jack", "cheese"]);
    // For vegetarian only meat and fish words speak against it: the same entry qualifies, the turkey(less) one too,
    // and a gravy (often made from meat stock) still goes to a person.
    expect(scopedMenuStatement(dish("Steak Taco", "whole"), ["seasoned carne asada vegan steak", "pepper jack cheese"], "vegetarian")!.outcome).toBe("would_qualify");
    expect(scopedMenuStatement(dish("The Gobbler", "whole"), ["crispy turkey(less) cutlet", "savory gravy"], "vegetarian")!.unresolved).toEqual(["gravy"]);
  });
  it("groups the meals for a person by the word that held them, largest group first", () => {
    const vs = [
      scopedMenuStatement(dish("A Wrap", "whole"), ["house-made ranch", "pepper jack cheese"])!,
      scopedMenuStatement(dish("B Bowl", "whole"), ["blue cheese"])!,
      scopedMenuStatement(dish("C Bowl", "whole"), ["tofu"])!,
    ];
    expect(scopedExceptionGroups(vs)).toEqual([
      { word: "cheese", meals: ["A Wrap", "B Bowl"] },
      { word: "jack", meals: ["A Wrap"] },
      { word: "ranch", meals: ["A Wrap"] },
    ]);
  });
});

describe("P-106-1 for vegetarian (owner decision 1, 30 Nov 2026, A-1130-1838)", () => {
  const nlvg = (label: string) => ({ ...dish(label, "whole"), label });
  it("counts a statement-only meal for vegetarian only at a listed restaurant, only when nothing on its entry speaks against it", () => {
    expect(statementCountsForVegetarian("Next Level Veggie Grill", nlvg("Avocado Bacon Cobb"), ["organic tempeh bacon", "avocado", "blue cheese"])).toBe(true);
    expect(statementCountsForVegetarian("Next Level Veggie Grill", nlvg("Pan Seared Salmon"), ["pan-seared Oshi salmon", "teriyaki"])).toBe(false);
    expect(statementCountsForVegetarian("Next Level Veggie Grill", nlvg("Sonoran Bowl"), ["plant-based meat", "beans"])).toBe(true);
    expect(statementCountsForVegetarian("Next Level Veggie Grill", nlvg("Tejano Taco"), ["beefy crumbles", "meat"])).toBe(false);
    expect(statementCountsForVegetarian("Some Other Vegan Place", nlvg("Avocado Bacon Cobb"), ["organic tempeh bacon"])).toBe(false);
    expect(statementCountsForVegetarian("Next Level Veggie Grill", nlvg("Plain Bowl"), [])).toBe(false);
  });
  it("is reversible: a paused policy counts nothing", () => {
    expect(statementCountsForVegetarian("Next Level Veggie Grill", nlvg("Avocado Bacon Cobb"), ["organic tempeh bacon"], { ...P106_1_VEGETARIAN, state: "paused" })).toBe(false);
  });
  it("records its approval and a passing sample with no material defect", () => {
    expect(P106_1_VEGETARIAN.approval).toBe("A-1130-1838");
    expect(P106_1_VEGETARIAN.sample).toMatchObject({ size: 10, result: "pass", materialDefects: 0 });
  });
});

describe("a whole-menu statement is never vegan or egg-free where meals are shown (owner, 1 Dec 2026, A-1201-1449)", () => {
  const withIngredients = (d: MenuDish, items: string[]) =>
    ({ ...d, facts: [...d.facts, fact("listed_ingredients", { items })] }) as unknown as MenuDish;
  it("keeps a statement-only meal vegetarian at most, and only under P-106-1", () => {
    const cobb = withIngredients({ ...dish("Avocado Bacon Cobb", "whole"), label: "Avocado Bacon Cobb" }, ["organic tempeh bacon", "avocado"]);
    expect(statementOnlyClaims("Next Level Veggie Grill", cobb, ["organic tempeh bacon", "avocado"])).toEqual({ vegan: null, vegetarian: "yes" });
    expect(statementOnlyClaims("Another Place", cobb, ["organic tempeh bacon"])).toEqual({ vegan: null, vegetarian: null });
    // A dish-level word is left as it is.
    expect(statementOnlyClaims("Next Level Veggie Grill", dish("Tofu Bowl", "own"), [])).toBeNull();
  });
  it("the meal list shows it as vegetarian, and the vegan and egg-free filters do not admit it", () => {
    const cobb = withIngredients({ ...dish("Avocado Bacon Cobb", "whole"), label: "Avocado Bacon Cobb" }, ["organic tempeh bacon", "avocado"]);
    const own = dish("Tofu Bowl", "own");
    const place = { placeId: "p", label: "Next Level Veggie Grill", sources: [], dishes: [cobb, own] } as unknown as MenuPlace;
    const meals = previewMeals(place);
    const m = meals.find((x) => x.label === "Avocado Bacon Cobb")!;
    expect(m.diet).toBe("vegetarian_stated");
    expect(m.evidence.veganClaim).toBeNull();
    expect(mealFit(m.evidence, { diet: "vegan", exclusions: [] } as never).status).not.toBe("eligible");
    expect(mealFit(m.evidence, { diet: "vegetarian", exclusions: ["egg"] } as never).status).not.toBe("eligible");
    expect(mealFit(m.evidence, { diet: "vegetarian", exclusions: [] } as never).status).toBe("eligible");
    // A dish with its own "vegan" word keeps it.
    expect(meals.find((x) => x.label === "Tofu Bowl")!.diet).toBe("vegan_stated");
  });
});
