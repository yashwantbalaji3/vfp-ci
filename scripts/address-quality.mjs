// Address quality report (backlog P1-13, owner direction 2 Dec 2026, A-1202-1915). READ-ONLY.
//
//   node scripts/address-quality.mjs [--market boston] [--out report.md] [--draft decisions.json]
//
// Counts the market's listings by street-line class (scripts/lib/address-quality.mjs) for each identity level, then,
// for each listing without a complete line, looks at its own linked open-data records (candidate_links ->
// source_records) for ONE numbered line with the same postcode. --draft writes those proposals in the owner-decisions
// file format (docs/103) with NO approval: scripts/owner-decisions.mjs refuses such a file until the owner's written
// approval is added, so nothing is ever changed by this script.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { classifyStreet, proposeStreet } from "./lib/address-quality.mjs";

const args = process.argv.slice(2);
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const market = flag("--market") ?? "boston";
const url = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("begin read only");
  const listings = (
    await client.query(
      "select l.candidate_id, l.name, l.street, l.postcode, l.area, l.identity_status from public.place_listings l where l.market_slug = $1",
      [market],
    )
  ).rows;
  const counts = {};
  for (const l of listings) {
    const c = classifyStreet(l.street);
    counts[l.identity_status] ??= {};
    counts[l.identity_status][c] = (counts[l.identity_status][c] ?? 0) + 1;
  }
  const incomplete = listings.filter((l) => !["numbered", "after_place"].includes(classifyStreet(l.street)));
  const recs = incomplete.length
    ? (
        await client.query(
          `select k.candidate_id, r.source_key, r.external_id, r.street, r.postcode, s.homepage as source_url
             from catalog_import.candidate_links k
             join catalog_import.source_records r on r.id = k.record_id
             left join catalog_import.sources s on s.key = r.source_key
            where k.candidate_id = any($1)`,
          [incomplete.map((l) => l.candidate_id)],
        )
      ).rows
    : [];
  const byCand = new Map();
  for (const r of recs) byCand.set(r.candidate_id, [...(byCand.get(r.candidate_id) ?? []), r]);
  const proposals = [];
  for (const l of incomplete) {
    const p = proposeStreet(l, byCand.get(l.candidate_id) ?? []);
    if (p) proposals.push({ listing: l, record: p });
  }
  await client.query("rollback");

  const classes = ["numbered", "after_place", "landmark", "no_number", "missing"];
  const lines = [
    `# Address quality: ${market} (${new Date().toISOString().slice(0, 10)}, read-only)`,
    "",
    `| Identity level | ${classes.join(" | ")} |`,
    `|---|${classes.map(() => "---").join("|")}|`,
    ...Object.entries(counts).map(([lvl, c]) => `| ${lvl} | ${classes.map((k) => c[k] ?? 0).join(" | ")} |`),
    "",
    `Complete = numbered or after_place. Incomplete: ${incomplete.length}. With one same-postcode numbered open-data line: ${proposals.length}.`,
    "",
    "| Listing | Level | Now | Open-data line | Source |",
    "|---|---|---|---|---|",
    ...proposals.map((p) => `| ${p.listing.name} | ${p.listing.identity_status} | ${p.listing.street} | ${p.record.street}, ${p.record.postcode} | ${p.record.source_key} |`),
  ];
  const report = lines.join("\n") + "\n";
  if (flag("--out")) writeFileSync(flag("--out"), report);
  else process.stdout.write(report);
  if (flag("--draft")) {
    const draft = {
      approval: "",
      note: "DRAFT from scripts/address-quality.mjs: proposals only. Applying needs the owner's written approval in `approval` and in every note.",
      decisions: proposals.map((p) => ({
        place: p.listing.name,
        candidate: { source_key: p.record.source_key, external_id: p.record.external_id },
        identity: null,
        display: { street: p.record.street, postcode: p.record.postcode, source_url: p.record.source_url ?? "", basis: "open_data_record" },
        note: "",
      })),
    };
    writeFileSync(flag("--draft"), JSON.stringify(draft, null, 2) + "\n");
  }
} finally {
  await client.end();
}
