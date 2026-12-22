import { DIET_EVIDENCE_DAYS } from "./evidence-freshness";
import { z } from "zod";
import { brandOf } from "./review-sittings";
import { areaInHood, HOODS, type Hood } from "./neighbourhoods";
import { FILTERS, type Filter, type Verification } from "./verification";

/**
 * The single Boston scoreboard (owner directive 29 Nov 2026 02:42 UTC, Phase 3.5). Every count answers one question
 * and none is added to another: a directory listing is an identity, a researched menu is not a verified one, a
 * source match is not a diet confirmation, and nothing eligible is visible until the founder includes it.
 */
export const scoreboardListingsSchema = z.array(
  z.object({
    area: z.string().nullable(),
    listings: z.number().int(),
    verified: z.number().int(),
    corroborated: z.number().int(),
    singleSource: z.number().int(),
    withCuisine: z.number().int(),
    cuisines: z.number().int(),
  }),
);
export type ScoreboardListings = z.infer<typeof scoreboardListingsSchema>;

/** The area threshold: independent restaurants (different brands) with real vegetarian-relevant menu evidence. */
export const AREA_RESTAURANTS = 3;
/** A restaurant counts toward its area when this many of its complete meals are source-matched vegetarian candidates. */
export const MEALS_PER_RESTAURANT = 3;

export type ScoreMeal = {
  place: string;
  placeId: string;
  area: string | null;
  cuisines: string[];
  retrievedAt: string | null;
  v: Pick<Verification, "source" | "diet" | "eligibility" | "nutrition">;
  autoMatched: boolean;
  founderReviewed: boolean;
  memberEligible: boolean;
  included: boolean;
  /** The vegetarian/vegan support rests only on a whole-menu statement (P-106-1: counts for vegetarian only where its policy applies). */
  menuStatementOnly?: boolean;
  /** P-106-1 for vegetarian applies (A-1130-1838): the statement-only meal counts as vegetarian diet support. */
  statementPolicyVegetarian?: boolean;
};

export type AreaScore = {
  hood: Hood;
  listings: number;
  identityVerified: number;
  identityCorroborated: number;
  singleSource: number;
  directoryCuisines: number;
  researchedRestaurants: number;
  vegRelevantRestaurants: number;
  independentVegRestaurants: number;
  meals: number;
  sourceMatched: number;
  eligible: Record<Filter, number>;
  sourceExceptions: number;
  dietExceptions: number;
  printedProtein: number;
  estimatedProtein: number;
  unknownProtein: number;
  memberEligible: number;
  memberVisible: number;
  menuCuisines: number;
  oldestSource: string | null;
  level: "menus" | "some_menus" | "directory_only";
  /** Restaurants with at least one member-eligible meal (none today: no meal has a diet review). */
  memberEligibleRestaurants: number;
  /** Every researched restaurant in the area and why it does or doesn't count toward the threshold. */
  restaurants: RestaurantScore[];
};

/** One researched restaurant: the three separate counts the owner asked for (29 Nov 2026 23:40 UTC, item 6). */
export type RestaurantScore = {
  placeId: string;
  place: string;
  brand: string;
  meals: number;
  sourceMatched: number;
  /** Complete meals that are source-matched AND whose menu supports vegetarian or vegan: "diet-supported choices". */
  dietSupported: number;
  /** Meals supported only by a whole-menu statement that P-106-1 (vegetarian) does not cover: shown, never counted. */
  statementOnly: number;
  memberEligible: number;
  /** Whether it counts toward the area's 3 independent restaurants, and if not, the first reason. */
  counts: boolean;
  why: string;
};

const isVegCandidate = (m: ScoreMeal) => m.v.source === "A" && (m.v.diet.vegetarian.outcome === "candidate" || m.v.diet.vegan.outcome === "candidate");
/** Counts toward the threshold: a vegetarian candidate whose support is on the dish itself, not only a whole-menu statement. */
const countsForThreshold = (m: ScoreMeal) => isVegCandidate(m) && (!m.menuStatementOnly || !!m.statementPolicyVegetarian);

export function scoreAreas(listings: ScoreboardListings, meals: ScoreMeal[]): AreaScore[] {
  return HOODS.map((hood) => {
    const ls = listings.filter((l) => l.area && areaInHood(l.area, hood));
    const ms = meals.filter((m) => m.area && areaInHood(m.area, hood));
    const places = [...new Set(ms.map((m) => m.placeId))];
    const vegPlaces = places.filter((id) => ms.filter((m) => m.placeId === id && countsForThreshold(m)).length >= MEALS_PER_RESTAURANT);
    const brands = new Set(vegPlaces.map((id) => brandOf(ms.find((m) => m.placeId === id)!.place)));
    const dates = ms.map((m) => m.retrievedAt).filter((d): d is string => !!d).sort();
    const independent = brands.size;
    const counted = new Set<string>();
    const restaurants: RestaurantScore[] = places
      .map((id) => {
        const own = ms.filter((m) => m.placeId === id);
        const place = own[0].place;
        const dietSupported = own.filter(countsForThreshold).length;
        const statementOnly = own.filter((m) => isVegCandidate(m) && m.menuStatementOnly && !m.statementPolicyVegetarian).length;
        const sourceMatched = own.filter((m) => m.v.source === "A").length;
        return { placeId: id, place, brand: brandOf(place), meals: own.length, sourceMatched, dietSupported, statementOnly, memberEligible: own.filter((m) => m.memberEligible).length };
      })
      .sort((a, b) => b.dietSupported - a.dietSupported || a.place.localeCompare(b.place))
      .map((r) => {
        let why: string;
        let counts = false;
        if (r.sourceMatched === 0) why = "No meal matched to the saved menu yet";
        else if (r.dietSupported === 0 && r.statementOnly > 0)
          why = `${r.statementOnly} meals rest only on a whole-menu statement and their own entry has a word against it`;
        else if (r.dietSupported === 0) why = "No meal whose menu says vegetarian or vegan";
        else if (r.dietSupported < MEALS_PER_RESTAURANT) why = `Only ${r.dietSupported} of the ${MEALS_PER_RESTAURANT} labelled vegetarian meals needed`;
        else if (counted.has(r.brand)) why = "Same brand as a restaurant already counted here";
        else {
          counted.add(r.brand);
          counts = true;
          why = `${r.dietSupported} labelled vegetarian meals`;
        }
        return { ...r, counts, why };
      });
    return {
      memberEligibleRestaurants: restaurants.filter((r) => r.memberEligible > 0).length,
      restaurants,
      hood,
      listings: ls.reduce((a, l) => a + l.listings, 0),
      identityVerified: ls.reduce((a, l) => a + l.verified, 0),
      identityCorroborated: ls.reduce((a, l) => a + l.corroborated, 0),
      singleSource: ls.reduce((a, l) => a + l.singleSource, 0),
      directoryCuisines: Math.max(0, ...ls.map((l) => l.cuisines)),
      researchedRestaurants: places.length,
      vegRelevantRestaurants: vegPlaces.length,
      independentVegRestaurants: independent,
      meals: ms.length,
      sourceMatched: ms.filter((m) => m.v.source === "A").length,
      eligible: Object.fromEntries(FILTERS.map((f) => [f, ms.filter((m) => m.v.eligibility[f]).length])) as Record<Filter, number>,
      sourceExceptions: ms.filter((m) => m.v.source !== "A").length,
      dietExceptions: ms.filter((m) => FILTERS.some((f) => m.v.diet[f].outcome === "B")).length,
      printedProtein: ms.filter((m) => m.v.nutrition === "published" || m.v.nutrition === "published_range").length,
      estimatedProtein: ms.filter((m) => m.v.nutrition === "restaurant_estimate" || m.v.nutrition === "usda_range").length,
      unknownProtein: ms.filter((m) => m.v.nutrition === "unknown").length,
      memberEligible: ms.filter((m) => m.memberEligible).length,
      memberVisible: ms.filter((m) => m.included).length,
      menuCuisines: new Set(ms.flatMap((m) => m.cuisines)).size,
      oldestSource: dates[0] ?? null,
      level: independent >= AREA_RESTAURANTS ? "menus" : places.length ? "some_menus" : "directory_only",
    };
  });
}

export const LEVEL_WORDS: Record<AreaScore["level"], string> = {
  menus: "Researched menus: meets the 3-restaurant threshold",
  some_menus: "Some researched menus: below the threshold",
  directory_only: "Directory only: no researched menu yet",
};

/** A saved menu older than this many days is called stale on the scoreboard. */
export const STALE_DAYS = DIET_EVIDENCE_DAYS;

export type AreaGap = { stage: "directory" | "research" | "source" | "diet" | "threshold" | "review" | "inclusion" | "freshness"; words: string; next: string };

/**
 * Why an area has no meals a member can see, stage by stage, earliest blocking stage first (sprint directive
 * 29 Nov 2026, item 3.5). Every line comes from the counts above; nothing is guessed, and a later stage is listed only
 * when every earlier one has something in it, except freshness, which is always reported.
 */
export function areaGaps(a: AreaScore, today = new Date()): AreaGap[] {
  const out: AreaGap[] = [];
  const veg = Math.max(a.eligible.vegetarian, a.eligible.vegan);
  if (a.listings === 0) out.push({ stage: "directory", words: "No directory listings in this area.", next: "Check the area's boundary and the map import." });
  else if (a.researchedRestaurants === 0)
    out.push({ stage: "research", words: `${a.listings} directory listings, but no restaurant menu researched here yet.`, next: "Needs an approved official restaurant source in this area." });
  else if (a.sourceMatched === 0)
    out.push({ stage: "source", words: `${a.researchedRestaurants} researched ${a.researchedRestaurants === 1 ? "menu" : "menus"}, but no meal matches its saved page yet.`, next: "Settle the source exceptions from the saved pages." });
  else if (veg === 0)
    out.push({ stage: "diet", words: `${a.sourceMatched} source-matched meals, but none states a vegetarian or vegan diet in a form the rules accept.`, next: "Look for restaurants whose own menus label dishes, or a group rule you approve." });
  else if (a.independentVegRestaurants < AREA_RESTAURANTS)
    out.push({
      stage: "threshold",
      words: `${a.independentVegRestaurants} of ${AREA_RESTAURANTS} independent restaurants with at least ${MEALS_PER_RESTAURANT} vegetarian meals.`,
      next: `Research ${AREA_RESTAURANTS - a.independentVegRestaurants} more restaurant${AREA_RESTAURANTS - a.independentVegRestaurants === 1 ? "" : "s"} with labelled menus here.`,
    });
  if (a.researchedRestaurants > 0 && veg > 0 && a.memberEligible === 0)
    out.push({ stage: "review", words: `${veg} ${veg === 1 ? "meal would" : "meals would"} qualify, but none has your diet review yet.`, next: "Your review of a sample, or a group rule you approve." });
  if (a.memberEligible > 0 && a.memberVisible === 0)
    out.push({ stage: "inclusion", words: `${a.memberEligible} member-eligible ${a.memberEligible === 1 ? "meal" : "meals"}, none included yet.`, next: "Your inclusion decision." });
  if (a.oldestSource) {
    const days = Math.floor((today.getTime() - new Date(a.oldestSource).getTime()) / 86_400_000);
    if (days > STALE_DAYS) out.push({ stage: "freshness", words: `The oldest saved menu here is ${days} days old.`, next: "Recheck that menu at its source." });
  }
  return out;
}
