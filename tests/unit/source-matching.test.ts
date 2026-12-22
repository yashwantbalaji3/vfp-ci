import { describe, expect, it } from "vitest";
import type { MenuDish, MenuPlace } from "@/contracts/menu-review";
import { autoMatch, batchSampleSize, mealFingerprint, policyActive, RULE_VERSION, type SourceMatchingState } from "@/contracts/source-matching";
import { dietGroups, groupWorkload, wordingOf } from "@/contracts/diet-groups";
import { exceptionGroups, settleOf, verifyDish } from "@/contracts/verification";
import { sourceReview } from "@/contracts/review-queue";

// Automatic source matching, transcription only (owner decision 29 Nov 2026 02:42 UTC). Invented dishes only.

const SRC = "00000000-0000-4000-8000-000000000001";
const place = {
  placeId: "00000000-0000-4000-8000-0000000000aa", label: "Test Kitchen", area: "back_bay", city: "Boston", placeFacts: [], dishes: [],
  sources: [{ sourceId: SRC, url: "https://example.test/menu", host: "example.test", kind: "restaurant_site", publisher: "Test", retrievedAt: "2026-11-28T00:00:00Z", access: "private_pilot" }],
} as unknown as MenuPlace;
let n = 0;
const fact = (kind: string, value: Record<string, unknown>, detail = "found", subject: string | null = null, result: "found" | "not_found" = "found") => ({
  factId: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, kind, subject, value, unknown: false, unknownReason: null, status: "submitted", confidence: "high", sourceId: SRC,
  checkedOn: "2026-11-28", access: "private_pilot", confirmAs: "transcription", canConfirm: true, canReject: true,
  statuses: { extracted: true, transcriptionConfirmed: false, dietaryVerified: false, nutritionVerified: false, reuseEligible: false, publicationApproved: false },
  machineCheck: { result, detail, pageSavedAt: "2026-11-28T00:00:00Z", at: "2026-11-28T00:00:00Z" },
});
const dish = (label: string, extra: ReturnType<typeof fact>[]): MenuDish => ({
  dishId: `00000000-0000-4000-9000-${String(++n).padStart(12, "0")}`, label, structure: { type: "complete_meal", parentDishId: null, section: null, portion: null, basis: "source_section", evidence: null },
  options: [], estimate: null, corrections: [], facts: [fact("menu_item", { listed: true }), fact("price", { usd: "12.00" }), ...extra],
}) as unknown as MenuDish;
const vegLabel = (detail = `The word "vegetarian" appears shortly after the dish name.`) => fact("dietary_status", { claim: "vegetarian", status: "yes" }, detail, "vegetarian");
const state = (over: Partial<SourceMatchingState> = {}, fps: string[] = []): SourceMatchingState => ({
  policy: { state: "active", ruleVersion: RULE_VERSION, approval: "A-1129-0242", note: "n", at: "2026-11-29T03:00:00Z" },
  samples: [{ seed: "s1", ruleVersion: RULE_VERSION, places: ["Test Kitchen"], fingerprints: fps, meals: 30, facts: 98, materialDefects: 0, minorMismatches: 0, result: "pass", report: "r", at: "2026-11-29T03:00:00Z" }],
  holds: [],
  ...over,
});
const NOW = Date.parse("2026-11-28T12:00:00Z");

describe("evidence fingerprint", () => {
  it("is stable for the same evidence and changes when a fact, its result or its page changes", () => {
    const d = dish("Chana Masala", [vegLabel()]);
    const a = mealFingerprint(place.label, d, place.sources);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(mealFingerprint(place.label, structuredClone(d), place.sources)).toBe(a);
    const changed = structuredClone(d);
    changed.facts[1].value = { usd: "13.00" };
    expect(mealFingerprint(place.label, changed, place.sources)).not.toBe(a);
    const newPage = structuredClone(d);
    newPage.facts[0].machineCheck!.pageSavedAt = "2026-11-30T00:00:00Z";
    expect(mealFingerprint(place.label, newPage, place.sources)).not.toBe(a);
  });
});

describe("automatic matching needs every condition", () => {
  const d = dish("Saag Paneer", [vegLabel()]);
  const fp = mealFingerprint(place.label, d, place.sources);
  it("matches a source-A meal that a passing sample covers", () => {
    expect(autoMatch(d, place, state({}, [fp]), NOW)).toMatchObject({ auto: true });
  });
  it("does nothing without an active policy for this rule version", () => {
    expect(autoMatch(d, place, null, NOW).auto).toBe(false);
    expect(autoMatch(d, place, state({ policy: { state: "paused", ruleVersion: RULE_VERSION, approval: "A-1129-0242", note: "n", at: "x" } }, [fp]), NOW).why).toMatch(/paused/);
    expect(policyActive(state({ policy: { state: "active", ruleVersion: "old", approval: "A-1129-0242", note: "n", at: "x" } }))).toBe(false);
  });
  it("makes a new or changed meal wait for the next batch sample", () => {
    expect(autoMatch(d, place, state({}, ["0000000000000000"]), NOW)).toMatchObject({ auto: false, why: expect.stringMatching(/batch sample/) });
  });
  it("never matches a meal whose fact was not found, and honours holds", () => {
    const bad = dish("Dal", [fact("listed_ingredients", { items: ["lentils"] }, "not found", null, "not_found")]);
    expect(autoMatch(bad, place, state({}, [mealFingerprint(place.label, bad, place.sources)]), NOW).auto).toBe(false);
    expect(autoMatch(d, place, state({ holds: [{ scope: "place", key: "Test Kitchen", reason: "material false positive", at: "x" }] }, [fp]), NOW).why).toMatch(/Held/);
    expect(autoMatch(d, place, state({ holds: [{ scope: "evidence_class", key: "price", reason: "price held", at: "x" }] }, [fp]), NOW).auto).toBe(false);
  });
  it("is transcription only: the source review reads automatic, never a founder check", () => {
    const facts = d.facts as never;
    expect(sourceReview(facts, "vegetarian", true)).toBe("automatic");
    expect(sourceReview(facts, "vegetarian", false)).toBe("none");
  });
  it("samples each new batch at 10 meals or 10%", () => {
    expect(batchSampleSize(41)).toBe(10);
    expect(batchSampleSize(250)).toBe(25);
    expect(batchSampleSize(4)).toBe(4);
  });
});

describe("exception groups and diet groups (proposed only)", () => {
  it("groups source exceptions by restaurant and cause and says how each is settled", () => {
    const g = exceptionGroups([
      { place: "A", dishId: "1", v: { source: "B", sourceReasons: ["The listed ingredients was not found where expected."] } },
      { place: "A", dishId: "2", v: { source: "B", sourceReasons: ["The listed ingredients was not found where expected."] } },
      { place: "B", dishId: "3", v: { source: "E", sourceReasons: ["The price comes from an old menu edition."] } },
      { place: "B", dishId: "4", v: { source: "A", sourceReasons: [] } },
    ]);
    expect(g.map((x) => [x.place, x.meals, x.settle])).toEqual([["A", 2, "saved_pages"], ["B", 1, "new_evidence"]]);
    expect(settleOf("Diet word from a section heading (held after the 28 Nov sample)")).toBe("judgement");
  });
  it("puts only dish-level wording into groups; egg-free never groups", () => {
    const badge = dish("Chilli Cheese Toast", [vegLabel('A separate "Veg" label is printed just before the dish name, on the dish\'s own entry.')]);
    const named = dish("Vegan Dosa", [fact("dietary_status", { claim: "vegan", status: "yes" }, `The dish's own name, printed on the saved page, says "vegan".`, "vegan")]);
    expect(wordingOf(badge, "vegetarian")).toBe("veg_badge");
    expect(wordingOf(badge, "vegan")).toBeNull();
    expect(wordingOf(named, "vegan")).toBe("own_name");
    const rows = [badge, named].map((x) => ({ place: "Test Kitchen", dish: x, v: verifyDish(x, place, "unknown", NOW) }));
    const groups = dietGroups(rows);
    expect(groups.every((g) => g.filter !== "egg_free" || !g.groupable)).toBe(true);
    const w = groupWorkload(groups);
    expect(w.vegetarian.meals).toBeGreaterThanOrEqual(1);
  });
});
