import { DIET_EVIDENCE_DAYS } from "./evidence-freshness";
import { HOODS, metersBetween, type Hood } from "./neighbourhoods";
import type { PreviewMeal, ProteinBasis } from "./menu-preview";

/**
 * Location-first, protein-first discovery (owner directive 30 Nov 2026 18:38 UTC, A-1130-1838, parts 2 to 4; docs/109).
 *
 * Pure helpers shared by Discover's "Near you" cards and a restaurant page's "Top protein dishes":
 * - the restaurant's top protein dish (a known figure only; a range ranks by its low end);
 * - an honest "average known protein per dish": comparable meals only, unknowns left out, the count shown,
 *   the restaurant's own figures and USDA estimates never mixed, and no average at all below a minimum;
 * - the order of restaurants from a chosen point, computed where it is called (in the browser for a person's
 *   own location, so their position never leaves the device).
 */

/** The restaurant's own figures (printed, printed range, its own estimate) versus our USDA estimates. */
export type ProteinSource = "restaurant" | "usda";
export const sourceOf = (b: ProteinBasis): ProteinSource | null =>
  b === "published" || b === "published_range" || b === "restaurant_estimate" ? "restaurant" : b === "usda_range" ? "usda" : null;

/** At least this many meals with a comparable known figure, and at least this share of the eligible meals. */
export const AVERAGE_MIN_MEALS = 3;
export const AVERAGE_MIN_SHARE = 0.5;

/**
 * A figure is comparable with the others when it is for the meal as served. A figure for a set weight or count
 * ("4 oz", "3 pcs", "per 100 g") or for one of several sizes ("Small") is not, so it never enters an average.
 */
const AS_SERVED = /^(one size|regular|entree|entrée|meal|plate|bowl|serving|1 (serving|order|bowl|plate|meal))$/i;
export function comparable(m: Pick<PreviewMeal, "protein">): boolean {
  if (m.protein.low === null || m.protein.high === null) return false;
  const p = m.protein.portion?.trim();
  return !p || AS_SERVED.test(p.replace(/^per\s+/i, ""));
}

const mid = (m: Pick<PreviewMeal, "protein">) => ((m.protein.low ?? 0) + (m.protein.high ?? 0)) / 2;

export type ProteinAverage =
  | {
      kind: "average";
      source: ProteinSource;
      grams: number;
      /** Meals whose figure was used, out of the eligible meals. */
      used: number;
      eligible: number;
      /** Of those used: printed or the restaurant's own estimate, versus a USDA estimate. */
      published: number;
      estimated: number;
      /** Some eligible meals have no comparable figure. */
      incomplete: boolean;
    }
  | { kind: "too_few"; known: number; eligible: number }
  | { kind: "none"; eligible: number };

/**
 * The average known protein per meal, from the meals that fit the person's diet ("eligible": complete meals shown in
 * discovery, already filtered by the caller). The restaurant's own figures are used when there are enough; otherwise
 * USDA estimates alone, labelled as estimates. Never a mix, never an unknown counted as zero.
 */
export function proteinAverage(eligible: Pick<PreviewMeal, "protein">[]): ProteinAverage {
  const n = eligible.length;
  const enough = (k: number) => k >= AVERAGE_MIN_MEALS && k >= Math.ceil(n * AVERAGE_MIN_SHARE);
  const groups = (["restaurant", "usda"] as const).map((source) => ({ source, meals: eligible.filter((m) => comparable(m) && sourceOf(m.protein.basis) === source) }));
  const pick = groups.find((g) => enough(g.meals.length));
  if (pick) {
    const grams = Math.round(pick.meals.reduce((s, m) => s + mid(m), 0) / pick.meals.length);
    const published = pick.meals.filter((m) => m.protein.basis !== "usda_range").length;
    return { kind: "average", source: pick.source, grams, used: pick.meals.length, eligible: n, published, estimated: pick.meals.length - published, incomplete: pick.meals.length < n };
  }
  const known = eligible.filter((m) => m.protein.low !== null).length;
  return known > 0 ? { kind: "too_few", known, eligible: n } : { kind: "none", eligible: n };
}

/** Plain words for an average, for a card or a restaurant page. */
export function averageWords(a: ProteinAverage): string {
  if (a.kind === "none") return a.eligible ? "No protein figures on this menu yet" : "No meals to compare";
  if (a.kind === "too_few") return `Protein known for ${a.known} of ${a.eligible} ${a.eligible === 1 ? "meal" : "meals"}: too few for an average`;
  const from = `from ${a.used} of ${a.eligible} meals`;
  return a.source === "restaurant" ? `About ${a.grams} g protein per meal on average (${from}, the restaurant's own figures)` : `About ${a.grams} g protein per meal on average (${from}, USDA estimates, not the restaurant's figures)`;
}

/** The highest-protein meal with a known figure (ranked by its low end), or null. */
export function topProtein<T extends Pick<PreviewMeal, "protein" | "label">>(meals: T[]): T | null {
  let best: T | null = null;
  for (const m of meals) {
    if (m.protein.sortValue === null) continue;
    if (!best || m.protein.sortValue > (best.protein.sortValue ?? -1) || (m.protein.sortValue === best.protein.sortValue && m.label < best.label)) best = m;
  }
  return best;
}

/** "32 g" for a figure, "18 to 26 g" for a range, null when unknown. */
export function gramsText(p: PreviewMeal["protein"]): string | null {
  if (p.low === null || p.high === null) return null;
  const g = (x: number) => String(Math.round(x));
  return p.low === p.high ? `${g(p.low)} g` : `${g(p.low)} to ${g(p.high)} g`;
}

/** Short basis words for a card. */
export const BASIS_SHORT: Record<ProteinBasis, string> = {
  published: "printed by the restaurant",
  published_range: "range printed by the restaurant",
  restaurant_estimate: "restaurant's estimate",
  usda_range: "USDA estimate",
  unknown: "not known",
};

/** Where to measure from: a person's position (never stored or sent), a neighbourhood centre, or a listed place. */
export type Origin = { kind: "me" | "hood" | "place"; lat: number; lon: number; label: string; hoodKey?: string };

export const hoodOrigin = (h: Hood): Origin => ({ kind: "hood", lat: h.lat, lon: h.lon, label: `${h.label} (from ${h.centre})`, hoodKey: h.key });

/** The neighbourhood a point is closest to, by its centre, or null when it is far (over 5 km) from all twelve. */
export function nearestHood(p: { lat: number; lon: number }): Hood | null {
  let best: { h: Hood; d: number } | null = null;
  for (const h of HOODS) {
    const d = metersBetween(p, h);
    if (!best || d < best.d) best = { h, d };
  }
  return best && best.d <= 5000 ? best.h : null;
}

/** Restaurants by straight-line distance from the origin; without an origin, by their top protein figure. */
export function orderFrom<T extends { lat: number; lon: number; topGrams: number | null; name: string }>(rows: T[], origin: Origin | null): (T & { meters: number | null })[] {
  const withD = rows.map((r) => ({ ...r, meters: origin ? metersBetween(origin, r) : null }));
  return withD.sort((a, b) => (a.meters !== null && b.meters !== null ? a.meters - b.meters : 0) || (b.topGrams ?? -1) - (a.topGrams ?? -1) || a.name.localeCompare(b.name));
}

/**
 * Find a place to measure from by what a person typed: one of the twelve neighbourhoods (by name or centre), or a
 * restaurant we list (by name or street). Searches our own data only; nothing typed is sent to a geocoding service.
 */
export function findOrigin(q: string, places: { name: string; street: string; lat: number; lon: number }[]): Origin | null {
  const t = q.trim().toLowerCase();
  if (t.length < 2) return null;
  const hood = HOODS.find((h) => h.label.toLowerCase().includes(t) || h.centre.toLowerCase().includes(t) || h.areaPrefixes.some((a) => a.toLowerCase().startsWith(t)));
  if (hood) return hoodOrigin(hood);
  const place = places.find((p) => p.name.toLowerCase().includes(t) || p.street.toLowerCase().includes(t));
  return place ? { kind: "place", lat: place.lat, lon: place.lon, label: `${place.name}, ${place.street}` } : null;
}

/** Days since a menu was read; over this, a card says prices and dishes may have changed. */
export const STALE_DAYS = DIET_EVIDENCE_DAYS;
export function staleDays(checkedOn: string | null, now = Date.now()): number | null {
  if (!checkedOn) return null;
  const d = Math.floor((now - Date.parse(checkedOn)) / 86_400_000);
  return d > STALE_DAYS ? d : null;
}

/** One restaurant card on Discover: everything shown is computed on the server from the drafted menu. */
export type NearbyCard = {
  slug: string;
  name: string;
  street: string;
  area: string | null;
  lat: number;
  lon: number;
  cuisine: string | null;
  /** Meals that fit the person's diet (or every complete meal when they chose none). */
  meals: number;
  vegetarian: number;
  vegan: number;
  top: { dishId: string; label: string; grams: string; basis: string; source: ProteinSource } | null;
  topGrams: number | null;
  average: ProteinAverage;
  averageText: string;
  /** "$12 to $18" from current prices only; null when the menu prints none. */
  price: string | null;
  /** Days since the menu was read, when over STALE_DAYS. */
  staleDays: number | null;
  /** The viewer's own rating of a meal here (their own reviews only). */
  myRating: number | null;
};

type CardPlace = { slug: string; name: string; street: string; area: string | null; lat: number; lon: number; cuisines: { cuisine: string; basis: string }[] };

const usd = (x: number) => "$" + (Number.isInteger(x) ? String(x) : x.toFixed(2));

/** Build the card for one restaurant from the meals that fit (the caller applies the person's diet lens). */
export function nearbyCard(p: CardPlace, fitting: PreviewMeal[], myRatings: Map<string, number> = new Map(), now = Date.now()): NearbyCard {
  const top = topProtein(fitting);
  const average = proteinAverage(fitting);
  const prices = fitting.map((m) => (m.priceUsd === null ? null : Number(m.priceUsd))).filter((x): x is number => x !== null && Number.isFinite(x));
  const lo = prices.length ? Math.min(...prices) : null;
  const hi = prices.length ? Math.max(...prices) : null;
  const price = lo === null || hi === null ? null : lo === hi ? usd(lo) : `${usd(lo)} to ${usd(hi)}`;
  const checked = fitting.map((m) => m.checkedOn).filter((x): x is string => !!x).sort()[0] ?? null;
  const ratings = fitting.map((m) => myRatings.get(m.dishId)).filter((x): x is number => typeof x === "number");
  const source = top ? sourceOf(top.protein.basis) : null;
  return {
    slug: p.slug,
    name: p.name,
    street: p.street,
    area: p.area,
    lat: p.lat,
    lon: p.lon,
    cuisine: p.cuisines.find((c) => c.basis === "dataset_primary")?.cuisine ?? null,
    meals: fitting.length,
    vegetarian: fitting.filter((m) => m.diet === "vegetarian_stated" || m.diet === "vegan_stated").length,
    vegan: fitting.filter((m) => m.diet === "vegan_stated").length,
    top: top && source ? { dishId: top.dishId, label: top.label, grams: gramsText(top.protein)!, basis: BASIS_SHORT[top.protein.basis], source } : null,
    topGrams: top?.protein.sortValue ?? null,
    average,
    averageText: averageWords(average),
    price,
    staleDays: staleDays(checked, now),
    myRating: ratings.length ? Math.max(...ratings) : null,
  };
}
