import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { MealListSkeleton } from "@/components/menu-preview";
import { SignInPrompt } from "@/components/social/bits";
import { FLAGS } from "@/config/flags";
import { AREA_RESTAURANTS, areaGaps, LEVEL_WORDS, MEALS_PER_RESTAURANT, scoreAreas } from "@/contracts/scoreboard";
import { FILTER_WORDS, FILTERS } from "@/contracts/verification";
import { getCurrentMember } from "@/server/auth/session";
import { getScoreboard } from "@/server/catalog/scoreboard";

export const metadata = { title: "Boston scoreboard (private)", robots: { index: false, follow: false } };

/**
 * The single Boston scoreboard (owner directive 29 Nov 2026 02:42 UTC, Phase 3.5). Founder only, read-only. Each
 * column answers one question; no column is added to another.
 */
async function Board() {
  const member = await getCurrentMember();
  if (!member) {
    return (
      <SignInPrompt next="/places/review/scoreboard">
        <p>This private page is for the founder. Sign in to continue.</p>
      </SignInPrompt>
    );
  }
  const data = await getScoreboard();
  if (!data) notFound();
  const areas = scoreAreas(data.listings, data.meals);
  const m = data.meals;
  const totals = {
    listings: areas.reduce((a, x) => a + x.listings, 0),
    identityVerified: areas.reduce((a, x) => a + x.identityVerified, 0),
    researched: new Set(m.map((x) => x.placeId)).size,
    meals: m.length,
    sourceMatched: m.filter((x) => x.v.source === "A").length,
    autoMatched: m.filter((x) => x.autoMatched).length,
    founderReviewed: m.filter((x) => x.founderReviewed).length,
    eligible: Object.fromEntries(FILTERS.map((f) => [f, m.filter((x) => x.v.eligibility[f]).length])),
    sourceExceptions: m.filter((x) => x.v.source !== "A").length,
    dietExceptions: m.filter((x) => FILTERS.some((f) => x.v.diet[f].outcome === "B")).length,
    printed: m.filter((x) => x.v.nutrition === "published" || x.v.nutrition === "published_range").length,
    estimated: m.filter((x) => x.v.nutrition === "restaurant_estimate" || x.v.nutrition === "usda_range").length,
    unknownProtein: m.filter((x) => x.v.nutrition === "unknown").length,
    memberEligible: m.filter((x) => x.memberEligible).length,
    memberVisible: m.filter((x) => x.included).length,
    areasMeeting: areas.filter((a) => a.level === "menus").length,
  };
  const json = { totals, areas: areas.map((a) => ({ ...a, hood: a.hood.key, gaps: areaGaps(a) })) };
  return (
    <>
      <script type="application/json" data-testid="sb-json" dangerouslySetInnerHTML={{ __html: JSON.stringify(json) }} />
      <p className="callout s14" role="note">
        Directory listings are restaurant identities, not menu or diet coverage. A researched menu is private and unverified, a source match is not a diet
        confirmation, and an eligible meal is not visible to anyone until you include it.
      </p>
      <section className="panel" style={{ marginBottom: 16 }} data-testid="sb-totals">
        <h2 className="h-sec" style={{ marginTop: 0 }}>Boston at a glance</h2>
        <dl className="s14 kv">
          <dt>Directory</dt>
          <dd>
            {totals.listings} listings in the twelve areas; {totals.identityVerified} identities confirmed by you
          </dd>
          <dt>Researched menus</dt>
          <dd>
            {totals.researched} restaurants, {totals.meals} complete meals
          </dd>
          <dt>Source</dt>
          <dd>
            {totals.sourceMatched} meals match their saved pages ({totals.autoMatched} matched automatically, transcription only); {totals.sourceExceptions} source exceptions
          </dd>
          <dt>Diet (would qualify, not confirmed)</dt>
          <dd>
            {FILTERS.map((f) => `${FILTER_WORDS[f]} ${totals.eligible[f]}`).join(" · ")}; {totals.dietExceptions} diet exceptions; {totals.founderReviewed} meals reviewed by you
          </dd>
          <dt>Protein</dt>
          <dd>
            {totals.printed} printed by the restaurant · {totals.estimated} estimated (labelled) · {totals.unknownProtein} unknown
          </dd>
          <dt>Members</dt>
          <dd>
            {totals.memberEligible} member-eligible · {totals.memberVisible} included by you (testers see them only while the beta is on)
          </dd>
          <dt>Areas</dt>
          <dd data-testid="sb-areas-meeting">
            {totals.areasMeeting} of 12 meet the threshold ({AREA_RESTAURANTS} independent restaurants, each with at least {MEALS_PER_RESTAURANT} source-matched vegetarian meals)
          </dd>
        </dl>
      </section>
      <section className="panel" data-testid="sb-areas">
        <h2 className="h-sec" style={{ marginTop: 0 }}>The twelve areas</h2>
        <div className="table-wrap">
          <table className="s14">
            <thead>
              <tr>
                <th scope="col">Area</th>
                <th scope="col">Listings</th>
                <th scope="col">Researched restaurants</th>
                <th scope="col">With 3+ vegetarian meals</th>
                <th scope="col">Meals (source-matched)</th>
                <th scope="col">Vegetarian · vegan · egg-free</th>
                <th scope="col">Exceptions (source · diet)</th>
                <th scope="col">Protein printed · estimated · unknown</th>
                <th scope="col">Cuisines (menus · directory)</th>
                <th scope="col">Oldest source</th>
                <th scope="col">Level</th>
              </tr>
            </thead>
            <tbody>
              {areas.map((a) => (
                <tr key={a.hood.key} data-testid="sb-area" data-area={a.hood.key} data-level={a.level}>
                  <th scope="row">
                    <Link href={`/protein/meals?hood=${a.hood.key}`}>{a.hood.label}</Link>
                  </th>
                  <td>
                    {a.listings}
                    {a.singleSource ? <span className="muted"> ({a.singleSource} from one source)</span> : null}
                  </td>
                  <td>{a.researchedRestaurants}</td>
                  <td>{a.independentVegRestaurants}</td>
                  <td>
                    {a.meals} ({a.sourceMatched})
                  </td>
                  <td>{FILTERS.map((f) => a.eligible[f]).join(" · ")}</td>
                  <td>
                    {a.sourceExceptions} · {a.dietExceptions}
                  </td>
                  <td>
                    {a.printedProtein} · {a.estimatedProtein} · {a.unknownProtein}
                  </td>
                  <td>
                    {a.menuCuisines} · {a.directoryCuisines}
                  </td>
                  <td>{a.oldestSource?.slice(0, 10) ?? "-"}</td>
                  <td>{LEVEL_WORDS[a.level]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 className="h-sec">Researched, diet-supported and member-eligible restaurants</h3>
        <p className="s14 muted">
          An area meets the threshold with {AREA_RESTAURANTS} restaurants of different brands, each with at least {MEALS_PER_RESTAURANT} complete meals that are matched to the
          saved menu and that the menu itself labels vegetarian or vegan. Member-eligible needs a diet review as well, which no meal has yet.
        </p>
        <div className="table-wrap" data-testid="sb-restaurants">
          <table className="s14">
            <thead>
              <tr>
                <th scope="col">Area</th>
                <th scope="col">Restaurant</th>
                <th scope="col">Meals (source-matched)</th>
                <th scope="col">Diet-supported</th>
                <th scope="col">Member-eligible</th>
                <th scope="col">Counts toward 3?</th>
              </tr>
            </thead>
            <tbody>
              {areas.flatMap((a) =>
                a.restaurants.map((r) => (
                  <tr key={`${a.hood.key}|${r.placeId}`} data-testid="sb-restaurant" data-area={a.hood.key} data-counts={r.counts ? "yes" : "no"}>
                    <td>{a.hood.label}</td>
                    <th scope="row">{r.place}</th>
                    <td>
                      {r.meals} ({r.sourceMatched})
                    </td>
                    <td>{r.dietSupported}</td>
                    <td>{r.memberEligible}</td>
                    <td>{r.counts ? `Yes: ${r.why}` : `No: ${r.why}`}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
        <h3 className="h-sec">Why an area has no meals for members</h3>
        <ul className="plain s14" style={{ listStyle: "none", padding: 0, margin: "0 0 12px", display: "grid", gap: 8 }} data-testid="sb-gaps">
          {areas.map((a) => {
            const gaps = areaGaps(a);
            return (
              <li key={a.hood.key} data-testid="sb-gap" data-area={a.hood.key} data-stage={gaps[0]?.stage ?? "none"}>
                <strong>{a.hood.label}:</strong>{" "}
                {gaps.length
                  ? gaps.map((g) => (
                      <span key={g.stage}>
                        {g.words} <span className="muted">Next: {g.next}</span>{" "}
                      </span>
                    ))
                  : "Nothing missing at any stage."}
              </li>
            );
          })}
        </ul>
        <p className="s13 muted">
          Search quality is measured by the regression suite (list and map agreement across every area), not on this page. <Link href="/places/review/verification">How meals are sorted</Link>
        </p>
      </section>
    </>
  );
}

export default function ScoreboardPage() {
  if (!FLAGS.realCatalogPreview) notFound();
  return (
    <AppShell active="discover" realPlaces>
      <p className="eyebrow">Private · founder only</p>
      <h1 className="title">Boston scoreboard</h1>
      <Suspense fallback={<MealListSkeleton rows={4} />}>
        <Board />
      </Suspense>
    </AppShell>
  );
}
