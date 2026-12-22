// Address quality (backlog P1-13, owner direction 2 Dec 2026). Pure rules, tested in tests/unit/address-quality.test.ts.
//
// A street line is COMPLETE when it has a house number, either first ("653 Boylston St") or after a named place
// ("Public Market, 100 Hanover St"). A LANDMARK line names a well-known place without a number ("Faneuil Hall
// Marketplace", "Logan Airport Terminal B"): findable, but not a street address. Anything else has NO NUMBER.

const NUMBERED = /^\s*\d+[A-Za-z]?(?:\s*[-–]\s*\d+[A-Za-z]?)?\s+\S/;
const AFTER_PLACE = /,\s*\d+[A-Za-z]?(?:\s*[-–]\s*\d+[A-Za-z]?)?\s+[A-Za-z]/;
const LANDMARK = /\b(airport|terminal|marketplace|market place|public market|mall|shopping cent(?:er|re)|station|pavilion|plaza|park|wharf|pier|university|hospital|stadium|arena|food hall)\b/i;

/** "numbered" | "after_place" | "landmark" | "no_number" | "missing" */
export function classifyStreet(street) {
  const s = String(street ?? "").trim();
  if (!s) return "missing";
  if (NUMBERED.test(s)) return "numbered";
  if (AFTER_PLACE.test(s)) return "after_place";
  if (LANDMARK.test(s)) return "landmark";
  return "no_number";
}

export const isComplete = (street) => ["numbered", "after_place"].includes(classifyStreet(street));

/** Upper-case, single spaces, common suffixes shortened: for comparing two street lines, never for display. */
export function streetKey(street) {
  return String(street ?? "")
    .toUpperCase()
    .replace(/[.,#]/g, " ")
    .replace(/\bSTREET\b/g, "ST")
    .replace(/\bAVENUE\b/g, "AVE")
    .replace(/\bROAD\b/g, "RD")
    .replace(/\bBOULEVARD\b/g, "BLVD")
    .replace(/\bSQUARE\b/g, "SQ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * From a listing's incomplete street line and the street lines of its own linked open-data records, the one
 * numbered line that can stand in for it, or null. Only a record with the SAME postcode counts, and only when
 * exactly one distinct numbered line exists (two different numbers mean a person must decide).
 */
export function proposeStreet(listing, records) {
  if (isComplete(listing.street)) return null;
  const same = records.filter((r) => r.postcode && r.postcode === listing.postcode && classifyStreet(r.street) === "numbered");
  const distinct = [...new Map(same.map((r) => [streetKey(r.street), r])).values()];
  if (distinct.length !== 1) return null;
  const words = streetKey(listing.street).split(" ").filter((w) => w.length > 2 && !/^(ST|AVE|RD|BLVD|SQ)$/.test(w));
  // When the listing names a street (not only a landmark), the record must be on that street.
  if (classifyStreet(listing.street) === "no_number" && words.length && !words.some((w) => streetKey(distinct[0].street).includes(w))) return null;
  return distinct[0];
}
