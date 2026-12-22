import type { IngredientFamily } from "@/domain/dietary/families";
import { INGREDIENT_FAMILIES } from "@/domain/dietary/families";
import { describeDietChoice, familyWord, hasDietChoice, type DietChoice } from "@/domain/dietary/labels";
import { evidenceExpired, expiredWords } from "./evidence-freshness";
import { namesMeat as namesMeatWord } from "./menu-prechecks";
import type { MenuDish, MenuFact } from "./menu-review";

/**
 * One diet check for every real-menu screen (owner direction 20 Nov 2026 03:27 UTC, P0; docs/63).
 *
 * The person's saved diet (vegan, vegetarian, none) and ingredient exclusions (egg, dairy, ...) are applied to
 * every real meal the same way: in search (also from a typed or shared address), on Discover, on restaurant
 * pages, in Protein Explorer, in the diary's protein-to-go ideas, on a meal's own page and in saved meals.
 *
 * Three answers, never more hopeful than the evidence:
 *   - "eligible": the restaurant's own words cover the diet, and nothing it lists conflicts with an exclusion.
 *   - "ineligible": the restaurant says it isn't (vegan/vegetarian "no"), its name or ingredients name meat,
 *     or it lists an excluded ingredient (in its ingredient list or its allergen list). A known excluded
 *     ingredient is never a match, even when the restaurant labels the meal vegan: that is a contradiction,
 *     and the ingredient wins.
 *   - "needs_confirmation": the evidence is missing, too old (over 60 days, evidence-freshness.ts), ambiguous ("creamy sauce" for dairy) or contradictory
 *     (two labels that disagree). Unknown never becomes eligible.
 *
 * Two kinds of evidence stay apart in every answer: what the restaurant states (its diet label), and our own
 * reading of the ingredients and allergens it lists. Our reading only ever removes or holds back a meal; it
 * never adds a diet the restaurant didn't state.
 *
 * Allergens and cross-contact: the restaurant's allergen list is shown as its own words. Nothing here is an
 * allergy guarantee, and cross-contact is never assumed absent.
 */

export type Claim = "yes" | "no" | null;
export type FoundFamily = { family: IngredientFamily; word: string; from: "ingredients" | "allergens" };
export type DietEvidence = {
  veganClaim: Claim;
  vegetarianClaim: Claim;
  /** The restaurant's listed ingredients, as written; null when the menu lists none. */
  ingredients: string[] | null;
  /** The restaurant's own allergen "contains" list; null when the menu gives none. */
  allergens: string[] | null;
  /** Ingredient families the restaurant's own lists name. */
  found: FoundFamily[];
  /** Listed words that may or may not be an ingredient family ("creamy sauce" for dairy). */
  unclear: { family: IngredientFamily; word: string }[];
  /** Its name or listed ingredients name meat or fish with no vegetarian claim. */
  namesMeat: boolean;
  /** Listed ingredients that read as meat or fish although the restaurant labels the dish vegetarian or vegan. */
  meatBesideLabel?: string[];
  /**
   * Evidence FOR a diet that is more than 60 days old, with the day it was last checked (null: no date). It stays
   * recorded above and is still shown, but it supports no match. Evidence against a diet is never listed here.
   */
  expired?: Expired;
};
export type Expired = Partial<Record<"menu" | "vegan" | "vegetarian" | "allergens", string | null>>;

// Word-bounded, so "Thai eggplant" is never egg and "peanuts" never butter. Plant versions are taken out first (below).
const CHEESES = "parmesan|parmigiano|pecorino|mozzarella|ricotta|feta|cheddar|provolone|gouda|gruy[eè]re|brie|burrata|halloumi|manchego|cotija|queso|mascarpone|gorgonzola";
const FAMILY_WORDS: [IngredientFamily, RegExp][] = [
  ["egg", /\b(eggs?|egg ?wash|mayo(nnaise)?|aioli|meringue|custard)\b/i],
  ["dairy", new RegExp(`\\b(cream|creamed|cheese|cheeses|paneer|yogh?urt|ghee|labn[eé]h?|${CHEESES}|whey|casein|buttermilk|milk|butter|malai|dahi|raita|tzatziki|kefir|custard)\\b`, "i")],
  ["honey", /\bhoney\b/i],
  ["gelatin", /\bgelatine?\b/i],
  ["animal_stock", /\b(chicken|beef|pork|bone|fish|turkey|veal|lamb|duck) (stock|broth|bouillon)\b/i],
  // The family covers fish sauce, anchovy and shrimp paste (public.ingredient_families).
  ["fish_sauce", /\b(fish sauce|anchov(y|ies)|shrimp paste|bonito)\b/i],
  ["animal_rennet", /\b(animal|calf|veal|lamb) rennet\b/i],
];
/**
 * Words that say an item is NOT the animal food it is named after, so it is never read as one. Reading an item this way
 * only removes a warning: it is never evidence that the meal is vegan or free of anything (that still needs the
 * restaurant's own statement about the meal).
 */
const ANIMAL_FOOD = `milk|cream|cheese|butter|yogh?urt|mayo(?:nnaise)?|aioli|meringue|custard|tzatziki|eggs?|honey|gelatine?|fish sauce|rennet|${CHEESES}`;
const STYLE = "whipped|sour|cream|goat|smoked|shredded|garlic|chipotle|spicy|truffle|lemon|herb|sriracha|cheddar|chicken|beef|fish";
const PLANT_VERSION = new RegExp(`\\b(?:vegan|plant[ -]based|plant)[ -](?:(?:${STYLE}) ){0,2}(?:${ANIMAL_FOOD}|stock|broth|bouillon)(?: cheese)?\\b`, "gi");
const NOT_ANIMAL = /\b(coconut|almond|oat|soy|soya|cashew|rice|peanut|cocoa|nut|seed|sunflower|apple|hemp|pea|macadamia|walnut|tofu)[ -](whipped cream|sour cream|cream cheese|milk|cream|cheese|butter|yogh?urt|mayo(nnaise)?|aioli)\b/gi;
/** "Almond parmesan", "tofu ricotta": usually a plant cheese, but it can also be nuts with cheese. Held for a person, never read as cheese. */
const PLANT_CHEESE = new RegExp(`\\b(coconut|almond|soy|soya|cashew|nut|seed|sunflower|hemp|pea|macadamia|walnut|tofu)[ -](${CHEESES})\\b`, "gi");
/** "Egg-free mayonnaise", "eggless noodles", "dairy-free cream": the item's own words rule out that one family, and no other. */
const FREE_OF: Partial<Record<IngredientFamily, RegExp>> = {
  egg: /\b(egg[ -]?free|eggless|no eggs?|without eggs?)\b/gi,
  dairy: /\b(dairy[ -]?free|non[ -]?dairy|milk[ -]free|no dairy|without dairy)\b/gi,
  gelatin: /\b(gelatine?[ -]free|no gelatine?|without gelatine?)\b/gi,
  fish_sauce: /\b(fish[ -]sauce[ -]free|anchovy[ -]free|(no|without) (fish sauce|anchov(y|ies)))\b/gi,
};
// The plain name of the food. Beside "egg-free mayonnaise" it still counts ("egg-free mayonnaise, egg").
const PLAIN_NAME: Partial<Record<IngredientFamily, RegExp>> = { egg: /\beggs?\b/i, dairy: /\b(milk|butter)\b/i, gelatin: /\bgelatine?\b/i, fish_sauce: /\b(fish sauce|anchov(y|ies))\b/i };
// Words that can hide a family without naming it. They hold a meal back; they never exclude it.
const UNCLEAR: [IngredientFamily, RegExp][] = [
  ["dairy", /\b(creamy|korma|makhani|tikka masala|naan|bechamel|alfredo|creamer|ranch|pesto)\b/i],
  ["egg", /\b(vegetarian ham|mock meat|noodles?|batter(ed)?|tempura|ranch|brioche)\b/i],
  ["fish_sauce", /\b(oyster sauce|worcestershire|dashi)\b/i],
  ["animal_rennet", /\brennet\b/i],
];

/** Plant versions named after meat, and foods whose name only sounds like it: "tempeh bacon", "oyster mushrooms", "turkey(less)". */
const PLANT_MEAT = /\b(king )?oyster mushrooms?\b|\b(tempeh|jackfruit|meatless|mock|faux|mushroom|eggplant|walnut|lentil|carrot|beet|watermelon)[ -]\w+|\b\w+ ?\(less\)/gi;
const readsAsMeat = (item: string) => namesMeatWord(item.replace(PLANT_MEAT, " "));

/** What one listed item names, after plant versions and "X-free" wording are read for what they say. */
export function readListedItem(word: string): { found: IngredientFamily[]; unclear: IngredientFamily[] } {
  const plantCheese = word.search(PLANT_CHEESE) >= 0;
  const plain = word.replace(PLANT_VERSION, " ").replace(PLANT_CHEESE, " ").replace(NOT_ANIMAL, " ").replace(/\b(vegetable|vegetarian|microbial|non[ -]animal) rennet\b/gi, " ");
  const found: IngredientFamily[] = [];
  const unclear: IngredientFamily[] = [];
  const freeOf = (family: IngredientFamily) => {
    const re = FREE_OF[family];
    return re && plain.search(re) >= 0 ? plain.replace(re, " ") : null;
  };
  for (const [family, re] of FAMILY_WORDS) {
    const rest = freeOf(family);
    if (rest === null ? re.test(plain) : PLAIN_NAME[family]!.test(rest) && !/^\s*(milk|butter)\s*$/i.test(rest)) found.push(family);
  }
  for (const [family, re] of UNCLEAR) if (!found.includes(family) && re.test(plain) && (freeOf(family) === null || /\bcreamer\b/i.test(plain))) unclear.push(family);
  if (plantCheese && !found.includes("dairy") && !unclear.includes("dairy")) unclear.push("dairy");
  return { found, unclear };
}
const ALLERGEN_FAMILY: Record<string, IngredientFamily> = { egg: "egg", eggs: "egg", dairy: "dairy", milk: "dairy" };

const claim = (d: MenuDish, subject: string): Claim => {
  const v = d.facts.find((f) => f.kind === "dietary_status" && f.subject === subject && !f.unknown)?.value?.status;
  return v === "yes" || v === "no" ? v : null;
};

/** The supporting evidence of one dish that is too old to count today. Where a fact was read more than once, the latest day counts. */
function expiredEvidence(d: MenuDish, now: number): Expired {
  const latest = (pick: (f: MenuFact) => boolean): string | null | undefined => d.facts.filter((f) => !f.unknown && pick(f)).map((f) => f.checkedOn ?? null).sort((a, b) => (b ?? "").localeCompare(a ?? ""))[0];
  const yes = (subject: string) => latest((f) => f.kind === "dietary_status" && f.subject === subject && f.value?.status === "yes");
  const out: Expired = {};
  for (const [k, on] of [
    ["menu", latest((f) => f.kind === "menu_item")],
    ["vegan", yes("vegan")],
    ["vegetarian", yes("vegetarian")],
    ["allergens", latest((f) => f.kind === "allergen_statement")],
  ] as const)
    if (on !== undefined && evidenceExpired(on, now)) out[k] = on;
  return out;
}

/** What the restaurant's own facts say about one dish or part, read the same way everywhere. */
export function dishEvidence(d: MenuDish, namesMeat: boolean, now = Date.now()): DietEvidence {
  const items = d.facts.find((f) => f.kind === "listed_ingredients" && !f.unknown)?.value?.items;
  const ingredients = Array.isArray(items) ? items.map(String) : null;
  const statement = d.facts.find((f) => f.kind === "allergen_statement" && !f.unknown && f.value?.statement === "contains")?.value?.allergens;
  const allergens = Array.isArray(statement) ? statement.map(String) : null;
  const found: FoundFamily[] = [];
  const unclear: DietEvidence["unclear"] = [];
  for (const word of ingredients ?? []) {
    const read = readListedItem(word);
    for (const family of read.found) found.push({ family, word, from: "ingredients" });
    for (const family of read.unclear) unclear.push({ family, word });
  }
  for (const a of allergens ?? []) {
    const family = ALLERGEN_FAMILY[a.toLowerCase()];
    if (family && !found.some((f) => f.family === family && f.from === "allergens")) found.push({ family, word: a, from: "allergens" });
  }
  const [veganClaim, vegetarianClaim] = [claim(d, "vegan"), claim(d, "vegetarian")];
  const meatBesideLabel = veganClaim === "yes" || vegetarianClaim === "yes" ? (ingredients ?? []).filter((w) => readsAsMeat(w) && ![...found, ...unclear].some((f) => f.word === w)) : [];
  return { veganClaim, vegetarianClaim, ingredients, allergens, found, unclear, namesMeat, meatBesideLabel, expired: expiredEvidence(d, now) };
}

export type FitStatus = "eligible" | "needs_confirmation" | "ineligible";
export type MealFit = {
  status: FitStatus;
  /** Plain reasons, the strongest first. Empty for an eligible meal with no diet chosen. */
  reasons: string[];
  /** A few words for a card: "Fits: vegan (stated)", "Needs confirmation", "Doesn't fit: lists egg". */
  short: string;
};

const listWord = (f: FoundFamily) => (f.from === "allergens" ? `its allergen list says it contains ${f.word.toLowerCase()}` : `it lists “${f.word}”`);
/** Families no vegetarian meal contains (public.ingredient_families.non_vegetarian; a database test keeps the two equal). */
export const NON_VEGETARIAN: readonly IngredientFamily[] = ["gelatin", "animal_stock", "fish_sauce", "animal_rennet"];
/** Families the restaurant must rule out for this choice. A vegetarian label already speaks for the NON_VEGETARIAN ones. */
export const bannedFamilies = (c: DietChoice): IngredientFamily[] =>
  [...new Set([...(c.diet === "vegan" ? INGREDIENT_FAMILIES : []), ...(c.exclusions as IngredientFamily[])])].sort();

/**
 * Whether a meal fits the person's diet choice. Pure, and the only place the answer is decided.
 * With no diet chosen and no exclusions, every meal that isn't left out of discovery is eligible.
 */
export function mealFit(e: DietEvidence, choice: DietChoice): MealFit {
  if (!hasDietChoice(choice)) return { status: "eligible", reasons: [], short: "" };
  const banned = bannedFamilies(choice);
  const no: string[] = [];
  const ask: string[] = [];

  // 1. Meat, and the restaurant's own "no".
  if (e.namesMeat && e.vegetarianClaim !== "yes" && e.veganClaim !== "yes") no.push("its name or ingredients name meat or fish");
  // A vegan "yes" beside a vegetarian "no" is a contradiction (held back below), not a plain "no".
  if (e.vegetarianClaim === "no" && e.veganClaim !== "yes") no.push("the restaurant says it isn't vegetarian");
  if (choice.diet === "vegan" && e.veganClaim === "no") no.push("the restaurant says it isn't vegan");

  // 2. A listed ingredient the person excludes (or the diet rules out). The ingredient wins over a label.
  const vegetarianRules = choice.diet === "vegetarian" ? NON_VEGETARIAN : [];
  const conflicts = e.found.filter((f) => banned.includes(f.family) || vegetarianRules.includes(f.family));
  for (const f of conflicts) no.push(listWord(f));
  if (conflicts.length && e.veganClaim === "yes") no.push("this contradicts the restaurant's vegan label");
  else if (conflicts.some((f) => vegetarianRules.includes(f.family)) && e.vegetarianClaim === "yes") no.push("this contradicts the restaurant's vegetarian label");

  if (no.length) {
    const first = conflicts[0];
    return {
      status: "ineligible",
      reasons: no.map(cap),
      short: first ? `Doesn't fit: ${first.from === "allergens" ? "contains" : "lists"} ${familyWord(first.family)}` : "Doesn't fit your diet",
    };
  }

  // 3. Labels that disagree.
  if (e.veganClaim === "yes" && e.vegetarianClaim === "no") ask.push("the menu's diet labels contradict each other");
  if (choice.diet !== "none") for (const w of e.meatBesideLabel ?? []) ask.push(`it lists “${w}”, which reads as meat or fish, beside a ${e.veganClaim === "yes" ? "vegan" : "vegetarian"} label`);

  // From here on only evidence checked in the last 60 days supports anything. The "no" answers above never expire.
  const old = e.expired ?? {};
  const vegan = e.veganClaim === "yes" && !("vegan" in old);
  const vegetarian = vegan || (e.vegetarianClaim === "yes" && !("vegetarian" in old));
  if ("menu" in old) ask.push(expiredWords("this menu item", old.menu));
  const oldLabel = (d: "vegan" | "vegetarian") => (e[`${d}Claim`] === "yes" && d in old ? expiredWords(`the restaurant's ${d} label`, old[d]) : null);

  // 4. The diet itself, by the restaurant's own words only.
  if (choice.diet === "vegan" && !vegan)
    ask.push(oldLabel("vegan") ?? (e.vegetarianClaim === "yes" ? "the restaurant says it's vegetarian but doesn't say it's vegan" : "the restaurant doesn't say it's vegan"));
  if (choice.diet === "vegetarian" && !vegetarian) ask.push(oldLabel("vegetarian") ?? oldLabel("vegan") ?? "the restaurant doesn't say it's vegetarian");

  // 5. Each exclusion must be ruled out by the restaurant's words: a vegan label rules out every animal family;
  //    an allergen list that leaves out egg or dairy rules those two out (they are major allergens it must name).
  for (const fam of banned) {
    if (vegan) continue;
    if (choice.diet === "vegan") continue; // already held back above unless stated vegan
    const allergenList = (fam === "egg" || fam === "dairy") && e.allergens !== null;
    if (allergenList && "allergens" in old) ask.push(expiredWords("the restaurant's allergen list", old.allergens));
    else if (!allergenList) ask.push(`${familyWord(fam)} isn't ruled out: the restaurant doesn't say`);
  }

  // 6. Ambiguous listed words for a family the person avoids.
  for (const u of e.unclear) if (banned.includes(u.family) && !vegan) ask.push(`“${u.word}” may contain ${familyWord(u.family)}`);

  if (ask.length) return { status: "needs_confirmation", reasons: [...new Set(ask)].map(cap), short: "Needs confirmation" };
  return {
    status: "eligible",
    reasons: [stated(e, choice)],
    short: `Fits: ${describeDietChoice(choice).toLowerCase()}`,
  };
}

function stated(e: DietEvidence, c: DietChoice): string {
  const current = (d: "vegan" | "vegetarian") => !(d in (e.expired ?? {}));
  const vegan = e.veganClaim === "yes" && current("vegan");
  const label = vegan ? "vegan" : e.vegetarianClaim === "yes" && current("vegetarian") ? "vegetarian" : null;
  const parts = [label ? `The restaurant says it's ${label}` : "No diet is required"];
  const ex = vegan ? [] : (c.exclusions as IngredientFamily[]);
  if (ex.length && e.allergens) parts.push(`its allergen list doesn't include ${ex.map(familyWord).join(" or ")}`);
  if (e.ingredients && e.found.length === 0) parts.push("our reading of its listed ingredients found nothing it rules out");
  return parts.join("; ");
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The allergen words for a meal page: the restaurant's own list, and never a guarantee. */
export function allergenNote(e: DietEvidence): string {
  const list = e.allergens?.length ? `The restaurant's allergen list says it contains: ${e.allergens.join(", ")}.` : "The restaurant gives no allergen list for this meal.";
  return `${list} Cross-contact isn't stated. This is not an allergy guarantee: ask the restaurant if an allergy matters.`;
}

/** What the restaurant states, kept apart from our reading of its lists. */
export function evidenceWords(e: DietEvidence): { stated: string; ourReading: string } {
  const labels = [e.veganClaim && `vegan: ${e.veganClaim}`, e.vegetarianClaim && `vegetarian: ${e.vegetarianClaim}`].filter(Boolean);
  const old = (["vegan", "vegetarian"] as const).filter((d) => d in (e.expired ?? {}));
  const again = old.length ? ` ${cap(expiredWords(`its ${old.join(" and ")} label`, e.expired![old[0]]))}, so it needs a new check before it counts.` : "";
  const stated = labels.length ? `The restaurant's own label (${labels.join(", ")}).${again}` : "The restaurant gives no diet label.";
  const ourReading = e.ingredients
    ? e.found.length || e.unclear.length
      ? `Our reading of its listed ingredients: ${[...e.found.filter((f) => f.from === "ingredients").map((f) => `“${f.word}” is ${familyWord(f.family)}`), ...e.unclear.map((u) => `“${u.word}” may contain ${familyWord(u.family)}`)].join("; ")}. Lists can be incomplete.`
      : "Our reading of its listed ingredients found no egg, dairy, honey or other animal ingredient. Lists can be incomplete."
    : "The menu lists no ingredients, so we can't check them.";
  return { stated, ourReading };
}

/**
 * Which group a meal falls in under the person's diet: shown by default ("match"), shown only in the labelled
 * "Needs confirmation" view, or left out unless the person explicitly broadens to every meal ("hidden").
 */
export type FitGroup = "match" | "needs_confirmation" | "hidden";
export const fitGroup = (f: Pick<MealFit, "status">): FitGroup => (f.status === "eligible" ? "match" : f.status === "ineligible" ? "hidden" : "needs_confirmation");

/** The views a list of real meals offers: the person's diet (default), "Needs confirmation", and every meal. */
export const FIT_VIEWS = ["mine", "check", "all"] as const;
export type FitView = (typeof FIT_VIEWS)[number];
export const readFitView = (raw: unknown): FitView => (FIT_VIEWS.includes(raw as FitView) ? (raw as FitView) : "mine");
export const inFitView = (f: Pick<MealFit, "status">, v: FitView) => (v === "all" ? true : v === "check" ? f.status === "needs_confirmation" : f.status === "eligible");

/**
 * The diet in force on a real-menu list. A saved diet choice always wins: an address's `diet=` can't widen it
 * (so a shared or typed link never silently shows a vegan person egg dishes). With no saved choice, the
 * address's `diet=vegetarian|vegan` is a temporary filter. Broadening is only ever `fit=all` (or `fit=check`),
 * which the page states.
 */
export type MealLens = { choice: DietChoice; saved: boolean; view: FitView };
export function mealLens(pref: DietChoice, dietParam: unknown, fitParam: unknown): MealLens {
  const view = readFitView(fitParam);
  if (hasDietChoice(pref)) return { choice: pref, saved: true, view };
  const d = dietParam === "vegan" || dietParam === "vegetarian" ? dietParam : "none";
  return { choice: { diet: d, exclusions: [], includeConditional: false }, saved: false, view: d === "none" ? "mine" : view };
}

/** Attach each meal's fit and keep the ones in view. Counts are for every view, so the page can offer them. */
export function applyLens<T extends { evidence: DietEvidence; excluded?: string | null }>(meals: T[], lens: Pick<MealLens, "choice" | "view">) {
  const all = meals.filter((m) => !m.excluded).map((m) => ({ ...m, fit: mealFit(m.evidence, lens.choice) }));
  const counts: Record<FitView, number> = { mine: all.filter((m) => m.fit.status === "eligible").length, check: all.filter((m) => m.fit.status === "needs_confirmation").length, all: all.length };
  return { shown: all.filter((m) => inFitView(m.fit, lens.view)), counts };
}

/**
 * A build-your-own combination fits only when every chosen part fits: one part that doesn't fit rules the
 * combination out, and one that needs confirmation holds it back. Reasons name the part.
 */
export function combinationFit(parts: { label: string; evidence: DietEvidence }[], choice: DietChoice): MealFit {
  if (!hasDietChoice(choice) || parts.length === 0) return { status: "eligible", reasons: [], short: "" };
  const fits = parts.map((p) => ({ p, f: mealFit(p.evidence, choice) }));
  const no = fits.filter((x) => x.f.status === "ineligible");
  const ask = fits.filter((x) => x.f.status === "needs_confirmation");
  if (no.length) return { status: "ineligible", reasons: no.map((x) => `${x.p.label}: ${x.f.reasons[0]?.toLowerCase() ?? "doesn't fit"}`), short: `Doesn't fit: ${no[0].p.label}` };
  if (ask.length) return { status: "needs_confirmation", reasons: ask.map((x) => `${x.p.label}: ${x.f.reasons[0]?.toLowerCase() ?? "needs confirmation"}`), short: "Needs confirmation" };
  return { status: "eligible", reasons: [`Every chosen item fits ${describeDietChoice(choice).toLowerCase()} by the restaurant's own words`], short: `Fits: ${describeDietChoice(choice).toLowerCase()}` };
}

/** Counts for the temporary diet tabs offered when no diet is saved: meals that fit each diet by the shared check. */
export function dietTabCounts<T extends { evidence: DietEvidence; excluded?: string | null }>(meals: T[]): Record<"any" | "vegetarian" | "vegan", number> {
  const n = (diet: "none" | "vegetarian" | "vegan") => applyLens(meals, { choice: { diet, exclusions: [] }, view: "mine" }).counts.mine;
  return { any: n("none"), vegetarian: n("vegetarian"), vegan: n("vegan") };
}
