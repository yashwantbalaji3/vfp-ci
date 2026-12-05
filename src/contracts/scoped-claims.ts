import type { MenuDish, MenuPlace } from "./menu-review";
import { wordingOf, type DietGroup } from "./diet-groups";

/**
 * PROPOSALS ONLY (sprint directive 29 Nov 2026, items 4.3 and 4.4; docs/106). Nothing here confirms a diet, includes a
 * meal, publishes anything or changes any record. These functions show the founder what two proposed rules would do
 * to the real records, so the founder can decide whether to adopt them.
 *
 * 1. Scoped whole-menu statements (P-106-1). A restaurant's own statement that its WHOLE menu is vegan ("All American
 *    Vegan Menu") may support the vegan (and so the vegetarian) diet of a dish on the same saved page, but only when
 *    nothing on the dish's own entry speaks against it. Any animal-product word in the dish's name or its listed
 *    ingredients, without a plant qualifier right before it ("vegan cheese"), sends the dish to a person. The statement
 *    never supports egg-free, allergen safety or cross-contact.
 * 2. Shared brand menus (P-106-2). When two branches were drafted from the same page, the dishes and diet words can be
 *    shared, but prices, availability and printed nutrition stay per branch unless the page itself says they apply to
 *    every branch. This shows how much duplicated research a shared menu would save and where the branches differ.
 */

/** How far a restaurant's diet statement reaches. Only "dish" is in force today; the rest are proposals or held. */
export type ClaimScope = "dish" | "section" | "menu" | "restaurant";
export const SCOPE_WORDS: Record<ClaimScope, string> = {
  dish: "On the dish's own entry (in force)",
  section: "A section heading (held after the 28 Nov sample)",
  menu: "A statement about the whole menu (proposal P-106-1)",
  restaurant: "A statement about the whole restaurant (not proposed: it does not name the dishes it covers)",
};

/**
 * Words that name an animal product or a usually animal-made food. Whole words only: "veggie" never matches "egg".
 * Widened on 30 Nov 2026 (P-106-1 Option A) after the ingredients were transcribed: steak, meat, beefy, gouda, jack,
 * queso, crema, gravy, brioche, marshmallow, whey, casein, collagen, lamb, duck and veal also go to a person unless a
 * plant word qualifies them. Widening only sends more meals to a person; it never lets one through.
 */
export const ANIMAL_WORDS =
  /\b(cheese|cheesy|cheddar|mozzarella|parmesan|parm|feta|ricotta|paneer|gouda|jack|queso|ghee|butter|buttery|buttermilk|cream|creamy|creme|crema|milk|yogurt|yoghurt|whey|casein|honey|eggs?|mayo|mayonnaise|aioli|ranch|bacon|chicken|beef|beefy|steak|meat|pork|ham|turkey|lamb|duck|veal|sausage|pepperoni|salami|chorizo|gravy|brioche|marshmallows?|fish|tuna|salmon|shrimp|prawns?|crab|lobster|anchov(y|ies)|gelatin|collagen|lard|bone broth)\b/gi;
/**
 * A plant word printed right before the animal word ("vegan cheese", "tempeh bacon", "almond parmesan", "egg-free
 * mayo") marks a clearly identified plant-based alternative. Only the word right before counts: "soy glazed chicken"
 * stays unresolved because "glazed", not "soy", comes right before "chicken".
 */
const QUALIFIER = /\b(vegan|plant[- ]based|dairy[- ]free|egg[- ]free|non[- ]dairy|meatless|oat|soy|almond|coconut|cashew|tempeh|tofu|seitan|walnut|mushroom|jackfruit)\s+$/i;
/**
 * The words that speak against a VEGETARIAN claim: meat, fish and foods usually made from them. Dairy, egg and honey
 * do not, so "pepper jack cheese" holds a meal back from vegan but not from vegetarian.
 */
const FLESH = /^(bacon|chicken|beef|beefy|steak|meat|pork|ham|turkey|lamb|duck|veal|sausage|pepperoni|salami|chorizo|gravy|marshmallows?|fish|tuna|salmon|shrimp|prawns?|crab|lobster|anchov(y|ies)|gelatin|collagen|lard|bone broth)$/i;
export const speaksAgainst = (word: string, filter: "vegan" | "vegetarian") => filter === "vegan" || FLESH.test(word);
/** "fish(less)", "turkey(less)": the restaurant's own way of printing a plant version, right after the word. */
const LESS_SUFFIX = /^\s*\(less\)/i;
/** "egg-free", "dairy-free": the word names what is left out, not an ingredient, so it is neither kind. */
const FREE_SUFFIX = /^[- ]free\b/i;

/** The words on an entry, split into clearly identified plant-based alternatives and unresolved animal words. */
export function entryWords(text: string): { alternatives: string[]; unresolved: string[] } {
  const alternatives: string[] = [];
  const unresolved: string[] = [];
  for (const m of text.matchAll(ANIMAL_WORDS)) {
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 8);
    if (FREE_SUFFIX.test(after)) continue;
    const q = before.match(QUALIFIER);
    if (q) alternatives.push(`${q[1]} ${m[0]}`.toLowerCase());
    else if (LESS_SUFFIX.test(after)) alternatives.push(`${m[0]}(less)`.toLowerCase());
    else unresolved.push(m[0].toLowerCase());
  }
  return { alternatives: [...new Set(alternatives)], unresolved: [...new Set(unresolved)] };
}

/** The animal-product words a text names without a plant qualifier right before them. */
export function unqualifiedAnimalWords(text: string): string[] {
  return entryWords(text).unresolved;
}

export type ScopedVerdict = {
  dishId: string;
  label: string;
  outcome: "would_qualify" | "person" | "no_ingredients";
  reason: string;
  /** Clearly identified plant-based alternatives on the entry ("vegan steak", "fish(less)"). */
  alternatives?: string[];
  /** Animal-product words on the entry with no plant word that resolves them: why the meal went to a person. */
  unresolved?: string[];
};

/**
 * What P-106-1 would do with one meal whose only diet evidence is a whole-menu statement. The meal must already be a
 * source-matched diet candidate (the caller passes only those); this adds the dish-level conflict check on top.
 */
export function scopedMenuStatement(
  dish: Pick<MenuDish, "dishId" | "label" | "facts">,
  ingredients: string[],
  filter: "vegan" | "vegetarian" = "vegan",
): ScopedVerdict | null {
  if (wordingOf(dish, "vegan") !== "menu_statement") return null;
  const raw = entryWords(dish.label);
  const list = entryWords(ingredients.join(", "));
  // A word in the name is resolved by the same entry's listed ingredients naming its plant version: "Kimchi Steak
  // Bowl" with "bulgogi vegan steak" listed. A word the ingredients leave unresolved stays unresolved.
  const base0 = (alt: string) => alt.replace(/\(less\)$/, "").split(" ").at(-1)!;
  const named = new Set(list.alternatives.map(base0));
  // Only the words that speak against this diet hold the meal (owner, 30 Nov 2026: plant versions are told apart from
  // unresolved animal words; cheese never speaks against vegetarian).
  const name = { alternatives: raw.alternatives, unresolved: raw.unresolved.filter((w) => !named.has(w) && speaksAgainst(w, filter)) };
  list.unresolved = list.unresolved.filter((w) => speaksAgainst(w, filter));
  const alternatives = [...new Set([...name.alternatives, ...list.alternatives])];
  const unresolved = [...new Set([...name.unresolved, ...list.unresolved])];
  const base = { dishId: dish.dishId, label: dish.label, alternatives, unresolved };
  if (name.unresolved.length)
    return { ...base, outcome: "person", reason: `The dish name says "${name.unresolved.join('", "')}" with no plant word before it` };
  if (list.unresolved.length)
    return { ...base, outcome: "person", reason: `Its listed ingredients say "${list.unresolved.join('", "')}" with no plant word before it` };
  // Validation finding (29 Nov 2026, docs/107): the check can only see what was drafted. A meal with no listed
  // ingredients drafted has nothing on its entry to check, so it cannot qualify until they are drafted.
  if (!ingredients.some((x) => x.trim()))
    return { ...base, outcome: "no_ingredients", reason: "No listed ingredients were drafted, so the dish's own entry could not be checked" };
  return {
    ...base,
    outcome: "would_qualify",
    reason: alternatives.length
      ? `Nothing on the dish's own entry speaks against the whole-menu statement; plant versions named: ${alternatives.join(", ")}`
      : "Nothing on the dish's own entry speaks against the whole-menu statement",
  };
}

/**
 * Grouped exceptions (owner, 30 Nov 2026: "Do not ask me to manually approve hundreds of meals"): the meals sent to a
 * person, grouped by the unresolved word, largest group first. A meal with two words is in both groups. One decision
 * about a word ("on this all-vegan menu, 'cheese' means a plant cheese") would settle a whole group; nothing here
 * makes that decision.
 */
export function scopedExceptionGroups(verdicts: ScopedVerdict[]): { word: string; meals: string[] }[] {
  const by = new Map<string, Set<string>>();
  for (const v of verdicts) if (v.outcome === "person") for (const w of v.unresolved ?? []) by.set(w, (by.get(w) ?? new Set()).add(v.label));
  return [...by].map(([word, meals]) => ({ word, meals: [...meals].sort() })).sort((a, b) => b.meals.length - a.meals.length || a.word.localeCompare(b.word));
}

/** The P-106-1 dry run over the whole-menu groups that the current policy leaves one by one. */
export function scopedMenuDryRun(groups: DietGroup[], dishOf: (dishId: string) => { dish: Pick<MenuDish, "dishId" | "label" | "facts">; ingredients: string[] } | null) {
  const out: { place: string; filter: DietGroup["filter"]; verdicts: ScopedVerdict[] }[] = [];
  for (const g of groups.filter((x) => x.wording === "menu_statement" && x.filter !== "egg_free")) {
    const verdicts = g.meals
      .map((m) => dishOf(m.dishId))
      .filter((x): x is NonNullable<typeof x> => !!x)
      .map((x) => scopedMenuStatement(x.dish, x.ingredients, g.filter === "vegan" ? "vegan" : "vegetarian"))
      .filter((v): v is ScopedVerdict => !!v);
    out.push({ place: g.place, filter: g.filter, verdicts });
  }
  return out;
}

/** The fixed seed for the P-106-1 validation sample (owner, 29 Nov 2026 23:40 UTC): the same 10 meals on every run. */
export const SCOPED_SAMPLE_SEED = "P-106-1/2026-11-29";
const rank = (seed: string, id: string) => {
  let h = 2166136261;
  for (const ch of `${seed}|${id}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h;
};

/**
 * The P-106-1 validation sample: up to `size` of the meals resting only on the whole-menu statement (those that would
 * qualify and those still waiting for listed ingredients), drawn by a fixed seed so the draw is
 * repeatable and does not depend on the order the meals arrive in. Meals for a person are never in it: they stay
 * withheld and are decided one by one. Drawing a sample decides nothing.
 */
export function scopedValidationSample(verdicts: ScopedVerdict[], size = 10, seed = SCOPED_SAMPLE_SEED): ScopedVerdict[] {
  return [...new Map(verdicts.filter((v) => v.outcome !== "person").map((v) => [v.dishId, v])).values()]
    .sort((a, b) => rank(seed, a.dishId) - rank(seed, b.dishId) || a.dishId.localeCompare(b.dishId))
    .slice(0, size);
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const priceOf = (d: Pick<MenuDish, "facts">) => {
  const f = d.facts.find((x) => x.kind === "price" && !x.unknown);
  const v = f?.value as { usd?: string | number } | undefined;
  return v?.usd != null && v.usd !== "" ? String(v.usd) : null;
};

export type SharedMenu = {
  url: string;
  branches: { placeId: string; label: string; dishes: number }[];
  /** Dishes drafted at two or more branches from this page (same name once accents and punctuation are ignored). */
  sharedDishes: number;
  /** Dishes found at only one branch: kept per branch, never copied to the others. */
  branchOnly: number;
  /** Shared dishes whose drafted prices differ between branches: prices stay per branch. */
  priceDiffers: number;
  /** Shared dishes with the same drafted price everywhere it is known. */
  priceSame: number;
};

/**
 * Pages that two or more researched restaurants were drafted from: the duplicated research a shared brand menu would
 * avoid, and the differences that must stay per branch. A page that only lists the branches (a locations page) is
 * not a menu and is left out.
 */
export function sharedMenus(places: Pick<MenuPlace, "placeId" | "label" | "sources" | "dishes">[]): SharedMenu[] {
  const byUrl = new Map<string, { place: (typeof places)[number]; dishes: MenuDish[] }[]>();
  for (const p of places) {
    for (const s of p.sources) {
      const dishes = p.dishes.filter((d) => d.facts.some((f) => f.kind === "menu_item" && f.sourceId === s.sourceId));
      if (!dishes.length) continue;
      const list = byUrl.get(s.url) ?? [];
      list.push({ place: p, dishes });
      byUrl.set(s.url, list);
    }
  }
  const out: SharedMenu[] = [];
  for (const [url, list] of byUrl) {
    if (list.length < 2) continue;
    const names = new Map<string, MenuDish[]>();
    for (const b of list) for (const d of b.dishes) names.set(norm(d.label), [...(names.get(norm(d.label)) ?? []), d]);
    const shared = [...names.values()].filter((ds) => ds.length >= 2);
    const priced = shared.map((ds) => [...new Set(ds.map(priceOf).filter((x): x is string => x !== null))]);
    out.push({
      url,
      branches: list.map((b) => ({ placeId: b.place.placeId, label: b.place.label, dishes: b.dishes.length })),
      sharedDishes: shared.length,
      branchOnly: [...names.values()].filter((ds) => ds.length === 1).length,
      priceDiffers: priced.filter((p) => p.length > 1).length,
      priceSame: priced.filter((p) => p.length === 1).length,
    });
  }
  return out.sort((a, b) => b.sharedDishes - a.sharedDishes);
}

/**
 * P-106-1 adopted for VEGETARIAN only (owner decision 1, 30 Nov 2026 18:38 UTC, A-1130-1838; docs/109 section 1).
 * A meal whose vegetarian support rests only on its restaurant's whole-menu vegan statement counts as diet-supported
 * for vegetarian when the restaurant is listed here and the meal's own entry has nothing that speaks against vegetarian
 * (scopedMenuStatement says "would_qualify"). It never covers vegan, egg-free or allergens, never includes a meal for
 * members and never publishes anything. Reversible: set `state` to "paused" and every such meal stops counting at once;
 * nothing is written to the database, so there is nothing to undo there.
 */
export const P106_1_VEGETARIAN = {
  id: "P-106-1/vegetarian",
  approval: "A-1130-1838",
  state: "active" as "active" | "paused",
  places: ["Next Level Veggie Grill"] as readonly string[],
  statement: "Next Level Veggie Grill locations serve our All American Vegan Menu",
  sample: { seed: "P-106-1-vegetarian/2026-11-30", size: 10, checkedOn: "2026-11-30", result: "pass" as "pass" | "fail", materialDefects: 0 },
};

/** Whether P-106-1 (vegetarian) lets this statement-only meal count as diet-supported for vegetarian. */
export function statementCountsForVegetarian(place: string, dish: Pick<MenuDish, "dishId" | "label" | "facts">, ingredients: string[], policy = P106_1_VEGETARIAN): boolean {
  if (policy.state !== "active" || !policy.places.includes(place)) return false;
  return scopedMenuStatement(dish, ingredients, "vegetarian")?.outcome === "would_qualify";
}

/**
 * What a restaurant's whole-menu statement may say about one meal wherever meals are shown or filtered (owner,
 * 1 Dec 2026 14:49 UTC, A-1201-1449: "Do not elevate the Next Level Veggie Grill vegetarian-only evidence into vegan or
 * egg-free eligibility"). When every diet word on a meal is a whole-menu statement, the meal is never treated as vegan
 * (and so never egg-free); it is vegetarian only where P-106-1 covers it, and otherwise says nothing. A meal with its
 * own dish-level diet word is left exactly as it is.
 */
export function statementOnlyClaims(place: string, dish: Pick<MenuDish, "dishId" | "label" | "facts">, ingredients: string[]): { vegan: null; vegetarian: "yes" | null } | null {
  const labels = dish.facts.filter((f) => f.kind === "dietary_status" && !f.unknown && f.value?.status === "yes" && (f.subject === "vegan" || f.subject === "vegetarian"));
  if (!labels.length) return null;
  const wholeMenu = (f: (typeof labels)[number]) => /whole menu/i.test(f.machineCheck?.detail ?? "");
  if (!labels.every(wholeMenu)) return null;
  return { vegan: null, vegetarian: statementCountsForVegetarian(place, dish, ingredients) ? "yes" : null };
}
