#!/usr/bin/env node
// Boston evidence assessment (owner directive 22 Dec 2026, Boston A, B and D). LOCAL ONLY and READ-ONLY: one read-only
// transaction that is rolled back. It fetches nothing from the internet and changes no record, date, decision or switch.
//
//   node scripts/boston-assess.mjs [--founder <account id>] [--out <folder>] [--today YYYY-MM-DD]
//
// Writes to the folder (and prints a summary):
//   coverage.md         the strict twelve-area scorecard, with exact gaps per area
//   recheck.md          evidence to check again, in order, by page and by meal
//   identity.md         automated corroboration of the two-source listings, by category, with every exception listed
//   identity-sample.md  the same for the founder's identity sample. Nothing is answered for the founder
//   assessment.json     all of it, for comparing one day with another
//
// "Fits" comes from the app's own diet check (src/contracts), and pages are read through the founder's own screen
// function, so this report cannot disagree with the app. AUTOMATED CORROBORATION IS NOT HUMAN VERIFICATION.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { recheckPages, recheckQueue, STATE_WORDS } from "./lib/evidence-recheck.mjs";
import { assessIdentity, CATEGORY_WORDS, findLookalikes } from "./lib/identity-assess.mjs";
import { loadContracts } from "./lib/load-contracts.mjs";
import { registryIndex } from "./lib/source-access.mjs";
import { AREAS, areaOf, BLOCK_WORDS, BRAND_PAGE_PRICES, permissionBlocks, strictScorecard } from "./lib/strict-coverage.mjs";

const url = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error("Runs only against a local database.");
const args = process.argv.slice(2);
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
const out = flag("--out");
const today = flag("--today") ?? new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const now = Date.parse(`${today}T17:00:00Z`);

const app = await loadContracts(["src/contracts/menu-preview.ts", "src/contracts/meal-eligibility.ts", "src/contracts/verification.ts", "src/contracts/evidence-freshness.ts", "src/contracts/menu-review.ts"]);

const client = new pg.Client({ connectionString: url });
await client.connect();
const rows = async (sql, params) => (await client.query(sql, params)).rows;
let raw;
try {
  await client.query("begin read only");
  const founders = await rows(
    `select r.user_id::text id from public.role_assignments r join auth.users u on u.id = r.user_id
      where r.role = 'publisher' and coalesce(u.email, '') not like '%@example.invalid' and ($1::text is null or r.user_id::text = $1)`, [flag("--founder")]);
  if (founders.length !== 1) throw new Error(`Expected exactly one founder account here, found ${founders.length}; name one with --founder.`);
  const places = await rows(`
    select p.id, p.label, pl.area, pl.cuisines, pl.name listing, pl.identity_status,
           exists (select 1 from staging.member_beta_places b where b.place_id = p.id) enrolled
      from staging.places p join staging.live_catalog_links k on k.staging_place = p.id
      join public.place_listings pl on pl.candidate_id = k.candidate_id and pl.market_slug = 'boston'
     where not p.is_demo order by p.label`);
  const checks = new Map((await rows(`
    select d.id, staging.tester_meal_checks(d.id) c, staging.tester_meal_included(d.id) included,
           exists (select 1 from (select distinct on (dish_id) decision from staging.tester_meal_decisions where dish_id = d.id order by dish_id, decided_at desc) x where x.decision = 'include') approved
      from staging.dishes d where not d.is_demo`)).map((r) => [r.id, r]));
  const menus = [];
  await client.query("set local role authenticated");
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: founders[0].id, role: "authenticated" })]);
  for (const p of places) menus.push({ place: p, menu: (await rows("select public.menu_review_place($1) m", [p.id]))[0].m });
  await client.query("reset role");
  const listings = await rows(`
    select pl.candidate_id id, pl.name, pl.street, pl.area, pl.lat, pl.lon, pl.identity_status, c.flags
      from public.place_listings pl join catalog_import.place_candidates c on c.id = pl.candidate_id
     where pl.market_slug = 'boston' and pl.visibility <> 'withdrawn'`);
  const sample = await rows(`
    select i.candidate_id id, i.stratum, i.outcome, c.name, c.street, c.lat, c.lon, c.flags, s.seed
      from catalog_import.identity_sample_items i join catalog_import.place_candidates c on c.id = i.candidate_id
      join (select id, seed from catalog_import.identity_samples order by drawn_at desc limit 1) s on s.id = i.sample_id order by i.stratum, c.name`);
  const ids = [...new Set([...listings.filter((l) => l.identity_status !== "single_source").map((l) => l.id), ...sample.map((s) => s.id)])];
  const records = await rows(`
    select k.candidate_id id, r.source_key, s.title, r.name, r.street, r.postcode, r.lat, r.lon, r.status_hint, r.present, r.website, k.match_method
      from catalog_import.candidate_links k join catalog_import.source_records r on r.id = k.record_id join catalog_import.sources s on s.key = r.source_key
     where k.candidate_id = any($1::uuid[])`, [ids]);
  const sites = await rows(`
    select distinct pl.candidate_id id, pl.area, nullif(trim(r.website), '') website
      from public.place_listings pl join catalog_import.candidate_links k on k.candidate_id = pl.candidate_id
      join catalog_import.source_records r on r.id = k.record_id
     where pl.market_slug = 'boston' and pl.visibility <> 'withdrawn'`);
  const releases = await rows("select distinct on (source_key) source_key, release, retrieved_at::date::text retrieved from catalog_import.import_runs where status = 'completed' order by source_key, retrieved_at desc");
  raw = { places, checks, menus, listings, sample, records, releases, sites };
} finally {
  await client.query("rollback").catch(() => {});
  await client.end();
}

// ---------------------------------------------------------------- meals, read exactly as the app reads them
const cuisineOf = (c) => (c ?? []).find((x) => x && typeof x === "object" && x.basis !== "possibly")?.cuisine ?? null;
const meals = [];
for (const { place, menu } of raw.menus) {
  const parsed = app.menuPlaceSchema.parse(menu);
  const read = new Map(app.previewMeals(parsed, now).map((m) => [m.dishId, m]));
  const urlOf = (id) => parsed.sources.find((s) => s.sourceId === id)?.url ?? null;
  for (const d of parsed.dishes) {
    const m = read.get(d.dishId);
    const c = raw.checks.get(d.dishId);
    if (!m || !c) continue;
    const facts = d.facts.map((f) => ({
      kind: f.kind, subject: f.subject, value: f.value, unknown: f.unknown, checkedOn: f.checkedOn, url: urlOf(f.sourceId),
      check: f.machineCheck?.result ?? null, section: app.blockedBy(f) !== null,
    }));
    const yes = facts.filter((f) => f.kind === "dietary_status" && !f.unknown && f.value?.status === "yes" && ["vegan", "vegetarian"].includes(f.subject));
    const price = facts.find((f) => f.kind === "price" && !f.unknown);
    const fits = Object.fromEntries(app.FILTERS.map((f) => [f, app.mealFit(m.evidence, app.FILTER_CHOICE[f]).status]));
    const sourceBacked = c.c.meal === true && c.c.rights === true && c.c.stated === true;
    meals.push({
      dishId: d.dishId, dish: d.label, placeId: place.id, place: place.label, area: place.area, cuisine: cuisineOf(place.cuisines), enrolled: place.enrolled,
      complete: c.c.meal === true, sourceBacked, reviewed: c.c.reviewed === true, approved: c.approved === true, closed: c.c.open === false, facts, fits,
      sectionHeadingOnly: sourceBacked && yes.length > 0 && yes.every((f) => f.section),
      labelExpired: sourceBacked && m.diet === "label_expired",
      ingredients: facts.some((f) => f.kind === "listed_ingredients" && !f.unknown),
      priceState: !price ? "none" : m.historicalPrice ? "old_edition" : BRAND_PAGE_PRICES.some((b) => (price.url ?? "").includes(b.host)) ? "brand_page" : app.evidenceExpired(price.checkedOn, now) ? "expired" : "current",
      evidence: m.evidence,
    });
  }
}
const backed = meals.filter((m) => m.sourceBacked);
const queue = recheckQueue(backed.map((m) => ({ ...m, facts: m.facts.filter((f) => ["menu_item", "price", "dietary_status"].includes(f.kind)) })), today, { limit: app.DIET_EVIDENCE_DAYS, due: app.RECHECK_DAYS });
const byDish = new Map(queue.map((q) => [q.dishId, q]));
for (const m of backed) Object.assign(m, { ageDays: byDish.get(m.dishId).ageDays, needsPerson: byDish.get(m.dishId).needsPerson });
const pages = recheckPages(queue);

const listingCounts = Object.entries(raw.listings.reduce((a, l) => ({ ...a, [l.area ?? ""]: (a[l.area ?? ""] ?? 0) + 1 }), {})).map(([area, n]) => ({ area, n }));
// The source-access registry (docs/45) is the record of which sites may be read. A private file: without it, nothing is claimed.
const REGISTRY = new URL("./menu-access-registry.json", import.meta.url);
const registry = existsSync(REGISTRY) ? registryIndex(JSON.parse(readFileSync(REGISTRY, "utf8"))) : null;
const areas = strictScorecard({ listings: listingCounts, meals, blocked: registry ? permissionBlocks(raw.sites, registry, new Date(now)) : [] });

// ---------------------------------------------------------------- identity
const recs = new Map();
for (const r of raw.records) recs.set(r.id, [...(recs.get(r.id) ?? []), { sourceKey: r.source_key, source: r.title, name: r.name, street: r.street, postcode: r.postcode, lat: r.lat, lon: r.lon, openStatus: r.status_hint, present: r.present, website: r.website, matchMethod: r.match_method }]);
const near = findLookalikes([...raw.listings, ...raw.sample.filter((s) => !raw.listings.some((l) => l.id === s.id))]);
const assess = (l) => ({ id: l.id, name: l.name, street: l.street, area: l.area ?? l.stratum ?? null, ...assessIdentity({ name: l.name, records: recs.get(l.id) ?? [], lookalikes: near.get(l.id) ?? [], flags: l.flags ?? [] }) });
const two = raw.listings.filter((l) => l.identity_status !== "single_source").map(assess);
const sampled = raw.sample.map((s) => ({ ...assess(s), stratum: s.stratum, outcome: s.outcome }));
const count = (list) => Object.fromEntries(Object.keys(CATEGORY_WORDS).map((k) => [k, list.filter((x) => x.category === k).length]));
const reasonCount = (list) => Object.entries(list.flatMap((x) => [...new Set(x.reasons.filter((r) => r.level !== "ok").map((r) => `${r.level}:${r.code}`))]).reduce((a, k) => ({ ...a, [k]: (a[k] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
const researched = new Set(raw.places.map((p) => p.listing));

// ---------------------------------------------------------------- words
const esc = (s) => String(s ?? "").replace(/\|/g, "/").replace(/\n/g, " ");
const table = (head, body) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...body.map((r) => `| ${r.map(esc).join(" | ")} |`)].join("\n");
const states = Object.fromEntries(Object.keys(STATE_WORDS).map((k) => [k, queue.filter((q) => q.state === k).length]));
const NOTE = `Read-only assessment for ${today}. Nothing was changed, and no date was renewed. Private: not for publication.`;

const coverageMd = ["# Boston strict scorecard", "", NOTE, "",
  "The coverage rule is unchanged: 3 restaurants, each with 3 meals, across 2 cuisines. A meal counts strictly when the restaurant's own current word on the dish says vegetarian or vegan, the app's diet check agrees, and it has a current price for that branch. Section headings alone are shown apart.", "",
  table(["Area", "Directory listings", "Researched", "With source-backed meals", "Source-backed meals", "of which heading only", "Strict meals", "Restaurants with 3+ strict", "Cuisines among them", "Passes", "Still needed"],
    areas.map((a) => [a.label, a.directoryCandidates, a.researched, a.restaurantsSourceBacked, a.sourceBacked, a.sectionHeadingOnly, a.strictMeals, a.restaurantsPassing, a.cuisines.length, a.meets ? "yes" : "no", a.meets ? "nothing" : `${a.restaurantsNeeded} restaurants${a.cuisinesNeeded ? `, ${a.cuisinesNeeded} more ${a.cuisinesNeeded === 1 ? "cuisine" : "cuisines"}` : ""}`])), "",
  "## Diet, freshness and price, for the source-backed meals", "",
  table(["Area", "Fits vegetarian", "Fits vegan", "Fits vegetarian without egg", "Reviewed by you", "Approved by you", "Evidence 30 to 60 days", "Evidence over 60 days", "Current price", "Need a person"],
    areas.map((a) => [a.label, a.vegetarian, a.vegan, a.eggFree, a.reviewed, a.approved, a.dietDue, a.dietExpired, a.priceCurrent, a.exceptions])), "",
  "## Source and permission blockers", "", registry
    ? "Directory places by what the source-access registry says about their own website. Nothing here may be published. A site never approved must not be read until you approve its host and its robots file and terms are checked; a site whose terms forbid it stays closed."
    : "The source-access registry is not in this copy, so nothing can be said here.", "",
  ...(registry ? [table(["Area", ...Object.values(BLOCK_WORDS)], areas.map((a) => [a.label, ...Object.keys(BLOCK_WORDS).map((k) => a.blocked.find((b) => b.why === k)?.n ?? 0)])), ""] : []),
  "## What each area lacks", "",
  ...areas.flatMap((a) => [`### ${a.label}`, "", `Cuisines researched: ${a.researchedCuisines.join(", ") || "none"}.`, Object.keys(a.gaps).length ? `Why source-backed meals do not count strictly: ${Object.entries(a.gaps).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(", ")}.` : a.sourceBacked ? "Every source-backed meal counts." : "No source-backed meal yet.", a.nearest.length ? `Nearest researched restaurants (strict meals so far, of complete meals on record): ${a.nearest.map((n) => `${n.place} ${n.have} of ${n.meals}`).join("; ")}.` : "No researched restaurant to build on.", ""]),
].join("\n");

const recheckMd = ["# Evidence to check again", "", NOTE, "", "Being on this list renews nothing. Evidence counts again only after its page is read again under the existing source permissions and, for a meal you reviewed, after you review the new reading.", "",
  table(["State", "Meals"], Object.entries(STATE_WORDS).map(([k, w]) => [w, states[k]])), "",
  "## By page, in order", "", table(["Restaurant", "Area", "Page", "Meals", "Approved by you", "First runs out after"], pages.map((p) => [p.place, areaOf(p.area) ?? p.area, p.url, p.meals, p.approved, p.firstLastDay])), "",
  "## By meal", "", table(["Restaurant", "Meal", "Approved", "State", "Checked", "Last day it counts", "To look at"], queue.map((q) => [q.place, q.dish, q.approved ? "yes" : "", STATE_WORDS[q.state], q.checkedOn, q.lastDay, q.flags.map((f) => f.words).join("; ")])), "",
  "## For a person to decide", "", ...(queue.some((q) => q.needsPerson) ? queue.filter((q) => q.needsPerson).map((q) => `- ${q.place}, ${q.dish}: ${q.flags.filter((f) => f.person).map((f) => f.words).join("; ")}`) : ["Nothing."]), "",
].join("\n");

const catTable = (list) => table(["Result", "Places"], Object.entries(CATEGORY_WORDS).map(([k, w]) => [w, list.filter((x) => x.category === k).length]));
const why = (x) => x.reasons.filter((r) => r.level !== "ok").map((r) => r.text).join(" ");
const DISCLAIMER = "**Automated corroboration is not human verification.** No place below is marked verified by this report, the sample gate is unchanged, and nothing here can make a place public.";
const identityMd = ["# Automated identity check of the two-source listings", "", NOTE, "", DISCLAIMER, "",
  `Sources compared: ${raw.releases.map((r) => `${r.source_key} (release ${r.release}, retrieved ${r.retrieved})`).join("; ")}. None of them reports closures, so "operating" means a source lists it as open or licensed, not that anyone looked. The listings were first matched on name and address, so agreement on those was expected; what this adds is every remaining difference, with its reason.`, "",
  catTable(two), "", "## Why places were not rated strong", "", table(["Level and reason", "Places"], reasonCount(two)), "",
  "## By area", "", table(["Area", ...Object.values(CATEGORY_WORDS)], [...AREAS.map(([l]) => l), "Elsewhere"].map((l) => { const c = count(two.filter((x) => (areaOf(x.area) ?? "Elsewhere") === l)); return [l, ...Object.keys(CATEGORY_WORDS).map((k) => c[k])]; })), "",
  "## Restaurants with a researched menu that need a look", "", ...(two.filter((x) => researched.has(x.name) && ["conflict", "review", "one_source"].includes(x.category)).map((x) => `- ${x.name}, ${x.street ?? "no street"}: ${why(x)}`)), "",
  ...["conflict", "review"].flatMap((k) => [`## ${CATEGORY_WORDS[k]}`, "", table(["Place", "Street", "Area", "Why"], two.filter((x) => x.category === k).map((x) => [x.name, x.street, x.area, why(x)])), ""]),
].join("\n");
const sampleMd = ["# The identity sample: what the public records already say", "", NOTE, "", DISCLAIMER, "", "Your answer for each place is still needed, and is shown as recorded. Start with the contradictions; the strong ones should be quick.", "", catTable(sampled), "",
  `Answered by you: ${sampled.filter((x) => x.outcome).length} of ${sampled.length}.`, "",
  table(["Place", "Street", "Area", "Result", "What to look at", "Your answer"], [...sampled].sort((a, b) => ["conflict", "one_source", "review", "supported", "strong"].indexOf(a.category) - ["conflict", "one_source", "review", "supported", "strong"].indexOf(b.category)).map((x) => [x.name, x.street, x.stratum, CATEGORY_WORDS[x.category], why(x) || "Every check agrees", x.outcome ?? ""])), "",
].join("\n");

const fit = (list, f) => ["eligible", "needs_confirmation", "ineligible"].map((s) => list.filter((m) => m.fits[f] === s).length).join("/");
const summary = {
  today, listings: raw.listings.length, twoSource: two.length, researchedRestaurants: raw.places.length, completeMeals: meals.filter((m) => m.complete).length,
  sourceBacked: backed.length, sourceBackedRestaurants: new Set(backed.map((m) => m.placeId)).size, sectionHeadingOnly: backed.filter((m) => m.sectionHeadingOnly).length,
  approved: backed.filter((m) => m.approved).length, includedNow: [...raw.checks.values()].filter((c) => c.included).length,
  fits: Object.fromEntries(app.FILTERS.map((f) => [f, { sourceBacked: fit(backed, f), approved: fit(backed.filter((m) => m.approved), f) }])),
  freshness: states, needsPerson: queue.filter((q) => q.needsPerson).length, pagesToRecheck: pages.length,
  prices: backed.reduce((a, m) => ({ ...a, [m.priceState]: (a[m.priceState] ?? 0) + 1 }), {}),
  strictMeals: areas.reduce((s, a) => s + a.strictMeals, 0), areasPassing: areas.filter((a) => a.meets).length, restaurantsNeeded: areas.reduce((s, a) => s + a.restaurantsNeeded, 0),
  identity: count(two), identityReasons: Object.fromEntries(reasonCount(two)), sample: { of: sampled.length, answered: sampled.filter((x) => x.outcome).length, ...count(sampled) },
};
if (out) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "coverage.md"), coverageMd);
  writeFileSync(join(out, "recheck.md"), recheckMd);
  writeFileSync(join(out, "identity.md"), identityMd);
  writeFileSync(join(out, "identity-sample.md"), sampleMd);
  writeFileSync(join(out, "assessment.json"), JSON.stringify({ summary, areas, queue, pages, two, sampled, meals: meals.map(({ facts, evidence, ...m }) => ({ ...m, found: evidence.found, unclear: evidence.unclear, facts: facts.length })) }, null, 1));
}
console.log(JSON.stringify(summary, null, 1));
