// Which evidence needs checking again, and in what order (owner directive 22 Dec 2026, Boston A). Pure and read-only:
// it never changes a date, a record or a decision, and being on this list renews nothing. A person or a permitted,
// recorded new reading of the source is what renews evidence.

/** How many days before the 60-day limit an item counts as "soon". */
export const SOON_DAYS = 14;
export const ORDER = ["conflict", "expired", "soon", "due", "current"];
export const STATE_WORDS = {
  conflict: "Contradictory: a person must decide",
  expired: "Past its 60 days: no longer counts",
  soon: `Runs out within ${SOON_DAYS} days`,
  due: "Over 30 days old: due for a re-check",
  current: "Current",
};
const DAY = 86_400_000;
const iso = (d) => String(d).slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(`${iso(date)}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/**
 * One entry per meal. Meals already approved for members come first, then reviewed ones, then the rest; inside each
 * group contradictions, then expired, then the soonest to run out.
 * @param {{ dishId: string, dish: string, place: string, area?: string|null, approved?: boolean, reviewed?: boolean,
 *   facts: { kind: string, subject?: string|null, value?: any, unknown?: boolean, checkedOn: string, url?: string|null, check?: string|null, section?: boolean }[] }[]} meals
 * @param {string} today "YYYY-MM-DD" in Boston
 * @param {{ limit?: number, due?: number }} [rule]
 */
export function recheckQueue(meals, today, { limit = 60, due = 30 } = {}) {
  const now = Date.parse(`${iso(today)}T00:00:00Z`);
  const age = (d) => Math.round((now - Date.parse(`${iso(d)}T00:00:00Z`)) / DAY);
  const rows = meals.map((m) => {
    const known = m.facts.filter((f) => !f.unknown);
    const of = (test) => known.filter(test).sort((a, b) => iso(b.checkedOn).localeCompare(iso(a.checkedOn)));
    const item = of((f) => f.kind === "menu_item");
    const price = of((f) => f.kind === "price");
    const labels = of((f) => f.kind === "dietary_status" && ["vegan", "vegetarian"].includes(f.subject ?? ""));
    const yes = labels.filter((f) => f.value?.status === "yes");
    const flags = [];
    const flag = (code, words, person = false) => flags.push({ code, words, person });
    // Contradictions and changes between readings already on record.
    for (const s of ["vegan", "vegetarian"]) {
      const mine = labels.filter((f) => f.subject === s);
      if (mine.some((f) => f.value?.status === "yes") && mine.some((f) => f.value?.status === "no")) flag("diet_conflict", `The readings disagree on whether it is ${s}`, true);
    }
    if (labels.some((f) => f.subject === "vegan" && f.value?.status === "yes") && labels.some((f) => f.subject === "vegetarian" && f.value?.status === "no")) flag("diet_conflict", "Labelled vegan and not vegetarian", true);
    const prices = [...new Set(price.map((f) => Number(f.value?.usd).toFixed(2)))];
    if (prices.length > 1) flag("price_changed", `Two prices on record: ${prices.map((p) => `$${p}`).join(" and ")}`, true);
    for (const f of known) if (f.check === "not_found") flag("not_on_page", `The ${f.kind.replace(/_/g, " ")} was not found on the saved page`, true);
    // Missing evidence. Unknown stays unknown.
    if (!item.length) flag("no_menu_item", "No menu entry on record");
    if (!yes.length) flag("no_label", "No vegetarian or vegan statement on record");
    if (!price.length) flag("no_price", "No price on record");
    if (yes.length && yes.every((f) => f.section)) flag("section_heading", "Its diet word is a section heading, not the dish's own label", true);
    if (price[0] && age(price[0].checkedOn) > due) flag("price_old", `Price last read ${age(price[0].checkedOn)} days ago`);
    // The day the meal stops counting: its menu entry or its newest diet label, whichever is older.
    const base = item[0] && yes[0] ? [iso(item[0].checkedOn), iso(yes[0].checkedOn)].sort()[0] : null;
    const days = base === null ? null : age(base);
    const state = flags.some((f) => ["diet_conflict", "not_on_page", "price_changed"].includes(f.code)) ? "conflict" : days === null || days > limit ? "expired" : limit - days <= SOON_DAYS ? "soon" : days >= due ? "due" : "current";
    return {
      dishId: m.dishId, dish: m.dish, place: m.place, area: m.area ?? null, approved: m.approved === true, reviewed: m.reviewed === true,
      state, checkedOn: base, ageDays: days, lastDay: base === null ? null : addDays(base, limit),
      urls: [...new Set([...item, ...yes, ...price].map((f) => f.url).filter(Boolean))], flags, needsPerson: flags.some((f) => f.person),
    };
  });
  const rank = (r) => [r.approved ? 0 : r.reviewed ? 1 : 2, ORDER.indexOf(r.state), r.lastDay ?? "", r.place, r.dish];
  return rows.sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
}

/** The work as page visits: one page can renew many meals, so the shortest list is by restaurant and page. */
export function recheckPages(queue) {
  const by = new Map();
  for (const r of queue)
    for (const url of r.urls.length ? r.urls : ["(no source page on record)"]) {
      const k = `${r.place}|${url}`;
      const p = by.get(k) ?? { place: r.place, area: r.area, url, meals: 0, approved: 0, expired: 0, firstLastDay: null, dishes: [] };
      p.meals += 1;
      p.approved += r.approved ? 1 : 0;
      p.expired += r.state === "expired" ? 1 : 0;
      if (r.lastDay && (!p.firstLastDay || r.lastDay < p.firstLastDay)) p.firstLastDay = r.lastDay;
      p.dishes.push(r.dish);
      by.set(k, p);
    }
  return [...by.values()].sort((a, b) => b.approved - a.approved || (a.firstLastDay ?? "").localeCompare(b.firstLastDay ?? "") || b.meals - a.meals || a.place.localeCompare(b.place));
}
