import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { MealListSkeleton } from "@/components/menu-preview";
import { SignInPrompt } from "@/components/social/bits";
import { FLAGS } from "@/config/flags";
import type { MenuFact } from "@/contracts/menu-review";
import { exceptionGroups, FILTER_WORDS, FILTERS, SETTLE_WORDS, tallyOf, workload, type DietOutcome, type Filter } from "@/contracts/verification";
import type { RawParams } from "@/lib/search-params";
import { drawValidationSample, sampleSize, type SampleCandidate } from "@/contracts/verification-sample";
import { getCurrentMember } from "@/server/auth/session";
import { getVerificationDryRun, type VerifiedMeal } from "@/server/catalog/verification";
import { getSourceMatchingState } from "@/server/catalog/source-matching";
import { dietGroups, groupWorkload, WORDING_WORDS } from "@/contracts/diet-groups";
import { BRAND_REFERENCES, REFERENCE_COVERS, REFERENCE_NEVER } from "@/contracts/brand-menus";
import { P106_1_VEGETARIAN, scopedExceptionGroups, scopedMenuDryRun, scopedMenuStatement, scopedValidationSample, SCOPED_SAMPLE_SEED, sharedMenus } from "@/contracts/scoped-claims";
import { autoMatch, batchSampleSize, mealFingerprint, policyActive, RULE_VERSION } from "@/contracts/source-matching";

/**
 * Verification dry run (owner directive 28 Nov 2026 04:59 UTC, parts 2 and 3). Founder only. Shows how a documented
 * policy would sort every source-backed meal, so the founder can review groups and exceptions instead of every row.
 * It approves, includes and publishes nothing: no button here changes any record.
 */
const SOURCE_WORDS = { A: "Matches the saved source", B: "Needs a person (source)", E: "Source unavailable or outdated" } as const;
const DIET_WORDS: Record<DietOutcome, string> = { candidate: "Diet candidate", B: "Needs a person (diet)", C: "Excluded", D: "Insufficient evidence" };
const NEXT: Record<string, string> = {
  B_source: "Open the meal, compare the flagged fact with the saved page, and correct or confirm it.",
  E_source: "Find a current source for this branch; until then the fact stays out of any current claim.",
  B_diet: "Decide whether the restaurant's word or the printed ingredient wins, or ask for a restaurant source.",
};
const VIEWS = [
  { key: "all", label: "All meals" },
  { key: "proposed", label: "Proposed selection" },
] as const;

/** The first validation draw (owner decision 28 Nov 2026 17:22 UTC). A new batch gets its own seed. */
const VALIDATION_SEED = "first-batch-2026-11-28";

const candidateOf = (r: VerifiedMeal): SampleCandidate => {
  const d = r.menu.dishes.find((x) => x.dishId === r.m.dishId);
  const ids = new Set((d?.facts ?? []).filter((f) => !f.unknown).map((f) => f.sourceId));
  return {
    dishId: r.m.dishId,
    placeId: r.p.placeId,
    place: r.menu.label,
    label: r.m.label,
    sourceUrls: r.menu.sources.filter((s) => ids.has(s.sourceId)).map((s) => s.url),
    dietScope: r.v.diet.vegetarian.scope ?? r.v.diet.vegan.scope,
    nutrition: r.v.nutrition,
    ingredients: (r.m.evidence.ingredients ?? []).map(String),
  };
};

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "0%");
const flagged = (f: MenuFact) => f.machineCheck && f.machineCheck.result !== "found" && !f.unknown;

async function DryRun({ searchParams }: { searchParams: Promise<RawParams> }) {
  const sp = await searchParams;
  const member = await getCurrentMember();
  if (!member) {
    return (
      <SignInPrompt next="/places/review/verification">
        <p>This private page is for the founder. Sign in to continue.</p>
      </SignInPrompt>
    );
  }
  const [all, matching] = await Promise.all([getVerificationDryRun(), getSourceMatchingState()]);
  if (!all) notFound();
  const view = sp.view === "proposed" ? "proposed" : "all";
  const rows = view === "proposed" ? all.filter((r) => r.proposed) : all;
  const t = tallyOf(rows.map((r) => r.v));
  const w = workload(rows.map((r) => r.v));
  const exceptions = rows.filter((r) => r.v.source !== "A" || FILTERS.some((f) => r.v.diet[f].outcome === "B"));
  // The validation sample is always drawn from every passing meal, whichever view is shown.
  const passing = all.filter((r) => r.v.source === "A");
  const sample = drawValidationSample(passing.map(candidateOf), VALIDATION_SEED);
  const sampleFacts = sample.map((s) => {
    const r = passing.find((x) => x.m.dishId === s.dishId)!;
    const d = r.menu.dishes.find((x) => x.dishId === s.dishId);
    return {
      ...s,
      facts: (d?.facts ?? []).filter((f) => !f.unknown && (f.status === "submitted" || f.status === "verified")).map((f) => ({
        factId: f.factId, kind: f.kind, subject: f.subject, value: f.value, sourceId: f.sourceId,
        url: r.menu.sources.find((x) => x.sourceId === f.sourceId)?.url ?? null, check: f.machineCheck?.detail ?? null,
      })),
    };
  });
  // Automatic matching in force (transcription only), and the A meals waiting for their batch's sample.
  const auto = passing.map((r) => ({ r, a: autoMatch(r.menu.dishes.find((x) => x.dishId === r.m.dishId)!, r.menu, matching) }));
  const matched = auto.filter((x) => x.a.auto);
  const waiting = auto.filter((x) => !x.a.auto);
  const batchSeed = `batch-${new Date().toISOString().slice(0, 10)}`;
  const batchSample = drawValidationSample(waiting.map((x) => candidateOf(x.r)), batchSeed, { min: 10 }).slice(0, batchSampleSize(waiting.length));
  const autoCounts = { active: policyActive(matching), ruleVersion: RULE_VERSION, matched: matched.length, waiting: waiting.length, waitingReasons: Object.fromEntries([...new Set(waiting.map((x) => x.a.why))].map((w) => [w, waiting.filter((x) => x.a.why === w).length])), batchSeed, batchSample: batchSample.map((m) => ({ dishId: m.dishId, place: m.place, label: m.label, why: m.why })),
    // The waiting meals' evidence fingerprints: a batch sample's record lists the population it covers.
    population: waiting.map((x) => ({ place: x.r.menu.label, label: x.r.m.label, why: x.a.why, fingerprint: mealFingerprint(x.r.menu.label, x.r.menu.dishes.find((d) => d.dishId === x.r.m.dishId)!, x.r.menu.sources) })) };
  const groups = exceptionGroups(rows.map((r) => ({ place: r.menu.label, dishId: r.m.dishId, v: r.v })));
  const settleTotals = Object.fromEntries((["saved_pages", "judgement", "new_evidence"] as const).map((k) => [k, groups.filter((g) => g.settle === k).reduce((a, g) => a + g.meals, 0)]));
  const dGroups = dietGroups(rows.map((r) => ({ place: r.menu.label, dish: r.menu.dishes.find((d) => d.dishId === r.m.dishId)!, v: r.v })));
  const gWork = groupWorkload(dGroups);
  // Proposals P-106-1 and P-106-2 (docs/106): dry runs only, over every meal whatever the view.
  const scoped = scopedMenuDryRun(dietGroups(all.map((r) => ({ place: r.menu.label, dish: r.menu.dishes.find((d) => d.dishId === r.m.dishId)!, v: r.v }))), (id) => {
    const r = all.find((x) => x.m.dishId === id);
    const dish = r?.menu.dishes.find((d) => d.dishId === id);
    return r && dish ? { dish, ingredients: (r.m.evidence.ingredients ?? []).map(String) } : null;
  });
  const scopedSample = [...new Set(scoped.map((x) => x.place))].flatMap((place) =>
    scopedValidationSample(scoped.filter((x) => x.place === place).flatMap((x) => x.verdicts)).map((v) => {
      const r = all.find((y) => y.m.dishId === v.dishId);
      return { place, dishId: v.dishId, label: v.label, ingredients: (r?.m.evidence.ingredients ?? []).map(String), sourceUrls: r ? r.menu.sources.map((s) => s.url) : [] };
    }),
  );
  // Grouped exceptions (owner, 30 Nov 2026): each meal once, whichever diet group it came from.
  // Every meal resting on a whole-menu statement, read for vegan too: the vegan group above leaves out the meals the
  // app's own ingredient rule already holds back from vegan ("pepper jack cheese" beside a vegan label), so this
  // shows the whole vegan picture for one decision per word.
  const veganAll = scoped
    .filter((x) => x.filter === "vegetarian")
    .map((x) => ({
      place: x.place,
      filter: "vegan" as const,
      verdicts: x.verdicts
        .map((v) => {
          const r = all.find((y) => y.m.dishId === v.dishId);
          const dish = r?.menu.dishes.find((d) => d.dishId === v.dishId);
          return dish ? scopedMenuStatement(dish, (r!.m.evidence.ingredients ?? []).map(String), "vegan") : null;
        })
        .filter((v): v is NonNullable<typeof v> => !!v),
    }));
  const scopedGroups = [...scoped.filter((x) => x.filter === "vegetarian"), ...veganAll].map((x) => ({ place: x.place, filter: x.filter, groups: scopedExceptionGroups(x.verdicts) }));
  const scopedOnce = Object.fromEntries(
    [...scoped.map((x) => ({ ...x, key: x.filter })), ...veganAll.map((x) => ({ ...x, key: "vegan_all" as const }))].map((x) => [`${x.place}|${x.key}`, { would: x.verdicts.filter((v) => v.outcome === "would_qualify").length, person: x.verdicts.filter((v) => v.outcome === "person").length, noIngredients: x.verdicts.filter((v) => v.outcome === "no_ingredients").length, withAlternatives: x.verdicts.filter((v) => v.outcome === "would_qualify" && (v.alternatives ?? []).length > 0).length }]),
  );
  const shared = sharedMenus([...new Map(all.map((r) => [r.menu.placeId, r.menu])).values()]);
  // P-106-1 for vegetarian (A-1130-1838): the meals it covers, and its validation sample drawn by its own seed.
  const vegPolicy = scoped.filter((x) => x.filter === "vegetarian" && P106_1_VEGETARIAN.places.includes(x.place)).flatMap((x) => x.verdicts.map((v) => ({ ...v, place: x.place })));
  const vegQualifying = vegPolicy.filter((v) => v.outcome === "would_qualify");
  const vegSampleIds = new Set(scopedValidationSample(vegQualifying, P106_1_VEGETARIAN.sample.size, P106_1_VEGETARIAN.sample.seed).map((v) => v.dishId));
  const p1061Vegetarian = {
    state: P106_1_VEGETARIAN.state,
    qualifying: vegQualifying.length,
    // The meals it covers, by id: the first member-inclusion batch (A-1130-2058) lists them for one founder decision.
    qualifyingIds: vegQualifying.map((v) => v.dishId),
    person: vegPolicy.filter((v) => v.outcome === "person").map((v) => ({ label: v.label, unresolved: v.unresolved })),
    sample: vegQualifying.filter((v) => vegSampleIds.has(v.dishId)).map((v) => {
      const r = all.find((y) => y.m.dishId === v.dishId);
      return { dishId: v.dishId, label: v.label, alternatives: v.alternatives, ingredients: (r?.m.evidence.ingredients ?? []).map(String), sourceUrls: r ? r.menu.sources.map((s) => s.url) : [] };
    }),
  };
  const counts = { view, p1061Vegetarian, scopedGroups, scopedOnce, scopedSample: { seed: SCOPED_SAMPLE_SEED, meals: scopedSample }, scopedMenu: scoped.map((x) => ({ place: x.place, filter: x.filter, would: x.verdicts.filter((v) => v.outcome === "would_qualify").length, person: x.verdicts.filter((v) => v.outcome === "person").length, noIngredients: x.verdicts.filter((v) => v.outcome === "no_ingredients").length })), sharedMenus: shared, dietGroups: { workload: gWork, groups: dGroups.map((g) => ({ filter: g.filter, place: g.place, wording: g.wording, groupable: g.groupable, meals: g.meals.length, sample: g.sample, dishIds: g.meals.map((m) => m.dishId) })) }, autoMatching: autoCounts, exceptionGroups: groups.map((g) => ({ ...g, dishIds: undefined })), settleTotals, passingTotal: passing.length, sampleSize: sampleSize(passing.length), sampleSeed: VALIDATION_SEED, sample: sampleFacts, meals: t.dishes, source: t.source, sourceReasons: t.sourceReasons, dietReasons: t.dietReasons, diet: t.diet, eligible: t.eligible, nutrition: t.nutrition, published: t.published, workload: w, proposed: all.filter((r) => r.proposed).length };

  return (
    <>
      <p className="callout" role="note" data-testid="vr-dry-run">
        <strong>Source matching is in force for transcription only; everything else here is a dry run.</strong> Nothing on this page approves a diet, includes a meal
        for members or publishes anything, and the five results are separate: a meal that matches its source is not thereby vegan, egg-free or safe for allergies.
      </p>
      <script type="application/json" data-testid="vr-counts" dangerouslySetInnerHTML={{ __html: JSON.stringify(counts) }} />
      <nav className="tabs" aria-label="Which meals" style={{ marginBottom: 12 }}>
        {VIEWS.map((v) => (
          <Link key={v.key} href={`/places/review/verification?view=${v.key}`} aria-current={v.key === view ? "page" : undefined} className={`chip${v.key === view ? " on" : ""}`} data-testid={`vr-view-${v.key}`}>
            {v.label}
            {v.key === "proposed" ? ` (${counts.proposed})` : ` (${all.length})`}
          </Link>
        ))}
      </nav>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-source">
        <h2 className="h-sec" style={{ marginTop: 0 }}>1. Source: does the record match the saved page?</h2>
        <ul className="s14">
          {(["A", "B", "E"] as const).map((k) => (
            <li key={k} data-testid={`vr-source-${k}`}>
              <strong>{SOURCE_WORDS[k]}:</strong> {t.source[k]} of {t.dishes} ({pct(t.source[k], t.dishes)})
            </li>
          ))}
        </ul>
        {Object.keys(t.sourceReasons).length ? (
          <details>
            <summary className="s14">Why meals need a person or a newer source</summary>
            <ul className="s14">
              {Object.entries(t.sourceReasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                <li key={k}>{k}: {n}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-diet">
        <h2 className="h-sec" style={{ marginTop: 0 }}>2. Diet evidence, per filter</h2>
        <p className="s13 muted" style={{ marginTop: 0 }}>
          The same rule Discover uses. A candidate needs the restaurant&rsquo;s own word, found on the saved page, and nothing printed against it. Silence is never a yes.
        </p>
        <div style={{ overflowX: "auto" }}>
          <table className="s14" style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left" }}>Filter</th>
                {(["candidate", "B", "C", "D"] as const).map((k) => (
                  <th key={k} style={{ textAlign: "right" }}>{DIET_WORDS[k]}</th>
                ))}
                <th style={{ textAlign: "right" }}>Would be eligible</th>
              </tr>
            </thead>
            <tbody>
              {FILTERS.map((f) => (
                <tr key={f} data-testid={`vr-diet-${f}`}>
                  <td>{FILTER_WORDS[f]}</td>
                  {(["candidate", "B", "C", "D"] as const).map((k) => (
                    <td key={k} style={{ textAlign: "right" }}>{t.diet[f][k]}</td>
                  ))}
                  <td style={{ textAlign: "right" }}>{t.eligible[f]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details>
          <summary className="s14">Reasons, by filter</summary>
          {FILTERS.map((f) => (
            <div key={f}>
              <p className="s14" style={{ marginBottom: 4 }}><strong>{FILTER_WORDS[f]}</strong></p>
              <ul className="s13">
                {Object.entries(t.dietReasons[f]).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                  <li key={k}>{k.replace(/^B:/, "Needs a person:").replace(/^C:/, "Excluded:").replace(/^D:/, "Insufficient:")} ({n})</li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-other">
        <h2 className="h-sec" style={{ marginTop: 0 }}>3 to 5. Protein, eligibility and publication</h2>
        <ul className="s14">
          <li>Protein: {Object.entries(t.nutrition).map(([k, n]) => `${k.replace(/_/g, " ")} ${n}`).join(", ")}. Unknown stays unknown, never zero; an estimate is never the restaurant&rsquo;s figure.</li>
          <li>Eligibility is computed only (source match and diet candidate). It is not applied to any screen.</li>
          <li data-testid="vr-published">Published or member-visible because of this page: 0. Currently published among these meals: {t.published}.</li>
        </ul>
        <p className="s14" data-testid="vr-workload">
          <strong>Your workload if you adopt the policy:</strong> {w.transcriptionChecksReplaceable} of {w.meals} meals would need no fact-by-fact transcription check from you;{" "}
          {w.stillNeedSourceException} still need a source exception, and {w.dietExceptions} have a diet question for a person.
        </p>
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-auto" data-state={autoCounts.active ? "active" : "off"}>
        <h2 className="h-sec" style={{ marginTop: 0 }}>Automatic source matching (transcription only)</h2>
        {matching?.policy ? (
          <p className="s14">
            {matching.policy.state === "active" ? "Active" : "Paused"} since {matching.policy.at.slice(0, 10)} for rules {matching.policy.ruleVersion} (your approval {matching.policy.approval})
            {matching.policy.ruleVersion !== RULE_VERSION ? `; this code uses rules ${RULE_VERSION}, so nothing is matched automatically until a new sample and your record` : ""}.
          </p>
        ) : (
          <p className="s14">Not active: no policy record yet.</p>
        )}
        <ul className="s14">
          <li data-testid="vr-auto-matched">
            <strong>{matched.length}</strong> meals matched automatically: you need not re-read their transcription.
          </li>
          <li data-testid="vr-auto-waiting">
            <strong>{waiting.length}</strong> meals match their pages but wait for a batch sample or a hold
            {waiting.length ? `: ${Object.entries(autoCounts.waitingReasons).map(([w, n]) => `${w} (${n})`).join("; ")}` : ""}.
          </li>
          {matching?.holds.length ? <li>Holds in force: {matching.holds.map((h) => `${h.scope === "place" ? "restaurant" : "evidence class"} ${h.key}: ${h.reason}`).join("; ")}</li> : null}
        </ul>
        {matching?.samples.length ? (
          <p className="s14 muted">
            Samples: {matching.samples.map((x) => `${x.seed} (${x.result}, ${x.meals} meals, ${x.facts} facts, ${x.materialDefects} material, ${x.minorMismatches} minor; ${x.report})`).join("; ")}
          </p>
        ) : null}
        {batchSample.length ? (
          <>
            <h3 className="s16">Next batch sample ({batchSample.length} of {waiting.length}, seed {batchSeed})</h3>
            <ol className="s14" data-testid="vr-batch-sample">
              {batchSample.map((m) => (
                <li key={m.dishId}>
                  <Link href={`/meals/${m.dishId}?from=${encodeURIComponent("/places/review/verification")}`}>{m.label}</Link> · {m.place} · {m.why.join("; ")}
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-sample">
        <h2 className="h-sec" style={{ marginTop: 0 }}>Validation sample ({sample.length} of {passing.length} matching meals)</h2>
        <p className="s13 muted" style={{ marginTop: 0 }}>
          Before automatic source matches count for anything, a person checks these meals against the saved pages: at least 10% of the matches and never fewer
          than 30, every restaurant once, and two of each harder case. The draw is fixed (seed {VALIDATION_SEED}), so it can be repeated exactly.
        </p>
        <ol className="s14">
          {sample.map((m) => (
            <li key={m.dishId} data-testid="vr-sample-meal">
              <Link href={`/places/review/queue/preview/${m.dishId}`}>{m.label}</Link> · {m.place}
              <span className="s13 muted"> ({m.why.join("; ")})</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-diet-groups">
        <h2 className="h-sec" style={{ marginTop: 0 }}>Proposed diet groups (not active)</h2>
        <p className="s14">
          Under the proposed group policy (docs/102) you would decide one group of meals at a time, after reading a sample against the saved pages, instead of every meal.
          The policy is not approved, so nothing here confirms a diet, includes a meal or publishes anything.
        </p>
        <ul className="s14">
          {FILTERS.map((f) => (
            <li key={f} data-testid={`vr-group-work-${f}`}>
              <strong>{FILTER_WORDS[f]}:</strong> {gWork[f].meals} qualifying meals. {gWork[f].groups ? `${gWork[f].groups} groups would cover ${gWork[f].groupedMeals} of them after reading ${gWork[f].sampleReads} sample meals` : "No group class applies"}
              {gWork[f].exceptions ? `; ${gWork[f].exceptions} stay one-by-one` : ""}.
            </li>
          ))}
        </ul>
        <div className="table-wrap">
          <table className="s14">
            <thead>
              <tr>
                <th scope="col">Filter</th>
                <th scope="col">Restaurant</th>
                <th scope="col">Restaurant&rsquo;s wording</th>
                <th scope="col">Meals</th>
                <th scope="col">Sample</th>
              </tr>
            </thead>
            <tbody>
              {dGroups.map((g) => (
                <tr key={g.key} data-testid="vr-diet-group" data-groupable={g.groupable ? "yes" : "no"}>
                  <td>{FILTER_WORDS[g.filter]}</td>
                  <td>{g.place}</td>
                  <td>{WORDING_WORDS[g.wording]}{g.groupable ? "" : " (one by one)"}</td>
                  <td>{g.meals.length}</td>
                  <td>{g.groupable ? g.sample : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-scoped-menu">
        <h2 className="h-sec" style={{ marginTop: 0 }}>Proposal P-106-1: whole-menu statements, scoped (not active)</h2>
        <p className="s14">
          A restaurant&rsquo;s own statement that its whole menu is vegan would support a dish on the same saved page only when nothing on the dish&rsquo;s own entry
          speaks against it. Any animal-product word in the name or listed ingredients, without a plant word right before it, goes to a person. It never supports
          egg-free, allergy safety or cross-contact. Nothing below is decided: this is what the rule would do. See docs/106.
        </p>
        {scoped.length === 0 ? (
          <p className="s14">No meal rests on a whole-menu statement.</p>
        ) : (
          scoped.map((x) => (
            <details key={`${x.place}|${x.filter}`} className="s14" data-testid="vr-scoped-place">
              <summary>
                {x.place}, {FILTER_WORDS[x.filter].toLowerCase()}: {x.verdicts.filter((v) => v.outcome === "would_qualify").length} would qualify,{" "}
                {x.verdicts.filter((v) => v.outcome === "person").length} for a person,{" "}
                {x.verdicts.filter((v) => v.outcome === "no_ingredients").length} waiting for listed ingredients
              </summary>
              <ul>
                {x.verdicts.map((v) => (
                  <li key={v.dishId} data-outcome={v.outcome}>
                    <strong>{v.label}</strong>: {v.outcome === "would_qualify" ? "would qualify" : v.outcome === "person" ? "for a person" : "waiting for listed ingredients"} <span className="muted">({v.reason})</span>
                  </li>
                ))}
              </ul>
            </details>
          ))
        )}
        {scopedGroups.some((g) => g.groups.length > 0) && (
          <div data-testid="vr-scoped-groups">
            <h3 className="s14" style={{ marginBottom: 4 }}>Meals for a person, grouped by the word that held them</h3>
            <p className="s14 muted">
              Plant versions the restaurant names (&ldquo;vegan steak&rdquo;, &ldquo;tempeh bacon&rdquo;, &ldquo;fish(less)&rdquo;) do not hold a meal. These words had no
              plant word with them. One decision per word would settle a whole group; nothing here makes it. A meal with two words is in both groups.
            </p>
            {scopedGroups.map((pg) => (
              <ul key={`${pg.place}|${pg.filter}`} className="s14">
                {pg.groups.map((g) => (
                  <li key={g.word} data-testid="vr-scoped-group" data-word={g.word} data-filter={pg.filter} data-meals={g.meals.length}>
                    <strong>&ldquo;{g.word}&rdquo;</strong> ({pg.place}, {FILTER_WORDS[pg.filter].toLowerCase()}): {g.meals.length} meal{g.meals.length === 1 ? "" : "s"} <span className="muted">({g.meals.join(", ")})</span>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        )}
        {scopedSample.length > 0 && (
          <div data-testid="vr-scoped-sample">
            <h3 className="s14" style={{ marginBottom: 4 }}>Validation sample ({scopedSample.length} meals, fixed draw &ldquo;{SCOPED_SAMPLE_SEED}&rdquo;)</h3>
            <p className="s14 muted">
              Read each against the saved page. Meals for a person are not in the sample and stay withheld. Reading the sample decides nothing.
            </p>
            <ol className="s14">
              {scopedSample.map((m) => (
                <li key={m.dishId} data-testid="vr-scoped-sample-meal">
                  <strong>{m.label}</strong> ({m.place}){m.ingredients.length ? `: ${m.ingredients.join(", ")}` : ": no ingredients listed"}
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-brand-references">
        <h2 className="h-sec" style={{ marginTop: 0 }}>Brand menus used as reference for other branches</h2>
        <p className="s14">
          Approved 30 Nov 2026 as reference evidence only. A brand menu can stand for a branch&rsquo;s {REFERENCE_COVERS.join(", ")}. It never stands for{" "}
          {REFERENCE_NEVER.join(", ")}: those stay unknown until a source for that branch says them. Every version of the source is kept.
        </p>
        {BRAND_REFERENCES.map((b) => (
          <div key={b.brand} className="s14" data-testid="vr-brand-reference" data-brand={b.brand} data-branches={b.branches.length}>
            <p>
              <strong>{b.brand}</strong>, researched at {b.researchedPlace.street} {b.researchedPlace.postcode}. Stands for:
            </p>
            <ul>
              {b.branches.map((x) => (
                <li key={x.street}>
                  {x.street} {x.postcode} ({x.area}): {x.evidence.join("; ")}
                </li>
              ))}
            </ul>
            <p>Source versions, oldest first:</p>
            <ol>
              {b.versions.map((v) => (
                <li key={v.url}>
                  {v.url.split("/").at(-1)} (made {v.fileCreated ?? "unknown"}, saved {v.savedAt}): {v.use}
                </li>
              ))}
            </ol>
            <p>
              Changed in the newest version: removed {b.changes.removed.join(", ")}; added {b.changes.added.join(", ")}. {b.changes.unchanged}.
            </p>
            <p data-testid="vr-brand-not-on-newest">Researched dishes not on the newest version (facts kept, from the older edition): {b.notOnNewest.join(", ")}.</p>
            <p className="muted">Limits: {b.limits.join("; ")}.</p>
          </div>
        ))}
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-shared-menus">
        <h2 className="h-sec" style={{ marginTop: 0 }}>Proposal P-106-2: one menu shared by branches (not active)</h2>
        <p className="s14">
          Pages that more than one branch was drafted from. A shared menu would let the dishes and diet words be drafted once. Prices, availability and printed
          nutrition stay per branch unless the page itself says they apply everywhere. Nothing below is decided or changed.
        </p>
        {shared.length === 0 ? (
          <p className="s14">No page was drafted for more than one branch.</p>
        ) : (
          <div className="table-wrap">
            <table className="s14">
              <thead>
                <tr>
                  <th scope="col">Page</th>
                  <th scope="col">Branches (meals drafted)</th>
                  <th scope="col">Same dish at 2+ branches</th>
                  <th scope="col">Only at one branch</th>
                  <th scope="col">Shared dishes: price same · differs</th>
                </tr>
              </thead>
              <tbody>
                {shared.map((x) => (
                  <tr key={x.url} data-testid="vr-shared-menu">
                    <td style={{ overflowWrap: "anywhere" }}>{x.url}</td>
                    <td>{x.branches.map((b) => `${b.label} (${b.dishes})`).join("; ")}</td>
                    <td>{x.sharedDishes}</td>
                    <td>{x.branchOnly}</td>
                    <td>
                      {x.priceSame} · {x.priceDiffers}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" style={{ marginBottom: 16 }} data-testid="vr-groups">
        <h2 className="h-sec" style={{ marginTop: 0 }}>Source exceptions by cause ({groups.length} groups)</h2>
        <p className="s14">
          Each meal is counted once, under its first reason. {settleTotals.saved_pages} can be settled from pages already saved, {settleTotals.judgement} need a judgement on
          what a saved page says, and {settleTotals.new_evidence} need a page that is not saved yet.
        </p>
        <div className="table-wrap">
          <table className="s14">
            <thead>
              <tr>
                <th scope="col">Restaurant</th>
                <th scope="col">Cause</th>
                <th scope="col">Meals</th>
                <th scope="col">How it is settled</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={`${g.place}|${g.reason}`} data-testid="vr-group">
                  <td>{g.place}</td>
                  <td>{g.reason}</td>
                  <td>{g.meals}</td>
                  <td>{SETTLE_WORDS[g.settle]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section data-testid="vr-exceptions">
        <h2 className="h-sec">Exceptions ({exceptions.length})</h2>
        {exceptions.length === 0 ? <p className="s14">No exceptions in this view.</p> : null}
        <ul style={{ listStyle: "none", padding: 0 }}>
          {exceptions.slice(0, 200).map((r) => (
            <Exception key={r.m.dishId} r={r} />
          ))}
        </ul>
        {exceptions.length > 200 ? <p className="s13 muted">Showing the first 200.</p> : null}
      </section>
    </>
  );
}

function Exception({ r }: { r: VerifiedMeal }) {
  const d = r.menu.dishes.find((x) => x.dishId === r.m.dishId);
  const facts = (d?.facts ?? []).filter(flagged);
  const dietB = FILTERS.filter((f: Filter) => r.v.diet[f].outcome === "B");
  return (
    <li className="panel" style={{ marginBottom: 10 }} data-testid="vr-exception">
      <p className="s14" style={{ margin: 0 }}>
        <Link href={`/places/review/queue/preview/${r.m.dishId}`}>
          <strong>{r.m.label}</strong>
        </Link>{" "}
        · {r.p.name} {r.proposed ? <span className="chip">proposed</span> : null}
      </p>
      {r.v.source !== "A" ? (
        <>
          <p className="s13" style={{ margin: "6px 0 0" }}>
            <strong>{SOURCE_WORDS[r.v.source]}.</strong> {r.v.sourceReasons.slice(0, 3).join(" ")}
          </p>
          {facts.slice(0, 3).map((f) => (
            <p key={f.factId} className="s13 muted" style={{ margin: "2px 0 0" }}>
              Automatic comparison: {f.machineCheck?.detail}
            </p>
          ))}
          <p className="s13" style={{ margin: "4px 0 0" }}>Next: {NEXT[`${r.v.source}_source`]}</p>
        </>
      ) : null}
      {dietB.length ? (
        <>
          {dietB.map((f) => (
            <p key={f} className="s13" style={{ margin: "6px 0 0" }} data-testid="vr-diet-exception">
              <strong>{FILTER_WORDS[f]}:</strong> {r.v.diet[f].reasons.join("; ")}
            </p>
          ))}
          <p className="s13" style={{ margin: "4px 0 0" }}>Next: {NEXT.B_diet}</p>
        </>
      ) : null}
    </li>
  );
}

export default function VerificationPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  if (!FLAGS.realCatalogPreview) notFound();
  return (
    <AppShell active="discover" realPlaces>
      <p className="eyebrow">Private · founder only</p>
      <h1 className="title">Verification dry run</h1>
      <Suspense fallback={<MealListSkeleton rows={4} />}>
        <DryRun searchParams={searchParams} />
      </Suspense>
    </AppShell>
  );
}

