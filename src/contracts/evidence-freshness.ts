/**
 * How long a restaurant's dietary evidence counts (docs/08 freshness policy; docs/121 N1; owner directive 22 Dec 2026).
 *
 * The clock starts on the day the evidence was CHECKED at its source, never on the day it was reviewed, copied or
 * shown again. Up to and including day 60 it may count; from day 61 it no longer supports any strict match
 * (vegetarian, vegan, no egg) until the source is checked again. Expiry changes what a record supports: the record, its
 * dates and the founder's decisions stay exactly as they were. It only ever takes support away. Evidence AGAINST a
 * diet (a "no", a listed egg) never expires into a match.
 *
 * The database applies the same rule (app.diet_evidence_expired, from app.freshness_rules 'dish'); a database test keeps
 * the two numbers equal.
 */
export const DIET_EVIDENCE_DAYS = 60;
/** From this many days the evidence is due for a re-check. It still counts. */
export const RECHECK_DAYS = 30;

const nyDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

/** Whole calendar days in Boston since a "YYYY-MM-DD" check date. Null when there is no readable date. */
export function daysSince(checkedOn: string | null | undefined, now = Date.now()): number | null {
  const from = Date.parse(`${(checkedOn ?? "").slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(from)) return null;
  return Math.round((Date.parse(`${nyDay.format(now)}T00:00:00Z`) - from) / 86_400_000);
}

export type EvidenceAge = "current" | "due" | "expired";
/** No date means nobody can say it is recent, so it is treated as expired. */
export function evidenceAge(checkedOn: string | null | undefined, now = Date.now()): EvidenceAge {
  const days = daysSince(checkedOn, now);
  if (days === null || days > DIET_EVIDENCE_DAYS) return "expired";
  return days >= RECHECK_DAYS ? "due" : "current";
}
export const evidenceExpired = (checkedOn: string | null | undefined, now = Date.now()) => evidenceAge(checkedOn, now) === "expired";

/** The one sentence every reason uses. */
export const expiredWords = (what: string, checkedOn: string | null | undefined) =>
  checkedOn ? `${what} was last checked on ${longDate(checkedOn)}, more than ${DIET_EVIDENCE_DAYS} days ago` : `${what} has no check date`;
const longDate = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
