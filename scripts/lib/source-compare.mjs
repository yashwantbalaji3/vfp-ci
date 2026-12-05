// Comparison of drafted menu facts with the saved text of their source page (docs/58). Pure functions,
// no database and no network; scripts/menu-source-compare.mjs records the results.
/** Lower case, accents and punctuation folded, so "Chik’n" and "CHIK'N" compare equal. */
export function fold(s) {
  return String(s ?? "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/&/g, " and ")
    .replace(/'/g, "")
    .replace(/[^a-z0-9.$]+/g, " ")
    .replace(/(?<![0-9])\.|\.(?![0-9])/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ndash: "-", mdash: "-", eacute: "é", reg: "", trade: "" };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENT[e.toLowerCase()] ?? m));
/**
 * The page's own words: visible text plus structured menu data (JSON-LD) and the labels of dietary
 * icons (alt and aria-label), which is where many menus print "vegan". Scripts and styles are dropped.
 */
export function pageText(html) {
  const s = String(html ?? "");
  const ld = [...s.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const body = s
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*?\b(?:aria-label|alt|title)="([^"]*)"[^>]*>/gi, " $1 ")
    .replace(/<[^>]+>/g, " ");
  return fold(decode(`${body} ${ld.join(" ")}`));
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (w) => new RegExp(`(?:^| )${escape(w)}(?= |$)`, "g");
/** Where a name appears: the full label, then the label without a bracketed note such as "(side)". */
export function nameHits(text, label) {
  for (const name of [fold(label), fold(String(label).replace(/\s*\([^)]*\)/g, ""))]) {
    if (!name) continue;
    const hits = [...text.matchAll(wordRe(name))].map((m) => m.index);
    if (hits.length) return { name, hits };
  }
  return { name: fold(label), hits: [] };
}
const AFTER = 450;
/**
 * Where the other dishes on the same page start: a value counts for a dish only when it appears after
 * the dish's name and before the next dish begins, so a price or protein figure printed under the
 * following dish is never credited to this one (the dish-to-value check, owner direction 19 Nov 01:08 UTC).
 * Only an entry counts as a start: the other dish's name followed closely by its own drafted price, so a
 * side named like an ingredient ("Brown rice") inside a description never cuts the window. Names that
 * contain this dish's name, or that it contains, are left out ("Tofu bowl" and "Spicy tofu bowl").
 * @param {string} text  @param {string} label  @param {{ label: string, usd?: string | null }[]} others
 */
export function otherDishStarts(text, label, others) {
  const mine = fold(label);
  const starts = new Set();
  for (const o of others ?? []) {
    const f = fold(o.label);
    if (!o.usd || !f || f === mine || f.includes(mine) || mine.includes(f)) continue;
    const forms = priceForms(o.usd);
    for (const m of text.matchAll(wordRe(f))) {
      const w = text.slice(m.index, m.index + f.length + 1 + ENTRY_PRICE_WITHIN);
      if (forms.some((x) => has(w, x) || w.includes(`$${x}`))) starts.add(m.index);
    }
  }
  return [...starts].sort((a, b) => a - b);
}
const ENTRY_PRICE_WITHIN = 200;
const windows = (text, hits, name, starts = []) =>
  hits.map((i) => {
    const from = i + name.length;
    const next = starts.find((x) => x > from);
    const limit = from + 1 + AFTER;
    return { w: text.slice(i, Math.min(limit, next ?? Infinity)), cut: next !== undefined && next < limit, tail: text.slice(i, limit) };
  });
const has = (w, token) => wordRe(fold(token)).test(w);
/** An ingredient word, allowing a plain plural difference ("rice noodle" for "rice noodles"). */
/**
 * "coconut chutney" printed as "coconut and ginger chutneys": one shared noun after a list of words joined by "and"
 * or "or" (owner, 30 Nov 2026: deterministic transcription mismatches are resolved without a person). Only the first
 * word of a two-word item is looked for this way; the last word already matches directly ("ginger chutneys").
 */
const sharedHead = (w, f) => {
  const parts = f.split(" ");
  if (parts.length !== 2) return false;
  const [mod, head] = parts.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?:^| )${mod}((?:,| and| or) [a-z]+){1,3} ${head}(?:s|es)?(?: |$)`).test(w) && new RegExp(`(?:^| )${mod}[a-z, ]*? (?:and|or) [a-z]+ ${head}`).test(w);
};
const hasItem = (w, item) => {
  const f = fold(item);
  return [f, f.replace(/s$/, ""), `${f}s`, f.replace(/es$/, "")].some((x) => x && wordRe(x).test(w)) || sharedHead(w, f);
};
const priceForms = (usd) => {
  const n = Number(usd);
  const forms = [n.toFixed(2)];
  if (Number.isInteger(n)) forms.push(String(n));
  return forms;
};
const VEG_BADGE = /(?:^| )(?<!mixed )veg(?: (?:photo|coming|soon|new|image|order|now))* ?$/;
/** A standalone "Veg" badge in the few words just before a hit of the dish name. */
export const vegBadge = (text, hits) => hits.some((i) => VEG_BADGE.test(text.slice(Math.max(0, i - 40), i)));
/** Words that, right after "vegan" or "vegetarian", make it part of an ingredient or an offer rather than a label. */
export const NOT_A_LABEL_AFTER = /^(ham|cheese|cheeses|mayo|mayonnaise|aioli|steak|chicken|chikn|chick n|beef|bacon|sausage|sausages|butter|broth|stock|egg|eggs|meat|meats|ranch|sour|cream|mozzarella|parmesan|cheddar|feta|pepperoni|burger|burgers|patty|patties|crumble|crumbles|ground|fish|shrimp|oyster|sauce|dressing|yogurt|chorizo|pork|duck|nugget|nuggets|ham s|protein|option|options|available|substitute|substitution|version|upon|on request|alternative)( |$)/;
/** A diet word standing as a label in this window: not followed by an ingredient or an offer word. */
export function labelWord(w, claim) {
  for (const m of w.matchAll(wordRe(fold(claim)))) {
    const after = w.slice(m.index + m[0].length).trimStart();
    if (!NOT_A_LABEL_AFTER.test(after)) return true;
  }
  return false;
}
const WHOLE_MENU_VEGAN = /\b(100 plant based|100 vegan|all american vegan menu|entirely plant based|fully vegan|all vegan|completely vegan|100 percent vegan)\b/;

/**
 * Compares one fact with the saved page text. Returns { result, detail }; the detail says what was
 * searched and where it was or was not found, in words a founder can check.
 */
/**
 * @param {string} text @param {any} fact @param {number[]} [starts]
 * @param {string | null} [ownPrice] the dish's own drafted price, to find its own entry
 * @param {string[]} [sectionsOnPage] the drafted section headings of this page
 */
export function compareFact(text, fact, starts = [], ownPrice = null, sectionsOnPage = []) {
  if (fact.unknown) return { result: "not_checked", detail: "Nothing to compare: the value was recorded as unknown." };
  const { name, hits } = nameHits(text, fact.dish);
  if (!hits.length) {
    return fact.kind === "menu_item"
      ? { result: "not_found", detail: `The dish name "${fact.dish}" was not found on the saved page.` }
      : { result: "not_checked", detail: `The dish name "${fact.dish}" was not found on the saved page, so its values were not compared.` };
  }
  const all = windows(text, hits, name, starts);
  const ws = all.map((x) => x.w);
  const near = (pred) => ws.some(pred);
  // Found only past the start of the next dish: the value probably belongs to that dish.
  const pastNext = (pred) => all.some((x) => x.cut && !pred(x.w) && pred(x.tail));
  const before = starts.length ? ", before the next dish starts" : "";
  const miss = (pred, words) =>
    pastNext(pred)
      ? { result: "not_found", detail: `${words} It appears only after the next dish begins, so it may belong to that dish.` }
      : { result: "not_found", detail: words };
  const v = fact.value ?? {};
  switch (fact.kind) {
    case "menu_item":
      return { result: "found", detail: `The dish name was found ${hits.length === 1 ? "once" : `${hits.length} times`} on the saved page.` };
    case "price": {
      const forms = priceForms(v.usd);
      const pred = (w) => forms.some((f) => has(w, f) || has(w, `$${f}`) || w.includes(`$${f}`));
      return near(pred)
        ? { result: "found", detail: `$${v.usd} appears shortly after the dish name${before}.` }
        : miss(pred, `$${v.usd} does not appear shortly after the dish name.`);
    }
    case "listed_ingredients": {
      const items = (v.items ?? []).map(String);
      const best = ws.map((w) => items.filter((i) => !hasItem(w, i))).sort((a, b) => a.length - b.length)[0] ?? items;
      return best.length === 0
        ? { result: "found", detail: `All ${items.length} listed ingredients appear shortly after the dish name.` }
        : { result: "not_found", detail: `Not found shortly after the dish name: ${best.slice(0, 6).join(", ")}.` };
    }
    case "allergen_statement": {
      const items = (v.allergens ?? []).map(String);
      const best = ws.map((w) => items.filter((i) => !hasItem(w, i))).sort((a, b) => a.length - b.length)[0] ?? items;
      return best.length === 0
        ? { result: "found", detail: `All ${items.length} allergens appear shortly after the dish name.` }
        : { result: "not_found", detail: `Not found shortly after the dish name: ${best.join(", ")}. The page may show allergens as symbols or a table.` };
    }
    case "dietary_status": {
      const claim = String(v.claim ?? fact.subject ?? "");
      if (v.status !== "yes") return { result: "not_checked", detail: `A "${v.status}" status is not compared automatically.` };
      // The dish's own entry: where the name is followed closely by the dish's own price, when the price is known. A
      // name also printed inside another dish's description ("freshly hand pulled noodles" in a pork soup) is not the
      // dish's entry, and a diet word after it belongs to whatever follows (validation sample, 28 Nov 2026).
      const forms = ownPrice ? priceForms(ownPrice) : [];
      const anchored = forms.length ? all.filter((x, k) => forms.some((f) => text.slice(hits[k] + name.length, hits[k] + name.length + 30).includes(f))) : [];
      const entry = anchored.length ? anchored : all;
      // The restaurant's own dish name carrying the word ("Vegan burger", "Vegetarian Fresh Roll"), found on the page.
      if (wordRe(fold(claim)).test(fold(fact.dish)) && !/\b(option|options|available)\b/.test(fold(fact.dish)))
        return { result: "found", detail: `The dish's own name, printed on the saved page, says "${claim}".` };
      // The word must be a label, not part of an ingredient or an offer: "vegetarian ham", "vegan mayo" or "vegan
      // option" never say the dish itself is vegetarian or vegan (validation sample, 28 Nov 2026).
      if (entry.some((x) => labelWord(x.w, claim))) return { result: "found", detail: `The word "${claim}" appears shortly after the dish name${anchored.length ? ", in the dish's own entry" : ""}.` };
      // "Veg" counts for vegetarian only as the dish's own label (owner decision 28 Nov 2026 17:22 UTC, item 3): a
      // separate "Veg" badge printed right before the dish name, with only card words ("photo coming soon") between.
      // "Mixed veg", "veg pulao" or a "Veg fillings" heading never count, and "Veg" never says vegan or egg-free.
      if (claim === "vegetarian" && vegBadge(text, hits))
        return { result: "found", detail: `A separate "Veg" label is printed just before the dish name, on the dish's own entry.` };
      // The section heading must be printed before the dish's entry, not just anywhere on the page.
      if (fact.section && fold(fact.section).includes(claim)) {
        const firstEntry = anchored.length ? hits[all.indexOf(anchored[0])] : hits[0];
        const heading = [...text.matchAll(wordRe(fold(fact.section)))].map((m) => m.index);
        // ...and no other drafted section of this page may start between that heading and the dish.
        const others = [...new Set(sectionsOnPage.map(fold))].filter((x) => x && x !== fold(fact.section));
        const otherAt = others.flatMap((o) => [...text.matchAll(wordRe(o))].map((m) => m.index));
        if (heading.some((h) => h < firstEntry && !otherAt.some((o) => o > h && o < firstEntry))) return { result: "found", detail: `The dish's section heading "${fact.section}" says ${claim}, and it is printed before the dish.` };
      }
      const whole = claim === "vegan" || claim === "vegetarian" ? WHOLE_MENU_VEGAN.exec(text) : null;
      if (whole) return { result: "found", detail: `A statement covering the whole menu ("${whole[1]}") says it is all vegan; the word is not next to the dish.` };
      return { result: "not_found", detail: `The word "${claim}" is not next to the dish name, in its section heading, or in a statement about the whole menu.` };
    }
    case "published_nutrition": {
      const nums = v.amount != null ? [String(v.amount)] : [v.low, v.high].filter((x) => x != null).map(String);
      if (!nums.length) return { result: "not_checked", detail: "No number to compare." };
      // A number may be printed with its unit attached ("7g pro", "240cal", "640mg").
      const num = (w, n) => new RegExp(`(?:^| |\\$)${escape(n)}(?:g|mg|kcal|cal)?(?= |$)`).test(w);
      const pred = (w) => nums.every((n) => num(w, n));
      const what = nums.length === 1 ? nums[0] : `${nums[0]} to ${nums[1]}`;
      return near(pred)
        ? { result: "found", detail: `${what} (${fact.subject}) appears shortly after the dish name${before}.` }
        : miss(pred, `${what} (${fact.subject}) does not appear shortly after the dish name.`);
    }
    default:
      return { result: "not_checked", detail: `A ${fact.kind.replace(/_/g, " ")} fact is not compared automatically.` };
  }
}

/** Of the results from several readings of one saved file: the first "found", otherwise the first reading's result. */
export function bestReading(results) {
  return results.find((r) => r.result === "found") ?? results[0];
}
