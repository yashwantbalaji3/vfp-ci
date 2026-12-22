/**
 * The validation sample for automatic source matching (owner decision 28 Nov 2026 17:22 UTC, item 1).
 *
 * Before any automatic source result is treated as authoritative, a person checks an independent sample of the meals
 * that passed (source result A) against the saved pages. The sample is at least 10% of the passing meals and never
 * fewer than 30 (or every passing meal, when there are fewer). It is drawn deterministically: the same meals, the same
 * seed and the same rules always give the same sample, so anyone can repeat the draw.
 *
 * How it is drawn:
 *   1. Every passing meal gets a fixed position from a hash of the seed and its dish id (no randomness at run time).
 *   2. Coverage first, in this order: one meal from every restaurant; then two from each harder class (PDF menus,
 *      section- or menu-wide diet claims, restaurant-printed nutrition, listed ingredients with words that may hide
 *      something, branches of a brand with several branches).
 *   3. The rest in hash order until the sample size is reached.
 * Each sampled meal carries the reasons it was picked.
 */

export type SampleCandidate = {
  dishId: string;
  placeId: string;
  /** The restaurant as staged, with its branch in brackets when it has one: "Cafe Landwer (Back Bay)". */
  place: string;
  label: string;
  /** The source pages of the meal's stated facts. */
  sourceUrls: string[];
  /** Where the diet word stands, when the meal is a diet candidate: on the dish, or a section or whole-menu claim. */
  dietScope: "dish" | "section_or_menu" | null;
  nutrition: "published" | "published_range" | "restaurant_estimate" | "usda_range" | "unknown";
  /** The listed ingredient words, as staged. */
  ingredients: string[];
};

export type SampledMeal = SampleCandidate & { why: string[] };

export const SAMPLE_MIN = 30;
export const SAMPLE_FRACTION = 0.1;
/** The ongoing control for each new batch: at least 10 meals or 10%, whichever is more (docs/100). */
export const BATCH_SAMPLE_MIN = 10;

/** Words in an ingredient list that may hide an animal ingredient or need a person to read them. */
export const AMBIGUOUS_INGREDIENT = /\b(creamy|cream|sauce|dressing|aioli|mayo|pesto|broth|stock|gravy|butter|cheese|curd|ghee|honey|glaze|marinated|crispy|fried)\b/i;

const brand = (place: string) => place.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();
const isPdf = (urls: string[]) => urls.some((u) => /\.pdf(\?|$)/i.test(u));

/** FNV-1a, 32 bits: a fixed, platform-independent position for each meal. */
export function position(seed: string, dishId: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${seed}|${dishId}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function sampleSize(passing: number, min = SAMPLE_MIN, fraction = SAMPLE_FRACTION): number {
  return Math.min(passing, Math.max(min, Math.ceil(passing * fraction)));
}

/** The harder classes a meal belongs to, in plain words. */
export function hardClasses(c: SampleCandidate, multiBranchBrands: Set<string>): string[] {
  const out: string[] = [];
  if (isPdf(c.sourceUrls)) out.push("menu from a PDF");
  if (c.dietScope === "section_or_menu") out.push("diet word from a section heading or a whole-menu claim");
  if (c.nutrition === "published" || c.nutrition === "published_range" || c.nutrition === "restaurant_estimate") out.push("nutrition printed by the restaurant");
  if (c.ingredients.some((i) => AMBIGUOUS_INGREDIENT.test(i))) out.push("ingredient wording that may hide something");
  if (multiBranchBrands.has(brand(c.place))) out.push("one branch of a brand with several branches");
  return out;
}

export function drawValidationSample(candidates: SampleCandidate[], seed: string, opts: { min?: number; fraction?: number } = {}): SampledMeal[] {
  const size = sampleSize(candidates.length, opts.min, opts.fraction);
  const byBrand = new Map<string, Set<string>>();
  for (const c of candidates) byBrand.set(brand(c.place), (byBrand.get(brand(c.place)) ?? new Set()).add(c.placeId));
  const multi = new Set([...byBrand].filter(([, ids]) => ids.size > 1).map(([b]) => b));
  const ordered = [...candidates].sort((a, b) => position(seed, a.dishId) - position(seed, b.dishId) || a.dishId.localeCompare(b.dishId));
  const picked = new Map<string, SampledMeal>();
  const take = (c: SampleCandidate, why: string) => {
    if (picked.size >= size && !picked.has(c.dishId)) return false;
    const m = picked.get(c.dishId) ?? { ...c, why: [] };
    if (!m.why.includes(why)) m.why.push(why);
    picked.set(c.dishId, m);
    return true;
  };
  // 2a. One meal from every restaurant (in name order, so the draw does not depend on input order).
  const places = [...new Set(candidates.map((c) => c.place))].sort();
  for (const p of places) {
    const c = ordered.find((x) => x.place === p);
    if (c) take(c, `covers ${p}`);
  }
  // 2b. Two from each harder class, counting meals already picked for it.
  const CLASSES = ["menu from a PDF", "diet word from a section heading or a whole-menu claim", "nutrition printed by the restaurant", "ingredient wording that may hide something", "one branch of a brand with several branches"];
  for (const k of CLASSES) {
    const inClass = ordered.filter((c) => hardClasses(c, multi).includes(k));
    let have = inClass.filter((c) => picked.has(c.dishId)).length;
    for (const c of inClass) {
      if (have >= 2) break;
      if (picked.has(c.dishId)) continue;
      if (take(c, `harder case: ${k}`)) have += 1;
    }
  }
  // 3. The rest in hash order.
  for (const c of ordered) {
    if (picked.size >= size) break;
    if (!picked.has(c.dishId)) take(c, "drawn in fixed order");
  }
  // Record every harder class of each sampled meal, so the report can count coverage.
  return ordered
    .filter((c) => picked.has(c.dishId))
    .map((c) => {
      const m = picked.get(c.dishId)!;
      for (const k of hardClasses(c, multi)) if (!m.why.includes(`harder case: ${k}`)) m.why.push(`also: ${k}`);
      return m;
    });
}
