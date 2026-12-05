import { z } from "zod";
import type { MenuDish, MenuPlace } from "./menu-review";
import { sourceOutcome } from "./verification";

/**
 * Automatic source matching for transcription only (owner decision 29 Nov 2026 02:42 UTC, Phase 1; validation
 * docs/101). A meal whose every stated fact the comparer found on the saved page (source result A) no longer needs
 * the founder to re-check the transcription. Nothing else follows from it: it is not a diet confirmation, not
 * inclusion for members, not visibility and not publication, and it changes no record.
 *
 * The rule version names the matching rules the validation sample tested. Changing those rules (src/contracts/
 * verification.ts, scripts/lib/source-compare.mjs) needs a new version, a new sample and a new founder record.
 */
export const RULE_VERSION = "2026-11-28.1";

export const sourceMatchingStateSchema = z.object({
  policy: z
    .object({ state: z.enum(["active", "paused"]), ruleVersion: z.string(), approval: z.string(), note: z.string(), at: z.string() })
    .nullable(),
  samples: z.array(
    z.object({
      seed: z.string(),
      ruleVersion: z.string(),
      places: z.array(z.string()),
      fingerprints: z.array(z.string()),
      meals: z.number().int(),
      facts: z.number().int(),
      materialDefects: z.number().int(),
      minorMismatches: z.number().int(),
      result: z.enum(["pass", "fail"]),
      report: z.string(),
      at: z.string(),
    }),
  ),
  holds: z.array(z.object({ scope: z.enum(["place", "evidence_class"]), key: z.string(), reason: z.string(), at: z.string() })),
});
export type SourceMatchingState = z.infer<typeof sourceMatchingStateSchema>;

export type AutoMatch = { auto: true; why: string } | { auto: false; why: string };

/** Is the policy in force for this code's rules? */
export function policyActive(s: SourceMatchingState | null): boolean {
  return s?.policy?.state === "active" && s.policy.ruleVersion === RULE_VERSION;
}

/** FNV-1a over a string, two seeds: a fixed, platform-independent fingerprint (not a security hash). */
function fnv(text: string, seed: number): string {
  let h = seed >>> 0;
  for (const ch of text) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * A meal's evidence fingerprint: its restaurant and name, and for every fact its kind, subject, value, source page and
 * latest automatic result. The same evidence gives the same fingerprint on every machine; any change gives a new one,
 * so a meal whose fact, page or result changed waits for the next batch sample (source changes trigger reassessment).
 */
export function mealFingerprint(placeLabel: string, d: Pick<MenuDish, "label" | "facts">, sources: Pick<MenuPlace, "sources">["sources"]): string {
  const url = new Map(sources.map((x) => [x.sourceId, x.url]));
  const facts = d.facts
    .map((f) => JSON.stringify([f.kind, f.subject, f.value, f.unknown, url.get(f.sourceId) ?? null, f.machineCheck?.result ?? null, f.machineCheck?.detail ?? null, f.machineCheck?.pageSavedAt ?? null]))
    .sort();
  const text = JSON.stringify([placeLabel, d.label, facts]);
  return `${fnv(text, 0x811c9dc5)}${fnv(text, 0x050c5d1f)}`;
}

/**
 * Whether this meal's transcription counts as matched automatically. Every condition is required:
 *   1. the founder's latest policy record is active for this rule version;
 *   2. the meal's source result is A (every stated fact found on the saved page, none held, current edition);
 *   3. its evidence fingerprint is in the population of a passing validation sample of this rule version, so a new
 *      restaurant, a new meal or any changed fact, page or result waits for the next batch sample;
 *   4. no hold covers the restaurant or a kind of fact the meal relies on.
 */
export function autoMatch(d: MenuDish, place: Pick<MenuPlace, "placeId" | "label" | "sources">, s: SourceMatchingState | null, now = Date.now()): AutoMatch {
  if (!s || !policyActive(s)) return { auto: false, why: s?.policy?.state === "paused" ? "Automatic matching is paused" : "Automatic matching is not active" };
  const src = sourceOutcome(d, place, now);
  if (src.source !== "A") return { auto: false, why: src.reasons[0] ?? "The source check did not pass" };
  const held = s.holds.find((h) => (h.scope === "place" && h.key === place.label) || (h.scope === "evidence_class" && d.facts.some((f) => !f.unknown && f.kind === h.key)));
  if (held) return { auto: false, why: `Held: ${held.reason}` };
  const fp = mealFingerprint(place.label, d, place.sources);
  const sample = s.samples.find((x) => x.result === "pass" && x.ruleVersion === RULE_VERSION && x.fingerprints.includes(fp));
  if (!sample) return { auto: false, why: "New or changed evidence: waits for the next batch sample" };
  return { auto: true, why: `Matched automatically against the saved page (rules ${RULE_VERSION}, sample ${sample.seed})` };
}

/** Ongoing control for each new batch: at least 10 meals or 10% of its passing meals, whichever is more. */
export const batchSampleSize = (passing: number) => Math.min(passing, Math.max(10, Math.ceil(passing * 0.1)));
