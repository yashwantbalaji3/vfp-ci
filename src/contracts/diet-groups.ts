import type { MenuDish } from "./menu-review";
import { blockedBy, FILTERS, type Filter, type Verification } from "./verification";

/**
 * Group-level diet eligibility (owner directive 29 Nov 2026 02:42 UTC, Phase 2; proposal docs/102). PROPOSED ONLY:
 * nothing here confirms a diet, includes a meal or publishes anything, and no code path uses a group to change a
 * meal. It shows the founder how many decisions a group policy would take instead of one per meal.
 *
 * A group is one restaurant, one filter and one kind of restaurant wording. Only the conservative classes below can
 * ever be proposed as a group; everything else stays an exception for a person, meal by meal.
 */
export type Wording = "veg_badge" | "own_name" | "dish_label" | "menu_statement" | "section_heading";
export const WORDING_WORDS: Record<Wording, string> = {
  veg_badge: 'A separate "Veg" label on the dish\'s own entry',
  own_name: "The dish's own name says it",
  dish_label: "The diet word printed on the dish's own entry",
  menu_statement: "A statement about the whole menu",
  section_heading: "A section heading (held after the 28 Nov sample)",
};

/** Which wording classes a founder-approved policy could ever cover, per filter. */
export const GROUP_CLASSES: Record<Filter, Wording[]> = {
  vegetarian: ["veg_badge", "own_name", "dish_label"],
  vegan: ["own_name", "dish_label"],
  // Egg-free never rests on silence: only a restaurant statement or allergen list could support it, and none is a
  // group class until a separate validation shows one is reliable.
  egg_free: [],
};

export function wordingOf(d: Pick<MenuDish, "facts">, filter: Filter): Wording | null {
  const label = d.facts.find(
    (f) => f.kind === "dietary_status" && !f.unknown && f.value?.status === "yes" && (f.subject === "vegan" || (filter !== "vegan" && f.subject === "vegetarian")),
  );
  if (!label) return null;
  if (blockedBy(label)) return "section_heading";
  const detail = label.machineCheck?.detail ?? "";
  if (/separate "Veg" label/i.test(detail)) return "veg_badge";
  if (/dish's own name/i.test(detail)) return "own_name";
  if (/shortly after the dish name|on the dish's own entry/i.test(detail)) return "dish_label";
  if (/whole menu/i.test(detail)) return "menu_statement";
  return "section_heading";
}

export type DietGroup = {
  key: string;
  filter: Filter;
  place: string;
  wording: Wording;
  /** Could a founder-approved policy cover this group at all? Otherwise each meal stays an exception. */
  groupable: boolean;
  meals: { dishId: string; label: string }[];
  /** Meals to read against the saved page before the founder decides: at least 10 or 10%, or all when fewer. */
  sample: number;
};

/**
 * Groups the meals that would qualify for a filter (source result A and diet candidate). A meal with an open
 * contradiction, an unknown or a held class is never a candidate, so it never enters a group.
 */
export function dietGroups(rows: { place: string; dish: Pick<MenuDish, "dishId" | "label" | "facts">; v: Pick<Verification, "eligibility"> }[]): DietGroup[] {
  const g = new Map<string, DietGroup>();
  for (const r of rows) {
    for (const filter of FILTERS) {
      if (!r.v.eligibility[filter]) continue;
      const wording = wordingOf(r.dish, filter);
      if (!wording) continue;
      const key = `${filter}|${r.place}|${wording}`;
      const cur = g.get(key) ?? { key, filter, place: r.place, wording, groupable: GROUP_CLASSES[filter].includes(wording), meals: [], sample: 0 };
      cur.meals.push({ dishId: r.dish.dishId, label: r.dish.label });
      g.set(key, cur);
    }
  }
  for (const x of g.values()) x.sample = Math.min(x.meals.length, Math.max(10, Math.ceil(x.meals.length * 0.1)));
  return [...g.values()].sort((a, b) => FILTERS.indexOf(a.filter) - FILTERS.indexOf(b.filter) || b.meals.length - a.meals.length || a.place.localeCompare(b.place));
}

/** The founder's workload under each approach, per filter: one decision per meal today, one per group under the policy. */
export function groupWorkload(groups: DietGroup[]) {
  return Object.fromEntries(
    FILTERS.map((f) => {
      const mine = groups.filter((x) => x.filter === f);
      const grouped = mine.filter((x) => x.groupable);
      return [f, { meals: mine.reduce((a, x) => a + x.meals.length, 0), groups: grouped.length, groupedMeals: grouped.reduce((a, x) => a + x.meals.length, 0), sampleReads: grouped.reduce((a, x) => a + x.sample, 0), exceptions: mine.filter((x) => !x.groupable).reduce((a, x) => a + x.meals.length, 0) }];
    }),
  ) as Record<Filter, { meals: number; groups: number; groupedMeals: number; sampleReads: number; exceptions: number }>;
}
