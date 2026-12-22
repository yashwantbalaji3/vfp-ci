// The strict twelve-area scorecard (owner directive 22 Dec 2026, Boston D). Pure: it counts rows it is given.
//
// The coverage minimum is unchanged (docs/78: 3 restaurants, each with 3 meals, across 2 cuisines). "Strict" changes only
// which meals may count towards it, and only downwards:
//   a complete meal, source-backed, with the restaurant's own current vegetarian or vegan word on the dish itself
//   (a section heading alone is listed apart, docs/121 N12), a current price for that branch, at a restaurant that is
//   not recorded as closed, and which the app's own diet check answers "fits: vegetarian".
// Whether the founder has reviewed it and whether the restaurant is enrolled are shown apart; members see a meal only
// with both, and with the switch on.
import { accessState, hostOf } from "./source-access.mjs";

/** Prices printed for a whole brand, not for the branch the listing is (docs/121 section 5.3). Not counted until a branch price is known. */
export const BRAND_PAGE_PRICES = [{ host: "nextlevelvg.com", why: "The menu page covers every branch, not 57 JFK St" }];
export const MIN = { restaurants: 3, mealsEach: 3, cuisines: 2 };
export const AREAS = [
  ["Fenway & Kenmore", ["Fenway"]],
  ["Back Bay", ["Back Bay"]],
  ["Downtown & Chinatown", ["Downtown"]],
  ["Cambridge & Somerville", ["Cambridge", "Somerville"]],
  ["Allston & Brighton", ["Allston"]],
  ["Brookline", ["Brookline"]],
  ["South End", ["South End"]],
  ["South Boston & Seaport", ["South Boston"]],
  ["Beacon Hill & West End", ["Beacon Hill"]],
  ["Mission Hill & Longwood", ["Mission Hill"]],
  ["Jamaica Plain & Roxbury", ["Jamaica Plain", "Roxbury"]],
  ["East Boston & Charlestown", ["East Boston", "Charlestown"]],
];
export const areaOf = (area) => AREAS.find(([, prefixes]) => prefixes.some((p) => String(area ?? "").startsWith(p)))?.[0] ?? null;

/** Why a source-backed meal does not count strictly. Empty when it does. */
export function strictGaps(m) {
  const out = [];
  if (!m.sourceBacked) out.push("not source-backed");
  if (m.sectionHeadingOnly) out.push("section heading only");
  if (m.sourceBacked && !m.sectionHeadingOnly && m.fits.vegetarian !== "eligible") out.push(m.fits.vegetarian === "ineligible" ? "does not fit vegetarian" : "vegetarian not confirmed");
  if (m.labelExpired) out.push("diet evidence over 60 days old");
  if (m.priceState !== "current") out.push(m.priceState === "none" ? "no price" : m.priceState === "old_edition" ? "price from an old menu edition" : m.priceState === "brand_page" ? "price not known for this branch" : "price over 60 days old");
  if (m.closed) out.push("recorded as closed");
  return out;
}

/** @param {{ listings: { area: string, n: number }[], meals: any[], blocked?: { area: string|null, why: string, n: number }[] }} input */
export function strictScorecard({ listings, meals, blocked = [] }) {
  const complete = meals.filter((m) => m.complete);
  return AREAS.map(([label]) => {
    const M = complete.filter((m) => areaOf(m.area) === label);
    const S = M.filter((m) => m.sourceBacked);
    const strict = S.filter((m) => strictGaps(m).length === 0);
    const places = (list) => new Set(list.map((m) => m.placeId)).size;
    const byPlace = new Map();
    for (const m of strict) byPlace.set(m.placeId, [...(byPlace.get(m.placeId) ?? []), m]);
    const passing = [...byPlace.values()].filter((v) => v.length >= MIN.mealsEach);
    const cuisines = new Set(passing.map((v) => v[0].cuisine).filter(Boolean));
    const near = [...new Map(M.map((m) => [m.placeId, m.place])).entries()]
      .map(([placeId, place]) => ({ place, have: byPlace.get(placeId)?.length ?? 0, meals: M.filter((m) => m.placeId === placeId).length }))
      .filter((p) => p.have < MIN.mealsEach)
      .sort((a, b) => b.have - a.have || b.meals - a.meals);
    const gaps = {};
    for (const m of S) for (const g of strictGaps(m)) gaps[g] = (gaps[g] ?? 0) + 1;
    const need = Math.max(0, MIN.restaurants - passing.length);
    return {
      label,
      directoryCandidates: listings.filter((l) => areaOf(l.area) === label).reduce((s, l) => s + l.n, 0),
      researched: new Set(meals.filter((m) => areaOf(m.area) === label).map((m) => m.placeId)).size,
      restaurantsSourceBacked: places(S),
      sourceBacked: S.length,
      sectionHeadingOnly: S.filter((m) => m.sectionHeadingOnly).length,
      strictMeals: strict.length,
      vegetarian: S.filter((m) => m.fits.vegetarian === "eligible").length,
      vegan: S.filter((m) => m.fits.vegan === "eligible").length,
      eggFree: S.filter((m) => m.fits.egg_free === "eligible").length,
      reviewed: S.filter((m) => m.reviewed).length,
      approved: S.filter((m) => m.approved).length,
      dietDue: S.filter((m) => m.ageDays >= 30 && !m.labelExpired).length,
      dietExpired: S.filter((m) => m.labelExpired).length,
      priceCurrent: S.filter((m) => m.priceState === "current").length,
      restaurantsPassing: passing.length,
      cuisines: [...cuisines].sort(),
      researchedCuisines: [...new Set(M.map((m) => m.cuisine).filter(Boolean))].sort(),
      exceptions: S.filter((m) => m.needsPerson).length,
      gaps,
      nearest: near.slice(0, 5),
      restaurantsNeeded: need,
      cuisinesNeeded: Math.max(0, MIN.cuisines - cuisines.size),
      blocked: Object.entries(blocked.filter((b) => areaOf(b.area) === label).reduce((a, b) => ({ ...a, [b.why]: (a[b.why] ?? 0) + b.n }), {})).map(([why, n]) => ({ why, n })),
      meets: need === 0 && cuisines.size >= MIN.cuisines,
    };
  });
}

export const BLOCK_WORDS = {
  readable: "Site approved for private reading",
  prohibited: "Site's terms forbid it",
  unclear: "Checked: terms unclear, silent or unreadable",
  not_checked: "Site never approved or checked",
  no_site: "No website on record",
};

/**
 * Per area, how many directory places have a website we may read, may not read, or have never been allowed to try.
 * One place counts once, under its most open site. `sites` is one row per place and website (website may be null).
 * @param {{ id: string, area: string|null, website: string|null }[]} sites
 * @param {Map<string, any>} index registryIndex(...) from source-access.mjs
 */
export function permissionBlocks(sites, index, now = new Date()) {
  const order = Object.keys(BLOCK_WORDS);
  const best = new Map();
  for (const s of sites) {
    const web = s.website && !/^https?:\/\//i.test(s.website) ? `https://${s.website}` : s.website;
    const entry = web ? index.get(hostOf(web) ?? "") : null;
    const state = web ? accessState(web, index, now) : null;
    const why = !web || !hostOf(web) ? "no_site" : !entry ? "not_checked" : state === "prohibited" ? "prohibited" : state === "pending" ? "unclear" : "readable";
    const prev = best.get(s.id);
    if (!prev || order.indexOf(why) < order.indexOf(prev.why)) best.set(s.id, { area: s.area, why });
  }
  const out = new Map();
  for (const { area, why } of best.values()) {
    const key = JSON.stringify([area, why]);
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return [...out].map(([k, n]) => ({ area: JSON.parse(k)[0], why: JSON.parse(k)[1], n }));
}
