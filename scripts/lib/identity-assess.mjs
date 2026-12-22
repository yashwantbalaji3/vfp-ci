// Automated corroboration of a listing's identity (owner directive 22 Dec 2026, Boston B). Pure: it reads only records
// already imported (Overture Maps Places, the Boston licence list, the Cambridge permit list), fetches nothing, writes
// nothing and decides nothing.
//
// AUTOMATED CORROBORATION IS NOT HUMAN VERIFICATION. No category here marks a place verified, answers a sample item or
// makes anything eligible for the public. It sorts the founder's work: which listings the public records support, how
// well, and which ones a person has to look at, and why.
//
//   strong      two independent sources, both current, agree on name, street, house number, postcode and position, one of
//               them says the place is operating, and nothing similar stands nearby
//   supported   the same, with one or more small gaps a person would rarely need to look into (listed)
//   review      something is ambiguous: a person should look, with the reason
//   conflict    the sources contradict each other on what or where the place is
//   one_source  only one independent source: nothing corroborates it
import { metres, nameSimilarity } from "./catalog-import-lib.mjs";
import { classifyStreet } from "./address-quality.mjs";
import { namesAgree, precheckIdentity } from "./identity-precheck.mjs";

export const ASSESS_VERSION = 1;
export const CATEGORY_WORDS = {
  strong: "Strongly supported by public records",
  supported: "Supported, with small gaps",
  review: "Needs a person to look",
  conflict: "The sources contradict each other",
  one_source: "Only one source",
};

// "45 1/2", "45-1/2", "1760-A" and "11B" are all the same door number; "277 279" and "277-279" are one range.
const NUMBER = /^\s*(\d+)[A-Za-z]?(?:\s*-?\s*1\/2|\s*-\s*[A-Za-z]\b)?(?:\s*[-–\s]\s*(\d+)(?!\s*(?:st|nd|rd|th)\b)[A-Za-z]?(?=\s))?\s+/i;
/** The part of the line that starts with a house number: "Public Market, 100 Hanover St" gives "100 Hanover St". */
const numberedPart = (street) => String(street ?? "").split(",").map((p) => p.trim()).find((p) => NUMBER.test(p)) ?? null;
const numbers = (street) => {
  const m = NUMBER.exec(numberedPart(street) ?? "");
  if (!m) return null;
  const lo = Number(m[1]);
  // A second number that is smaller is a unit, not the end of a range.
  return { lo, hi: m[2] && Number(m[2]) > lo ? Number(m[2]) : lo };
};
const SUFFIX = new Set("ST STREET AVE AV AVENUE RD ROAD BLVD BOULEVARD SQ SQUARE PL PLACE DR DRIVE LN LANE HWY HIGHWAY PKWY PKY PARKWAY CT COURT TER TERRACE WAY PK PARK WHARF WHF".split(" "));
const SAME = { MASS: "MASSACHUSETTS", COMM: "COMMONWEALTH", MT: "MOUNT", FLD: "FIELD", ...Object.fromEntries("FIRST SECOND THIRD FOURTH FIFTH SIXTH SEVENTH EIGHTH NINTH TENTH".split(" ").map((w, i) => [w, `${i + 1}${["ST", "ND", "RD"][i] ?? "TH"}`])) };
const DIRECTION = { N: "N", NORTH: "N", S: "S", SOUTH: "S", E: "E", EAST: "E", W: "W", WEST: "W" };
/** A street line's own street, without number, unit or suffix, and its compass word apart: "102 W. Mass. Ave, Ste 3" gives { name: "MASSACHUSETTS", direction: "W" }. */
export function streetName(street) {
  const line = (numberedPart(street) ?? String(street ?? "").split(",")[0]).replace(NUMBER, "").replace(/\s(#|unit|ste|suite|fl|floor|apt|bldg)\b.*$/i, "").replace(/\s#.*$/, "");
  let words = line.toUpperCase().replace(/[.'’]/g, " ").replace(/[^A-Z0-9 ]+/g, " ").split(" ").filter(Boolean).map((w) => SAME[w] ?? w);
  // "20 North St" and "3 N Square" are streets called North, not a compass word before a name.
  const direction = words.length > 1 && DIRECTION[words[0]] && !SUFFIX.has(words[1]) ? DIRECTION[words.shift()] : null;
  if (!direction && DIRECTION[words[0]]) words[0] = DIRECTION[words[0]];
  // "John F. Kennedy", "J F Kennedy" and "JFK" are one street; other middle initials are dropped.
  const joined = words.join(" ").replace(/\b(JOHN F|J F|JF|JOHN) KENNEDY\b/, "JFK");
  words = joined.split(" ").filter((w, i) => i === 0 || (w.length > 1 && !SUFFIX.has(w)));
  return { name: words.join("") || null, direction };
}
// Possessives are written with and without the apostrophe ("Domino's", "Dominos").
const plainName = (n) => String(n ?? "").replace(/['’`]/g, "");
const sameName = (a, b) => namesAgree(plainName(a), plainName(b));

/**
 * @param {{ name: string, records: { sourceKey: string, source?: string, name?: string|null, street?: string|null, postcode?: string|null, lat: number, lon: number, openStatus?: string|null, present?: boolean|null, website?: string|null, matchMethod?: string|null }[], lookalikes?: { name: string, metres: number }[], flags?: string[] }} place
 * @returns {{ category: keyof typeof CATEGORY_WORDS, reasons: { level: "conflict"|"review"|"gap"|"ok", code: string, text: string }[], distance: number|null, sources: string[] }}
 */
export function assessIdentity(place) {
  const reasons = [];
  const add = (level, code, text) => reasons.push({ level, code, text });
  const records = place.records ?? [];
  const sources = [...new Set(records.map((r) => r.sourceKey))];
  const current = records.filter((r) => r.present !== false);
  const currentSources = [...new Set(current.map((r) => r.sourceKey))];
  const who = (r) => r.source ?? r.sourceKey;
  // The furthest apart any two current records of different sources are.
  let distance = null;
  for (const a of current) for (const b of current) if (a.sourceKey < b.sourceKey) distance = Math.max(distance ?? 0, metres(a, b));

  for (const r of records) if (r.present === false) add("review", "dropped", `${who(r)} no longer lists it: it may have closed, moved or changed its name.`);
  if (currentSources.length < 2) {
    // Two records from one source are one voice, however many there are.
    add("review", "one_source", currentSources.length ? `Only ${who(current[0])} lists it now.` : "No source lists it now.");
    return { category: "one_source", reasons, distance: null, sources };
  }

  // Name.
  const names = [...new Set(current.map((r) => r.name ?? ""))];
  const agree = names.every((a) => names.every((b) => sameName(a, b)));
  // Same spot under two names is often a legal or former name; far apart it is more likely two businesses.
  if (!agree) add((distance ?? 0) > 80 ? "conflict" : "review", "name", `The names differ: ${names.map((n) => `“${n || "no name"}”`).join(" and ")}. One may be a legal name, a former name or another business.`);
  else add("ok", "name", names.length === 1 ? "Every source uses the same name." : "The names agree apart from common words.");

  // Position.
  const d = Math.round(distance ?? 0);
  if (d > 150) add("conflict", "distance", `The sources put it ${d} m apart.`);
  else if (d > 80) add("review", "distance", `The sources put it ${d} m apart (more than 80 m).`);
  else add("ok", "distance", `The sources put it ${d} m apart.`);

  // Address.
  const numbered = current.map((r) => ({ r, n: numbers(r.street), ...streetName(r.street) })).filter((x) => x.n);
  const streets = [...new Set(numbered.map((x) => x.name).filter(Boolean))];
  const directions = new Set(numbered.map((x) => x.direction).filter(Boolean));
  const sameStreet = streets.length <= 1 || streets.every((a) => streets.every((b) => a === b || a.startsWith(b) || b.startsWith(a)));
  let addressAgrees = false;
  const voices = new Set(numbered.map((x) => x.r.sourceKey)).size;
  if (voices < 2) add("gap", "house_number", numbered.length ? "Only one source gives a house number." : "No source gives a house number.");
  else if (!sameStreet || directions.size > 1) add(d > 80 ? "conflict" : "review", "street", `The streets differ: ${numbered.map((x) => `“${x.r.street}”`).filter((x, i, l) => l.indexOf(x) === i).join(" and ")}. A corner place can have two addresses.`);
  else {
    const overlap = numbered.every((a) => numbered.every((b) => a.n.lo <= b.n.hi && b.n.lo <= a.n.hi));
    const gap = Math.max(...numbered.map((x) => x.n.lo)) - Math.min(...numbered.map((x) => x.n.hi));
    if (overlap) {
      add("ok", "house_number", "The house numbers agree.");
      addressAgrees = true;
      if (directions.size && numbered.some((x) => !x.direction)) add("gap", "direction", "One source leaves out East, West, North or South from the street.");
    }
    else add(gap > 20 ? "conflict" : "review", "house_number", `The house numbers differ: ${[...new Set(numbered.map((x) => x.n.lo))].join(" and ")}.`);
  }
  const postcodes = [...new Set(current.map((r) => r.postcode).filter(Boolean))];
  if (postcodes.length > 1) add(d > 80 ? "conflict" : addressAgrees ? "gap" : "review", "postcode", `The postcodes differ: ${postcodes.join(" and ")}${addressAgrees && d <= 80 ? ", with the same street, number and position" : ""}.`);
  if (voices >= 2 && current.some((r) => r.street && !numbers(r.street) && ["landmark", "no_number"].includes(classifyStreet(r.street)))) add("gap", "address_line", "One source gives a landmark or a street without a number.");

  // Operating. No source here reports closures: an active licence or an "open" flag is support, silence is not.
  const operating = current.filter((r) => r.openStatus === "open" || r.openStatus === "licensed_active");
  if (!operating.length) add("review", "open_status", "No source says it is operating.");
  else if (new Set(operating.map((r) => r.sourceKey)).size < 2) add("gap", "open_status", `Only ${who(operating[0])} says it is operating.`);
  else add("ok", "open_status", "Both sources say it is operating.");

  // Possible duplicates and food halls.
  const near = place.lookalikes ?? [];
  if (near.length) add("review", "duplicate", `${near.length} other ${near.length === 1 ? "listing has" : "listings have"} a similar name within 150 m: ${near.slice(0, 3).map((x) => `“${x.name}” (${Math.round(x.metres)} m)`).join(", ")}.`);
  if ((place.flags ?? []).includes("possible_duplicate") && !near.length) add("review", "duplicate", "The import marked it as a possible duplicate.");

  // The earlier pre-check's two remaining questions, from the same code so the two never drift.
  for (const p of precheckIdentity({ records: current, recordsApartMetres: 0, lookalikes: [] }).points) if (!p.ok && p.code === "shop_name") add("review", "shop_name", p.text);
    else if (!p.ok && p.code === "website") add("gap", "website", p.text);

  const has = (level) => reasons.some((r) => r.level === level);
  return { category: has("conflict") ? "conflict" : has("review") ? "review" : has("gap") ? "supported" : "strong", reasons, distance: d, sources };
}

/** Other listings with a similar name within a radius. One pass over a small grid, so 13,000 listings take a second. */
export function findLookalikes(listings, radius = 150) {
  const cell = 0.003; // about 250 to 330 m in Boston: neighbours are always in the 3 by 3 block around a cell
  const grid = new Map();
  const key = (x, y) => `${x}|${y}`;
  for (const l of listings) {
    const k = key(Math.floor(l.lat / cell), Math.floor(l.lon / cell));
    grid.set(k, [...(grid.get(k) ?? []), l]);
  }
  const out = new Map();
  for (const l of listings) {
    const [x, y] = [Math.floor(l.lat / cell), Math.floor(l.lon / cell)];
    const near = [];
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const o of grid.get(key(x + i, y + j)) ?? [])
          if (o.id !== l.id && sameName(o.name, l.name) && nameSimilarity(plainName(o.name), plainName(l.name)) >= 0.5) {
            const m = metres(l, o);
            if (m <= radius) near.push({ id: o.id, name: o.name, metres: m });
          }
    if (near.length) out.set(l.id, near.sort((a, b) => a.metres - b.metres));
  }
  return out;
}
