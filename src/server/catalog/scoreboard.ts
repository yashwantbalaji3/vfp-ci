import "server-only";
import { autoMatch } from "@/contracts/source-matching";
import { scoreboardListingsSchema, type ScoreMeal, type ScoreboardListings } from "@/contracts/scoreboard";
import { allPass } from "@/contracts/tester-meals";
import { founderCheckedClaim } from "@/contracts/review-queue";
import { wordingOf } from "@/contracts/diet-groups";
import { statementCountsForVegetarian } from "@/contracts/scoped-claims";
import { rpc } from "@/server/social";
import { getSourceMatchingState } from "./source-matching";
import { getTesterQueue } from "./tester-meals";
import { getVerificationDryRun } from "./verification";

/**
 * Everything the Boston scoreboard counts, read as the signed-in founder (the database refuses anyone else).
 * Read-only: nothing here records, includes or publishes anything.
 */
export async function getScoreboard(): Promise<{ listings: ScoreboardListings; meals: ScoreMeal[] } | null> {
  const [rows, matching, queue, listings] = await Promise.all([
    getVerificationDryRun(),
    getSourceMatchingState(),
    getTesterQueue(),
    rpc("boston_scoreboard_listings", {}, scoreboardListingsSchema).catch(() => null),
  ]);
  if (!rows || !listings) return null;
  const tester = new Map((queue?.meals ?? []).map((r) => [r.dishId, r]));
  const meals: ScoreMeal[] = rows.map((r) => {
    const d = r.menu.dishes.find((x) => x.dishId === r.m.dishId)!;
    const t = tester.get(r.m.dishId);
    const facts = d.facts.filter((f) => !f.unknown);
    const src = new Set(facts.map((f) => f.sourceId));
    return {
      place: r.menu.label,
      placeId: r.p.placeId,
      area: r.p.area,
      cuisines: r.p.cuisines.filter((c) => c.basis !== "possibly").map((c) => c.cuisine),
      retrievedAt: r.menu.sources.filter((s) => src.has(s.sourceId)).map((s) => s.retrievedAt).sort()[0] ?? null,
      v: r.v,
      autoMatched: autoMatch(d, r.menu, matching).auto,
      founderReviewed: founderCheckedClaim(d.facts, "vegetarian") || founderCheckedClaim(d.facts, "vegan"),
      memberEligible: !!t && allPass(t.checks),
      included: !!t?.included,
      // The label the vegetarian check rests on (a vegan or vegetarian word) comes only from a whole-menu statement.
      menuStatementOnly: wordingOf(d, "vegetarian") === "menu_statement",
      // P-106-1 for vegetarian (A-1130-1838): such a meal counts when its own entry has nothing against vegetarian.
      statementPolicyVegetarian: wordingOf(d, "vegetarian") === "menu_statement" && statementCountsForVegetarian(r.menu.label, d, (r.m.evidence.ingredients ?? []).map(String)),
    };
  });
  return { listings, meals };
}
