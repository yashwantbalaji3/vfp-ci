import { describe, expect, it } from "vitest";
import { addDays, recheckPages, recheckQueue } from "../../scripts/lib/evidence-recheck.mjs";
import { assessIdentity, findLookalikes, streetName } from "../../scripts/lib/identity-assess.mjs";
import { registryIndex } from "../../scripts/lib/source-access.mjs";
import { AREAS, MIN, permissionBlocks, strictGaps, strictScorecard } from "../../scripts/lib/strict-coverage.mjs";

// The read-only Boston assessment (docs/122). Invented places and dishes only.

type Rec = Parameters<typeof assessIdentity>[0]["records"][number];
const lic = (o: Partial<Rec> = {}): Rec => ({ sourceKey: "boston_food_licenses", source: "Licences", name: "Test Lantern", street: "12 Sample", postcode: "02116", lat: 42.35, lon: -71.07, openStatus: "licensed_active", present: true, website: null, ...o });
const ovt = (o: Partial<Rec> = {}): Rec => ({ sourceKey: "overture_places", source: "Places", name: "Test Lantern", street: "12 Sample St", postcode: "02116", lat: 42.35005, lon: -71.07, openStatus: "open", present: true, website: "https://testlantern.example/", ...o });
const assess = (records: Rec[], extra: object = {}) => assessIdentity({ name: "Test Lantern", records, ...extra });
const codes = (r: ReturnType<typeof assessIdentity>) => r.reasons.filter((x) => x.level !== "ok").map((x) => `${x.level}:${x.code}`);

describe("automated identity corroboration", () => {
  it("rates full agreement strong, and never says verified", () => {
    const r = assess([lic(), ovt()]);
    expect(r.category).toBe("strong");
    expect(JSON.stringify(r)).not.toMatch(/verif/i);
  });
  it.each<[string, Rec[], string, string[]]>([
    ["one source, even with two records", [ovt(), ovt({ name: "Test Lantern 2" })], "one_source", ["review:one_source"]],
    ["a source that dropped it", [lic({ present: false }), ovt()], "one_source", ["review:dropped", "review:one_source"]],
    ["a direction left out", [lic({ street: "12 Broadway" }), ovt({ street: "12 W Broadway" })], "supported", ["gap:direction"]],
    ["opposite directions", [lic({ street: "12 E Broadway" }), ovt({ street: "12 W Broadway" })], "review", ["review:street"]],
    ["a neighbouring postcode at the same door", [lic({ postcode: "02115" }), ovt()], "supported", ["gap:postcode"]],
    ["another street close by", [lic({ street: "12 Other" }), ovt()], "review", ["review:street"]],
    ["another number close by", [lic({ street: "16 Sample" }), ovt()], "review", ["review:house_number"]],
    ["a far number", [lic({ street: "512 Sample" }), ovt()], "conflict", ["conflict:house_number"]],
    ["another name at the same spot", [lic({ name: "Sample Kettle" }), ovt()], "review", ["review:name"]],
    ["far apart", [lic({ lat: 42.36 }), ovt()], "conflict", ["conflict:distance"]],
    ["nobody says it is open", [lic({ openStatus: "unknown" }), ovt({ openStatus: "unknown" })], "review", ["review:open_status"]],
    ["an ordering page as its website", [lic(), ovt({ website: "https://www.yelp.com/biz/x" })], "supported", ["gap:website"]],
  ])("%s", (_, records, category, expected) => {
    const r = assess(records);
    expect(r.category).toBe(category);
    expect(codes(r)).toEqual(expect.arrayContaining(expected));
  });
  it("sends possible duplicates to a person", () => {
    expect(codes(assess([lic(), ovt()], { lookalikes: [{ name: "Test Lantern Bar", metres: 40 }] }))).toEqual(["review:duplicate"]);
    const near = findLookalikes([{ id: "a", name: "Test Lantern", lat: 42.35, lon: -71.07 }, { id: "b", name: "Test Lantern Cafe", lat: 42.3505, lon: -71.07 }, { id: "c", name: "Test Lantern", lat: 42.36, lon: -71.07 }, { id: "d", name: "S&s Restaurant", lat: 42.35, lon: -71.07 }]);
    expect(near.get("a")?.map((x: { id: string }) => x.id)).toEqual(["b"]);
    expect(near.has("d")).toBe(false);
  });
  it.each([
    ["57 John F. Kennedy St", "57 Jfk St"], ["367 E 8th St", "367 EAST EIGHTH"], ["1760-A Massachusetts Ave", "1760 Mass. Ave"], ["45 1/2 Mt Auburn St", "45-1/2 Mount Auburn"],
    ["277 279 Main Street", "277 Main"], ["21 Drydock Ave", "21 Dry Dock"], ["20 North St", "20 North"], ["3 N Square", "3 North"], ["Public Market, 100 Hanover St", "100 Hanover"], ["700 Atlantic Ave Suite 105", "700 Atlantic"],
  ])("reads %s and %s as one street", (a, b) => {
    expect(streetName(a)).toEqual(streetName(b));
  });
  it("keeps different streets apart", () => {
    expect(streetName("1 6th St")).not.toEqual(streetName("1 First St"));
    expect(streetName("100 Bromfield St")).not.toEqual(streetName("100 Tremont St"));
  });
});

type Meal = Parameters<typeof recheckQueue>[0][number];
const T = "2026-12-22";
const meal = (dish: string, on: string, o: Partial<Meal> = {}, more: Meal["facts"] = []): Meal => ({
  dishId: dish, dish, place: "Test Place", area: "Back Bay",
  facts: [
    { kind: "menu_item", value: { listed: true }, checkedOn: on, url: "https://t.example/menu" },
    { kind: "dietary_status", subject: "vegetarian", value: { status: "yes" }, checkedOn: on, url: "https://t.example/menu" },
    { kind: "price", value: { usd: "12.00" }, checkedOn: on, url: "https://t.example/menu" },
    ...more,
  ],
  ...o,
});

describe("evidence to check again", () => {
  it("sorts by age against the 60-day limit, day 60 still counting", () => {
    const q = recheckQueue([meal("a", addDays(T, -29)), meal("b", addDays(T, -30)), meal("c", addDays(T, -46)), meal("d", addDays(T, -60)), meal("e", addDays(T, -61))], T);
    expect(Object.fromEntries(q.map((x) => [x.dish, x.state]))).toEqual({ a: "current", b: "due", c: "soon", d: "soon", e: "expired" });
    expect(q.find((x) => x.dish === "d")?.lastDay).toBe(T);
    expect(q.map((x) => x.dish)).toEqual(["e", "d", "c", "b", "a"]);
  });
  it("puts meals approved for members first, and uses the older of the menu entry and the label", () => {
    const old = meal("label", addDays(T, -10));
    old.facts[1].checkedOn = addDays(T, -61);
    const q = recheckQueue([old, meal("approved", addDays(T, -5), { approved: true })], T);
    expect(q.map((x) => [x.dish, x.state])).toEqual([["approved", "current"], ["label", "expired"]]);
  });
  it("routes contradictions, changed prices and section headings to a person, and keeps gaps as gaps", () => {
    const on = addDays(T, -1);
    const q = recheckQueue([
      meal("no", on, {}, [{ kind: "dietary_status", subject: "vegetarian", value: { status: "no" }, checkedOn: T }]),
      meal("price", on, {}, [{ kind: "price", value: { usd: "14" }, checkedOn: T }]),
      meal("heading", on, { facts: meal("x", on).facts.map((f) => (f.kind === "dietary_status" ? { ...f, section: true } : f)) }),
      meal("missing", on, { facts: [] }),
    ], T);
    const by = Object.fromEntries(q.map((x) => [x.dish, x]));
    expect([by.no.state, by.no.needsPerson]).toEqual(["conflict", true]);
    expect(by.price.flags.map((f: { words: string }) => f.words)).toEqual(["Two prices on record: $14.00 and $12.00"]);
    expect([by.heading.state, by.heading.needsPerson]).toEqual(["current", true]);
    expect([by.missing.state, by.missing.checkedOn]).toEqual(["expired", null]);
  });
  it("groups the work by page, and changes nothing it was given", () => {
    const input = [meal("a", addDays(T, -40)), meal("b", addDays(T, -50))];
    const before = JSON.stringify(input);
    expect(recheckPages(recheckQueue(input, T))).toEqual([expect.objectContaining({ url: "https://t.example/menu", meals: 2, firstLastDay: addDays(T, 10) })]);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe("the strict scorecard", () => {
  const m = (placeId: string, cuisine: string, o: object = {}) => ({ dishId: "x", place: placeId, placeId, area: "Back Bay", cuisine, complete: true, sourceBacked: true, sectionHeadingOnly: false, labelExpired: false, closed: false, priceState: "current", reviewed: false, approved: false, needsPerson: false, ageDays: 5, fits: { vegetarian: "eligible", vegan: "needs_confirmation", egg_free: "needs_confirmation" }, ...o });
  const three = (p: string, c: string, o: object = {}) => [m(p, c, o), m(p, c, o), m(p, c, o)];
  const backBay = (meals: object[]) => strictScorecard({ listings: [{ area: "Back Bay", n: 10 }], meals }).find((a) => a.label === "Back Bay")!;
  it("keeps the coverage rule: 3 restaurants with 3 meals across 2 cuisines, in twelve areas", () => {
    expect(MIN).toEqual({ restaurants: 3, mealsEach: 3, cuisines: 2 });
    expect(AREAS).toHaveLength(12);
    expect(backBay([...three("a", "Thai"), ...three("b", "Thai"), ...three("c", "Greek")]).meets).toBe(true);
    const same = backBay([...three("a", "Thai"), ...three("b", "Thai"), ...three("c", "Thai")]);
    expect([same.meets, same.restaurantsNeeded, same.cuisinesNeeded]).toEqual([false, 0, 1]);
  });
  it("counts heading-only meals apart, never towards the minimum", () => {
    const a = backBay([...three("a", "Thai"), ...three("b", "Greek"), ...three("c", "Thai", { sectionHeadingOnly: true })]);
    expect([a.sourceBacked, a.sectionHeadingOnly, a.strictMeals, a.meets, a.restaurantsNeeded]).toEqual([9, 3, 6, false, 1]);
  });
  it.each([
    [{ sourceBacked: false }, "not source-backed"], [{ labelExpired: true }, "diet evidence over 60 days old"], [{ priceState: "none" }, "no price"], [{ priceState: "brand_page" }, "price not known for this branch"],
    [{ priceState: "old_edition" }, "price from an old menu edition"], [{ closed: true }, "recorded as closed"], [{ fits: { vegetarian: "needs_confirmation" } }, "vegetarian not confirmed"],
  ])("names why a meal does not count: %j", (o, why) => {
    expect(strictGaps(m("a", "Thai", o))).toContain(why);
  });
});

describe("source and permission blockers", () => {
  const index = registryIndex({ reviews: [
    { hosts: ["forbids.example"], status: "prohibits", reviewedAt: "2026-11-17" },
    { hosts: ["pilot.example"], status: "private_pilot", reviewedAt: "2026-11-18" },
    { hosts: ["silent.example"], status: "unclear", reviewedAt: "2026-11-18" },
  ] });
  const now = new Date("2026-12-22T17:00:00Z");
  const site = (id: string, area: string | null, website: string | null) => ({ id, area, website });

  it("counts each place once, under its most open site, and never guesses about an unknown site", () => {
    const out = permissionBlocks([
      site("a", "Roxbury", "https://www.forbids.example/menu"), site("a", "Roxbury", "https://pilot.example/"),
      site("b", "Jamaica Plain", "http://forbids.example"), site("c", "Roxbury", "forbids.example"),
      site("d", "Roxbury", "https://silent.example"), site("e", "Roxbury", "https://new.example"), site("f", "Roxbury", null),
    ], index, now);
    const jp = strictScorecard({ listings: [], meals: [], blocked: out }).find((a) => a.label === "Jamaica Plain & Roxbury")!;
    expect(Object.fromEntries(jp.blocked.map((b) => [b.why, b.n]))).toEqual({ readable: 1, prohibited: 2, unclear: 1, not_checked: 1, no_site: 1 });
  });
});
